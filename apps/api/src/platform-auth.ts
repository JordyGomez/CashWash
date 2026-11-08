import type { FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { User } from './context.js';
import type { Sql } from './database.js';
import { HttpError } from './errors.js';

export type CurrentUser = (request: FastifyRequest) => Promise<User>;

/** Toda ruta de plataforma valida en el servidor que la sesión pertenece a un superadmin. */
export function platformAdmin(currentUser: CurrentUser) {
  return async (request: FastifyRequest) => {
    const user = await currentUser(request);
    if (!user.platform_admin)
      throw new HttpError(403, 'PLATFORM_ADMIN_REQUIRED', 'Acceso exclusivo de LosYordis');
    return user;
  };
}

/** Registro append-only de acciones de plataforma (separado de la auditoría de cada empresa). */
export async function platformAudit(
  sql: Sql,
  actor: string | null,
  action: string,
  resource: string,
  details: Record<string, unknown> = {},
) {
  await sql.query(
    'INSERT INTO platform_audit_events(id,actor_id,action,resource_id,details) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), actor, action, resource, JSON.stringify(details)],
  );
}

/** Empresas visibles para tareas de plataforma, sin saltarse RLS: cada una se lee en su contexto. */
export async function tenantIds(sql: Sql) {
  return (await sql.query<{ tenant_id: string }>(
    'SELECT DISTINCT tenant_id FROM auth_users WHERE tenant_id IS NOT NULL ORDER BY tenant_id',
  )).map((row) => row.tenant_id);
}

export const reasonSchemaText = { min: 10, max: 500 } as const;
