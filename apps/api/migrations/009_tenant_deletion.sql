-- 0.10: eliminación de empresas con archivo permanente.
-- «Eliminar» nunca borra filas: la empresa queda marcada, sus cuentas se desactivan y se
-- guarda una copia completa e inmutable de todos sus datos. Las tablas históricas ya son
-- append-only, así que los datos originales también se conservan.

ALTER TABLE tenants
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES auth_users(id),
  ADD CONSTRAINT tenants_deletion_actor CHECK ((deleted_at IS NULL) = (deleted_by IS NULL));

CREATE TABLE tenant_deletions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id),
  tenant_name text NOT NULL,
  deleted_by uuid NOT NULL REFERENCES auth_users(id),
  deleted_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500),
  row_counts jsonb NOT NULL CHECK (jsonb_typeof(row_counts) = 'object'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE INDEX tenant_deletions_recent ON tenant_deletions(deleted_at DESC, id DESC);
CREATE TRIGGER tenant_deletions_immutable BEFORE UPDATE OR DELETE ON tenant_deletions
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- Una empresa nunca se borra físicamente y, una vez eliminada, queda congelada.
-- SQLSTATE CW409 se traduce en la API a 409 TENANT_DELETED.
CREATE FUNCTION guard_deleted_tenant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tenants are never deleted; use the audited archive' USING ERRCODE = '42501';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'tenant was deleted and is read-only' USING ERRCODE = 'CW409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_deletion_guard BEFORE UPDATE OR DELETE ON tenants
  FOR EACH ROW EXECUTE FUNCTION guard_deleted_tenant();

-- La licencia de una empresa eliminada no puede reactivarse (pruebas, pagos, cambios).
CREATE FUNCTION guard_deleted_tenant_license() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'tenant was deleted and is read-only' USING ERRCODE = 'CW409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER license_deleted_tenant_guard BEFORE UPDATE ON licenses
  FOR EACH ROW EXECUTE FUNCTION guard_deleted_tenant_license();
