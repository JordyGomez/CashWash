import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connectDatabase } from '../apps/api/src/database.js';
import { buildApp } from '../apps/api/src/app.js';
import { fixtureAdmin, testInvitation } from './test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import { issueFounderInvitation } from '../apps/api/src/founder-invitation.js';

const folder = await mkdtemp(join(tmpdir(), 'cashwash-browser-api-'));
const db = await connectDatabase({ dataDir: folder });
const app = await buildApp(db, { mfaKey: 'a'.repeat(64) });
// Este servidor de pruebas solo escucha en loopback con una base efímera.
app.post('/__test/invitation', async (request) => {
  const body = request.body as { email: string; maxBranches?: number };
  return testInvitation(db, body.email, body.maxBranches ? { maxBranches: body.maxBranches } : {});
});
// Simula una cuenta anterior a las últimas novedades (para probar la ventana «Novedades»).
app.post('/__test/reset-notices', async (request) => {
  const email = (request.body as { email: string }).email;
  const rows = await db.tx((sql) => sql.query("UPDATE auth_users SET release_notes_seen='0.10.0' WHERE email=$1 RETURNING id", [email]));
  return { ok: rows.length === 1 };
});
// Simula que llegó la fecha de vencimiento de la licencia del dueño (sin tocar el estado guardado).
app.post('/__test/expire-license', async (request) => {
  const email = (request.body as { email: string }).email;
  const owner = (await db.tx((sql) => sql.query<{ tenant_id: string }>('SELECT tenant_id FROM auth_users WHERE email=$1', [email])))[0];
  if (!owner) return { ok: false };
  await db.tx((sql) => sql.query("UPDATE licenses SET expires_at=now()-interval '1 minute',grace_until=NULL"), owner.tenant_id);
  return { ok: true };
});
// Simula al superadmin atendiendo la última solicitud de «Nuevo usuario» con el endpoint real
// de plataforma (0.17: los dueños ya no crean cuentas).
app.post('/__test/fulfil-user-request', async () => {
  const request = (await db.tx((sql) => sql.query<{ id: string; tenant_id: string; details: { personName?: string; roleName?: string; branchId?: string } }>(
    "SELECT id,tenant_id,details FROM support_requests WHERE kind='NEW_USER' AND status='PENDING' ORDER BY created_at DESC LIMIT 1")))[0];
  if (!request) return { ok: false };
  const adminId = await fixtureAdmin(db), token = newToken();
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')", [tokenHash(token), adminId]));
  const role = (await db.tx((sql) => sql.query<{ id: string }>('SELECT id FROM roles WHERE name=$1', [request.details.roleName ?? 'WASHER']), request.tenant_id))[0]!;
  const created = await app.inject({ method: 'POST', url: '/v1/platform/tenants/' + request.tenant_id + '/users', headers: { authorization: 'Bearer ' + token },
    payload: { name: request.details.personName ?? 'Persona', roleId: role.id, branchId: request.details.branchId ?? null, reason: 'Solicitud atendida en la prueba de navegador', requestId: request.id } });
  return created.json();
});
// Simula la llegada del correo de recuperación: crea un enlace válido para la cuenta y lo
// devuelve (en producción solo viaja por correo). Mismo formato y hash que el flujo real.
app.post('/__test/reset-link', async (request) => {
  const email = (request.body as { email: string }).email;
  const user = (await db.tx((sql) => sql.query<{ id: string }>('SELECT id FROM auth_users WHERE email=$1 AND active', [email])))[0];
  if (!user) return { ok: false };
  const token = newToken();
  await db.tx((sql) => sql.query("INSERT INTO password_resets(id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+interval '30 minutes')", [randomUUID(), user.id, tokenHash(token)]));
  return { ok: true, link: '/?restablecer=' + token };
});
// Sesión de superadmin de pruebas (la activación y el login reales se prueban en onboarding.spec).
app.post('/__test/admin-session', async () => {
  const adminId = await fixtureAdmin(db), token = newToken();
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')", [tokenHash(token), adminId]));
  return { token };
});
app.post('/__test/founder', async (request) => issueFounderInvitation(db, (request.body as { email: string }).email));
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  await app.close();
  await db.close();
  await rm(folder, { recursive: true, force: true });
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void stop().then(() => process.exit(0));
  });
try {
  await app.listen({ host: '127.0.0.1', port: 3101 });
  console.log('API de pruebas de navegador preparada con base efímera');
} catch (error) {
  await stop();
  throw error;
}
