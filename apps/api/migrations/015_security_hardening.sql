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
