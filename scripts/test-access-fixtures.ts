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
