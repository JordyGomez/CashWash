ALTER TABLE licenses ADD COLUMN approved_at timestamptz;
ALTER TABLE licenses ADD COLUMN approved_by uuid REFERENCES auth_users(id);

-- Conservar contratos y pruebas concedidas expresamente. Las pruebas automáticas
-- anteriores requieren revisión; no se borran empresas, documentos ni movimientos.
-- Solo el propietario de migraciones puede ejecutar este backfill. El bloqueo DDL
-- dura hasta COMMIT; FORCE se restaura antes de que el runtime pueda continuar.
ALTER TABLE licenses NO FORCE ROW LEVEL SECURITY;
DO $$ DECLARE tenant uuid; BEGIN
  FOR tenant IN SELECT tenant_id FROM licenses LOOP
    PERFORM set_config('app.tenant_id', tenant::text, true);
    UPDATE licenses SET approved_at=updated_at
      WHERE tenant_id=tenant AND (status <> 'TRIAL' OR EXISTS (SELECT 1 FROM audit_events WHERE audit_events.tenant_id=tenant AND action='license.updated'));
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
ALTER TABLE licenses FORCE ROW LEVEL SECURITY;

CREATE TABLE access_invitations (
  id uuid PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('BUSINESS','FOUNDER')),
  email text NOT NULL CHECK (email=lower(email)),
  token_hash text NOT NULL UNIQUE,
  license_terms jsonb,
  issued_by uuid REFERENCES auth_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  mfa_secret text,
  challenge_hash text,
  challenge_expires_at timestamptz,
  CHECK ((purpose='BUSINESS' AND license_terms IS NOT NULL AND issued_by IS NOT NULL)
      OR (purpose='FOUNDER' AND license_terms IS NULL AND email IN ('jordygtbusiness@gmail.com','yordilewis@gmail.com')))
);
CREATE INDEX access_invitations_expiry ON access_invitations(expires_at);
CREATE TABLE platform_audit_events (
  id uuid PRIMARY KEY,
  actor_id uuid REFERENCES auth_users(id),
  action text NOT NULL,
  resource_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER platform_audit_immutable BEFORE UPDATE OR DELETE ON platform_audit_events
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
