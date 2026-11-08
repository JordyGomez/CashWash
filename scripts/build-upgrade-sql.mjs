// Genera apps/api/sql/actualizar-produccion-0.9.sql: migraciones 007 y 008 + permisos del runtime,
// en una sola transacción, solo si la base está exactamente en el esquema 6.
// Uso: node scripts/build-upgrade-sql.mjs
import { readFile, writeFile } from 'node:fs/promises';
const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');
const parts = [
  `-- CashWash: actualización manual de producción del esquema 6 (0.8) al 8 (0.9).
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 6; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;
`,
  '-- ===== 007_subscription_payments.sql =====\n' + await read('apps/api/migrations/007_subscription_payments.sql'),
  "INSERT INTO schema_migrations(version) VALUES (7);\n",
  '-- ===== 008_platform_commercial.sql =====\n' + await read('apps/api/migrations/008_platform_commercial.sql'),
  "INSERT INTO schema_migrations(version) VALUES (8);\n",
  '-- ===== runtime-grants.sql =====\n' + await read('apps/api/sql/runtime-grants.sql'),
  "COMMIT;\n-- Comprobación: debe devolver 8.\nSELECT max(version) AS schema_version FROM schema_migrations;\n",
];
await writeFile(new URL('../apps/api/sql/actualizar-produccion-0.9.sql', import.meta.url), parts.join('\n'));
console.log('apps/api/sql/actualizar-produccion-0.9.sql generado');
