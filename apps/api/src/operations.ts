import { requireFeature } from './features.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { Sql } from './database.js';
import type { Audit, Context, TenantAction } from './context.js';
import { HttpError, requireValue } from './errors.js';
import { registerBays, selectBay } from './bays.js';
import { canTransition, defaultWorkflow, vehicleCategories, washStates, workingStates, type WashState } from '../../../packages/shared/src/operations.js';

const uuid = z.string().uuid(), label = z.string().trim().min(1).max(120);
const optionalLabel = label.nullable().default(null);
const plate = z.string().trim().transform((v) => v.replace(/[\s-]+/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{2,16}$/));
const calendarDate = z.iso.date().refine((value) => !value.startsWith('0000-'), 'Fecha no válida');
const category = z.enum(vehicleCategories);
const prices = z.array(z.object({ category, amountMinor: z.number().int().min(0).max(100000000) }).strict()).min(1).max(vehicleCategories.length).refine((rows) => new Set(rows.map((r) => r.category)).size === rows.length, 'No repitas categorías');
const serviceSchema = z.object({ branchId: uuid, name: label, description: z.string().trim().max(1000).default(''), durationMinutes: z.number().int().min(1).max(1440), prices }).strict();
const quoteSchema = z.object({ branchId: uuid, vehicleId: uuid, serviceIds: z.array(uuid).min(1).max(20).refine((values) => new Set(values).size === values.length, 'No repitas servicios') }).strict();
const orderSchema = quoteSchema.extend({ assignedUserId: uuid.nullable().default(null), bay: optionalLabel, notes: z.string().trim().max(2000).default(''), priority: z.boolean().default(false), bayId: uuid.nullable().optional() }).refine((v) => !v.bay || !v.bayId, 'Selecciona un área por ID o nombre, sin combinar ambos');
const pageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), after: uuid.optional() });
type Order = Record<string, unknown> & { id: string; branch_id: string; assigned_user_id: string | null; state: WashState; version: number; updated_at: string | Date; state_changed_at: string | Date; request_hash: string; bay: string | null; bay_id: string | null };
const canSeeAll = (c: Context) => c.permissions.some((p) => ['orders.create', 'orders.assign', 'orders.deliver'].includes(p));
function page<T extends { id: unknown }>(items: T[], limit: number) {
  const hasMore = items.length > limit, visible = items.slice(0, limit);
  return { items: visible, hasMore, nextCursor: hasMore ? visible.at(-1)!.id : null };
}
export function registerOperations(app: FastifyInstance, tenantAction: TenantAction, audit: Audit) {
  registerBays(app, tenantAction, audit);
  async function branch(sql: Sql, c: Context, branchId: string) {
    if (c.user.branch_id && c.user.branch_id !== branchId) throw new HttpError(404, 'NOT_FOUND', 'Sucursal no disponible');
    requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [branchId]))[0]);
  }
  async function scopedOrder(sql: Sql, c: Context, orderId: string): Promise<Order> {
    return requireValue((await sql.query<Order>('SELECT o.*,v.plate,v.category,v.make,v.model,v.color,u.display_name AS assigned_name FROM wash_orders o JOIN vehicles v ON v.id=o.vehicle_id AND v.tenant_id=o.tenant_id LEFT JOIN auth_users u ON u.id=o.assigned_user_id AND u.tenant_id=o.tenant_id WHERE o.id=$1 AND ($2::uuid IS NULL OR o.branch_id=$2) AND ($3::boolean OR o.assigned_user_id=$4)', [orderId, c.user.branch_id, canSeeAll(c), c.user.id]))[0]);
  }
  async function viewOrder(sql: Sql, c: Context, order: Order) {
    const { request_hash: _hash, idempotency_key: _key, total_minor: total, ...visible } = order;
    const lines = await sql.query('SELECT id,service_id,name,duration_minutes,amount_minor FROM wash_order_lines WHERE order_id=$1 ORDER BY id', [order.id]);
    const financial = c.permissions.includes('orders.prices');
    return { ...visible, ...(financial ? { total_minor: total, currency: 'DOP' } : {}), lines: lines.map(({ amount_minor, ...line }) => ({ ...line, ...(financial ? { amount_minor } : {}) })) };
  }
  async function workflow(sql: Sql) {
    return (await sql.query<{ states: WashState[]; version: number }>('SELECT states,version FROM wash_workflows'))[0] ?? { states: defaultWorkflow, version: 1 };
  }
  async function assignee(sql: Sql, c: Context, userId: string | null, branchId: string) {
    if (!userId) return;
    const enabled = (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_modules WHERE module_key='employees'"))[0]?.enabled;
    if (!enabled || !c.license.entitled_modules.includes('employees')) throw new HttpError(403, 'MODULE_DISABLED', 'Activa empleados para asignar personal');
    requireValue((await sql.query('SELECT u.id FROM auth_users u JOIN roles r ON r.id=u.role_id AND r.tenant_id=u.tenant_id WHERE u.id=$1 AND u.tenant_id=$2 AND u.active AND u.support_admin_id IS NULL AND (u.branch_id IS NULL OR u.branch_id=$3) AND r.permissions ? $4', [userId, c.user.tenant_id, branchId, 'orders.transition']))[0]);
  }
  async function quote(sql: Sql, c: Context, body: z.infer<typeof quoteSchema>) {
    await branch(sql, c, body.branchId);
    const vehicle = requireValue((await sql.query<{ category: string; customer_id: string | null }>('SELECT category,customer_id FROM vehicles WHERE id=$1', [body.vehicleId]))[0]);
    const lines = await sql.query<{ id: string; name: string; duration_minutes: number; amount_minor: number }>('SELECT s.id,s.name,s.duration_minutes,p.amount_minor FROM services s JOIN service_prices p ON p.service_id=s.id AND p.tenant_id=s.tenant_id WHERE s.id=ANY($1::uuid[]) AND s.branch_id=$2 AND s.active AND p.category=$3 ORDER BY s.id', [body.serviceIds, body.branchId, vehicle.category]);
    if (lines.length !== body.serviceIds.length) throw new HttpError(409, 'SERVICE_UNAVAILABLE', 'Un servicio no está disponible en esta sucursal o categoría');
    return { lines, totalMinor: lines.reduce((sum, line) => sum + line.amount_minor, 0), currency: 'DOP', vehicleCategory: vehicle.category, customerId: vehicle.customer_id };
  }
  // Estados en los que una orden ocupa a su lavador y su área. READY, entrega y cancelación liberan.
  const busyStates = ['ASSIGNED', 'EXTERIOR', 'INTERIOR', 'DETAILING', 'DRYING', 'INSPECTION'];
  /**
   * Asignación automática (bandera auto_assign): elige un lavador y un área libres de la sucursal.
   * Lavador = cuenta activa de la sucursal cuyo rol puede avanzar órdenes pero no asignarlas.
   * Aleatoria entre los de menos órdenes del día, para repartir la carga. Un bloqueo por sucursal
   * evita que dos órdenes simultáneas tomen el mismo recurso. Sin recursos, la orden queda en cola.
   */
  async function autoAssign(sql: Sql, c: Context, orderId: string): Promise<'ASSIGNED' | 'QUEUED'> {
    const order = requireValue((await sql.query<Order>('SELECT * FROM wash_orders WHERE id=$1 FOR UPDATE', [orderId]))[0]);
    await sql.query('SELECT id FROM branches WHERE id=$1 FOR UPDATE', [order.branch_id]);
    const washers = await sql.query<{ id: string; today: number }>(
      `SELECT u.id,(SELECT count(*)::int FROM wash_orders o WHERE o.assigned_user_id=u.id AND o.created_at>=date_trunc('day',now())) AS today
       FROM auth_users u JOIN roles r ON r.id=u.role_id AND r.tenant_id=u.tenant_id
       WHERE u.tenant_id=$1 AND u.active AND u.support_admin_id IS NULL AND (u.branch_id IS NULL OR u.branch_id=$2)
         AND r.permissions ? 'orders.transition' AND NOT (r.permissions ? 'orders.assign') AND r.name<>'OWNER'
         AND NOT EXISTS (SELECT 1 FROM wash_orders o WHERE o.assigned_user_id=u.id AND o.state=ANY($3::text[]))`,
      [order.tenant_id, order.branch_id, busyStates]);
    const bays = await sql.query<{ id: string; name: string }>(
      `SELECT b.id,b.name FROM wash_bays b WHERE b.branch_id=$1 AND b.active
         AND (SELECT count(*) FROM wash_orders o WHERE o.bay_id=b.id AND o.state=ANY($2::text[])) < b.capacity`,
      [order.branch_id, busyStates]);
    const states = (await workflow(sql)).states;
    if (!washers.length || !bays.length) {
      // No se inventan recursos: queda en espera y se asigna cuando alguien o un área se libere.
      const waiting = states.includes('WAITING') && order.state === 'RECEIVED' ? 'WAITING' : order.state;
      const queued = (await sql.query<Order>('UPDATE wash_orders SET assignment_queued_at=coalesce(assignment_queued_at,now()),state=$2,state_changed_at=CASE WHEN state<>$2 THEN now() ELSE state_changed_at END,version=version+CASE WHEN state<>$2 THEN 1 ELSE 0 END,updated_at=now() WHERE id=$1 RETURNING *', [order.id, waiting]))[0]!;
      if (queued.state !== order.state) await history(sql, c, queued, 'STATE_CHANGED', order, { automatic: true, note: 'En espera: no hay lavador o área libre' });
      return 'QUEUED';
    }
    const fewest = Math.min(...washers.map((w) => w.today));
    const candidates = washers.filter((w) => w.today === fewest);
    const washer = candidates[randomInt(candidates.length)]!, bay = bays[randomInt(bays.length)]!;
    const next = states.includes('ASSIGNED') && ['RECEIVED', 'WAITING'].includes(order.state) ? 'ASSIGNED' : order.state;
    const row = (await sql.query<Order>(
      `UPDATE wash_orders SET assigned_user_id=$2,bay_id=$3,bay=$4,state=$5,assignment_queued_at=NULL,version=version+1,updated_at=now(),
         state_changed_at=CASE WHEN state<>$5 THEN now() ELSE state_changed_at END WHERE id=$1 RETURNING *`,
      [order.id, washer.id, bay.id, bay.name, next]))[0]!;
    await history(sql, c, row, 'ASSIGNED', order, { automatic: true, assignedUserId: washer.id, bayId: bay.id, bay: bay.name, beforeUserId: order.assigned_user_id, beforeBayId: order.bay_id });
    return 'ASSIGNED';
  }
  /** Asigna, en orden de prioridad y llegada, las órdenes en cola de una sucursal mientras haya recursos. */
  async function processQueue(sql: Sql, c: Context, branchId: string) {
    const enabled = (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_features WHERE feature_key='auto_assign'"))[0]?.enabled ?? true;
    if (!enabled) return;
    const queued = await sql.query<{ id: string }>(
      `SELECT id FROM wash_orders WHERE branch_id=$1 AND assignment_queued_at IS NOT NULL AND assigned_user_id IS NULL
         AND state IN ('RECEIVED','WAITING') ORDER BY priority DESC,assignment_queued_at,id LIMIT 20`, [branchId]);
    for (const order of queued) if ((await autoAssign(sql, c, order.id)) === 'QUEUED') break;
  }
  async function autoAssignEnabled(sql: Sql, c: Context) {
    if (!c.license.entitled_modules.includes('employees')) return false;
    const module = (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_modules WHERE module_key='employees'"))[0]?.enabled;
    if (!module) return false;
    return (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_features WHERE feature_key='auto_assign'"))[0]?.enabled ?? true;
  }
  async function history(sql: Sql, c: Context, order: Order, event: string, previous: Order | null, details: Record<string, unknown> = {}) {
    const previousTime = previous ? (event === 'STATE_CHANGED' ? previous.state_changed_at : previous.updated_at) : new Date();
    await sql.query('INSERT INTO wash_order_history(id,tenant_id,order_id,branch_id,actor_id,event_type,previous_state,new_state,order_version,elapsed_seconds,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,GREATEST(0,floor(extract(epoch FROM (now()-$10::timestamptz))))::int,$11)', [randomUUID(), c.user.tenant_id, order.id, order.branch_id, c.user.id, event, previous?.state ?? null, order.state, order.version, new Date(previousTime).toISOString(), JSON.stringify(details)]);
    await audit(sql, c.user, 'order.' + event.toLowerCase(), order.id, { version: order.version, previousState: previous?.state ?? null, state: order.state, ...details });
  }
  app.get('/v1/customers', (request) => tenantAction(request, 'customers.read', false, async (sql) => {
    const q = pageSchema.extend({ search: z.string().trim().max(100).default('') }).strict().parse(request.query);
    const rows = await sql.query<{ id: string }>("SELECT id,name,phone,email,rnc,created_at FROM customers WHERE ($1::uuid IS NULL OR id>$1) AND ($2='' OR strpos(lower(coalesce(name,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(email,'')),lower($2))>0) ORDER BY id LIMIT $3", [q.after ?? null, q.search, q.limit + 1]);
    return page(rows, q.limit);
  }));
  app.post('/v1/customers', async (request, reply) => reply.code(201).send(await tenantAction(request, 'customers.write', true, async (sql, c) => {
    const b = z.object({ name: optionalLabel, phone: z.string().trim().min(5).max(30).nullable().default(null), email: z.email().max(254).transform((v) => v.toLowerCase()).nullable().default(null), rnc: z.string().regex(/^(\d{9}|\d{11})$/).nullable().default(null) }).strict().refine((v) => Object.values(v).some((value) => value !== null), 'Indica al menos un dato del cliente').parse(request.body);
    const row = (await sql.query('INSERT INTO customers(id,tenant_id,name,phone,email,rnc) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [randomUUID(), c.user.tenant_id, b.name, b.phone, b.email, b.rnc]))[0]!;
    await audit(sql, c.user, 'customer.created', row.id as string);
    return row;
  })));
  app.get('/v1/vehicles', (request) => tenantAction(request, 'customers.read', false, async (sql) => {
    const q = pageSchema.extend({ plate: plate.optional(), customerId: uuid.optional() }).strict().parse(request.query);
    return page(await sql.query<{ id: string }>('SELECT * FROM vehicles WHERE ($1::uuid IS NULL OR id>$1) AND ($2::text IS NULL OR plate=$2) AND ($3::uuid IS NULL OR customer_id=$3) ORDER BY id LIMIT $4', [q.after ?? null, q.plate ?? null, q.customerId ?? null, q.limit + 1]), q.limit);
  }));
  app.post('/v1/vehicles', async (request, reply) => reply.code(201).send(await tenantAction(request, 'customers.write', true, async (sql, c) => {
    const b = z.object({ customerId: uuid.nullable().default(null), plate: plate.nullable().default(null), category, make: optionalLabel, model: optionalLabel, color: optionalLabel, year: z.number().int().min(1900).max(new Date().getFullYear() + 2).nullable().default(null) }).strict().parse(request.body);
    if (b.customerId) requireValue((await sql.query('SELECT id FROM customers WHERE id=$1', [b.customerId]))[0]);
    const row = (await sql.query('INSERT INTO vehicles(id,tenant_id,customer_id,plate,category,make,model,color,year) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [randomUUID(), c.user.tenant_id, b.customerId, b.plate, b.category, b.make, b.model, b.color, b.year]))[0]!;
    await audit(sql, c.user, 'vehicle.created', row.id as string);
    return row;
  })));
  app.patch('/v1/vehicles/:id/contact', (request) => tenantAction(request, 'customers.write', true, async (sql, c) => {
    const vehicleId = uuid.parse((request.params as { id: string }).id), b = z.object({ customerId: uuid.nullable(), version: z.number().int().positive() }).strict().parse(request.body);
    const before = requireValue((await sql.query('SELECT customer_id,version FROM vehicles WHERE id=$1', [vehicleId]))[0]);
    if (b.customerId) requireValue((await sql.query('SELECT id FROM customers WHERE id=$1', [b.customerId]))[0]);
    const row = (await sql.query('UPDATE vehicles SET customer_id=$1,version=version+1 WHERE id=$2 AND version=$3 RETURNING *', [b.customerId, vehicleId, b.version]))[0];
    if (!row) throw new HttpError(409, 'STALE_VERSION', 'El vehículo cambió; vuelve a cargarlo');
    await audit(sql, c.user, 'vehicle.contact_changed', vehicleId, { beforeCustomerId: before.customer_id, afterCustomerId: b.customerId });
    return row;
  }));
  app.get('/v1/services', (request) => tenantAction(request, 'catalog.read', false, async (sql, c) => {
    const q = pageSchema.extend({ branchId: uuid.optional(), includeInactive: z.enum(['true','false']).default('false') }).strict().parse(request.query);
    if (q.branchId) await branch(sql, c, q.branchId);
    const rows = await sql.query<{ id: string }>("SELECT s.*,coalesce((SELECT jsonb_agg(jsonb_build_object('category',p.category,'amountMinor',p.amount_minor) ORDER BY p.category) FROM service_prices p WHERE p.service_id=s.id),'[]') AS prices FROM services s WHERE ($1::uuid IS NULL OR s.branch_id=$1) AND ($2::boolean OR s.active) AND ($3::uuid IS NULL OR s.id>$3) ORDER BY s.id LIMIT $4", [q.branchId ?? c.user.branch_id, q.includeInactive === 'true', q.after ?? null, q.limit + 1]);
    return page(rows, q.limit);
  }));
  async function savePrices(sql: Sql, c: Context, serviceId: string, rows: z.infer<typeof prices>) {
    await sql.query('DELETE FROM service_prices WHERE service_id=$1', [serviceId]);
    for (const p of rows) await sql.query('INSERT INTO service_prices(tenant_id,service_id,category,amount_minor) VALUES ($1,$2,$3,$4)', [c.user.tenant_id, serviceId, p.category, p.amountMinor]);
  }
  app.post('/v1/services', async (request, reply) => reply.code(201).send(await tenantAction(request, 'catalog.write', true, async (sql, c) => {
    const b = serviceSchema.parse(request.body); await branch(sql, c, b.branchId);
    const row = (await sql.query('INSERT INTO services(id,tenant_id,branch_id,name,description,duration_minutes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [randomUUID(), c.user.tenant_id, b.branchId, b.name, b.description, b.durationMinutes]))[0]!;
    await savePrices(sql, c, row.id as string, b.prices);
    await audit(sql, c.user, 'service.created', row.id as string);
    return { ...row, prices: b.prices };
  })));
  app.patch('/v1/services/:id', (request) => tenantAction(request, 'catalog.write', true, async (sql, c) => {
    const serviceId = uuid.parse((request.params as { id: string }).id), b = serviceSchema.omit({ branchId: true }).extend({ version: z.number().int().positive(), active: z.boolean() }).strict().parse(request.body);
    const before = requireValue((await sql.query<{ branch_id: string }>('SELECT * FROM services WHERE id=$1', [serviceId]))[0]);
    await branch(sql, c, before.branch_id);
    const previousPrices = await sql.query('SELECT category,amount_minor FROM service_prices WHERE service_id=$1', [serviceId]);
    const row = (await sql.query('UPDATE services SET name=$1,description=$2,duration_minutes=$3,active=$4,version=version+1 WHERE id=$5 AND version=$6 RETURNING *', [b.name, b.description, b.durationMinutes, b.active, serviceId, b.version]))[0];
    if (!row) throw new HttpError(409, 'STALE_VERSION', 'El servicio cambió; vuelve a cargarlo');
    await savePrices(sql, c, serviceId, b.prices);
    await audit(sql, c.user, 'service.updated', serviceId, { before: { ...before, prices: previousPrices }, after: { ...row, prices: b.prices } });
    return { ...row, prices: b.prices };
  }));
  app.post('/v1/orders/quote', (request) => tenantAction(request, 'catalog.read', false, async (sql, c) => {
    if (!c.permissions.includes('orders.prices')) throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para consultar importes');
    return quote(sql, c, quoteSchema.parse(request.body));
  }));
  app.get('/v1/operators', (request) => tenantAction(request, 'orders.assign', false, async (sql, c) => {
    const q = z.object({ branchId: uuid }).strict().parse(request.query); await branch(sql, c, q.branchId);
    const enabled = (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_modules WHERE module_key='employees'"))[0]?.enabled;
    if (!enabled || !c.license.entitled_modules.includes('employees')) return [];
    return sql.query('SELECT u.id,u.display_name,u.branch_id FROM auth_users u JOIN roles r ON r.id=u.role_id AND r.tenant_id=u.tenant_id WHERE u.tenant_id=$1 AND u.active AND u.support_admin_id IS NULL AND (u.branch_id IS NULL OR u.branch_id=$2) AND r.permissions ? $3 ORDER BY u.display_name,u.id LIMIT 500', [c.user.tenant_id, q.branchId, 'orders.transition']);
  }));
  app.post('/v1/orders', async (request, reply) => {
    let replayed = false;
    const result = await tenantAction(request, 'orders.create', true, async (sql, c) => {
      const b = orderSchema.parse(request.body), key = uuid.parse(request.headers['idempotency-key']);
      await branch(sql, c, b.branchId);
      const hash = createHash('sha256').update(JSON.stringify({ ...b, serviceIds: [...b.serviceIds].sort(), actorId: c.user.id })).digest('hex');
      const existing = (await sql.query<Order>('SELECT * FROM wash_orders WHERE idempotency_key=$1', [key]))[0];
      if (existing) {
        if (existing.request_hash !== hash) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'La clave ya corresponde a otra solicitud');
        replayed = true; return viewOrder(sql, c, await scopedOrder(sql, c, existing.id));
      }
      const quoted = await quote(sql, c, b);
      if (b.assignedUserId && !c.permissions.includes('orders.assign')) throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para asignar empleados');
      await assignee(sql, c, b.assignedUserId, b.branchId);
      const active = await sql.query("SELECT id FROM wash_orders WHERE vehicle_id=$1 AND state NOT IN ('DELIVERED','CANCELLED')", [b.vehicleId]);
      if (active.length) throw new HttpError(409, 'VEHICLE_ALREADY_ACTIVE', 'Este vehículo ya tiene una orden activa');
      const selectedBay = await selectBay(sql, b.branchId, { id: b.bayId, name: b.bay });
      const order = (await sql.query<Order>("INSERT INTO wash_orders(id,tenant_id,branch_id,vehicle_id,customer_id,assigned_user_id,state,bay,notes,priority,total_minor,idempotency_key,request_hash,bay_id) VALUES ($1,$2,$3,$4,$5,$6,'RECEIVED',$7,$8,$9,$10,$11,$12,$13) RETURNING *", [randomUUID(), c.user.tenant_id, b.branchId, b.vehicleId, quoted.customerId, b.assignedUserId, selectedBay.name, b.notes, b.priority, quoted.totalMinor, key, hash, selectedBay.id]))[0]!;
      for (const line of quoted.lines) await sql.query('INSERT INTO wash_order_lines(id,tenant_id,order_id,service_id,name,duration_minutes,amount_minor) VALUES ($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), c.user.tenant_id, order.id, line.id, line.name, line.duration_minutes, line.amount_minor]);
      await history(sql, c, order, 'CREATED', null);
      // Sin lavador ni área elegidos a mano: asignación automática (si está activa para la empresa).
      if (!b.assignedUserId && !b.bayId && !b.bay && await autoAssignEnabled(sql, c)) await autoAssign(sql, c, order.id);
      return viewOrder(sql, c, await scopedOrder(sql, c, order.id));
    });
    return reply.code(replayed ? 200 : 201).header('Idempotent-Replayed', String(replayed)).send(result);
  });
  async function listOrders(request: FastifyRequest, board: boolean) {
    return tenantAction(request, 'orders.read', false, async (sql, c) => {
      await requireFeature(sql, board ? 'kanban' : 'order_history');
      const q = pageSchema.extend({
        branchId: uuid.optional(), state: z.enum(washStates).optional(),
        sort: z.enum(['id', 'recent']).default('id'), plate: plate.optional(),
        fromDate: calendarDate.optional(), throughDate: calendarDate.optional(),
      }).strict().refine((v) => !v.fromDate || !v.throughDate || v.fromDate <= v.throughDate,
        'La fecha final debe ser igual o posterior a la inicial').parse(request.query);
      if (board && (q.after || q.sort !== 'id' || q.plate || q.fromDate || q.throughDate))
        throw new HttpError(400, 'BOARD_SNAPSHOT', 'Usa el historial de órdenes para buscar o recorrer páginas');
      if (q.branchId) await branch(sql, c, q.branchId);
      if (q.sort === 'recent' && q.after) {
        const marker = await scopedOrder(sql, c, q.after);
        if (q.branchId && marker.branch_id !== q.branchId)
          throw new HttpError(404, 'NOT_FOUND', 'Orden no disponible');
      }
      const values = [q.branchId ?? c.user.branch_id, canSeeAll(c), c.user.id, q.state ?? null,
        board, q.after ?? null, q.limit + 1, q.plate ?? null, q.fromDate ?? null, q.throughDate ?? null];
      const ordering = board ? 'o.priority DESC,o.created_at,o.id' : q.sort === 'recent' ? 'o.created_at DESC,o.id DESC' : 'o.id';
      // La fecha del cursor se compara dentro de PostgreSQL, sin perder microsegundos
      // al convertirla a Date de JavaScript. El ID desambigua recepciones simultáneas.
      const cursor = q.sort === 'recent'
        ? '(o.created_at,o.id)<(SELECT created_at,id FROM wash_orders WHERE id=$6)'
        : 'o.id>$6';
      const rows = await sql.query<Order>(`SELECT o.*,v.plate,v.category,v.make,v.model,v.color,u.display_name AS assigned_name
        FROM wash_orders o JOIN vehicles v ON v.id=o.vehicle_id AND v.tenant_id=o.tenant_id
        LEFT JOIN auth_users u ON u.id=o.assigned_user_id AND u.tenant_id=o.tenant_id
        WHERE ($1::uuid IS NULL OR o.branch_id=$1) AND ($2::boolean OR o.assigned_user_id=$3)
          AND ($4::text IS NULL OR o.state=$4) AND (NOT $5::boolean OR o.state NOT IN ('DELIVERED','CANCELLED'))
          AND ($6::uuid IS NULL OR ${cursor}) AND ($8::text IS NULL OR strpos(coalesce(v.plate,''),$8)>0)
          AND ($9::date IS NULL OR o.created_at>=($9::date::timestamp AT TIME ZONE (SELECT timezone FROM tenants)))
          AND ($10::date IS NULL OR o.created_at<(($10::date+1)::timestamp AT TIME ZONE (SELECT timezone FROM tenants)))
        ORDER BY ${ordering} LIMIT $7`, values);
      const result = page(await Promise.all(rows.map((row) => viewOrder(sql, c, row))), q.limit);
      if (!board) return result;
      const counts = await sql.query<{ state: WashState; count: number }>('SELECT state,count(*)::int AS count FROM wash_orders WHERE ($1::uuid IS NULL OR branch_id=$1) AND ($2::boolean OR assigned_user_id=$3) AND state NOT IN (\'DELIVERED\',\'CANCELLED\') GROUP BY state', values.slice(0, 3));
      return { ...result, nextCursor: null, counts: Object.fromEntries(washStates.filter((s) => !['DELIVERED','CANCELLED'].includes(s)).map((s) => [s, counts.find((r) => r.state === s)?.count ?? 0])), asOf: new Date().toISOString() };
    });
  }
  app.get('/v1/orders', (r, reply) => {
    reply.header('Cache-Control', 'no-store');
    return listOrders(r, false);
  });
  app.get('/v1/board', (r) => listOrders(r, true));
  app.get('/v1/orders/:id', (request) => tenantAction(request, 'orders.read', false, async (sql, c) => viewOrder(sql, c, await scopedOrder(sql, c, uuid.parse((request.params as { id: string }).id)))));
  app.get('/v1/orders/:id/history', (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return tenantAction(request, 'orders.read', false, async (sql, c) => {
      const order = await scopedOrder(sql, c, uuid.parse((request.params as { id: string }).id));
      return sql.query(`SELECT h.id,h.actor_id,u.display_name AS actor_name,h.event_type,h.previous_state,
        h.new_state,h.order_version,h.elapsed_seconds,h.details,h.occurred_at
        FROM wash_order_history h JOIN auth_users u ON u.id=h.actor_id AND u.tenant_id=h.tenant_id
        WHERE h.order_id=$1 ORDER BY h.order_version`, [order.id]);
    });
  });
  app.patch('/v1/orders/:id/state', (request) => tenantAction(request, 'orders.read', true, async (sql, c) => {
    const b = z.object({ state: z.enum(washStates), version: z.number().int().positive(), note: z.string().trim().max(1000).default('') }).strict().parse(request.body);
    const required = b.state === 'DELIVERED' ? 'orders.deliver' : b.state === 'CANCELLED' ? 'orders.cancel' : 'orders.transition';
    if (!c.permissions.includes(required)) throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para esta transición');
    const orderId = uuid.parse((request.params as { id: string }).id);
    await sql.query('SELECT id FROM wash_orders WHERE id=$1 FOR UPDATE', [orderId]);
    const before = await scopedOrder(sql, c, orderId);
    if (b.state === 'CANCELLED') {
      const paid = (await sql.query("SELECT coalesce(sum(p.amount_minor),0)::text AS amount FROM payment_receipts p JOIN internal_sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE s.order_id=$1 AND r.id IS NULL", [before.id]))[0]!;
      if (Number(paid.amount) > 0) throw new HttpError(409, 'REFUND_REQUIRED', 'Registra el reembolso antes de cancelar una orden con pagos');
    }
    if (before.version !== b.version) throw new HttpError(409, 'STALE_VERSION', 'La orden cambió; vuelve a cargarla');
    if (!canTransition(before.state, b.state, (await workflow(sql)).states)) throw new HttpError(409, 'INVALID_TRANSITION', 'Este cambio de estado no está permitido');
    if (b.state === 'ASSIGNED' && !before.assigned_user_id) throw new HttpError(409, 'ASSIGNEE_REQUIRED', 'Asigna un empleado primero');
    if (b.state === 'CANCELLED' && b.note.length < 5) throw new HttpError(400, 'REASON_REQUIRED', 'Explica el motivo de cancelación');
    const order = requireValue((await sql.query<Order>('UPDATE wash_orders SET state=$1,version=version+1,updated_at=now(),state_changed_at=now() WHERE id=$2 AND version=$3 RETURNING *', [b.state, before.id, b.version]))[0], 409, 'STALE_VERSION');
    await history(sql, c, order, 'STATE_CHANGED', before, { note: b.note });
    // Una orden lista, entregada o cancelada libera lavador y área: se asigna la siguiente en cola.
    if (!busyStates.includes(order.state) && busyStates.includes(before.state)) await processQueue(sql, c, order.branch_id);
    if (['DELIVERED', 'CANCELLED'].includes(order.state) && order.assignment_queued_at)
      await sql.query('UPDATE wash_orders SET assignment_queued_at=NULL WHERE id=$1', [order.id]);
    return viewOrder(sql, c, await scopedOrder(sql, c, order.id));
  }));
  app.patch('/v1/orders/:id/assignment', (request) => tenantAction(request, 'orders.assign', true, async (sql, c) => {
    const b = z.object({ assignedUserId: uuid.nullable(), bay: label.nullable().optional(), version: z.number().int().positive(), bayId: uuid.nullable().optional() }).strict().refine((v) => v.bay === undefined || v.bayId === undefined, 'Selecciona un área por ID o nombre, sin combinar ambos').parse(request.body);
    const before = await scopedOrder(sql, c, uuid.parse((request.params as { id: string }).id));
    if (['DELIVERED','CANCELLED'].includes(before.state)) throw new HttpError(409, 'ORDER_CLOSED', 'No se modifica una orden cerrada');
    if (before.version !== b.version) throw new HttpError(409, 'STALE_VERSION', 'La orden cambió; vuelve a cargarla');
    if (before.state === 'ASSIGNED' && !b.assignedUserId) throw new HttpError(409, 'ASSIGNEE_REQUIRED', 'No retires el empleado de una orden en estado asignado');
    if (b.assignedUserId !== before.assigned_user_id) await assignee(sql, c, b.assignedUserId, before.branch_id);
    const selectedBay = b.bayId === undefined && b.bay === undefined
      ? { id: before.bay_id, name: before.bay }
      : await selectBay(sql, before.branch_id, { id: b.bayId, name: b.bay }, before);
    const row = requireValue((await sql.query<Order>('UPDATE wash_orders SET assigned_user_id=$1,bay=$2,bay_id=$5,version=version+1,updated_at=now() WHERE id=$3 AND version=$4 RETURNING *', [b.assignedUserId, selectedBay.name, before.id, b.version, selectedBay.id]))[0], 409, 'STALE_VERSION');
    await history(sql, c, row, 'ASSIGNED', before, { beforeUserId: before.assigned_user_id, assignedUserId: b.assignedUserId, beforeBay: before.bay, bay: selectedBay.name, beforeBayId: before.bay_id, bayId: selectedBay.id });
    // Reasignación manual: sale de la cola; si liberó a alguien o un área, se atiende la cola.
    if (row.assigned_user_id && row.assignment_queued_at) await sql.query('UPDATE wash_orders SET assignment_queued_at=NULL WHERE id=$1', [row.id]);
    if (before.assigned_user_id !== row.assigned_user_id || before.bay_id !== row.bay_id) await processQueue(sql, c, row.branch_id);
    return viewOrder(sql, c, await scopedOrder(sql, c, row.id));
  }));
  app.get('/v1/workflow', (request) => tenantAction(request, 'orders.read', false, (sql) => workflow(sql)));
  app.patch('/v1/workflow', (request) => tenantAction(request, 'workflow.write', true, async (sql, c) => {
    const b = z.object({ version: z.number().int().positive(), states: z.array(z.enum(washStates)).min(5).max(washStates.length) }).strict().refine((v) => new Set(v.states).size === v.states.length && ['RECEIVED','READY','DELIVERED','CANCELLED'].every((s) => v.states.includes(s as WashState)) && workingStates.some((s) => v.states.includes(s)) && v.states.every((s, i) => i === 0 || defaultWorkflow.indexOf(s) > defaultWorkflow.indexOf(v.states[i - 1]!)), 'Conserva recepción, al menos una etapa de trabajo, listo, entregado y cancelado en su orden').parse(request.body);
    const before = await workflow(sql);
    if (before.version !== b.version) throw new HttpError(409, 'STALE_VERSION', 'El flujo cambió; vuelve a cargarlo');
    if ((await sql.query('SELECT id FROM wash_orders WHERE NOT(state=ANY($1::text[])) LIMIT 1', [b.states])).length) throw new HttpError(409, 'STATE_IN_USE', 'No retires un estado utilizado por órdenes existentes');
    const row = (await sql.query('INSERT INTO wash_workflows(tenant_id,states,version) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE SET states=EXCLUDED.states,version=EXCLUDED.version RETURNING states,version', [c.user.tenant_id, JSON.stringify(b.states), b.version + 1]))[0];
    await audit(sql, c.user, 'workflow.updated', c.user.tenant_id, { before, after: row });
    return row;
  }));
}
