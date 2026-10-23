import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import { founderEmails } from './access.js';
import { newToken, tokenHash } from './security.js';

// Uso exclusivo del operador con acceso privado a la base y al gestor de secretos.
// No se invoca desde una ruta pública ni se concede privilegio por coincidir el correo.
export async function issueFounderInvitation(db: Database, email: string) {
  if (!(founderEmails as readonly string[]).includes(email))
    throw new Error('FOUNDER_EMAIL_REQUIRED');
  const token = newToken(),
    id = randomUUID();
  await db.tx(async (sql) => {
    await sql.query("SELECT pg_advisory_xact_lock(hashtext('cashwash:founder:' || $1::text))", [
      email,
    ]);
    if ((await sql.query('SELECT id FROM auth_users WHERE email=$1', [email])).length)
      throw new Error('FOUNDER_ACCOUNT_EXISTS');
    await sql.query(
      "UPDATE access_invitations SET revoked_at=now() WHERE purpose='FOUNDER' AND email=$1 AND consumed_at IS NULL AND revoked_at IS NULL",
      [email],
    );
    await sql.query(
      "INSERT INTO access_invitations(id,purpose,email,token_hash,expires_at) VALUES($1,'FOUNDER',$2,$3,now()+interval '48 hours')",
      [id, email, tokenHash(token)],
    );
    await sql.query(
      "INSERT INTO platform_audit_events(id,action,resource_id,details) VALUES($1,'founder.invited',$2,$3)",
      [randomUUID(), id, JSON.stringify({ email })],
    );
  });
  return { id, email, invitationCode: token };
}
