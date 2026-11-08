import { buildApp } from './app.js';
import { connectDatabase } from './database.js';
import { emailProviderFromEnv } from './email.js';

// Una instancia por proceso caliente: sin puerto TCP ni almacenamiento efímero.
let pending: ReturnType<typeof initialize> | undefined;
async function initialize() {
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  if (!/^[0-9a-f]{64}$/i.test(mfaKey ?? ''))
    throw new Error('MFA_ENCRYPTION_KEY válida es obligatoria en producción');
  const db = await connectDatabase({ url: process.env.DATABASE_URL, production: true });
  try {
    const vercelHost = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
    const appOrigin = process.env.WEB_ORIGIN ?? (vercelHost ? 'https://' + vercelHost : 'http://127.0.0.1:3000');
    const app = await buildApp(db, { mfaKey, email: emailProviderFromEnv(), appOrigin, cronSecret: process.env.CRON_SECRET });
    await app.ready();
    return app;
  } catch (error) {
    await db.close();
    throw error;
  }
}
export function serverlessApp() {
  pending ??= initialize().catch((error: unknown) => {
    pending = undefined; // Permite recuperarse de un fallo de conexión transitorio.
    throw error;
  });
  return pending;
}
