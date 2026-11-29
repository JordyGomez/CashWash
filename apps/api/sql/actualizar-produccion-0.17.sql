-- CashWash: actualización manual de producción del esquema 15 al 16.
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 15 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 15; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 016_features_support.sql =====
-- 0.17: funcionalidades por empresa, solicitudes a soporte y recuperación de contraseña.
-- Solo añade tablas; no modifica datos existentes salvo fijar la asignación automática
-- desactivada para las empresas que ya operan (no cambia su forma de trabajar sin avisar).

-- Banderas de funcionalidad por empresa. Sin fila = valor predeterminado del catálogo.
CREATE TABLE tenant_features (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  feature_key text NOT NULL CHECK (feature_key ~ '^[a-z][a-z_]{1,39}$'),
  enabled boolean NOT NULL,
  updated_by uuid REFERENCES auth_users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, feature_key)
);
ALTER TABLE tenant_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_features FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_features
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
INSERT INTO tenant_features(tenant_id, feature_key, enabled) SELECT id, 'auto_assign', false FROM tenants;

-- Solicitudes de las empresas a soporte (usuarios nuevos, recuperación, permisos, etc.).
CREATE TABLE support_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  requester_id uuid NOT NULL REFERENCES auth_users(id),
  kind text NOT NULL CHECK (kind IN ('NEW_USER', 'ACCESS_RECOVERY', 'PERMISSION_CHANGE', 'SUSPEND_USER', 'REACTIVATE_USER', 'OTHER')),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 10 AND 2000),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED')),
  assigned_admin_id uuid REFERENCES auth_users(id),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Una misma solicitud abierta no se puede repetir (evita duplicados y avisos excesivos).
CREATE UNIQUE INDEX support_requests_open_once ON support_requests(tenant_id, fingerprint)
  WHERE status IN ('PENDING', 'IN_REVIEW', 'NEEDS_INFO', 'APPROVED');
CREATE INDEX support_requests_queue ON support_requests(status, created_at);
CREATE TABLE support_request_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  request_id uuid NOT NULL REFERENCES support_requests(id),
  actor_id uuid NOT NULL REFERENCES auth_users(id),
  status text NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_request_events_request ON support_request_events(request_id, created_at);
CREATE TRIGGER support_request_events_immutable BEFORE UPDATE OR DELETE ON support_request_events
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
-- En contexto de empresa solo se ven las suyas; el superadmin (sin contexto) ve la cola completa.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['support_requests', 'support_request_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_context_guard ON %I
      USING (nullif(current_setting('app.tenant_id', true), '') IS NULL
             OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (nullif(current_setting('app.tenant_id', true), '') IS NULL
             OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- «Olvidé mi contraseña»: enlaces de un solo uso. Solo se guarda el hash del token.
CREATE TABLE password_resets (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth_users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user ON password_resets(user_id, created_at DESC);

-- Asignación automática: orden en cola esperando lavador y área (sin recursos al recibirla).
ALTER TABLE wash_orders ADD COLUMN assignment_queued_at timestamptz;
CREATE INDEX wash_orders_assignment_queue ON wash_orders(tenant_id, branch_id, assignment_queued_at) WHERE assignment_queued_at IS NOT NULL;

-- Acceso de superadmin con correo y contraseña (decisión de los dueños): una cuenta de plataforma
-- ya no necesita clave de autenticador. Las columnas y los datos existentes se conservan tal cual.
ALTER TABLE auth_users DROP CONSTRAINT auth_users_check;
ALTER TABLE auth_users ADD CONSTRAINT auth_users_account_kind
  CHECK ((platform_admin AND tenant_id IS NULL AND role_id IS NULL AND branch_id IS NULL)
    OR (NOT platform_admin AND tenant_id IS NOT NULL AND role_id IS NOT NULL));

INSERT INTO schema_migrations(version) VALUES (16);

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

-- 0.17 (migración 016): funcionalidades por empresa, solicitudes a soporte y recuperación.
GRANT SELECT, INSERT, UPDATE ON tenant_features, support_requests, password_resets TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON tenant_features, support_requests, password_resets FROM cashwash_runtime;
GRANT SELECT, INSERT ON support_request_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON support_request_events FROM cashwash_runtime;

COMMIT;
-- Comprobación: debe devolver 16.
SELECT max(version) AS schema_version FROM schema_migrations;
