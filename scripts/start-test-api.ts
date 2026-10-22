import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connectDatabase } from '../apps/api/src/database.js';
import { buildApp } from '../apps/api/src/app.js';

const folder = await mkdtemp(join(tmpdir(), 'cashwash-browser-api-'));
const db = await connectDatabase({ dataDir: folder });
const app = await buildApp(db);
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
