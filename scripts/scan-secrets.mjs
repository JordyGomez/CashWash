// Escaneo de secretos sin dependencias externas. Uso:
//   node scripts/scan-secrets.mjs            → archivos versionados
//   node scripts/scan-secrets.mjs --history  → además, todo el historial de Git
// Sale con código 1 si encuentra algo; nunca imprime el valor completo, solo dónde está.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const patterns = [
  ['Clave de Resend', /\bre_[A-Za-z0-9]{20,}\b/],
  ['Clave de Stripe', /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/],
  ['Clave de AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['Token de GitHub', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ['Token de Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Token de Vercel', /\bvercel_[A-Za-z0-9]{20,}\b/],
  ['Contraseña de Neon', /\bnpg_[A-Za-z0-9]{10,}\b/],
  ['Clave privada', /-----BEGIN (RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['URL de base con contraseña', /\bpostgres(ql)?:\/\/[^:\s/@'"]+:[^@\s'"]{8,}@(?!127\.0\.0\.1|localhost)[a-z0-9.-]+/i],
  ['JWT', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ['Clave hex de 32 bytes asignada', /(MFA_ENCRYPTION_KEY|CRON_SECRET|RESEND_API_KEY)\s*[=:]\s*['"]?[A-Za-z0-9_-]{24,}/],
];
// Valores de ejemplo usados en pruebas y documentación (no son secretos).
const allowed = [/a{64}/, /example\.test/, /placeholder/i, /proxy-injected/];
const findings = [];
function scan(text, where) {
  text.split('\n').forEach((line, index) => {
    if (allowed.some((ok) => ok.test(line))) return;
    for (const [name, pattern] of patterns) {
      const match = pattern.exec(line);
      if (match) findings.push(`${where}:${index + 1} — ${name} (${match[0].slice(0, 6)}…)`);
    }
  });
}
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  .filter((f) => !/(^|\/)(package-lock\.json|sbom\.cdx\.json)$|\.(png|jpg|jpeg|gif|ico|woff2?|pdf)$/i.test(f));
for (const file of files) {
  try { scan(readFileSync(file, 'utf8'), file); } catch { /* archivo binario o eliminado */ }
}
if (process.argv.includes('--history')) {
  const log = execFileSync('git', ['log', '--all', '-p', '--no-color', '--format=commit %H'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 512 });
  let commit = '';
  for (const chunk of log.split('\n')) {
    if (chunk.startsWith('commit ')) { commit = chunk.slice(7, 19); continue; }
    if (chunk.startsWith('+') && !chunk.startsWith('+++')) scan(chunk.slice(1), 'historial ' + commit);
  }
}
if (findings.length) {
  console.error('Posibles secretos encontrados (revocar y rotar si son reales; borrarlos del código no basta):');
  for (const f of [...new Set(findings)]) console.error(' - ' + f);
  process.exit(1);
}
console.log('Escaneo de secretos: sin hallazgos' + (process.argv.includes('--history') ? ' (archivos e historial completo).' : ' (archivos versionados).'));
