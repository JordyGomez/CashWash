import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { encryptSecret, hashPassword, newTotpSecret, totp } from '../apps/api/src/security.js';

test('superadmin con segundo factor obligatorio y límite de intentos compartido', async (t) => {
  const mfaKey = randomBytes(32).toString('hex');
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db, { mfaKey });
  t.after(async () => { await app.close(); await db.close(); });
  const password = 'Clave del superadmin para pruebas 2026';
  const encoded = await hashPassword(password);
  async function admin(confirmed: boolean) {
    const id = randomUUID(), email = randomUUID() + '@example.test', secret = newTotpSecret();
    // Un superadmin que ya usó su autenticador tiene un paso confirmado (>= 0); uno nuevo, -1.
    await db.tx((sql) => sql.query(
      'INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret,mfa_last_step) VALUES ($1,$2,$3,$4,true,$5,$6)',
      [id, email, encoded, 'Superadmin', encryptSecret(secret, mfaKey), confirmed ? 0 : -1]));
    return { id, email, secret };
  }
  const login = (body: object, ip = '198.51.100.10') =>
    app.inject({ method: 'POST', url: '/v1/auth/login', payload: body, remoteAddress: ip });
  const step = Math.floor(Date.now() / 30000);

  await t.test('un superadmin confirmado necesita su código y no puede reutilizarlo', async () => {
    const a = await admin(true);
    assert.equal((await login({ email: a.email, password })).json().error, 'MFA_REQUIRED');
    assert.equal((await login({ email: a.email, password, code: '000000' === totp(a.secret) ? '111111' : '000000' })).json().error, 'INVALID_MFA');
    const code = totp(a.secret, step);
    const ok = await login({ email: a.email, password, code });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.match(ok.json().token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await login({ email: a.email, password, code })).json().error, 'INVALID_MFA', 'el mismo código no sirve dos veces');
  });

  await t.test('un superadmin sin confirmar configura un autenticador nuevo y queda protegido', async () => {
    const a = await admin(false);
    const first = await login({ email: a.email, password });
    assert.equal(first.statusCode, 401);
    assert.equal(first.json().error, 'MFA_ENROLLMENT_REQUIRED');
    const secret = first.json().enrollment.secret as string;
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.notEqual(secret, a.secret, 'la clave nueva no es la antigua sin confirmar');
    assert.match(first.json().enrollment.uri, /^otpauth:\/\/totp\/CashWash:.+secret=[A-Z2-7]{32}&issuer=CashWash$/);
    // Repetir sin código mientras no caduca devuelve la misma clave, no una nueva.
    assert.equal((await login({ email: a.email, password })).json().enrollment.secret, secret);
    assert.equal((await login({ email: a.email, password, code: totp(a.secret, step) })).json().error, 'INVALID_MFA', 'la clave antigua no sirve para el alta');
    const ok = await login({ email: a.email, password, code: totp(secret, step) });
    assert.equal(ok.statusCode, 200, ok.body);
    const row = (await db.tx((sql) => sql.query<{ mfa_last_step: string; mfa_pending_secret: string | null }>(
      'SELECT mfa_last_step,mfa_pending_secret FROM auth_users WHERE id=$1', [a.id])))[0]!;
    assert.ok(Number(row.mfa_last_step) >= 0);
    assert.equal(row.mfa_pending_secret, null);
    // Desde ahora el código es obligatorio: ya no se ofrece otra alta.
    assert.equal((await login({ email: a.email, password })).json().error, 'MFA_REQUIRED');
    const audit = await db.tx((sql) => sql.query("SELECT 1 FROM platform_audit_events WHERE action='mfa.enrolled' AND resource_id=$1", [a.id]));
    assert.equal(audit.length, 1);
  });

  await t.test('cinco fallos bloquean la cuenta solo desde esa IP; el acceso correcto limpia el contador', async () => {
    const a = await admin(true), attacker = '203.0.113.7', owner = '198.51.100.44';
    for (let i = 0; i < 5; i++)
      assert.equal((await login({ email: a.email, password: 'clave equivocada ' + i }, attacker)).json().error, 'INVALID_CREDENTIALS');
    const blocked = await login({ email: a.email, password, code: totp(a.secret, step) }, attacker);
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.json().error, 'TOO_MANY_ATTEMPTS');
    // El atacante no deja fuera a la dueña de la cuenta, que entra desde otra dirección.
    const fromOwner = await login({ email: a.email, password, code: totp(a.secret, step + 1) }, owner);
    assert.equal(fromOwner.statusCode, 200, fromOwner.body);
    // Los códigos equivocados también cuentan como fallos.
    for (let i = 0; i < 4; i++)
      assert.equal((await login({ email: a.email, password: 'otra equivocada ' + i }, owner)).statusCode, 401);
    const ok = await login({ email: a.email, password, code: totp(a.secret, step - 1) }, owner);
    assert.equal(ok.statusCode, 401, 'paso anterior ya superado: código rechazado');
    assert.equal((await login({ email: a.email, password }, owner)).statusCode, 429);
  });

  await t.test('veinte fallos desde una IP la bloquean para cualquier cuenta, incluso inexistente', async () => {
    const ip = '192.0.2.99';
    for (let i = 0; i < 20; i++)
      assert.equal((await login({ email: randomUUID() + '@example.test', password: 'no existe ' + i }, ip)).statusCode, 401);
    const a = await admin(true);
    assert.equal((await login({ email: a.email, password }, ip)).json().error, 'TOO_MANY_ATTEMPTS');
    assert.equal((await login({ email: a.email, password }, '192.0.2.100')).json().error, 'MFA_REQUIRED', 'otra IP no está afectada');
    const stored = await db.tx((sql) => sql.query<{ n: number }>("SELECT count(*)::int AS n FROM login_failures WHERE client_ip=$1", [ip]));
    assert.equal(stored[0]!.n, 20);
  });

  await t.test('el rol de ejecución puede purgar intentos pero no editarlos', async () => {
    await assert.rejects(db.tx((sql) => sql.query("UPDATE login_failures SET client_ip='0.0.0.0'")));
    await db.tx((sql) => sql.query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'"));
  });
});
