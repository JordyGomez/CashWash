import { connectDatabase } from '../apps/api/src/database.js';
import { testInvitation } from './test-access-fixtures.js';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { migratePostgres } from '../apps/api/src/database.js';

// Prueba el build real de Next.js con la API integrada, PostgreSQL y origen Vercel.
const name = 'cashwash-vercel-' + randomBytes(6).toString('hex');
const folder = await mkdtemp(join(tmpdir(), 'cashwash-vercel-'));
const password = randomBytes(24).toString('hex');
const runtimePassword = randomBytes(24).toString('hex');
const envFile = join(folder, 'postgres.env');
await writeFile(envFile, 'POSTGRES_PASSWORD=' + password + '\nPOSTGRES_DB=cashwash\n', { mode: 0o600 });
let started = false;
let web: ChildProcess | undefined;
const origin = 'https://cashwash-preview.example.test';
const base = 'http://127.0.0.1:3200';
async function request(path: string, method = 'GET', body?: unknown, cookie?: string, from = origin) {
  return fetch(base + path, {
    method,
    headers: { origin: from, ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
}
try {
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name, '--publish', '127.0.0.1::5432', '--env-file', envFile, 'postgres:17'], { stdio: ['ignore', 'pipe', 'inherit'] });
  started = true;
  const port = execFileSync('docker', ['port', name, '5432/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1);
  const url = 'postgresql://postgres:' + password + '@127.0.0.1:' + port + '/cashwash';
  let client: pg.Client | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    try { await candidate.connect(); client = candidate; break; }
    catch { await candidate.end().catch(() => {}); await new Promise((r) => setTimeout(r, 500)); }
  }
  if (!client) throw new Error('PostgreSQL no arrancó');
  try {
    await migratePostgres(url);
    const statement = await client.query("SELECT format('CREATE ROLE cashwash_runtime LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD %L', $1::text) AS sql", [runtimePassword]);
    await client.query(statement.rows[0].sql);
    await client.query(await readFile('apps/api/sql/runtime-grants.sql', 'utf8'));
  } finally { await client.end(); }
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: new URL(origin).host,
    DATABASE_URL: 'postgresql://cashwash_runtime:' + runtimePassword + '@127.0.0.1:' + port + '/cashwash',
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'), NEXT_TELEMETRY_DISABLED: '1' };
  delete env.WEB_ORIGIN;
  delete env.CASHWASH_API_ORIGIN;
  web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', 'apps/web', '--hostname', '127.0.0.1', '--port', '3200'], { env, stdio: 'inherit' });
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const health = await request('/api/health');
      if (health.ok) { assert.equal((await health.json()).schemaVersion, 11); ready = true; break; }
    } catch { /* Esperar el arranque, con un plazo acotado. */ }
    if (web.exitCode !== null) throw new Error('Next.js terminó antes de estar listo');
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(ready, true, 'La API integrada debe consultar PostgreSQL');
  const account = { email: randomUUID() + '@example.test', password: 'Vercel test passphrase only 2026', businessName: 'Prueba efímera', ownerName: 'Prueba' };
  assert.equal((await request('/api/backend/auth/register', 'POST', account)).status, 403);
  const fixtureDb = await connectDatabase({ url: env.DATABASE_URL, production: true });
  const invitationCode = (await testInvitation(fixtureDb, account.email)).invitationCode;
  await fixtureDb.close();
  const invitedAccount = { ...account, invitationCode };
  assert.equal((await request('/api/backend/auth/register', 'POST', invitedAccount, undefined, 'https://untrusted.example.test')).status, 403);
  assert.equal((await request('/api/backend/auth/register', 'POST', invitedAccount)).status, 201);
  const login = await request('/api/auth/login', 'POST', { email: account.email, password: account.password });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { authenticated: true, mustChangePassword: false });
  const header = login.headers.get('set-cookie')!;
  assert.match(header, /HttpOnly/i);
  assert.match(header, /Secure/i);
  const cookie = header.split(';')[0]!;
  assert.equal((await request('/api/backend/me')).status, 401);
  const me = await request('/api/backend/me', 'GET', undefined, cookie);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).email, account.email);
  assert.equal((await request('/api/auth/logout', 'POST', undefined, cookie)).status, 415);
  assert.equal((await request('/api/auth/logout', 'POST', {}, cookie)).status, 204);
  assert.equal((await request('/api/backend/me', 'GET', undefined, cookie)).status, 401);
  console.log('Vercel: salud PostgreSQL, origen confiable, registro, cookie segura, sesión y logout verificados.');
} finally {
  if (web && web.exitCode === null) {
    const exited = new Promise<void>((resolve) => web!.once('exit', () => resolve()));
    web.kill('SIGTERM');
    await exited;
  }
  if (started) execFileSync('docker', ['stop', '--time', '3', name], { stdio: 'ignore' });
  await rm(folder, { recursive: true, force: true });
}
