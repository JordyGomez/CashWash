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
