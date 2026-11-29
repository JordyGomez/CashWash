import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin, testInvitation } from '../scripts/test-access-fixtures.js';
import { issueFounderInvitation } from '../apps/api/src/founder-invitation.js';
import { newToken, tokenHash, totp, validTotpStep } from '../apps/api/src/security.js';

test('altas controladas, licencias aprobadas y activación privada de fundadores', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL });
  const mfaKey = randomBytes(32).toString('hex'),
    app = await buildApp(db, { mfaKey });
  t.after(async () => {
    await app.close();
    await db.close();
  });
  let ip = 1;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token?: string) =>
    app.inject({
      method,
      url,
      payload: body,
      headers: token ? { authorization: 'Bearer ' + token } : {},
      remoteAddress: '127.8.' + Math.floor(ip++ / 250) + '.' + (ip % 250),
    });
  const adminId = await fixtureAdmin(db),
    adminToken = newToken();
  await db.tx((sql) =>
    sql.query(
      "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [tokenHash(adminToken), adminId],
    ),
  );
  const terms = {
    status: 'ACTIVE',
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    maxBranches: 3,
    maxEmployees: 2,
    modules: ['operations'],
  };
  const account = (email = randomUUID() + '@example.test') => ({
    email,
    password: 'Prueba de acceso controlado 2026',
    businessName: 'Empresa autorizada',
    ownerName: 'Propietario',
  });
  const owner = account();
  let tenantId = '',
    ownerToken = '';
  async function issue(email: string) {
    const result = await call(
      'POST',
      '/v1/platform/invitations',
      { email, license: terms, reason: 'Activación comercial verificada fuera del sistema' },
      adminToken,
    );
    assert.equal(result.statusCode, 201, result.body);
    return result.json() as { id: string; invitationCode: string };
  }
  await t.test(
    'el alta pública no concede empresa, prueba ni privilegios sin invitación',
    async () => {
      const result = await call('POST', '/v1/auth/register', owner);
      assert.equal(result.statusCode, 403);
      assert.equal(result.json().error, 'INVITATION_REQUIRED');
      assert.equal(
        (await db.tx((sql) => sql.query('SELECT id FROM auth_users WHERE email=$1', [owner.email])))
          .length,
        0,
      );
      assert.equal(
        (
          await call('POST', '/v1/platform/invitations', {
            email: owner.email,
            license: terms,
            reason: 'Sin autorización',
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await call('POST', '/v1/auth/founder/start', {
            email: 'jordygtbusiness@gmail.com',
            invitationCode: newToken(),
          })
        ).statusCode,
        403,
      );
    },
  );
  await t.test(
    'la licencia de la invitación define estado, vencimiento, módulos y límites',
    async () => {
      const invite = await issue(owner.email);
      assert.equal(
        (
          await call('POST', '/v1/auth/register', {
            ...owner,
            email: 'other-' + owner.email,
            invitationCode: invite.invitationCode,
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call('POST', '/v1/auth/register', {
            ...owner,
            invitationCode: invite.invitationCode,
            status: 'ACTIVE',
          })
        ).statusCode,
        400,
      );
      const result = await call('POST', '/v1/auth/register', {
        ...owner,
        invitationCode: invite.invitationCode,
      });
      assert.equal(result.statusCode, 201, result.body);
      tenantId = result.json().tenantId;
      ownerToken = (
        await call('POST', '/v1/auth/login', { email: owner.email, password: owner.password })
      ).json().token;
      const license = (await db.tx((sql) => sql.query('SELECT * FROM licenses'), tenantId))[0]!;
      assert.equal(license.status, 'ACTIVE');
      assert.equal(license.max_branches, 3);
      assert.equal(license.max_employees, 2);
      assert.deepEqual(license.entitled_modules, ['operations']);
      assert.ok(license.approved_at);
      assert.equal(license.approved_by, adminId);
      assert.equal(new Date(license.expires_at as string).toISOString(), terms.expiresAt);
      assert.equal(
        (
          await call('POST', '/v1/auth/register', {
            ...owner,
            invitationCode: invite.invitationCode,
          })
        ).statusCode,
        403,
      );
      const stored = (
        await db.tx((sql) =>
          sql.query('SELECT token_hash FROM access_invitations WHERE id=$1', [invite.id]),
        )
      )[0]!;
      assert.equal(stored.token_hash, tokenHash(invite.invitationCode));
      assert.notEqual(stored.token_hash, invite.invitationCode);
    },
  );
  await t.test('un dueño no emite, revoca, lista ni modifica licencias globales', async () => {
    for (const path of ['/v1/platform/tenants', '/v1/platform/invitations'])
      assert.equal((await call('GET', path, undefined, ownerToken)).statusCode, 403);
    assert.equal(
      (
        await call(
          'POST',
          '/v1/platform/invitations',
          {
            email: randomUUID() + '@example.test',
            license: terms,
            reason: 'Intento no autorizado',
          },
          ownerToken,
        )
      ).statusCode,
      403,
    );
    assert.equal(
      (await call('PATCH', '/v1/platform/tenants/' + tenantId + '/license', {}, ownerToken))
        .statusCode,
      403,
    );
    assert.equal(
      (await call('POST', '/v1/platform/invitations/' + randomUUID() + '/revoke', {}, ownerToken))
        .statusCode,
      403,
    );
  });
  await t.test(
    'las invitaciones caducadas, revocadas o de emisor desactivado no crean empresas',
    async () => {
      for (const state of ['expired', 'revoked', 'issuer']) {
        const body = account(),
          invite = await issue(body.email);
        if (state === 'expired')
          await db.tx((sql) =>
            sql.query(
              "UPDATE access_invitations SET expires_at=now()-interval '1 second' WHERE id=$1",
              [invite.id],
            ),
          );
        if (state === 'revoked')
          assert.equal(
            (
              await call(
                'POST',
                '/v1/platform/invitations/' + invite.id + '/revoke',
                {},
                adminToken,
              )
            ).statusCode,
            204,
          );
        if (state === 'issuer')
          await db.tx((sql) =>
            sql.query('UPDATE auth_users SET active=false WHERE id=$1', [adminId]),
          );
        assert.equal(
          (
            await call('POST', '/v1/auth/register', {
              ...body,
              invitationCode: invite.invitationCode,
            })
          ).statusCode,
          403,
        );
        if (state === 'issuer')
          await db.tx((sql) =>
            sql.query('UPDATE auth_users SET active=true WHERE id=$1', [adminId]),
          );
      }
    },
  );
  await t.test('dos canjes concurrentes de una invitación crean una sola empresa', async () => {
    const body = account(),
      invite = await issue(body.email);
    const results = await Promise.all([
      call('POST', '/v1/auth/register', { ...body, invitationCode: invite.invitationCode }),
      call('POST', '/v1/auth/register', { ...body, invitationCode: invite.invitationCode }),
    ]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 403]);
  });
  await t.test('un conflicto de correo no consume otra invitación válida', async () => {
    const invite = await issue(owner.email);
    assert.equal(
      (await call('POST', '/v1/auth/register', { ...owner, invitationCode: invite.invitationCode }))
        .statusCode,
      409,
    );
    assert.equal(
      (
        await db.tx((sql) =>
          sql.query('SELECT consumed_at FROM access_invitations WHERE id=$1', [invite.id]),
        )
      )[0]!.consumed_at,
      null,
    );
  });
  await t.test(
    'una prueba heredada sin aprobación permite consultar, pero bloquea operaciones',
    async () => {
      await db.tx(
        (sql) => sql.query("UPDATE licenses SET status='TRIAL',approved_at=NULL,approved_by=NULL"),
        tenantId,
      );
      const context = (await call('GET', '/v1/session/context', undefined, ownerToken)).json();
      assert.equal(context.license.approved, false);
      assert.equal(context.license.readOnly, true);
      assert.equal(
        (await call('POST', '/v1/customers', { name: 'No autorizado' }, ownerToken)).json().error,
        'LICENSE_READ_ONLY',
      );
      assert.equal(
        (await call('POST', '/v1/branches', { name: 'No autorizado' }, ownerToken)).json().error,
        'LICENSE_READ_ONLY',
      );
      assert.equal((await call('GET', '/v1/branches', undefined, ownerToken)).statusCode, 200);
    },
  );
  await t.test(
    'LosYordis aprueba la licencia con auditoría y la sesión actual recupera operación',
    async () => {
      const result = await call(
        'PATCH',
        '/v1/platform/tenants/' + tenantId + '/license',
        { ...terms, version: 1, reason: 'Revisión de licencia por LosYordis' },
        adminToken,
      );
      assert.equal(result.statusCode, 200, result.body);
      assert.equal(result.json().approved_by, adminId);
      assert.equal(
        (await call('GET', '/v1/session/context', undefined, ownerToken)).json().license.readOnly,
        false,
      );
      assert.equal(
        (await call('POST', '/v1/branches', { name: 'Autorizada' }, ownerToken)).statusCode,
        201,
      );
      assert.ok(
        (await call('GET', '/v1/platform/tenants', undefined, adminToken))
          .json()
          .items.some((row: { id: string }) => row.id === tenantId),
      );
      const events = await db.tx(
        (sql) => sql.query("SELECT actor_id FROM audit_events WHERE action='license.updated'"),
        tenantId,
      );
      assert.ok(events.some((e) => e.actor_id === adminId));
    },
  );
  await t.test(
    'las pruebas se conceden expresamente y reservan los correos fundadores',
    async () => {
      assert.equal(
        (
          await call(
            'POST',
            '/v1/platform/invitations',
            {
              email: 'jordygtbusiness@gmail.com',
              license: terms,
              reason: 'Correo de fundador reservado',
            },
            adminToken,
          )
        ).statusCode,
        400,
      );
      const body = account(),
        invite = await testInvitation(db, body.email, { status: 'TRIAL' });
      const result = await call('POST', '/v1/auth/register', {
        ...body,
        invitationCode: invite.invitationCode,
      });
      assert.equal(result.statusCode, 201);
      const id = result.json().tenantId;
      assert.ok(
        (await db.tx((sql) => sql.query('SELECT approved_at FROM licenses'), id))[0]!.approved_at,
      );
    },
  );
  await t.test(
    'el fundador se activa con invitación privada, contraseña propia y MFA confirmado',
    async () => {
      const founder = await issueFounderInvitation(db, 'jordygtbusiness@gmail.com');
      const body = { email: founder.email, invitationCode: founder.invitationCode };
      const start = await call('POST', '/v1/auth/founder/start', body);
      assert.equal(start.statusCode, 200, start.body);
      assert.equal(start.headers['cache-control'], 'no-store');
      const setup = start.json();
      let wrong = '000000';
      while (validTotpStep(setup.secret, wrong, -1) !== null)
        wrong = String(Number(wrong) + 1).padStart(6, '0');
      const complete = {
        ...body,
        challenge: setup.challenge,
        password: 'Contraseña propia de fundador 2026',
        code: wrong,
      };
      assert.equal(
        (await call('POST', '/v1/auth/founder/complete', complete)).json().error,
        'INVALID_MFA',
      );
      const currentCode = totp(setup.secret);
      const results = await Promise.all([
        call('POST', '/v1/auth/founder/complete', { ...complete, code: currentCode }),
        call('POST', '/v1/auth/founder/complete', { ...complete, code: currentCode }),
      ]);
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 403]);
      const session = results.find((r) => r.statusCode === 200)!.json().token;
      assert.equal((await call('GET', '/v1/me', undefined, session)).json().platformAdmin, true);
      assert.equal((await call('GET', '/v1/platform/tenants', undefined, session)).statusCode, 200);
      assert.equal((await call('GET', '/v1/branches', undefined, session)).statusCode, 403);
      assert.equal((await call('POST', '/v1/auth/founder/start', body)).statusCode, 403);
      // Desde la activación el superadmin necesita contraseña y un código nuevo del autenticador.
      const passwordOnly = await call('POST', '/v1/auth/login', { email: body.email, password: complete.password });
      assert.equal(passwordOnly.json().error, 'MFA_REQUIRED');
      const lastStep = Number((await db.tx((sql) => sql.query<{ mfa_last_step: string }>(
        'SELECT mfa_last_step FROM auth_users WHERE email=$1', [body.email])))[0]!.mfa_last_step);
      assert.ok(lastStep >= 0, 'el alta de fundador deja el autenticador confirmado');
      const withCode = await call('POST', '/v1/auth/login', { email: body.email, password: complete.password, code: totp(setup.secret, lastStep + 1) });
      assert.equal(withCode.statusCode, 200, withCode.body);
      const stored = (
        await db.tx((sql) =>
          sql.query(
            'SELECT consumed_at,mfa_secret,challenge_hash FROM access_invitations WHERE id=$1',
            [founder.id],
          ),
        )
      )[0]!;
      assert.ok(stored.consumed_at);
      assert.equal(stored.mfa_secret, null);
      assert.equal(stored.challenge_hash, null);
      await assert.rejects(issueFounderInvitation(db, body.email), /FOUNDER_ACCOUNT_EXISTS/);
    },
  );
  await t.test(
    'los intentos anónimos no agotan otra cuenta o invitación válida detrás del BFF',
    async () => {
      const isolated = await buildApp(db, { mfaKey });
      try {
        const send = (url: string, body: object) =>
          isolated.inject({ method: 'POST', url, payload: body, remoteAddress: '127.9.1.1' });
        // Fallos con cuentas inventadas cuentan para la IP (tope 20), no para cuentas reales.
        // Y el límite por cuenta usa el correo escrito: uno inventado se bloquea igual que uno real.
        for (let attempt = 0; attempt < 6; attempt++)
          assert.equal(
            (
              await send('/v1/auth/login', {
                email: randomUUID() + '@example.test',
                password: 'invalid',
              })
            ).statusCode,
            401,
          );
        const guessed = randomUUID() + '@example.test';
        for (let attempt = 0; attempt < 5; attempt++)
          assert.equal((await send('/v1/auth/login', { email: guessed, password: 'invalid' })).statusCode, 401);
        const locked = await send('/v1/auth/login', { email: guessed, password: 'invalid' });
        assert.equal(locked.statusCode, 429);
        assert.equal(locked.json().error, 'TOO_MANY_ATTEMPTS');
        assert.equal(
          (await send('/v1/auth/login', { email: owner.email, password: owner.password }))
            .statusCode,
          200,
        );
        for (let attempt = 0; attempt < 5; attempt++)
          assert.equal((await send('/v1/auth/register', {})).statusCode, 403);
        assert.equal((await send('/v1/auth/register', {})).statusCode, 429);
        const body = account(),
          invite = await testInvitation(db, body.email);
        assert.equal(
          (await send('/v1/auth/register', { ...body, invitationCode: invite.invitationCode }))
            .statusCode,
          201,
        );
      } finally {
        await isolated.close();
      }
    },
  );
  await t.test(
    'los listados administrativos no devuelven códigos y su auditoría es inmutable',
    async () => {
      const list = (await call('GET', '/v1/platform/invitations', undefined, adminToken)).json();
      assert.ok(
        list.every(
          (row: object) =>
            !('token_hash' in row) && !('invitationCode' in row) && !('mfa_secret' in row),
        ),
      );
      await assert.rejects(
        db.tx((sql) => sql.query("UPDATE platform_audit_events SET action='changed'")),
        /append-only|permission denied/i,
      );
    },
  );
});
