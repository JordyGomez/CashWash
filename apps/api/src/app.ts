import Fastify, { type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { z, ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import { schemaVersion, type Database, type Sql } from './database.js';
import type { User, License, Context } from './context.js';
import { registerBilling } from './billing.js';
import { registerOperations } from './operations.js';
import { checkPassword, decryptSecret, hashPassword, newPassword, newToken, tokenHash, validTotpStep } from './security.js';
import { HttpError, requireValue } from './errors.js';
import { branding } from '../../../packages/config/src/branding.js';
import { builtInRoles, moduleDefinitions, permissions, type ModuleKey, type Permission } from '../../../packages/shared/src/modules.js';

const id = z.string().uuid();
const label = z.string().trim().min(1).max(120);
const email = z.email().max(254).transform((v) => v.toLowerCase());
const password = z.string().min(15).max(128);
const registerSchema = z.object({ email, password, businessName: label, ownerName: label }).strict();
const loginSchema = z.object({ email, password: z.string().min(1).max(128), code: z.string().regex(/^\d{6}$/).optional() }).strict();
const settingSchema = z.object({ name: label, legalName: label.nullable().optional(), rnc: z.string().regex(/^(\d{9}|\d{11})$/).nullable().optional(), primaryColor: z.string().regex(/^#[0-9a-f]{6}$/i), version: z.number().int().positive() }).strict();

export function licenseAllowsWrites(license: License, now = Date.now()): boolean {
  if (['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(license.status) && new Date(license.expires_at).getTime() > now) return true;
  return ['PAST_DUE', 'GRACE_PERIOD'].includes(license.status) && license.grace_until !== null && new Date(license.grace_until).getTime() > now;
}
export async function buildApp(db: Database, options: { mfaKey?: string; logger?: boolean } = {}) {
  const app = Fastify({ logger: options.logger ? { redact: ['req.headers.authorization', 'req.headers.cookie'], level: 'info' } : false, bodyLimit: 32768, trustProxy: false });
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
    const user = await db.tx(async (sql) => (await sql.query<User>('SELECT u.id,u.email,u.display_name,u.tenant_id,u.branch_id,u.role_id,u.platform_admin,u.must_change_password FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active', [tokenHash(match[1]!) ]))[0]);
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
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code, message: error.message });
    const fault = error as { code?: string; statusCode?: number };
    if (fault.code === '23505') return reply.code(409).send({ error: 'CONFLICT', message: 'El registro ya existe' });
    if (fault.code === '23503') return reply.code(400).send({ error: 'INVALID_REFERENCE', message: 'Referencia no disponible' });
    if (fault.statusCode && fault.statusCode < 500) return reply.code(fault.statusCode).send({ error: 'REQUEST_REJECTED', message: 'Solicitud no válida' });
    app.log.error({ code: fault.code }, 'Error interno');
    return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'No se pudo completar la operación' });
  });
  app.get('/health', async () => { const rows = await db.tx((sql) => sql.query<{ version: number }>('SELECT max(version)::int AS version FROM schema_migrations')); if (rows[0]?.version !== schemaVersion) throw new HttpError(503, 'SCHEMA_NOT_READY', 'Esquema pendiente de migración'); return { status: 'ok', version: '0.4.0', schemaVersion }; });
  app.get('/', async () => ({ ...branding, phase: 'wash-operations-api', api: '/v1', integrations: { dgii: 'not_configured', cardnet: 'not_configured', azul: 'not_configured' } }));

  app.post('/v1/auth/register', { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request, reply) => {
    const body = registerSchema.parse(request.body), tenantId = randomUUID(), userId = randomUUID(), branchId = randomUUID();
    const encoded = await hashPassword(body.password);
    const result = await db.tx(async (sql) => {
      await sql.query('INSERT INTO tenants(id,name,primary_color) VALUES ($1,$2,$3)', [tenantId, body.businessName, branding.primaryColor]);
      await sql.query('INSERT INTO branches(id,tenant_id,name) VALUES ($1,$2,$3)', [branchId, tenantId, 'Principal']);
      const roles: Record<string, string> = {};
      for (const [name, grants] of Object.entries(builtInRoles)) {
        roles[name] = randomUUID();
        await sql.query('INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)', [roles[name], tenantId, name, JSON.stringify(grants)]);
      }
      await sql.query('INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES ($1,$2,$3,$4,$5,$6)', [userId, body.email, encoded, tenantId, roles.OWNER, body.ownerName]);
      await sql.query("INSERT INTO licenses(tenant_id,status,expires_at,entitled_modules) VALUES ($1,'TRIAL',now()+interval '14 days','[\"operations\",\"employees\",\"billing\"]')", [tenantId]);
      for (const key of Object.keys(moduleDefinitions)) await sql.query('INSERT INTO tenant_modules(tenant_id,module_key,enabled) VALUES ($1,$2,$3)', [tenantId, key, key === 'operations' || key === 'employees']);
      await audit(sql, { id: userId, tenant_id: tenantId }, 'tenant.registered', tenantId);
      return { tenantId, userId, branchId };
    }, tenantId);
    return reply.code(201).send(result);
  });
  app.post('/v1/auth/login', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await db.tx(async (sql) => (await sql.query<User & { password_hash: string; mfa_secret: string | null; mfa_last_step: number }>('SELECT * FROM auth_users WHERE email=$1 AND active', [body.email]))[0]);
    const valid = await checkPassword(user?.password_hash ?? dummyHash, body.password);
    if (!user || !valid) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
    const token = newToken();
    await db.tx(async (sql) => {
      // Serializa MFA y revalida cambios/revocación durante la verificación Argon2.
      const latest = requireValue((await sql.query<User & { password_hash: string; mfa_secret: string | null; mfa_last_step: number }>('SELECT * FROM auth_users WHERE id=$1 AND active FOR UPDATE', [user.id]))[0], 401, 'INVALID_CREDENTIALS');
      if (latest.password_hash !== user.password_hash) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
      if (latest.platform_admin) {
        if (!latest.mfa_secret || !options.mfaKey || !body.code) throw new HttpError(401, 'MFA_REQUIRED', 'Introduce el código de tu autenticador');
        const step = validTotpStep(decryptSecret(latest.mfa_secret, options.mfaKey), body.code, Number(latest.mfa_last_step));
        if (step === null) throw new HttpError(401, 'INVALID_MFA', 'Código inválido o ya utilizado');
        await sql.query('UPDATE auth_users SET mfa_last_step=$1 WHERE id=$2', [step, user.id]);
      }
      await sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '8 hours')", [tokenHash(token), user.id]);
    });
    reply.header('Cache-Control', 'no-store');
    return { token, expiresIn: 28800, mustChangePassword: user.must_change_password };
  });
  app.get('/v1/me', async (request) => { const user = await currentUser(request, true); return { id: user.id, email: user.email, name: user.display_name, tenantId: user.tenant_id, branchId: user.branch_id, platformAdmin: user.platform_admin, mustChangePassword: user.must_change_password }; });
  app.get('/v1/session/context', async (request, reply) => {
    // Describe exclusivamente la sesión propia, incluso con un rol sin permisos.
    // Los endpoints de negocio siguen exigiendo cada permiso en tenantAction.
    const result = await tenantAction(request, null, false, async (sql, c) => {
      z.object({}).strict().parse(request.query);
      const tenant = requireValue((await sql.query('SELECT id,name,primary_color,currency,timezone FROM tenants'))[0]);
      return {
        user: { id: c.user.id, name: c.user.display_name, branchId: c.user.branch_id },
        tenant,
        permissions: c.permissions,
        license: { status: c.license.status, expiresAt: c.license.expires_at, readOnly: !licenseAllowsWrites(c.license) },
        modules: await moduleSnapshot(sql, c),
        observedAt: new Date().toISOString(),
      };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.post('/v1/auth/logout', async (request, reply) => {
    await currentUser(request, true);
    await db.tx((sql) => sql.query('DELETE FROM auth_sessions WHERE token_hash=$1', [tokenHash(request.headers.authorization!.slice(7))]));
    return reply.code(204).send();
  });
  app.post('/v1/auth/password', async (request, reply) => {
    const user = await currentUser(request, true);
    const body = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict().parse(request.body);
    if (body.currentPassword === body.newPassword) throw new HttpError(400, 'PASSWORD_UNCHANGED', 'Elige una contraseña nueva');
    const encoded = await hashPassword(body.newPassword);
    await db.tx(async (sql) => {
      const row = requireValue((await sql.query<{ password_hash: string }>('SELECT password_hash FROM auth_users WHERE id=$1 FOR UPDATE', [user.id]))[0]);
      if (!await checkPassword(row.password_hash, body.currentPassword)) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Credenciales incorrectas');
      await sql.query('UPDATE auth_users SET password_hash=$1,must_change_password=false WHERE id=$2', [encoded, user.id]);
      await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [user.id]);
      if (user.tenant_id) await audit(sql, user, 'user.password_changed', user.id);
    }, user.tenant_id ?? undefined);
    return reply.code(204).send();
  });
  app.get('/v1/tenant', (request) => tenantAction(request, 'tenant.read', false, async (sql, c) => ({ tenant: requireValue((await sql.query('SELECT * FROM tenants'))[0]), license: { ...c.license, readOnly: !licenseAllowsWrites(c.license) } })));
  app.patch('/v1/tenant', (request) => tenantAction(request, 'tenant.write', true, async (sql, c) => {
    const body = settingSchema.parse(request.body);
    const before = (await sql.query('SELECT * FROM tenants'))[0];
    const updated = (await sql.query('UPDATE tenants SET name=$1,legal_name=$2,rnc=$3,primary_color=$4,version=version+1 WHERE version=$5 RETURNING *', [body.name, body.legalName ?? null, body.rnc ?? null, body.primaryColor, body.version]))[0];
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
  app.get('/v1/roles', (request) => tenantAction(request, 'employees.read', false, (sql) => sql.query('SELECT id,name,permissions,system_role FROM roles ORDER BY name')));
  app.post('/v1/roles', async (request, reply) => {
    const row = await tenantAction(request, 'roles.write', true, async (sql, c) => {
      const body = z.object({ name: label, permissions: z.array(z.enum(permissions)).max(permissions.length) }).strict().parse(request.body);
      if (Object.hasOwn(builtInRoles, body.name)) throw new HttpError(400, 'RESERVED_ROLE', 'Nombre reservado');
      if (body.permissions.some((p) => !c.permissions.includes(p))) throw new HttpError(403, 'FORBIDDEN', 'No puedes conceder permisos que no tienes');
      const result = (await sql.query('INSERT INTO roles(id,tenant_id,name,permissions) VALUES ($1,$2,$3,$4) RETURNING id,name,permissions', [randomUUID(), c.user.tenant_id, body.name, JSON.stringify([...new Set(body.permissions)])]))[0];
      await audit(sql, c.user, 'role.created', result!.id as string);
      return result;
    });
    return reply.code(201).send(row);
  });
  app.get('/v1/employees', (request) => tenantAction(request, 'employees.read', false, async (sql, c) => {
    await requireEmployees(sql, c);
    return sql.query('SELECT id,email,display_name,branch_id,role_id,active,must_change_password FROM auth_users WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) ORDER BY display_name', [c.user.tenant_id, c.user.branch_id]);
  }));
  app.post('/v1/employees', async (request, reply) => {
    const result = await tenantAction(request, 'employees.write', true, async (sql, c) => {
      await requireEmployees(sql, c);
      const body = z.object({ name: label, branchId: id, roleId: id }).strict().parse(request.body);
      if (c.user.branch_id && c.user.branch_id !== body.branchId) throw new HttpError(403, 'BRANCH_FORBIDDEN', 'Sucursal no autorizada');
      requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [body.branchId]))[0]);
      const role = requireValue((await sql.query<{ name: string; permissions: Permission[] }>('SELECT name,permissions FROM roles WHERE id=$1', [body.roleId]))[0]);
      if (role.name === 'OWNER' || role.permissions.some((p) => !c.permissions.includes(p))) throw new HttpError(403, 'ROLE_ESCALATION', 'No puedes asignar ese rol');
      await sql.query('SELECT tenant_id FROM licenses FOR UPDATE');
      const count = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM auth_users WHERE tenant_id=$1 AND active', [c.user.tenant_id]))[0]!.count;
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
      const employee = requireValue((await sql.query<{ role_id: string }>('SELECT role_id FROM auth_users WHERE id=$1 AND tenant_id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE', [userId, c.user.tenant_id, c.user.branch_id]))[0]);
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
  app.patch('/v1/platform/tenants/:id/license', async (request) => {
    const user = await currentUser(request);
    if (!user.platform_admin) throw new HttpError(403, 'PLATFORM_ADMIN_REQUIRED', 'Acceso exclusivo de administración de plataforma');
    const tenantId = id.parse((request.params as { id: string }).id);
    const body = z.object({ status: z.enum(['TRIAL','ACTIVE','PAST_DUE','GRACE_PERIOD','SUSPENDED','CANCELLED','EXPIRED']), expiresAt: z.iso.datetime(), graceUntil: z.iso.datetime().nullable().default(null), maxBranches: z.number().int().min(1).max(1000), maxEmployees: z.number().int().min(1).max(10000), modules: z.array(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]])).max(18), reason: z.string().trim().min(10).max(500) }).strict().parse(request.body);
    if (!body.modules.includes('operations')) throw new HttpError(400, 'ESSENTIAL_MODULE', 'La licencia debe incluir operaciones');
    return db.tx(async (sql) => {
      const before = requireValue((await sql.query('SELECT * FROM licenses FOR UPDATE'))[0]);
      const row = (await sql.query('UPDATE licenses SET status=$1,expires_at=$2,grace_until=$3,max_branches=$4,max_employees=$5,entitled_modules=$6,updated_at=now() RETURNING *', [body.status, body.expiresAt, body.graceUntil, body.maxBranches, body.maxEmployees, JSON.stringify([...new Set(body.modules)])]))[0];
      await audit(sql, { ...user, tenant_id: tenantId }, 'license.updated', tenantId, { reason: body.reason, before, after: row });
      return row;
    }, tenantId);
  });
  app.post('/v1/integrations/:provider/activate', async (request) => {
    await tenantAction(request, 'modules.write', true, async () => undefined);
    z.enum(['dgii','cardnet','azul']).parse((request.params as { provider: string }).provider);
    throw new HttpError(409, 'INTEGRATION_NOT_CONFIGURED', 'Requiere implementación, afiliación, credenciales y validación oficial; no se procesó ninguna operación');
  });
  registerOperations(app, tenantAction, audit);
  registerBilling(app, tenantAction, audit);
  return app;
}
