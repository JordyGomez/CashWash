import { applyStarterTemplate } from './starter-template.js';
import { assertStrongPassword } from './guard.js';
import { passwordPolicy } from '../../../packages/shared/src/passwords.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Audit } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { founderEmails } from './access.js';
import { invitation } from './onboarding.js';
import { recordTermsAcceptance } from './terms.js';
import { platformAdmin, platformAudit, type CurrentUser } from './platform-auth.js';
import { hashPassword, newPassword, newToken, tokenHash } from './security.js';
import { branding } from '../../../packages/config/src/branding.js';
import { builtInRoles, moduleDefinitions } from '../../../packages/shared/src/modules.js';

const email = z.email().max(254).transform((v) => v.toLowerCase());
const name = z.string().trim().min(1).max(120);
const password = z.string().min(passwordPolicy.min).max(passwordPolicy.max);
const rnc = z.string().regex(/^(\d{9}|\d{11})$/);
const phone = z.string().trim().regex(/^[0-9+() -]{7,20}$/);
const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const reason = z.string().trim().min(10).max(500);
// Tope global de autorregistros por hora. La web llega a la API desde un BFF que comparte
// IP, así que el límite por IP de Fastify es casi global; este segundo tope protege la base.
const selfSignupHourlyCap = 30;

type Provision = {
  tenantId: string; businessName: string; legalName?: string | null; rnc?: string | null; phone?: string | null;
  source: 'SELF_SERVICE' | 'PLATFORM'; branchName?: string;
  ownerId: string; ownerEmail: string; ownerName: string; passwordHash: string; ownerActive: boolean;
};
/**
 * Crea empresa, sucursal principal, roles de sistema, propietario, módulos y una licencia
 * PENDING_APPROVAL sin aprobación: no concede escrituras ni prueba gratis automática.
 * Debe ejecutarse dentro de una transacción con el contexto RLS de la nueva empresa.
 */
async function provisionTenant(sql: Sql, p: Provision) {
  const branchId = randomUUID();
  await sql.query(
    'INSERT INTO tenants(id,name,legal_name,rnc,primary_color,registration_source,contact_phone) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [p.tenantId, p.businessName, p.legalName ?? null, p.rnc ?? null, branding.primaryColor, p.source, p.phone ?? null],
  );
  await sql.query('INSERT INTO branches(id,tenant_id,name) VALUES ($1,$2,$3)', [branchId, p.tenantId, p.branchName ?? 'Principal']);
  const roles: Record<string, string> = {};
  for (const [role, grants] of Object.entries(builtInRoles)) {
    roles[role] = randomUUID();
    await sql.query('INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)',
      [roles[role], p.tenantId, role, JSON.stringify(grants)]);
  }
  await sql.query(
    'INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name,active) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [p.ownerId, p.ownerEmail, p.passwordHash, p.tenantId, roles.OWNER, p.ownerName, p.ownerActive],
  );
  await sql.query(
    `INSERT INTO licenses(tenant_id,status,expires_at,max_branches,max_employees,entitled_modules)
     VALUES ($1,'PENDING_APPROVAL',now(),1,5,'["operations"]')`,
    [p.tenantId],
  );
  for (const key of Object.keys(moduleDefinitions))
    await sql.query('INSERT INTO tenant_modules(tenant_id,module_key,enabled) VALUES ($1,$2,$3)',
      [p.tenantId, key, key === 'operations' || key === 'employees']);
  // Empresa lista para usar: servicios con precios sugeridos y áreas de lavado.
  await applyStarterTemplate(sql, p.tenantId, branchId);
  return { branchId };
}
async function issueOwnerAccess(sql: Sql, input: { tenantId: string; userId: string; email: string; issuedBy: string }) {
  // Solo un código vigente por propietario: emitir otro revoca el anterior.
  await sql.query(
    "UPDATE access_invitations SET revoked_at=now() WHERE purpose='OWNER_ACCESS' AND user_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL",
    [input.userId],
  );
  const token = newToken(), id = randomUUID();
  const row = (await sql.query<{ expires_at: string }>(
    `INSERT INTO access_invitations(id,purpose,email,token_hash,issued_by,expires_at,tenant_id,user_id)
     VALUES ($1,'OWNER_ACCESS',$2,$3,$4,now()+interval '48 hours',$5,$6) RETURNING expires_at`,
    [id, input.email, tokenHash(token), input.issuedBy, input.tenantId, input.userId],
  ))[0]!;
  return { invitationId: id, accessCode: token, expiresAt: row.expires_at };
}
const reserved = (address: string) => (founderEmails as readonly string[]).includes(address);

export function registerRegistration(app: FastifyInstance, db: Database, currentUser: CurrentUser, audit: Audit) {
  const admin = platformAdmin(currentUser);

  // A. Autorregistro: la empresa queda creada y su licencia pendiente de aprobación.
  app.post('/v1/auth/signup', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => {
    const body = z.object({
      businessName: name, ownerName: name, email, password,
      phone: phone.optional(), rnc: rnc.optional(), acceptTerms: z.literal(true).optional(),
    }).strict().parse(request.body);
    if (reserved(body.email)) throw new HttpError(409, 'SIGNUP_UNAVAILABLE', 'No se pudo crear la cuenta con ese correo');
    assertStrongPassword(body.password, { email: body.email, names: [body.businessName, body.ownerName] });
    const passwordHash = await hashPassword(body.password), tenantId = randomUUID(), ownerId = randomUUID();
    await db.tx(async (sql) => {
      const recent = (await sql.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM platform_audit_events WHERE action='tenant.self_registered' AND created_at>now()-interval '1 hour'",
      ))[0]!.count;
      if (recent >= selfSignupHourlyCap)
        throw new HttpError(429, 'SIGNUP_BUSY', 'Recibimos muchas solicitudes. Inténtalo de nuevo en unos minutos.');
      if ((await sql.query('SELECT id FROM auth_users WHERE email=$1', [body.email])).length)
        throw new HttpError(409, 'SIGNUP_UNAVAILABLE', 'No se pudo crear la cuenta con ese correo');
      await provisionTenant(sql, {
        tenantId, businessName: body.businessName, rnc: body.rnc, phone: body.phone, source: 'SELF_SERVICE',
        ownerId, ownerEmail: body.email, ownerName: body.ownerName, passwordHash, ownerActive: true,
      });
      if (body.acceptTerms) await recordTermsAcceptance(sql, tenantId, ownerId, 'SIGNUP');
      await audit(sql, { id: ownerId, tenant_id: tenantId }, 'tenant.self_registered', tenantId);
      await platformAudit(sql, null, 'tenant.self_registered', tenantId, { businessName: body.businessName });
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').code(201).send({ tenantId, licenseStatus: 'PENDING_APPROVAL' });
  });

  // B. Creación por LosYordis: el propietario recibe un código privado de un solo uso
  // para elegir su contraseña. La licencia se asigna después (prueba o contrato).
  app.post('/v1/platform/tenants', async (request, reply) => {
    const user = await admin(request);
    const body = z.object({
      businessName: name, legalName: name.optional(), rnc: rnc.optional(), phone: phone.optional(),
      branchName: name.optional(), ownerName: name, ownerEmail: email, reason,
    }).strict().parse(request.body);
    if (reserved(body.ownerEmail)) throw new HttpError(400, 'FOUNDER_EMAIL_RESERVED', 'Ese correo pertenece a un fundador');
    // Contraseña aleatoria que nadie conoce: la cuenta queda inactiva hasta que el dueño la active.
    const passwordHash = await hashPassword(newPassword()), tenantId = randomUUID(), ownerId = randomUUID();
    const access = await db.tx(async (sql) => {
      if ((await sql.query('SELECT id FROM auth_users WHERE email=$1', [body.ownerEmail])).length)
        throw new HttpError(409, 'EMAIL_IN_USE', 'Ya existe una cuenta con ese correo');
      await provisionTenant(sql, {
        tenantId, businessName: body.businessName, legalName: body.legalName, rnc: body.rnc, phone: body.phone,
        branchName: body.branchName, source: 'PLATFORM', ownerId, ownerEmail: body.ownerEmail,
        ownerName: body.ownerName, passwordHash, ownerActive: false,
      });
      const issued = await issueOwnerAccess(sql, { tenantId, userId: ownerId, email: body.ownerEmail, issuedBy: user.id });
      await audit(sql, { id: user.id, tenant_id: tenantId }, 'tenant.created_by_platform', tenantId, { reason: body.reason });
      await platformAudit(sql, user.id, 'tenant.created_for_client', tenantId, {
        businessName: body.businessName, ownerEmail: body.ownerEmail, reason: body.reason, invitationId: issued.invitationId,
      });
      return issued;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').code(201).send({
      tenantId, ownerEmail: body.ownerEmail, accessCode: access.accessCode, expiresAt: access.expiresAt,
    });
  });

  app.post('/v1/platform/tenants/:id/owner-access', async (request, reply) => {
    const user = await admin(request), tenantId = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({ reason }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      if ((await sql.query('SELECT 1 FROM tenants WHERE deleted_at IS NOT NULL')).length)
        throw new HttpError(409, 'TENANT_DELETED', 'La empresa fue eliminada; sus datos se conservan solo para consulta');
      const owner = requireValue((await sql.query<{ id: string; email: string; active: boolean }>(
        "SELECT u.id,u.email,u.active FROM auth_users u JOIN roles r ON r.id=u.role_id WHERE u.tenant_id=$1 AND r.name='OWNER' ORDER BY u.id LIMIT 1 FOR UPDATE OF u",
        [tenantId],
      ))[0]);
      // Un código nuevo nunca sustituye la contraseña de un dueño ya activo: eso sería una
      // recuperación de cuenta sin verificar identidad. Solo aplica a accesos aún no activados.
      if (owner.active) throw new HttpError(409, 'OWNER_ALREADY_ACTIVE', 'El propietario ya activó su acceso');
      const issued = await issueOwnerAccess(sql, { tenantId, userId: owner.id, email: owner.email, issuedBy: user.id });
      await platformAudit(sql, user.id, 'owner_access.reissued', tenantId, { reason: body.reason, invitationId: issued.invitationId });
      return { ownerEmail: owner.email, accessCode: issued.accessCode, expiresAt: issued.expiresAt };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').code(201).send(result);
  });

  const credentials = z.object({ email, invitationCode: code, password, acceptTerms: z.literal(true).optional() }).strict();
  app.post('/v1/auth/owner-access', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes', hook: 'preHandler', keyGenerator: async (request: FastifyRequest) => {
      const parsed = credentials.safeParse(request.body);
      if (parsed.success) {
        const row = await db.tx(async (sql) => (await sql.query(
          "SELECT id FROM access_invitations WHERE purpose='OWNER_ACCESS' AND email=$1 AND token_hash=$2 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now()",
          [parsed.data.email, tokenHash(parsed.data.invitationCode)],
        ))[0]);
        if (row) return 'owner-access:' + row.id;
      }
      return 'anonymous:' + request.ip;
    } } },
  }, async (request, reply) => {
    const body = credentials.parse(request.body);
    assertStrongPassword(body.password, { email: body.email });
    const pending = await db.tx((sql) => invitation(sql, 'OWNER_ACCESS', body.email, body.invitationCode));
    const passwordHash = await hashPassword(body.password);
    const tenantId = pending.tenant_id as string;
    await db.tx(async (sql) => {
      const invite = await invitation(sql, 'OWNER_ACCESS', body.email, body.invitationCode, true);
      const issuer = (await sql.query('SELECT id FROM auth_users WHERE id=$1 AND active AND platform_admin', [invite.issued_by]))[0];
      const owner = (await sql.query<{ id: string }>(
        'SELECT id FROM auth_users WHERE id=$1 AND tenant_id=$2 AND email=$3 AND NOT active FOR UPDATE', [invite.user_id, tenantId, body.email],
      ))[0];
      const archived = (await sql.query('SELECT 1 FROM tenants WHERE deleted_at IS NOT NULL')).length > 0;
      if (!issuer || !owner || archived) throw new HttpError(403, 'INVITATION_REQUIRED', 'Se requiere una invitación vigente de LosYordis para este correo');
      await sql.query('UPDATE auth_users SET password_hash=$1,active=true,must_change_password=false WHERE id=$2', [passwordHash, owner.id]);
      await sql.query('UPDATE access_invitations SET consumed_at=now() WHERE id=$1', [invite.id]);
      if (body.acceptTerms) await recordTermsAcceptance(sql, tenantId, owner.id, 'OWNER_ACCESS');
      await audit(sql, { id: owner.id, tenant_id: tenantId }, 'owner.access_activated', owner.id, { invitationId: invite.id });
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').code(201).send({ tenantId });
  });

  // Rechazar un registro sin aprobar: cancela la licencia, desactiva sus cuentas y libera el
  // correo para un alta legítima. No borra la empresa ni su auditoría.
  app.post('/v1/platform/tenants/:id/reject', async (request, reply) => {
    const user = await admin(request), tenantId = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({ version: z.number().int().positive(), reason }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const license = requireValue((await sql.query<{ version: number; status: string; approved_at: string | null }>('SELECT * FROM licenses FOR UPDATE'))[0]);
      if (license.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó la licencia. Vuelve a abrirla.');
      if (license.approved_at || license.status !== 'PENDING_APPROVAL')
        throw new HttpError(409, 'NOT_PENDING', 'Solo se rechazan registros pendientes de aprobación');
      const users = await sql.query<{ id: string; email: string }>('SELECT id,email FROM auth_users WHERE tenant_id=$1 FOR UPDATE', [tenantId]);
      for (const account of users) {
        await sql.query("UPDATE auth_users SET active=false,email=$1 WHERE id=$2",
          ['rechazado.' + account.id + '@cashwash.invalid', account.id]);
        await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [account.id]);
      }
      await sql.query("UPDATE access_invitations SET revoked_at=now() WHERE tenant_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL", [tenantId]);
      const after = (await sql.query("UPDATE licenses SET status='CANCELLED',updated_at=now(),version=version+1 RETURNING *"))[0];
      await audit(sql, { id: user.id, tenant_id: tenantId }, 'license.updated', tenantId, { reason: 'Registro rechazado: ' + body.reason, before: license, after });
      await platformAudit(sql, user.id, 'tenant.registration_rejected', tenantId, { reason: body.reason, emails: users.map((u) => u.email) });
      return after;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.get('/v1/platform/tenants/:id/overview', async (request, reply) => {
    await admin(request);
    const tenantId = z.uuid().parse((request.params as { id: string }).id);
    const result = await db.tx(async (sql) => {
      const tenant = requireValue((await sql.query(
        'SELECT id,name,legal_name,rnc,contact_phone,registration_source,currency,timezone,created_at,deleted_at FROM tenants',
      ))[0]);
      const license = (await sql.query('SELECT * FROM licenses'))[0];
      const owners = await sql.query(
        `SELECT u.id,u.display_name,u.email,u.active,u.must_change_password,
           (SELECT max(t.version) FROM terms_acceptances t WHERE t.user_id=u.id) AS terms_version,
           (SELECT max(t.accepted_at) FROM terms_acceptances t WHERE t.user_id=u.id) AS terms_accepted_at
         FROM auth_users u JOIN roles r ON r.id=u.role_id WHERE u.tenant_id=$1 AND r.name='OWNER' ORDER BY u.display_name`,
        [tenantId],
      );
      const people = (await sql.query<{ active: number; total: number }>(
        'SELECT count(*) FILTER (WHERE active)::int AS active,count(*)::int AS total FROM auth_users WHERE tenant_id=$1', [tenantId],
      ))[0];
      const branches = await sql.query(
        `SELECT b.id,b.name,b.address,b.created_at,
           (SELECT count(*)::int FROM auth_users u WHERE u.tenant_id=b.tenant_id AND u.branch_id=b.id AND u.active) AS people,
           (SELECT count(*)::int FROM wash_bays w WHERE w.branch_id=b.id AND w.active) AS bays
         FROM branches b ORDER BY b.created_at,b.id`,
      );
      const modules = await sql.query('SELECT module_key,enabled FROM tenant_modules ORDER BY module_key');
      const payments = await sql.query(
        `SELECT id,recorded_at,amount_minor::float8 AS amount_minor,currency,method,period_end
         FROM subscription_payments ORDER BY recorded_at DESC,id DESC LIMIT 5`,
      );
      const reminders = await sql.query(
        `SELECT id,kind,due_at,offset_days,status,attempts,sent_at,last_error,status_reason,created_at
         FROM payment_reminders WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC LIMIT 10`, [tenantId],
      );
      const ownerAccess = await sql.query(
        "SELECT id,email,expires_at,consumed_at,revoked_at,created_at FROM access_invitations WHERE purpose='OWNER_ACCESS' AND tenant_id=$1 ORDER BY created_at DESC LIMIT 5",
        [tenantId],
      );
      const terminals = await sql.query('SELECT id,branch_id,provider,device_family,label,status FROM payment_terminals ORDER BY created_at');
      const fiscal = (await sql.query('SELECT environment,status,certificate_expires_at FROM fiscal_profiles'))[0] ?? null;
      return { tenant, license, owners, people, branches, modules, payments, reminders, ownerAccess, terminals, fiscal };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
