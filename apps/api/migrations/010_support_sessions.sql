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
