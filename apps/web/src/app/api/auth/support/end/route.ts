import { NextRequest, NextResponse } from 'next/server';
import { clearSession, sessionCookie, supportReturnCookie, upstream, validateMutation, webOrigin } from '../../../../../lib/server';

// Sale del modo soporte: cierra la sesión de soporte en la API (queda registrada) y devuelve
// la sesión del superadmin si sigue guardada.
export async function POST(request: NextRequest) {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  const support = request.cookies.get(sessionCookie)?.value;
  const admin = request.cookies.get(supportReturnCookie)?.value;
  if (support) {
    try {
      await upstream('support/end', { method: 'POST', token: support, body: '{}' });
    } catch {
      /* La sesión de soporte vence sola; se restaura igualmente el acceso del superadmin. */
    }
  }
  const response = NextResponse.json({ restored: Boolean(admin) }, { headers: { 'Cache-Control': 'no-store' } });
  const secure = webOrigin().startsWith('https:');
  response.cookies.set(supportReturnCookie, '', { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 0 });
  if (admin && /^[A-Za-z0-9_-]{43}$/.test(admin)) {
    response.cookies.set(sessionCookie, admin, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 28800 });
    return response;
  }
  return clearSession(response);
}
