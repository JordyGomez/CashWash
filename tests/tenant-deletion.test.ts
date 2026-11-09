import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

test('eliminar empresa: archivo permanente, acceso revocado, empresa congelada y registro auditado', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  const adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(adminToken), adminId]));
  let ip = 30;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token: string | null = adminToken) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.8.0.' + (ip++ % 250), headers: token ? { authorization: 'Bearer ' + token } : {} });
  const password = 'Contraseña del dueño a eliminar 2026', email = randomUUID() + '@example.test', name = 'Lavado a eliminar';
  const reason = 'Cliente solicitó cerrar su cuenta por escrito';
  const signup = await call('POST', '/v1/auth/signup', { businessName: name, ownerName: 'Dueño', email, password }, null);
  assert.equal(signup.statusCode, 201, signup.body);
  const tenantId = signup.json().tenantId as string, base = '/v1/platform/tenants/' + tenantId;
  await call('POST', base + '/trial', { version: 1, days: 7, modules: ['operations', 'employees'], maxBranches: 2, maxEmployees: 5, reason });
  const ownerToken = (await call('POST', '/v1/auth/login', { email, password }, null)).json().token as string;
  assert.equal((await call('POST', '/v1/branches', { name: 'Sucursal Norte' }, ownerToken)).statusCode, 201);
  const customer = await call('POST', '/v1/customers', { name: 'Cliente histórico', phone: '8095550000' }, ownerToken);
  assert.ok([200, 201].includes(customer.statusCode), customer.body);

  // Solo superadmin y con el nombre exacto.
  assert.equal((await call('POST', base + '/delete', { confirmName: name, reason }, ownerToken)).statusCode, 403);
  assert.equal((await call('POST', base + '/delete', { confirmName: 'Otro nombre', reason })).json().error, 'CONFIRMATION_MISMATCH');
  assert.equal((await call('POST', base + '/delete', { confirmName: name, reason: 'corto' })).statusCode, 400);

  const deleted = await call('POST', base + '/delete', { confirmName: name, reason });
  assert.equal(deleted.statusCode, 200, deleted.body);
  assert.match(deleted.json().snapshotSha256, /^[0-9a-f]{64}$/);
  assert.equal(deleted.json().rowCounts.branches, 2);
  assert.equal(deleted.json().rowCounts.customers, 1);
  assert.equal(deleted.json().accountsDeactivated, 1);

  // Sin acceso: sesión cerrada, login rechazado y el correo queda libre para un alta nueva.
  assert.equal((await call('GET', '/v1/me', undefined, ownerToken)).statusCode, 401);
  assert.equal((await call('POST', '/v1/auth/login', { email, password }, null)).statusCode, 401);
  assert.equal((await call('POST', '/v1/auth/signup', { businessName: 'Nueva', ownerName: 'X', email, password }, null)).statusCode, 201);

  // El archivo conserva todos los datos, sin contraseñas ni secretos, y su huella se verifica.
  const record = await call('GET', base + '/deletion?include=snapshot');
  assert.equal(record.statusCode, 200, record.body);
  const snapshot = record.json().snapshot;
  assert.equal(snapshot.tables.tenants[0].name, name);
  assert.equal(snapshot.tables.auth_users[0].email, email);
  assert.equal(snapshot.tables.auth_users[0].password_hash, undefined);
  assert.equal(snapshot.tables.customers[0].name, 'Cliente histórico');
  assert.equal(record.json().reason, reason);
  assert.equal(record.json().deleted_by_name, 'Operador de pruebas');
  const verified = await db.tx((sql) => sql.query<{ ok: boolean }>("SELECT encode(sha256(snapshot::text::bytea),'hex')=snapshot_sha256 AS ok FROM tenant_deletions WHERE tenant_id=$1", [tenantId]));
  assert.equal(verified[0]!.ok, true);
  // Los datos originales siguen en sus tablas.
  assert.equal((await db.tx((sql) => sql.query('SELECT id FROM customers'), tenantId)).length, 1);

  // Inmutable para siempre: ni el archivo ni la empresa pueden cambiar o borrarse.
  await assert.rejects(db.tx((sql) => sql.query("UPDATE tenant_deletions SET reason='cambiado por alguien' WHERE tenant_id=$1", [tenantId])));
  await assert.rejects(db.tx((sql) => sql.query('DELETE FROM tenant_deletions WHERE tenant_id=$1', [tenantId])));
  await assert.rejects(db.tx((sql) => sql.query("UPDATE tenants SET name='Resucitada'"), tenantId));
  await assert.rejects(db.tx((sql) => sql.query('DELETE FROM tenants'), tenantId));
  const license = (await db.tx((sql) => sql.query<{ version: number; status: string }>('SELECT version,status FROM licenses'), tenantId))[0]!;
  assert.equal(license.status, 'CANCELLED');
  const revive = await call('POST', base + '/trial', { version: license.version, days: 7, modules: ['operations'], maxBranches: 1, maxEmployees: 1, reason });
  assert.equal(revive.statusCode, 409);
  assert.equal(revive.json().error, 'TENANT_DELETED');
  assert.equal((await call('POST', base + '/delete', { confirmName: name, reason })).json().error, 'TENANT_DELETED');
  // Nadie puede devolver el acceso a una empresa eliminada.
  assert.equal((await call('POST', base + '/owner-access', { reason })).json().error, 'TENANT_DELETED');
  const overview = (await call('GET', base + '/overview')).json();
  assert.ok(overview.tenant.deleted_at);
  assert.equal(overview.owners[0].active, false);

  // Registro de la eliminación en ambas auditorías y en los listados.
  const platform = (await call('GET', '/v1/platform/audit?limit=100')).json().items.find((e: any) => e.action === 'tenant.deleted');
  assert.equal(platform.details.tenantName, name);
  assert.equal(platform.details.snapshotSha256, deleted.json().snapshotSha256);
  const tenantAudit = await db.tx((sql) => sql.query<{ action: string }>("SELECT action FROM audit_events WHERE action='tenant.deleted'"), tenantId);
  assert.equal(tenantAudit.length, 1);
  const list = (await call('GET', '/v1/platform/deletions')).json();
  assert.equal(list[0].tenant_name, name);
  assert.equal(list[0].snapshot, undefined, 'el listado no descarga la copia completa');
  const companies = (await call('GET', '/v1/platform/tenants?limit=50')).json().items;
  assert.ok(companies.find((c: any) => c.id === tenantId).deleted_at);
  assert.ok((await call('GET', '/v1/platform/metrics')).json().tenants.deleted >= 1);
});
