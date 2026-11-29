import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { testInvitation, hire, manualAssignment } from '../scripts/test-access-fixtures.js';

test('historial completo de órdenes, fechas del negocio y páginas con permisos', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  t.after(async () => { await app.close(); await db.close(); });
  let ip = 1;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token?: string, body?: object, key?: string) =>
    app.inject({ method, url, payload: body, remoteAddress: '127.7.' + Math.floor(ip++ / 250) + '.' + (ip % 250),
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(key ? { 'idempotency-key': key } : {}) } });
  const password = 'Contraseña de prueba para el historial 2026';
  async function account() {
    const email = randomUUID() + '@example.test', invitation = await testInvitation(db, email, { maxBranches: 2 });
    const registered = await call('POST', '/v1/auth/register', undefined, {
      email, password, businessName: 'Historial de prueba', ownerName: 'Dueño del historial', invitationCode: invitation.invitationCode,
    });
    assert.equal(registered.statusCode, 201, registered.body);
    // Estas pruebas cubren la asignación manual; la automática tiene sus propias pruebas.
    await manualAssignment(db, registered.json().tenantId);
    const login = await call('POST', '/v1/auth/login', undefined, { email, password });
    assert.equal(login.statusCode, 200, login.body);
    return { ...registered.json(), token: login.json().token as string };
  }
  const owner = await account(), foreign = await account();
  const second = await call('POST', '/v1/branches', owner.token, { name: 'Segunda sucursal' });
  assert.equal(second.statusCode, 201, second.body);
  const otherBranch = second.json().id as string;
  const roles = (await call('GET', '/v1/roles', owner.token)).json();
  async function employee(role: string) {
    const created = await hire(app, db, owner.token, {
      name: role === 'WASHER' ? 'Lavador del historial' : 'Administrador de sucursal', branchId: owner.branchId,
      roleId: roles.find((r: { name: string }) => r.name === role).id,
    });
    assert.equal(created.statusCode, 201, created.body);
    const credentials = created.json();
    const login = await call('POST', '/v1/auth/login', undefined, { email: credentials.login, password: credentials.initialPassword });
    const change = await call('POST', '/v1/auth/password', login.json().token, { currentPassword: credentials.initialPassword, newPassword: password });
    assert.equal(change.statusCode, 204, change.body);
    const session = await call('POST', '/v1/auth/login', undefined, { email: credentials.login, password });
    return { id: credentials.id as string, token: session.json().token as string };
  }
  const worker = await employee('WASHER'), manager = await employee('BRANCH_ADMIN');
  const services = new Map<string, string>();
  for (const [token, branch] of [[owner.token, owner.branchId], [owner.token, otherBranch], [foreign.token, foreign.branchId]]) {
    const result = await call('POST', '/v1/services', token, {
      branchId: branch, name: 'Lavado histórico', durationMinutes: 20, prices: [{ category: 'SEDAN', amountMinor: 35000 }],
    });
    assert.equal(result.statusCode, 201, result.body);
    services.set(branch, result.json().id);
  }
  const dates = [
    '2026-04-01T03:59:59.999999Z', '2026-04-01T04:00:00.000000Z',
    '2026-04-01T18:00:00.123456Z', '2026-04-01T18:00:00.123456Z',
    '2026-04-02T03:59:59.999999Z', '2026-04-02T04:00:00.000000Z',
    '2026-04-01T18:00:00.123455Z', '2026-03-20T12:00:00.000000Z',
  ];
  const orders: { id: string; timestamp: string; state: string }[] = [];
  async function visit(account: typeof owner, branchId: string, plate: string | null, state: string, timestamp: string, assignedUserId?: string) {
    const vehicle = await call('POST', '/v1/vehicles', account.token, { plate, category: 'SEDAN' });
    assert.equal(vehicle.statusCode, 201, vehicle.body);
    const received = await call('POST', '/v1/orders', account.token, {
      branchId, vehicleId: vehicle.json().id, serviceIds: [services.get(branchId)], assignedUserId: assignedUserId ?? null,
    }, randomUUID());
    assert.equal(received.statusCode, 201, received.body);
    const id = received.json().id as string;
    if (state === 'DELIVERED') {
      for (const [version, target] of ['EXTERIOR', 'READY', 'DELIVERED'].entries()) {
        const moved = await call('PATCH', '/v1/orders/' + id + '/state', account.token, { state: target, version: version + 1 });
        assert.equal(moved.statusCode, 200, moved.body);
      }
    } else if (state === 'CANCELLED') {
      const cancelled = await call('PATCH', '/v1/orders/' + id + '/state', account.token, { state, version: 1, note: 'Cancelación solicitada para prueba de historial' });
      assert.equal(cancelled.statusCode, 200, cancelled.body);
    }
    await db.tx((sql) => sql.query('UPDATE wash_orders SET created_at=$1 WHERE id=$2', [timestamp, id]), account.tenantId);
    return { id, state, timestamp };
  }
  for (const [index, timestamp] of dates.entries()) orders.push(await visit(
    owner, owner.branchId, index === 7 ? null : 'HIST' + (index + 1),
    ['DELIVERED', 'DELIVERED', 'CANCELLED', 'RECEIVED', 'DELIVERED', 'CANCELLED', 'RECEIVED', 'DELIVERED'][index]!, timestamp,
    index === 1 ? worker.id : undefined,
  ));
  const other = await visit(owner, otherBranch, 'BRANCH', 'CANCELLED', '2026-04-01T12:00:00.000000Z');
  const outsider = await visit(foreign, foreign.branchId, 'HIST2', 'DELIVERED', dates[1]!);
  const list = (query = '', token = owner.token) => call('GET', '/v1/orders?branchId=' + owner.branchId + query, token);
  await t.test('el listado anterior conserva paginación por ID y no se limita al tablero activo', async () => {
    const result = await list();
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.deepEqual(result.json().items.map((r: { id: string }) => r.id), orders.map((r) => r.id).sort());
    const board = (await call('GET', '/v1/board?branchId=' + owner.branchId, owner.token)).json();
    assert.equal(board.items.length, 2);
    assert.ok(board.items.every((r: { state: string }) => r.state === 'RECEIVED'));
  });
  await t.test('las páginas recientes no pierden microsegundos ni empates y recorren todo el alcance', async () => {
    const expected = [...orders].sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.id.localeCompare(a.id)).map((r) => r.id);
    const seen: string[] = [];
    let after: string | null = null;
    do {
      const result = await list('&sort=recent&limit=2' + (after ? '&after=' + after : ''));
      assert.equal(result.statusCode, 200, result.body);
      const page = result.json();
      seen.push(...page.items.map((r: { id: string }) => r.id));
      after = page.nextCursor;
      assert.equal(Boolean(after), page.hasMore);
      assert.ok(seen.length <= orders.length, 'La paginación debe avanzar');
    } while (after);
    assert.deepEqual(seen, expected);
    assert.equal(new Set(seen).size, orders.length);
  });
  await t.test('las fechas incluyen el día final y usan medianoche del negocio, no UTC', async () => {
    const result = await list('&sort=recent&fromDate=2026-04-01&throughDate=2026-04-01');
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json().items.map((r: { id: string }) => r.id).sort(), [1, 2, 3, 4, 6].map((i) => orders[i]!.id).sort());
    const delivered = await list('&sort=recent&fromDate=2026-04-01&throughDate=2026-04-01&state=DELIVERED&plate=h-i%20st');
    assert.equal(delivered.statusCode, 200, delivered.body);
    assert.deepEqual(delivered.json().items.map((r: { id: string }) => r.id), [orders[4]!.id, orders[1]!.id]);
    assert.equal((await list('&sort=recent&plate=hist2')).json().items[0].id, orders[1]!.id);
    assert.equal((await list('&sort=recent&plate=ZZ')).json().items.length, 0);
  });
  await t.test('los cursores no permiten consultar otra empresa, sucursal o asignación', async () => {
    for (const id of [outsider.id, other.id, randomUUID()]) assert.equal((await list('&sort=recent&after=' + id)).statusCode, 404);
    assert.equal((await call('GET', '/v1/orders?sort=recent&branchId=' + otherBranch, manager.token)).statusCode, 404);
    assert.equal((await list('&sort=recent&after=' + other.id, manager.token)).statusCode, 404);
    assert.equal((await list('&sort=recent&after=' + orders[0]!.id, worker.token)).statusCode, 404);
  });
  await t.test('los filtros y las páginas no amplían permisos ni devuelven importes al lavador', async () => {
    const own = await list('&sort=recent&state=DELIVERED&fromDate=2026-04-01', worker.token);
    assert.equal(own.statusCode, 200, own.body);
    assert.equal(own.json().items.length, 1);
    const row = own.json().items[0];
    assert.equal(row.id, orders[1]!.id);
    assert.equal('total_minor' in row, false);
    assert.equal('currency' in row, false);
    assert.ok(row.lines.every((line: object) => !('amount_minor' in line)));
    const events = await call('GET', '/v1/orders/' + row.id + '/history', worker.token);
    assert.equal(events.statusCode, 200, events.body);
    assert.ok(events.json().every((e: { actor_name: string }) => e.actor_name === 'Dueño del historial'));
    assert.ok(!events.body.includes('password_hash'));
    assert.equal((await list('&sort=recent', manager.token)).json().items.length, orders.length);
    assert.equal((await list('&sort=recent', foreign.token)).statusCode, 404);
  });
  await t.test('fechas, estados y búsquedas inválidas se rechazan sin afectar el tablero', async () => {
    for (const query of ['&fromDate=2026-02-30', '&fromDate=0000-01-01', '&fromDate=2026-04-02&throughDate=2026-04-01', '&sort=unknown', '&plate=%25_', '&plate=A', '&state=UNKNOWN', '&tenantId=' + foreign.tenantId])
      assert.equal((await list(query)).statusCode, 400, query);
    for (const query of ['sort=recent', 'fromDate=2026-04-01', 'plate=HIST'])
      assert.equal((await call('GET', '/v1/board?' + query, owner.token)).statusCode, 400);
    assert.equal((await call('GET', '/v1/orders?sort=recent')).statusCode, 401);
  });
  await t.test('el historial completo sigue accesible cuando la licencia está suspendida', async () => {
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), owner.tenantId);
    const result = await list('&sort=recent&state=DELIVERED');
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().items.length, 4);
    assert.equal((await call('GET', '/v1/orders/' + orders[1]!.id + '/history', owner.token)).statusCode, 200);
    assert.equal((await call('POST', '/v1/customers', owner.token, { name: 'Bloqueado' })).json().error, 'LICENSE_READ_ONLY');
  });
});
