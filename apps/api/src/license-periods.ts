import type { Audit } from './context.js';
import type { Sql } from './database.js';

// Ciclos con vencimiento calculado. CUSTOM usa una fecha explícita.
export const periodicCycles = ['MONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL'] as const;
export const billingCycles = [...periodicCycles, 'CUSTOM'] as const;
export type BillingCycle = (typeof billingCycles)[number];
export const isPeriodic = (cycle: string) => (periodicCycles as readonly string[]).includes(cycle);

/**
 * Fin de N períodos desde `start` en la zona horaria del negocio (requiere contexto de tenant).
 * 'now' usa la hora de la transacción, la misma que `now()` en el resto de sentencias.
 */
export async function periodEnd(sql: Sql, start: Date | string | 'now', cycle: string, periods = 1) {
  const row = (await sql.query<{ end_at: Date | string | null }>(
    `SELECT license_period_end(CASE WHEN $1::text='now' THEN now() ELSE $1::text::timestamptz END,
       $2,$3,(SELECT timezone FROM tenants)) AS end_at`,
    [start instanceof Date ? start.toISOString() : start, cycle, periods],
  ))[0];
  return row?.end_at ? new Date(row.end_at) : null;
}

type DueLicense = Record<string, unknown> & {
  tenant_id: string; approved_by: string; expires_at: Date | string;
};
/**
 * Renovación automática: si la licencia del tenant está activa, configurada como automática y su
 * período terminó, la extiende hasta el primer fin de período futuro y lo audita. Es segura ante
 * peticiones simultáneas: la fila se bloquea y PostgreSQL vuelve a evaluar la condición, así que la
 * segunda petición ya no la encuentra vencida y no renueva dos veces.
 */
export async function renewDue(sql: Sql, audit: Audit) {
  const due = (await sql.query<DueLicense>(
    `SELECT * FROM licenses WHERE renewal_mode='AUTOMATIC' AND status='ACTIVE'
       AND approved_at IS NOT NULL AND approved_by IS NOT NULL AND billing_cycle<>'CUSTOM'
       AND expires_at<=now() FOR UPDATE`,
  ))[0];
  if (!due) return;
  const after = (await sql.query(
    `UPDATE licenses SET expires_at=license_next_end_after(expires_at,billing_cycle,(SELECT timezone FROM tenants),now()),
       updated_at=now(),version=version+1 WHERE tenant_id=$1 RETURNING *`,
    [due.tenant_id],
  ))[0];
  await audit(sql, { id: due.approved_by, tenant_id: due.tenant_id }, 'license.updated', due.tenant_id, {
    kind: 'automatic_renewal',
    reason: 'Renovación automática al terminar el período.',
    before: due,
    after,
  });
}
