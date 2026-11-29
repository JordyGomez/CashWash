import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Database, Sql } from './database.js';
import type { CurrentUser } from './platform-auth.js';
import { platformAdmin, platformAudit, tenantDirectory } from './platform-auth.js';
import { HttpError, requireValue } from './errors.js';
import { hashPassword, newPassword } from './security.js';
import { supportRoleName } from './support.js';

// Usuarios de las empresas gestionados SOLO por superadmin: crear, suspender, reactivar, cambiar
// rol o sucursal, restablecer el acceso y crear un usuario de reemplazo. Nunca crea otra empresa
// ni duplica datos: el usuario nuevo pertenece a la misma empresa y ve su mismo historial.
// Cada acción queda en la auditoría de la empresa y en la de plataforma.
type Target = { id: string; role_name: string; active: boolean; platform_admin: boolean; support_admin_id: string | null; email: string };

export function registerPlatformUsers(app: FastifyInstance, db: Database, currentUser: CurrentUser) {
  const admin = platformAdmin(currentUser);
  const tenantOf = (request: FastifyRequest) => z.uuid().parse((request.params as { id: string }).id);
  const reason = z.string().trim().min(10).max(500);
  const requestId = z.uuid().optional();

  async function record(sql: Sql, actorId: string, tenantId: string, action: string, userId: string, details: Record<string, unknown>) {
    await sql.query('INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES ($1,$2,$3,$4,$5,$6)',
      [randomUUID(), tenantId, actorId, action, userId, JSON.stringify(details)]);
    await platformAudit(sql, actorId, 'tenant_' + action, tenantId, { ...details, userId });
  }
  /** Cierra la solicitud de soporte que originó la acción (si se indicó y sigue abierta). */
  async function completeRequest(sql: Sql, actorId: string, tenantId: string, id: string | undefined, note: string) {
    if (!id) return;
    const row = (await sql.query<{ status: string }>('SELECT status FROM support_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, tenantId]))[0];
    if (!row || ['COMPLETED', 'REJECTED'].includes(row.status)) return;
    await sql.query("UPDATE support_requests SET status='COMPLETED',assigned_admin_id=$1,version=version+1,updated_at=now() WHERE id=$2", [actorId, id]);
    await sql.query('INSERT INTO support_request_events(id,tenant_id,request_id,actor_id,status,note) VALUES ($1,$2,$3,$4,$5,$6)',
      [randomUUID(), tenantId, id, actorId, 'COMPLETED', note]);
  }
  async function target(sql: Sql, tenantId: string, userId: string) {
    const row = requireValue((await sql.query<Target>(
      `SELECT u.id,u.active,u.platform_admin,u.support_admin_id,u.email,r.name AS role_name FROM auth_users u
       JOIN roles r ON r.id=u.role_id AND r.tenant_id=u.tenant_id WHERE u.id=$1 AND u.tenant_id=$2 FOR UPDATE OF u`, [userId, tenantId]))[0]);
    if (row.platform_admin || row.support_admin_id) throw new HttpError(403, 'PROTECTED_ACCOUNT', 'Esta cuenta no se gestiona desde aquí');
    return row;
  }
  async function role(sql: Sql, roleId: string) {
    const row = requireValue((await sql.query<{ id: string; name: string }>('SELECT id,name FROM roles WHERE id=$1', [roleId]))[0], 400, 'INVALID_ROLE');
    if (row.name === supportRoleName) throw new HttpError(400, 'INVALID_ROLE', 'Rol reservado');
    return row;
  }

  // Búsqueda global (solo superadmin): empresas por nombre o RNC y personas por nombre o correo.
  app.get('/v1/platform/search', async (request, reply) => {
    await admin(request);
    const { q } = z.object({ q: z.string().trim().min(2).max(80) }).strict().parse(request.query);
    const like = '%' + q.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const needle = q.toLowerCase();
    const directory = await tenantDirectory(db);
    const tenants = [...directory.values()]
      .filter((t) => [t.name, t.rnc ?? '', t.legal_name ?? ''].some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 10);
    const users = await db.tx((sql) => sql.query<{ tenant_id: string }>(`SELECT u.id,u.display_name,u.email,u.active,u.tenant_id FROM auth_users u
        WHERE u.tenant_id IS NOT NULL AND u.support_admin_id IS NULL AND u.email NOT LIKE '%@cashwash.invalid'
          AND (lower(u.display_name) LIKE $1 OR lower(u.email) LIKE $1) ORDER BY u.display_name LIMIT 10`, [like]));
    const result = { tenants, users: users.map((u) => ({ ...u, tenant_name: directory.get(u.tenant_id)?.name ?? null })) };
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.get('/v1/platform/tenants/:id/users', async (request, reply) => {
    await admin(request);
    const tenantId = tenantOf(request);
    const result = await db.tx(async (sql) => ({
      users: await sql.query(`SELECT u.id,u.email,u.display_name,u.branch_id,u.role_id,r.name AS role_name,u.active,u.must_change_password
        FROM auth_users u JOIN roles r ON r.id=u.role_id AND r.tenant_id=u.tenant_id
        WHERE u.tenant_id=$1 AND u.support_admin_id IS NULL ORDER BY (r.name='OWNER') DESC,u.display_name`, [tenantId]),
      roles: await sql.query('SELECT id,name,system_role FROM roles WHERE name<>$1 ORDER BY name', [supportRoleName]),
      branches: await sql.query('SELECT id,name FROM branches ORDER BY created_at,id'),
      history: await sql.query(`SELECT e.id,e.action,e.resource_id,e.details,e.created_at,u.display_name AS actor_name FROM audit_events e
        LEFT JOIN auth_users u ON u.id=e.actor_id WHERE e.action LIKE 'user.%' OR e.action LIKE 'employee.%' ORDER BY e.created_at DESC LIMIT 30`),
    }), tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  // Crear usuario (también el de reemplazo de un dueño). Contraseña temporal mostrada una vez.
  app.post('/v1/platform/tenants/:id/users', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const b = z.object({
      name: z.string().trim().min(1).max(120),
      email: z.email().max(254).transform((v) => v.toLowerCase()).optional(),
      roleId: z.uuid(), branchId: z.uuid().nullable().default(null),
      replaceUserId: z.uuid().optional(), reason, requestId,
    }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const tenant = requireValue((await sql.query<{ deleted_at: string | null }>('SELECT deleted_at FROM tenants'))[0]);
      if (tenant.deleted_at) throw new HttpError(409, 'TENANT_DELETED', 'La empresa fue eliminada');
      const r = await role(sql, b.roleId);
      if (b.branchId) requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [b.branchId]))[0], 400, 'INVALID_BRANCH');
      if (r.name !== 'OWNER' && !b.branchId && (await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM branches'))[0]!.n > 1)
        throw new HttpError(400, 'BRANCH_REQUIRED', 'Indica la sucursal de esta persona');
      const license = requireValue((await sql.query<{ max_employees: number }>('SELECT max_employees FROM licenses FOR UPDATE'))[0]);
      const active = (await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM auth_users WHERE tenant_id=$1 AND active AND support_admin_id IS NULL', [tenantId]))[0]!.n;
      const replaced = b.replaceUserId ? await target(sql, tenantId, b.replaceUserId) : null;
      if (active - (replaced?.active ? 1 : 0) >= license.max_employees)
        throw new HttpError(403, 'EMPLOYEE_LIMIT', 'La empresa alcanzó el límite de personas de su licencia');
      const id = randomUUID(), temporary = newPassword();
      const login = b.email ?? 'empleado.' + id.slice(0, 8) + '@' + tenantId + '.cashwash.local';
      if ((await sql.query('SELECT id FROM auth_users WHERE email=$1', [login])).length)
        throw new HttpError(409, 'EMAIL_IN_USE', 'Ese correo ya tiene una cuenta en CashWash');
      await sql.query('INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,branch_id,display_name,must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)',
        [id, login, await hashPassword(temporary), tenantId, r.id, r.name === 'OWNER' ? null : b.branchId, b.name]);
      if (replaced) {
        // El acceso anterior se desactiva; sus datos e historial permanecen intactos.
        await sql.query('UPDATE auth_users SET active=false WHERE id=$1', [replaced.id]);
        await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [replaced.id]);
      }
      await record(sql, user.id, tenantId, replaced ? 'user.replaced' : 'user.created', id,
        { reason: b.reason, role: r.name, branchId: b.branchId, replacedUserId: replaced?.id ?? null, requestId: b.requestId ?? null });
      await completeRequest(sql, user.id, tenantId, b.requestId, 'Usuario creado por LosYordis.');
      return { id, login, temporaryPassword: temporary, mustChangePassword: true,
        notice: 'Entrega estas credenciales por un canal seguro. La persona deberá cambiar la contraseña al entrar; no volverá a mostrarse.' };
    }, tenantId);
    return reply.code(201).header('Cache-Control', 'no-store').send(result);
  });

  // Suspender, reactivar o cambiar rol/sucursal.
  app.patch('/v1/platform/tenants/:id/users/:userId', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const userId = z.uuid().parse((request.params as { userId: string }).userId);
    const b = z.object({ active: z.boolean().optional(), roleId: z.uuid().optional(), branchId: z.uuid().nullable().optional(), reason, requestId })
      .strict().refine((v) => v.active !== undefined || v.roleId !== undefined || v.branchId !== undefined, 'Indica qué cambiar').parse(request.body);
    const result = await db.tx(async (sql) => {
      const before = await target(sql, tenantId, userId);
      const r = b.roleId ? await role(sql, b.roleId) : null;
      if (b.branchId) requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [b.branchId]))[0], 400, 'INVALID_BRANCH');
      if (b.active === false && before.role_name === 'OWNER') {
        const owners = (await sql.query<{ n: number }>("SELECT count(*)::int AS n FROM auth_users u JOIN roles r ON r.id=u.role_id WHERE u.tenant_id=$1 AND u.active AND r.name='OWNER'", [tenantId]))[0]!.n;
        if (owners <= 1) throw new HttpError(409, 'LAST_OWNER', 'Es el único dueño activo: crea primero un usuario de reemplazo');
      }
      if (b.active === true && !before.active) {
        const license = requireValue((await sql.query<{ max_employees: number }>('SELECT max_employees FROM licenses FOR UPDATE'))[0]);
        const active = (await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM auth_users WHERE tenant_id=$1 AND active AND support_admin_id IS NULL', [tenantId]))[0]!.n;
        if (active >= license.max_employees) throw new HttpError(403, 'EMPLOYEE_LIMIT', 'La empresa alcanzó el límite de personas de su licencia');
      }
      await sql.query('UPDATE auth_users SET active=coalesce($1,active),role_id=coalesce($2,role_id),branch_id=CASE WHEN $4 THEN $3::uuid ELSE branch_id END WHERE id=$5',
        [b.active ?? null, r?.id ?? null, b.branchId ?? null, b.branchId !== undefined, userId]);
      // Suspender o cambiar permisos invalida las sesiones abiertas de inmediato.
      if (b.active === false || r) await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
      const action = b.active === false ? 'user.suspended' : b.active === true ? 'user.reactivated' : 'user.role_changed';
      await record(sql, user.id, tenantId, action, userId, { reason: b.reason, beforeRole: before.role_name, role: r?.name ?? before.role_name, branchId: b.branchId, requestId: b.requestId ?? null });
      await completeRequest(sql, user.id, tenantId, b.requestId, 'Cambio aplicado por LosYordis.');
      return { id: userId, action };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  // Recuperación por soporte: contraseña temporal + cambio obligatorio + cierre de sesiones.
  app.post('/v1/platform/tenants/:id/users/:userId/reset', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const userId = z.uuid().parse((request.params as { userId: string }).userId);
    const b = z.object({ reason, requestId }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const before = await target(sql, tenantId, userId);
      if (!before.active) throw new HttpError(409, 'USER_SUSPENDED', 'Reactiva la cuenta antes de restablecer su acceso');
      const temporary = newPassword();
      await sql.query('UPDATE auth_users SET password_hash=$1,must_change_password=true WHERE id=$2', [await hashPassword(temporary), userId]);
      await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
      await sql.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [userId]);
      await record(sql, user.id, tenantId, 'user.access_reset', userId, { reason: b.reason, requestId: b.requestId ?? null });
      await completeRequest(sql, user.id, tenantId, b.requestId, 'Acceso restablecido por LosYordis.');
      return { id: userId, login: before.email, temporaryPassword: temporary, mustChangePassword: true };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
