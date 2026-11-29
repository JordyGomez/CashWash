import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin, testInvitation } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import { passwordWeakness } from '../packages/shared/src/passwords.js';

// Pruebas adversariales controladas (datos ficticios, base efímera). Cada bloque intenta un
// ataque concreto y comprueba que el servidor lo rechaza sin filtrar datos de otra empresa.
test('auditoría de seguridad: aislamiento, autenticación, sesiones y mínimo privilegio', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db, { mfaKey: 'a'.repeat(64) });
  t.after(async () => { await app.close(); await db.close(); });
  let n = 1;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token?: string | null, extra: { ip?: string; headers?: Record<string, string> } = {}) =>
    app.inject({ method, url, payload: body, remoteAddress: extra.ip ?? '10.77.' + (n++ % 200) + '.1',
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(extra.headers ?? {}) } });
  const password = 'Frase privada de pruebas de seguridad 2026';
  async function company(name: string) {
    const email = randomUUID() + '@example.test', invite = await testInvitation(db, email);
    const reg = await call('POST', '/v1/auth/register', { email, password, businessName: name, ownerName: 'Dueño ' + name, invitationCode: invite.invitationCode, acceptTerms: true });
    assert.equal(reg.statusCode, 201, reg.body);
    const token = (await call('POST', '/v1/auth/login', { email, password })).json().token as string;
    const branchId = (await call('GET', '/v1/branches', undefined, token)).json()[0].id as string;
    return { email, token, branchId, tenantId: reg.json().tenantId as string };
  }
  const A = await company('Empresa A'), B = await company('Empresa B');

  await t.test('IDOR/BOLA: la empresa B no ve ni modifica recursos de la empresa A', async () => {
    const customer = (await call('POST', '/v1/customers', { name: 'Cliente de A', phone: '8095550000' }, A.token)).json();
    const vehicle = (await call('POST', '/v1/vehicles', { customerId: customer.id, plate: 'A123456', category: 'SEDAN' }, A.token)).json();
    const service = (await call('POST', '/v1/services', { branchId: A.branchId, name: 'Lavado A', durationMinutes: 30, prices: [{ category: 'SEDAN', amountMinor: 50000 }] }, A.token));
    assert.equal(service.statusCode, 201, service.body);
    const order = await call('POST', '/v1/orders', { branchId: A.branchId, vehicleId: vehicle.id, serviceIds: [service.json().id] }, A.token, { headers: { 'idempotency-key': randomUUID() } });
    assert.equal(order.statusCode, 201, order.body);
    const orderId = order.json().id as string;
    for (const url of ['/v1/orders/' + orderId, '/v1/orders/' + orderId + '/history', '/v1/branches/' + A.branchId, '/v1/billing/orders/' + orderId]) {
      const r = await call('GET', url, undefined, B.token);
      assert.ok([403, 404].includes(r.statusCode), url + ' → ' + r.statusCode);
      assert.doesNotMatch(r.body, /Cliente de A|A123456|Lavado A/);
    }
    for (const [method, url, body] of [
      ['PATCH', '/v1/vehicles/' + vehicle.id + '/contact', { customerId: null, version: 1 }],
      ['PATCH', '/v1/services/' + service.json().id, { name: 'Robado', description: '', durationMinutes: 10, active: true, version: 1, prices: [{ category: 'SEDAN', amountMinor: 1 }] }],
      ['PATCH', '/v1/orders/' + orderId + '/state', { state: 'CANCELLED', version: 1, note: 'ataque' }],
      ['POST', '/v1/orders', { branchId: A.branchId, vehicleId: vehicle.id, serviceIds: [service.json().id] }],
    ] as const) {
      const r = await call(method, url, body, B.token, { headers: { 'idempotency-key': randomUUID() } });
      assert.ok([400, 403, 404].includes(r.statusCode), method + ' ' + url + ' → ' + r.statusCode + ' ' + r.body);
    }
    // Las listas de B no contienen nada de A.
    for (const url of ['/v1/customers', '/v1/vehicles', '/v1/services', '/v1/employees', '/v1/audit'])
      assert.doesNotMatch((await call('GET', url, undefined, B.token)).body, /Cliente de A|A123456|Lavado A|Dueño Empresa A/);
    assert.equal((await call('GET', '/v1/orders/' + orderId, undefined, A.token)).statusCode, 200);
  });

  await t.test('asignación masiva y manipulación de parámetros: campos extra rechazados', async () => {
    for (const [url, body] of [
      ['/v1/branches', { name: 'X', tenantId: B.tenantId }],
      ['/v1/customers', { name: 'X', tenant_id: B.tenantId }],
      ['/v1/roles', { name: 'Hacker', permissions: ['tenant.write'], system_role: true }],
      ['/v1/orders/quote', { branchId: A.branchId, vehicleId: randomUUID(), serviceIds: [randomUUID()], totalMinor: 1 }],
    ] as const) {
      const r = await call('POST', url, body, A.token);
      assert.equal(r.statusCode, 400, url + ' ' + r.body);
    }
    // Un permiso inexistente o de plataforma no se puede conceder.
    assert.equal((await call('POST', '/v1/roles', { name: 'Raro', permissions: ['platform.admin'] }, A.token)).statusCode, 400);
  });

  await t.test('inyección SQL en parámetros: tratada como texto, sin errores internos', async () => {
    for (const payload of ["' OR 1=1 --", "'; DROP TABLE customers; --", '%\' UNION SELECT password_hash FROM auth_users --'])
      for (const url of ['/v1/customers?search=' + encodeURIComponent(payload), '/v1/vehicles?plate=' + encodeURIComponent(payload)]) {
        const r = await call('GET', url, undefined, A.token);
        assert.ok([200, 400].includes(r.statusCode), url + ' → ' + r.statusCode);
        assert.doesNotMatch(r.body, /argon2|password_hash|Dueño Empresa B/);
      }
    assert.ok((await db.tx((sql) => sql.query("SELECT 1 FROM customers LIMIT 1"), A.tenantId)).length >= 1, 'la tabla sigue existiendo');
  });

  await t.test('funciones de superadmin inaccesibles para dueños (BFLA)', async () => {
    for (const url of ['/v1/platform/tenants', '/v1/platform/metrics', '/v1/platform/audit', '/v1/platform/security-events', '/v1/platform/reminders', '/v1/platform/allocations'])
      assert.equal((await call('GET', url, undefined, A.token)).statusCode, 403, url);
    assert.equal((await call('PATCH', '/v1/platform/tenants/' + A.tenantId + '/license', { version: 1, status: 'ACTIVE', maxBranches: 99, maxEmployees: 99, modules: ['operations'], reason: 'Autoaprobación indebida' }, A.token)).statusCode, 403);
    assert.equal((await call('POST', '/v1/internal/jobs/maintenance', {}, null, { headers: { 'x-cashwash-cron': 'adivinado' } })).statusCode, 404);
  });

  await t.test('RLS en tablas globales: en contexto de empresa no se ven usuarios de otra', async () => {
    const own = await db.tx((sql) => sql.query<{ tenant_id: string | null }>('SELECT tenant_id FROM auth_users'), A.tenantId);
    assert.ok(own.length > 0);
    assert.ok(own.every((r) => r.tenant_id === A.tenantId || r.tenant_id === null), 'solo usuarios de A o globales');
    assert.equal((await db.tx((sql) => sql.query('SELECT id FROM auth_users WHERE tenant_id=$1', [B.tenantId]), A.tenantId)).length, 0);
    await assert.rejects(db.tx((sql) => sql.query("UPDATE auth_users SET display_name='x' WHERE tenant_id=$1 RETURNING id", [B.tenantId]).then((r) => { if (!r.length) throw new Error('0 filas'); }), A.tenantId));
  });

  await t.test('mínimo privilegio: el runtime no puede borrar datos de negocio', async () => {
    for (const table of ['customers', 'vehicles', 'wash_orders', 'licenses', 'auth_users', 'branches', 'roles', 'services'])
      await assert.rejects(db.tx((sql) => sql.query(`DELETE FROM ${table}`), A.tenantId), /permission denied|permiso denegado/i, table);
    await assert.rejects(db.tx((sql) => sql.query('UPDATE security_events SET outcome=$1', ['SUCCEEDED'])), /append-only|inmutable|not allowed|permission denied/i);
  });

  await t.test('login: bloqueo persistente, sin enumeración, IP falsificada ignorada', async () => {
    const ip = '10.200.1.1';
    const fail = (email: string, from = ip, headers: Record<string, string> = {}) => call('POST', '/v1/auth/login', { email, password: 'Contraseña equivocada 99' }, null, { ip: from, headers });
    // Cuenta real y correo inexistente responden igual en cada fase.
    const ghost = randomUUID() + '@example.test';
    for (let i = 0; i < 5; i++) {
      const [real, fake] = [await fail(A.email), await fail(ghost)];
      assert.equal(real.statusCode, 401); assert.equal(fake.statusCode, 401);
      assert.deepEqual(real.json(), fake.json());
    }
    const [realLocked, fakeLocked] = [await fail(A.email), await fail(ghost)];
    assert.equal(realLocked.statusCode, 429); assert.equal(fakeLocked.statusCode, 429);
    assert.equal(realLocked.json().error, fakeLocked.json().error);
    // Desde la IP atacante ni la contraseña correcta entra; desde otra IP el dueño real sí
    // (el bloqueo por cuenta va ligado a la IP: nadie puede dejar fuera a otra persona).
    assert.equal((await call('POST', '/v1/auth/login', { email: A.email, password }, null, { ip })).statusCode, 429);
    assert.equal((await call('POST', '/v1/auth/login', { email: A.email, password }, null, { ip: '10.201.1.1' })).statusCode, 200);
    // El bloqueo es persistente (en la base, login_failures), no depende de la memoria del proceso.
    const rows = await db.tx((sql) => sql.query<{ n: number }>("SELECT count(*)::int AS n FROM login_failures WHERE client_ip=$1 AND account_key IS NOT NULL", [ip]));
    assert.ok(rows[0]!.n >= 10);
    // X-Forwarded-For desde una IP que no es el BFF se ignora: el evento guarda la IP real.
    await fail(randomUUID() + '@example.test', '10.202.2.2', { 'x-forwarded-for': '1.2.3.4' });
    const hashOf = (value: string) => createHash('sha256').update('ip|' + value).digest('hex');
    const last = (await db.tx((sql) => sql.query<{ ip_hash: string }>("SELECT ip_hash FROM security_events WHERE event='auth.login_failed' ORDER BY created_at DESC LIMIT 1")))[0]!;
    assert.equal(last.ip_hash, hashOf('10.202.2.2'));
    // Desde loopback (el BFF) sí se respeta la IP del navegador.
    await fail(randomUUID() + '@example.test', '127.0.0.1', { 'x-forwarded-for': '198.51.100.7' });
    const viaBff = (await db.tx((sql) => sql.query<{ ip_hash: string }>("SELECT ip_hash FROM security_events WHERE event='auth.login_failed' ORDER BY created_at DESC LIMIT 1")))[0]!;
    assert.equal(viaBff.ip_hash, hashOf('198.51.100.7'));
    // Los eventos nunca contienen contraseñas ni tokens.
    const events = await db.tx((sql) => sql.query<{ details: unknown }>('SELECT details FROM security_events'));
    assert.doesNotMatch(JSON.stringify(events), /Contraseña equivocada|Frase privada|Bearer/);
  });

  await t.test('sesiones: inactividad, revocación al cambiar contraseña y tokens inventados', async () => {
    const C = await company('Empresa C');
    assert.equal((await call('GET', '/v1/me', undefined, C.token)).statusCode, 200);
    await db.tx((sql) => sql.query("UPDATE auth_sessions SET last_seen_at=now()-interval '3 hours' WHERE token_hash=$1", [tokenHash(C.token)]));
    assert.equal((await call('GET', '/v1/me', undefined, C.token)).statusCode, 401, 'sesión inactiva expira');
    const fresh = (await call('POST', '/v1/auth/login', { email: C.email, password })).json().token as string;
    // Contraseña débil o común: rechazada.
    assert.equal((await call('POST', '/v1/auth/password', { currentPassword: password, newPassword: 'password123' }, fresh)).json().error, 'WEAK_PASSWORD');
    // Fuerza bruta de la contraseña actual con una sesión robada: bloqueo tras 5 intentos.
    for (let i = 0; i < 5; i++)
      assert.equal((await call('POST', '/v1/auth/password', { currentPassword: 'adivinanza ' + i + ' larga', newPassword: 'Otra frase totalmente nueva 2026' }, fresh)).statusCode, 401);
    assert.equal((await call('POST', '/v1/auth/password', { currentPassword: password, newPassword: 'Otra frase totalmente nueva 2026' }, fresh)).statusCode, 429);
    // Token inventado con formato válido: rechazado.
    assert.equal((await call('GET', '/v1/me', undefined, newToken())).statusCode, 401);
    // Superadmin: 30 minutos de inactividad.
    const adminId = await fixtureAdmin(db), adminToken = newToken();
    await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at,last_seen_at) VALUES($1,$2,now()+interval '1 hour',now()-interval '31 minutes')", [tokenHash(adminToken), adminId]));
    assert.equal((await call('GET', '/v1/me', undefined, adminToken)).statusCode, 401);
  });

  await t.test('errores sin detalles internos y con id de correlación', async () => {
    const r = await call('GET', '/v1/orders/no-es-un-uuid', undefined, A.token);
    assert.equal(r.statusCode, 400);
    assert.ok(r.headers['x-request-id']);
    assert.doesNotMatch(r.body, /stack|at .*\.ts|SELECT|postgres|node_modules/i);
    const unauth = await call('GET', '/v1/customers');
    assert.equal(unauth.statusCode, 401);
  });

  await t.test('política de contraseñas: comunes, repetitivas y datos propios', () => {
    assert.ok(passwordWeakness('password123'));
    assert.ok(passwordWeakness('Contraseña 123'));
    assert.ok(passwordWeakness('aaaaaaaaaa'));
    assert.ok(passwordWeakness('dueno@negocio.do', { email: 'dueno@negocio.do' }));
    assert.ok(passwordWeakness('Lavado Rapido', { names: ['Lavado Rápido'.normalize('NFD').replace(/\p{M}/gu, '')] }));
    assert.equal(passwordWeakness('Mi frase de acceso larga y propia'), null);
  });
});
