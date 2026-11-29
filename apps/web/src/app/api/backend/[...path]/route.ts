import { NextRequest, NextResponse } from 'next/server';
import {
  boundedBody,
  clearSession,
  jsonError,
  serviceUnavailable,
  sessionCookie,
  upstream,
  validateMutation,
  clientIp,
} from '../../../../lib/server';

const objectId = '[0-9a-f-]{36}';
const read = new RegExp(
  '^(platform/(tenants(/' + objectId + '/(license/(history|payments)|overview|deletion|features|users))?|invitations|deletions|metrics|audit|security-events|beneficiaries|allocations|reminders(/settings)?|search|support-requests(/' + objectId + ')?)|support/requests|reports/summary|subscription|terminals|fiscal/readiness|support/sessions|dashboard/today|onboarding/progress|me|session/context|tenant|branches(/' +
    objectId +
    ')?|roles|employees|modules|audit|customers|vehicles|services|bays|operators|orders(/' +
    objectId +
    '(/history)?)?|board|workflow|cash/(registers|sessions(/' +
    objectId +
    '(/movements)?)?)|billing/(orders(/' +
    objectId +
    ')?|payments(/' +
    objectId +
    ')?|reports))$',
  'i',
);
const post = new RegExp(
  '^(platform/invitations(/' + objectId + '/revoke)?|platform/tenants(/' + objectId + '/(license/(payments(/preview)?|extensions)|trial(/(extend|end|convert))?|reject|owner-access|delete))?|platform/tenants/' + objectId + '/users(/' + objectId + '/reset)?|support/requests(/' + objectId + '/reply)?|auth/password-reset/(request|complete)|platform/reminders/run|platform/allocations/' + objectId + '/(transfer|reconcile)|terminals(/' + objectId + '/charge)?|auth/(register|signup|owner-access)|auth/password|terms/accept|release-notes/seen|branches|roles|employees(/' +
    objectId +
    '/reset-password)?|customers|vehicles|services|bays|orders(/quote)?|cash/(registers|sessions(/' +
    objectId +
    '/(movements|close))?)|billing/payments(/' +
    objectId +
    '/refund)?)$',
  'i',
);
const patch = new RegExp(
  '^(tenant|modules/[a-z_]+|vehicles/' +
    objectId +
    '/contact|services/' +
    objectId +
    '|bays/' + objectId + '|orders/' +
    objectId +
    '/(state|assignment)|workflow|platform/tenants/' +
    objectId +
    '/(license|features|users/' + objectId + ')|platform/support-requests/' + objectId + '|platform/reminders/settings|platform/beneficiaries/' + objectId + '|terminals/' + objectId + ')$',
  'i',
);
type RouteContext = { params: Promise<{ path: string[] }> };
async function proxy(request: NextRequest, context: RouteContext) {
  const segments = (await context.params).path;
  if (segments.some((part) => !/^[a-z0-9_-]+$/i.test(part)))
    return jsonError(404, 'Ruta no disponible');
  const path = segments.join('/');
  const allowed = request.method === 'GET' ? read : request.method === 'POST' ? post : patch;
  if (!allowed.test(path)) return jsonError(404, 'Ruta no disponible');
  const mutation = request.method !== 'GET';
  if (mutation) {
    const invalid = validateMutation(request);
    if (invalid) return invalid;
  }
  const token = request.cookies.get(sessionCookie)?.value;
  // Solo las altas públicas (invitación, autorregistro y acceso inicial) no llevan sesión.
  if (!token && !(['auth/register', 'auth/signup', 'auth/owner-access', 'auth/password-reset/request', 'auth/password-reset/complete'].includes(path) && request.method === 'POST'))
    return jsonError(401, 'Inicia sesión para continuar', 'UNAUTHENTICATED');
  let body: string | undefined;
  if (mutation) {
    try {
      body = await boundedBody(request);
    } catch {
      return jsonError(400, 'Revisa los datos enviados');
    }
  }
  try {
    const result = await upstream(path + request.nextUrl.search, {
      method: request.method,
      body,
      token,
      idempotencyKey: request.headers.get('idempotency-key') ?? undefined,
      clientIp: clientIp(request),
    });
    const text = result.status === 204 ? null : await result.text();
    const response = new NextResponse(text, {
      status: result.status,
      headers: { 'content-type': 'application/json', 'Cache-Control': 'no-store' },
    });
    const replayed = result.headers.get('idempotent-replayed');
    if (replayed) response.headers.set('Idempotent-Replayed', replayed);
    if (result.status === 401 || (path === 'auth/password' && result.status === 204))
      clearSession(response);
    return response;
  } catch {
    return serviceUnavailable();
  }
}
export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
