import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin, testInvitation } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import type { EmailMessage, EmailProvider } from '../apps/api/src/email.js';
import { starterServices } from '../apps/api/src/starter-template.js';

// 0.17: plantilla inicial, recuperación de acceso, usuarios solo por superadmin, asignación
// automática, funcionalidades por empresa, solicitudes a soporte, sucursales, reportes y búsqueda.
test('0.17: operación lista desde el primer día con control total de LosYordis', async (t) => {
  const sent: EmailMessage[] = [];
  const email: EmailProvider = { name: 'fake', configured: true, async send(m) { sent.push(m); return { ok: true, messageId: 'm' + sent.length }; } };
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL });
  const app = await buildApp(db, { mfaKey: 'a'.repeat(64), email, appOrigin: 'https://cashwash.example' });
  t.after(async () => { await app.close(); await db.close(); });
  const adminId = await fixtureAdmin(db), admin = newToken();
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '8 hours')", [tokenHash(admin), adminId]));
  let n = 1;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token: string | null = admin, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.88.' + (n++ % 200) + '.1', headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
  const password = 'Frase del dueño para la versión 0.17';
  async function company(name: string, overrides: object = {}) {
    const ownerEmail = randomUUID() + '@example.test';
    const invite = await testInvitation(db, ownerEmail, { maxEmployees: 10, maxBranches: 3, ...overrides });
    const reg = await call('POST', '/v1/auth/register', { email: ownerEmail, password, businessName: name, ownerName: 'Dueño ' + name, invitationCode: invite.invitationCode, acceptTerms: true }, null);
    assert.equal(reg.statusCode, 201, reg.body);
    const token = (await call('POST', '/v1/auth/login', { email: ownerEmail, password }, null)).json().token as string;
    const branchId = (await call('GET', '/v1/branches', undefined, token)).json()[0].id as string;
    return { ownerEmail, token, branchId, tenantId: reg.json().tenantId as string };
  }
  const A = await company('Lavado Plantilla'), B = await company('Lavado Vecino');

  await t.test('plantilla inicial: servicios con precios sugeridos y áreas, independientes por empresa', async () => {
    const services = (await call('GET', '/v1/services?branchId=' + A.branchId, undefined, A.token)).json();
    const list = (services.items ?? services) as { id: string; name: string; description: string; prices: { category: string; amountMinor: number }[]; version: number }[];
    assert.equal(list.length, starterServices.length);
    assert.deepEqual(list.map((s) => s.name).sort(), starterServices.map((s) => s.name).sort());
    assert.ok(list.every((s) => s.description.includes('sugerido')));
    const bays = (await call('GET', '/v1/bays?branchId=' + A.branchId, undefined, A.token)).json().items;
    assert.equal(bays.length, 3);
    // Editar el precio en A no cambia B.
    const basic = list.find((s) => s.name === 'Lavado básico')!;
    const edited = await call('PATCH', '/v1/services/' + basic.id, { name: basic.name, description: 'Precio propio', durationMinutes: 30, active: true, version: basic.version, prices: [{ category: 'SEDAN', amountMinor: 55500 }] }, A.token);
    assert.equal(edited.statusCode, 200, edited.body);
    const other = ((await call('GET', '/v1/services?branchId=' + B.branchId, undefined, B.token)).json().items ?? []) as typeof list;
    const otherBasic = (other.length ? other : (await call('GET', '/v1/services?branchId=' + B.branchId, undefined, B.token)).json()).find((s: { name: string }) => s.name === 'Lavado básico');
    assert.ok(otherBasic.prices.some((p: { category: string; amountMinor: number }) => p.category === 'SEDAN' && p.amountMinor === 40000));
  });

  await t.test('solo LosYordis crea usuarios; el dueño lo pide desde soporte', async () => {
    const roles = (await call('GET', '/v1/roles', undefined, A.token)).json();
    const washer = roles.find((r: { name: string }) => r.name === 'WASHER');
    const blocked = await call('POST', '/v1/employees', { name: 'Por la puerta de atrás', branchId: A.branchId, roleId: washer.id }, A.token);
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.json().error, 'USER_CREATION_RESTRICTED');
    assert.equal((await call('POST', '/v1/platform/tenants/' + A.tenantId + '/users', { name: 'X', roleId: washer.id, reason: 'Intento del dueño sin permiso' }, A.token)).statusCode, 403);
    // Solicitud → superadmin crea → la solicitud queda completada.
    const request = await call('POST', '/v1/support/requests', { kind: 'NEW_USER', description: 'Necesitamos un lavador para el turno de la tarde', details: { personName: 'Pedro', branchId: A.branchId, roleName: 'WASHER' } }, A.token);
    assert.equal(request.statusCode, 201, request.body);
    const created = await call('POST', '/v1/platform/tenants/' + A.tenantId + '/users', { name: 'Pedro', roleId: washer.id, branchId: A.branchId, reason: 'Alta solicitada por la empresa', requestId: request.json().id });
    assert.equal(created.statusCode, 201, created.body);
    const pedro = created.json();
    const login = await call('POST', '/v1/auth/login', { email: pedro.login, password: pedro.temporaryPassword }, null);
    assert.equal(login.json().mustChangePassword, true);
    const mine = (await call('GET', '/v1/support/requests', undefined, A.token)).json().items;
    assert.equal(mine[0].status, 'COMPLETED');
    assert.ok(mine[0].events.length >= 2);
  });

  await t.test('solicitudes a soporte: sin duplicados, aisladas y con estados válidos', async () => {
    const body = { kind: 'PERMISSION_CHANGE', description: 'Que el cajero también pueda dar descuentos' };
    const first = await call('POST', '/v1/support/requests', body, A.token);
    assert.equal(first.statusCode, 201);
    assert.equal((await call('POST', '/v1/support/requests', body, A.token)).json().error, 'DUPLICATE_REQUEST');
    assert.equal((await call('GET', '/v1/support/requests', undefined, B.token)).json().items.length, 0, 'B no ve las de A');
    const id = first.json().id as string;
    const queue = (await call('GET', '/v1/platform/support-requests?open=true')).json().items;
    assert.ok(queue.some((r: { id: string }) => r.id === id));
    assert.equal((await call('PATCH', '/v1/platform/support-requests/' + id, { version: 1, status: 'NEEDS_INFO', note: 'x' })).json().error, 'NOTE_REQUIRED');
    assert.equal((await call('PATCH', '/v1/platform/support-requests/' + id, { version: 1, status: 'NEEDS_INFO', note: '¿Para qué sucursal?' })).statusCode, 200);
    assert.equal((await call('POST', '/v1/support/requests/' + id + '/reply', { note: 'Principal' }, A.token)).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/platform/support-requests/' + id, { version: 3, status: 'REJECTED', note: 'Debe pedirlo el dueño por escrito' })).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/platform/support-requests/' + id, { version: 4, status: 'APPROVED' })).json().error, 'INVALID_TRANSITION');
    assert.equal((await call('GET', '/v1/platform/support-requests', undefined, A.token)).statusCode, 403);
  });

  await t.test('asignación automática: recursos reales, sin choques simultáneos y cola de espera', async () => {
    const C = await company('Lavado Automático');
    const roles = (await call('GET', '/v1/roles', undefined, C.token)).json();
    const washer = roles.find((r: { name: string }) => r.name === 'WASHER');
    const washers: string[] = [];
    for (const name of ['Ana', 'Luis']) {
      const r = await call('POST', '/v1/platform/tenants/' + C.tenantId + '/users', { name, roleId: washer.id, branchId: C.branchId, reason: 'Personal de lavado de la prueba' });
      washers.push(r.json().id);
    }
    const services = (await call('GET', '/v1/services?branchId=' + C.branchId, undefined, C.token)).json();
    const serviceId = ((services.items ?? services) as { id: string; name: string }[]).find((s) => s.name === 'Lavado básico')!.id;
    const vehicles: string[] = [];
    for (let i = 0; i < 3; i++) vehicles.push((await call('POST', '/v1/vehicles', { plate: 'AUTO' + i + randomUUID().slice(0, 3).toUpperCase(), category: 'SEDAN' }, C.token)).json().id);
    // Tres órdenes a la vez con dos lavadores libres: dos asignadas sin repetir recursos, una en espera.
    const orders = await Promise.all(vehicles.map((vehicleId) => call('POST', '/v1/orders', { branchId: C.branchId, vehicleId, serviceIds: [serviceId] }, C.token, { 'idempotency-key': randomUUID() })));
    for (const o of orders) assert.equal(o.statusCode, 201, o.body);
    const views = orders.map((o) => o.json());
    const assigned = views.filter((o) => o.assigned_user_id);
    assert.equal(assigned.length, 2);
    assert.equal(new Set(assigned.map((o) => o.assigned_user_id)).size, 2, 'cada lavador recibe una sola orden');
    assert.equal(new Set(assigned.map((o) => o.bay_id)).size, 2, 'cada área recibe una sola orden');
    assert.ok(assigned.every((o) => o.state === 'ASSIGNED' && washers.includes(o.assigned_user_id)));
    const waiting = views.find((o) => !o.assigned_user_id)!;
    assert.equal(waiting.state, 'WAITING');
    // Al terminar una, la orden en espera se asigna sola a quien quedó libre.
    const done = assigned[0]!;
    let current = done;
    for (const state of ['EXTERIOR', 'READY']) {
      const r = await call('PATCH', '/v1/orders/' + done.id + '/state', { state, version: current.version }, C.token);
      assert.equal(r.statusCode, 200, r.body);
      current = r.json();
    }
    const now = (await call('GET', '/v1/orders/' + waiting.id, undefined, C.token)).json();
    assert.equal(now.assigned_user_id, done.assigned_user_id);
    assert.equal(now.state, 'ASSIGNED');
    const history = (await call('GET', '/v1/orders/' + waiting.id + '/history', undefined, C.token)).json();
    assert.ok(history.some((h: { event_type: string; details: { automatic?: boolean } }) => h.event_type === 'ASSIGNED' && h.details.automatic));
    // Desactivada por LosYordis, la siguiente orden queda sin asignar (modo manual).
    const features = (await call('GET', '/v1/platform/tenants/' + C.tenantId + '/features')).json();
    assert.equal((await call('PATCH', '/v1/platform/tenants/' + C.tenantId + '/features', { version: features.version, features: { auto_assign: false }, reason: 'La empresa prefiere asignar a mano' })).statusCode, 200);
    const extra = (await call('POST', '/v1/vehicles', { category: 'SUV' }, C.token)).json().id;
    const manual = await call('POST', '/v1/orders', { branchId: C.branchId, vehicleId: extra, serviceIds: [serviceId] }, C.token, { 'idempotency-key': randomUUID() });
    assert.equal(manual.json().assigned_user_id, null);
    assert.equal(manual.json().state, 'RECEIVED');
  });

  await t.test('funcionalidades por empresa: bloqueo real en la API, dependencias y auditoría', async () => {
    const base = '/v1/platform/tenants/' + B.tenantId + '/features';
    assert.equal((await call('GET', base, undefined, B.token)).statusCode, 403, 'el dueño no administra funcionalidades');
    let state = (await call('GET', base)).json();
    assert.ok(state.features.find((f: { key: string }) => f.key === 'support_requests').essential);
    // Imprescindible: no se desactiva.
    assert.equal((await call('PATCH', base, { version: state.version, features: { support_requests: false }, reason: 'Probar una función imprescindible' })).json().error, 'FEATURE_DEPENDENCY');
    // Dependencia: sin áreas no puede quedar la asignación automática; se explica antes de aplicar.
    const conflict = await call('PATCH', base, { version: state.version, features: { wash_areas: false }, reason: 'Probar una dependencia' });
    assert.equal(conflict.statusCode, 409);
    assert.match(conflict.json().message, /Asignación automática/);
    const off = await call('PATCH', base, { version: state.version, features: { kanban: false, reports: false, multi_branch: false }, reason: 'Plan básico sin tablero ni reportes' });
    assert.equal(off.statusCode, 200, off.body);
    state = off.json();
    assert.equal((await call('GET', '/v1/board?branchId=' + B.branchId, undefined, B.token)).json().error, 'FEATURE_DISABLED');
    assert.equal((await call('GET', '/v1/dashboard/today?branchId=' + B.branchId, undefined, B.token)).json().error, 'FEATURE_DISABLED');
    assert.equal((await call('GET', '/v1/reports/summary?from=2026-11-01&through=2026-11-30', undefined, B.token)).json().error, 'FEATURE_DISABLED');
    assert.equal((await call('POST', '/v1/branches', { name: 'Segunda' }, B.token)).json().error, 'FEATURE_DISABLED');
    const context = (await call('GET', '/v1/session/context', undefined, B.token)).json();
    assert.equal(context.features.kanban, false);
    assert.equal(context.branchCount, 1);
    // Reactivar no pierde nada y queda registrado quién y cuándo.
    const on = await call('PATCH', base, { version: state.version, features: { kanban: true, reports: true, multi_branch: true }, reason: 'Pasa al plan completo' });
    assert.equal(on.statusCode, 200);
    assert.equal(on.json().features.find((f: { key: string }) => f.key === 'kanban').updatedBy, 'Operador de pruebas');
    assert.equal((await call('GET', '/v1/board?branchId=' + B.branchId, undefined, B.token)).statusCode, 200);
    assert.equal((await call('POST', '/v1/branches', { name: 'Segunda' }, B.token)).statusCode, 201);
    assert.equal((await call('GET', '/v1/session/context', undefined, B.token)).json().branchCount, 2);
    const audit = await db.tx((sql) => sql.query("SELECT 1 FROM audit_events WHERE action='features.updated'"), B.tenantId);
    assert.ok(audit.length >= 2);
  });

  await t.test('reportes: datos reales y solo para quien administra', async () => {
    const report = await call('GET', '/v1/reports/summary?from=2026-01-01&through=2026-12-31', undefined, A.token);
    assert.equal(report.statusCode, 200, report.body);
    const r = report.json();
    for (const key of ['orders', 'money', 'daily', 'methods', 'services', 'washers', 'hours', 'customers']) assert.ok(key in r, key);
    assert.equal(r.orders.created, 0);
    const pedro = (await call('GET', '/v1/platform/tenants/' + A.tenantId + '/users')).json().users.find((u: { display_name: string }) => u.display_name === 'Pedro');
    const reset = (await call('POST', '/v1/platform/tenants/' + A.tenantId + '/users/' + pedro.id + '/reset', { reason: 'Prueba de reportes del lavador' })).json();
    const washerToken = (await call('POST', '/v1/auth/login', { email: reset.login, password: reset.temporaryPassword }, null)).json().token;
    await call('POST', '/v1/auth/password', { currentPassword: reset.temporaryPassword, newPassword: 'Clave propia del lavador Pedro' }, washerToken);
    const relogin = (await call('POST', '/v1/auth/login', { email: reset.login, password: 'Clave propia del lavador Pedro' }, null)).json().token;
    assert.equal((await call('GET', '/v1/reports/summary?from=2026-01-01&through=2026-12-31', undefined, relogin)).statusCode, 403);
  });

  await t.test('«Olvidé mi contraseña»: enlace de un solo uso y sin pistas sobre cuentas', async () => {
    const before = sent.length;
    const real = await call('POST', '/v1/auth/password-reset/request', { email: A.ownerEmail }, null);
    const ghost = await call('POST', '/v1/auth/password-reset/request', { email: randomUUID() + '@example.test' }, null);
    assert.equal(real.statusCode, 202); assert.equal(ghost.statusCode, 202);
    assert.deepEqual(real.json(), ghost.json());
    assert.equal(sent.length, before + 1, 'solo la cuenta real recibe el correo');
    const mail = sent.at(-1)!;
    assert.equal(mail.to, A.ownerEmail);
    const token = /restablecer=([A-Za-z0-9_-]{43})/.exec(mail.text)![1]!;
    assert.match(mail.text, /^[\s\S]*https:\/\/cashwash\.example\/\?restablecer=/);
    assert.equal((await call('POST', '/v1/auth/password-reset/complete', { token, newPassword: 'password123' }, null)).json().error, 'WEAK_PASSWORD');
    const fresh = 'Mi nueva frase recuperada 2026';
    assert.equal((await call('POST', '/v1/auth/password-reset/complete', { token, newPassword: fresh }, null)).statusCode, 204);
    assert.equal((await call('GET', '/v1/me', undefined, A.token)).statusCode, 401, 'las sesiones anteriores se cierran');
    assert.equal((await call('POST', '/v1/auth/password-reset/complete', { token, newPassword: 'Otra frase distinta 2026' }, null)).json().error, 'RESET_LINK_INVALID');
    const login = await call('POST', '/v1/auth/login', { email: A.ownerEmail, password: fresh }, null);
    assert.equal(login.statusCode, 200);
    A.token = login.json().token;
    // Superadmin no se recupera por correo (tiene segundo factor).
    const adminEmail = (await db.tx((sql) => sql.query<{ email: string }>('SELECT email FROM auth_users WHERE id=$1', [adminId])))[0]!.email;
    const count = sent.length;
    await call('POST', '/v1/auth/password-reset/request', { email: adminEmail }, null);
    assert.equal(sent.length, count);
  });

  await t.test('recuperación por soporte y usuario de reemplazo sin duplicar la empresa', async () => {
    const users = (await call('GET', '/v1/platform/tenants/' + A.tenantId + '/users')).json();
    const owner = users.users.find((u: { role_name: string }) => u.role_name === 'OWNER');
    const ownerRole = users.roles.find((r: { name: string }) => r.name === 'OWNER');
    // El último dueño no se puede suspender sin reemplazo.
    assert.equal((await call('PATCH', '/v1/platform/tenants/' + A.tenantId + '/users/' + owner.id, { active: false, reason: 'Probar el último dueño' })).json().error, 'LAST_OWNER');
    const tenantsBefore = (await db.tx((sql) => sql.query<{ n: number }>('SELECT count(*)::int AS n FROM tenants')))[0]!.n;
    const replacementEmail = randomUUID() + '@example.test';
    const replacement = await call('POST', '/v1/platform/tenants/' + A.tenantId + '/users', {
      name: 'Nueva dueña', email: replacementEmail, roleId: ownerRole.id, replaceUserId: owner.id, reason: 'El dueño perdió acceso a su correo y se verificó su identidad',
    });
    assert.equal(replacement.statusCode, 201, replacement.body);
    assert.equal((await call('GET', '/v1/me', undefined, A.token)).statusCode, 401, 'el acceso anterior queda desactivado');
    const login = await call('POST', '/v1/auth/login', { email: replacementEmail, password: replacement.json().temporaryPassword }, null);
    assert.equal(login.statusCode, 200);
    assert.equal(login.json().mustChangePassword, true);
    const tenantsAfter = (await db.tx((sql) => sql.query<{ n: number }>('SELECT count(*)::int AS n FROM tenants')))[0]!.n;
    assert.equal(tenantsAfter, tenantsBefore, 'no se crea otra empresa');
    const services = await db.tx((sql) => sql.query('SELECT id FROM services'), A.tenantId);
    assert.equal(services.length, starterServices.length, 'los datos de la empresa siguen intactos');
    const audit = await db.tx((sql) => sql.query<{ actor_id: string }>("SELECT actor_id FROM audit_events WHERE action='user.replaced'"), A.tenantId);
    assert.equal(audit[0]!.actor_id, adminId, 'queda registrado quién lo hizo');
  });

  await t.test('búsqueda global solo para superadmin', async () => {
    const found = (await call('GET', '/v1/platform/search?q=plantilla')).json();
    assert.ok(found.tenants.some((t: { id: string }) => t.id === A.tenantId));
    assert.equal((await call('GET', '/v1/platform/search?q=plantilla', undefined, B.token)).statusCode, 403);
  });
});
