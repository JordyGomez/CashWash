import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from './database.js';
import { requireValue } from './errors.js';
import { daysUntil, monthlyEquivalentMinor, nextPayment, type CommercialLicense } from './commercial.js';
import type { EmailProvider } from './email.js';
import { platformAdmin, tenantIds, type CurrentUser } from './platform-auth.js';

type Row = CommercialLicense & { grace_until: string | null };

export function registerPlatformMetrics(app: FastifyInstance, db: Database, currentUser: CurrentUser, deps: { email: EmailProvider; cronSecret?: string }) {
  const admin = platformAdmin(currentUser);
  // Métricas de la plataforma. Cada empresa se lee en su propio contexto RLS; no existe una
  // política global que permita al superadmin saltarse el aislamiento.
  app.get('/v1/platform/metrics', async (request, reply) => {
    await admin(request);
    z.object({}).strict().parse(request.query);
    const now = Date.now();
    const ids = await db.tx((sql) => tenantIds(sql));
    const byStatus: Record<string, number> = {};
    const mrr: Record<string, number> = {};
    let deleted = 0, pending = 0, trials = 0, dueIn7 = 0, dueIn30 = 0, overdue = 0, selfService = 0, platformCreated = 0;
    const payments30: Record<string, number> = {};
    for (const id of ids) {
      await db.tx(async (sql) => {
        const license = (await sql.query<Row>('SELECT * FROM licenses'))[0];
        const tenant = (await sql.query<{ registration_source: string; deleted_at: string | null }>('SELECT registration_source,deleted_at FROM tenants'))[0];
        if (!license || !tenant) return;
        // Las empresas eliminadas solo cuentan aquí; no entran en cobros ni ingresos.
        if (tenant.deleted_at) { deleted++; return; }
        if (tenant.registration_source === 'SELF_SERVICE') selfService++;
        if (tenant.registration_source === 'PLATFORM') platformCreated++;
        const key = license.approved_at ? license.status : 'PENDING_APPROVAL';
        byStatus[key] = (byStatus[key] ?? 0) + 1;
        if (!license.approved_at) pending++;
        if (license.status === 'TRIAL' && license.approved_at && new Date(license.expires_at).getTime() > now) trials++;
        const next = nextPayment(license);
        if (next) {
          const days = daysUntil(next.at, now);
          if (days < 0) overdue++;
          else if (days <= 7) dueIn7++;
          else if (days <= 30) dueIn30++;
        }
        if (license.status === 'ACTIVE' && new Date(license.expires_at).getTime() > now) {
          const monthly = monthlyEquivalentMinor(license);
          if (monthly !== null) mrr[license.currency] = (mrr[license.currency] ?? 0) + monthly;
        }
        for (const p of await sql.query<{ currency: string; total: number }>(
          "SELECT currency,sum(amount_minor)::float8 AS total FROM subscription_payments WHERE recorded_at>now()-interval '30 days' GROUP BY currency",
        )) payments30[p.currency] = (payments30[p.currency] ?? 0) + p.total;
      }, id);
    }
    const platform = await db.tx(async (sql) => ({
      reminders: await sql.query("SELECT status,count(*)::int AS count FROM payment_reminders WHERE created_at>now()-interval '30 days' GROUP BY status ORDER BY status"),
      allocations: await sql.query("SELECT currency,status,sum(amount_minor)::float8 AS amount_minor FROM revenue_allocations GROUP BY currency,status ORDER BY currency,status"),
      lastRun: (await sql.query('SELECT trigger,started_at,finished_at,summary,error FROM platform_job_runs ORDER BY started_at DESC LIMIT 1'))[0] ?? null,
      pendingInvitations: (await sql.query<{ count: number }>("SELECT count(*)::int AS count FROM access_invitations WHERE consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() AND purpose IN ('BUSINESS','OWNER_ACCESS')"))[0]!.count,
    }));
    return reply.header('Cache-Control', 'no-store').send({
      observedAt: new Date(now).toISOString(),
      tenants: { total: ids.length - deleted, deleted, byStatus, pendingApproval: pending, activeTrials: trials, selfService, platformCreated },
      collections: { dueIn7Days: dueIn7, dueIn30Days: dueIn30, overdue, monthlyRecurringMinor: mrr, paymentsLast30DaysMinor: payments30 },
      ...platform,
      integrations: {
        email: deps.email.configured ? 'configured' : 'not_configured',
        scheduler: deps.cronSecret ? 'configured' : 'not_configured',
        dgii: 'not_configured', cardnet: 'not_configured', azul: 'not_configured',
        recurringBilling: 'not_available',
      },
    });
  });
  // Eventos de seguridad (intentos fallidos, bloqueos, accesos de superadmin). Solo superadmin;
  // la IP se muestra como un prefijo de su hash, nunca en claro.
  app.get('/v1/platform/security-events', async (request, reply) => {
    await admin(request);
    const query = z.object({
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).strict().parse(request.query);
    const result = await db.tx(async (sql) => {
      if (query.cursor) requireValue((await sql.query('SELECT id FROM security_events WHERE id=$1', [query.cursor]))[0]);
      const rows = await sql.query<{ id: string }>(
        `SELECT e.id,e.event,e.outcome,e.created_at,e.request_id,left(e.ip_hash,10) AS ip_ref,e.details,
                u.display_name AS user_name,t.name AS tenant_name
         FROM security_events e LEFT JOIN auth_users u ON u.id=e.user_id LEFT JOIN tenants t ON t.id=e.tenant_id
         WHERE ($1::uuid IS NULL OR (e.created_at,e.id)<(SELECT created_at,id FROM security_events WHERE id=$1))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $2`,
        [query.cursor ?? null, query.limit + 1],
      );
      return { items: rows.slice(0, query.limit), hasMore: rows.length > query.limit, nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.get('/v1/platform/audit', async (request, reply) => {
    await admin(request);
    const query = z.object({
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).strict().parse(request.query);
    const result = await db.tx(async (sql) => {
      if (query.cursor) requireValue((await sql.query('SELECT id FROM platform_audit_events WHERE id=$1', [query.cursor]))[0]);
      const rows = await sql.query<{ id: string }>(
        `SELECT e.id,e.action,e.resource_id,e.details,e.created_at,e.actor_id,u.display_name AS actor_name
         FROM platform_audit_events e LEFT JOIN auth_users u ON u.id=e.actor_id
         WHERE ($1::uuid IS NULL OR (e.created_at,e.id)<(SELECT created_at,id FROM platform_audit_events WHERE id=$1))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $2`,
        [query.cursor ?? null, query.limit + 1],
      );
      return { items: rows.slice(0, query.limit), hasMore: rows.length > query.limit, nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
