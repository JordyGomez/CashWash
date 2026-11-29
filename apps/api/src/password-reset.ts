import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import type { EmailProvider } from './email.js';
import { passwordResetEmail } from './email.js';
import { HttpError } from './errors.js';
import { hashPassword, newToken, tokenHash } from './security.js';
import { assertStrongPassword, lockedFor, recordFailure, securityEvent, throttleKey, tooManyAttempts } from './guard.js';
import { passwordPolicy } from '../../../packages/shared/src/passwords.js';

// «Olvidé mi contraseña». Enlace con token de 256 bits, guardado solo como hash, de un solo uso
// y válido 30 minutos. La respuesta es idéntica exista o no la cuenta. Al restablecer se cierran
// todas las sesiones. Las cuentas de superadmin (con segundo factor) se recuperan con el otro
// fundador o el aprovisionamiento, no por correo; los identificadores internos de empleados no
// reciben correo: su acceso lo restablece el dueño o LosYordis.
const minutes = 30;
const generic = { message: 'Si el correo pertenece a una cuenta de CashWash, enviamos un enlace para restablecer la contraseña. Revisa tu bandeja de entrada y la de spam.' };

export function registerPasswordReset(app: FastifyInstance, db: Database, deps: { email: EmailProvider; appOrigin: string }) {
  app.post('/v1/auth/password-reset/request', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { email } = z.object({ email: z.email().max(254).transform((v) => v.toLowerCase()) }).strict().parse(request.body);
    // 3 solicitudes por correo y 10 por IP cada 15 minutos (sin revelar si la cuenta existe).
    const rules = [
      { key: throttleKey('rst', email), threshold: 3, baseSeconds: 900, maxSeconds: 3600 },
      { key: throttleKey('ip', 'reset|' + request.ip), threshold: 10, baseSeconds: 900, maxSeconds: 3600 },
    ];
    const waiting = await db.tx((sql) => lockedFor(sql, rules));
    if (waiting > 0) throw tooManyAttempts(waiting);
    await db.tx((sql) => recordFailure(sql, rules));
    const token = newToken();
    const user = await db.tx(async (sql) => {
      const row = (await sql.query<{ id: string; display_name: string; tenant_id: string | null }>(
        `SELECT id,display_name,tenant_id FROM auth_users WHERE email=$1 AND active AND NOT platform_admin AND support_admin_id IS NULL
           AND email NOT LIKE '%.cashwash.local' AND email NOT LIKE '%@cashwash.invalid'`, [email]))[0];
      if (!row) return null;
      // Un enlace nuevo invalida los anteriores.
      await sql.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [row.id]);
      await sql.query('INSERT INTO password_resets(id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+make_interval(mins => $4))',
        [randomUUID(), row.id, tokenHash(token), minutes]);
      return row;
    });
    if (user) {
      // Enlace al origen fijo de CashWash, nunca a un dominio tomado de la petición.
      const message = passwordResetEmail({ name: user.display_name, link: deps.appOrigin + '/?restablecer=' + token, minutes });
      const sent = deps.email.configured
        ? await deps.email.send({ to: email, ...message, idempotencyKey: 'cashwash-reset-' + tokenHash(token).slice(0, 32) })
        : { ok: false as const, error: 'EMAIL_PROVIDER_NOT_CONFIGURED' };
      await securityEvent(db, null, { event: 'auth.password_reset_requested', outcome: sent.ok ? 'SUCCEEDED' : 'FAILED', userId: user.id, tenantId: user.tenant_id, request, details: sent.ok ? {} : { error: 'error' in sent ? sent.error : 'SEND_FAILED' } });
    }
    return reply.code(202).header('Cache-Control', 'no-store').send(generic);
  });

  app.post('/v1/auth/password-reset/complete', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const body = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), newPassword: z.string().min(passwordPolicy.min).max(passwordPolicy.max) }).strict().parse(request.body);
    const rules = [{ key: throttleKey('ip', 'reset-complete|' + request.ip), threshold: 10, baseSeconds: 900, maxSeconds: 3600 }];
    const waiting = await db.tx((sql) => lockedFor(sql, rules));
    if (waiting > 0) throw tooManyAttempts(waiting);
    const invalid = new HttpError(400, 'RESET_LINK_INVALID', 'El enlace no es válido, ya se usó o venció. Pide uno nuevo desde «¿Olvidaste tu contraseña?».');
    const found = await db.tx(async (sql) => (await sql.query<{ id: string; user_id: string; email: string; display_name: string; tenant_id: string | null }>(
      `SELECT r.id,r.user_id,u.email,u.display_name,u.tenant_id FROM password_resets r JOIN auth_users u ON u.id=r.user_id
       WHERE r.token_hash=$1 AND r.used_at IS NULL AND r.expires_at>now() AND u.active`, [tokenHash(body.token)]))[0]);
    if (!found) {
      await db.tx((sql) => recordFailure(sql, rules));
      throw invalid;
    }
    assertStrongPassword(body.newPassword, { email: found.email, names: [found.display_name] });
    const encoded = await hashPassword(body.newPassword);
    await db.tx(async (sql) => {
      // Un solo uso, incluso con dos peticiones simultáneas: solo una marca el enlace.
      const claimed = await sql.query('UPDATE password_resets SET used_at=now() WHERE id=$1 AND used_at IS NULL AND expires_at>now() RETURNING id', [found.id]);
      if (!claimed.length) throw invalid;
      await sql.query('UPDATE auth_users SET password_hash=$1,must_change_password=false WHERE id=$2', [encoded, found.user_id]);
      await sql.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [found.user_id]);
      await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [found.user_id]);
    });
    if (found.tenant_id)
      await db.tx((sql) => sql.query('INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES ($1,$2,$3,$4,$5,$6)',
        [randomUUID(), found.tenant_id, found.user_id, 'user.password_reset_by_email', found.user_id, '{}']), found.tenant_id);
    await securityEvent(db, null, { event: 'auth.password_reset_completed', outcome: 'SUCCEEDED', userId: found.user_id, tenantId: found.tenant_id, request });
    return reply.code(204).header('Cache-Control', 'no-store').send();
  });
}
