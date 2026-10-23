import { connectDatabase } from '../apps/api/src/database.js';
import { testInvitation } from './test-access-fixtures.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const folder = await mkdtemp(join(tmpdir(), 'cashwash-startup-'));
const entry = resolve('dist/apps/api/src/main.js');
const listener = createServer();
await new Promise<void>((r) => listener.listen(0, '127.0.0.1', r));
const port = (listener.address() as { port: number }).port;
await new Promise<void>((r, reject) => listener.close((e) => (e ? reject(e) : r())));
const base = 'http://127.0.0.1:' + port;
const environment: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: String(port),
};
delete environment.DATABASE_URL;
let child: ChildProcess | undefined;
let output = '';
async function start() {
  output = '';
  child = spawn(process.execPath, [entry], {
    cwd: folder,
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (data) => {
    output += data.toString();
  });
  child.stderr!.on('data', (data) => {
    output += data.toString();
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Arranque fallido: ' + output);
    try {
      const health = await fetch(base + '/health');
      if (health.ok && ((await health.json()) as { status: string }).status === 'ok') return;
    } catch {
      /* espera de inicialización */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Timeout de salud: ' + output);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const active = child;
  const exited = new Promise<void>((r) => active.once('exit', () => r()));
  active.kill('SIGTERM');
  const timeout = setTimeout(() => active.kill('SIGKILL'), 5000);
  timeout.unref();
  await exited;
  clearTimeout(timeout);
}
async function post(path: string, body: Record<string, unknown>) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
try {
  const email = randomBytes(8).toString('hex') + '@example.test',
    password = randomBytes(24).toString('base64url');
  await mkdir(join(folder, '.local'), { recursive: true });
  const db = await connectDatabase({ dataDir: join(folder, '.local/database') });
  const invitationCode = (await testInvitation(db, email)).invitationCode;
  await db.close();
  await start();
  const created = await post('/v1/auth/register', {
    invitationCode,
    email,
    password,
    ownerName: 'Prueba temporal',
    businessName: 'Prueba de persistencia HTTP',
  });
  assert.equal(created.status, 201);
  const registration = (await created.json()) as { tenantId: string };
  const login = await post('/v1/auth/login', { email, password });
  assert.equal(login.status, 200);
  const session = (await login.json()) as { token: string };
  const branch = await fetch(base + '/v1/branches', {
    headers: { authorization: 'Bearer ' + session.token },
  });
  assert.equal(branch.status, 200);
  assert.equal(
    ((await branch.json()) as { tenant_id: string }[])[0]!.tenant_id,
    registration.tenantId,
  );
  const branches = await fetch(base + '/v1/branches', {
    headers: { authorization: 'Bearer ' + session.token },
  });
  const branchId = ((await branches.json()) as { id: string }[])[0]!.id;
  async function authorizedPost(path: string, body: Record<string, unknown>, key?: string) {
    return fetch(base + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + session.token,
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(body),
    });
  }
  const vehicle = await authorizedPost('/v1/vehicles', { category: 'SEDAN' });
  assert.equal(vehicle.status, 201);
  const vehicleId = ((await vehicle.json()) as { id: string }).id;
  const service = await authorizedPost('/v1/services', {
    branchId,
    name: 'Lavado de prueba temporal',
    durationMinutes: 20,
    prices: [{ category: 'SEDAN', amountMinor: 35000 }],
  });
  assert.equal(service.status, 201);
  const serviceId = ((await service.json()) as { id: string }).id;
  const order = await authorizedPost(
    '/v1/orders',
    { branchId, vehicleId, serviceIds: [serviceId] },
    crypto.randomUUID(),
  );
  assert.equal(order.status, 201);
  const orderId = ((await order.json()) as { id: string }).id;
  const activated = await fetch(base + '/v1/modules/billing', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(activated.status, 200);
  const register = await authorizedPost('/v1/cash/registers', {
    branchId,
    name: 'Caja HTTP temporal',
  });
  assert.equal(register.status, 201);
  const registerId = ((await register.json()) as { id: string }).id;
  const drawer = await authorizedPost(
    '/v1/cash/sessions',
    { registerId, openingMinor: 10000 },
    crypto.randomUUID(),
  );
  assert.equal(drawer.status, 201);
  const sessionId = ((await drawer.json()) as { id: string }).id;
  const paymentBody = {
      orderId,
      sessionId,
      tenders: [{ method: 'CASH', amountMinor: 35000, tenderedMinor: 50000 }],
    },
    paymentKey = crypto.randomUUID();
  const payment = await authorizedPost('/v1/billing/payments', paymentBody, paymentKey);
  assert.equal(payment.status, 201);
  const paymentId = ((await payment.json()) as { id: string }).id;
  await stop();
  await start();
  const receipt = await fetch(base + '/v1/billing/payments/' + paymentId, {
    headers: { authorization: 'Bearer ' + session.token },
  });
  assert.equal(receipt.status, 200);
  const savedReceipt = (await receipt.json()) as {
    amount_minor: number;
    tenders: { changeMinor: number }[];
  };
  assert.equal(savedReceipt.amount_minor, 35000);
  assert.equal(savedReceipt.tenders[0]!.changeMinor, 15000);
  const replay = await authorizedPost('/v1/billing/payments', paymentBody, paymentKey);
  assert.equal(replay.status, 200);
  assert.equal(((await replay.json()) as { id: string }).id, paymentId);
  const savedDrawer = await fetch(base + '/v1/cash/sessions/' + sessionId, {
    headers: { authorization: 'Bearer ' + session.token },
  });
  assert.equal(savedDrawer.status, 200);
  assert.equal(((await savedDrawer.json()) as { expected_minor: number }).expected_minor, 45000);
  const persisted = await fetch(base + '/v1/tenant', {
    headers: { authorization: 'Bearer ' + session.token },
  });
  assert.equal(persisted.status, 200, 'Sesión y empresa deben persistir tras reiniciar el proceso');
  assert.equal(
    ((await persisted.json()) as { tenant: { id: string } }).tenant.id,
    registration.tenantId,
  );
  const persistedOrder = await fetch(base + '/v1/orders/' + orderId, {
    headers: { authorization: 'Bearer ' + session.token },
  });
  assert.equal(persistedOrder.status, 200);
  assert.equal(((await persistedOrder.json()) as { total_minor: number }).total_minor, 35000);
  assert.equal((await fetch(base + '/v1/tenant')).status, 401);
  console.log(
    'Smoke HTTP compilado aprobado: registro, login, recepción, precio, orden, recibo y caja conservados después de reinicio; reintento financiero sin duplicados.',
  );
} finally {
  await stop();
  await rm(folder, { recursive: true, force: true });
}
