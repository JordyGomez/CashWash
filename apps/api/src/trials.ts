import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Audit } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { commercialTerms } from './access.js';
import { hasActiveContract, maxTrialDays, type CommercialLicense } from './commercial.js';
import { platformAdmin, type CurrentUser } from './platform-auth.js';
import { noteLicenseChange } from './license-lifecycle.js';
import { moduleDefinitions, type ModuleKey } from '../../../packages/shared/src/modules.js';

// Pruebas gratuitas: solo un superadmin las autoriza, siempre con motivo, versión leída y
// auditoría en el historial de la licencia. Vencen solas: cada petición compara expires_at
// con la hora del servidor (licenseAllowsWrites), sin depender de un proceso externo.
const moduleList = z.array(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]])).max(18)
  .refine((v) => v.includes('operations'), 'La prueba debe incluir operaciones');
const days = z.number().int().min(1).max(maxTrialDays);
const reason = z.string().trim().min(10).max(500);
const version = z.number().int().positive();
type License = CommercialLicense & Record<string, unknown> & { version: number; expires_at: string | Date };

export function registerTrials(app: FastifyInstance, db: Database, currentUser: CurrentUser, audit: Audit) {
  const admin = platformAdmin(currentUser);
  const tenantOf = (request: FastifyRequest) => z.uuid().parse((request.params as { id: string }).id);
  async function locked(sql: Sql, expected: number) {
    const license = requireValue((await sql.query<License>('SELECT * FROM licenses FOR UPDATE'))[0]);
    if (license.version !== expected)
      throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó la licencia. Vuelve a abrirla para revisar las condiciones actuales.');
    return license;
  }
  function requireTrial(license: License) {
    if (license.status !== 'TRIAL' || !license.approved_at)
      throw new HttpError(409, 'NOT_A_TRIAL', 'Esta licencia no es una prueba gratuita');
  }
  async function record(sql: Sql, user: { id: string }, tenantId: string, before: License, after: unknown, trial: Record<string, unknown>, why: string) {
    await audit(sql, { id: user.id, tenant_id: tenantId }, 'license.updated', tenantId, { reason: why, before, after, trial });
    await noteLicenseChange(sql, tenantId, before as never, after as never);
  }

  app.post('/v1/platform/tenants/:id/trial', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = z.object({
      version, days, modules: moduleList,
      maxBranches: z.number().int().min(1).max(1000), maxEmployees: z.number().int().min(1).max(10000), reason,
    }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const before = await locked(sql, body.version);
      // Nunca sustituye un contrato vigente ni una prueba en curso por accidente.
      if (hasActiveContract(before))
        throw new HttpError(409, 'ACTIVE_CONTRACT', 'La empresa tiene un contrato vigente. Modifícalo desde Gestionar licencia si corresponde.');
      if (before.status === 'TRIAL' && before.approved_at && new Date(before.expires_at).getTime() > Date.now())
        throw new HttpError(409, 'TRIAL_ACTIVE', 'Ya hay una prueba vigente; usa Extender prueba');
      const after = (await sql.query(
        `UPDATE licenses SET status='TRIAL',expires_at=now()+make_interval(days => $1::int),grace_until=NULL,
           max_branches=$2,max_employees=$3,entitled_modules=$4,approved_at=now(),approved_by=$5,
           next_payment_at=NULL,updated_at=now(),version=version+1 RETURNING *`,
        [body.days, body.maxBranches, body.maxEmployees, JSON.stringify([...new Set(body.modules)]), user.id],
      ))[0];
      await record(sql, user, tenantId, before, after, { action: 'GRANTED', days: body.days }, body.reason);
      return after;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.post('/v1/platform/tenants/:id/trial/extend', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = z.object({ version, days, reason }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const before = await locked(sql, body.version);
      requireTrial(before);
      // Desde el vencimiento si aún no pasó, o desde ahora si ya venció.
      const after = (await sql.query(
        `UPDATE licenses SET expires_at=greatest(now(),expires_at)+make_interval(days => $1::int),
           approved_at=now(),approved_by=$2,updated_at=now(),version=version+1 RETURNING *`,
        [body.days, user.id],
      ))[0] as License;
      if (new Date(after.expires_at).getTime() > Date.now() + 366 * 86400000)
        throw new HttpError(400, 'TRIAL_TOO_LONG', 'Una prueba no puede superar un año; conviértela en licencia comercial');
      await record(sql, user, tenantId, before, after, { action: 'EXTENDED', days: body.days }, body.reason);
      return after;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.post('/v1/platform/tenants/:id/trial/end', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = z.object({ version, reason }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const before = await locked(sql, body.version);
      requireTrial(before);
      const after = (await sql.query(
        `UPDATE licenses SET status='EXPIRED',expires_at=least(expires_at,now()),grace_until=NULL,
           approved_by=$1,updated_at=now(),version=version+1 RETURNING *`,
        [user.id],
      ))[0];
      await record(sql, user, tenantId, before, after, { action: 'ENDED' }, body.reason);
      return after;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  app.post('/v1/platform/tenants/:id/trial/convert', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = z.object({
      version, commercial: commercialTerms, expiresAt: z.iso.datetime(), nextPaymentAt: z.iso.datetime().nullable().default(null),
      modules: moduleList, maxBranches: z.number().int().min(1).max(1000), maxEmployees: z.number().int().min(1).max(10000), reason,
    }).strict().parse(request.body);
    if (Date.parse(body.expiresAt) <= Date.now()) throw new HttpError(400, 'LICENSE_EXPIRED', 'El vencimiento debe ser futuro');
    const result = await db.tx(async (sql) => {
      const before = await locked(sql, body.version);
      requireTrial(before);
      const after = (await sql.query(
        `UPDATE licenses SET status='ACTIVE',expires_at=$1,grace_until=NULL,max_branches=$2,max_employees=$3,
           entitled_modules=$4,approved_at=now(),approved_by=$5,plan_name=$6,billing_cycle=$7,price_minor=$8,
           currency=$9,next_payment_at=$10,auto_renew=false,updated_at=now(),version=version+1 RETURNING *`,
        [body.expiresAt, body.maxBranches, body.maxEmployees, JSON.stringify([...new Set(body.modules)]), user.id,
          body.commercial.planName, body.commercial.billingCycle, body.commercial.priceMinor, body.commercial.currency,
          body.nextPaymentAt],
      ))[0];
      await record(sql, user, tenantId, before, after, { action: 'CONVERTED' }, body.reason);
      return after;
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
