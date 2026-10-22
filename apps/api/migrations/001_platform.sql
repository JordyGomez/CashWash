CREATE TABLE schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  legal_name text,
  rnc text,
  currency text NOT NULL DEFAULT 'DOP' CHECK (currency = 'DOP'),
  timezone text NOT NULL DEFAULT 'America/Santo_Domingo',
  primary_color text NOT NULL DEFAULT '#0369a1',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE branches (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  address text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE TABLE roles (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  permissions jsonb NOT NULL CHECK (jsonb_typeof(permissions) = 'array'),
  system_role boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, name), UNIQUE (tenant_id, id)
);
-- Almacén de identidad global: nunca expuesto directamente como recurso de API.
CREATE TABLE auth_users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  tenant_id uuid REFERENCES tenants(id),
  role_id uuid,
  branch_id uuid,
  display_name text NOT NULL,
  platform_admin boolean NOT NULL DEFAULT false,
  mfa_secret text,
  mfa_last_step bigint NOT NULL DEFAULT -1,
  must_change_password boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  CHECK ((platform_admin AND tenant_id IS NULL AND role_id IS NULL AND branch_id IS NULL AND mfa_secret IS NOT NULL)
    OR (NOT platform_admin AND tenant_id IS NOT NULL AND role_id IS NOT NULL))
);
CREATE TABLE auth_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth_users(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
CREATE TABLE licenses (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  status text NOT NULL CHECK (status IN ('TRIAL','ACTIVE','PAST_DUE','GRACE_PERIOD','SUSPENDED','CANCELLED','EXPIRED')),
  expires_at timestamptz NOT NULL,
  grace_until timestamptz,
  max_branches integer NOT NULL DEFAULT 1 CHECK (max_branches BETWEEN 1 AND 1000),
  max_employees integer NOT NULL DEFAULT 5 CHECK (max_employees BETWEEN 1 AND 10000),
  entitled_modules jsonb NOT NULL DEFAULT '["operations","employees"]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tenant_modules (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  module_key text NOT NULL,
  enabled boolean NOT NULL,
  PRIMARY KEY (tenant_id, module_key)
);
CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor_id uuid NOT NULL REFERENCES auth_users(id),
  action text NOT NULL,
  resource_id uuid,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_tenant_time ON audit_events(tenant_id, created_at);

-- Identidad configurada SOLO en transacciones del servidor; ausencia => cero filas.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tenants', 'branches', 'roles', 'licenses', 'tenant_modules', 'audit_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (%I = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (%I = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t, CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END, CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END);
  END LOOP;
END $$;

-- No existe una política global de superadmin que pueda saltarse RLS.
-- La administración de licencia usa un tenant explícito y una acción auditada.
CREATE FUNCTION deny_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit is append-only' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
INSERT INTO schema_migrations(version) VALUES (1);
