import { randomUUID } from 'node:crypto';
import { connectDatabase } from './database.js';
import { hashPassword, newPassword } from './security.js';
import { founderEmails } from '../../../packages/shared/src/founders.js';
import { resolve } from 'node:path';

const email = process.argv[2]?.toLowerCase();
if (!email || !(founderEmails as readonly string[]).includes(email)) throw new Error('Indica un correo fundador autorizado como argumento');
if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Aprovisionamiento requiere terminal interactiva privada; no redirigir a logs');
const initialPassword = newPassword();
const encoded = await hashPassword(initialPassword);
const db = await connectDatabase({ url: process.env.DATABASE_URL, dataDir: resolve('.local/database'), production: process.env.NODE_ENV === 'production' });
try {
  await db.tx((sql) => sql.query('INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,must_change_password) VALUES ($1,$2,$3,$4,true,true)', [randomUUID(), email, encoded, email]));
  console.log('Cuenta creada. Guarda estos datos ahora en tu gestor seguro; no se repetirán.');
  console.log('Contraseña inicial:', initialPassword);
  console.log('Cambio de contraseña obligatorio en el primer acceso.');
} finally { await db.close(); }
