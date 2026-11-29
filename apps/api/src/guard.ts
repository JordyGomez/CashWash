import { createHash, randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Database, Sql } from './database.js';
import { HttpError } from './errors.js';
import { passwordWeakness } from '../../../packages/shared/src/passwords.js';

// Bloqueo persistente y progresivo para acciones sensibles distintas del login (cambio de
// contraseña, recuperación): el login usa login_failures (login-security.ts, migración 014).
// También registra eventos de seguridad sin datos sensibles en claro.

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** Hash con prefijo de propósito: «acct» (correo), «ip», «pwd» (cambio de contraseña), «uid». */
export const throttleKey = (kind: 'acct' | 'ip' | 'pwd' | 'rst', value: string) => kind + ':' + sha(kind + '|' + value.toLowerCase());
export const ipHash = (ip: string) => sha('ip|' + ip);

export type ThrottleRule = { key: string; threshold: number; baseSeconds: number; maxSeconds: number };
const windowMinutes = 15;

/** Segundos que faltan del bloqueo más largo vigente (0 = puede intentarlo). */
export async function lockedFor(sql: Sql, rules: ThrottleRule[]) {
  const rows = await sql.query<{ seconds: number }>(
    'SELECT coalesce(max(ceil(extract(epoch FROM locked_until - now()))), 0)::int AS seconds FROM auth_throttle WHERE key = ANY($1::text[]) AND locked_until > now()',
    [rules.map((r) => r.key)],
  );
  return rows[0]?.seconds ?? 0;
}

/** Suma un fallo a cada regla de forma atómica; devuelve las reglas que acaban de bloquearse. */
export async function recordFailure(sql: Sql, rules: ThrottleRule[]) {
  const locked: string[] = [];
  for (const rule of rules) {
    const row = (await sql.query<{ failures: number }>(
      `INSERT INTO auth_throttle(key, failures, window_started, updated_at) VALUES ($1, 1, now(), now())
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN auth_throttle.window_started < now() - make_interval(mins => $2) AND coalesce(auth_throttle.locked_until, now()) <= now()
                         THEN 1 ELSE auth_throttle.failures + 1 END,
         window_started = CASE WHEN auth_throttle.window_started < now() - make_interval(mins => $2) AND coalesce(auth_throttle.locked_until, now()) <= now()
                         THEN now() ELSE auth_throttle.window_started END,
         updated_at = now()
       RETURNING failures`,
      [rule.key, windowMinutes],
    ))[0]!;
    if (row.failures >= rule.threshold) {
      // Espera progresiva: base, 2×base, 4×base… hasta el máximo.
      const seconds = Math.min(rule.maxSeconds, rule.baseSeconds * 2 ** Math.min(16, row.failures - rule.threshold));
      await sql.query('UPDATE auth_throttle SET locked_until = now() + make_interval(secs => $2) WHERE key = $1', [rule.key, seconds]);
      locked.push(rule.key.split(':')[0]!);
    }
  }
  return locked;
}

/** Un acceso correcto limpia el contador de esa cuenta (no el de la IP). */
export async function clearFailures(sql: Sql, key: string) {
  await sql.query('UPDATE auth_throttle SET failures = 0, locked_until = NULL, updated_at = now() WHERE key = $1', [key]);
}

export function tooManyAttempts(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const error = new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos. Espera ' + minutes + ' minuto(s) e inténtalo de nuevo.');
  (error as HttpError & { retryAfter?: number }).retryAfter = seconds;
  return error;
}

export type SecurityEvent = {
  event: string; outcome: 'BLOCKED' | 'FAILED' | 'SUCCEEDED' | 'DETECTED';
  userId?: string | null; tenantId?: string | null; request?: FastifyRequest; details?: Record<string, unknown>;
};
/** Registra un evento de seguridad (append-only). Nunca falla la petición por no poder registrar. */
export async function securityEvent(db: Database | null, sql: Sql | null, e: SecurityEvent) {
  const values = [randomUUID(), e.event, e.outcome, e.userId ?? null, e.tenantId ?? null,
    e.request ? ipHash(e.request.ip) : null, e.request ? String(e.request.id).slice(0, 64) : null, JSON.stringify(e.details ?? {})];
  const text = 'INSERT INTO security_events(id,event,outcome,user_id,tenant_id,ip_hash,request_id,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)';
  try {
    if (sql) await sql.query(text, values);
    else if (db) await db.tx((s) => s.query(text, values));
  } catch {
    // El registro de seguridad es complementario: su fallo no debe abrir ni cerrar el acceso.
  }
}

/** Duración máxima de inactividad de una sesión según el riesgo de la cuenta. */
export const idleMinutes = { platform: 30, business: 120 } as const;

/** Rechaza contraseñas comunes, repetitivas o iguales a datos de la cuenta (400 WEAK_PASSWORD). */
export function assertStrongPassword(password: string, context: Parameters<typeof passwordWeakness>[1] = {}) {
  const problem = passwordWeakness(password, context);
  if (problem) throw new HttpError(400, 'WEAK_PASSWORD', problem);
}
