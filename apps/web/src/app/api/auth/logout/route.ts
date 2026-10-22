import { NextRequest, NextResponse } from 'next/server';
import {
  clearSession,
  serviceUnavailable,
  sessionCookie,
  upstream,
  validateMutation,
} from '../../../../lib/server';

export async function POST(request: NextRequest) {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  const token = request.cookies.get(sessionCookie)?.value;
  try {
    if (token) {
      const result = await upstream('auth/logout', { method: 'POST', token });
      if (!result.ok && result.status !== 401) return clearSession(serviceUnavailable());
    }
    return clearSession(
      new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }),
    );
  } catch {
    return clearSession(serviceUnavailable());
  }
}
