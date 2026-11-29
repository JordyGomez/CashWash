import { testInvitation } from '../scripts/test-access-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { encryptSecret, hashPassword, newTotpSecret, totp } from '../apps/api/src/security.js';

test('plataforma: persistencia, autorización y aislamiento multiempresa', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL });
  const mfaKey = randomBytes(32).toString('hex');
  const app = await buildApp(db, { mfaKey });
  t.after(async () => { await app.close(); await db.close(); });
  let ip = 1;
  async function request(method: 'GET' | 'POST' | 'PATCH', url: string, token?: string, body?: Record<string, unknown>) {
    return app.inject({ method, url, headers: token ? { authorization: 'Bearer ' + token } : {}, payload: body, remoteAddress: '127.0.1.' + ip++ });
  }
  const password = 'A secure test-only passphrase 2026';
  const suffix = randomUUID().slice(0, 8);
  async function register(name: string) {
    const email = name.toLowerCase().replace(/\s+/g, '') + suffix + '@example.test';
    const created = await request('POST', '/v1/auth/register', undefined, { email, password, businessName: name, ownerName: 'Propietario ' + name, invitationCode: (await testInvitation(db, email)).invitationCode });
    assert.equal(created.statusCode, 201, created.body);
    const logged = await request('POST', '/v1/auth/login', undefined, { email, password });
    assert.equal(logged.statusCode, 200, logged.body);
    return { ...created.json(), token: logged.json().token as string, email };
  }
  const a = await register('Empresa A'), b = await register('Empresa B');

  await t.test('salud consulta la base y branding atribuye LosYordis', async () => {
    assert.equal((await request('GET', '/health')).json().status, 'ok');
    assert.equal((await request('GET', '/')).json().developer, 'LosYordis');
  });
  await t.test('validación rechaza tenant y privilegios falsificados', async () => {
    assert.equal((await request('POST', '/v1/auth/register', undefined, { email: 'forged@example.test', password, businessName: 'X', ownerName: 'Y', tenant_id: b.tenantId, invitationCode: 'x'.repeat(43) })).statusCode, 400);
    assert.equal((await request('POST', '/v1/branches', a.token, { name: 'X', tenant_id: b.tenantId })).statusCode, 400);
    assert.equal((await request('GET', '/v1/tenant', 'invalid')).statusCode, 401);
  });
  await t.test('API oculta recursos y roles de otra empresa', async () => {
    const rows = (await request('GET', '/v1/branches', a.token)).json();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].tenant_id, a.tenantId);
    assert.equal((await request('GET', '/v1/branches/' + b.branchId, a.token)).statusCode, 404);
    const role = (await request('GET', '/v1/roles', b.token)).json().find((r: { name: string }) => r.name === 'WASHER');
    assert.equal((await request('POST', '/v1/employees', a.token, { name: 'Empleado', roleId: role.id, branchId: a.branchId })).statusCode, 404);
  });
  await t.test('RLS real deniega lecturas sin contexto, UPDATE e INSERT cruzados', async () => {
    const rows = await db.tx((sql) => sql.query('SELECT * FROM branches'));
    assert.equal(rows.length, 0);
    const own = await db.tx((sql) => sql.query('SELECT * FROM branches'), a.tenantId);
    assert.equal(own.length, 1);
    assert.equal(own[0]!.tenant_id, a.tenantId);
    const updated = await db.tx((sql) => sql.query('UPDATE branches SET name=$1 WHERE id=$2 RETURNING id', ['Intrusión', b.branchId]), a.tenantId);
    assert.equal(updated.length, 0);
    await assert.rejects(db.tx((sql) => sql.query('INSERT INTO branches(id,tenant_id,name) VALUES ($1,$2,$3)', [randomUUID(), b.tenantId, 'Intrusión']), a.tenantId), /row-level security/i);
    assert.equal((await db.tx((sql) => sql.query('SELECT * FROM tenants'))).length, 0, 'SET LOCAL no filtra contexto a la siguiente transacción');
  });
  await t.test('límite de sucursales se respeta ante escrituras simultáneas', async () => {
    await db.tx((sql) => sql.query('UPDATE licenses SET max_branches=2'), a.tenantId);
    const results = await Promise.all([request('POST', '/v1/branches', a.token, { name: 'Norte' }), request('POST', '/v1/branches', a.token, { name: 'Sur' })]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 403]);
    assert.equal((await request('GET', '/v1/branches', a.token)).json().length, 2);
  });
  let employee: { id: string; login: string; initialPassword: string };
  let employeeToken: string;
  await t.test('empleado recibe secreto una vez y debe cambiarlo antes de operar', async () => {
    const role = (await request('GET', '/v1/roles', a.token)).json().find((r: { name: string }) => r.name === 'WASHER');
    const result = await request('POST', '/v1/employees', a.token, { name: 'Lavador', branchId: a.branchId, roleId: role.id });
    assert.equal(result.statusCode, 201, result.body);
    assert.equal(result.headers['cache-control'], 'no-store');
    employee = result.json();
    assert.ok(employee.initialPassword.length >= 24);
    const session = await request('POST', '/v1/auth/login', undefined, { email: employee.login, password: employee.initialPassword });
    employeeToken = session.json().token;
    assert.equal((await request('GET', '/v1/branches', employeeToken)).json().error, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await request('GET', '/v1/session/context', employeeToken)).json().error, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await request('POST', '/v1/auth/password', employeeToken, { currentPassword: employee.initialPassword, newPassword: password })).statusCode, 204);
    assert.equal((await request('GET', '/v1/me', employeeToken)).statusCode, 401, 'Cambio revoca todas las sesiones');
    const logged = await request('POST', '/v1/auth/login', undefined, { email: employee.login, password });
    employeeToken = logged.json().token;
    assert.equal((await request('GET', '/v1/branches', employeeToken)).json().length, 1, 'Restricción a sucursal');
    const users = (await request('GET', '/v1/employees', a.token)).json();
    assert.ok(users.every((u: object) => !('password_hash' in u) && !('initialPassword' in u)));
  });
  await t.test('contexto de sesión refleja permisos, módulos y licencia sin exponer otra empresa', async () => {
    const response = await request('GET', '/v1/session/context', a.token);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers['cache-control'], 'no-store');
    const owner = response.json();
    assert.equal(owner.tenant.id, a.tenantId);
    assert.ok(owner.permissions.includes('orders.prices'));
    assert.equal(owner.license.readOnly, false);
    assert.equal('rnc' in owner.tenant, false);
    const worker = (await request('GET', '/v1/session/context', employeeToken)).json();
    assert.equal(worker.user.branchId, a.branchId);
    assert.ok(!worker.permissions.includes('orders.prices'));
    assert.ok(!worker.permissions.includes('roles.write'));
    assert.equal((await request('GET', '/v1/session/context', b.token)).json().tenant.id, b.tenantId);
    assert.equal((await request('GET', '/v1/session/context?tenantId=' + b.tenantId, a.token)).statusCode, 400);
    assert.equal((await request('GET', '/v1/session/context')).statusCode, 401);
    await request('PATCH', '/v1/modules/employees', a.token, { enabled: false });
    const disabled = (await request('GET', '/v1/session/context', a.token)).json();
    assert.equal(disabled.modules.find((m: { key: string }) => m.key === 'employees').effectiveEnabled, false);
    await request('PATCH', '/v1/modules/employees', a.token, { enabled: true });
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), a.tenantId);
    assert.equal((await request('GET', '/v1/session/context', a.token)).json().license.readOnly, true);
    assert.equal((await request('POST', '/v1/branches', a.token, { name: 'Suspendida' })).json().error, 'LICENSE_READ_ONLY');
    await db.tx((sql) => sql.query("UPDATE licenses SET status='TRIAL'"), a.tenantId);
    const role = (await request('GET', '/v1/roles', a.token)).json().find((r: { name: string }) => r.name === 'WASHER');
    try {
      await db.tx((sql) => sql.query("UPDATE roles SET permissions='[]' WHERE id=$1", [role.id]), a.tenantId);
      const noPermissions = await request('GET', '/v1/session/context', employeeToken);
      assert.equal(noPermissions.statusCode, 200);
      assert.deepEqual(noPermissions.json().permissions, []);
      assert.equal((await request('GET', '/v1/branches', employeeToken)).statusCode, 403);
    } finally {
      await db.tx((sql) => sql.query('UPDATE roles SET permissions=$1 WHERE id=$2', [JSON.stringify(role.permissions), role.id]), a.tenantId);
    }
  });
  await t.test('lavador no cambia permisos, roles, empresa, empleados o licencia', async () => {
    for (const url of ['/v1/roles', '/v1/employees', '/v1/branches']) assert.equal((await request('POST', url, employeeToken, {})).statusCode, 403);
    assert.equal((await request('PATCH', '/v1/tenant', employeeToken, {})).statusCode, 403);
    assert.equal((await request('PATCH', '/v1/platform/tenants/' + a.tenantId + '/license', a.token, {})).statusCode, 403);
    const owner = (await request('GET', '/v1/roles', a.token)).json().find((r: { name: string }) => r.name === 'OWNER');
    assert.equal((await request('POST', '/v1/employees', a.token, { name: 'Intrusión', branchId: a.branchId, roleId: owner.id })).json().error, 'ROLE_ESCALATION');
  });
  await t.test('reset autorizado revoca sesiones, prohíbe acceso cruzado y reset del dueño', async () => {
    assert.equal((await request('POST', '/v1/employees/' + employee.id + '/reset-password', b.token, {})).statusCode, 404);
    assert.equal((await request('POST', '/v1/employees/' + a.userId + '/reset-password', a.token, {})).statusCode, 403);
    const result = await request('POST', '/v1/employees/' + employee.id + '/reset-password', a.token, {});
    assert.equal(result.statusCode, 200);
    assert.notEqual(result.json().initialPassword, employee.initialPassword);
    assert.equal((await request('GET', '/v1/me', employeeToken)).statusCode, 401);
  });
  await t.test('módulos diferencian desactivado/no contratado/no implementado; datos se conservan', async () => {
    const off = await request('PATCH', '/v1/modules/employees', a.token, { enabled: false });
    assert.equal(off.statusCode, 200, off.body);
    assert.equal((await request('GET', '/v1/employees', a.token)).json().error, 'MODULE_DISABLED');
    assert.equal((await request('PATCH', '/v1/modules/operations', a.token, { enabled: false })).json().error, 'ESSENTIAL_MODULE');
    assert.equal((await request('PATCH', '/v1/modules/inventory', a.token, { enabled: true })).json().error, 'MODULE_NOT_ENTITLED');
    await db.tx((sql) => sql.query("UPDATE licenses SET entitled_modules='[\"operations\",\"employees\",\"inventory\"]'"), a.tenantId);
    assert.equal((await request('PATCH', '/v1/modules/inventory', a.token, { enabled: true })).json().error, 'MODULE_NOT_IMPLEMENTED');
    await request('PATCH', '/v1/modules/employees', a.token, { enabled: true });
    assert.equal((await request('GET', '/v1/employees', a.token)).json().length, 2);
  });
  await t.test('control de versión evita sobrescribir configuración y audita antes/después', async () => {
    const settings = (await request('GET', '/v1/tenant', a.token)).json().tenant;
    const body = { name: 'Nuevo nombre', primaryColor: '#123abc', version: settings.version };
    const results = await Promise.all([request('PATCH', '/v1/tenant', a.token, body), request('PATCH', '/v1/tenant', a.token, body)]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    const audit = (await request('GET', '/v1/audit', a.token)).json();
    const entry = audit.find((e: { action: string }) => e.action === 'tenant.updated');
    assert.equal(entry.details.before.name, 'Empresa A');
    assert.equal(entry.details.after.name, 'Nuevo nombre');
    assert.ok(!JSON.stringify(audit).includes(employee.initialPassword));
    await assert.rejects(db.tx((sql) => sql.query('DELETE FROM audit_events'), a.tenantId), /permission denied|append-only/i);
  });
  await t.test('licencia vencida conserva consulta y bloquea escrituras sin cerrar sesión', async () => {
    await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute'"), a.tenantId);
    assert.equal((await request('GET', '/v1/tenant', a.token)).json().license.readOnly, true);
    assert.equal((await request('POST', '/v1/branches', a.token, { name: 'Vencida' })).json().error, 'LICENSE_READ_ONLY');
    await db.tx((sql) => sql.query("UPDATE licenses SET status='GRACE_PERIOD',grace_until=now()+interval '1 day'"), a.tenantId);
    assert.equal((await request('GET', '/v1/tenant', a.token)).json().license.readOnly, false);
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), a.tenantId);
    assert.equal((await request('PATCH', '/v1/modules/employees', a.token, { enabled: false })).json().error, 'LICENSE_READ_ONLY');
  });
  await t.test('superadmin entra con contraseña y segundo factor, y la reactivación queda auditada', async () => {
    const adminId = randomUUID(), secret = newTotpSecret(), adminEmail = 'admin' + suffix + '@example.test';
    const encoded = await hashPassword(password);
    await db.tx((sql) => sql.query('INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret,mfa_last_step) VALUES ($1,$2,$3,$4,true,$5,0)', [adminId, adminEmail, encoded, 'Admin de prueba', encryptSecret(secret, mfaKey)]));
    assert.equal((await request('POST', '/v1/auth/login', undefined, { email: adminEmail, password })).json().error, 'MFA_REQUIRED');
    const login = await request('POST', '/v1/auth/login', undefined, { email: adminEmail, password, code: totp(secret) });
    assert.equal(login.statusCode, 200, login.body);
    const adminToken = login.json().token;
    assert.equal((await request('GET', '/v1/tenant', adminToken)).statusCode, 403, 'No hay bypass de tenant para soporte');
    const update = await request('PATCH', '/v1/platform/tenants/' + a.tenantId + '/license', adminToken, { version: 1, status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000).toISOString(), maxBranches: 3, maxEmployees: 10, modules: ['operations', 'employees'], reason: 'Reactivación autorizada en prueba automatizada' });
    assert.equal(update.statusCode, 200, update.body);
    assert.equal((await request('GET', '/v1/tenant', a.token)).json().license.readOnly, false);
    assert.equal((await request('POST', '/v1/branches', a.token, { name: 'Reactivada' })).statusCode, 201);
    const audit = (await request('GET', '/v1/audit', a.token)).json();
    assert.ok(audit.some((e: { action: string; actor_id: string }) => e.action === 'license.updated' && e.actor_id === adminId));
  });
  await t.test('integraciones no configuradas nunca procesan operaciones ni simulan aprobación', async () => {
    for (const provider of ['dgii', 'cardnet', 'azul']) {
      const result = await request('POST', '/v1/integrations/' + provider + '/activate', a.token, {});
      assert.equal(result.statusCode, 409);
      assert.equal(result.json().error, 'INTEGRATION_NOT_CONFIGURED');
    }
  });
  await t.test('usuarios detrás del BFF no comparten cuota y tokens inventados no evaden el límite', async () => {
    const proxyApp = await buildApp(db);
    try {
      for (let i = 0; i < 101; i++) {
        const result = await proxyApp.inject({ method: 'GET', url: '/v1/me', remoteAddress: '127.0.8.1', headers: { authorization: 'Bearer ' + a.token } });
        assert.equal(result.statusCode, i < 100 ? 200 : 429);
      }
      assert.equal((await proxyApp.inject({ method: 'GET', url: '/v1/me', remoteAddress: '127.0.8.1', headers: { authorization: 'Bearer ' + b.token } })).statusCode, 200);
      for (let i = 0; i < 101; i++) {
        const result = await proxyApp.inject({ method: 'GET', url: '/v1/me', remoteAddress: '127.0.9.1', headers: { authorization: 'Bearer ' + randomBytes(32).toString('base64url') } });
        assert.equal(result.statusCode, i < 100 ? 401 : 429);
      }
    } finally { await proxyApp.close(); }
  });
  await t.test('sesión caducada y logout impiden reutilizar token', async () => {
    await db.tx((sql) => sql.query("UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1", [b.userId]));
    assert.equal((await request('GET', '/v1/me', b.token)).statusCode, 401);
    assert.equal((await request('POST', '/v1/auth/logout', a.token)).statusCode, 204);
    assert.equal((await request('GET', '/v1/me', a.token)).statusCode, 401);
  });
  await t.test('rate limit bloquea intentos repetidos de autenticación', async () => {
    // El límite vive en la base: 20 fallos por IP en 15 minutos, aunque la cuenta no exista.
    // Correos distintos en cada intento: desde 0.16 un mismo correo se bloquea a los 5 fallos
    // (exista o no), así que aquí se comprueba solo el tope por IP.
    for (let n = 0; n < 21; n++) {
      const r = await app.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: '127.0.3.1', payload: { email: 'unknown' + n + '@example.test', password } });
      assert.equal(r.statusCode, n < 20 ? 401 : 429);
    }
  });
});
