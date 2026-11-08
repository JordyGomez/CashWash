import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connectDatabase } from './database.js';
import { buildApp } from './app.js';
import { emailProviderFromEnv } from './email.js';
import { runMaintenance } from './reminders.js';

const production = process.env.NODE_ENV === 'production';
if (production && !/^[0-9a-f]{64}$/i.test(process.env.MFA_ENCRYPTION_KEY ?? '')) throw new Error('MFA_ENCRYPTION_KEY válida es obligatoria en producción');
const localDir = resolve('.local/database');
if (!process.env.DATABASE_URL) await mkdir(localDir, { recursive: true, mode: 0o700 });
const db = await connectDatabase({ url: process.env.DATABASE_URL, dataDir: localDir, production });
const email = emailProviderFromEnv(), appOrigin = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3000';
const app = await buildApp(db, { mfaKey: process.env.MFA_ENCRYPTION_KEY, logger: true, email, appOrigin, cronSecret: process.env.CRON_SECRET });
// Servidor propio (sin Vercel Cron): JOBS_INTERVAL_MINUTES activa el trabajo programado
// dentro de este proceso. Con varias instancias, la cola usa bloqueos y claves únicas.
const interval = Number(process.env.JOBS_INTERVAL_MINUTES ?? 0);
const timer = interval >= 5
  ? setInterval(() => { runMaintenance(db, { email, appOrigin }, 'SCHEDULE').catch(() => app.log.error('Fallo del trabajo programado')); }, interval * 60000)
  : undefined;
timer?.unref();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { if (timer) clearInterval(timer); await app.close(); await db.close(); process.exit(0); });
try { await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3001) }); }
catch (error) { await app.close(); await db.close(); throw error; }
