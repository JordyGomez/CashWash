-- CashWash: actualización manual de producción del esquema 9 al 10.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 9 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 9; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 010_support_sessions.sql =====
-- 0.11: modo soporte de LosYordis. Un superadmin entra al panel de una empresa con una
-- cuenta de soporte propia de esa empresa (así cada acción queda firmada y cumple las
-- referencias compuestas por empresa), con tiempo límite, motivo y registro visible para
-- el cliente. La cuenta no tiene contraseña conocida: solo se usa con sesiones de soporte.

ALTER TABLE auth_users ADD COLUMN support_admin_id uuid REFERENCES auth_users(id);
ALTER TABLE auth_users ADD CONSTRAINT auth_users_support_account
  CHECK (support_admin_id IS NULL OR (NOT platform_admin AND tenant_id IS NOT NULL));
CREATE UNIQUE INDEX auth_users_support_unique ON auth_users(tenant_id, support_admin_id)
  WHERE support_admin_id IS NOT NULL;

CREATE TABLE support_sessions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  admin_id uuid NOT NULL REFERENCES auth_users(id),
  support_user_id uuid NOT NULL,
  admin_name text NOT NULL CHECK (length(btrim(admin_name)) BETWEEN 1 AND 120),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('ENDED','REPLACED')),
  FOREIGN KEY (tenant_id, support_user_id) REFERENCES auth_users(tenant_id, id),
  CHECK (expires_at > started_at AND expires_at <= started_at + interval '2 hours'),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
CREATE INDEX support_sessions_recent ON support_sessions(tenant_id, started_at DESC, id DESC);
CREATE INDEX support_sessions_open ON support_sessions(tenant_id) WHERE ended_at IS NULL;

-- Historial: solo puede cerrarse una vez; nada más cambia y nada se borra.
CREATE FUNCTION guard_support_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.ended_at IS NOT NULL
     OR (NEW.id,NEW.tenant_id,NEW.admin_id,NEW.support_user_id,NEW.admin_name,NEW.reason,NEW.started_at,NEW.expires_at)
        IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.admin_id,OLD.support_user_id,OLD.admin_name,OLD.reason,OLD.started_at,OLD.expires_at) THEN
    RAISE EXCEPTION 'support session history is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_session_guard BEFORE UPDATE ON support_sessions
  FOR EACH ROW EXECUTE FUNCTION guard_support_session();
CREATE TRIGGER support_session_no_delete BEFORE DELETE ON support_sessions
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

ALTER TABLE support_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_sessions
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

INSERT INTO schema_migrations(version) VALUES (10);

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

COMMIT;
-- Comprobación: debe devolver 10.
SELECT max(version) AS schema_version FROM schema_migrations;
