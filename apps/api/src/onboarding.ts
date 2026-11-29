import { assertStrongPassword } from './guard.js';
import { passwordPolicy } from '../../../packages/shared/src/passwords.js';
import { isPeriodic, renewDue } from './license-periods.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Sql } from './database.js';
import type { Audit, User } from './context.js';
import { HttpError, requireValue } from './errors.js';
import { founderEmails, licenseTerms, type LicenseTerms } from './access.js';
import { recordTermsAcceptance } from './terms.js';
import { branding } from '../../../packages/config/src/branding.js';
import { builtInRoles, moduleDefinitions } from '../../../packages/shared/src/modules.js';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  newToken,
  newTotpSecret,
  tokenHash,
  validTotpStep,
} from './security.js';

const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const credentials = z.object({ email, invitationCode: code }).strict();
type Invitation = Record<string, unknown> & {
  id: string;
  email: string;
  issued_by: string | null;
  license_terms: LicenseTerms | null;
  mfa_secret: string | null;
  challenge_hash: string | null;
  challenge_expires_at: Date | string | null;
};
const invalidInvitation = () =>
  new HttpError(
    403,
    'INVITATION_REQUIRED',
    'Se requiere una invitación vigente de LosYordis para este correo',
  );
export async function invitation(
  sql: Sql,
  purpose: string,
  address: string,
  token: string,
  lock = false,
) {
  const row = (
    await sql.query<Invitation>(
      `SELECT * FROM access_invitations WHERE purpose=$1 AND email=$2 AND token_hash=$3
     AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now()${lock ? ' FOR UPDATE' : ''}`,
      [purpose, address, tokenHash(token)],
    )
  )[0];
  if (!row) throw invalidInvitation();
  return row;
}
async function platformAudit(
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
export function registerOnboarding(
  app: FastifyInstance,
  db: Database,
  options: { mfaKey?: string },
  currentUser: (r: FastifyRequest) => Promise<User>,
  audit: Audit,
) {
  async function admin(request: FastifyRequest) {
    const user = await currentUser(request);
    if (!user.platform_admin)
      throw new HttpError(403, 'PLATFORM_ADMIN_REQUIRED', 'Acceso exclusivo de LosYordis');
    return user;
  }
  function invitationLimit(purpose: 'BUSINESS' | 'FOUNDER', timeWindow: string) {
    return {
      max: 5,
      timeWindow,
      hook: 'preHandler' as const,
      keyGenerator: async (request: FastifyRequest) => {
        const parsed = credentials.safeParse(
          request.body && typeof request.body === 'object'
            ? {
                email: (request.body as Record<string, unknown>).email,
                invitationCode: (request.body as Record<string, unknown>).invitationCode,
              }
            : null,
        );
        if (parsed.success) {
          const row = await db.tx(
            async (sql) =>
              (
                await sql.query(
                  'SELECT id FROM access_invitations WHERE purpose=$1 AND email=$2 AND token_hash=$3 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now()',
                  [purpose, parsed.data.email, tokenHash(parsed.data.invitationCode)],
                )
              )[0],
          );
          if (row) return 'invite:' + row.id;
        }
        return 'anonymous:' + request.ip;
      },
    };
  }
  app.post(
    '/v1/auth/register',
    { config: { rateLimit: invitationLimit('BUSINESS', '1 hour') } },
    async (request, reply) => {
      if (!request.body || typeof request.body !== 'object' || !('invitationCode' in request.body))
        throw invalidInvitation();
      const body = credentials
        .extend({
          password: z.string().min(passwordPolicy.min).max(passwordPolicy.max),
          businessName: z.string().trim().min(1).max(120),
          ownerName: z.string().trim().min(1).max(120),
          acceptTerms: z.literal(true).optional(),
        })
        .parse(request.body);
      if ((founderEmails as readonly string[]).includes(body.email)) throw invalidInvitation();
      assertStrongPassword(body.password, { email: body.email, names: [body.businessName, body.ownerName] });
      await db.tx((sql) => invitation(sql, 'BUSINESS', body.email, body.invitationCode));
      const encoded = await hashPassword(body.password),
        tenantId = randomUUID(),
        userId = randomUUID(),
        branchId = randomUUID();
      const result = await db.tx(async (sql) => {
        const invite = await invitation(sql, 'BUSINESS', body.email, body.invitationCode, true);
        const issuer = (
          await sql.query('SELECT id FROM auth_users WHERE id=$1 AND active AND platform_admin', [
            invite.issued_by,
          ])
        )[0];
        if (!issuer) throw invalidInvitation();
        const terms = licenseTerms.parse(invite.license_terms);
        // Los ciclos periódicos empiezan a consumir su período ahora, al activarse la empresa.
        const periodic = isPeriodic(terms.commercial.billingCycle);
        if (!periodic && Date.parse(terms.expiresAt!) <= Date.now()) throw invalidInvitation();
        await sql.query('INSERT INTO tenants(id,name,primary_color) VALUES ($1,$2,$3)', [
          tenantId,
          body.businessName,
          branding.primaryColor,
        ]);
        await sql.query('INSERT INTO branches(id,tenant_id,name) VALUES ($1,$2,$3)', [
          branchId,
          tenantId,
          'Principal',
        ]);
        const roles: Record<string, string> = {};
        for (const [name, grants] of Object.entries(builtInRoles)) {
          roles[name] = randomUUID();
          await sql.query(
            'INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)',
            [roles[name], tenantId, name, JSON.stringify(grants)],
          );
        }
        await sql.query(
          'INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES ($1,$2,$3,$4,$5,$6)',
          [userId, body.email, encoded, tenantId, roles.OWNER, body.ownerName],
        );
        const activated = (await sql.query<{ activated_at: Date; expires_at: Date }>(
          `INSERT INTO licenses(tenant_id,status,expires_at,max_branches,max_employees,entitled_modules,approved_at,
             approved_by,plan_name,billing_cycle,price_minor,currency,activated_at,renewal_mode,paid_through)
           SELECT $1,$2,v.expires,$4,$5,$6,now(),$7,$8,$9,$10,$11,now(),$12,v.expires
           FROM (SELECT COALESCE(license_period_end(now(),$9,1,(SELECT timezone FROM tenants)),$3::timestamptz) AS expires) v
           RETURNING activated_at,expires_at`,
          [
            tenantId,
            terms.status,
            periodic ? null : terms.expiresAt,
            terms.maxBranches,
            terms.maxEmployees,
            JSON.stringify([...new Set(terms.modules)]),
            invite.issued_by,
            terms.commercial.planName,
            terms.commercial.billingCycle,
            terms.commercial.priceMinor,
            terms.commercial.currency,
            terms.renewalMode,
          ],
        ))[0]!;
        for (const key of Object.keys(moduleDefinitions))
          await sql.query(
            'INSERT INTO tenant_modules(tenant_id,module_key,enabled) VALUES ($1,$2,$3)',
            [tenantId, key, key === 'operations' || key === 'employees'],
          );
        await sql.query('UPDATE access_invitations SET consumed_at=now() WHERE id=$1', [invite.id]);
        if (body.acceptTerms) await recordTermsAcceptance(sql, tenantId, userId, 'INVITATION');
        await audit(sql, { id: userId, tenant_id: tenantId }, 'tenant.registered', tenantId, {
          invitationId: invite.id,
        });
        await audit(
          sql,
          { id: invite.issued_by!, tenant_id: tenantId },
          'license.approved',
          tenantId,
          {
            invitationId: invite.id,
            terms,
            activatedAt: new Date(activated.activated_at).toISOString(),
            expiresAt: new Date(activated.expires_at).toISOString(),
          },
        );
        return { tenantId, userId, branchId };
      }, tenantId);
      return reply.header('Cache-Control', 'no-store').code(201).send(result);
    },
  );
  app.post('/v1/platform/invitations', async (request, reply) => {
    const user = await admin(request);
    const body = z
      .object({ email, license: licenseTerms, reason: z.string().trim().min(10).max(500) })
      .strict()
      .parse(request.body);
    if ((founderEmails as readonly string[]).includes(body.email))
      throw new HttpError(400, 'FOUNDER_EMAIL_RESERVED', 'Utiliza la activación de fundadores');
    // Un ciclo periódico no guarda fecha: vence un período después de que el dueño active la cuenta.
    const periodic = isPeriodic(body.license.commercial.billingCycle);
    if (!periodic && Date.parse(body.license.expiresAt!) <= Date.now())
      throw new HttpError(400, 'LICENSE_EXPIRED', 'El vencimiento debe ser futuro');
    const license = periodic ? { ...body.license, expiresAt: undefined } : body.license;
    const token = newToken(),
      id = randomUUID();
    const row = await db.tx(async (sql) => {
      const result = (
        await sql.query(
          "INSERT INTO access_invitations(id,purpose,email,token_hash,license_terms,issued_by,expires_at) VALUES($1,'BUSINESS',$2,$3,$4,$5,now()+interval '48 hours') RETURNING id,email,expires_at",
          [id, body.email, tokenHash(token), JSON.stringify(license), user.id],
        )
      )[0];
      await platformAudit(sql, user.id, 'invitation.issued', id, {
        email: body.email,
        license,
        reason: body.reason,
      });
      return result;
    });
    return reply
      .header('Cache-Control', 'no-store')
      .code(201)
      .send({ ...row, invitationCode: token });
  });
  app.get('/v1/platform/invitations', async (request, reply) => {
    await admin(request);
    return reply
      .header('Cache-Control', 'no-store')
      .send(
        await db.tx((sql) =>
          sql.query(
            "SELECT id,email,expires_at,consumed_at,revoked_at,created_at FROM access_invitations WHERE purpose='BUSINESS' ORDER BY created_at DESC,id LIMIT 100",
          ),
        ),
      );
  });
  app.post('/v1/platform/invitations/:id/revoke', async (request, reply) => {
    const user = await admin(request),
      id = z.uuid().parse((request.params as { id: string }).id);
    z.object({}).strict().parse(request.body);
    await db.tx(async (sql) => {
      requireValue(
        (
          await sql.query(
            "UPDATE access_invitations SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND purpose='BUSINESS' AND consumed_at IS NULL RETURNING id",
            [id],
          )
        )[0],
      );
      await platformAudit(sql, user.id, 'invitation.revoked', id);
    });
    return reply.code(204).send();
  });
  app.get('/v1/platform/tenants', async (request, reply) => {
    await admin(request);
    const query = z
      .object({
        cursor: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(50).default(25),
      })
      .strict()
      .parse(request.query);
    const ids = await db.tx((sql) =>
      sql.query<{ tenant_id: string }>(
        'SELECT DISTINCT tenant_id FROM auth_users WHERE tenant_id IS NOT NULL AND ($1::uuid IS NULL OR tenant_id>$1::uuid) ORDER BY tenant_id LIMIT $2',
        [query.cursor ?? null, query.limit + 1],
      ),
    );
    const items = [];
    for (const { tenant_id } of ids.slice(0, query.limit)) {
      const item = await db.tx(async (sql) => {
        const tenant = (
          await sql.query<{ id: string; name: string; created_at: string; deleted_at: string | null }>(
            'SELECT id,name,created_at,deleted_at FROM tenants',
          )
        )[0];
        await renewDue(sql, audit);
        const license = (await sql.query('SELECT * FROM licenses'))[0];
        return { ...tenant, license };
      }, tenant_id);
      if (item.id) items.push(item);
    }
    return reply.header('Cache-Control', 'no-store').send({
      items,
      hasMore: ids.length > query.limit,
      nextCursor: ids.length > query.limit ? ids[query.limit - 1]!.tenant_id : null,
    });
  });
  app.post(
    '/v1/auth/founder/start',
    { config: { rateLimit: invitationLimit('FOUNDER', '1 minute') } },
    async (request, reply) => {
      const body = credentials.parse(request.body);
      if (!(founderEmails as readonly string[]).includes(body.email)) throw invalidInvitation();
      const secret = newTotpSecret(),
        challenge = newToken(),
        encrypted = encryptSecret(secret, options.mfaKey);
      await db.tx(async (sql) => {
        const invite = await invitation(sql, 'FOUNDER', body.email, body.invitationCode, true);
        await sql.query(
          "UPDATE access_invitations SET mfa_secret=$1,challenge_hash=$2,challenge_expires_at=now()+interval '10 minutes' WHERE id=$3",
          [encrypted, tokenHash(challenge), invite.id],
        );
      });
      return reply.header('Cache-Control', 'no-store').send({ secret, challenge });
    },
  );
  app.post(
    '/v1/auth/founder/complete',
    { config: { rateLimit: invitationLimit('FOUNDER', '1 minute') } },
    async (request, reply) => {
      const body = credentials
        .extend({
          challenge: code,
          password: z.string().min(passwordPolicy.platformMin).max(passwordPolicy.max),
          code: z.string().regex(/^\d{6}$/),
        })
        .parse(request.body);
      if (!(founderEmails as readonly string[]).includes(body.email)) throw invalidInvitation();
      assertStrongPassword(body.password, { email: body.email });
      await db.tx((sql) => invitation(sql, 'FOUNDER', body.email, body.invitationCode));
      const encoded = await hashPassword(body.password),
        session = newToken(),
        userId = randomUUID();
      await db.tx(async (sql) => {
        const invite = await invitation(sql, 'FOUNDER', body.email, body.invitationCode, true);
        if (
          !invite.mfa_secret ||
          invite.challenge_hash !== tokenHash(body.challenge) ||
          !invite.challenge_expires_at ||
          new Date(invite.challenge_expires_at).getTime() <= Date.now()
        )
          throw invalidInvitation();
        const step = validTotpStep(decryptSecret(invite.mfa_secret, options.mfaKey), body.code, -1);
        if (step === null)
          throw new HttpError(401, 'INVALID_MFA', 'Revisa el código del autenticador');
        await sql.query(
          'INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret,mfa_last_step,must_change_password) VALUES($1,$2,$3,$2,true,$4,$5,false)',
          [userId, body.email, encoded, invite.mfa_secret, step],
        );
        await sql.query(
          "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
          [tokenHash(session), userId],
        );
        await sql.query(
          'UPDATE access_invitations SET consumed_at=now(),mfa_secret=NULL,challenge_hash=NULL,challenge_expires_at=NULL WHERE id=$1',
          [invite.id],
        );
        await platformAudit(sql, userId, 'founder.activated', invite.id);
      });
      return reply
        .header('Cache-Control', 'no-store')
        .send({ token: session, mustChangePassword: false });
    },
  );
}
