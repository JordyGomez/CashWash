import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { apiRequest, jsonError, serviceUnavailable } from '../../../../lib/server';

// Vercel Cron llama a esta ruta con «Authorization: Bearer CRON_SECRET». Sin CRON_SECRET
// configurado la ruta responde 404 y no ejecuta nada. El trabajo corre en el servidor:
// no depende de que un cliente tenga la web abierta.
export const dynamic = 'force-dynamic';
const same = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get('authorization') ?? '';
  if (!secret || secret.length < 32 || !same(given, 'Bearer ' + secret)) return jsonError(404, 'Ruta no disponible');
  try {
    const result = await apiRequest('/v1/internal/jobs/maintenance', {
      method: 'POST', body: '{}', extraHeaders: { 'x-cashwash-cron': secret },
    });
    return new Response(await result.text(), { status: result.status, headers: { 'content-type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch {
    return serviceUnavailable();
  }
}
