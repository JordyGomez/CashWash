import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const folder = await mkdtemp(join(tmpdir(), 'cashwash-startup-'));
const entry = resolve('dist/apps/api/src/main.js');
const listener = createServer();
await new Promise<void>((r) => listener.listen(0, '127.0.0.1', r));
const port = (listener.address() as { port: number }).port;
await new Promise<void>((r, reject) => listener.close((e) => e ? reject(e) : r()));
const base = 'http://127.0.0.1:' + port;
const environment: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port) };
delete environment.DATABASE_URL;
let child: ChildProcess | undefined;
let output = '';
async function start() {
  output = '';
  child = spawn(process.execPath, [entry], { cwd: folder, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.on('data', (data) => { output += data.toString(); });
  child.stderr!.on('data', (data) => { output += data.toString(); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Arranque fallido: ' + output);
    try { const health = await fetch(base + '/health'); if (health.ok && (await health.json() as { status: string }).status === 'ok') return; } catch { /* espera de inicialización */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Timeout de salud: ' + output);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const active = child;
  const exited = new Promise<void>((r) => active.once('exit', () => r()));
  active.kill('SIGTERM');
  const timeout = setTimeout(() => active.kill('SIGKILL'), 5000); timeout.unref();
  await exited; clearTimeout(timeout);
}
async function post(path: string, body: Record<string, unknown>) {
  return fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
try {
  await start();
  const email = randomBytes(8).toString('hex') + '@example.test', password = randomBytes(24).toString('base64url');
  const created = await post('/v1/auth/register', { email, password, ownerName: 'Prueba temporal', businessName: 'Prueba de persistencia HTTP' });
  assert.equal(created.status, 201);
  const registration = await created.json() as { tenantId: string };
  const login = await post('/v1/auth/login', { email, password });
  assert.equal(login.status, 200);
  const session = await login.json() as { token: string };
  const branch = await fetch(base + '/v1/branches', { headers: { authorization: 'Bearer ' + session.token } });
  assert.equal(branch.status, 200);
  assert.equal((await branch.json() as { tenant_id: string }[])[0]!.tenant_id, registration.tenantId);
  await stop();
  await start();
  const persisted = await fetch(base + '/v1/tenant', { headers: { authorization: 'Bearer ' + session.token } });
  assert.equal(persisted.status, 200, 'Sesión y empresa deben persistir tras reiniciar el proceso');
  assert.equal((await persisted.json() as { tenant: { id: string } }).tenant.id, registration.tenantId);
  assert.equal((await fetch(base + '/v1/tenant')).status, 401);
  console.log('Smoke HTTP compilado aprobado: registro, login, sucursal y persistencia después de reinicio.');
} finally { await stop(); await rm(folder, { recursive: true, force: true }); }
