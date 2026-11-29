import Fastify, { type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { z, ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import { schemaVersion, type Database, type Sql } from './database.js';
import type { User, License, Context } from './context.js';
import { registerBilling } from './billing.js';
import { registerOnboarding } from './onboarding.js';
import { registerLicensing } from './licensing.js';
import { registerSubscriptionPayments } from './subscription-payments.js';
import { registerRegistration } from './registration.js';
import { registerTrials } from './trials.js';
import { registerReminders } from './reminders.js';
import { registerPlatformMetrics } from './platform-metrics.js';
import { registerRevenue } from './revenue.js';
import { registerSubscription, subscriptionSummary } from './subscription.js';
import { registerFiscal } from './fiscal.js';
import { registerTerminals } from './terminals.js';
import { registerTenantDeletion } from './tenant-deletion.js';
import { isSupportAccount, registerSupport, supportRoleName, supportState } from './support.js';
import { registerInsights } from './insights.js';
import { registerTerms, termsAndNotes } from './terms.js';
import { licenseAllowsWrites } from './commercial.js';
import { effectiveLicense, syncLicenseExpiry } from './license-lifecycle.js';
import { deliverPending } from './reminders.js';
import { unconfiguredEmail, type EmailProvider } from './email.js';
import { renewDue } from './license-periods.js';
import { registerOperations } from './operations.js';
import { checkPassword, decryptSecret, encryptSecret, hashPassword, newPassword, newToken, newTotpSecret, tokenHash, validTotpStep } from './security.js';
import { accountKey, assertLoginAllowed, clearLoginFailures, recordLoginFailure } from './login-security.js';
import { platformAudit } from './platform-auth.js';
import { HttpError, requireValue } from './errors.js';
import { assertStrongPassword, clearFailures, idleMinutes, lockedFor, recordFailure, securityEvent, throttleKey, tooManyAttempts } from './guard.js';
import { branding } from '../../../packages/config/src/branding.js';
import { appVersion } from '../../../packages/config/src/version.js';
import { passwordPolicy } from '../../../packages/shared/src/passwords.js';
import { builtInRoles, moduleDefinitions, permissions, type ModuleKey, type Permission } from '../../../packages/shared/src/modules.js';

const id = z.string().uuid();
const label = z.string().trim().min(1).max(120);
const email = z.email().max(254).transform((v) => v.toLowerCase());
const password = z.string().min(passwordPolicy.min).max(passwordPolicy.max);
const loginSchema = z.object({ email, password: z.string().min(1).max(passwordPolicy.max), code: z.string().regex(/^\d{6}$/).optional() }).strict();
const settingSchema = z.object({ name: label, legalName: label.nullable().optional(), rnc: z.string().regex(/^(\d{9}|\d{11})$/).nullable().optional(), primaryColor: z.string().regex(/^#[0-9a-f]{6}$/i), timezone: z.string().trim().min(1).max(64).optional(), version: z.number().int().positive() }).strict();

export { licenseAllowsWrites } from './commercial.js';
export type AppOptions = {
  mfaKey?: string; logger?: boolean;
  /** Proveedor de correo de los recordatorios; sin configurar no se envía nada. */
  email?: EmailProvider;
  /** Origen público de la web para los enlaces de los correos. */
  appOrigin?: string;
  /** Secreto del trabajo programado; sin él la ruta interna responde 404. */
  cronSecret?: string;
};
export async function buildApp(db: Database, options: AppOptions = {}) {
  const email = options.email ?? unconfiguredEmail, appOrigin = options.appOrigin ?? 'http://127.0.0.1:3000';
  const app = Fastify({
    logger: options.logger ? { redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-cashwash-cron"]'], level: 'info' } : false,
    bodyLimit: 32768,
    // Solo el BFF (mismo proceso o loopback) puede indicar la IP real del navegador con
    // X-Forwarded-For; desde cualquier otra dirección la cabecera se ignora.
    trustProxy: (address: string) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address),
    // Identificador de correlación por petición: aparece en los registros y en los errores 500.
    genReqId: () => randomUUID(),
  });
  app.addHook('onSend', async (request, reply) => { reply.header('x-request-id', request.id); });
  await app.register(helmet);
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute', keyGenerator: async (request) => {
    // El BFF comparte IP con otros navegadores: una sesión válida tiene su propia cuota.
    // Un token inventado no crea otra cuota; conserva el límite de la IP anónima.
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    if (match) {
      const owner = await db.tx(async (sql) => (await sql.query<{ user_id: string }>('SELECT s.user_id FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active', [tokenHash(match[1]!) ]))[0]);
      if (owner) return 'user:' + owner.user_id;
    }
    return 'ip:' + request.ip;
  } });
  const dummyHash = await hashPassword(newPassword());

  async function audit(sql: Sql, user: Pick<User, 'id' | 'tenant_id'>, action: string, resourceId: string | null, details: Record<string, unknown> = {}) {
    await sql.query('INSERT INTO audit_events(id, tenant_id, actor_id, action, resource_id, details) VALUES ($1,$2,$3,$4,$5,$6)', [randomUUID(), user.tenant_id, user.id, action, resourceId, JSON.stringify(details)]);
  }
  async function currentUser(request: FastifyRequest, allowPasswordChange = false): Promise<User> {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    if (!match) throw new HttpError(401, 'UNAUTHENTICATED', 'Inicia sesión para continuar');
    const hashed = tokenHash(match[1]!);
    const user = await db.tx(async (sql) => {
      // Expira por tiempo total (expires_at) y por inactividad: 30 min superadmin, 2 h el resto.
      const row = (await sql.query<User & { stale: boolean }>(
        `SELECT u.id,u.email,u.display_name,u.tenant_id,u.branch_id,u.role_id,u.platform_admin,u.must_change_password,u.support_admin_id,u.release_notes_seen,
           s.last_seen_at < now() - interval '1 minute' AS stale
         FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
         WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active
           AND s.last_seen_at > now() - make_interval(mins => CASE WHEN u.platform_admin THEN $2::int ELSE $3::int END)`,
        [hashed, idleMinutes.platform, idleMinutes.business]))[0];
      if (row?.stale) await sql.query('UPDATE auth_sessions SET last_seen_at=now() WHERE token_hash=$1', [hashed]);
      if (row) delete (row as { stale?: boolean }).stale;
      return row;
    });
    requireValue(user, 401, 'UNAUTHENTICATED');
    if (user!.must_change_password && !allowPasswordChange) throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', 'Cambia tu contraseña inicial');
    return user!;
  }
  async function tenantAction<T>(request: FastifyRequest, permission: Permission | null, write: boolean, work: (sql: Sql, context: Context) => Promise<T>): Promise<T> {
    const user = await currentUser(request);
    if (!user.tenant_id || !user.role_id) throw new HttpError(403, 'TENANT_REQUIRED', 'Se requiere una cuenta empresarial');
    return db.tx(async (sql) => {
      const role = requireValue((await sql.query<{ permissions: Permission[] }>('SELECT permissions FROM roles WHERE id=$1', [user.role_id]))[0], 403, 'FORBIDDEN');
      if (permission && !role.permissions.includes(permission)) throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para esta acción');
      // Una licencia con renovación automática se extiende aquí si su período terminó.
      await renewDue(sql, audit);
      const license = requireValue((await sql.query<License>(write ? 'SELECT * FROM licenses FOR UPDATE' : 'SELECT * FROM licenses FOR SHARE'))[0], 403, 'LICENSE_MISSING');
      if (write && !licenseAllowsWrites(license)) throw new HttpError(403, 'LICENSE_READ_ONLY', 'La licencia permite consultar el historial; contacta al propietario para reactivar');
      return work(sql, { user, license, permissions: role.permissions });
    }, user.tenant_id);
  }
  async function requireEmployees(sql: Sql, context: Context) {
    if (!context.license.entitled_modules.includes('employees')) throw new HttpError(403, 'MODULE_NOT_ENTITLED', 'Módulo no contratado');
    const row = (await sql.query<{ enabled: boolean }>("SELECT enabled FROM tenant_modules WHERE module_key='employees'"))[0];
    if (!row?.enabled) throw new HttpError(403, 'MODULE_DISABLED', 'El propietario desactivó empleados');
  }
  async function moduleSnapshot(sql: Sql, c: Context) {
    const rows = await sql.query<{ module_key: ModuleKey; enabled: boolean }>('SELECT module_key,enabled FROM tenant_modules');
    return rows.map((r) => ({ key: r.module_key, ...moduleDefinitions[r.module_key], enabled: r.enabled, entitled: c.license.entitled_modules.includes(r.module_key), effectiveEnabled: r.enabled && c.license.entitled_modules.includes(r.module_key) && moduleDefinitions[r.module_key].available }));
  }
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Revisa los datos enviados', fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    if (error instanceof HttpError) {
      const retryAfter = (error as HttpError & { retryAfter?: number }).retryAfter;
      if (retryAfter) reply.header('Retry-After', String(retryAfter));
      return reply.code(error.statusCode).send({ error: error.code, message: error.message });
    }
    const fault = error as { code?: string; statusCode?: number };
    // La base congela las empresas eliminadas (migración 009).
    if (fault.code === 'CW409') return reply.code(409).send({ error: 'TENANT_DELETED', message: 'La empresa fue eliminada; sus datos se conservan solo para consulta' });
    if (fault.code === '23505') return reply.code(409).send({ error: 'CONFLICT', message: 'El registro ya existe' });
    if (fault.code === '23503') return reply.code(400).send({ error: 'INVALID_REFERENCE', message: 'Referencia no disponible' });
    if (fault.statusCode && fault.statusCode < 500) return reply.code(fault.statusCode).send({ error: 'REQUEST_REJECTED', message: 'Solicitud no válida' });
    app.log.error({ code: fault.code, requestId: _request.id }, 'Error interno');
    // Mensaje genérico: nunca SQL, rutas ni detalles internos. El id permite buscarlo en los registros.
    return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'No se pudo completar la operación', requestId: _request.id });
  });
  app.get('/health', async () => { const rows = await db.tx((sql) => sql.query<{ version: number }>('SELECT max(version)::int AS version FROM schema_migrations')); if (rows[0]?.version !== schemaVersion) throw new HttpError(503, 'SCHEMA_NOT_READY', 'Esquema pendiente de migración'); return { status: 'ok', version: appVersion, schemaVersion }; });
  app.get('/', async () => ({ ...branding, phase: 'wash-operations-api', api: '/v1', integrations: { dgii: 'not_configured', cardnet: 'not_configured', azul: 'not_configured', email: email.configured ? 'configured' : 'not_configured' } }));

  registerOnboarding(app, db, options, currentUser, audit);
  // Primera capa en memoria, por IP real del cliente. La protección efectiva es el registro
  // compartido de fallos en la base (login-security.ts), que vale para todas las instancias.
  app.post('/v1/auth/login', { config: { rateLimit: { max: 30, timeWindow: '1 minute', hook: 'preHandler', keyGenerator: (request: FastifyRequest) => 'login:ip:' + request.ip } } }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const ip = request.ip;
    type LoginRow = User & { password_hash: string; mfa_secret: string | null; mfa_last_step: number; mfa_pending_secret: string | null; mfa_pending_expires_at: Date | string | null };
    const user = await db.tx(async (sql) => (await sql.query<LoginRow>('SELECT * FROM auth_users WHERE email=$1 AND active', [body.email]))[0]);
    // El límite por cuenta usa el correo escrito, exista o no: así un correo inexistente se
    // bloquea igual que uno real y el 429 no revela qué cuentas existen.
    const account = accountKey(body.email);
    try {
      await db.tx((sql) => assertLoginAllowed(sql, account, ip));
    } catch (error) {
      await securityEvent(db, null, { event: 'auth.login_blocked', outcome: 'BLOCKED', userId: user?.id ?? null, tenantId: user?.tenant_id ?? null, request });
      throw error;
    }
    const valid = await checkPassword(user?.password_hash ?? dummyHash, body.password);
    if (!user || !valid) {
      await recordLoginFailure(db, user?.id ?? null, ip, account);
      await securityEvent(db, null, {
        event: 'auth.login_failed', outcome: 'FAILED', userId: user?.id ?? null, tenantId: user?.tenant_id ?? null, request,
        details: { knownAccount: Boolean(user), platformAdmin: Boolean(user?.platform_admin) },
      });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
    }
    const token = newToken();
    const outcome = await db.tx(async (sql): Promise<{ kind: 'ok' | 'mfa-required' | 'invalid-mfa' } | { kind: 'enroll'; secret: string }> => {
      // Serializa el segundo factor y revalida cambios o revocación durante la verificación Argon2.
      const latest = requireValue((await sql.query<LoginRow>('SELECT * FROM auth_users WHERE id=$1 AND active FOR UPDATE', [user.id]))[0], 401, 'INVALID_CREDENTIALS');
      if (latest.password_hash !== user.password_hash) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
      if (latest.platform_admin) {
        const key = options.mfaKey;
        if (!key) throw new HttpError(503, 'MFA_NOT_CONFIGURED', 'El segundo factor no está configurado en el servidor');
        if (Number(latest.mfa_last_step) < 0) {
          // La cuenta nunca confirmó un código: configura un autenticador nuevo y lo confirma ahora.
          // No es más débil que la cuenta sin confirmar; una vez confirmado, el código es obligatorio.
          const pending = latest.mfa_pending_secret && latest.mfa_pending_expires_at &&
            new Date(latest.mfa_pending_expires_at).getTime() > Date.now() ? latest.mfa_pending_secret : null;
          if (!pending || !body.code) {
            const secret = pending ? decryptSecret(pending, key) : newTotpSecret();
            if (!pending)
              await sql.query("UPDATE auth_users SET mfa_pending_secret=$1,mfa_pending_expires_at=now()+interval '10 minutes' WHERE id=$2", [encryptSecret(secret, key), user.id]);
            return { kind: 'enroll', secret };
          }
          const step = validTotpStep(decryptSecret(pending, key), body.code, -1);
          if (step === null) return { kind: 'invalid-mfa' };
          await sql.query('UPDATE auth_users SET mfa_secret=mfa_pending_secret,mfa_last_step=$1,mfa_pending_secret=NULL,mfa_pending_expires_at=NULL WHERE id=$2', [step, user.id]);
          await platformAudit(sql, user.id, 'mfa.enrolled', user.id);
        } else {
          if (!body.code) return { kind: 'mfa-required' };
          const step = validTotpStep(decryptSecret(requireValue(latest.mfa_secret, 401, 'MFA_REQUIRED'), key), body.code, Number(latest.mfa_last_step));
          if (step === null) return { kind: 'invalid-mfa' };
          await sql.query('UPDATE auth_users SET mfa_last_step=$1 WHERE id=$2', [step, user.id]);
        }
      }
      await clearLoginFailures(sql, account, ip);
      await sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '8 hours')", [tokenHash(token), user.id]);
      if (user.platform_admin)
        await securityEvent(null, sql, { event: 'auth.platform_login', outcome: 'SUCCEEDED', userId: user.id, request });
      return { kind: 'ok' };
    });
    reply.header('Cache-Control', 'no-store');
    if (outcome.kind === 'enroll')
      return reply.code(401).send({
        error: 'MFA_ENROLLMENT_REQUIRED',
        message: 'Configura tu autenticador: añade esta clave y escribe el código de 6 dígitos.',
        enrollment: {
          secret: outcome.secret,
          uri: 'otpauth://totp/CashWash:' + encodeURIComponent(user.email) + '?secret=' + outcome.secret + '&issuer=CashWash',
        },
      });
    if (outcome.kind === 'mfa-required') throw new HttpError(401, 'MFA_REQUIRED', 'Introduce el código de tu autenticador');
    if (outcome.kind === 'invalid-mfa') {
      await recordLoginFailure(db, user.id, ip, account);
      await securityEvent(db, null, { event: 'auth.mfa_failed', outcome: 'FAILED', userId: user.id, request });
      throw new HttpError(401, 'INVALID_MFA', 'Código inválido o ya utilizado');
    }
    return { token, expiresIn: 28800, mustChangePassword: user.must_change_password };
  });
  app.get('/v1/me', async (request) => { const user = await currentUser(request, true); return { id: user.id, email: user.email, name: user.display_name, tenantId: user.tenant_id, branchId: user.branch_id, platformAdmin: user.platform_admin, mustChangePassword: user.must_change_password }; });
  // Envía al instante los avisos recién encolados (vencida, activada); sin bloquear la respuesta.
  // Si el proceso se detiene antes, el trabajo programado los envía después.
  const sendNow = () => { void deliverPending(db, { email, appOrigin }).catch(() => undefined); };
  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 300 && request.method !== 'GET' && request.url.startsWith('/v1/platform/tenants/')) sendNow();
  });
  app.get('/v1/session/context', async (request, reply) => {
    // Vencimiento automático en el mismo instante en que el cliente usa el sistema.
    const viewer = await currentUser(request);
    if (viewer.tenant_id) {
      const changed = await db.tx((sql) => syncLicenseExpiry(sql, viewer.tenant_id!), viewer.tenant_id);
      if (changed) sendNow();
    }
    // Describe exclusivamente la sesión propia, incluso con un rol sin permisos.
    // Los endpoints de negocio siguen exigiendo cada permiso en tenantAction.
    const result = await tenantAction(request, null, false, async (sql, c) => {
      z.object({}).strict().parse(request.query);
      const tenant = requireValue((await sql.query('SELECT id,name,primary_color,currency,timezone FROM tenants'))[0]);
      return {
        user: { id: c.user.id, name: c.user.display_name, branchId: c.user.branch_id },
        tenant,
        permissions: c.permissions,
        license: { ...effectiveLicense(c.license as never), expiresAt: c.license.expires_at, readOnly: !licenseAllowsWrites(c.license), approved: Boolean(c.license.approved_at) },
        // Aviso discreto de próximo pago: solo para quien administra el negocio.
        subscriptionNotice: c.permissions.includes('tenant.write') ? subscriptionSummary(c.license).notice : null,
        // Modo soporte: «self» para quien ayuda, «observed» para el equipo del negocio (el ojito).
        support: await supportState(sql, c.user),
        // Términos pendientes (solo propietario) y novedades que esta persona aún no vio.
        ...(await termsAndNotes(sql, c)),
        modules: await moduleSnapshot(sql, c),
        observedAt: new Date().toISOString(),
      };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.post('/v1/auth/logout', async (request, reply) => {
    const user = await currentUser(request, true);
    await db.tx((sql) => sql.query('DELETE FROM auth_sessions WHERE token_hash=$1', [tokenHash(request.headers.authorization!.slice(7))]));
    // Cerrar sesión con la cuenta de soporte también termina el acceso de soporte (apaga el ojito).
    if (isSupportAccount(user) && user.tenant_id)
      await db.tx((sql) => sql.query("UPDATE support_sessions SET ended_at=now(),ended_reason='ENDED' WHERE support_user_id=$1 AND ended_at IS NULL", [user.id]), user.tenant_id);
    return reply.code(204).send();
  });
  app.post('/v1/auth/password', async (request, reply) => {
    const user = await currentUser(request, true);
    if (isSupportAccount(user)) throw new HttpError(403, 'SUPPORT_ACCOUNT', 'La cuenta de soporte no tiene contraseña propia');
    const body = z.object({ currentPassword: z.string().min(1).max(passwordPolicy.max), newPassword: password }).strict().parse(request.body);
    if (user.platform_admin && body.newPassword.length < passwordPolicy.platformMin)
      throw new HttpError(400, 'PASSWORD_TOO_SHORT', 'Las cuentas de superadmin necesitan al menos ' + passwordPolicy.platformMin + ' caracteres');
    if (body.currentPassword === body.newPassword) throw new HttpError(400, 'PASSWORD_UNCHANGED', 'Elige una contraseña nueva');
    assertStrongPassword(body.newPassword, { email: user.email, names: [user.display_name] });
    // Una sesión robada no puede adivinar la contraseña actual: 5 fallos bloquean el cambio.
    const rules = [{ key: throttleKey('pwd', user.id), threshold: 5, baseSeconds: 300, maxSeconds: 3600 }];
    const waiting = await db.tx((sql) => lockedFor(sql, rules));
    if (waiting > 0) throw tooManyAttempts(waiting);
    const encoded = await hashPassword(body.newPassword);
    const current = requireValue((await db.tx((sql) => sql.query<{ password_hash: string }>('SELECT password_hash FROM auth_users WHERE id=$1', [user.id])))[0]);
    if (!await checkPassword(current.password_hash, body.currentPassword)) {
      await db.tx((sql) => recordFailure(sql, rules));
      await securityEvent(db, null, { event: 'auth.password_change_failed', outcome: 'FAILED', userId: user.id, tenantId: user.tenant_id, request });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
    }
    await db.tx(async (sql) => {
      const row = requireValue((await sql.query<{ password_hash: string }>('SELECT password_hash FROM auth_users WHERE id=$1 FOR UPDATE', [user.id]))[0]);
      // La contraseña no cambió entre la verificación y el bloqueo de la fila.
      if (row.password_hash !== current.password_hash) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
      await clearFailures(sql, rules[0]!.key);
      await sql.query('UPDATE auth_users SET password_hash=$1,must_change_password=false WHERE id=$2', [encoded, user.id]);
      await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [user.id]);
      if (user.tenant_id) await audit(sql, user, 'user.password_changed', user.id);
    }, user.tenant_id ?? undefined);
    return reply.code(204).send();
  });
  app.get('/v1/tenant', (request) => tenantAction(request, 'tenant.read', false, async (sql, c) => {
    // Lavadores y cajeros tienen tenant.read: ven límites y estado, no el precio ni las fechas de cobro.
    const manager = c.permissions.includes('tenant.write');
    const { price_minor: price, next_payment_at: nextPaymentAt, ...license } = c.license;
    return { tenant: requireValue((await sql.query('SELECT * FROM tenants'))[0]), license: { ...license, ...(manager ? { price_minor: price, next_payment_at: nextPaymentAt } : { price_minor: null }), readOnly: !licenseAllowsWrites(c.license), approved: Boolean(c.license.approved_at) } };
  }));
  app.patch('/v1/tenant', (request) => tenantAction(request, 'tenant.write', true, async (sql, c) => {
    const body = settingSchema.parse(request.body);
    // La zona horaria rige los vencimientos y las fechas del negocio; debe existir en PostgreSQL.
    if (body.timezone && !(await sql.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [body.timezone])).length)
      throw new HttpError(400, 'INVALID_TIMEZONE', 'Elige una zona horaria válida');
    const before = (await sql.query('SELECT * FROM tenants'))[0];
    const updated = (await sql.query('UPDATE tenants SET name=$1,legal_name=$2,rnc=$3,primary_color=$4,timezone=COALESCE($6,timezone),version=version+1 WHERE version=$5 RETURNING *', [body.name, body.legalName ?? null, body.rnc ?? null, body.primaryColor, body.version, body.timezone ?? null]))[0];
    if (!updated) throw new HttpError(409, 'STALE_VERSION', 'Otro usuario modificó la configuración; vuelve a cargarla');
    await audit(sql, c.user, 'tenant.updated', c.user.tenant_id, { before, after: updated });
    return updated;
  }));
  app.get('/v1/branches', (request) => tenantAction(request, 'branches.read', false, (sql, c) => sql.query('SELECT * FROM branches WHERE ($1::uuid IS NULL OR id=$1) ORDER BY created_at,id', [c.user.branch_id])));
  app.get('/v1/branches/:id', (request) => tenantAction(request, 'branches.read', false, async (sql, c) => {
    const branchId = id.parse((request.params as { id: string }).id);
    return requireValue((await sql.query('SELECT * FROM branches WHERE id=$1 AND ($2::uuid IS NULL OR id=$2)', [branchId, c.user.branch_id]))[0]);
  }));
  app.post('/v1/branches', async (request, reply) => {
    const result = await tenantAction(request, 'branches.write', true, async (sql, c) => {
      const body = z.object({ name: label, address: z.string().trim().max(300).default('') }).strict().parse(request.body);
      // Una fila de licencia serializa los límites por negocio, incluso en procesos distintos.
      await sql.query('SELECT tenant_id FROM licenses FOR UPDATE');
      const count = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM branches'))[0]!.count;
      if (count >= c.license.max_branches) throw new HttpError(403, 'BRANCH_LIMIT', 'Alcanzaste el límite de sucursales');
      const row = (await sql.query('INSERT INTO branches(id,tenant_id,name,address) VALUES ($1,$2,$3,$4) RETURNING *', [randomUUID(), c.user.tenant_id, body.name, body.address]))[0];
      await audit(sql, c.user, 'branch.created', row!.id as string);
      return row;
    });
    return reply.code(201).send(result);
  });
  app.get('/v1/roles', (request) => tenantAction(request, 'employees.read', false, (sql) => sql.query('SELECT id,name,permissions,system_role FROM roles WHERE name<>$1 ORDER BY name', [supportRoleName])));
  app.post('/v1/roles', async (request, reply) => {
    const row = await tenantAction(request, 'roles.write', true, async (sql, c) => {
      const body = z.object({ name: label, permissions: z.array(z.enum(permissions)).max(permissions.length) }).strict().parse(request.body);
      if (Object.hasOwn(builtInRoles, body.name) || body.name === supportRoleName) throw new HttpError(400, 'RESERVED_ROLE', 'Nombre reservado');
      if (body.permissions.some((p) => !c.permissions.includes(p))) throw new HttpError(403, 'FORBIDDEN', 'No puedes conceder permisos que no tienes');
      const result = (await sql.query('INSERT INTO roles(id,tenant_id,name,permissions) VALUES ($1,$2,$3,$4) RETURNING id,name,permissions', [randomUUID(), c.user.tenant_id, body.name, JSON.stringify([...new Set(body.permissions)])]))[0];
      await audit(sql, c.user, 'role.created', result!.id as string);
      return result;
    });
    return reply.code(201).send(row);
  });
  app.get('/v1/employees', (request) => tenantAction(request, 'employees.read', false, async (sql, c) => {
    await requireEmployees(sql, c);
    return sql.query('SELECT id,email,display_name,branch_id,role_id,active,must_change_password FROM auth_users WHERE tenant_id=$1 AND support_admin_id IS NULL AND ($2::uuid IS NULL OR branch_id=$2) ORDER BY display_name', [c.user.tenant_id, c.user.branch_id]);
  }));
  app.post('/v1/employees', async (request, reply) => {
    const result = await tenantAction(request, 'employees.write', true, async (sql, c) => {
      await requireEmployees(sql, c);
      const body = z.object({ name: label, branchId: id, roleId: id }).strict().parse(request.body);
      if (c.user.branch_id && c.user.branch_id !== body.branchId) throw new HttpError(403, 'BRANCH_FORBIDDEN', 'Sucursal no autorizada');
      requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [body.branchId]))[0]);
      const role = requireValue((await sql.query<{ name: string; permissions: Permission[] }>('SELECT name,permissions FROM roles WHERE id=$1', [body.roleId]))[0]);
      if (role.name === 'OWNER' || role.name === supportRoleName || role.permissions.some((p) => !c.permissions.includes(p))) throw new HttpError(403, 'ROLE_ESCALATION', 'No puedes asignar ese rol');
      await sql.query('SELECT tenant_id FROM licenses FOR UPDATE');
      const count = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM auth_users WHERE tenant_id=$1 AND active AND support_admin_id IS NULL', [c.user.tenant_id]))[0]!.count;
      if (count >= c.license.max_employees) throw new HttpError(403, 'EMPLOYEE_LIMIT', 'Alcanzaste el límite de empleados');
      const initialPassword = newPassword(), userId = randomUUID();
      const login = 'empleado.' + userId.slice(0, 8) + '@' + c.user.tenant_id + '.cashwash.local';
      await sql.query('INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,branch_id,display_name,must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)', [userId, login, await hashPassword(initialPassword), c.user.tenant_id, body.roleId, body.branchId, body.name]);
      await audit(sql, c.user, 'employee.created', userId, { roleId: body.roleId, branchId: body.branchId });
      return { id: userId, login, initialPassword, mustChangePassword: true, notice: 'Identificador interno; no es un correo de entrega. Guarda la contraseña ahora: no volverá a mostrarse.' };
    });
    return reply.header('Cache-Control', 'no-store').code(201).send(result);
  });
  app.post('/v1/employees/:id/reset-password', async (request, reply) => {
    const result = await tenantAction(request, 'employees.write', true, async (sql, c) => {
      await requireEmployees(sql, c);
      const userId = id.parse((request.params as { id: string }).id);
      const employee = requireValue((await sql.query<{ role_id: string }>('SELECT role_id FROM auth_users WHERE id=$1 AND tenant_id=$2 AND support_admin_id IS NULL AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE', [userId, c.user.tenant_id, c.user.branch_id]))[0]);
      const target = requireValue((await sql.query<{ name: string; permissions: Permission[] }>('SELECT name,permissions FROM roles WHERE id=$1', [employee.role_id]))[0]);
      if (target.name === 'OWNER' || target.permissions.some((p) => !c.permissions.includes(p))) throw new HttpError(403, 'ROLE_ESCALATION', 'No puedes restablecer esa cuenta');
      const initialPassword = newPassword();
      await sql.query('UPDATE auth_users SET password_hash=$1,must_change_password=true WHERE id=$2 AND tenant_id=$3', [await hashPassword(initialPassword), userId, c.user.tenant_id]);
      await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
      await audit(sql, c.user, 'employee.password_reset', userId);
      return { initialPassword, mustChangePassword: true };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.get('/v1/modules', (request) => tenantAction(request, 'tenant.read', false, moduleSnapshot));
  app.patch('/v1/modules/:key', (request) => tenantAction(request, 'modules.write', true, async (sql, c) => {
    const key = z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]]).parse((request.params as { key: string }).key);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(request.body);
    const definition = moduleDefinitions[key];
    if (definition.essential && !enabled) throw new HttpError(409, 'ESSENTIAL_MODULE', 'Los controles esenciales no pueden desactivarse');
    if (!c.license.entitled_modules.includes(key)) throw new HttpError(403, 'MODULE_NOT_ENTITLED', 'Módulo no contratado');
    if (enabled && !definition.available) throw new HttpError(409, 'MODULE_NOT_IMPLEMENTED', 'Este módulo todavía no está implementado');
    await sql.query('SELECT id FROM tenants FOR UPDATE');
    const rows = await sql.query<{ module_key: ModuleKey; enabled: boolean }>('SELECT module_key,enabled FROM tenant_modules');
    const active = new Set<ModuleKey>(rows.filter((r) => r.enabled).map((r) => r.module_key));
    if (enabled && definition.dependencies.some((d) => !active.has(d))) throw new HttpError(409, 'MODULE_DEPENDENCY', 'Activa primero los módulos requeridos');
    if (!enabled && Object.entries(moduleDefinitions).some(([k, d]) => active.has(k as ModuleKey) && (d.dependencies as readonly string[]).includes(key))) throw new HttpError(409, 'MODULE_IN_USE', 'Otro módulo activo depende de esta función');
    if (key === 'billing' && !enabled && (await sql.query("SELECT id FROM cash_sessions WHERE state='OPEN' LIMIT 1")).length) throw new HttpError(409, 'MODULE_IN_USE', 'Cierra los turnos de caja antes de desactivar cobros');
    await sql.query('UPDATE tenant_modules SET enabled=$1 WHERE module_key=$2', [enabled, key]);
    await audit(sql, c.user, 'module.updated', null, { key, before: active.has(key), enabled });
    return { key, enabled };
  }));
  app.get('/v1/audit', (request) => tenantAction(request, 'audit.read', false, async (sql, c) => {
    if (c.user.branch_id) throw new HttpError(403, 'OWNER_REQUIRED', 'Auditoría empresarial reservada al propietario');
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).strict().parse(request.query);
    return sql.query('SELECT id,actor_id,action,resource_id,details,created_at FROM audit_events ORDER BY created_at DESC,id LIMIT $1', [query.limit]);
  }));
  registerLicensing(app, db, currentUser, audit);
  registerSubscriptionPayments(app, db, currentUser, audit);
  registerRegistration(app, db, currentUser, audit);
  registerTrials(app, db, currentUser, audit);
  registerReminders(app, db, currentUser, { email, appOrigin, cronSecret: options.cronSecret });
  registerPlatformMetrics(app, db, currentUser, { email, cronSecret: options.cronSecret });
  registerRevenue(app, db, currentUser);
  registerSubscription(app, tenantAction);
  registerFiscal(app, tenantAction);
  registerTerminals(app, tenantAction, audit);
  registerTenantDeletion(app, db, currentUser, audit);
  registerSupport(app, db, currentUser, tenantAction, audit);
  registerInsights(app, tenantAction);
  registerTerms(app, db, currentUser, tenantAction);
  app.post('/v1/integrations/:provider/activate', async (request) => {
    await tenantAction(request, 'modules.write', true, async () => undefined);
    z.enum(['dgii','cardnet','azul']).parse((request.params as { provider: string }).provider);
    throw new HttpError(409, 'INTEGRATION_NOT_CONFIGURED', 'Requiere implementación, afiliación, credenciales y validación oficial; no se procesó ninguna operación');
  });
  registerOperations(app, tenantAction, audit);
  registerBilling(app, tenantAction, audit);
  return app;
}
