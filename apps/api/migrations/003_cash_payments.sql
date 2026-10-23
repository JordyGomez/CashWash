-- Registro financiero interno. No asigna secuencias fiscales ni autoriza bancos.
ALTER TABLE wash_orders ADD CONSTRAINT orders_tenant_branch_unique UNIQUE (tenant_id,id,branch_id);
CREATE TABLE cash_registers (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id,branch_id), UNIQUE (tenant_id,branch_id,name),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id)
);
CREATE TABLE cash_sessions (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL, register_id uuid NOT NULL,
  opened_by uuid NOT NULL, opening_minor integer NOT NULL CHECK (opening_minor BETWEEN 0 AND 1000000000),
  opened_at timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','CLOSED')),
  version integer NOT NULL DEFAULT 1, closed_by uuid, closed_at timestamptz,
  expected_minor bigint, counted_minor bigint, difference_minor bigint, closing_note text,
  idempotency_key uuid NOT NULL, request_hash text NOT NULL, close_key uuid, close_hash text,
  UNIQUE (tenant_id,id,branch_id), UNIQUE (tenant_id,idempotency_key), UNIQUE (tenant_id,close_key),
  FOREIGN KEY (tenant_id,register_id,branch_id) REFERENCES cash_registers(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,opened_by) REFERENCES auth_users(tenant_id,id),
  FOREIGN KEY (tenant_id,closed_by) REFERENCES auth_users(tenant_id,id),
  CHECK ((state='OPEN' AND closed_by IS NULL AND closed_at IS NULL AND expected_minor IS NULL AND counted_minor IS NULL AND difference_minor IS NULL AND closing_note IS NULL AND close_key IS NULL AND close_hash IS NULL)
    OR (state='CLOSED' AND closed_by IS NOT NULL AND closed_at IS NOT NULL AND expected_minor >= 0 AND counted_minor >= 0 AND difference_minor=counted_minor-expected_minor AND closing_note IS NOT NULL AND close_key IS NOT NULL AND close_hash IS NOT NULL))
);
CREATE UNIQUE INDEX register_open_session ON cash_sessions(tenant_id,register_id) WHERE state='OPEN';
CREATE FUNCTION guard_cash_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.state='CLOSED' OR (NEW.id,NEW.tenant_id,NEW.branch_id,NEW.register_id,NEW.opened_by,NEW.opening_minor,NEW.opened_at,NEW.idempotency_key,NEW.request_hash)
    IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.branch_id,OLD.register_id,OLD.opened_by,OLD.opening_minor,OLD.opened_at,OLD.idempotency_key,OLD.request_hash)
    OR NEW.version <> OLD.version+1 THEN RAISE EXCEPTION 'cash session history is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_session_guard BEFORE UPDATE ON cash_sessions FOR EACH ROW EXECUTE FUNCTION guard_cash_session();
CREATE TRIGGER cash_session_no_delete BEFORE DELETE ON cash_sessions FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
CREATE TABLE internal_sales (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL, order_id uuid NOT NULL,
  subtotal_minor integer NOT NULL CHECK (subtotal_minor >= 0), discount_minor integer NOT NULL CHECK (discount_minor >= 0),
  total_minor integer NOT NULL CHECK (total_minor=subtotal_minor-discount_minor AND total_minor>=0),
  discount_reason text NOT NULL, issued_by uuid NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL, currency text NOT NULL DEFAULT 'DOP' CHECK (currency='DOP'),
  UNIQUE (tenant_id,id,branch_id), UNIQUE (tenant_id,order_id),
  FOREIGN KEY (tenant_id,order_id,branch_id) REFERENCES wash_orders(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,issued_by) REFERENCES auth_users(tenant_id,id)
);
CREATE TABLE payment_receipts (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL, sale_id uuid NOT NULL, session_id uuid NOT NULL,
  actor_id uuid NOT NULL, actor_name text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), amount_minor integer NOT NULL CHECK (amount_minor>=0),
  tenders jsonb NOT NULL CHECK (jsonb_typeof(tenders)='array'),
  idempotency_key uuid NOT NULL, request_hash text NOT NULL,
  UNIQUE (tenant_id,id,branch_id), UNIQUE (tenant_id,idempotency_key),
  FOREIGN KEY (tenant_id,sale_id,branch_id) REFERENCES internal_sales(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,session_id,branch_id) REFERENCES cash_sessions(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES auth_users(tenant_id,id)
);
CREATE TABLE payment_refunds (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL, payment_id uuid NOT NULL, session_id uuid NOT NULL,
  actor_id uuid NOT NULL, actor_name text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), reason text NOT NULL, reference text,
  idempotency_key uuid NOT NULL, request_hash text NOT NULL,
  UNIQUE (tenant_id,id,branch_id), UNIQUE (tenant_id,payment_id), UNIQUE (tenant_id,idempotency_key),
  FOREIGN KEY (tenant_id,payment_id,branch_id) REFERENCES payment_receipts(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,session_id,branch_id) REFERENCES cash_sessions(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES auth_users(tenant_id,id)
);
CREATE TABLE cash_movements (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), branch_id uuid NOT NULL, session_id uuid NOT NULL, actor_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PAYMENT','REFUND','CASH_IN','CASH_OUT')),
  method text NOT NULL CHECK (method IN ('CASH','TRANSFER','INDEPENDENT_CARD')),
  amount_minor integer NOT NULL CHECK (amount_minor<>0), note text NOT NULL,
  payment_id uuid, refund_id uuid, recorded_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key uuid, request_hash text,
  UNIQUE (tenant_id,idempotency_key),
  FOREIGN KEY (tenant_id,session_id,branch_id) REFERENCES cash_sessions(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,payment_id,branch_id) REFERENCES payment_receipts(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,refund_id,branch_id) REFERENCES payment_refunds(tenant_id,id,branch_id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES auth_users(tenant_id,id),
  CHECK ((kind='PAYMENT' AND amount_minor>0 AND payment_id IS NOT NULL AND refund_id IS NULL AND idempotency_key IS NULL AND request_hash IS NULL)
    OR (kind='REFUND' AND amount_minor<0 AND refund_id IS NOT NULL AND payment_id IS NOT NULL AND idempotency_key IS NULL AND request_hash IS NULL)
    OR (kind IN ('CASH_IN','CASH_OUT') AND method='CASH' AND payment_id IS NULL AND refund_id IS NULL AND idempotency_key IS NOT NULL AND request_hash IS NOT NULL AND ((kind='CASH_IN' AND amount_minor>0) OR (kind='CASH_OUT' AND amount_minor<0))))
);
CREATE INDEX financial_movements_period ON cash_movements(tenant_id,branch_id,recorded_at);
CREATE INDEX financial_movements_session ON cash_movements(tenant_id,session_id);
CREATE INDEX financial_receipts_sale ON payment_receipts(tenant_id,sale_id);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cash_registers','cash_sessions','internal_sales','payment_receipts','payment_refunds','cash_movements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
    IF t<>'cash_sessions' THEN
      EXECUTE format('CREATE TRIGGER financial_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation()',t);
    END IF;
  END LOOP;
END $$;
-- Solo roles de sistema. Ningún rol personalizado obtiene permisos por actualización.
DO $$ DECLARE company uuid; BEGIN
  FOR company IN SELECT DISTINCT tenant_id FROM auth_users WHERE tenant_id IS NOT NULL LOOP
    PERFORM set_config('app.tenant_id',company::text,true);
    UPDATE roles SET permissions=(SELECT jsonb_agg(DISTINCT p) FROM jsonb_array_elements(roles.permissions || CASE roles.name
      WHEN 'OWNER' THEN '["billing.read","billing.collect","billing.partial","billing.discount","billing.refund","billing.reports","cash.manage","cash.open","cash.close","cash.adjust"]'::jsonb
      WHEN 'BRANCH_ADMIN' THEN '["billing.read","billing.collect","billing.partial","billing.discount","billing.refund","billing.reports","cash.manage","cash.open","cash.close","cash.adjust"]'::jsonb
      WHEN 'MANAGER' THEN '["billing.read","billing.collect","billing.partial","billing.discount","billing.reports","cash.open","cash.close","cash.adjust"]'::jsonb
      WHEN 'CASHIER' THEN '["billing.read","billing.collect","cash.open","cash.close"]'::jsonb ELSE '[]'::jsonb END) AS p) WHERE system_role;
    -- Amplía únicamente la prueba gratuita. No altera contratación ni activación de planes pagados.
    UPDATE licenses SET entitled_modules=entitled_modules || '["billing"]'::jsonb WHERE status='TRIAL' AND NOT entitled_modules ? 'billing';
  END LOOP;
  PERFORM set_config('app.tenant_id','',true);
END $$;

-- Ningún asiento ni recibo puede agregarse a un turno cerrado, incluso por SQL directo.
CREATE FUNCTION require_open_cash_session() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE current_state text; BEGIN
  SELECT state INTO current_state FROM cash_sessions WHERE id=NEW.session_id AND tenant_id=NEW.tenant_id AND branch_id=NEW.branch_id FOR UPDATE;
  IF current_state IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'cash session is not open'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_open_session BEFORE INSERT ON payment_receipts FOR EACH ROW EXECUTE FUNCTION require_open_cash_session();
CREATE TRIGGER refund_open_session BEFORE INSERT ON payment_refunds FOR EACH ROW EXECUTE FUNCTION require_open_cash_session();
CREATE TRIGGER movement_open_session BEFORE INSERT ON cash_movements FOR EACH ROW EXECUTE FUNCTION require_open_cash_session();
