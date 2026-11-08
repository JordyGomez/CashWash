import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Audit, User } from './context.js';
import type { Database } from './database.js';
import { commercialTerms } from './access.js';
import { HttpError, requireValue } from './errors.js';
import { noteLicenseChange } from './license-lifecycle.js';
import { moduleDefinitions, type ModuleKey } from '../../../packages/shared/src/modules.js';

export function registerLicensing(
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
  app.patch('/v1/platform/tenants/:id/license', async (request, reply) => {
    const user = await admin(request),
      tenantId = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({
      version: z.number().int().positive(),
      status: z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED', 'EXPIRED']),
      expiresAt: z.iso.datetime(),
      graceUntil: z.iso.datetime().nullable().default(null),
      maxBranches: z.number().int().min(1).max(1000),
      maxEmployees: z.number().int().min(1).max(10000),
      modules: z.array(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]])).max(18),
      commercial: commercialTerms.optional(),
      // Fecha acordada del próximo cobro; null = coincide con el vencimiento. Omitir conserva.
      nextPaymentAt: z.iso.datetime().nullable().optional(),
      autoRenew: z.boolean().optional(),
      paymentReminders: z.boolean().optional(),
      reason: z.string().trim().min(10).max(500),
    }).strict().parse(request.body);
    // Sin un cobro recurrente real no se puede anunciar renovación automática al cliente.
    if (body.autoRenew) throw new HttpError(409, 'AUTO_RENEW_UNAVAILABLE', 'La renovación automática requiere un proveedor de cobro recurrente configurado; todavía no existe');
    if (!body.modules.includes('operations'))
      throw new HttpError(400, 'ESSENTIAL_MODULE', 'La licencia debe incluir operaciones');
    const result = await db.tx(async (sql) => {
      const before = requireValue((await sql.query('SELECT * FROM licenses FOR UPDATE'))[0]);
      if (before.version !== body.version)
        throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó la licencia. Vuelve a abrirla para revisar las condiciones actuales.');
      const commercial = body.commercial ?? {
        planName: before.plan_name, billingCycle: before.billing_cycle,
        priceMinor: before.price_minor, currency: before.currency,
      };
      const row = (await sql.query(
        `UPDATE licenses SET status=$1,expires_at=$2,grace_until=$3,max_branches=$4,
         max_employees=$5,entitled_modules=$6,approved_at=now(),approved_by=$7,updated_at=now(),
         plan_name=$8,billing_cycle=$9,price_minor=$10,currency=$11,
         next_payment_at=CASE WHEN $12::boolean THEN $13::timestamptz ELSE next_payment_at END,
         auto_renew=false,payment_reminders=coalesce($14,payment_reminders),version=version+1 RETURNING *`,
        [body.status, body.expiresAt, body.graceUntil, body.maxBranches, body.maxEmployees,
          JSON.stringify([...new Set(body.modules)]), user.id, commercial.planName,
          commercial.billingCycle, commercial.priceMinor, commercial.currency,
          body.nextPaymentAt !== undefined, body.nextPaymentAt ?? null, body.paymentReminders ?? null],
      ))[0];
      await audit(sql, { ...user, tenant_id: tenantId }, 'license.updated', tenantId, {
        reason: body.reason, before, after: row,
      });
      // Correo de activación (o de vencimiento) si el cambio enciende o apaga el sistema.
      await noteLicenseChange(sql, tenantId, before as never, row as never);
      return row;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.get('/v1/platform/tenants/:id/license/history', async (request, reply) => {
    await admin(request);
    const tenantId = z.uuid().parse((request.params as { id: string }).id);
    const query = z.object({
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    }).strict().parse(request.query);
    const result = await db.tx(async (sql) => {
      requireValue((await sql.query('SELECT tenant_id FROM licenses'))[0]);
      // Tanto el cursor como los eventos se resuelven dentro del tenant explícito.
      if (query.cursor)
        requireValue((await sql.query(
          "SELECT id FROM audit_events WHERE id=$1 AND action IN ('license.approved','license.updated')",
          [query.cursor],
        ))[0]);
      const events = await sql.query<{ id: string }>(
        `SELECT e.id,e.action,e.actor_id,coalesce(u.display_name,'Sistema CashWash') AS actor_name,e.details,e.created_at
         FROM audit_events e LEFT JOIN auth_users u ON u.id=e.actor_id
         WHERE e.action IN ('license.approved','license.updated')
           AND ($1::uuid IS NULL OR (e.created_at,e.id)<
             (SELECT created_at,id FROM audit_events WHERE id=$1))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $2`,
        [query.cursor ?? null, query.limit + 1],
      );
      return {
        items: events.slice(0, query.limit),
        hasMore: events.length > query.limit,
        nextCursor: events.length > query.limit ? events[query.limit - 1]!.id : null,
      };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
