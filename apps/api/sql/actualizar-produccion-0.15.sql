-- CashWash: actualización manual de producción del esquema 13 al 14.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 13 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 13; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 014_superadmin_mfa_login_throttle.sql =====
-- 0.15: segundo factor del superadmin y límite de intentos compartido entre instancias.
-- Solo añade columnas y una tabla; no modifica cuentas, contraseñas ni secretos existentes.

-- Alta de un autenticador nuevo para un superadmin que nunca confirmó un código. El secreto
-- pendiente va cifrado (AES-256-GCM, MFA_ENCRYPTION_KEY) y caduca a los 10 minutos.
ALTER TABLE auth_users ADD COLUMN mfa_pending_secret text;
ALTER TABLE auth_users ADD COLUMN mfa_pending_expires_at timestamptz;

-- Intentos de inicio de sesión fallidos, por IP real del cliente y cuenta (si existe). Es global
-- como auth_sessions: se consulta antes de saber la empresa. Se purga en el mantenimiento diario.
CREATE TABLE login_failures (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES auth_users(id),
  client_ip text NOT NULL CHECK (length(client_ip) BETWEEN 1 AND 64),
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_ip ON login_failures(client_ip, failed_at);
CREATE INDEX login_failures_user_ip ON login_failures(user_id, client_ip, failed_at);

INSERT INTO schema_migrations(version) VALUES (14);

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

-- 0.15 (migración 014): intentos fallidos de inicio de sesión; se purgan, no se editan.
GRANT SELECT, INSERT, DELETE ON login_failures TO cashwash_runtime;
REVOKE UPDATE, TRUNCATE ON login_failures FROM cashwash_runtime;

COMMIT;
-- Comprobación: debe devolver 14.
SELECT max(version) AS schema_version FROM schema_migrations;
