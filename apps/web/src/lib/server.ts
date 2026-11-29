import { NextRequest, NextResponse } from 'next/server';

export const sessionCookie = 'cashwash_session';
/** Sesión del superadmin guardada mientras está en modo soporte dentro de una empresa. */
export const supportReturnCookie = 'cashwash_support_return';
/**
 * IP real del cliente para el límite de intentos. Solo se confía en ella dentro de Vercel, cuya
 * red fija estas cabeceras y sustituye las que envíe el navegador. Fuera de Vercel no se usa:
 * una cabecera así la podría escribir cualquiera.
 */
export function clientIp(request: NextRequest) {
  if (process.env.VERCEL !== '1') return undefined;
  const value = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0];
  const ip = value?.trim();
  return ip && /^[0-9A-Fa-f:.]{3,45}$/.test(ip) ? ip : undefined;
}
export function webOrigin() {
  const vercelHost = process.env.VERCEL_ENV === 'production'
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL
    : process.env.VERCEL_URL;
  const value = new URL(
    process.env.WEB_ORIGIN ?? (vercelHost ? 'https://' + vercelHost : 'http://127.0.0.1:3000'),
  );
  if (
    !['http:', 'https:'].includes(value.protocol) ||
    value.pathname !== '/' ||
    value.search ||
    value.hash ||
    value.username ||
    value.password
  )
    throw new Error('WEB_ORIGIN debe ser un origen HTTP(S) sin ruta ni credenciales');
  if (
    process.env.NODE_ENV === 'production' &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(value.hostname) &&
    value.protocol !== 'https:'
  )
    throw new Error('WEB_ORIGIN público debe utilizar HTTPS');
  return value.origin;
}
export function jsonError(status: number, message: string, error = 'REQUEST_REJECTED') {
  return NextResponse.json(
    { error, message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}
export function validateMutation(request: NextRequest): NextResponse | null {
  if (
    request.headers.get('origin') !== webOrigin() ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return jsonError(403, 'Origen de solicitud no permitido', 'ORIGIN_REJECTED');
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return jsonError(415, 'Envía los datos como JSON');
  return null;
}
export async function boundedBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('EMPTY_BODY');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > 32768) {
      await reader.cancel();
      throw new Error('BODY_TOO_LARGE');
    }
    chunks.push(part.value);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  JSON.parse(text); // Rechaza JSON inválido antes de enviar al backend.
  return text;
}
export async function upstream(
  path: string,
  options: { method?: string; body?: string; token?: string; idempotencyKey?: string; clientIp?: string } = {},
) {
  return apiRequest('/v1/' + path, options);
}
export async function apiRequest(
  path: string,
  options: { method?: string; body?: string; token?: string; idempotencyKey?: string; extraHeaders?: Record<string, string>; clientIp?: string } = {},
) {
  const headers = {
    ...(options.extraHeaders ?? {}),
    // La API solo acepta esta cabecera desde loopback (el BFF); el navegador nunca la envía directamente.
    ...(options.clientIp ? { 'x-forwarded-for': options.clientIp } : {}),
    ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(options.token ? { authorization: 'Bearer ' + options.token } : {}),
    ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
  };
  if (process.env.VERCEL === '1' && !process.env.CASHWASH_API_ORIGIN) {
    const { serverlessApp } = await import('../../../api/src/serverless');
    const app = await serverlessApp();
    const result = await app.inject({
      method: options.method as 'GET' | 'POST' | 'PATCH' | undefined,
      url: path,
      headers,
      payload: options.body,
      // En el mismo proceso, la IP del cliente se pasa como dirección de origen: no es falsificable.
      ...(options.clientIp ? { remoteAddress: options.clientIp } : {}),
    });
    return new Response(result.statusCode === 204 ? null : result.body, {
      status: result.statusCode,
      headers: {
        'content-type': 'application/json',
        ...(result.headers['idempotent-replayed']
          ? { 'idempotent-replayed': String(result.headers['idempotent-replayed']) }
          : {}),
      },
    });
  }
  const origin = new URL(process.env.CASHWASH_API_ORIGIN ?? 'http://127.0.0.1:3001');
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/'
  )
    throw new Error('Origen API no válido');
  return fetch(origin.origin + path, {
    method: options.method ?? 'GET',
    // La API solo acepta esta cabecera cuando la petición llega desde la propia máquina (loopback).
    headers: options.clientIp ? { ...headers, 'x-forwarded-for': options.clientIp } : headers,
    body: options.body,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
}
export function clearSession(response: NextResponse) {
  response.cookies.set(sessionCookie, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: webOrigin().startsWith('https:'),
    path: '/',
    maxAge: 0,
  });
  return response;
}
export const serviceUnavailable = () =>
  jsonError(503, 'No podemos conectar con el servicio. Inténtalo de nuevo.', 'SERVICE_UNAVAILABLE');
