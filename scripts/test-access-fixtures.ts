import { randomUUID } from 'node:crypto';
import type { Database } from '../apps/api/src/database.js';
import type { LicenseTerms } from '../apps/api/src/access.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

// Únicamente pruebas con bases efímeras. No se importa desde la aplicación.
const admins = new WeakMap<Database, Promise<string>>();
export function fixtureAdmin(db: Database) {
  let pending = admins.get(db);
  if (!pending) {
    const id = randomUUID();
    pending = db.tx(async (sql) => {
      await sql.query(
        'INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret) VALUES($1,$2,$3,$4,true,$5)',
        [
          id,
          randomUUID() + '@example.test',
          'fixture-no-password-login',
          'Operador de pruebas',
          'fixture-no-mfa-login',
        ],
      );
      return id;
    });
    admins.set(db, pending);
  }
  return pending;
}
export async function testInvitation(
  db: Database,
  email: string,
  overrides: Partial<LicenseTerms> = {},
) {
  const issuer = await fixtureAdmin(db),
    token = newToken(),
    id = randomUUID();
  const terms: LicenseTerms = {
    status: 'TRIAL',
    renewalMode: 'MANUAL',
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    maxBranches: 1,
    maxEmployees: 5,
    modules: ['operations', 'employees', 'billing'],
    commercial: { planName: 'Personalizado', billingCycle: 'CUSTOM', priceMinor: null, currency: 'DOP' },
    ...overrides,
  };
  await db.tx((sql) =>
    sql.query(
      "INSERT INTO access_invitations(id,purpose,email,token_hash,license_terms,issued_by,expires_at) VALUES($1,'BUSINESS',$2,$3,$4,$5,now()+interval '1 hour')",
      [id, email, tokenHash(token), JSON.stringify(terms), issuer],
    ),
  );
  return { id, invitationCode: token, issuer, terms };
}

/**
 * Alta de personal como en producción desde 0.17: la crea un superadmin con
 * POST /v1/platform/tenants/:id/users (los dueños ya no crean cuentas). Devuelve una respuesta
 * con la forma anterior (initialPassword) para que las pruebas de otros módulos sigan igual.
 */
const adminTokens = new WeakMap<Database, Promise<string>>();
export async function hire(
  app: { inject: (options: Record<string, unknown>) => Promise<{ statusCode: number; body: string; headers: Record<string, unknown>; json: () => any }> },
  db: Database,
  ownerToken: string,
  body: { name: string; branchId: string | null; roleId: string },
) {
  let token = adminTokens.get(db);
  if (!token) {
    token = (async () => {
      const value = newToken(), adminId = await fixtureAdmin(db);
      await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '8 hours')", [tokenHash(value), adminId]));
      return value;
    })();
    adminTokens.set(db, token);
  }
  const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: 'Bearer ' + ownerToken }, remoteAddress: '10.250.0.1' });
  const response = await app.inject({
    method: 'POST', url: '/v1/platform/tenants/' + me.json().tenantId + '/users', remoteAddress: '10.250.0.2',
    headers: { authorization: 'Bearer ' + await token },
    payload: { ...body, reason: 'Alta solicitada por la empresa a soporte (prueba)' },
  });
  return {
    statusCode: response.statusCode, body: response.body, headers: response.headers,
    json: () => { const data = response.json(); return data.temporaryPassword ? { ...data, initialPassword: data.temporaryPassword } : data; },
  };
}

/** Empresa en modo de asignación manual (como las que ya existían antes de 0.17). */
export async function manualAssignment(db: Database, tenantId: string) {
  await db.tx((sql) => sql.query("INSERT INTO tenant_features(tenant_id,feature_key,enabled) VALUES ($1,'auto_assign',false) ON CONFLICT (tenant_id,feature_key) DO UPDATE SET enabled=false", [tenantId]), tenantId);
}
