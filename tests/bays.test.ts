import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { testInvitation, hire, manualAssignment } from '../scripts/test-access-fixtures.js';

test('áreas por sucursal: capacidad concurrente, permisos y preservación histórica', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  t.after(async () => { await app.close(); await db.close(); });
  let ip = 1;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token?: string, body?: object, key?: string) => app.inject({
    method, url, payload: body, remoteAddress: '127.6.' + Math.floor(ip++ / 250) + '.' + (ip % 250),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(key ? { 'idempotency-key': key } : {}) },
  });
  const password = 'Contraseña privada para áreas de prueba 2026';
  async function account() {
    const email = randomUUID() + '@example.test';
    const registered = await call('POST', '/v1/auth/register', undefined, { email, password, businessName: 'Áreas de prueba', ownerName: 'Dueño', invitationCode: (await testInvitation(db, email, { maxBranches: 2 })).invitationCode });
    assert.equal(registered.statusCode, 201, registered.body);
    // Estas pruebas cubren la asignación manual; la automática tiene sus propias pruebas.
    await manualAssignment(db, registered.json().tenantId);
    return { ...registered.json(), token: (await call('POST', '/v1/auth/login', undefined, { email, password })).json().token as string };
  }
  const owner = await account(), foreign = await account();
  const roles = (await call('GET', '/v1/roles', owner.token)).json();
  async function employee(role: string) {
    const response = await hire(app, db, owner.token, { name: role, branchId: owner.branchId, roleId: roles.find((r: { name: string }) => r.name === role).id });
    assert.equal(response.statusCode, 201, response.body);
    const user = response.json();
    const initial = await call('POST', '/v1/auth/login', undefined, { email: user.login, password: user.initialPassword });
    assert.equal((await call('POST', '/v1/auth/password', initial.json().token, { currentPassword: user.initialPassword, newPassword: password })).statusCode, 204);
    return (await call('POST', '/v1/auth/login', undefined, { email: user.login, password })).json().token as string;
  }
  const managerToken = await employee('BRANCH_ADMIN'), workerToken = await employee('WASHER');
  const branch2 = (await call('POST', '/v1/branches', owner.token, { name: 'Sucursal secundaria' })).json().id;
  const create = (name: string, capacity = 1, branchId = owner.branchId, token = owner.token) => call('POST', '/v1/bays', token, { name, capacity, branchId });
  const created = await create('Exterior'); assert.equal(created.statusCode, 201, created.body);
  const bay = created.json();
  const other = (await create('Exterior', 1, branch2)).json(), outsider = (await create('Exterior', 1, foreign.branchId, foreign.token)).json();
  const service = await call('POST', '/v1/services', owner.token, { branchId: owner.branchId, name: 'Lavado', durationMinutes: 20, prices: [{ category: 'SEDAN', amountMinor: 35000 }] });
  assert.equal(service.statusCode, 201, service.body);
  async function vehicle() {
    const result = await call('POST', '/v1/vehicles', owner.token, { category: 'SEDAN' });
    assert.equal(result.statusCode, 201, result.body); return result.json().id as string;
  }
  const bodies = await Promise.all([vehicle(), vehicle(), vehicle()].map(async (id) => ({ branchId: owner.branchId, vehicleId: await id, serviceIds: [service.json().id], bayId: bay.id })));
  const patch = (id: string, body: object, token = owner.token) => call('PATCH', '/v1/bays/' + id, token, body);
  let firstId = '', firstKey = '', firstBody: typeof bodies[number];
  await t.test('catálogo paginado, nombres únicos por sucursal y datos aislados', async () => {
    assert.equal((await create('exterior')).statusCode, 409);
    assert.equal((await create('Interior', 2)).statusCode, 201);
    const first = await call('GET', '/v1/bays?branchId=' + owner.branchId + '&limit=1', owner.token);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(first.headers['cache-control'], 'no-store');
    assert.equal(first.json().hasMore, true);
    const second = await call('GET', '/v1/bays?branchId=' + owner.branchId + '&limit=1&after=' + first.json().nextCursor, owner.token);
    assert.equal(second.json().items.length, 1);
    assert.notEqual(second.json().items[0].id, first.json().items[0].id);
    assert.equal((await call('GET', '/v1/bays?branchId=' + foreign.branchId, owner.token)).statusCode, 404);
    assert.equal((await patch(outsider.id, { name: 'Intrusión', capacity: 1, active: false, version: 1 })).statusCode, 404);
    assert.equal((await db.tx((sql) => sql.query('SELECT id FROM wash_bays'))).length, 0);
    await assert.rejects(db.tx((sql) => sql.query('INSERT INTO wash_bays(id,tenant_id,branch_id,name) VALUES($1,$2,$3,$4)', [randomUUID(), foreign.tenantId, foreign.branchId, 'Intrusión']), owner.tenantId), /row-level security/i);
    assert.equal((await call('GET', '/v1/bays?branchId=' + owner.branchId, managerToken)).statusCode, 200);
    assert.equal((await call('GET', '/v1/bays?branchId=' + branch2, managerToken)).statusCode, 404);
    assert.equal((await call('GET', '/v1/bays?branchId=' + owner.branchId, workerToken)).statusCode, 403);
    assert.equal((await create('Sin permiso', 1, owner.branchId, managerToken)).statusCode, 403);
  });
  await t.test('dos recepciones concurrentes respetan capacidad y el reintento no ocupa dos plazas', async () => {
    const keys = [randomUUID(), randomUUID()];
    const responses = await Promise.all(bodies.slice(0, 2).map((body, i) => call('POST', '/v1/orders', owner.token, body, keys[i])));
    assert.deepEqual(responses.map((r) => r.statusCode).sort(), [201, 409]);
    const winner = responses.findIndex((r) => r.statusCode === 201);
    assert.equal(responses[1 - winner]!.json().error, 'BAY_FULL');
    firstId = responses[winner]!.json().id; firstBody = bodies[winner]!; firstKey = keys[winner]!;
    const replay = await call('POST', '/v1/orders', owner.token, firstBody, firstKey);
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().id, firstId);
    const usage = (await call('GET', '/v1/bays?branchId=' + owner.branchId, owner.token)).json().items.find((row: { id: string }) => row.id === bay.id);
    assert.equal(usage.occupied, 1);
    assert.equal(replay.json().bay, 'Exterior');
    assert.equal(replay.json().bay_id, bay.id);
  });
  await t.test('no se puede desactivar un área ocupada ni asignar otra sucursal o empresa', async () => {
    const blocked = await patch(bay.id, { name: 'Exterior', capacity: 1, active: false, version: 1 });
    assert.equal(blocked.json().error, 'BAY_IN_USE');
    for (const id of [other.id, outsider.id]) {
      const result = await call('POST', '/v1/orders', owner.token, { ...bodies[2], bayId: id }, randomUUID());
      assert.equal(result.statusCode, 404, result.body);
    }
    await assert.rejects(db.tx((sql) => sql.query('UPDATE wash_orders SET bay_id=$1 WHERE id=$2', [other.id, firstId]), owner.tenantId), /foreign key/i);
    const changed = await call('PATCH', '/v1/orders/' + firstId + '/assignment', owner.token, { assignedUserId: null, bayId: other.id, version: 1 });
    assert.equal(changed.statusCode, 404);
  });
  await t.test('dos reasignaciones concurrentes tampoco ocupan la misma plaza', async () => {
    const target = (await create('Concurrencia')).json();
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const result = await call('POST', '/v1/orders', owner.token, { ...bodies[0], vehicleId: await vehicle(), bayId: null }, randomUUID());
      assert.equal(result.statusCode, 201, result.body); ids.push(result.json().id);
    }
    const results = await Promise.all(ids.map((id) => call('PATCH', '/v1/orders/' + id + '/assignment', owner.token, { assignedUserId: null, bayId: target.id, version: 1 })));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal(results.find((r) => r.statusCode === 409)!.json().error, 'BAY_FULL');
    const winner = results.find((r) => r.statusCode === 200)!.json();
    assert.equal((await call('PATCH', '/v1/orders/' + winner.id + '/assignment', owner.token, { assignedUserId: null, bayId: null, version: 2 })).statusCode, 200);
  });
  await t.test('renombrar conserva el snapshot histórico y las actualizaciones obsoletas se rechazan', async () => {
    const updated = await patch(bay.id, { name: 'Exterior renovada', capacity: 2, active: true, version: 1 });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().version, 2);
    assert.equal((await patch(bay.id, { name: 'Cambio obsoleto', capacity: 1, active: true, version: 1 })).json().error, 'STALE_VERSION');
    assert.equal((await call('GET', '/v1/orders/' + firstId, owner.token)).json().bay, 'Exterior');
    const kept = await call('PATCH', '/v1/orders/' + firstId + '/assignment', owner.token, { assignedUserId: null, bayId: bay.id, version: 1 });
    assert.equal(kept.statusCode, 200, kept.body);
    assert.equal(kept.json().bay, 'Exterior');
    const second = await call('POST', '/v1/orders', owner.token, bodies[2], randomUUID());
    assert.equal(second.statusCode, 201, second.body);
    assert.equal(second.json().bay, 'Exterior renovada');
    assert.equal((await patch(bay.id, { name: 'Exterior renovada', capacity: 1, active: true, version: 2 })).json().error, 'BAY_IN_USE');
    const released = await call('PATCH', '/v1/orders/' + second.json().id + '/assignment', owner.token, { assignedUserId: null, bayId: null, version: 1 });
    assert.equal(released.statusCode, 200, released.body);
    assert.equal(released.json().bay, null);
    const events = (await call('GET', '/v1/orders/' + second.json().id + '/history', owner.token)).json();
    assert.ok(events.some((e: { details: { beforeBayId: string; bayId: string | null } }) => e.details.beforeBayId === bay.id && e.details.bayId === null));
  });
  await t.test('las áreas funcionan sin módulo de empleados y se liberan al cancelar', async () => {
    await db.tx((sql) => sql.query("UPDATE tenant_modules SET enabled=false WHERE module_key='employees'"), owner.tenantId);
    const moved = await call('PATCH', '/v1/orders/' + firstId + '/assignment', owner.token, { assignedUserId: null, bayId: bay.id, version: 2 });
    assert.equal(moved.statusCode, 200, moved.body);
    const cancelled = await call('PATCH', '/v1/orders/' + firstId + '/state', owner.token, { state: 'CANCELLED', version: 3, note: 'Fin de la visita de prueba' });
    assert.equal(cancelled.statusCode, 200, cancelled.body);
    const deactivated = await patch(bay.id, { name: 'Exterior renovada', capacity: 2, active: false, version: 2 });
    assert.equal(deactivated.statusCode, 200, deactivated.body);
    assert.equal((await call('POST', '/v1/orders', owner.token, { ...firstBody, vehicleId: await vehicle() }, randomUUID())).json().error, 'BAY_INACTIVE');
    const active = (await call('GET', '/v1/bays?branchId=' + owner.branchId, owner.token)).json().items;
    assert.ok(active.every((row: { id: string }) => row.id !== bay.id));
    const archived = (await call('GET', '/v1/bays?branchId=' + owner.branchId + '&includeInactive=true', owner.token)).json().items;
    assert.ok(archived.some((row: { id: string }) => row.id === bay.id));
    const legacyReplay = await call('POST', '/v1/orders', owner.token, firstBody, firstKey);
    assert.equal(legacyReplay.statusCode, 200, legacyReplay.body);
  });
  await t.test('validaciones, auditoría y suspensión preservan el catálogo y sus permisos', async () => {
    for (const capacity of [0, 1.5, 1001]) assert.equal((await create('Inválida', capacity)).statusCode, 400);
    assert.equal((await call('GET', '/v1/bays?branchId=' + owner.branchId)).statusCode, 401);
    await assert.rejects(db.tx((sql) => sql.query('DELETE FROM wash_bays'), owner.tenantId), /permission denied/i);
    const events = (await call('GET', '/v1/audit', owner.token)).json();
    assert.ok(events.some((e: { action: string }) => e.action === 'bay.created'));
    assert.ok(events.some((e: { action: string }) => e.action === 'bay.updated'));
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), owner.tenantId);
    assert.equal((await call('GET', '/v1/bays?branchId=' + owner.branchId, owner.token)).statusCode, 200);
    assert.equal((await create('Bloqueada')).json().error, 'LICENSE_READ_ONLY');
  });
});
