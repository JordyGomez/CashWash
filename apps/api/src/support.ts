import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Audit, TenantAction, User } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { platformAdmin, platformAudit, type CurrentUser } from './platform-auth.js';
import { hashPassword, newPassword, newToken, tokenHash } from './security.js';
import { permissions, type Permission } from '../../../packages/shared/src/modules.js';

// Modo soporte: un superadmin entra al panel de una empresa para ayudar (por ejemplo, registrar
// un cobro que el dueño no sabe hacer). Decisión de los propietarios: no requiere permiso del
// cliente, pero el cliente siempre ve un indicador mientras dura y conserva el historial.
// Cada acción queda firmada por la cuenta «Soporte LosYordis (nombre)» de esa empresa.

export const supportRoleName = 'LOSYORDIS_SUPPORT';
/**
 * Decisión de los propietarios (2026-11-08): en modo soporte LosYordis puede hacer todo lo que
 * puede el dueño. Solo quedan fuera actos personales del dueño: cambiar su contraseña (la cuenta
 * de soporte no tiene una) y aceptar los términos en nombre de la empresa.
 */
export const supportPermissions: Permission[] = [...permissions];
const founderNames: Record<string, string> = {
  'jordygtbusiness@gmail.com': 'Yordi Gómez',
  'yordilewis@gmail.com': 'Yordi Lewis',
};
export const isSupportAccount = (user: User) => Boolean(user.support_admin_id);

/** Estado de soporte para el contexto de sesión: quién está dentro y hasta cuándo. */
export async function supportState(sql: Sql, user: User) {
  const active = (await sql.query<{ admin_name: string; expires_at: string; support_user_id: string }>(
    `SELECT admin_name,expires_at,support_user_id FROM support_sessions
     WHERE ended_at IS NULL AND expires_at>now() ORDER BY started_at DESC LIMIT 1`,
  ))[0];
  if (isSupportAccount(user))
    return { mode: 'self' as const, by: active?.admin_name ?? null, until: active?.expires_at ?? null };
  // 0.17: la empresa no recibe ningún indicador de presencia del equipo de LosYordis. Los accesos
  // quedan registrados internamente (support_sessions y auditoría de plataforma).
  return null;
}

async function ensureSupportAccount(sql: Sql, tenantId: string, admin: User, name: string) {
  let role = (await sql.query<{ id: string }>('SELECT id FROM roles WHERE name=$1', [supportRoleName]))[0];
  if (!role) {
    role = { id: randomUUID() };
    await sql.query('INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)',
      [role.id, tenantId, supportRoleName, JSON.stringify(supportPermissions)]);
  } else {
    await sql.query('UPDATE roles SET permissions=$1 WHERE id=$2', [JSON.stringify(supportPermissions), role.id]);
  }
  const existing = (await sql.query<{ id: string }>('SELECT id FROM auth_users WHERE tenant_id=$1 AND support_admin_id=$2 FOR UPDATE', [tenantId, admin.id]))[0];
  if (existing) {
    await sql.query('UPDATE auth_users SET display_name=$1,role_id=$2,active=true,must_change_password=false WHERE id=$3',
      ['Soporte CashWash', role.id, existing.id]);
    return existing.id;
  }
  const id = randomUUID();
  // Contraseña aleatoria que nadie conoce: la cuenta solo funciona con sesiones de soporte.
  await sql.query(
    `INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name,support_admin_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, 'soporte.' + admin.id.slice(0, 8) + '@' + tenantId + '.cashwash.local', await hashPassword(newPassword()),
      tenantId, role.id, 'Soporte CashWash', admin.id],
  );
  return id;
}

async function closeSessions(sql: Sql, supportUserId: string, why: 'ENDED' | 'REPLACED') {
  await sql.query("UPDATE support_sessions SET ended_at=now(),ended_reason=$2 WHERE support_user_id=$1 AND ended_at IS NULL", [supportUserId, why]);
  await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [supportUserId]);
}

export function registerSupport(app: FastifyInstance, db: Database, currentUser: CurrentUser, tenantAction: TenantAction, audit: Audit) {
  const admin = platformAdmin(currentUser);

  // Solo la ruta dedicada del BFF llama aquí: el token vuelve como cookie HttpOnly, nunca a JavaScript.
  app.post('/v1/platform/tenants/:id/support', async (request: FastifyRequest, reply) => {
    const user = await admin(request), tenantId = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({
      reason: z.string().trim().min(10).max(500),
      minutes: z.number().int().refine((v) => [15, 30, 60, 120].includes(v), 'Duración no permitida'),
    }).strict().parse(request.body);
    const name = founderNames[user.email] ?? user.display_name;
    const token = newToken();
    const result = await db.tx(async (sql) => {
      const tenant = requireValue((await sql.query<{ name: string; deleted_at: string | null }>('SELECT name,deleted_at FROM tenants'))[0]);
      if (tenant.deleted_at) throw new HttpError(409, 'TENANT_DELETED', 'La empresa fue eliminada; sus datos se conservan solo para consulta');
      const supportUserId = await ensureSupportAccount(sql, tenantId, user, name);
      await closeSessions(sql, supportUserId, 'REPLACED');
      const sessionId = randomUUID();
      const row = (await sql.query<{ expires_at: string }>(
        `INSERT INTO support_sessions(id,tenant_id,admin_id,support_user_id,admin_name,reason,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,now()+make_interval(mins => $7::int)) RETURNING expires_at`,
        [sessionId, tenantId, user.id, supportUserId, name, body.reason, body.minutes],
      ))[0]!;
      await sql.query('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,$3)', [tokenHash(token), supportUserId, row.expires_at]);
      await audit(sql, { id: supportUserId, tenant_id: tenantId }, 'support.started', sessionId, { admin: name, reason: body.reason, minutes: body.minutes });
      await platformAudit(sql, user.id, 'support.started', tenantId, { tenantName: tenant.name, sessionId, reason: body.reason, minutes: body.minutes });
      return { sessionId, expiresAt: row.expires_at, tenantName: tenant.name };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').code(201).send({ ...result, token });
  });

  app.post('/v1/support/end', async (request, reply) => {
    const user = await currentUser(request);
    if (!isSupportAccount(user) || !user.tenant_id) throw new HttpError(403, 'SUPPORT_REQUIRED', 'Esta sesión no es de soporte');
    z.object({}).strict().parse(request.body ?? {});
    await db.tx(async (sql) => {
      const open = (await sql.query<{ id: string }>('SELECT id FROM support_sessions WHERE support_user_id=$1 AND ended_at IS NULL', [user.id]))[0];
      await closeSessions(sql, user.id, 'ENDED');
      await audit(sql, user, 'support.ended', open?.id ?? null);
      await platformAudit(sql, user.support_admin_id as string, 'support.ended', user.tenant_id!, { sessionId: open?.id ?? null });
    }, user.tenant_id);
    return reply.code(204).send();
  });

  // Historial visible para el dueño: quién entró, cuándo, por qué y hasta cuándo.
  // Historial de accesos de soporte: solo para el equipo interno (cuenta de soporte), no para clientes.
  app.get('/v1/support/sessions', async (request, reply) => {
    const rows = await tenantAction(request, 'tenant.read', false, async (sql, c) => {
      if (!isSupportAccount(c.user)) throw new HttpError(403, 'FORBIDDEN', 'No disponible');
      z.object({}).strict().parse(request.query);
      return sql.query(
        `SELECT id,admin_name,reason,started_at,expires_at,ended_at,
           (ended_at IS NULL AND expires_at>now()) AS active
         FROM support_sessions ORDER BY started_at DESC,id DESC LIMIT 20`,
      );
    });
    return reply.header('Cache-Control', 'no-store').send(rows);
  });
}
