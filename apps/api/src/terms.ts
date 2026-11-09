import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CurrentUser } from './platform-auth.js';
import type { Context, TenantAction, User } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError } from './errors.js';
import { termsVersion } from '../../../packages/shared/src/legal.js';
import { latestRelease, newerThan, releases } from '../../../packages/shared/src/release-notes.js';

export type AcceptanceContext = 'SIGNUP' | 'INVITATION' | 'OWNER_ACCESS' | 'IN_APP';
/** Registra que una persona aceptó la versión vigente de los términos (idempotente). */
export async function recordTermsAcceptance(sql: Sql, tenantId: string, userId: string, context: AcceptanceContext) {
  await sql.query(
    `INSERT INTO terms_acceptances(id,tenant_id,user_id,version,context) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id,user_id,version) DO NOTHING`,
    [randomUUID(), tenantId, userId, termsVersion, context],
  );
}

/** Para el contexto de sesión: si el propietario debe aceptar y qué novedades le faltan ver. */
export async function termsAndNotes(sql: Sql, c: Context) {
  const support = Boolean(c.user.support_admin_id);
  let termsPending: { version: string } | null = null;
  if (!support && c.permissions.includes('tenant.write')) {
    const accepted = (await sql.query('SELECT 1 FROM terms_acceptances WHERE user_id=$1 AND version=$2', [c.user.id, termsVersion])).length > 0;
    if (!accepted) termsPending = { version: termsVersion };
  }
  const seen = c.user.release_notes_seen as string | null | undefined;
  if (support) return { termsPending, releaseNotes: [] };
  if (!seen) {
    // Cuenta nueva: empieza al día, sin novedades acumuladas.
    await sql.query('UPDATE auth_users SET release_notes_seen=$1 WHERE id=$2', [latestRelease, c.user.id]);
    return { termsPending, releaseNotes: [] };
  }
  const owner = c.permissions.includes('tenant.write');
  const releaseNotes = releases
    .filter((r) => newerThan(r.version, seen))
    .map((r) => ({ ...r, items: r.items.filter((i) => i.audience === 'all' || owner) }))
    .filter((r) => r.items.length > 0);
  return { termsPending, releaseNotes };
}

export function registerTerms(app: FastifyInstance, db: Database, currentUser: CurrentUser, tenantAction: TenantAction) {
  app.post('/v1/terms/accept', async (request, reply) => {
    await tenantAction(request, 'tenant.read', false, async (sql, c) => {
      const body = z.object({ version: z.string().max(20) }).strict().parse(request.body);
      if (c.user.support_admin_id) throw new HttpError(403, 'SUPPORT_ACCOUNT', 'Solo la empresa puede aceptar sus términos');
      if (body.version !== termsVersion) throw new HttpError(409, 'TERMS_OUTDATED', 'Los términos cambiaron; vuelve a cargarlos');
      await recordTermsAcceptance(sql, c.user.tenant_id!, c.user.id, 'IN_APP');
    });
    return reply.code(204).send();
  });
  app.post('/v1/release-notes/seen', async (request, reply) => {
    const user: User = await currentUser(request);
    const body = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).strict().parse(request.body);
    if (!releases.some((r) => r.version === body.version)) throw new HttpError(400, 'UNKNOWN_RELEASE', 'Versión desconocida');
    // Nunca retrocede: marcar una versión vieja no vuelve a mostrar las novedades.
    await db.tx((sql) => sql.query(
      `UPDATE auth_users SET release_notes_seen=$1 WHERE id=$2 AND (release_notes_seen IS NULL OR
         string_to_array(release_notes_seen,'.')::int[] < string_to_array($1,'.')::int[])`,
      [body.version, user.id],
    ));
    return reply.code(204).send();
  });
}
