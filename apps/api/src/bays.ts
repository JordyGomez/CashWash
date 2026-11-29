import { requireFeature } from './features.js';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Audit, TenantAction } from './context.js';
import type { Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';

export type Bay = Record<string, unknown> & {
  id: string; branch_id: string; name: string; capacity: number; active: boolean; version: number;
};
export async function selectBay(sql: Sql, branchId: string, selection: { id?: string | null; name?: string | null },
  current?: { id: string; bay_id: string | null; bay: string | null }) {
  if (!selection.id && !selection.name) return { id: null, name: null };
  const row = requireValue((await sql.query<Bay>(
    `SELECT * FROM wash_bays WHERE branch_id=$1 AND
      (($2::uuid IS NOT NULL AND id=$2) OR ($2::uuid IS NULL AND lower(name)=lower($3))) FOR UPDATE`,
    [branchId, selection.id ?? null, selection.name ?? null],
  ))[0]);
  const keeping = row.id === current?.bay_id;
  if (!row.active && !keeping)
    throw new HttpError(409, 'BAY_INACTIVE', 'Esta área está desactivada; elige otra');
  const occupied = (await sql.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM wash_orders WHERE bay_id=$1 AND state NOT IN ('DELIVERED','CANCELLED') AND ($2::uuid IS NULL OR id<>$2)",
    [row.id, current?.id ?? null],
  ))[0]!.count;
  if (occupied >= row.capacity) throw new HttpError(409, 'BAY_FULL', 'Esta área alcanzó su capacidad; elige otra o deja el vehículo sin área');
  return { id: row.id, name: keeping ? current!.bay : row.name };
}
export function registerBays(app: FastifyInstance, tenantAction: TenantAction, audit: Audit) {
  app.get('/v1/bays', (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return tenantAction(request, 'orders.read', false, async (sql, c) => {
      if (!c.permissions.some((p) => ['workflow.write', 'orders.create', 'orders.assign'].includes(p)))
        throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para consultar áreas de lavado');
      // Áreas desactivadas por LosYordis: la recepción simplemente no ofrece áreas.
      if ((await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_features WHERE feature_key='wash_areas'"))[0]?.enabled === false) return [];
      const q = z.object({
        branchId: z.uuid(), includeInactive: z.enum(['true', 'false']).default('false'),
        limit: z.coerce.number().int().min(1).max(500).default(100), after: z.uuid().optional(),
      }).strict().parse(request.query);
      if (c.user.branch_id && c.user.branch_id !== q.branchId) throw new HttpError(404, 'NOT_FOUND', 'Sucursal no disponible');
      requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [q.branchId]))[0]);
      const rows = await sql.query<Bay>(`SELECT b.*,(SELECT count(*)::int FROM wash_orders o
        WHERE o.bay_id=b.id AND o.state NOT IN ('DELIVERED','CANCELLED')) AS occupied
        FROM wash_bays b WHERE b.branch_id=$1 AND ($2::boolean OR b.active)
          AND ($3::uuid IS NULL OR b.id>$3) ORDER BY b.id LIMIT $4`,
        [q.branchId, q.includeInactive === 'true', q.after ?? null, q.limit + 1]);
      return { items: rows.slice(0, q.limit), hasMore: rows.length > q.limit,
        nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null };
    });
  });
  app.post('/v1/bays', async (request, reply) => {
    const result = await tenantAction(request, 'workflow.write', true, async (sql, c) => {
      await requireFeature(sql, 'wash_areas');
      const b = z.object({ branchId: z.uuid(), name: z.string().trim().min(1).max(120), capacity: z.number().int().min(1).max(1000).default(1) }).strict().parse(request.body);
      if (c.user.branch_id && c.user.branch_id !== b.branchId) throw new HttpError(404, 'NOT_FOUND', 'Sucursal no disponible');
      requireValue((await sql.query('SELECT id FROM branches WHERE id=$1 FOR UPDATE', [b.branchId]))[0]);
      const count = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM wash_bays WHERE branch_id=$1 AND active', [b.branchId]))[0]!.count;
      if (count >= 500) throw new HttpError(409, 'BAY_LIMIT', 'La sucursal alcanzó el límite de 500 áreas activas');
      const row = (await sql.query<Bay>('INSERT INTO wash_bays(id,tenant_id,branch_id,name,capacity) VALUES($1,$2,$3,$4,$5) RETURNING *', [randomUUID(), c.user.tenant_id, b.branchId, b.name, b.capacity]))[0]!;
      await audit(sql, c.user, 'bay.created', row.id, { after: row });
      return row;
    });
    return reply.header('Cache-Control', 'no-store').code(201).send(result);
  });
  app.patch('/v1/bays/:id', (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return tenantAction(request, 'workflow.write', true, async (sql, c) => {
      await requireFeature(sql, 'wash_areas');
      const id = z.uuid().parse((request.params as { id: string }).id);
      const b = z.object({ name: z.string().trim().min(1).max(120), capacity: z.number().int().min(1).max(1000), active: z.boolean(), version: z.number().int().positive() }).strict().parse(request.body);
      const before = requireValue((await sql.query<Bay>('SELECT * FROM wash_bays WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2) FOR UPDATE', [id, c.user.branch_id]))[0]);
      if (before.version !== b.version) throw new HttpError(409, 'STALE_VERSION', 'El área cambió; vuelve a cargarla');
      const occupied = (await sql.query<{ count: number }>("SELECT count(*)::int AS count FROM wash_orders WHERE bay_id=$1 AND state NOT IN ('DELIVERED','CANCELLED')", [id]))[0]!.count;
      if ((!b.active && occupied > 0) || b.capacity < occupied)
        throw new HttpError(409, 'BAY_IN_USE', 'Reasigna o finaliza las órdenes del área antes de desactivarla o reducir su capacidad');
      if (b.active && !before.active) {
        const count = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM wash_bays WHERE branch_id=$1 AND active', [before.branch_id]))[0]!.count;
        if (count >= 500) throw new HttpError(409, 'BAY_LIMIT', 'La sucursal alcanzó el límite de 500 áreas activas');
      }
      const row = (await sql.query<Bay>('UPDATE wash_bays SET name=$1,capacity=$2,active=$3,version=version+1 WHERE id=$4 RETURNING *', [b.name, b.capacity, b.active, id]))[0]!;
      await audit(sql, c.user, 'bay.updated', id, { before, after: row });
      return row;
    });
  });
}
