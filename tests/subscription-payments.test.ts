import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

// Día 10 a las 12:00 UTC, N meses después del actual: sin recortes de fin de mes y sin
// cambio de hora en America/Santo_Domingo, por lo que la suma de meses es exacta.
const today = new Date();
const monthDay = (offset: number) =>
  new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 10, 12));

test('cobros manuales de suscripción: renovación, idempotencia, versión, aislamiento e inmutabilidad', async (t) => {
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
  const terms = {
    status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000).toISOString(),
    maxBranches: 3, maxEmployees: 8, modules: ['operations', 'employees'],
    commercial: { planName: 'Plan mensual', billingCycle: 'MONTHLY', priceMinor: 129900, currency: 'DOP' },
  };
  const password = 'Contraseña de cobros para prueba 2026';
  async function register(name: string) {
    const email = randomUUID() + '@example.test';
    const issued = await call('POST', '/v1/platform/invitations', {
      email, license: terms, reason: 'Contrato autorizado para prueba de cobros',
    });
    assert.equal(issued.statusCode, 201, issued.body);
    const registered = await call('POST', '/v1/auth/register', {
      email, password, businessName: name, ownerName: 'Propietario', invitationCode: issued.json().invitationCode,
    });
    assert.equal(registered.statusCode, 201, registered.body);
    const login = await call('POST', '/v1/auth/login', { email, password });
    assert.equal(login.statusCode, 200, login.body);
    return { tenantId: registered.json().tenantId as string, ownerToken: login.json().token as string };
  }
  const licenseOf = async (tenantId: string) =>
    (await db.tx((sql) => sql.query<Record<string, any>>('SELECT * FROM licenses'), tenantId))[0]!;
  const paymentsOf = async (tenantId: string) =>
    (await db.tx((sql) => sql.query<{ id: string }>('SELECT id FROM subscription_payments'), tenantId));
  async function patchLicense(tenantId: string, over: Record<string, unknown>) {
    const res = await call('PATCH', '/v1/platform/tenants/' + tenantId + '/license', {
      ...terms, version: (await licenseOf(tenantId)).version, reason: 'Ajuste de condiciones para prueba', ...over,
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  }
  const base = '/v1/platform/tenants/';
  const pay = async (tenantId: string, body: object, key: string = randomUUID(), token = adminToken) =>
    call('POST', base + tenantId + '/license/payments', body, token, { 'idempotency-key': key });
  const sample = { amountMinor: 129900, currency: 'DOP', method: 'TRANSFER', reference: 'TRF-0001' };
  const A = await register('Cobros A'), B = await register('Cobros B');
  const iso = (value: unknown) => new Date(value as string).toISOString();

  await t.test('la vista previa calcula el período sin escribir nada', async () => {
    await patchLicense(A.tenantId, { expiresAt: monthDay(2).toISOString() });
    const version = (await licenseOf(A.tenantId)).version;
    const one = await call('POST', base + A.tenantId + '/license/payments/preview', { version });
    assert.equal(one.statusCode, 200, one.body);
    assert.equal(one.json().periodStart, monthDay(2).toISOString());
    assert.equal(one.json().periodEnd, monthDay(3).toISOString());
    assert.equal(one.json().statusAfter, 'ACTIVE');
    const three = await call('POST', base + A.tenantId + '/license/payments/preview', { version, periods: 3 });
    assert.equal(three.json().periodEnd, monthDay(5).toISOString());
    assert.equal((await paymentsOf(A.tenantId)).length, 0);
    assert.equal((await licenseOf(A.tenantId)).version, version);
  });

  await t.test('un pago mensual extiende desde el vencimiento vigente y deja historial', async () => {
    const before = await licenseOf(A.tenantId), key = randomUUID();
    const res = await pay(A.tenantId, { ...sample, version: before.version, note: 'Pago de prueba' }, key);
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(res.headers['idempotent-replayed'], 'false');
    const { payment, license } = res.json();
    assert.equal(payment.amount_minor, 129900);
    assert.equal(payment.periods, 1);
    assert.equal(payment.plan_name, 'Plan mensual');
    assert.equal(iso(payment.period_start), monthDay(2).toISOString());
    assert.equal(iso(payment.period_end), monthDay(3).toISOString());
    assert.equal(iso(license.expires_at), monthDay(3).toISOString());
    assert.equal(license.status, 'ACTIVE');
    assert.equal(license.grace_until, null);
    assert.equal(license.version, before.version + 1);
    assert.equal(license.approved_by, adminId);
    const list = await call('GET', base + A.tenantId + '/license/payments');
    assert.equal(list.statusCode, 200, list.body);
    assert.equal(list.json().items.length, 1);
    assert.equal(list.json().items[0].recorded_by_name, 'Operador de pruebas');
    assert.equal(list.json().items[0].amount_minor, 129900);
    const history = await call('GET', base + A.tenantId + '/license/history?limit=50');
    const event = history.json().items.find((e: any) => e.details.payment?.id === payment.id);
    assert.ok(event, 'el pago aparece en el historial de licencia');
    assert.match(event.details.reason, /transferencia.*1299\.00 DOP.*TRF-0001/);
  });

  await t.test('repetir la solicitud no cobra ni extiende dos veces; otra solicitud con la misma clave es conflicto', async () => {
    const before = await licenseOf(A.tenantId), key = randomUUID(), stale = before.version;
    const first = await pay(A.tenantId, { ...sample, version: stale }, key);
    assert.equal(first.statusCode, 201, first.body);
    const afterFirst = await licenseOf(A.tenantId);
    const again = await pay(A.tenantId, { ...sample, version: stale }, key);
    assert.equal(again.statusCode, 200, again.body);
    assert.equal(again.headers['idempotent-replayed'], 'true');
    assert.equal(again.json().payment.id, first.json().payment.id);
    assert.equal((await licenseOf(A.tenantId)).version, afterFirst.version);
    assert.equal(iso((await licenseOf(A.tenantId)).expires_at), iso(afterFirst.expires_at));
    const conflict = await pay(A.tenantId, { ...sample, amountMinor: 1, version: stale }, key);
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().error, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await paymentsOf(A.tenantId)).length, 2);
  });

  await t.test('el período anual suma doce meses por cada período pagado', async () => {
    await patchLicense(A.tenantId, {
      expiresAt: monthDay(2).toISOString(),
      commercial: { planName: 'Plan anual', billingCycle: 'ANNUAL', priceMinor: 1000000, currency: 'DOP' },
    });
    const res = await pay(A.tenantId, { ...sample, periods: 2, version: (await licenseOf(A.tenantId)).version });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(iso(res.json().license.expires_at), monthDay(2 + 24).toISOString());
    assert.equal(res.json().payment.billing_cycle, 'ANNUAL');
  });

  await t.test('la licencia personalizada exige fecha de vencimiento y la mensual la rechaza', async () => {
    await patchLicense(A.tenantId, {
      expiresAt: monthDay(2).toISOString(),
      commercial: { planName: 'Acuerdo especial', billingCycle: 'CUSTOM', priceMinor: null, currency: 'DOP' },
    });
    const version = (await licenseOf(A.tenantId)).version;
    const missing = await pay(A.tenantId, { ...sample, version });
    assert.equal(missing.json().error, 'PERIOD_END_REQUIRED');
    assert.equal((await pay(A.tenantId, { ...sample, version, periods: 2 })).json().error, 'PERIOD_END_REQUIRED');
    assert.equal((await pay(A.tenantId, { ...sample, version, periodEnd: monthDay(1).toISOString() })).json().error, 'PERIOD_END_INVALID');
    assert.equal((await pay(A.tenantId, { ...sample, version, periodEnd: monthDay(2 + 12 * 11).toISOString() })).json().error, 'PERIOD_TOO_LONG');
    const ok = await pay(A.tenantId, { ...sample, version, periodEnd: monthDay(9).toISOString() });
    assert.equal(ok.statusCode, 201, ok.body);
    assert.equal(iso(ok.json().license.expires_at), monthDay(9).toISOString());
    await patchLicense(A.tenantId, {
      expiresAt: monthDay(2).toISOString(),
      commercial: { planName: 'Plan mensual', billingCycle: 'MONTHLY', priceMinor: 129900, currency: 'DOP' },
    });
    const notAllowed = await pay(A.tenantId, { ...sample, version: (await licenseOf(A.tenantId)).version, periodEnd: monthDay(9).toISOString() });
    assert.equal(notAllowed.json().error, 'PERIOD_END_NOT_ALLOWED');
  });

  await t.test('una licencia vencida renueva desde hoy y vuelve a permitir escrituras', async () => {
    await patchLicense(B.tenantId, { status: 'EXPIRED', expiresAt: new Date(Date.now() - 5 * 86400000).toISOString() });
    assert.equal((await call('POST', '/v1/branches', { name: 'Sin licencia' }, B.ownerToken)).json().error, 'LICENSE_READ_ONLY');
    const res = await pay(B.tenantId, { ...sample, version: (await licenseOf(B.tenantId)).version });
    assert.equal(res.statusCode, 201, res.body);
    const start = new Date(res.json().payment.period_start).getTime(), end = new Date(res.json().payment.period_end).getTime();
    assert.ok(Math.abs(start - Date.now()) < 60000, 'el período empieza hoy, no en la fecha vencida');
    assert.ok(end - Date.now() > 27 * 86400000 && end - Date.now() < 32 * 86400000, 'dura un mes');
    assert.equal((await call('GET', '/v1/tenant', undefined, B.ownerToken)).json().license.readOnly, false);
  });

  await t.test('una versión obsoleta o una licencia cancelada no registran pagos', async () => {
    const count = (await paymentsOf(A.tenantId)).length, current = await licenseOf(A.tenantId);
    const stale = await pay(A.tenantId, { ...sample, version: current.version - 1 });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error, 'STALE_VERSION');
    await patchLicense(A.tenantId, { status: 'CANCELLED' });
    const cancelled = await pay(A.tenantId, { ...sample, version: (await licenseOf(A.tenantId)).version });
    assert.equal(cancelled.statusCode, 409);
    assert.equal(cancelled.json().error, 'LICENSE_CANCELLED');
    assert.equal((await call('POST', base + A.tenantId + '/license/payments/preview', { version: (await licenseOf(A.tenantId)).version })).json().error, 'LICENSE_CANCELLED');
    assert.equal((await paymentsOf(A.tenantId)).length, count);
    await patchLicense(A.tenantId, { status: 'ACTIVE' });
  });

  await t.test('los datos inválidos no registran pagos', async () => {
    const version = (await licenseOf(A.tenantId)).version, count = (await paymentsOf(A.tenantId)).length;
    for (const bad of [
      { ...sample, amountMinor: 0 }, { ...sample, amountMinor: -5 }, { ...sample, amountMinor: 12.5 },
      { ...sample, amountMinor: 100000000000 }, { ...sample, currency: 'EUR' }, { ...sample, method: 'BITCOIN' },
      { ...sample, reference: '' }, { ...sample, reference: 'x'.repeat(121) }, { ...sample, note: 'x'.repeat(501) },
      { ...sample, periods: 0 }, { ...sample, periods: 25 }, { ...sample, extra: true },
    ]) assert.equal((await pay(A.tenantId, { ...bad, version })).statusCode, 400, JSON.stringify(bad));
    assert.equal((await pay(A.tenantId, sample)).statusCode, 400, 'sin versión');
    assert.equal((await call('POST', base + A.tenantId + '/license/payments', { ...sample, version })).statusCode, 400, 'sin clave idempotente');
    assert.equal((await pay(A.tenantId, { ...sample, version }, 'no-es-uuid')).statusCode, 400);
    assert.equal((await paymentsOf(A.tenantId)).length, count);
  });

  await t.test('solo un superadmin registra o consulta pagos', async () => {
    const version = (await licenseOf(A.tenantId)).version;
    assert.equal((await pay(A.tenantId, { ...sample, version }, randomUUID(), A.ownerToken)).statusCode, 403);
    assert.equal((await call('POST', base + A.tenantId + '/license/payments/preview', { version }, A.ownerToken)).statusCode, 403);
    assert.equal((await call('GET', base + A.tenantId + '/license/payments', undefined, A.ownerToken)).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: base + A.tenantId + '/license/payments' })).statusCode, 401);
  });

  await t.test('la lista se pagina, está aislada por empresa y las filas no se pueden alterar', async () => {
    const all = await paymentsOf(A.tenantId);
    assert.ok(all.length >= 3);
    const first = await call('GET', base + A.tenantId + '/license/payments?limit=1');
    assert.equal(first.json().items.length, 1);
    assert.equal(first.json().hasMore, true);
    const second = await call('GET', base + A.tenantId + '/license/payments?limit=1&cursor=' + first.json().nextCursor);
    assert.equal(second.json().items.length, 1);
    assert.notEqual(second.json().items[0].id, first.json().items[0].id);
    assert.equal((await call('GET', base + A.tenantId + '/license/payments?cursor=' + randomUUID())).statusCode, 404);
    // El pago de A no existe para B, ni siquiera como cursor.
    assert.equal((await call('GET', base + B.tenantId + '/license/payments?cursor=' + first.json().items[0].id)).statusCode, 404);
    assert.equal((await paymentsOf(B.tenantId)).length, 1);
    await assert.rejects(db.tx((sql) => sql.query("UPDATE subscription_payments SET note='alterada'"), A.tenantId));
    await assert.rejects(db.tx((sql) => sql.query('DELETE FROM subscription_payments'), A.tenantId));
    assert.equal((await paymentsOf(A.tenantId)).length, all.length);
  });
});
