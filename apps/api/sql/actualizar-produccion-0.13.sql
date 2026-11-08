-- CashWash: actualización manual de producción del esquema 11 al 12.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 11 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 11; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 012_terms_revision.sql =====
-- 0.13: los términos pueden tener más de una revisión el mismo día (AAAA-MM-DD o AAAA-MM-DD.N).
ALTER TABLE terms_acceptances DROP CONSTRAINT terms_acceptances_version_check;
ALTER TABLE terms_acceptances ADD CONSTRAINT terms_acceptances_version_check
  CHECK (version ~ '^\d{4}-\d{2}-\d{2}(\.\d{1,3})?$');

-- Ciclo de vida automático de la licencia: el sistema la vence solo y avisa por correo.
-- Las acciones automáticas quedan en la auditoría sin persona (actor vacío = «Sistema CashWash»).
ALTER TABLE audit_events ALTER COLUMN actor_id DROP NOT NULL;

-- La cola de correos sirve también para «licencia vencida» y «sistema activado».
ALTER TABLE payment_reminders
  ADD COLUMN kind text NOT NULL DEFAULT 'PAYMENT_DUE'
    CHECK (kind IN ('PAYMENT_DUE','LICENSE_EXPIRED','LICENSE_ACTIVATED','LICENSE_REACTIVATED')),
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object');
ALTER TABLE payment_reminders DROP CONSTRAINT IF EXISTS payment_reminders_tenant_id_due_at_offset_days_channel_key;
ALTER TABLE payment_reminders ADD CONSTRAINT payment_reminders_unique_notice
  UNIQUE (tenant_id, kind, due_at, offset_days, channel);

INSERT INTO schema_migrations(version) VALUES (12);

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
-- Comprobación: debe devolver 12.
SELECT max(version) AS schema_version FROM schema_migrations;
