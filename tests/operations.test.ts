import { testInvitation, hire, manualAssignment } from '../scripts/test-access-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connectDatabase } from '../apps/api/src/database.js';
import { buildApp } from '../apps/api/src/app.js';

test('operaciones de lavado: precio histórico, estados, permisos y concurrencia', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL });
  const app = await buildApp(db); let ip = 1;
  t.after(async () => { await app.close(); await db.close(); });
  async function call(method: 'GET' | 'POST' | 'PATCH', url: string, token?: string, body?: Record<string, unknown>, key?: string) {
    return app.inject({ method, url, remoteAddress: '127.0.4.' + ip++, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(key ? { 'idempotency-key': key } : {}) }, payload: body });
  }
  const password = 'A private test passphrase for operations';
  async function register() {
    const email = randomUUID() + '@example.test';
    const created = await call('POST', '/v1/auth/register', undefined, { email, password, businessName: 'Pruebas operativas', ownerName: 'Dueño', invitationCode: (await testInvitation(db, email)).invitationCode });
    assert.equal(created.statusCode, 201, created.body);
    // Estas pruebas cubren la asignación manual; la automática tiene sus propias pruebas.
    await manualAssignment(db, created.json().tenantId);
    const logged = await call('POST', '/v1/auth/login', undefined, { email, password });
    return { ...created.json(), token: logged.json().token as string };
  }
  const a = await register(), b = await register();
  const customer = await call('POST', '/v1/customers', a.token, { name: 'Cliente de prueba' });
  assert.equal(customer.statusCode, 201, customer.body);
  const customerId = customer.json().id;
  const car = await call('POST', '/v1/vehicles', a.token, { customerId, plate: ' a 123-456 ', category: 'SEDAN', make: 'Marca de prueba' });
  assert.equal(car.statusCode, 201, car.body);
  const vehicleId = car.json().id;
  const createService = (token: string, branchId: string, amount = 35000) => call('POST', '/v1/services', token, { branchId, name: 'Lavado exterior', durationMinutes: 20, prices: [{ category: 'SEDAN', amountMinor: amount }, { category: 'SUV', amountMinor: 50000 }] });
  const service = await createService(a.token, a.branchId); assert.equal(service.statusCode, 201, service.body);
  const serviceId = service.json().id;
  const orderBody = { branchId: a.branchId, vehicleId, serviceIds: [serviceId] };
  let orderId: string;
  await t.test('clientes rápidos y vehículos con/sin placa, normalización y duplicados', async () => {
    assert.equal(car.json().plate, 'A123456');
    assert.equal((await call('GET', '/v1/vehicles?plate=a123-456', a.token)).json().items[0].id, vehicleId);
    assert.equal((await call('POST', '/v1/vehicles', a.token, { category: 'SEDAN', plate: 'A123456' })).statusCode, 409);
    assert.equal((await call('POST', '/v1/vehicles', a.token, { category: 'MOTORCYCLE' })).statusCode, 201);
    assert.equal((await call('POST', '/v1/vehicles', a.token, { category: 'MOTORCYCLE' })).statusCode, 201);
    assert.equal((await call('POST', '/v1/customers', a.token, {})).statusCode, 400);
    assert.equal((await call('POST', '/v1/vehicles', b.token, { customerId, category: 'SEDAN' })).statusCode, 404);
  });
  await t.test('paginación y búsqueda no pierden registros ni exponen otra empresa', async () => {
    const first = (await call('GET', '/v1/vehicles?limit=1', a.token)).json();
    assert.equal(first.items.length, 1); assert.equal(first.hasMore, true);
    const second = (await call('GET', '/v1/vehicles?limit=1&after=' + first.nextCursor, a.token)).json();
    assert.notEqual(first.items[0].id, second.items[0].id);
    assert.equal((await call('GET', '/v1/customers?search=cliente', a.token)).json().items.length, 1);
    assert.equal((await call('GET', '/v1/customers', b.token)).json().items.length, 0);
  });
  await t.test('cotización usa categoría/sucursal del servidor y rechaza precio inventado', async () => {
    const quote = await call('POST', '/v1/orders/quote', a.token, orderBody);
    assert.equal(quote.statusCode, 200, quote.body); assert.equal(quote.json().totalMinor, 35000);
    assert.equal((await call('POST', '/v1/orders', a.token, { ...orderBody, totalMinor: 1 }, randomUUID())).statusCode, 400);
    assert.equal((await call('POST', '/v1/orders', a.token, orderBody)).statusCode, 400, 'Idempotency-Key es obligatorio');
    assert.equal((await call('POST', '/v1/orders/quote', a.token, { ...orderBody, serviceIds: [serviceId, serviceId] })).statusCode, 400);
    const unpriced = (await call('POST', '/v1/vehicles', a.token, { category: 'TRUCK' })).json().id;
    assert.equal((await call('POST', '/v1/orders/quote', a.token, { ...orderBody, vehicleId: unpriced })).statusCode, 409);
    assert.equal((await call('POST', '/v1/orders', b.token, orderBody, randomUUID())).statusCode, 404);
    assert.equal((await call('GET', '/v1/services?branchId=' + a.branchId, b.token)).statusCode, 404);
  });
  await t.test('reintentos concurrentes crean una orden; otra solicitud con la clave produce conflicto', async () => {
    const key = randomUUID();
    const results = await Promise.all([call('POST', '/v1/orders', a.token, orderBody, key), call('POST', '/v1/orders', a.token, orderBody, key)]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 201]);
    assert.equal(results[0]!.json().id, results[1]!.json().id); orderId = results[0]!.json().id;
    assert.equal((await call('POST', '/v1/orders', a.token, { ...orderBody, notes: 'Otra solicitud' }, key)).json().error, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await call('POST', '/v1/orders', a.token, orderBody, randomUUID())).json().error, 'VEHICLE_ALREADY_ACTIVE');
    const history = (await call('GET', '/v1/orders/' + orderId + '/history', a.token)).json();
    assert.equal(history.length, 1);
  });
  await t.test('las líneas mantienen el precio y nombre original tras cambiar el catálogo', async () => {
    const changed = await call('PATCH', '/v1/services/' + serviceId, a.token, { name: 'Lavado nuevo nombre', durationMinutes: 25, active: true, version: 1, prices: [{ category: 'SEDAN', amountMinor: 70000 }] });
    assert.equal(changed.statusCode, 200, changed.body);
    const old = (await call('GET', '/v1/orders/' + orderId, a.token)).json();
    assert.equal(old.total_minor, 35000); assert.equal(old.lines[0].amount_minor, 35000); assert.equal(old.lines[0].name, 'Lavado exterior');
    assert.equal((await call('POST', '/v1/orders/quote', a.token, orderBody)).json().totalMinor, 70000);
    assert.equal((await call('PATCH', '/v1/services/' + serviceId, b.token, { name: 'Cambio ajeno', durationMinutes: 10, active: true, version: 2, prices: [{ category: 'SEDAN', amountMinor: 1 }] })).statusCode, 404);
  });
  await t.test('cambiar propietario conserva el contacto histórico de órdenes anteriores', async () => {
    const nextCustomer = (await call('POST', '/v1/customers', a.token, { phone: '8095550111' })).json().id;
    const update = await call('PATCH', '/v1/vehicles/' + vehicleId + '/contact', a.token, { customerId: nextCustomer, version: 1 });
    assert.equal(update.statusCode, 200, update.body);
    assert.equal((await call('GET', '/v1/orders/' + orderId, a.token)).json().customer_id, customerId);
    assert.equal((await call('PATCH', '/v1/vehicles/' + vehicleId + '/contact', a.token, { customerId: null, version: 1 })).statusCode, 409);
  });
  let workerToken: string, workerId: string;
  await t.test('asignación valida empresa, sucursal y personal habilitado', async () => {
    const roles = (await call('GET', '/v1/roles', a.token)).json();
    const roleId = roles.find((r: { name: string }) => r.name === 'WASHER').id;
    const worker = await hire(app, db, a.token, { name: 'Lavador', branchId: a.branchId, roleId });
    assert.equal(worker.statusCode, 201, worker.body); workerId = worker.json().id;
    const login = await call('POST', '/v1/auth/login', undefined, { email: worker.json().login, password: worker.json().initialPassword });
    assert.equal((await call('POST', '/v1/auth/password', login.json().token, { currentPassword: worker.json().initialPassword, newPassword: password })).statusCode, 204);
    workerToken = (await call('POST', '/v1/auth/login', undefined, { email: worker.json().login, password })).json().token;
    assert.equal((await call('GET', '/v1/orders/' + orderId, workerToken)).statusCode, 404, 'El lavador no ve órdenes sin asignación');
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/assignment', a.token, { assignedUserId: b.userId, version: 1 })).statusCode, 404);
    await db.tx((sql) => sql.query("UPDATE wash_orders SET state_changed_at=now()-interval '5 minutes' WHERE id=$1", [orderId]), a.tenantId);
    assert.equal((await call('POST', '/v1/bays', a.token, { branchId: a.branchId, name: 'Bahía 1' })).statusCode, 201);
    const result = await call('PATCH', '/v1/orders/' + orderId + '/assignment', a.token, { assignedUserId: workerId, bay: 'Bahía 1', version: 1 });
    assert.equal(result.statusCode, 200, result.body); assert.equal(result.json().version, 2);
    assert.equal((await call('GET', '/v1/operators?branchId=' + a.branchId, a.token)).json().some((u: { id: string }) => u.id === workerId), true);
  });
  await t.test('lavador trabaja solo sus órdenes, sin consultar importes o entregar/cancelar', async () => {
    const own = await call('GET', '/v1/orders/' + orderId, workerToken);
    assert.equal(own.statusCode, 200, own.body); assert.equal('total_minor' in own.json(), false); assert.equal('amount_minor' in own.json().lines[0], false);
    assert.equal((await call('GET', '/v1/services', workerToken)).statusCode, 403);
    assert.equal((await call('POST', '/v1/orders', workerToken, orderBody, randomUUID())).statusCode, 403);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', workerToken, { state: 'DELIVERED', version: 2 })).statusCode, 403);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', workerToken, { state: 'CANCELLED', version: 2, note: 'Cancelación no autorizada' })).statusCode, 403);
    assert.equal((await call('GET', '/v1/orders/' + orderId + '/history', b.token)).statusCode, 404);
  });
  await t.test('dos actualizaciones de la misma versión solo aplican una transición', async () => {
    const results = await Promise.all([call('PATCH', '/v1/orders/' + orderId + '/state', workerToken, { state: 'EXTERIOR', version: 2 }), call('PATCH', '/v1/orders/' + orderId + '/state', workerToken, { state: 'INTERIOR', version: 2 })]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    const current = (await call('GET', '/v1/orders/' + orderId, a.token)).json();
    assert.equal(current.version, 3);
    assert.equal((await call('GET', '/v1/orders/' + orderId + '/history', a.token)).json().length, 3);
    const history = (await call('GET', '/v1/orders/' + orderId + '/history', a.token)).json();
    assert.ok(history[2].elapsed_seconds >= 300, 'Asignar empleado no reinicia el tiempo del estado');
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'DELIVERED', version: 3 })).json().error, 'INVALID_TRANSITION');
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', workerToken, { state: 'READY', version: 3 })).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'DELIVERED', version: 4 })).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'EXTERIOR', version: 5 })).statusCode, 409);
    const next = await call('POST', '/v1/orders', a.token, orderBody, randomUUID());
    assert.equal(next.statusCode, 201, next.body); orderId = next.json().id;
  });
  await t.test('flujo configurable no elimina estados esenciales o utilizados; cancelación exige motivo', async () => {
    assert.equal((await call('PATCH', '/v1/workflow', a.token, { version: 1, states: ['RECEIVED','DELIVERED','CANCELLED'] })).statusCode, 400);
    const states = ['RECEIVED','WAITING','EXTERIOR','READY','DELIVERED','CANCELLED'];
    assert.equal((await call('PATCH', '/v1/workflow', a.token, { version: 1, states })).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'DETAILING', version: 1 })).statusCode, 409);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'WAITING', version: 1 })).statusCode, 200);
    assert.equal((await call('PATCH', '/v1/workflow', a.token, { version: 2, states: states.filter((s) => s !== 'WAITING') })).json().error, 'STATE_IN_USE');
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'CANCELLED', version: 2 })).statusCode, 400);
    assert.equal((await call('PATCH', '/v1/orders/' + orderId + '/state', a.token, { state: 'CANCELLED', version: 2, note: 'Cliente solicita cancelar' })).statusCode, 200);
  });
  await t.test('tablero solo cuenta órdenes reales; históricos y RLS son inmutables/aislados', async () => {
    const board = await call('GET', '/v1/board', a.token);
    assert.equal(board.statusCode, 200, board.body); assert.equal(board.json().items.length, 0);
    assert.equal(Object.values(board.json().counts).reduce((s: number, n) => s + Number(n), 0), 0);
    for (const table of ['customers','vehicles','services','service_prices','wash_workflows','wash_orders','wash_order_lines','wash_order_history']) {
      assert.equal((await db.tx((sql) => sql.query('SELECT * FROM ' + table))).length, 0);
      // B solo ve lo suyo: nada, salvo los servicios iniciales de su propia plantilla (0.17).
      const own = await db.tx((sql) => sql.query<{ tenant_id: string }>('SELECT * FROM ' + table), b.tenantId);
      if (['services', 'service_prices'].includes(table)) assert.ok(own.length > 0 && own.every((r) => r.tenant_id === b.tenantId));
      else assert.equal(own.length, 0);
    }
    await assert.rejects(db.tx((sql) => sql.query('DELETE FROM wash_order_history'), a.tenantId), /permission denied|append-only/);
    await assert.rejects(db.tx((sql) => sql.query('UPDATE wash_order_lines SET amount_minor=0'), a.tenantId), /permission denied|append-only/);
    await assert.rejects(db.tx((sql) => sql.query('INSERT INTO customers(id,tenant_id,name) VALUES ($1,$2,$3)', [randomUUID(), b.tenantId, 'Intrusión']), a.tenantId), /row-level security/);
  });
  await t.test('servicios, asignación y lectura respetan el alcance de sucursal', async () => {
    await db.tx((sql) => sql.query('UPDATE licenses SET max_branches=2'), a.tenantId);
    const branch = (await call('POST', '/v1/branches', a.token, { name: 'Otra sucursal' })).json().id;
    const service2 = await createService(a.token, branch); assert.equal(service2.statusCode, 201, service2.body);
    assert.equal((await call('POST', '/v1/orders/quote', a.token, { ...orderBody, branchId: branch })).statusCode, 409);
    const created = await call('POST', '/v1/orders', a.token, { ...orderBody, branchId: branch, serviceIds: [service2.json().id] }, randomUUID());
    assert.equal(created.statusCode, 201, created.body);
    const otherId = created.json().id;
    assert.equal((await call('PATCH', '/v1/orders/' + otherId + '/assignment', a.token, { assignedUserId: workerId, version: 1 })).statusCode, 404);
    assert.equal((await call('GET', '/v1/orders/' + otherId, workerToken)).statusCode, 404);
    assert.equal((await call('GET', '/v1/board?branchId=' + branch, workerToken)).statusCode, 404);
    await call('PATCH', '/v1/orders/' + otherId + '/state', a.token, { state: 'CANCELLED', version: 1, note: 'Fin de prueba entre sucursales' });
  });
  await t.test('dos recepciones distintas del mismo vehículo no abren dos órdenes activas', async () => {
    const results = await Promise.all([call('POST', '/v1/orders', a.token, orderBody, randomUUID()), call('POST', '/v1/orders', a.token, orderBody, randomUUID())]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [201,409]);
    const created = results.find((r) => r.statusCode === 201)!.json();
    await call('PATCH', '/v1/orders/' + created.id + '/state', a.token, { state: 'CANCELLED', version: 1, note: 'Fin de prueba de concurrencia' });
  });
  await t.test('suspensión bloquea recepción y precios, conserva el historial', async () => {
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), a.tenantId);
    assert.equal((await call('POST', '/v1/orders', a.token, orderBody, randomUUID())).statusCode, 403);
    assert.equal((await createService(a.token, a.branchId)).statusCode, 403);
    assert.equal((await call('GET', '/v1/orders/' + orderId, a.token)).statusCode, 200);
  });
});
