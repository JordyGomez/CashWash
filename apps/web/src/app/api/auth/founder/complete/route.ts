import type { NextRequest } from 'next/server';
import { founderRequest } from '../../../../../lib/founder-request';
export const POST = (request: NextRequest) => founderRequest(request, 'complete');
