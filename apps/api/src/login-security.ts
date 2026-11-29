import { randomUUID } from 'node:crypto';
import type { Database, Sql } from './database.js';
import { HttpError } from './errors.js';

/**
 * Límite de intentos compartido entre instancias: los fallos se guardan en la base, no en la
 * memoria de cada proceso. Se cuenta por IP real del cliente y por cuenta desde esa IP, así un
 * atacante no puede bloquear la cuenta de otra persona desde su propia dirección.
 */
export const loginLimits = { windowMinutes: 15, perAccountAndIp: 5, perIp: 20 } as const;

export async function assertLoginAllowed(sql: Sql, userId: string | null, ip: string) {
  const row = (await sql.query<{ by_ip: number; by_account: number }>(
    `SELECT count(*)::int AS by_ip,
            (count(*) FILTER (WHERE $2::uuid IS NOT NULL AND user_id=$2::uuid))::int AS by_account
     FROM login_failures WHERE client_ip=$1 AND failed_at > now() - make_interval(mins => $3)`,
    [ip, userId, loginLimits.windowMinutes],
  ))[0]!;
  if (row.by_ip >= loginLimits.perIp || row.by_account >= loginLimits.perAccountAndIp)
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS',
      'Demasiados intentos fallidos. Espera ' + loginLimits.windowMinutes + ' minutos e inténtalo de nuevo.');
}
/** Se registra en su propia transacción para que el fallo quede guardado aunque la petición falle. */
export async function recordLoginFailure(db: Database, userId: string | null, ip: string) {
  await db.tx((sql) => sql.query(
    'INSERT INTO login_failures(id,user_id,client_ip) VALUES ($1,$2,$3)', [randomUUID(), userId, ip.slice(0, 64)],
  ));
}
export async function clearLoginFailures(sql: Sql, userId: string, ip: string) {
  await sql.query('DELETE FROM login_failures WHERE user_id=$1 AND client_ip=$2', [userId, ip.slice(0, 64)]);
}
