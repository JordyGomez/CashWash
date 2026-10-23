import { buildApp } from './app.js';
import { connectDatabase } from './database.js';

// Una instancia por proceso caliente: sin puerto TCP ni almacenamiento efímero.
let pending: ReturnType<typeof initialize> | undefined;
async function initialize() {
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  if (!/^[0-9a-f]{64}$/i.test(mfaKey ?? ''))
    throw new Error('MFA_ENCRYPTION_KEY válida es obligatoria en producción');
  const db = await connectDatabase({ url: process.env.DATABASE_URL, production: true });
  try {
    const app = await buildApp(db, { mfaKey });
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
