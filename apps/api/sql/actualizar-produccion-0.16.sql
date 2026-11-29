-- CashWash: actualización manual de producción del esquema 14 al 15.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 14 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 14; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 015_security_hardening.sql =====
-- 0.16: endurecimiento de seguridad (se integra con la 014 de Yordi Lewis: MFA y login_failures). Solo añade tablas, columnas, políticas y permisos;
-- no modifica ni borra datos existentes.

-- Intentos de acceso fallidos, persistentes entre instancias serverless. La clave es un hash
-- (correo o IP), nunca el valor en claro. Bloqueo progresivo con «locked_until».
CREATE TABLE auth_throttle (
  key text PRIMARY KEY CHECK (key ~ '^[a-z]{2,8}:[0-9a-f]{64}$'),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_throttle_updated ON auth_throttle(updated_at);

-- Límite por cuenta del login según el correo escrito (hash), exista o no la cuenta: evita que
-- el bloqueo revele qué correos tienen cuenta. Las filas anteriores conservan su user_id.
ALTER TABLE login_failures ADD COLUMN account_key text CHECK (account_key IS NULL OR account_key ~ '^[0-9a-f]{64}$');
CREATE INDEX login_failures_account_ip ON login_failures(account_key, client_ip, failed_at);

-- Registro de seguridad de la plataforma: intentos fallidos, bloqueos, accesos de superadmin.
-- Append-only; nunca guarda contraseñas, tokens ni IP en claro (solo su hash).
CREATE TABLE security_events (
  id uuid PRIMARY KEY,
  event text NOT NULL CHECK (event ~ '^[a-z][a-z_.]{2,59}$'),
  outcome text NOT NULL CHECK (outcome IN ('BLOCKED', 'FAILED', 'SUCCEEDED', 'DETECTED')),
  user_id uuid,
  tenant_id uuid,
  ip_hash text CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{64}$'),
  request_id text CHECK (request_id IS NULL OR length(request_id) <= 64),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_recent ON security_events(created_at DESC, id DESC);
CREATE TRIGGER security_events_immutable BEFORE UPDATE OR DELETE ON security_events
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- Inactividad de sesión: la API rechaza sesiones sin uso reciente (30 min superadmin, 2 h resto).
ALTER TABLE auth_sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();

-- Defensa en profundidad: tablas globales que también guardan datos de empresas. Dentro de una
-- transacción de empresa (app.tenant_id definido) solo se ven sus filas y las globales (tenant_id
-- NULL, por ejemplo superadmins); sin contexto (login, plataforma, trabajos) se mantiene el acceso.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['auth_users', 'access_invitations', 'payment_reminders', 'revenue_allocations', 'tenant_deletions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_context_guard ON %I
      USING (nullif(current_setting('app.tenant_id', true), '') IS NULL OR tenant_id IS NULL
             OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (nullif(current_setting('app.tenant_id', true), '') IS NULL OR tenant_id IS NULL
             OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

INSERT INTO schema_migrations(version) VALUES (15);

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

-- 0.15 (migración 014, Yordi Lewis): intentos fallidos de inicio de sesión; se purgan, no se editan.
GRANT SELECT, INSERT, DELETE ON login_failures TO cashwash_runtime;
REVOKE UPDATE, TRUNCATE ON login_failures FROM cashwash_runtime;

-- 0.16 (migración 015): mínimo privilegio. El runtime solo borra sesiones, precios de servicio
-- reemplazados y contadores de intentos; el resto de datos de negocio nunca se borra.
REVOKE DELETE, TRUNCATE ON branches, roles, auth_users, licenses, tenant_modules, customers, vehicles, services, wash_workflows, wash_orders FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth_throttle TO cashwash_runtime;
REVOKE TRUNCATE ON auth_throttle FROM cashwash_runtime;
GRANT SELECT, INSERT ON security_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON security_events FROM cashwash_runtime;

COMMIT;
-- Comprobación: debe devolver 15.
SELECT max(version) AS schema_version FROM schema_migrations;
