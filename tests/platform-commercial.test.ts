import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import type { EmailMessage, EmailProvider, EmailResult } from '../apps/api/src/email.js';

const day = 86400000;
// Mediodía en Santo Domingo (UTC-4, sin horario de verano) dentro de N días de calendario.
function noonIn(days: number) {
  const local = new Date(Date.now() - 4 * 3600000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, 16));
}
function fakeEmail(results: EmailResult[] = []) {
  const sent: EmailMessage[] = [];
  const provider: EmailProvider & { sent: EmailMessage[]; configured: boolean } = {
    name: 'fake', configured: true, sent,
    async send(message) { sent.push(message); return results.shift() ?? { ok: true, messageId: 'msg-' + sent.length }; },
  };
  return provider;
}

test('altas, pruebas gratuitas, suscripción, recordatorios y reparto', async (t) => {
  const email = fakeEmail();
  const cronSecret = 'secreto-de-cron-de-prueba-'.padEnd(40, 'x');
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL });
  const app = await buildApp(db, { email, appOrigin: 'https://cashwash.example', cronSecret });
  const adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(adminToken), adminId]));
  let ip = 10;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token: string | null = adminToken, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.9.0.' + (ip++ % 250), headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
  const password = 'Contraseña larga de propietario 2026';
  const licenseOf = async (tenantId: string) => (await db.tx((sql) => sql.query<Record<string, any>>('SELECT * FROM licenses'), tenantId))[0]!;
  const login = async (address: string, secret = password) => call('POST', '/v1/auth/login', { email: address, password: secret }, null);
  async function signup(name: string) {
    const address = randomUUID() + '@example.test';
    const res = await call('POST', '/v1/auth/signup', { businessName: name, ownerName: 'Dueña ' + name, email: address, password }, null);
    assert.equal(res.statusCode, 201, res.body);
    const session = await login(address);
    assert.equal(session.statusCode, 200, session.body);
    return { tenantId: res.json().tenantId as string, email: address, token: session.json().token as string };
  }
  const reason = 'Autorizado por LosYordis para prueba';

  await t.test('autorregistro: empresa creada con licencia pendiente y sin escrituras', async () => {
    const A = await signup('Autoregistro A');
    const license = await licenseOf(A.tenantId);
    assert.equal(license.status, 'PENDING_APPROVAL');
    assert.equal(license.approved_at, null);
    const context = await call('GET', '/v1/session/context', undefined, A.token);
    assert.equal(context.json().license.approved, false);
    assert.equal(context.json().license.readOnly, true);
    const branch = await call('POST', '/v1/branches', { name: 'Otra' }, A.token);
    assert.equal(branch.statusCode, 403);
    assert.equal(branch.json().error, 'LICENSE_READ_ONLY');
    const tenant = await db.tx((sql) => sql.query<{ registration_source: string }>('SELECT registration_source FROM tenants'), A.tenantId);
    assert.equal(tenant[0]!.registration_source, 'SELF_SERVICE');
    const again = await call('POST', '/v1/auth/signup', { businessName: 'Copia', ownerName: 'X', email: A.email, password }, null);
    assert.equal(again.statusCode, 409);
    const founder = await call('POST', '/v1/auth/signup', { businessName: 'Copia', ownerName: 'X', email: 'yordilewis@gmail.com', password }, null);
    assert.equal(founder.statusCode, 409);
    const weak = await call('POST', '/v1/auth/signup', { businessName: 'Débil', ownerName: 'X', email: randomUUID() + '@example.test', password: 'corta' }, null);
    assert.equal(weak.statusCode, 400);
  });

  await t.test('prueba gratis: otorgar, no pisar contratos, extender, finalizar y convertir', async () => {
    const A = await signup('Prueba A');
    const base = '/v1/platform/tenants/' + A.tenantId;
    const grant = { days: 7, modules: ['operations', 'employees', 'billing'], maxBranches: 2, maxEmployees: 6, reason };
    const noAdmin = await call('POST', base + '/trial', { ...grant, version: 1 }, A.token);
    assert.equal(noAdmin.statusCode, 403);
    const stale = await call('POST', base + '/trial', { ...grant, version: 99 });
    assert.equal(stale.statusCode, 409);
    const tooLong = await call('POST', base + '/trial', { ...grant, days: 91, version: 1 });
    assert.equal(tooLong.statusCode, 400);
    const granted = await call('POST', base + '/trial', { ...grant, version: 1 });
    assert.equal(granted.statusCode, 200, granted.body);
    assert.equal(granted.json().status, 'TRIAL');
    const expires = Date.parse(granted.json().expires_at);
    assert.ok(Math.abs(expires - (Date.now() + 7 * day)) < 60000);
    assert.equal((await call('POST', '/v1/branches', { name: 'Segunda' }, A.token)).statusCode, 201);
    const twice = await call('POST', base + '/trial', { ...grant, version: granted.json().version });
    assert.equal(twice.json().error, 'TRIAL_ACTIVE');
    const extended = await call('POST', base + '/trial/extend', { version: granted.json().version, days: 3, reason });
    assert.equal(extended.statusCode, 200, extended.body);
    assert.ok(Math.abs(Date.parse(extended.json().expires_at) - (expires + 3 * day)) < 2000);
    const ended = await call('POST', base + '/trial/end', { version: extended.json().version, reason });
    assert.equal(ended.json().status, 'EXPIRED');
    assert.equal((await call('POST', '/v1/branches', { name: 'Tercera' }, A.token)).json().error, 'LICENSE_READ_ONLY');
    const regrant = await call('POST', base + '/trial', { ...grant, days: 14, version: ended.json().version });
    assert.equal(regrant.statusCode, 200);
    const converted = await call('POST', base + '/trial/convert', {
      version: regrant.json().version, expiresAt: new Date(Date.now() + 90 * day).toISOString(),
      commercial: { planName: 'Plan trimestral', billingCycle: 'QUARTERLY', priceMinor: 450000, currency: 'DOP' },
      modules: ['operations', 'billing'], maxBranches: 2, maxEmployees: 6, reason,
    });
    assert.equal(converted.statusCode, 200, converted.body);
    assert.equal(converted.json().status, 'ACTIVE');
    assert.equal(converted.json().billing_cycle, 'QUARTERLY');
    // Un contrato vigente no puede reemplazarse con una prueba.
    const blocked = await call('POST', base + '/trial', { ...grant, version: converted.json().version });
    assert.equal(blocked.json().error, 'ACTIVE_CONTRACT');
    const notTrial = await call('POST', base + '/trial/extend', { version: converted.json().version, days: 3, reason });
    assert.equal(notTrial.json().error, 'NOT_A_TRIAL');
    const history = await call('GET', base + '/license/history');
    const actions = history.json().items.map((i: any) => i.details.trial?.action).filter(Boolean);
    assert.deepEqual(actions, ['CONVERTED', 'GRANTED', 'ENDED', 'EXTENDED', 'GRANTED']);
  });

  await t.test('licencia: ciclos nuevos, próxima fecha de pago y renovación automática bloqueada', async () => {
    const A = await signup('Ciclos A');
    const base = '/v1/platform/tenants/' + A.tenantId + '/license';
    const terms = {
      status: 'ACTIVE', expiresAt: new Date(Date.now() + 180 * day).toISOString(), maxBranches: 1, maxEmployees: 5,
      modules: ['operations'], commercial: { planName: 'Semestral', billingCycle: 'SEMIANNUAL', priceMinor: 600000, currency: 'DOP' }, reason,
    };
    const auto = await call('PATCH', base, { ...terms, version: 1, autoRenew: true });
    assert.equal(auto.json().error, 'AUTO_RENEW_UNAVAILABLE');
    const next = new Date(Date.now() + 30 * day).toISOString();
    const saved = await call('PATCH', base, { ...terms, version: 1, nextPaymentAt: next });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(new Date(saved.json().next_payment_at).toISOString(), next);
    const kept = await call('PATCH', base, { ...terms, version: saved.json().version });
    assert.equal(new Date(kept.json().next_payment_at).toISOString(), next, 'omitir la fecha la conserva');
    const sub = await call('GET', '/v1/subscription', undefined, A.token);
    assert.equal(sub.statusCode, 200, sub.body);
    assert.equal(sub.json().nextPaymentAt, next);
    assert.equal(sub.json().nextPaymentSource, 'SCHEDULED');
    assert.equal(sub.json().expiresAt, terms.expiresAt);
    assert.equal(sub.json().autoRenew, false);
    assert.equal(sub.json().priceMinor, 600000);
    const preview = await call('POST', base + '/payments/preview', { version: kept.json().version, periods: 1 });
    assert.equal(preview.statusCode, 200, preview.body);
    assert.ok(Math.abs(Date.parse(preview.json().periodEnd) - Date.parse(terms.expiresAt) - 182 * day) < 4 * day, 'semestral suma 6 meses');
  });

  await t.test('empresa creada por superadmin: acceso inicial privado y de un solo uso', async () => {
    const ownerEmail = randomUUID() + '@example.test';
    const body = { businessName: 'Cliente Asistido', legalName: 'Cliente Asistido SRL', rnc: '131880738', ownerName: 'Don Cliente', ownerEmail, reason };
    const forbidden = await call('POST', '/v1/platform/tenants', body, null);
    assert.equal(forbidden.statusCode, 401);
    const created = await call('POST', '/v1/platform/tenants', body);
    assert.equal(created.statusCode, 201, created.body);
    const { tenantId, accessCode } = created.json();
    assert.match(accessCode, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(created.headers['cache-control'], 'no-store');
    assert.equal((await login(ownerEmail, 'cualquier-contraseña-larga-123')).statusCode, 401, 'la cuenta está inactiva hasta activarla');
    const reissued = await call('POST', '/v1/platform/tenants/' + tenantId + '/owner-access', { reason });
    assert.equal(reissued.statusCode, 201);
    const old = await call('POST', '/v1/auth/owner-access', { email: ownerEmail, invitationCode: accessCode, password }, null);
    assert.equal(old.statusCode, 403, 'el código anterior quedó revocado');
    const claim = await call('POST', '/v1/auth/owner-access', { email: ownerEmail, invitationCode: reissued.json().accessCode, password }, null);
    assert.equal(claim.statusCode, 201, claim.body);
    const replay = await call('POST', '/v1/auth/owner-access', { email: ownerEmail, invitationCode: reissued.json().accessCode, password }, null);
    assert.equal(replay.statusCode, 403);
    const session = await login(ownerEmail);
    assert.equal(session.statusCode, 200);
    assert.equal((await licenseOf(tenantId)).status, 'PENDING_APPROVAL');
    const again = await call('POST', '/v1/platform/tenants/' + tenantId + '/owner-access', { reason });
    assert.equal(again.json().error, 'OWNER_ALREADY_ACTIVE');
    const overview = await call('GET', '/v1/platform/tenants/' + tenantId + '/overview');
    assert.equal(overview.statusCode, 200);
    assert.equal(overview.json().tenant.registration_source, 'PLATFORM');
    assert.equal(overview.json().owners[0].email, ownerEmail);
    assert.equal(overview.json().branches.length, 1);
    const ownerOverview = await call('GET', '/v1/platform/tenants/' + tenantId + '/overview', undefined, session.json().token);
    assert.equal(ownerOverview.statusCode, 403);
  });

  await t.test('rechazar un registro pendiente libera el correo y bloquea el acceso', async () => {
    const A = await signup('Rechazo A');
    const rejected = await call('POST', '/v1/platform/tenants/' + A.tenantId + '/reject', { version: 1, reason });
    assert.equal(rejected.statusCode, 200, rejected.body);
    assert.equal(rejected.json().status, 'CANCELLED');
    assert.equal((await call('GET', '/v1/me', undefined, A.token)).statusCode, 401);
    assert.equal((await login(A.email)).statusCode, 401);
    const reuse = await call('POST', '/v1/auth/signup', { businessName: 'Legítima', ownerName: 'Dueña', email: A.email, password }, null);
    assert.equal(reuse.statusCode, 201);
    const B = await signup('Rechazo B');
    await call('POST', '/v1/platform/tenants/' + B.tenantId + '/trial', { version: 1, days: 3, modules: ['operations'], maxBranches: 1, maxEmployees: 1, reason });
    const approved = await call('POST', '/v1/platform/tenants/' + B.tenantId + '/reject', { version: 2, reason });
    assert.equal(approved.json().error, 'NOT_PENDING');
  });

  await t.test('precio y fechas de cobro reservados a quien administra el negocio', async () => {
    const A = await signup('Permisos A');
    await call('POST', '/v1/platform/tenants/' + A.tenantId + '/trial', { version: 1, days: 30, modules: ['operations', 'employees'], maxBranches: 1, maxEmployees: 5, reason });
    const roles = await call('GET', '/v1/roles', undefined, A.token);
    const washer = roles.json().find((r: any) => r.name === 'WASHER');
    const branch = (await call('GET', '/v1/branches', undefined, A.token)).json()[0];
    const created = await call('POST', '/v1/employees', { name: 'Lavador', branchId: branch.id, roleId: washer.id }, A.token);
    assert.equal(created.statusCode, 201, created.body);
    const first = await login(created.json().login, created.json().initialPassword);
    const newPassword = 'Contraseña nueva del lavador 2026';
    assert.equal((await call('POST', '/v1/auth/password', { currentPassword: created.json().initialPassword, newPassword }, first.json().token)).statusCode, 204);
    const token = (await login(created.json().login, newPassword)).json().token;
    assert.equal((await call('GET', '/v1/subscription', undefined, token)).statusCode, 403);
    const tenant = await call('GET', '/v1/tenant', undefined, token);
    assert.equal(tenant.statusCode, 200);
    assert.equal(tenant.json().license.price_minor, null);
    assert.equal(tenant.json().license.next_payment_at, undefined);
    assert.equal((await call('GET', '/v1/session/context', undefined, token)).json().subscriptionNotice, null);
    assert.equal((await call('GET', '/v1/session/context', undefined, A.token)).json().subscriptionNotice.kind, 'trial');
  });

  await t.test('recordatorios: sin duplicados, cancelación al pagar, reintentos y cron protegido', async () => {
    const A = await signup('Avisos A');
    const base = '/v1/platform/tenants/' + A.tenantId + '/license';
    const due = noonIn(2);
    const terms = {
      status: 'ACTIVE', expiresAt: due.toISOString(), maxBranches: 1, maxEmployees: 5, modules: ['operations'],
      commercial: { planName: 'Plan mensual', billingCycle: 'MONTHLY', priceMinor: 129900, currency: 'DOP' }, reason,
    };
    const license = (await call('PATCH', base, { ...terms, version: 1 })).json();
    const notice = (await call('GET', '/v1/session/context', undefined, A.token)).json().subscriptionNotice;
    assert.equal(notice.kind, 'payment');
    assert.equal(notice.stage, 'soon');
    // Solo cuentan los recordatorios de pago de esta empresa (la base puede ser compartida
    // con otras pruebas y los correos de activación van por otra vía).
    const renewals = () => email.sent.filter((m) => m.to === A.email && m.subject.includes('renovación'));
    const before = renewals().length;
    const run = await call('POST', '/v1/platform/reminders/run', {});
    assert.equal(run.statusCode, 200, run.body);
    const mine = async () => (await call('GET', '/v1/platform/reminders?kind=PAYMENT_DUE&tenantId=' + A.tenantId)).json().items as any[];
    let rows = await mine();
    assert.deepEqual(rows.map((r) => [r.offset_days, r.status]).sort(), [[2, 'SENT'], [7, 'SKIPPED']]);
    assert.equal(renewals().length, before + 1);
    const message = renewals().at(-1)!;
    assert.equal(message.to, A.email);
    assert.equal(message.subject, 'Tu próxima renovación de CashWash');
    assert.match(message.text, /Avisos A/);
    assert.match(message.html, /https:\/\/cashwash\.example\/\?vista=suscripcion/);
    assert.doesNotMatch(message.html, /<script/i);
    await call('POST', '/v1/platform/reminders/run', {});
    assert.equal((await mine()).length, 2, 'una segunda ejecución no duplica avisos');
    assert.equal(renewals().length, before + 1);
    // Día del vencimiento: un único aviso nuevo; luego el pago cancela lo pendiente.
    email.configured = false;
    await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()+interval '1 minute'"), A.tenantId);
    await call('POST', '/v1/platform/reminders/run', {});
    rows = await mine();
    const today = rows.find((r) => r.offset_days === 0)!;
    assert.equal(today.status, 'PENDING');
    assert.equal(today.last_error, 'EMAIL_PROVIDER_NOT_CONFIGURED', 'sin proveedor no se finge el envío');
    email.configured = true;
    const current = await licenseOf(A.tenantId);
    const paid = await call('POST', base + '/payments', { version: current.version, amountMinor: 129900, currency: 'DOP', method: 'TRANSFER', reference: 'TRF-AV-1' }, adminToken, { 'idempotency-key': randomUUID() });
    assert.equal(paid.statusCode, 201, paid.body);
    rows = await mine();
    assert.equal(rows.find((r) => r.offset_days === 0)!.status, 'CANCELLED');
    assert.equal((await call('GET', '/v1/session/context', undefined, A.token)).json().subscriptionNotice.stage, 'none');
    // Reintento controlado ante un fallo temporal del proveedor.
    const B = await signup('Avisos B');
    await call('PATCH', '/v1/platform/tenants/' + B.tenantId + '/license', { ...terms, expiresAt: noonIn(6).toISOString(), version: 1 });
    const failing = fakeEmail([{ ok: false, retryable: true, error: 'HTTP_503' }]);
    const { runMaintenance } = await import('../apps/api/src/reminders.js');
    await runMaintenance(db, { email: failing, appOrigin: 'https://cashwash.example' }, 'MANUAL');
    const retry = (await call('GET', '/v1/platform/reminders?kind=PAYMENT_DUE&tenantId=' + B.tenantId)).json().items[0];
    assert.equal(retry.status, 'PENDING');
    assert.equal(retry.attempts, 1);
    assert.ok(Date.parse(retry.next_attempt_at) > Date.now() + 10 * 60000);
    // Configuración: desactivar cancela lo pendiente.
    const settings = (await call('GET', '/v1/platform/reminders/settings')).json();
    assert.deepEqual(settings.offsets_days, [7, 2, 0]);
    assert.equal(settings.provider.configured, true);
    const off = await call('PATCH', '/v1/platform/reminders/settings', { version: settings.version, enabled: false, offsetsDays: [5, 1], reason });
    assert.equal(off.statusCode, 200, off.body);
    await call('POST', '/v1/platform/reminders/run', {});
    assert.equal((await call('GET', '/v1/platform/reminders?kind=PAYMENT_DUE&tenantId=' + B.tenantId)).json().items[0].status, 'CANCELLED');
    await call('PATCH', '/v1/platform/reminders/settings', { version: off.json().version, enabled: true, offsetsDays: [7, 2, 0], reason });
    assert.equal((await call('PATCH', '/v1/platform/reminders/settings', { version: 1, enabled: true, offsetsDays: [2, 2], reason })).statusCode, 400);
    // Cron: oculto sin secreto correcto.
    assert.equal((await call('POST', '/v1/internal/jobs/maintenance', {}, null)).statusCode, 404);
    assert.equal((await call('POST', '/v1/internal/jobs/maintenance', {}, null, { 'x-cashwash-cron': 'incorrecto' })).statusCode, 404);
    const stale = newToken();
    await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()-interval '3 days')", [tokenHash(stale), adminId]));
    const cron = await call('POST', '/v1/internal/jobs/maintenance', {}, null, { 'x-cashwash-cron': cronSecret });
    assert.equal(cron.statusCode, 200, cron.body);
    assert.ok(cron.json().summary.expiredSessions >= 1, 'purga sesiones vencidas');
    assert.equal((await db.tx((sql) => sql.query('SELECT 1 FROM auth_sessions WHERE token_hash=$1', [tokenHash(stale)]))).length, 0);
    const owner = await call('POST', '/v1/platform/reminders/run', {}, A.token);
    assert.equal(owner.statusCode, 403);
    void license;
  });

  await t.test('reparto 50/50: suma exacta, transferencias anotadas e importes inmutables', async () => {
    const A = await signup('Reparto A');
    const terms = {
      status: 'ACTIVE', expiresAt: new Date(Date.now() + 20 * day).toISOString(), maxBranches: 1, maxEmployees: 5, modules: ['operations'],
      commercial: { planName: 'Plan mensual', billingCycle: 'MONTHLY', priceMinor: 100001, currency: 'DOP' }, reason,
    };
    const license = (await call('PATCH', '/v1/platform/tenants/' + A.tenantId + '/license', { ...terms, version: 1 })).json();
    const paid = await call('POST', '/v1/platform/tenants/' + A.tenantId + '/license/payments',
      { version: license.version, amountMinor: 100001, currency: 'DOP', method: 'TRANSFER' }, adminToken, { 'idempotency-key': randomUUID() });
    assert.equal(paid.statusCode, 201, paid.body);
    const list = (await call('GET', '/v1/platform/allocations?status=PENDING_TRANSFER')).json();
    const mine = list.items.filter((a: any) => a.payment_id === paid.json().payment.id);
    assert.equal(mine.length, 2);
    assert.equal(mine.reduce((s: number, a: any) => s + a.amount_minor, 0), 100001);
    assert.deepEqual(mine.map((a: any) => a.share_bps), [5000, 5000]);
    const one = mine[0];
    assert.equal((await call('POST', '/v1/platform/allocations/' + one.id + '/reconcile', { version: one.version })).json().error, 'TRANSFER_REQUIRED');
    const done = await call('POST', '/v1/platform/allocations/' + one.id + '/transfer', { version: one.version, reference: 'BANCO-123', transferredAt: new Date().toISOString() });
    assert.equal(done.statusCode, 200, done.body);
    const rec = await call('POST', '/v1/platform/allocations/' + one.id + '/reconcile', { version: done.json().version });
    assert.equal(rec.json().status, 'RECONCILED');
    await assert.rejects(db.tx((sql) => sql.query('UPDATE revenue_allocations SET amount_minor=1,version=version+1 WHERE id=$1', [mine[1].id])));
    await assert.rejects(db.tx((sql) => sql.query('DELETE FROM revenue_allocations WHERE id=$1', [mine[1].id])));
    const beneficiaries = (await call('GET', '/v1/platform/beneficiaries')).json();
    assert.deepEqual(beneficiaries.map((b: any) => b.share_bps), [5000, 5000]);
    const full = await call('PATCH', '/v1/platform/beneficiaries/' + beneficiaries[0].id, { version: beneficiaries[0].version, bankName: 'Banco', accountHolder: 'Titular', accountLast4: '12345678', reason });
    assert.equal(full.statusCode, 400, 'nunca se guarda un número de cuenta completo');
    assert.equal((await call('GET', '/v1/platform/allocations', undefined, A.token)).statusCode, 403);
  });

  await t.test('métricas y auditoría de plataforma exclusivas de superadmin', async () => {
    const metrics = await call('GET', '/v1/platform/metrics');
    assert.equal(metrics.statusCode, 200, metrics.body);
    assert.ok(metrics.json().tenants.total >= 5);
    assert.ok(metrics.json().tenants.selfService >= 4);
    assert.equal(metrics.json().integrations.dgii, 'not_configured');
    assert.equal(metrics.json().integrations.recurringBilling, 'not_available');
    // Recorre todas las páginas: en PostgreSQL la base se comparte con otras pruebas.
    const actions = new Set<string>();
    for (let cursor = ''; ;) {
      const page = (await call('GET', '/v1/platform/audit?limit=100' + (cursor ? '&cursor=' + cursor : ''))).json();
      for (const e of page.items) actions.add(e.action);
      if (!page.hasMore) break;
      cursor = page.nextCursor;
    }
    for (const a of ['tenant.self_registered', 'tenant.created_for_client', 'tenant.registration_rejected', 'reminders.settings_updated', 'allocation.transferred'])
      assert.ok(actions.has(a), a);
  });
});
