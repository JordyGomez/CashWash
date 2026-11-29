import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import type { Database, Sql } from './database.js';
import type { Context } from './context.js';
import type { CurrentUser } from './platform-auth.js';
import { platformAdmin, platformAudit, tenantDirectory } from './platform-auth.js';
import { HttpError, requireValue } from './errors.js';
import { isSupportAccount } from './support.js';

// Solicitudes de las empresas a LosYordis: usuarios nuevos, recuperación de acceso, permisos,
// suspensiones y reactivaciones. La empresa solo ve las suyas (RLS); el superadmin ve la cola.
// Un historial append-only registra cada cambio de estado y quién lo hizo.
type TenantAction = <T>(request: FastifyRequest, permission: 'tenant.write' | 'employees.read' | null, write: boolean, work: (sql: Sql, context: Context) => Promise<T>) => Promise<T>;
export const requestKinds = ['NEW_USER', 'ACCESS_RECOVERY', 'PERMISSION_CHANGE', 'SUSPEND_USER', 'REACTIVATE_USER', 'OTHER'] as const;
export const requestStatuses = ['PENDING', 'IN_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED'] as const;
const open = ['PENDING', 'IN_REVIEW', 'NEEDS_INFO', 'APPROVED'];
// Transiciones válidas del superadmin; NEEDS_INFO vuelve a PENDING cuando la empresa responde.
const transitions: Record<string, string[]> = {
  PENDING: ['IN_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED'],
  IN_REVIEW: ['NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED'],
  NEEDS_INFO: ['IN_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED'],
  APPROVED: ['COMPLETED', 'REJECTED'],
  REJECTED: [], COMPLETED: [],
};
const columns = `r.id,r.kind,r.description,r.details,r.status,r.created_at,r.updated_at,r.version,
  q.display_name AS requester_name,a.display_name AS admin_name`;

async function events(sql: Sql, id: string) {
  return sql.query(`SELECT e.id,e.status,e.note,e.created_at,u.display_name AS actor_name,u.platform_admin AS by_support
    FROM support_request_events e JOIN auth_users u ON u.id=e.actor_id WHERE e.request_id=$1 ORDER BY e.created_at,e.id`, [id]);
}

export function registerSupportRequests(app: FastifyInstance, db: Database, currentUser: CurrentUser, tenantAction: TenantAction) {
  const admin = platformAdmin(currentUser);
  const body = z.object({
    kind: z.enum(requestKinds),
    description: z.string().trim().min(10).max(2000),
    // Datos útiles para soporte (nombre de la persona, sucursal, rol deseado); nunca contraseñas.
    details: z.object({
      personName: z.string().trim().min(1).max(120).optional(),
      branchId: z.uuid().optional(),
      roleName: z.string().trim().min(1).max(60).optional(),
      userId: z.uuid().optional(),
    }).strict().default({}),
  }).strict();

  // Empresa: quien administra el negocio (tenant.write) crea y consulta sus solicitudes.
  app.post('/v1/support/requests', async (request, reply) => {
    const result = await tenantAction(request, 'tenant.write', false, async (sql, c) => {
      if (isSupportAccount(c.user)) throw new HttpError(403, 'SUPPORT_ACCOUNT', 'La cuenta de soporte no crea solicitudes');
      const b = body.parse(request.body);
      if (b.details.branchId) requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [b.details.branchId]))[0], 400, 'INVALID_BRANCH');
      if (b.details.userId) requireValue((await sql.query('SELECT id FROM auth_users WHERE id=$1 AND tenant_id=$2', [b.details.userId, c.user.tenant_id]))[0], 400, 'INVALID_USER');
      const openCount = (await sql.query<{ n: number }>("SELECT count(*)::int AS n FROM support_requests WHERE status = ANY($1::text[])", [open]))[0]!.n;
      if (openCount >= 20) throw new HttpError(429, 'TOO_MANY_REQUESTS', 'Tienes muchas solicitudes abiertas. Espera a que respondamos las actuales.');
      // La misma solicitud abierta no se duplica (índice único parcial por huella).
      const fingerprint = createHash('sha256').update(JSON.stringify([b.kind, b.description.toLowerCase().replace(/\s+/g, ' '), b.details])).digest('hex');
      const id = randomUUID();
      const inserted = await sql.query(
        `INSERT INTO support_requests(id,tenant_id,requester_id,kind,description,details,fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id,fingerprint) WHERE status IN ('PENDING','IN_REVIEW','NEEDS_INFO','APPROVED') DO NOTHING RETURNING id`,
        [id, c.user.tenant_id, c.user.id, b.kind, b.description, JSON.stringify(b.details), fingerprint]);
      if (!inserted.length) throw new HttpError(409, 'DUPLICATE_REQUEST', 'Ya enviaste esta misma solicitud y sigue abierta.');
      await sql.query('INSERT INTO support_request_events(id,tenant_id,request_id,actor_id,status,note) VALUES ($1,$2,$3,$4,$5,$6)',
        [randomUUID(), c.user.tenant_id, id, c.user.id, 'PENDING', 'Solicitud creada']);
      return (await sql.query(`SELECT ${columns} FROM support_requests r JOIN auth_users q ON q.id=r.requester_id LEFT JOIN auth_users a ON a.id=r.assigned_admin_id WHERE r.id=$1`, [id]))[0];
    });
    return reply.code(201).header('Cache-Control', 'no-store').send(result);
  });
  app.get('/v1/support/requests', (request, reply) => tenantAction(request, 'tenant.write', false, async (sql) => {
    z.object({}).strict().parse(request.query);
    const rows = await sql.query<{ id: string }>(`SELECT ${columns} FROM support_requests r JOIN auth_users q ON q.id=r.requester_id
      LEFT JOIN auth_users a ON a.id=r.assigned_admin_id ORDER BY r.created_at DESC LIMIT 50`);
    const items = [];
    for (const row of rows) items.push({ ...row, events: await events(sql, row.id) });
    reply.header('Cache-Control', 'no-store');
    return { items };
  }));
  // Responder cuando soporte pide información: vuelve a la cola.
  app.post('/v1/support/requests/:id/reply', (request, reply) => tenantAction(request, 'tenant.write', false, async (sql, c) => {
    const id = z.uuid().parse((request.params as { id: string }).id);
    const { note } = z.object({ note: z.string().trim().min(2).max(2000) }).strict().parse(request.body);
    const row = requireValue((await sql.query<{ status: string; version: number }>('SELECT status,version FROM support_requests WHERE id=$1 FOR UPDATE', [id]))[0]);
    if (row.status !== 'NEEDS_INFO') throw new HttpError(409, 'NOT_WAITING_INFO', 'Esta solicitud no está esperando información');
    await sql.query("UPDATE support_requests SET status='PENDING',version=version+1,updated_at=now() WHERE id=$1", [id]);
    await sql.query('INSERT INTO support_request_events(id,tenant_id,request_id,actor_id,status,note) VALUES ($1,$2,$3,$4,$5,$6)',
      [randomUUID(), c.user.tenant_id, id, c.user.id, 'PENDING', note]);
    reply.header('Cache-Control', 'no-store');
    return { ok: true };
  }));

  // Superadmin: cola de todas las empresas.
  app.get('/v1/platform/support-requests', async (request, reply) => {
    await admin(request);
    const q = z.object({ status: z.enum(requestStatuses).optional(), open: z.enum(['true', 'false']).optional() }).strict().parse(request.query);
    const rows = await db.tx((sql) => sql.query<{ tenant_id: string }>(
      `SELECT ${columns},r.tenant_id FROM support_requests r
       JOIN auth_users q ON q.id=r.requester_id LEFT JOIN auth_users a ON a.id=r.assigned_admin_id
       WHERE ($1::text IS NULL OR r.status=$1) AND ($2::boolean IS NULL OR (r.status = ANY($3::text[])) = $2)
       ORDER BY (r.status = ANY($3::text[])) DESC, r.created_at LIMIT 100`,
      [q.status ?? null, q.open === undefined ? null : q.open === 'true', open]));
    const names = await tenantDirectory(db, rows.map((r) => r.tenant_id));
    return reply.header('Cache-Control', 'no-store').send({ items: rows.map((r) => ({ ...r, tenant_name: names.get(r.tenant_id)?.name ?? null })) });
  });
  app.get('/v1/platform/support-requests/:id', async (request, reply) => {
    await admin(request);
    const id = z.uuid().parse((request.params as { id: string }).id);
    const result = await db.tx(async (sql) => {
      const row = requireValue((await sql.query<{ id: string; tenant_id: string }>(`SELECT ${columns},r.tenant_id FROM support_requests r
        JOIN auth_users q ON q.id=r.requester_id LEFT JOIN auth_users a ON a.id=r.assigned_admin_id WHERE r.id=$1`, [id]))[0]);
      return { ...row, events: await events(sql, id) };
    });
    (result as Record<string, unknown>).tenant_name = (await tenantDirectory(db, [result.tenant_id])).get(result.tenant_id)?.name ?? null;
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.patch('/v1/platform/support-requests/:id', async (request, reply) => {
    const user = await admin(request);
    const id = z.uuid().parse((request.params as { id: string }).id);
    const b = z.object({ version: z.number().int().positive(), status: z.enum(requestStatuses), note: z.string().trim().max(2000).default('') }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const row = requireValue((await sql.query<{ status: string; version: number; tenant_id: string }>('SELECT status,version,tenant_id FROM support_requests WHERE id=$1 FOR UPDATE', [id]))[0]);
      if (row.version !== b.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona actualizó esta solicitud; vuelve a abrirla.');
      if (!transitions[row.status]!.includes(b.status)) throw new HttpError(409, 'INVALID_TRANSITION', 'Ese cambio de estado no es válido');
      if (['NEEDS_INFO', 'REJECTED'].includes(b.status) && b.note.length < 5)
        throw new HttpError(400, 'NOTE_REQUIRED', 'Explica a la empresa qué necesitas o por qué se rechaza');
      await sql.query('UPDATE support_requests SET status=$1,assigned_admin_id=$2,version=version+1,updated_at=now() WHERE id=$3', [b.status, user.id, id]);
      await sql.query('INSERT INTO support_request_events(id,tenant_id,request_id,actor_id,status,note) VALUES ($1,$2,$3,$4,$5,$6)',
        [randomUUID(), row.tenant_id, id, user.id, b.status, b.note]);
      await platformAudit(sql, user.id, 'support_request.updated', id, { from: row.status, to: b.status, tenantId: row.tenant_id });
      return { id, status: b.status, version: row.version + 1 };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
