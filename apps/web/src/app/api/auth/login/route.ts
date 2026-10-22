import { NextRequest, NextResponse } from 'next/server';
import {
  boundedBody,
  clearSession,
  jsonError,
  serviceUnavailable,
  sessionCookie,
  upstream,
  validateMutation,
  webOrigin,
} from '../../../../lib/server';

export async function POST(request: NextRequest) {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  let body: string;
  try {
    body = await boundedBody(request);
  } catch {
    return jsonError(400, 'Revisa los datos de acceso');
  }
  try {
    const result = await upstream('auth/login', { method: 'POST', body });
    const data = await result.json();
    if (!result.ok)
      return clearSession(
        NextResponse.json(data, {
          status: result.status,
          headers: { 'Cache-Control': 'no-store' },
        }),
      );
    if (typeof data.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.token))
      return serviceUnavailable();
    const response = NextResponse.json(
      { authenticated: true, mustChangePassword: Boolean(data.mustChangePassword) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    response.cookies.set(sessionCookie, data.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: webOrigin().startsWith('https:'),
      path: '/',
      maxAge: 28800,
    });
    return response;
  } catch {
    return serviceUnavailable();
  }
}
