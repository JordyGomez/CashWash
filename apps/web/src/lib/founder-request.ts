import { NextRequest, NextResponse } from 'next/server';
import { boundedBody, clientAddress, jsonError, serviceUnavailable, upstream, validateMutation } from './server';
import { authResponse } from './auth-response';

export async function founderRequest(request: NextRequest, action: 'start' | 'complete') {
  const invalid = validateMutation(request);
  if (invalid) return invalid;
  let body: string;
  try {
    body = await boundedBody(request);
  } catch {
    return jsonError(400, 'Revisa los datos de activación');
  }
  try {
    const result = await upstream('auth/founder/' + action, { method: 'POST', body, clientIp: clientAddress(request) });
    if (action === 'complete') return await authResponse(result);
    return NextResponse.json(await result.json(), {
      status: result.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return serviceUnavailable();
  }
}
