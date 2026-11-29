import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Database, Sql } from './database.js';
import type { CurrentUser } from './platform-auth.js';
import { platformAdmin, platformAudit } from './platform-auth.js';
import { HttpError, requireValue } from './errors.js';
import { featureDefinitions, featureKeys, type FeatureKey } from '../../../packages/shared/src/features.js';
import { moduleDefinitions, type ModuleKey } from '../../../packages/shared/src/modules.js';

// Decisión centralizada de qué funcionalidades tiene cada empresa. Fuentes de verdad:
// - banderas en tenant_features (sin fila = valor predeterminado del catálogo);
// - «payment_reminders» usa la columna existente licenses.payment_reminders;
// - módulos contratados en licenses.entitled_modules (facturación, empleados…).
type LicenseLike = { payment_reminders?: boolean | null; entitled_modules: string[] };
export type FeatureState = Record<FeatureKey, boolean>;

/** Estado efectivo de cada bandera para la empresa del contexto RLS actual. */
export async function featureState(sql: Sql, license: LicenseLike): Promise<FeatureState> {
  const rows = await sql.query<{ feature_key: string; enabled: boolean }>('SELECT feature_key,enabled FROM tenant_features');
  const saved = new Map(rows.map((r) => [r.feature_key, r.enabled]));
  const state = {} as FeatureState;
  for (const key of featureKeys) {
    const definition = featureDefinitions[key] as { defaultEnabled: boolean; essential?: boolean };
    state[key] = definition.essential ? true
      : key === 'payment_reminders' ? license.payment_reminders !== false
        : saved.get(key) ?? definition.defaultEnabled;
  }
  return state;
}
/** Bloquea en la API una función desactivada, aunque la interfaz la oculte. */
export async function requireFeature(sql: Sql, key: FeatureKey) {
  const definition = featureDefinitions[key] as { essential?: boolean; defaultEnabled: boolean };
  if (definition.essential) return;
  if (key === 'payment_reminders') return;
  const row = (await sql.query<{ enabled: boolean }>('SELECT enabled FROM tenant_features WHERE feature_key=$1', [key]))[0];
  if (!(row?.enabled ?? definition.defaultEnabled))
    throw new HttpError(403, 'FEATURE_DISABLED', 'Esta función no está activa para tu empresa. Escríbenos desde Soporte si la necesitas.');
}

/** Requisito pendiente de una bandera, con explicación en lenguaje sencillo, o null. */
function unmet(key: FeatureKey, features: FeatureState, modules: Set<string>) {
  const requires = (featureDefinitions[key] as { requires?: readonly string[] }).requires ?? [];
  for (const need of requires) {
    if (need.startsWith('module:')) {
      const module = need.slice(7);
      if (!modules.has(module)) return 'requiere el módulo «' + moduleLabels[module as ModuleKey] + '»';
    } else if (!features[need as FeatureKey]) return 'requiere «' + featureDefinitions[need as FeatureKey].label + '»';
  }
  return null;
}
export const moduleLabels: Record<ModuleKey, string> = {
  operations: 'Operación', billing: 'Caja y cobros', inventory: 'Inventario', beverages: 'Bebidas', memberships: 'Membresías',
  appointments: 'Citas', employees: 'Equipo y empleados', commissions: 'Comisiones', tips: 'Propinas', mobile_wash: 'Lavado a domicilio',
  loyalty: 'Fidelización', detailing: 'Detallado', photos: 'Fotos', notifications: 'Notificaciones', expenses: 'Gastos',
  advanced_reports: 'Reportes avanzados', electronic_invoicing: 'Facturación electrónica', integrated_terminals: 'Terminales integradas',
};

export function registerFeatureAdmin(app: FastifyInstance, db: Database, currentUser: CurrentUser) {
  const admin = platformAdmin(currentUser);
  const tenantOf = (request: FastifyRequest) => z.uuid().parse((request.params as { id: string }).id);

  async function snapshot(sql: Sql) {
    const license = requireValue((await sql.query<LicenseLike & { version: number }>('SELECT entitled_modules,payment_reminders,version FROM licenses'))[0]);
    const features = await featureState(sql, license);
    const modules = new Set(license.entitled_modules);
    const changes = await sql.query<{ feature_key: string; updated_at: string; updated_by_name: string | null }>(
      `SELECT f.feature_key,f.updated_at,u.display_name AS updated_by_name
       FROM tenant_features f LEFT JOIN auth_users u ON u.id=f.updated_by WHERE f.updated_by IS NOT NULL`);
    const changed = new Map(changes.map((c) => [c.feature_key, c]));
    return {
      version: license.version,
      features: featureKeys.map((key) => {
        const d = featureDefinitions[key] as { label: string; description: string; category: string; essential?: boolean; requires?: readonly string[] };
        return {
          key, label: d.label, description: d.description, category: d.category, essential: Boolean(d.essential),
          enabled: features[key], blockedBy: features[key] ? null : unmet(key, features, modules),
          requires: d.requires ?? [], updatedAt: changed.get(key)?.updated_at ?? null, updatedBy: changed.get(key)?.updated_by_name ?? null,
        };
      }),
      modules: (Object.keys(moduleDefinitions) as ModuleKey[]).map((key) => ({
        key, label: moduleLabels[key], essential: moduleDefinitions[key].essential, available: moduleDefinitions[key].available,
        dependencies: moduleDefinitions[key].dependencies, entitled: modules.has(key),
      })),
    };
  }

  app.get('/v1/platform/tenants/:id/features', async (request, reply) => {
    await admin(request);
    const tenantId = tenantOf(request);
    return reply.header('Cache-Control', 'no-store').send(await db.tx(snapshot, tenantId));
  });

  app.patch('/v1/platform/tenants/:id/features', async (request, reply) => {
    const user = await admin(request), tenantId = tenantOf(request);
    const body = z.object({
      version: z.number().int().positive(),
      features: z.partialRecord(z.enum(featureKeys as [FeatureKey, ...FeatureKey[]]), z.boolean()).default({}),
      modules: z.partialRecord(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]]), z.boolean()).default({}),
      reason: z.string().trim().min(10).max(500),
    }).strict().parse(request.body);
    if (!Object.keys(body.features).length && !Object.keys(body.modules).length)
      throw new HttpError(400, 'NO_CHANGES', 'No hay cambios que guardar');
    const result = await db.tx(async (sql) => {
      const license = requireValue((await sql.query<LicenseLike & { version: number }>('SELECT entitled_modules,payment_reminders,version FROM licenses FOR UPDATE'))[0]);
      if (license.version !== body.version)
        throw new HttpError(409, 'STALE_VERSION', 'Otra persona cambió esta empresa. Vuelve a abrir sus funcionalidades.');
      const before = await featureState(sql, license);
      // Estado propuesto, para validar dependencias antes de guardar nada.
      const modules = new Set(license.entitled_modules);
      for (const [key, on] of Object.entries(body.modules) as [ModuleKey, boolean][]) {
        const d = moduleDefinitions[key];
        if (d.essential && !on) throw new HttpError(409, 'ESSENTIAL_MODULE', '«' + moduleLabels[key] + '» es imprescindible y no se puede desactivar');
        if (on && !d.available) throw new HttpError(409, 'MODULE_NOT_IMPLEMENTED', '«' + moduleLabels[key] + '» todavía no está disponible');
        if (on) modules.add(key); else modules.delete(key);
      }
      const after = { ...before, ...body.features } as FeatureState;
      const conflicts: string[] = [];
      for (const [key, on] of Object.entries(body.features) as [FeatureKey, boolean][]) {
        if (!on && (featureDefinitions[key] as { essential?: boolean }).essential)
          conflicts.push('«' + featureDefinitions[key].label + '» es imprescindible (recuperación de acceso) y no se puede desactivar');
      }
      for (const key of featureKeys) {
        if (!after[key]) continue;
        const missing = unmet(key, after, modules);
        if (missing) conflicts.push('«' + featureDefinitions[key].label + '» ' + missing);
      }
      for (const key of modules) {
        const deps = moduleDefinitions[key as ModuleKey]?.dependencies ?? [];
        for (const dep of deps) if (!modules.has(dep)) conflicts.push('«' + moduleLabels[key as ModuleKey] + '» requiere «' + moduleLabels[dep as ModuleKey] + '»');
      }
      // Se explica el conflicto antes de aplicar nada.
      if (conflicts.length) throw new HttpError(409, 'FEATURE_DEPENDENCY', 'No se aplicó ningún cambio: ' + [...new Set(conflicts)].join('; ') + '.');
      for (const [key, on] of Object.entries(body.features) as [FeatureKey, boolean][]) {
        if (key === 'payment_reminders') continue;
        await sql.query(
          `INSERT INTO tenant_features(tenant_id,feature_key,enabled,updated_by,updated_at) VALUES ($1,$2,$3,$4,now())
           ON CONFLICT (tenant_id,feature_key) DO UPDATE SET enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=now()`,
          [tenantId, key, on, user.id]);
      }
      const reminders = body.features.payment_reminders;
      await sql.query(
        'UPDATE licenses SET entitled_modules=$1,payment_reminders=coalesce($2,payment_reminders),updated_at=now(),version=version+1',
        [JSON.stringify([...modules]), reminders ?? null]);
      // Un módulo que deja de estar contratado se apaga también para la empresa; sus datos se conservan.
      for (const [key, on] of Object.entries(body.modules)) if (!on)
        await sql.query('UPDATE tenant_modules SET enabled=false WHERE module_key=$1', [key]);
      const details = { reason: body.reason, features: body.features, modules: body.modules, before };
      await sql.query('INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES ($1,$2,$3,$4,$5,$6)',
        [randomUUID(), tenantId, user.id, 'features.updated', tenantId, JSON.stringify(details)]);
      await platformAudit(sql, user.id, 'features.updated', tenantId, details);
      return snapshot(sql);
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
