import { apiRequest, serviceUnavailable } from '../../../lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const result = await apiRequest('/health');
    if (!result.ok) return serviceUnavailable();
    return Response.json(await result.json(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return serviceUnavailable();
  }
}
