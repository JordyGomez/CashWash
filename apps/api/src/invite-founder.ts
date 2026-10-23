import { connectDatabase } from './database.js';
import { issueFounderInvitation } from './founder-invitation.js';

if (!process.stdin.isTTY || !process.stdout.isTTY)
  throw new Error('Usa una terminal privada interactiva; no redirigir a logs');
const email = process.argv[2]?.toLowerCase();
if (!email) throw new Error('Indica el correo fundador');
const db = await connectDatabase({
  url: process.env.DATABASE_URL,
  production: process.env.NODE_ENV === 'production',
});
try {
  const result = await issueFounderInvitation(db, email);
  console.log('Invitación de fundador (48 horas, un solo uso):', result.invitationCode);
  console.log(
    'Usarla en /superadmin/activar. Guardar y entregar de forma privada; no enviar por chat ni publicar.',
  );
} finally {
  await db.close();
}
