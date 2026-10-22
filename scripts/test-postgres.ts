import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { migratePostgres } from '../apps/api/src/database.js';

const name = 'cashwash-test-' + randomBytes(6).toString('hex');
const folder = await mkdtemp(join(tmpdir(), 'cashwash-pg-'));
const adminPassword = randomBytes(24).toString('hex'), runtimePassword = randomBytes(24).toString('hex');
const envFile = join(folder, 'postgres.env');
await writeFile(envFile, 'POSTGRES_PASSWORD=' + adminPassword + '\nPOSTGRES_DB=cashwash\n', { mode: 0o600 });
let started = false;
try {
  console.log('Iniciando PostgreSQL 17 efímero en loopback para pruebas con pg y RLS.');
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name, '--publish', '127.0.0.1::5432', '--env-file', envFile, 'postgres:17'], { stdio: ['ignore', 'pipe', 'inherit'] });
  started = true;
  const port = execFileSync('docker', ['port', name, '5432/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1);
  const adminUrl = 'postgresql://postgres:' + adminPassword + '@127.0.0.1:' + port + '/cashwash';
  let client: pg.Client | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 1000 });
    try { await candidate.connect(); client = candidate; break; }
    catch { await candidate.end().catch(() => {}); await new Promise((r) => setTimeout(r, 500)); }
  }
  if (!client) throw new Error('PostgreSQL no arrancó dentro de 20 segundos');
  try {
    await migratePostgres(adminUrl);
    await migratePostgres(adminUrl); // Debe poder repetirse sin destruir ni duplicar el esquema.
    const statement = await client.query("SELECT format('CREATE ROLE cashwash_runtime LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD %L', $1::text) AS sql", [runtimePassword]);
    await client.query(statement.rows[0].sql);
    const grants = await readFile('apps/api/sql/runtime-grants.sql', 'utf8');
    await client.query(grants);
    await client.query(grants); // Los permisos también deben poder reaplicarse.
  } finally { await client.end(); }
  const runtimeUrl = 'postgresql://cashwash_runtime:' + runtimePassword + '@127.0.0.1:' + port + '/cashwash';
  const tests = (await readdir('tests')).filter((name) => name.endsWith('.test.ts')).sort().map((name) => 'tests/' + name);
  const status = await new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...tests], { stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: runtimeUrl } });
    child.once('error', reject); child.once('exit', (code) => resolve(code ?? 1));
  });
  if (status !== 0) process.exitCode = status;
} finally {
  if (started) execFileSync('docker', ['stop', '--time', '3', name], { stdio: 'ignore' });
  await rm(folder, { recursive: true, force: true });
}
