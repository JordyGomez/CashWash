// Genera un script SQL único para actualizar producción sin terminal: migraciones pendientes +
// permisos del runtime, en una sola transacción y solo desde el esquema exacto indicado.
// Uso: node scripts/build-upgrade-sql.mjs [desde] [hasta] [archivo]
// Por defecto: 6 → 8 (apps/api/sql/actualizar-produccion-0.9.sql).
import { readFile, writeFile } from 'node:fs/promises';
const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');
const migrations = ['001_platform', '002_wash_operations', '003_cash_payments', '004_controlled_access', '005_license_commercial_terms',
  '006_wash_bays', '007_subscription_payments', '008_platform_commercial', '009_tenant_deletion', '010_support_sessions', '011_terms_release_notes', '012_terms_revision', '013_license_periods', '014_superadmin_mfa_login_throttle', '015_security_hardening', '016_features_support'];
const from = Number(process.argv[2] ?? 6), to = Number(process.argv[3] ?? 8);
const output = process.argv[4] ?? 'apps/api/sql/actualizar-produccion-0.9.sql';
const steps = [];
for (let version = from + 1; version <= to; version++) {
  const name = migrations[version - 1];
  steps.push(`-- ===== ${name}.sql =====\n` + await read(`apps/api/migrations/${name}.sql`), `INSERT INTO schema_migrations(version) VALUES (${version});\n`);
}
const parts = [
  `-- CashWash: actualización manual de producción del esquema ${from} al ${to}.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM ${from} THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema ${from}; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;
`,
  ...steps,
  '-- ===== runtime-grants.sql =====\n' + await read('apps/api/sql/runtime-grants.sql'),
  `COMMIT;\n-- Comprobación: debe devolver ${to}.\nSELECT max(version) AS schema_version FROM schema_migrations;\n`,
];
await writeFile(new URL('../' + output, import.meta.url), parts.join('\n'));
console.log(output + ' generado');
