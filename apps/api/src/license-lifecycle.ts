import { randomUUID } from 'node:crypto';
import type { Database, Sql } from './database.js';
import { licenseAllowsWrites } from './commercial.js';
import { ownerEmail } from './reminders.js';
import { platformAudit } from './platform-auth.js';
import { renewDue } from './license-periods.js';
import type { Audit } from './context.js';

// Ciclo de vida automático de la licencia. Nadie tiene que marcarla como vencida:
// - en cada petición la API ya bloquea las escrituras al pasar expires_at (licenseAllowsWrites);
// - el estado guardado se actualiza solo (al entrar el cliente o en el trabajo programado);
// - el dueño recibe un correo al vencer y otro cuando el sistema vuelve a estar activo.

type LicenseRow = Record<string, unknown> & {
  tenant_id: string; status: string; expires_at: string | Date; grace_until: string | Date | null;
  approved_at: string | Date | null; plan_name: string; version: number;
};
const closedStates = ['EXPIRED', 'SUSPENDED', 'CANCELLED', 'PENDING_APPROVAL'];

/** Estado que ve el cliente en este instante, aunque el estado guardado aún no se actualice. */
export function effectiveLicense(l: LicenseRow, now = Date.now()) {
  if (!l.approved_at) return { status: 'PENDING_APPROVAL', locked: false, reason: null as string | null };
  if (licenseAllowsWrites(l, now)) {
    const inGrace = new Date(l.expires_at).getTime() <= now;
    return { status: inGrace ? 'GRACE_PERIOD' : l.status, locked: false, reason: null };
  }
  const reason = l.status === 'SUSPENDED' ? 'SUSPENDED' : l.status === 'CANCELLED' ? 'CANCELLED' : 'EXPIRED';
  return { status: reason, locked: true, reason };
}

async function enqueue(sql: Sql, tenantId: string, kind: string, dueAt: string, details: Record<string, unknown>) {
  const recipient = await ownerEmail(sql, tenantId);
  if (!recipient) return false;
  const inserted = await sql.query(
    `INSERT INTO payment_reminders(id,tenant_id,kind,due_at,offset_days,recipient,currency,status,details)
     VALUES ($1,$2,$3,$4,0,$5,'DOP','PENDING',$6)
     ON CONFLICT (tenant_id,kind,due_at,offset_days,channel) DO NOTHING RETURNING id`,
    [randomUUID(), tenantId, kind, dueAt, recipient, JSON.stringify(details)],
  );
  return inserted.length > 0;
}

/**
 * Si la licencia ya no permite operar pero su estado guardado sigue «activo», la pasa sola a
 * GRACE_PERIOD (si queda gracia) o EXPIRED, lo registra como acción del sistema y pone en cola
 * el correo de licencia vencida. Debe ejecutarse en el contexto RLS de la empresa.
 */
const systemAudit: Audit = async (sql, user, action, resourceId, details) => {
  await sql.query('INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES ($1,$2,$3,$4,$5,$6)',
    [randomUUID(), user.tenant_id, user.id, action, resourceId, JSON.stringify(details ?? {})]);
};
export async function syncLicenseExpiry(sql: Sql, tenantId: string, now = Date.now()) {
  // Una licencia con renovación automática acordada no vence: primero se renueva su período.
  await renewDue(sql, systemAudit);
  const before = (await sql.query<LicenseRow>('SELECT * FROM licenses FOR UPDATE'))[0];
  if (!before || !before.approved_at || closedStates.includes(before.status)) return null;
  const tenant = (await sql.query<{ deleted_at: string | null }>('SELECT deleted_at FROM tenants'))[0];
  if (tenant?.deleted_at) return null;
  const expired = new Date(before.expires_at).getTime() <= now;
  if (!expired) return null;
  const graceLeft = before.grace_until != null && new Date(before.grace_until).getTime() > now;
  const next = graceLeft ? 'GRACE_PERIOD' : 'EXPIRED';
  if (next === before.status) return null;
  const after = (await sql.query<LicenseRow>(
    'UPDATE licenses SET status=$1,updated_at=now(),version=version+1 RETURNING *', [next],
  ))[0]!;
  await sql.query(
    'INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES ($1,$2,NULL,$3,$4,$5)',
    [randomUUID(), tenantId, 'license.updated', tenantId, JSON.stringify({
      reason: next === 'EXPIRED' ? 'Vencimiento automático al llegar la fecha de la licencia' : 'Período de gracia automático al llegar la fecha de la licencia',
      automatic: true, before, after,
    })],
  );
  if (next === 'EXPIRED') {
    await enqueue(sql, tenantId, 'LICENSE_EXPIRED', new Date(before.expires_at).toISOString(), {
      trial: before.status === 'TRIAL', planName: before.plan_name,
    });
    // Los avisos de pago de esa fecha ya no aplican: el correo de vencimiento los reemplaza.
    await sql.query("UPDATE payment_reminders SET status='CANCELLED',status_reason='Licencia vencida',locked_until=NULL,updated_at=now() WHERE tenant_id=$1 AND kind='PAYMENT_DUE' AND status='PENDING'", [tenantId]);
  }
  await platformAudit(sql, null, 'license.auto_' + next.toLowerCase(), tenantId, { from: before.status, to: next });
  return next;
}

/**
 * Después de cualquier cambio de licencia hecho por LosYordis (pago, prueba, ajuste): si la
 * empresa no podía operar y ahora sí, se encola el correo de activación. Si había un correo
 * de vencimiento pendiente, se cancela.
 */
export async function noteLicenseChange(sql: Sql, tenantId: string, before: LicenseRow, after: LicenseRow) {
  const could = licenseAllowsWrites(before), can = licenseAllowsWrites(after);
  if (could && !can && after.status === 'EXPIRED') {
    // LosYordis la venció a mano (por ejemplo, terminó una prueba): mismo correo que el vencimiento automático.
    await enqueue(sql, tenantId, 'LICENSE_EXPIRED', new Date(after.expires_at).toISOString(), { trial: before.status === 'TRIAL', planName: after.plan_name });
    return 'LICENSE_EXPIRED';
  }
  if (could || !can) return null;
  await sql.query("UPDATE payment_reminders SET status='CANCELLED',status_reason='Licencia activada de nuevo',locked_until=NULL,updated_at=now() WHERE tenant_id=$1 AND kind='LICENSE_EXPIRED' AND status='PENDING'", [tenantId]);
  const kind = before.approved_at ? 'LICENSE_REACTIVATED' : 'LICENSE_ACTIVATED';
  await enqueue(sql, tenantId, kind, new Date(after.expires_at).toISOString(), {
    trial: after.status === 'TRIAL', planName: after.plan_name, expiresAt: new Date(after.expires_at).toISOString(),
  });
  return kind;
}

/** Revisa todas las empresas (trabajo programado). */
export async function sweepLicenses(db: Database, ids: string[]) {
  let changed = 0;
  for (const id of ids) if (await db.tx((sql) => syncLicenseExpiry(sql, id), id)) changed++;
  return changed;
}
