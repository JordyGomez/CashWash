import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connectDatabase } from './database.js';
import { buildApp } from './app.js';

const production = process.env.NODE_ENV === 'production';
if (production && !/^[0-9a-f]{64}$/i.test(process.env.MFA_ENCRYPTION_KEY ?? '')) throw new Error('MFA_ENCRYPTION_KEY válida es obligatoria en producción');
const localDir = resolve('.local/database');
if (!process.env.DATABASE_URL) await mkdir(localDir, { recursive: true, mode: 0o700 });
const db = await connectDatabase({ url: process.env.DATABASE_URL, dataDir: localDir, production });
const app = await buildApp(db, { mfaKey: process.env.MFA_ENCRYPTION_KEY, logger: true });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); await db.close(); process.exit(0); });
try { await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3001) }); }
catch (error) { await app.close(); await db.close(); throw error; }
