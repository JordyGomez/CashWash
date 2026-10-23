-- Los contratos existentes conservan su vigencia y autorización. Un importe
-- desconocido queda NULL: no se presume gratuidad ni se genera ningún cobro.
ALTER TABLE licenses
  ADD COLUMN plan_name text NOT NULL DEFAULT 'Personalizado'
    CHECK (length(btrim(plan_name)) BETWEEN 1 AND 80),
  ADD COLUMN billing_cycle text NOT NULL DEFAULT 'CUSTOM'
    CHECK (billing_cycle IN ('MONTHLY','ANNUAL','CUSTOM')),
  ADD COLUMN price_minor integer CHECK (price_minor BETWEEN 0 AND 999999999),
  ADD COLUMN currency text NOT NULL DEFAULT 'DOP' CHECK (currency IN ('DOP','USD')),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

CREATE INDEX audit_events_license_history ON audit_events(tenant_id,created_at DESC,id DESC)
  WHERE action IN ('license.approved','license.updated');
