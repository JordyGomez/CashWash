import { NextRequest } from 'next/server';
import { authResponse } from '../../../../lib/auth-response';
import {
  boundedBody,
  clientAddress,
  jsonError,
  serviceUnavailable,
  upstream,
  validateMutation,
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
    const result = await upstream('auth/login', { method: 'POST', body, clientIp: clientAddress(request) });
    return await authResponse(result);
  } catch {
    return serviceUnavailable();
  }
}
