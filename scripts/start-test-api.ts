import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connectDatabase } from '../apps/api/src/database.js';
import { buildApp } from '../apps/api/src/app.js';
import { testInvitation } from './test-access-fixtures.js';
import { issueFounderInvitation } from '../apps/api/src/founder-invitation.js';

const folder = await mkdtemp(join(tmpdir(), 'cashwash-browser-api-'));
const db = await connectDatabase({ dataDir: folder });
const app = await buildApp(db, { mfaKey: 'a'.repeat(64) });
// Este servidor de pruebas solo escucha en loopback con una base efímera.
app.post('/__test/invitation', async (request) => testInvitation(db, (request.body as { email: string }).email));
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
