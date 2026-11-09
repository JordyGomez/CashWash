-- CashWash: actualización manual de producción del esquema 12 al 13.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 12 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 12; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 013_license_periods.sql =====
-- 0.14: llegó a `main` como 008_license_periods.sql (PR #3) y se renumeró al integrarse con 008–012.
-- Vigencia calculada desde la activación real. Conserva vencimientos, estados, aprobaciones
-- y pagos existentes: solo añade columnas, amplía los ciclos admitidos y define el cálculo.
ALTER TABLE licenses ADD COLUMN activated_at timestamptz;
ALTER TABLE licenses ADD COLUMN renewal_mode text NOT NULL DEFAULT 'MANUAL'
  CHECK (renewal_mode IN ('MANUAL','AUTOMATIC'));
-- Hasta dónde está cubierta la licencia por la activación o por pagos registrados. Con renovación
-- automática el vencimiento puede adelantarse al pago; un pago cubre primero esos períodos.
ALTER TABLE licenses ADD COLUMN paid_through timestamptz;

-- Ciclos trimestral y semestral, en licencias y en el registro de cobros.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint
    WHERE contype = 'c'
      AND conrelid IN ('licenses'::regclass, 'subscription_payments'::regclass)
      AND pg_get_constraintdef(oid) LIKE '%billing_cycle%' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;
ALTER TABLE licenses ADD CONSTRAINT licenses_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));

-- Meses de cada ciclo; NULL para CUSTOM, que no se calcula.
CREATE FUNCTION license_cycle_months(cycle text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE cycle WHEN 'MONTHLY' THEN 1 WHEN 'QUARTERLY' THEN 3
    WHEN 'SEMIANNUAL' THEN 6 WHEN 'ANNUAL' THEN 12 END
$$;
-- Fin de N períodos contados desde start_at, sumando meses en la hora local del negocio.
-- PostgreSQL ajusta al último día del mes cuando el día no existe (31 ene + 1 mes = 28 o 29 feb),
-- y N períodos se cuentan desde el inicio, no encadenados, para no perder el día original.
CREATE FUNCTION license_period_end(start_at timestamptz, cycle text, periods integer, tz text)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT ((start_at AT TIME ZONE tz) + make_interval(months => periods * license_cycle_months(cycle)))
    AT TIME ZONE tz
$$;
-- Primer fin de período posterior a after_at, avanzando desde current_end.
CREATE FUNCTION license_next_end_after(current_end timestamptz, cycle text, tz text, after_at timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE n integer := 1; result timestamptz;
BEGIN
  IF license_cycle_months(cycle) IS NULL THEN RETURN NULL; END IF;
  LOOP
    result := license_period_end(current_end, cycle, n, tz);
    EXIT WHEN result > after_at OR n >= 1200;
    n := n + 1;
  END LOOP;
  RETURN result;
END $$;

-- Las licencias ya aprobadas se activaron al registrarse la empresa. El propietario de
-- migraciones aplica el backfill y restaura FORCE antes de que el runtime continúe.
ALTER TABLE licenses NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY;
UPDATE licenses l SET activated_at = t.created_at, paid_through = l.expires_at
  FROM tenants t WHERE t.id = l.tenant_id AND l.approved_at IS NOT NULL AND l.activated_at IS NULL
    AND t.deleted_at IS NULL; -- las empresas eliminadas están congeladas (009)
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE licenses FORCE ROW LEVEL SECURITY;

INSERT INTO schema_migrations(version) VALUES (13);

-- ===== runtime-grants.sql =====
-- Ejecutar con el propietario del esquema DESPUÉS de db:migrate.
-- La autenticación de este rol se configura por el operador/gestor de secretos.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cashwash_runtime') THEN
    CREATE ROLE cashwash_runtime LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cashwash_runtime;
GRANT SELECT ON schema_migrations TO cashwash_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, branches, roles, auth_users, auth_sessions, licenses, tenant_modules TO cashwash_runtime;
GRANT SELECT, INSERT ON audit_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, vehicles, services, service_prices, wash_workflows, wash_orders TO cashwash_runtime;
GRANT SELECT, INSERT ON wash_order_lines, wash_order_history TO cashwash_runtime;

GRANT SELECT, INSERT ON cash_registers, internal_sales, payment_receipts, payment_refunds, cash_movements TO cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON cash_sessions TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON cash_registers, internal_sales, payment_receipts, payment_refunds, cash_movements FROM cashwash_runtime;
REVOKE DELETE, TRUNCATE ON cash_sessions FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON access_invitations TO cashwash_runtime;
GRANT SELECT, INSERT ON platform_audit_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON platform_audit_events FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON wash_bays TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON wash_bays FROM cashwash_runtime;

GRANT SELECT, INSERT ON subscription_payments TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON subscription_payments FROM cashwash_runtime;

-- 0.9 (migración 008)
GRANT SELECT, UPDATE ON payment_reminder_settings TO cashwash_runtime;
REVOKE INSERT, DELETE, TRUNCATE ON payment_reminder_settings FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON payment_reminders TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON payment_reminders FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON platform_job_runs TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON platform_job_runs FROM cashwash_runtime;
GRANT SELECT, UPDATE ON platform_beneficiaries TO cashwash_runtime;
REVOKE INSERT, DELETE, TRUNCATE ON platform_beneficiaries FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON revenue_allocations TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON revenue_allocations FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON fiscal_profiles, fiscal_sequences, fiscal_documents TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON fiscal_profiles, fiscal_sequences, fiscal_documents FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON payment_terminals, terminal_payment_intents TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON payment_terminals, terminal_payment_intents FROM cashwash_runtime;

-- 0.10 (migración 009): las empresas no se borran; su archivo de eliminación es inmutable.
REVOKE DELETE, TRUNCATE ON tenants FROM cashwash_runtime;
GRANT SELECT, INSERT ON tenant_deletions TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON tenant_deletions FROM cashwash_runtime;

-- 0.11 (migración 010): historial de accesos de soporte, sin borrado.
GRANT SELECT, INSERT, UPDATE ON support_sessions TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON support_sessions FROM cashwash_runtime;

-- 0.12 (migración 011): aceptaciones de términos, sin edición ni borrado.
GRANT SELECT, INSERT ON terms_acceptances TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON terms_acceptances FROM cashwash_runtime;

COMMIT;
-- Comprobación: debe devolver 13.
SELECT max(version) AS schema_version FROM schema_migrations;
