import { NextRequest, NextResponse } from 'next/server';
import {
  clearSession,
  serviceUnavailable,
  sessionCookie,
  supportReturnCookie,
  upstream,
  validateMutation,
} from '../../../../lib/server';

export async function POST(request: NextRequest) {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  const token = request.cookies.get(sessionCookie)?.value;
  // Cerrar sesión en modo soporte también revoca la sesión guardada del superadmin.
  const saved = request.cookies.get(supportReturnCookie)?.value;
  try {
    if (saved) await upstream('auth/logout', { method: 'POST', token: saved }).catch(() => undefined);
    if (token) {
      const result = await upstream('auth/logout', { method: 'POST', token });
      if (!result.ok && result.status !== 401) return clearSession(serviceUnavailable());
    }
    const done = clearSession(
      new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }),
    );
    if (saved) done.cookies.set(supportReturnCookie, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
    return done;
  } catch {
    return clearSession(serviceUnavailable());
  }
}
