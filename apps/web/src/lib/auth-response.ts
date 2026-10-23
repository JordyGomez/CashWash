import { NextResponse } from 'next/server';
import { clearSession, serviceUnavailable, sessionCookie, webOrigin } from './server';

export async function authResponse(result: Response) {
  const data = await result.json();
  if (!result.ok)
    return clearSession(
      NextResponse.json(data, { status: result.status, headers: { 'Cache-Control': 'no-store' } }),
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
}
