import { randomUUID } from 'node:crypto';
import { connectDatabase } from './database.js';
import { encryptSecret, hashPassword, newPassword, newTotpSecret } from './security.js';
import { founderEmails } from '../../../packages/shared/src/founders.js';
import { resolve } from 'node:path';

const email = process.argv[2]?.toLowerCase();
if (!email || !(founderEmails as readonly string[]).includes(email)) throw new Error('Indica un correo fundador autorizado como argumento');
if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Aprovisionamiento requiere terminal interactiva privada; no redirigir a logs');
const secret = newTotpSecret();
// Valida la clave antes de abrir la base o generar una cuenta.
const encrypted = encryptSecret(secret, process.env.MFA_ENCRYPTION_KEY);
const initialPassword = newPassword();
const encoded = await hashPassword(initialPassword);
const db = await connectDatabase({ url: process.env.DATABASE_URL, dataDir: resolve('.local/database'), production: process.env.NODE_ENV === 'production' });
try {
  await db.tx((sql) => sql.query('INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret,must_change_password) VALUES ($1,$2,$3,$4,true,$5,true)', [randomUUID(), email, encoded, email, encrypted]));
  console.log('Cuenta creada. Guarda estos datos ahora en tu gestor seguro; no se repetirán.');
  console.log('Contraseña inicial:', initialPassword);
  console.log('Secreto TOTP (registrar en autenticador):', secret);
  console.log('Cambio inicial obligatorio. La clave MFA_ENCRYPTION_KEY debe conservarse en el gestor de secretos.');
} finally { await db.close(); }
