-- 0.12: aceptación registrada de términos y condiciones y control de «Novedades».

-- Cada aceptación de una versión de los términos por una persona de la empresa.
CREATE TABLE terms_acceptances (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL,
  version text NOT NULL CHECK (version ~ '^\d{4}-\d{2}-\d{2}$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  context text NOT NULL CHECK (context IN ('SIGNUP','INVITATION','OWNER_ACCESS','IN_APP')),
  UNIQUE (tenant_id, user_id, version),
  FOREIGN KEY (tenant_id, user_id) REFERENCES auth_users(tenant_id, id)
);
CREATE TRIGGER terms_acceptances_immutable BEFORE UPDATE OR DELETE ON terms_acceptances
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
ALTER TABLE terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE terms_acceptances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON terms_acceptances
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Última versión de «Novedades» que vio cada persona. Las cuentas que ya existían verán
-- las novedades desde 0.11; las nuevas empiezan sin pendientes (NULL = marcar al entrar).
ALTER TABLE auth_users ADD COLUMN release_notes_seen text
  CHECK (release_notes_seen IS NULL OR release_notes_seen ~ '^\d+\.\d+\.\d+$');
UPDATE auth_users SET release_notes_seen='0.10.0' WHERE tenant_id IS NOT NULL;
