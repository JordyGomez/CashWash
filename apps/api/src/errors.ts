export class HttpError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}
export function requireValue<T>(value: T | null | undefined, status = 404, code = 'NOT_FOUND'): T {
  if (value === null || value === undefined) throw new HttpError(status, code, 'Recurso no disponible');
  return value;
}
