import { NextRequest, NextResponse } from 'next/server';
import { boundedBody, jsonError, serviceUnavailable, sessionCookie, supportReturnCookie, upstream, validateMutation, webOrigin } from '../../../../../lib/server';

// Entra en modo soporte: guarda la sesión del superadmin en una cookie aparte y usa la de
// soporte para el panel de la empresa. Ningún token llega al JavaScript del navegador.
export async function POST(request: NextRequest) {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  const admin = request.cookies.get(sessionCookie)?.value;
  if (!admin) return jsonError(401, 'Inicia sesión para continuar', 'UNAUTHENTICATED');
  let input: { tenantId?: unknown; reason?: unknown; minutes?: unknown };
  try {
    input = JSON.parse(await boundedBody(request));
  } catch {
    return jsonError(400, 'Revisa los datos enviados');
  }
  if (typeof input.tenantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.tenantId)) return jsonError(400, 'Empresa no válida');
  try {
    const result = await upstream('platform/tenants/' + input.tenantId + '/support', {
      method: 'POST', token: admin, body: JSON.stringify({ reason: input.reason, minutes: input.minutes }),
    });
    const data = await result.json();
    if (!result.ok) return NextResponse.json(data, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
    if (typeof data.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.token)) return serviceUnavailable();
    const secure = webOrigin().startsWith('https:');
    const seconds = Math.max(60, Math.floor((Date.parse(data.expiresAt) - Date.now()) / 1000));
    const response = NextResponse.json({ tenantName: data.tenantName, expiresAt: data.expiresAt }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set(supportReturnCookie, admin, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 28800 });
    response.cookies.set(sessionCookie, data.token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: seconds });
    return response;
  } catch {
    return serviceUnavailable();
  }
}
