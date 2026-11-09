import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Audit, User } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import type { BillingCycle } from './commercial.js';
import { recordAllocations } from './revenue.js';
import { noteLicenseChange } from './license-lifecycle.js';
import { renewDue } from './license-periods.js';

// Cobros manuales: LosYordis registra lo que recibe fuera del sistema y la licencia se renueva.
// No hay proveedor de pagos, webhooks ni datos de tarjeta; el registro es interno y append-only.
const methods = ['TRANSFER', 'CASH', 'EXTERNAL_CARD', 'OTHER'] as const;
const methodNames: Record<(typeof methods)[number], string> = {
  TRANSFER: 'transferencia', CASH: 'efectivo',
  EXTERNAL_CARD: 'tarjeta cobrada por otro canal', OTHER: 'otro medio',
};
const maxYears = 10;
const periodFields = {
  version: z.number().int().positive(),
  periods: z.number().int().min(1).max(24).optional(),
  periodEnd: z.iso.datetime().optional(),
};
const previewSchema = z.object(periodFields).strict();
const paymentSchema = z.object({
  ...periodFields,
  amountMinor: z.number().int().min(1).max(99999999999),
  currency: z.enum(['DOP', 'USD']),
  method: z.enum(methods),
  reference: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().min(1).max(500).optional(),
}).strict();
const listSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

type License = Record<string, unknown> & {
  version: number; status: string; expires_at: Date | string;
  billing_cycle: BillingCycle; plan_name: string; renewal_mode: string; paid_through: Date | string | null;
};
type Payment = {
  id: string; recorded_by: string; recorded_at: Date | string; amount_minor: number;
  currency: string; method: string; reference: string | null; note: string | null;
  plan_name: string; billing_cycle: string; periods: number;
  period_start: Date | string; period_end: Date | string;
};
// bigint llega como texto desde pg; el límite de la columna cabe de sobra en un double exacto.
const columns = `id,recorded_by,recorded_at,amount_minor::float8 AS amount_minor,currency,method,reference,
  note,plan_name,billing_cycle,periods,period_start,period_end`;
const canonical = (value: object) => JSON.stringify(
  Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)),
);

export function registerSubscriptionPayments(
  app: FastifyInstance,
  db: Database,
  currentUser: (request: FastifyRequest) => Promise<User>,
  audit: Audit,
) {
  async function admin(request: FastifyRequest) {
    const user = await currentUser(request);
    if (!user.platform_admin)
      throw new HttpError(403, 'PLATFORM_ADMIN_REQUIRED', 'Acceso exclusivo de LosYordis');
    return user;
  }
  const tenantOf = (request: FastifyRequest) =>
    z.uuid().parse((request.params as { id: string }).id);

  function assertRenewable(license: License, version: number) {
    if (license.version !== version)
      throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó la licencia. Vuelve a abrirla para revisar las condiciones actuales.');
    if (license.status === 'CANCELLED')
      throw new HttpError(409, 'LICENSE_CANCELLED', 'La licencia está cancelada. Reactívala desde Gestionar licencia antes de registrar un pago.');
  }
  // La nueva vigencia se calcula en el servidor: desde el vencimiento actual si aún no pasó, o
  // desde hoy si ya venció. Con renovación automática, el pago cubre primero los períodos que ya se
  // renovaron sin pagar (desde paid_through), para no extender dos veces el mismo período. Los meses
  // se suman en la zona horaria del negocio.
  async function period(sql: Sql, license: License, input: { periods?: number; periodEnd?: string }) {
    const custom = license.billing_cycle === 'CUSTOM';
    if (custom && (input.periods !== undefined || !input.periodEnd))
      throw new HttpError(400, 'PERIOD_END_REQUIRED', 'Las licencias personalizadas necesitan la nueva fecha de vencimiento');
    if (!custom && input.periodEnd !== undefined)
      throw new HttpError(400, 'PERIOD_END_NOT_ALLOWED', 'Esta licencia se renueva por períodos; indica cuántos pagó');
    const periods = custom ? 1 : (input.periods ?? 1);
    const row = (await sql.query<{ period_start: Date | string; period_end: Date | string }>(
      `WITH base AS (SELECT CASE WHEN $5='AUTOMATIC' AND $6::timestamptz IS NOT NULL AND $6::timestamptz<$1::timestamptz
                                 THEN $6::timestamptz ELSE greatest(now(), $1::timestamptz) END AS start,
                            (SELECT timezone FROM tenants) AS tz)
       SELECT start AS period_start,
         CASE WHEN $2::int IS NULL THEN $3::timestamptz ELSE license_period_end(start,$4,$2::int,tz) END AS period_end
       FROM base`,
      [license.expires_at, custom ? null : periods, input.periodEnd ?? null, license.billing_cycle,
        license.renewal_mode, license.paid_through],
    ))[0]!;
    const start = new Date(row.period_start), end = new Date(row.period_end);
    if (end.getTime() <= start.getTime())
      throw new HttpError(400, 'PERIOD_END_INVALID', 'El nuevo vencimiento debe ser posterior al inicio del período');
    if (end.getTime() > Date.now() + maxYears * 366 * 86400000)
      throw new HttpError(400, 'PERIOD_TOO_LONG', 'El vencimiento no puede pasar de ' + maxYears + ' años');
    return { start, end, periods };
  }

  app.post('/v1/platform/tenants/:id/license/payments/preview', async (request, reply) => {
    await admin(request);
    const tenantId = tenantOf(request), body = previewSchema.parse(request.body);
    const result = await db.tx(async (sql) => {
      await renewDue(sql, audit);
      const license = requireValue((await sql.query<License>('SELECT * FROM licenses'))[0]);
      assertRenewable(license, body.version);
      const p = await period(sql, license, body);
      return {
        previousExpiresAt: new Date(license.expires_at).toISOString(),
        periodStart: p.start.toISOString(), periodEnd: p.end.toISOString(),
        periods: p.periods, statusAfter: 'ACTIVE',
      };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.post('/v1/platform/tenants/:id/license/payments', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = paymentSchema.parse(request.body), key = z.uuid().parse(request.headers['idempotency-key']);
    const hash = createHash('sha256').update(canonical({ ...body, actorId: user.id })).digest('hex');
    let replayed = false;
    const result = await db.tx(async (sql) => {
      await renewDue(sql, audit);
      const license = requireValue((await sql.query<License>('SELECT * FROM licenses FOR UPDATE'))[0]);
      // La repetición se resuelve antes de la versión: tras renovar, la versión ya avanzó.
      const existing = (await sql.query<Payment & { request_hash: string }>(
        `SELECT ${columns},request_hash FROM subscription_payments WHERE idempotency_key=$1`, [key],
      ))[0];
      if (existing) {
        if (existing.request_hash !== hash)
          throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'La clave ya corresponde a otro pago');
        replayed = true;
        const { request_hash: _hash, ...payment } = existing;
        return { payment, license };
      }
      assertRenewable(license, body.version);
      const p = await period(sql, license, body);
      const payment = (await sql.query<Payment>(
        `INSERT INTO subscription_payments(id,tenant_id,recorded_by,amount_minor,currency,method,reference,note,
           plan_name,billing_cycle,periods,period_start,period_end,idempotency_key,request_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING ${columns}`,
        [randomUUID(), tenantId, user.id, body.amountMinor, body.currency, body.method,
          body.reference ?? null, body.note ?? null, license.plan_name, license.billing_cycle,
          p.periods, p.start.toISOString(), p.end.toISOString(), key, hash],
      ))[0]!;
      const after = (await sql.query(
        `UPDATE licenses SET status='ACTIVE',expires_at=greatest(expires_at,$1::timestamptz),paid_through=$1,
           grace_until=NULL,approved_at=now(),approved_by=$2,activated_at=COALESCE(activated_at,now()),
           next_payment_at=NULL,updated_at=now(),version=version+1 RETURNING *`,
        [p.end.toISOString(), user.id],
      ))[0];
      // El pago confirma la fecha anterior: sus avisos pendientes ya no corresponden.
      await sql.query(
        `UPDATE payment_reminders SET status='CANCELLED',status_reason='Pago registrado',updated_at=now(),locked_until=NULL
         WHERE tenant_id=$1 AND kind IN ('PAYMENT_DUE','LICENSE_EXPIRED') AND status IN ('PENDING','SENDING')`, [tenantId]);
      await noteLicenseChange(sql, tenantId, license as never, after as never);
      await recordAllocations(sql, { tenantId, paymentId: payment.id, grossMinor: body.amountMinor, currency: body.currency, actorId: user.id });
      const amount = (body.amountMinor / 100).toFixed(2);
      await audit(sql, { ...user, tenant_id: tenantId }, 'license.updated', tenantId, {
        reason: 'Pago manual por ' + methodNames[body.method] + ' de ' + amount + ' ' + body.currency +
          (body.reference ? '. Referencia: ' + body.reference : '') + '.',
        before: license, after,
        payment: {
          id: payment.id, amountMinor: body.amountMinor, currency: body.currency,
          method: body.method, reference: body.reference ?? null,
          periodStart: p.start.toISOString(), periodEnd: p.end.toISOString(),
        },
      });
      return { payment, license: after };
    }, tenantId);
    return reply.code(replayed ? 200 : 201).header('Idempotent-Replayed', String(replayed))
      .header('Cache-Control', 'no-store').send(result);
  });

  app.get('/v1/platform/tenants/:id/license/payments', async (request, reply) => {
    await admin(request);
    const tenantId = tenantOf(request), query = listSchema.parse(request.query);
    const result = await db.tx(async (sql) => {
      await renewDue(sql, audit);
      requireValue((await sql.query('SELECT tenant_id FROM licenses'))[0]);
      // El cursor y los pagos se resuelven dentro del tenant explícito.
      if (query.cursor)
        requireValue((await sql.query('SELECT id FROM subscription_payments WHERE id=$1', [query.cursor]))[0]);
      const rows = await sql.query<Payment & { recorded_by_name: string }>(
        `SELECT p.id,p.recorded_by,u.display_name AS recorded_by_name,p.recorded_at,
           p.amount_minor::float8 AS amount_minor,p.currency,p.method,p.reference,p.note,
           p.plan_name,p.billing_cycle,p.periods,p.period_start,p.period_end
         FROM subscription_payments p JOIN auth_users u ON u.id=p.recorded_by
         WHERE ($1::uuid IS NULL OR (p.recorded_at,p.id)<
           (SELECT recorded_at,id FROM subscription_payments WHERE id=$1))
         ORDER BY p.recorded_at DESC,p.id DESC LIMIT $2`,
        [query.cursor ?? null, query.limit + 1],
      );
      return {
        items: rows.slice(0, query.limit),
        hasMore: rows.length > query.limit,
        nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null,
      };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
