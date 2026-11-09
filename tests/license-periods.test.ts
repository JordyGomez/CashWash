import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

const dayMs = 86400000;
const iso = (value: unknown) => new Date(value as string).toISOString();

test('vigencia desde la activación, días adicionales, renovación automática y contraseñas flexibles', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }),
    app = await buildApp(db), adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query(
    "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [tokenHash(adminToken), adminId],
  ));
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token = adminToken,
    headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload: body, headers: { authorization: 'Bearer ' + token, ...headers } });
  const base = { status: 'ACTIVE', maxBranches: 2, maxEmployees: 5, modules: ['operations', 'employees'] };
  const commercial = (billingCycle: string) => ({ planName: 'Plan ' + billingCycle, billingCycle, priceMinor: 100000, currency: 'DOP' });
  async function register(license: object, password = 'Contraseña de prueba de vigencia 2026') {
    const email = randomUUID() + '@example.test';
    const issued = await call('POST', '/v1/platform/invitations', { email, license, reason: 'Contrato autorizado para prueba de vigencia' });
    assert.equal(issued.statusCode, 201, issued.body);
    const registered = await call('POST', '/v1/auth/register', {
      email, password, businessName: 'Vigencia ' + randomUUID().slice(0, 6), ownerName: 'Dueño', invitationCode: issued.json().invitationCode,
    });
    return { email, password, issued, registered, tenantId: registered.json().tenantId as string };
  }
  const licenseOf = async (tenantId: string) =>
    (await db.tx((sql) => sql.query<Record<string, any>>('SELECT * FROM licenses'), tenantId))[0]!;
  const periodEnd = async (start: string, cycle: string, periods = 1, tz = 'America/Santo_Domingo') =>
    (await db.tx((sql) => sql.query<{ end_at: Date | null }>(
      'SELECT license_period_end($1::timestamptz,$2,$3,$4) AS end_at', [start, cycle, periods, tz])))[0]!.end_at;
  const historyOf = async (tenantId: string) =>
    (await call('GET', '/v1/platform/tenants/' + tenantId + '/license/history?limit=50')).json().items as any[];

  await t.test('el cálculo suma meses en la hora local y respeta los meses cortos', async () => {
    // 15 de noviembre de 2026, 10:00 en Santo Domingo (UTC-4) → 15 de diciembre a la misma hora.
    assert.equal(iso(await periodEnd('2026-11-15T14:00:00Z', 'MONTHLY')), '2026-12-15T14:00:00.000Z');
    assert.equal(iso(await periodEnd('2027-01-31T14:00:00Z', 'MONTHLY')), '2027-02-28T14:00:00.000Z');
    assert.equal(iso(await periodEnd('2028-01-31T14:00:00Z', 'MONTHLY')), '2028-02-29T14:00:00.000Z');
    // Dos períodos se cuentan desde el inicio: el 31 se conserva en marzo.
    assert.equal(iso(await periodEnd('2027-01-31T14:00:00Z', 'MONTHLY', 2)), '2027-03-31T14:00:00.000Z');
    assert.equal(iso(await periodEnd('2026-11-30T14:00:00Z', 'QUARTERLY')), '2027-02-28T14:00:00.000Z');
    assert.equal(iso(await periodEnd('2026-08-31T14:00:00Z', 'SEMIANNUAL')), '2027-02-28T14:00:00.000Z');
    assert.equal(iso(await periodEnd('2028-02-29T14:00:00Z', 'ANNUAL')), '2029-02-28T14:00:00.000Z');
    assert.equal(await periodEnd('2026-11-15T14:00:00Z', 'CUSTOM'), null);
    // 30 nov 23:30 en Santo Domingo es 1 dic en UTC: el mes se cuenta con la fecha local.
    assert.equal(iso(await periodEnd('2026-12-01T03:30:00Z', 'MONTHLY')), '2026-12-31T03:30:00.000Z');
    assert.equal(iso(await periodEnd('2026-12-01T03:30:00Z', 'MONTHLY', 1, 'UTC')), '2027-01-01T03:30:00.000Z');
  });

  let monthly = '';
  await t.test('una invitación mensual no consume su período hasta que la empresa se activa', async () => {
    const r = await register({ ...base, commercial: commercial('MONTHLY'), expiresAt: new Date(Date.now() + 5 * dayMs).toISOString() });
    assert.equal(r.registered.statusCode, 201, r.registered.body);
    monthly = r.tenantId;
    const stored = (await db.tx((sql) => sql.query<{ license_terms: Record<string, unknown> }>(
      'SELECT license_terms FROM access_invitations WHERE email=$1', [r.email])))[0]!;
    assert.equal(stored.license_terms.expiresAt, undefined, 'el ciclo periódico no guarda una fecha fija');
    const license = await licenseOf(monthly);
    assert.ok(Math.abs(new Date(license.activated_at).getTime() - Date.now()) < 60000);
    assert.equal(iso(license.expires_at), iso(await periodEnd(iso(license.activated_at), 'MONTHLY')));
    assert.equal(iso(license.paid_through), iso(license.expires_at));
    const approved = (await historyOf(monthly)).find((e) => e.action === 'license.approved');
    assert.equal(approved.details.activatedAt, iso(license.activated_at));
    assert.equal(approved.details.expiresAt, iso(license.expires_at));
  });

  await t.test('trimestral calcula tres meses y personalizada exige su fecha', async () => {
    const quarterly = await register({ ...base, commercial: commercial('QUARTERLY') });
    assert.equal(quarterly.registered.statusCode, 201, quarterly.registered.body);
    const license = await licenseOf(quarterly.tenantId);
    assert.equal(iso(license.expires_at), iso(await periodEnd(iso(license.activated_at), 'QUARTERLY')));
    const missing = await call('POST', '/v1/platform/invitations', {
      email: randomUUID() + '@example.test', license: { ...base, commercial: commercial('CUSTOM') }, reason: 'Licencia personalizada sin fecha',
    });
    assert.equal(missing.statusCode, 400);
    const fixed = new Date(Date.now() + 40 * dayMs).toISOString();
    const custom = await register({ ...base, commercial: commercial('CUSTOM'), expiresAt: fixed });
    assert.equal(iso((await licenseOf(custom.tenantId)).expires_at), fixed);
  });

  await t.test('el superadmin concede días adicionales una sola vez y con auditoría', async () => {
    const before = await licenseOf(monthly);
    const path = '/v1/platform/tenants/' + monthly + '/license/extensions';
    const res = await call('POST', path, { version: before.version, days: 10, reason: 'Compensación por mantenimiento' });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(iso(res.json().expires_at), new Date(new Date(before.expires_at).getTime() + 10 * dayMs).toISOString());
    assert.equal(iso(res.json().paid_through), iso(before.paid_through), 'los días concedidos no cuentan como pagados');
    const twice = await call('POST', path, { version: before.version, days: 10, reason: 'Compensación por mantenimiento' });
    assert.equal(twice.json().error, 'STALE_VERSION');
    const event = (await historyOf(monthly)).find((e) => e.details.kind === 'extension');
    assert.equal(event.details.days, 10);
    for (const bad of [{ days: 0 }, { days: 366 }, { days: 1.5 }, { reason: 'corto' }])
      assert.equal((await call('POST', path, { version: res.json().version, days: 5, reason: 'Motivo suficientemente largo', ...bad })).statusCode, 400);
    const owner = await call('POST', '/v1/auth/login', { email: (await db.tx((sql) => sql.query<{ email: string }>(
      'SELECT email FROM auth_users WHERE tenant_id=$1', [monthly])))[0]!.email, password: 'Contraseña de prueba de vigencia 2026' });
    assert.equal((await call('POST', path, { version: res.json().version, days: 5, reason: 'Intento del propietario' }, owner.json().token)).statusCode, 403);
  });

  await t.test('una licencia vencida recibe los días desde hoy y una cancelada no los recibe', async () => {
    await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '20 days'"), monthly);
    const version = (await licenseOf(monthly)).version;
    const res = await call('POST', '/v1/platform/tenants/' + monthly + '/license/extensions', { version, days: 3, reason: 'Gracia comercial concedida' });
    assert.equal(res.statusCode, 200, res.body);
    const left = new Date(res.json().expires_at).getTime() - Date.now();
    assert.ok(left > 2.9 * dayMs && left < 3.1 * dayMs);
    await db.tx((sql) => sql.query("UPDATE licenses SET status='CANCELLED'"), monthly);
    const cancelled = await call('POST', '/v1/platform/tenants/' + monthly + '/license/extensions', {
      version: (await licenseOf(monthly)).version, days: 3, reason: 'Intento sobre licencia cancelada' });
    assert.equal(cancelled.json().error, 'LICENSE_CANCELLED');
    await db.tx((sql) => sql.query("UPDATE licenses SET status='ACTIVE'"), monthly);
  });

  await t.test('la renovación automática extiende una vez y el pago cubre primero lo renovado', async () => {
    const r = await register({ ...base, commercial: commercial('MONTHLY'), renewalMode: 'AUTOMATIC' });
    assert.equal(r.registered.statusCode, 201, r.registered.body);
    assert.equal((await licenseOf(r.tenantId)).renewal_mode, 'AUTOMATIC');
    // Período terminado hace 2 días y pagado solo hasta entonces.
    await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '2 days',paid_through=now()-interval '2 days'"), r.tenantId);
    const lapsed = await licenseOf(r.tenantId);
    const token = (await call('POST', '/v1/auth/login', { email: r.email, password: r.password })).json().token;
    const responses = await Promise.all(Array.from({ length: 5 }, () => call('GET', '/v1/tenant', undefined, token)));
    for (const response of responses) assert.equal(response.statusCode, 200, response.body);
    const renewed = await licenseOf(r.tenantId);
    assert.equal(iso(renewed.expires_at), iso(await periodEnd(iso(lapsed.expires_at), 'MONTHLY')));
    assert.equal(renewed.version, lapsed.version + 1);
    assert.equal(responses[4]!.json().license.readOnly, false);
    const automatic = (await historyOf(r.tenantId)).filter((e) => e.details.kind === 'automatic_renewal');
    assert.equal(automatic.length, 1, 'cinco peticiones simultáneas renuevan una sola vez');
    // El pago del período ya renovado no vuelve a extender el vencimiento.
    const paid = await call('POST', '/v1/platform/tenants/' + r.tenantId + '/license/payments',
      { version: renewed.version, amountMinor: 100000, currency: 'DOP', method: 'TRANSFER' }, adminToken,
      { 'idempotency-key': randomUUID() });
    assert.equal(paid.statusCode, 201, paid.body);
    assert.equal(iso(paid.json().payment.period_start), iso(lapsed.expires_at));
    assert.equal(iso(paid.json().license.expires_at), iso(renewed.expires_at));
    assert.equal(iso(paid.json().license.paid_through), iso(renewed.expires_at));
    // Con todo pagado, el siguiente pago sí adelanta un período.
    const next = await call('POST', '/v1/platform/tenants/' + r.tenantId + '/license/payments',
      { version: paid.json().license.version, amountMinor: 100000, currency: 'DOP', method: 'TRANSFER' }, adminToken,
      { 'idempotency-key': randomUUID() });
    assert.equal(iso(next.json().license.expires_at), iso(await periodEnd(iso(renewed.expires_at), 'MONTHLY')));
    // Una licencia manual vencida no se renueva sola.
    await db.tx((sql) => sql.query("UPDATE licenses SET renewal_mode='MANUAL',expires_at=now()-interval '1 day'"), r.tenantId);
    assert.equal((await call('GET', '/v1/tenant', undefined, token)).json().license.readOnly, true);
  });

  await t.test('la primera aprobación de una licencia nunca activada empieza su período ahora', async () => {
    await db.tx((sql) => sql.query("UPDATE licenses SET activated_at=NULL,expires_at=now()-interval '90 days'"), monthly);
    const license = await licenseOf(monthly);
    const patch = (over: object) => call('PATCH', '/v1/platform/tenants/' + monthly + '/license', {
      ...base, version: license.version, reason: 'Aprobación de la licencia pendiente', ...over });
    const custom = await patch({ commercial: commercial('CUSTOM') });
    assert.equal(custom.json().error, 'EXPIRES_AT_REQUIRED');
    const res = await patch({ commercial: commercial('MONTHLY') });
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(Math.abs(new Date(res.json().activated_at).getTime() - Date.now()) < 60000);
    assert.equal(iso(res.json().expires_at), iso(await periodEnd(iso(res.json().activated_at), 'MONTHLY')));
    const keep = await call('PATCH', '/v1/platform/tenants/' + monthly + '/license', {
      ...base, version: res.json().version, reason: 'Ajuste de límites sin tocar fechas', maxBranches: 3 });
    assert.equal(iso(keep.json().expires_at), iso(res.json().expires_at), 'omitir la fecha conserva el vencimiento');
    assert.equal(iso(keep.json().activated_at), iso(res.json().activated_at));
    const kinds = (await historyOf(monthly)).map((e) => e.details.kind);
    assert.ok(kinds.includes('activation') && kinds.includes('update'));
  });

  await t.test('las contraseñas admiten frases largas sin truncarse y respetan el mínimo', async () => {
    const short = await register({ ...base, commercial: commercial('MONTHLY') }, 'Corta7!');
    assert.equal(short.registered.statusCode, 400);
    const eight = await register({ ...base, commercial: commercial('MONTHLY') }, 'ocho1234');
    assert.equal(eight.registered.statusCode, 201, eight.registered.body);
    const phrase = 'una frase muy larga con espacios, tildes ñ y símbolos ✓ '.repeat(20).slice(0, 1024);
    assert.equal(phrase.length, 1024);
    const long = await register({ ...base, commercial: commercial('MONTHLY') }, phrase);
    assert.equal(long.registered.statusCode, 201, long.registered.body);
    assert.equal((await call('POST', '/v1/auth/login', { email: long.email, password: phrase })).statusCode, 200);
    // Si se truncara, cambiar el último carácter seguiría entrando.
    assert.equal((await call('POST', '/v1/auth/login', { email: long.email, password: phrase.slice(0, -1) + 'X' })).statusCode, 401);
    assert.equal((await register({ ...base, commercial: commercial('MONTHLY') }, phrase + 'x')).registered.statusCode, 400);
    const token = (await call('POST', '/v1/auth/login', { email: eight.email, password: 'ocho1234' })).json().token;
    const changed = await call('POST', '/v1/auth/password', { currentPassword: 'ocho1234', newPassword: 'nueva-08' }, token);
    assert.equal(changed.statusCode, 204, changed.body);
    assert.equal((await call('POST', '/v1/auth/login', { email: eight.email, password: 'nueva-08' })).statusCode, 200);
  });

  await t.test('el superadmin conserva el mínimo de 15 caracteres', async () => {
    const id = randomUUID(), email = randomUUID() + '@example.test', token = newToken();
    const { hashPassword } = await import('../apps/api/src/security.js');
    await db.tx(async (sql) => {
      await sql.query('INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret) VALUES($1,$2,$3,$4,true,$5)',
        [id, email, await hashPassword('Clave actual del superadmin 2026'), 'Superadmin', 'sin-uso']);
      await sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(token), id]);
    });
    const tooShort = await call('POST', '/v1/auth/password', { currentPassword: 'Clave actual del superadmin 2026', newPassword: 'solo-doce-12' }, token);
    assert.equal(tooShort.json().error, 'PASSWORD_TOO_SHORT');
  });
});
