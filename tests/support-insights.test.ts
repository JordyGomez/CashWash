import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

test('modo soporte: entra y opera, el cliente no ve la presencia y todo queda registrado internamente; resumen y primeros pasos', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  const adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(adminToken), adminId]));
  let ip = 60;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token: string | null = adminToken) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.7.0.' + (ip++ % 250), headers: token ? { authorization: 'Bearer ' + token } : {} });
  const password = 'Contraseña del dueño con soporte 2026', email = randomUUID() + '@example.test';
  const reason = 'El dueño pidió ayuda para registrar un cobro';
  const tenantId = (await call('POST', '/v1/auth/signup', { businessName: 'Lavado Soporte', ownerName: 'Dueña', email, password }, null)).json().tenantId as string;
  await call('POST', '/v1/platform/tenants/' + tenantId + '/trial', { version: 1, days: 30, modules: ['operations', 'employees', 'billing'], maxBranches: 3, maxEmployees: 5, reason });
  const owner = (await call('POST', '/v1/auth/login', { email, password }, null)).json().token as string;
  const base = '/v1/platform/tenants/' + tenantId + '/support';

  assert.equal((await call('POST', base, { reason, minutes: 30 }, owner)).statusCode, 403, 'solo superadmin');
  assert.equal((await call('POST', base, { reason, minutes: 45 })).statusCode, 400, 'duraciones fijas');
  assert.equal((await call('POST', base, { reason: 'corto', minutes: 30 })).statusCode, 400);
  const started = await call('POST', base, { reason, minutes: 30 });
  assert.equal(started.statusCode, 201, started.body);
  const support = started.json().token as string;
  assert.match(support, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(Date.parse(started.json().expiresAt) - Date.now() <= 30 * 60000 + 5000);

  // Quien ayuda ve el banner; el negocio ve el ojito con nombre y hora.
  const me = (await call('GET', '/v1/me', undefined, support)).json();
  assert.equal(me.platformAdmin, false);
  // 0.17: firma genérica, sin el nombre de la persona de LosYordis.
  assert.equal(me.name, 'Soporte CashWash');
  assert.equal((await call('GET', '/v1/session/context', undefined, support)).json().support.mode, 'self');
  // El cliente no recibe ningún indicador de presencia del equipo de LosYordis.
  assert.equal((await call('GET', '/v1/session/context', undefined, owner)).json().support, null);

  // Decisión de los propietarios: soporte controla todo lo que controla el dueño.
  const branch = await call('POST', '/v1/branches', { name: 'Creada por soporte' }, support);
  assert.equal(branch.statusCode, 201, branch.body);
  const roles = (await call('GET', '/v1/roles', undefined, owner)).json();
  assert.ok(!roles.some((r: any) => r.name === 'LOSYORDIS_SUPPORT'), 'el rol de soporte no se ofrece al dueño');
  const washer = roles.find((r: any) => r.name === 'WASHER');
  const ownerRole = roles.find((r: any) => r.name === 'OWNER');
  const branchId = (await call('GET', '/v1/branches', undefined, owner)).json()[0].id;
  const hired = await call('POST', '/v1/employees', { name: 'Contratado por soporte', branchId, roleId: washer.id }, support);
  assert.equal(hired.statusCode, 201, hired.body);
  assert.equal((await call('POST', '/v1/employees/' + hired.json().id + '/reset-password', {}, support)).statusCode, 200);
  assert.equal((await call('POST', '/v1/roles', { name: 'Encargado de turno', permissions: ['orders.read', 'orders.assign'] }, support)).statusCode, 201);
  assert.equal((await call('PATCH', '/v1/modules/billing', { enabled: true }, support)).statusCode, 200);
  const renamed = await call('PATCH', '/v1/tenant', { name: 'Lavado Soporte', legalName: 'Ajustado por soporte SRL', primaryColor: '#0f766e', version: 1 }, support);
  assert.equal(renamed.statusCode, 200, renamed.body);
  assert.equal((await call('GET', '/v1/audit', undefined, support)).statusCode, 200);
  assert.equal((await call('GET', '/v1/subscription', undefined, support)).statusCode, 200);
  // Igual que un dueño, no puede asignar el rol de propietario ni tomar la cuenta del dueño.
  assert.equal((await call('POST', '/v1/employees', { name: 'Otro dueño', branchId, roleId: ownerRole.id }, support)).json().error, 'ROLE_ESCALATION');
  const ownerId = (await call('GET', '/v1/me', undefined, owner)).json().id;
  assert.equal((await call('POST', '/v1/employees/' + ownerId + '/reset-password', {}, support)).json().error, 'ROLE_ESCALATION');
  assert.equal((await call('POST', '/v1/auth/password', { currentPassword: 'x', newPassword: 'Contraseña nueva de soporte 2026' }, support)).statusCode, 403);
  assert.equal((await call('POST', '/v1/roles', { name: 'LOSYORDIS_SUPPORT', permissions: [] }, owner)).json().error, 'RESERVED_ROLE');

  // La cuenta de soporte no aparece en el equipo, no cuenta en el límite y el dueño no puede tomarla.
  const team = (await call('GET', '/v1/employees', undefined, owner)).json();
  assert.ok(!team.some((u: any) => u.display_name.startsWith('Soporte')));
  const supportUserId = me.id as string;
  assert.equal((await call('POST', '/v1/employees/' + supportUserId + '/reset-password', {}, owner)).json().error, 'USER_RESET_RESTRICTED');
  assert.equal((await call('POST', '/v1/employees/' + hired.json().id + '/reset-password', {}, owner)).json().error, 'USER_RESET_RESTRICTED', 'el dueño tampoco restablece a su equipo');
  assert.ok(!(await call('GET', '/v1/operators?branchId=' + branchId, undefined, owner)).json().some((u: any) => u.id === supportUserId));

  // Cada acción queda firmada por soporte y el historial es visible para el dueño.
  const audit = await db.tx((sql) => sql.query<{ action: string; actor_id: string }>("SELECT action,actor_id FROM audit_events WHERE action IN ('branch.created','support.started','employee.created','role.created','module.updated','tenant.updated')"), tenantId);
  assert.ok(audit.every((e) => e.actor_id === supportUserId), 'todo lo hecho por soporte queda firmado por soporte');
  assert.equal(audit.length, 6);
  // El historial de accesos no se muestra al cliente, pero queda registrado internamente.
  assert.equal((await call('GET', '/v1/support/sessions', undefined, owner)).statusCode, 403);
  const history = await db.tx((sql) => sql.query<{ reason: string; ended_at: string | null }>('SELECT reason,ended_at FROM support_sessions ORDER BY started_at DESC'), tenantId);
  assert.equal(history[0]!.reason, reason);
  assert.equal(history[0]!.ended_at, null);

  // Una nueva entrada reemplaza la anterior; salir cierra todo y el ojito desaparece.
  const again = (await call('POST', base, { reason, minutes: 15 })).json().token as string;
  assert.equal((await call('GET', '/v1/me', undefined, support)).statusCode, 401, 'la sesión anterior quedó cerrada');
  assert.equal((await call('POST', '/v1/support/end', {}, owner)).statusCode, 403);
  assert.equal((await call('POST', '/v1/support/end', {}, again)).statusCode, 204);
  assert.equal((await call('GET', '/v1/me', undefined, again)).statusCode, 401);
  assert.equal((await call('GET', '/v1/session/context', undefined, owner)).json().support, null);
  const closed = await db.tx((sql) => sql.query<{ ended_at: string | null }>('SELECT ended_at FROM support_sessions'), tenantId);
  assert.equal(closed.length, 2);
  assert.ok(closed.every((s) => s.ended_at));
  await assert.rejects(db.tx((sql) => sql.query("UPDATE support_sessions SET reason='otro motivo cualquiera'"), tenantId));
  await assert.rejects(db.tx((sql) => sql.query('DELETE FROM support_sessions'), tenantId));
  const platform = (await call('GET', '/v1/platform/audit?limit=100')).json().items.map((e: any) => e.action);
  assert.ok(platform.includes('support.started') && platform.includes('support.ended'));

  // Resumen del día y primeros pasos.
  const today = await call('GET', '/v1/dashboard/today', undefined, owner);
  assert.equal(today.statusCode, 200, today.body);
  assert.equal(today.json().totals.received, 0);
  assert.deepEqual(today.json().money, { collected_minor: 0, refunded_minor: 0, payments: 0 });
  assert.equal((await call('GET', '/v1/dashboard/today?branchId=' + randomUUID(), undefined, owner)).statusCode, 404);
  const progress = (await call('GET', '/v1/onboarding/progress', undefined, owner)).json();
  assert.equal(progress.total, 7);
  assert.equal((await call('GET', '/v1/onboarding/progress', undefined, owner)).json().steps.find((s: any) => s.key === 'identity').done, true, 'soporte ya completó la identidad');

  // Empresa eliminada: no se puede entrar en modo soporte.
  await call('POST', '/v1/platform/tenants/' + tenantId + '/delete', { confirmName: 'Lavado Soporte', reason });
  assert.equal((await call('POST', base, { reason, minutes: 30 })).json().error, 'TENANT_DELETED');
});
