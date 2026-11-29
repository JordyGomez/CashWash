import { requireFeature } from './features.js';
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
      await requireFeature(sql, 'reports');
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

/**
 * Reportes del negocio (0.17): todo calculado de datos reales en la zona horaria de la empresa.
 * Ingresos = cobros registrados menos reembolsos; servicios desde las líneas de órdenes no
 * canceladas; desempeño por lavador desde órdenes entregadas. Requiere billing.reports.
 */
export function registerReports(app: FastifyInstance, tenantAction: TenantAction) {
  app.get('/v1/reports/summary', async (request, reply) => {
    const result = await tenantAction(request, 'billing.reports', false, async (sql, c) => {
      await requireFeature(sql, 'reports');
      const q = z.object({
        branchId: z.uuid().optional(),
        from: z.iso.date(), through: z.iso.date(),
      }).strict().refine((v) => v.from <= v.through, 'La fecha final debe ser igual o posterior a la inicial')
        .refine((v) => (Date.parse(v.through) - Date.parse(v.from)) / 86400000 <= 366, 'El período máximo es de un año').parse(request.query);
      const branchId = await scopedBranch(sql, c, q.branchId);
      // Límites del período en la hora local del negocio.
      const range = `($2::date::timestamp AT TIME ZONE (SELECT timezone FROM tenants)) AND x < (($3::date+1)::timestamp AT TIME ZONE (SELECT timezone FROM tenants))`;
      const within = (column: string) => column + ' >= ' + range.replace(/\bx\b/, column);
      const args = [branchId, q.from, q.through];
      const branchFilter = (alias: string) => `($1::uuid IS NULL OR ${alias}.branch_id=$1)`;
      const one = async <T>(text: string) => (await sql.query<T & Record<string, unknown>>(text, args))[0]!;
      const orders = await one<{ created: number; delivered: number; cancelled: number; active: number }>(
        `SELECT count(*)::int AS created,
           count(*) FILTER (WHERE o.state='DELIVERED')::int AS delivered,
           count(*) FILTER (WHERE o.state='CANCELLED')::int AS cancelled,
           count(*) FILTER (WHERE o.state NOT IN ('DELIVERED','CANCELLED'))::int AS active
         FROM wash_orders o WHERE ${branchFilter('o')} AND ${within('o.created_at')}`);
      const money = await one<{ collected: string; refunded: string; discounts: string; payments: number }>(
        `SELECT coalesce((SELECT sum(p.amount_minor) FROM payment_receipts p WHERE ${branchFilter('p')} AND ${within('p.recorded_at')}),0)::text AS collected,
           coalesce((SELECT sum(p.amount_minor) FROM payment_refunds r JOIN payment_receipts p ON p.id=r.payment_id AND p.tenant_id=r.tenant_id
             WHERE ${branchFilter('r')} AND ${within('r.recorded_at')}),0)::text AS refunded,
           coalesce((SELECT sum(s.discount_minor) FROM internal_sales s WHERE ${branchFilter('s')} AND ${within('s.issued_at')}),0)::text AS discounts,
           (SELECT count(*)::int FROM payment_receipts p WHERE ${branchFilter('p')} AND ${within('p.recorded_at')}) AS payments`);
      const daily = await sql.query(
        `SELECT to_char(p.recorded_at AT TIME ZONE (SELECT timezone FROM tenants),'YYYY-MM-DD') AS day, sum(p.amount_minor)::text AS amount, count(*)::int AS payments
         FROM payment_receipts p WHERE ${branchFilter('p')} AND ${within('p.recorded_at')} GROUP BY 1 ORDER BY 1`, args);
      const methods = await sql.query(
        `SELECT t->>'method' AS method, sum((t->>'amountMinor')::bigint)::text AS amount, count(*)::int AS uses
         FROM payment_receipts p CROSS JOIN LATERAL jsonb_array_elements(p.tenders) t
         WHERE ${branchFilter('p')} AND ${within('p.recorded_at')} GROUP BY 1 ORDER BY sum((t->>'amountMinor')::bigint) DESC`, args);
      const services = await sql.query(
        `SELECT l.name, count(*)::int AS times, sum(l.amount_minor)::text AS amount
         FROM wash_order_lines l JOIN wash_orders o ON o.id=l.order_id AND o.tenant_id=l.tenant_id
         WHERE ${branchFilter('o')} AND ${within('o.created_at')} AND o.state<>'CANCELLED'
         GROUP BY l.name ORDER BY count(*) DESC, sum(l.amount_minor) DESC LIMIT 10`, args);
      const washers = await sql.query(
        `SELECT u.display_name AS name, count(*)::int AS delivered, sum(o.total_minor)::text AS amount
         FROM wash_orders o JOIN auth_users u ON u.id=o.assigned_user_id AND u.tenant_id=o.tenant_id
         WHERE ${branchFilter('o')} AND ${within('o.created_at')} AND o.state='DELIVERED'
         GROUP BY u.id,u.display_name ORDER BY count(*) DESC LIMIT 20`, args);
      const hours = await sql.query(
        `SELECT extract(hour FROM o.created_at AT TIME ZONE (SELECT timezone FROM tenants))::int AS hour, count(*)::int AS orders
         FROM wash_orders o WHERE ${branchFilter('o')} AND ${within('o.created_at')} GROUP BY 1 ORDER BY 1`, args);
      const customers = await sql.query(
        `SELECT coalesce(cu.name, v.plate, 'Sin nombre') AS name, count(*)::int AS visits, sum(o.total_minor)::text AS amount
         FROM wash_orders o JOIN vehicles v ON v.id=o.vehicle_id AND v.tenant_id=o.tenant_id
         LEFT JOIN customers cu ON cu.id=o.customer_id AND cu.tenant_id=o.tenant_id
         WHERE ${branchFilter('o')} AND ${within('o.created_at')} AND o.state<>'CANCELLED'
         GROUP BY coalesce(cu.id::text, v.id::text), coalesce(cu.name, v.plate, 'Sin nombre')
         HAVING count(*) > 1 ORDER BY count(*) DESC LIMIT 10`, args);
      const branches = branchId ? [] : await sql.query(
        `SELECT b.name, count(o.id)::int AS orders, coalesce(sum(o.total_minor) FILTER (WHERE o.state='DELIVERED'),0)::text AS delivered_amount
         FROM branches b LEFT JOIN wash_orders o ON o.branch_id=b.id AND o.tenant_id=b.tenant_id AND ${within('o.created_at')}
         WHERE $1::uuid IS NULL GROUP BY b.id,b.name ORDER BY count(o.id) DESC`, args);
      return {
        range: { from: q.from, through: q.through, branchId },
        orders,
        money: { ...money, net: String(Number(money.collected) - Number(money.refunded)) },
        daily, methods, services, washers, hours, customers,
        branches: branches.length > 1 ? branches : [],
      };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
