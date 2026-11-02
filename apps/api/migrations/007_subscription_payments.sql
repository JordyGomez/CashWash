-- Cobros manuales de suscripción. Registro interno de lo que LosYordis recibe fuera del
-- sistema (transferencia, efectivo o tarjeta cobrada por otro canal). No autoriza bancos,
-- no guarda datos de tarjeta y no es un comprobante fiscal. Las filas son append-only.
CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  recorded_by uuid NOT NULL REFERENCES auth_users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 99999999999),
  currency text NOT NULL CHECK (currency IN ('DOP','USD')),
  method text NOT NULL CHECK (method IN ('TRANSFER','CASH','EXTERNAL_CARD','OTHER')),
  reference text CHECK (reference IS NULL OR length(btrim(reference)) BETWEEN 1 AND 120),
  note text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  plan_name text NOT NULL,
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('MONTHLY','ANNUAL','CUSTOM')),
  periods integer NOT NULL CHECK (periods BETWEEN 1 AND 24),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  UNIQUE (tenant_id, idempotency_key),
  CHECK (period_end > period_start)
);
CREATE INDEX subscription_payments_recent ON subscription_payments(tenant_id, recorded_at DESC, id DESC);

ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subscription_payments
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE TRIGGER subscription_payments_immutable BEFORE UPDATE OR DELETE ON subscription_payments
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
