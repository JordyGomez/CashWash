import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Context, TenantAction } from './context.js';
import type { Sql } from './database.js';
import { HttpError } from './errors.js';

// Datos para el panel de los dueños: resumen del día y progreso de «Primeros pasos».
// Solo lecturas; respetan la sucursal de cada persona y los mismos permisos que el tablero.
const canSeeAll = (c: Context) => c.permissions.some((p) => ['orders.create', 'orders.assign', 'orders.deliver'].includes(p));

async function scopedBranch(sql: Sql, c: Context, branchId?: string) {
  if (c.user.branch_id && branchId && branchId !== c.user.branch_id) throw new HttpError(403, 'BRANCH_FORBIDDEN', 'Sucursal no autorizada');
  const id = branchId ?? c.user.branch_id ?? null;
  if (id && !(await sql.query('SELECT id FROM branches WHERE id=$1', [id])).length) throw new HttpError(404, 'NOT_FOUND', 'Recurso no disponible');
  return id;
}

export function registerInsights(app: FastifyInstance, tenantAction: TenantAction) {
  app.get('/v1/dashboard/today', async (request, reply) => {
    const result = await tenantAction(request, 'orders.read', false, async (sql, c) => {
      const q = z.object({ branchId: z.uuid().optional() }).strict().parse(request.query);
      const branchId = await scopedBranch(sql, c, q.branchId);
      // Los lavadores solo ven sus propias órdenes, como en el tablero.
      const mine = canSeeAll(c) ? null : c.user.id;
      const params = [branchId, mine];
      const day = `(SELECT (date_trunc('day', now() AT TIME ZONE timezone) AT TIME ZONE timezone) FROM tenants)`;
      const scope = `($1::uuid IS NULL OR o.branch_id=$1) AND ($2::uuid IS NULL OR o.assigned_user_id=$2)`;
      const totals = (await sql.query<Record<string, number>>(
        `SELECT
           count(*) FILTER (WHERE o.created_at >= ${day})::int AS received,
           count(*) FILTER (WHERE o.state NOT IN ('DELIVERED','CANCELLED'))::int AS active,
           count(*) FILTER (WHERE o.state IN ('RECEIVED','WAITING','ASSIGNED'))::int AS waiting,
           count(*) FILTER (WHERE o.state IN ('EXTERIOR','INTERIOR','DETAILING','DRYING','INSPECTION'))::int AS washing,
           count(*) FILTER (WHERE o.state='READY')::int AS ready,
           count(*) FILTER (WHERE o.state='DELIVERED' AND o.state_changed_at >= ${day})::int AS delivered,
           count(*) FILTER (WHERE o.state='CANCELLED' AND o.state_changed_at >= ${day})::int AS cancelled,
           count(*) FILTER (WHERE o.priority AND o.state NOT IN ('DELIVERED','CANCELLED'))::int AS priority,
           coalesce(round(avg(extract(epoch FROM o.state_changed_at - o.created_at)/60)
             FILTER (WHERE o.state='DELIVERED' AND o.state_changed_at >= ${day})),0)::int AS avg_minutes
         FROM wash_orders o WHERE ${scope}`, params))[0]!;
      const hourly = await sql.query<{ hour: number; count: number }>(
        `SELECT extract(hour FROM o.created_at AT TIME ZONE t.timezone)::int AS hour, count(*)::int AS count
         FROM wash_orders o CROSS JOIN (SELECT timezone FROM tenants) t
         WHERE ${scope} AND o.created_at >= ${day} GROUP BY 1 ORDER BY 1`, params);
      const services = await sql.query<{ name: string; count: number }>(
        `SELECT l.name, count(*)::int AS count FROM wash_order_lines l
         JOIN wash_orders o ON o.id=l.order_id AND o.tenant_id=l.tenant_id
         WHERE ${scope} AND o.created_at >= ${day} GROUP BY l.name ORDER BY count DESC, l.name LIMIT 3`, params);
      // Importes solo con permiso de reportes de caja (el mismo que pide /billing/reports).
      let money: { collected_minor: number; refunded_minor: number; payments: number } | null = null;
      if (c.permissions.includes('billing.reports')) {
        const m = (await sql.query<{ collected: string; refunded: string; payments: number }>(
          `SELECT coalesce(sum(amount_minor) FILTER (WHERE kind='PAYMENT'),0)::text AS collected,
             coalesce(-sum(amount_minor) FILTER (WHERE kind='REFUND'),0)::text AS refunded,
             count(*) FILTER (WHERE kind='PAYMENT')::int AS payments
           FROM cash_movements m WHERE ($1::uuid IS NULL OR m.branch_id=$1) AND m.recorded_at >= ${day}`, [branchId]))[0]!;
        money = { collected_minor: Number(m.collected), refunded_minor: Number(m.refunded), payments: m.payments };
      }
      return { observedAt: new Date().toISOString(), scope: mine ? 'mine' : 'branch', totals, hourly, services, money };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  // Progreso de configuración inicial del negocio, para la guía «Primeros pasos».
  app.get('/v1/onboarding/progress', async (request, reply) => {
    const result = await tenantAction(request, 'tenant.write', false, async (sql, c) => {
      z.object({}).strict().parse(request.query);
      const one = async (query: string, values: unknown[] = []) => (await sql.query<{ n: number }>(query, values))[0]!.n;
      const tenant = (await sql.query<{ legal_name: string | null; rnc: string | null; primary_color: string }>('SELECT legal_name,rnc,primary_color FROM tenants'))[0]!;
      const steps = [
        { key: 'identity', view: 'settings', done: Boolean(tenant.legal_name || tenant.rnc), title: 'Completa la identidad de tu negocio', text: 'Razón social, RNC y color de marca.' },
        { key: 'services', view: 'services', done: (await one('SELECT count(*)::int AS n FROM services WHERE active')) > 0, title: 'Crea tus servicios y precios', text: 'Lavado básico, interior, detailing… con precio por tipo de vehículo.' },
        { key: 'areas', view: 'areas', done: (await one('SELECT count(*)::int AS n FROM wash_bays WHERE active')) > 0, title: 'Registra tus áreas de lavado', text: 'Así sabrás cuántos vehículos caben a la vez.' },
        { key: 'team', view: 'team', done: (await one('SELECT count(*)::int AS n FROM auth_users WHERE tenant_id=$1 AND support_admin_id IS NULL AND id<>$2', [c.user.tenant_id, c.user.id])) > 0, title: 'Invita a tu equipo', text: 'Cajeros, lavadores y encargados con sus propios accesos.' },
        { key: 'cash', view: 'cash', done: (await one('SELECT count(*)::int AS n FROM cash_registers')) > 0, title: 'Prepara tu caja', text: 'Crea una caja y abre el primer turno para cobrar.' },
        { key: 'first_order', view: 'reception', done: (await one('SELECT count(*)::int AS n FROM wash_orders')) > 0, title: 'Recibe tu primer vehículo', text: 'Registra la placa, elige servicios y asigna el lavado.' },
        { key: 'first_payment', view: 'cash', done: (await one('SELECT count(*)::int AS n FROM payment_receipts')) > 0, title: 'Cobra tu primera orden', text: 'Efectivo, transferencia o tarjeta, con recibo interno.' },
      ];
      return { steps, completed: steps.filter((s) => s.done).length, total: steps.length };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
