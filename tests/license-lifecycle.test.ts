import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import { deliverPending, runMaintenance } from '../apps/api/src/reminders.js';
import type { EmailMessage, EmailProvider } from '../apps/api/src/email.js';

test('la licencia vence sola, bloquea el sistema, avisa por correo y avisa al reactivarse', async (t) => {
  const sent: EmailMessage[] = [];
  const email: { -readonly [K in keyof EmailProvider]: EmailProvider[K] } = { name: 'fake', configured: true, async send(m) { sent.push(m); return { ok: true, messageId: 'm' + sent.length }; } };
  const deps = { email, appOrigin: 'https://cashwash.example' };
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db, deps);
  const adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(adminToken), adminId]));
  let ip = 120;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token: string | null = adminToken, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.5.0.' + (ip++ % 250), headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
  const password = 'Contraseña de licencia automática 2026', reason = 'Contrato autorizado para la prueba';
  async function company(name: string) {
    const ownerEmail = randomUUID() + '@example.test';
    const tenantId = (await call('POST', '/v1/auth/signup', { businessName: name, ownerName: 'Dueño', email: ownerEmail, password, acceptTerms: true }, null)).json().tenantId as string;
    const token = (await call('POST', '/v1/auth/login', { email: ownerEmail, password }, null)).json().token as string;
    return { tenantId, token, ownerEmail };
  }
  const license = async (tenantId: string) => (await db.tx((sql) => sql.query<Record<string, any>>('SELECT * FROM licenses'), tenantId))[0]!;
  const notices = async (tenantId: string, kind: string) =>
    (await call('GET', '/v1/platform/reminders?kind=' + kind + '&tenantId=' + tenantId)).json().items as any[];
  const settle = async () => { await new Promise((r) => setTimeout(r, 50)); await deliverPending(db, deps); };
  const terms = (expiresAt: string) => ({
    status: 'ACTIVE', expiresAt, maxBranches: 5, maxEmployees: 5, modules: ['operations'],
    commercial: { planName: 'Plan mensual', billingCycle: 'MONTHLY', priceMinor: 150000, currency: 'DOP' }, reason,
  });

  // Primera activación: correo «ya está activo».
  const A = await company('Vence Sola');
  await call('PATCH', '/v1/platform/tenants/' + A.tenantId + '/license', { ...terms(new Date(Date.now() + 86400000).toISOString()), version: 1 });
  await settle();
  assert.equal((await notices(A.tenantId, 'LICENSE_ACTIVATED'))[0].status, 'SENT');
  assert.ok(sent.some((m) => m.to === A.ownerEmail && m.subject === 'Tu sistema CashWash ya está activo'));
  assert.equal((await call('POST', '/v1/branches', { name: 'Activa' }, A.token)).statusCode, 201);

  // Llega la fecha: en la siguiente consulta del cliente queda vencida, bloqueada y se le avisa.
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute'"), A.tenantId);
  const ctx = (await call('GET', '/v1/session/context', undefined, A.token)).json();
  assert.equal(ctx.license.status, 'EXPIRED');
  assert.equal(ctx.license.locked, true);
  assert.equal(ctx.license.readOnly, true);
  assert.equal((await license(A.tenantId)).status, 'EXPIRED', 'el estado guardado se actualizó solo');
  assert.equal((await call('POST', '/v1/branches', { name: 'Bloqueada' }, A.token)).json().error, 'LICENSE_READ_ONLY');
  assert.equal((await call('GET', '/v1/branches', undefined, A.token)).statusCode, 200, 'el historial se puede consultar');
  await settle();
  const expired = await notices(A.tenantId, 'LICENSE_EXPIRED');
  assert.equal(expired.length, 1);
  assert.equal(expired[0].status, 'SENT');
  const mail = sent.find((m) => m.to === A.ownerEmail && m.subject === 'Tu licencia de CashWash venció')!;
  assert.match(mail.text, /no se pueden registrar vehículos, cobros ni cambios/);
  await call('GET', '/v1/session/context', undefined, A.token);
  await settle();
  assert.equal((await notices(A.tenantId, 'LICENSE_EXPIRED')).length, 1, 'un solo correo por vencimiento');
  const history = (await call('GET', '/v1/platform/tenants/' + A.tenantId + '/license/history')).json().items;
  assert.equal(history[0].actor_name, 'Sistema CashWash');
  assert.equal(history[0].details.automatic, true);

  // Al registrar el pago vuelve a funcionar al instante y llega el correo «activado nuevamente».
  const current = await license(A.tenantId);
  const paid = await call('POST', '/v1/platform/tenants/' + A.tenantId + '/license/payments',
    { version: current.version, amountMinor: 150000, currency: 'DOP', method: 'TRANSFER' }, adminToken, { 'idempotency-key': randomUUID() });
  assert.equal(paid.statusCode, 201, paid.body);
  await settle();
  assert.equal((await notices(A.tenantId, 'LICENSE_REACTIVATED'))[0].status, 'SENT');
  assert.ok(sent.some((m) => m.to === A.ownerEmail && m.subject === 'Tu sistema CashWash fue activado nuevamente'));
  const back = (await call('GET', '/v1/session/context', undefined, A.token)).json();
  assert.equal(back.license.locked, false);
  assert.equal((await call('POST', '/v1/branches', { name: 'De vuelta' }, A.token)).statusCode, 201);

  // Con gracia acordada: al vencer pasa a «período de gracia» y sigue funcionando hasta que termine.
  const G = await company('Con Gracia');
  await call('PATCH', '/v1/platform/tenants/' + G.tenantId + '/license', { ...terms(new Date(Date.now() + 86400000).toISOString()), version: 1, graceUntil: new Date(Date.now() + 3 * 86400000).toISOString() });
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute'"), G.tenantId);
  const grace = (await call('GET', '/v1/session/context', undefined, G.token)).json().license;
  assert.equal(grace.status, 'GRACE_PERIOD');
  assert.equal(grace.locked, false);
  assert.equal((await license(G.tenantId)).status, 'GRACE_PERIOD');
  assert.equal((await call('POST', '/v1/branches', { name: 'En gracia' }, G.token)).statusCode, 201);

  // Sin que nadie entre: el trabajo programado la vence y encola el correo.
  const J = await company('Nadie Entra');
  await call('POST', '/v1/platform/tenants/' + J.tenantId + '/trial', { version: 1, days: 3, modules: ['operations'], maxBranches: 1, maxEmployees: 1, reason });
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 hour'"), J.tenantId);
  const run = await runMaintenance(db, deps, 'MANUAL');
  assert.ok(run.summary.licensesUpdated >= 1);
  assert.equal((await license(J.tenantId)).status, 'EXPIRED');
  assert.ok(sent.some((m) => m.to === J.ownerEmail && m.subject === 'Tu prueba gratuita de CashWash terminó'));

  // Si se reactiva antes de enviar el correo de vencimiento, ese correo se cancela.
  const R = await company('Cambio Rápido');
  await call('PATCH', '/v1/platform/tenants/' + R.tenantId + '/license', { ...terms(new Date(Date.now() + 86400000).toISOString()), version: 1 });
  email.configured = false;
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute'"), R.tenantId);
  await call('GET', '/v1/session/context', undefined, R.token);
  await settle();
  email.configured = true;
  const r = await license(R.tenantId);
  await call('PATCH', '/v1/platform/tenants/' + R.tenantId + '/license', { ...terms(new Date(Date.now() + 86400000).toISOString()), version: r.version });
  await settle();
  assert.equal((await notices(R.tenantId, 'LICENSE_EXPIRED'))[0].status, 'CANCELLED');
  assert.equal((await notices(R.tenantId, 'LICENSE_REACTIVATED'))[0].status, 'SENT');
  assert.ok(!sent.some((m) => m.to === R.ownerEmail && m.subject === 'Tu licencia de CashWash venció'));

  // Con renovación automática acordada no se bloquea ni se avisa: el período continúa solo.
  const Au = await company('Renueva Sola');
  await call('PATCH', '/v1/platform/tenants/' + Au.tenantId + '/license', { ...terms(new Date(Date.now() + 86400000).toISOString()), version: 1, renewalMode: 'AUTOMATIC' });
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute'"), Au.tenantId);
  const renewed = (await call('GET', '/v1/session/context', undefined, Au.token)).json().license;
  assert.equal(renewed.locked, false);
  assert.equal(renewed.status, 'ACTIVE');
  const stored = await license(Au.tenantId);
  assert.ok(new Date(stored.expires_at).getTime() > Date.now(), 'el vencimiento avanzó al siguiente período');
  await runMaintenance(db, deps, 'MANUAL');
  await settle();
  assert.equal((await notices(Au.tenantId, 'LICENSE_EXPIRED')).length, 0);
  assert.equal((await call('GET', '/v1/subscription', undefined, Au.token)).json().renewalMode, 'AUTOMATIC');
});
