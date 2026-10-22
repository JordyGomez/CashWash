CREATE TABLE customers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text,
  phone text,
  email text,
  rnc text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK (name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL OR rnc IS NOT NULL)
);
CREATE TABLE vehicles (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid,
  plate text,
  category text NOT NULL CHECK (category IN ('MOTORCYCLE','SEDAN','SUV','PICKUP','VAN','TRUCK','BUS','OTHER')),
  make text,
  model text,
  color text,
  year integer CHECK (year BETWEEN 1900 AND 2200),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,customer_id) REFERENCES customers(tenant_id,id),
  CHECK (plate IS NULL OR plate = upper(plate))
);
CREATE UNIQUE INDEX vehicle_plate_unique ON vehicles(tenant_id,plate) WHERE plate IS NOT NULL;
CREATE TABLE services (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id)
);
CREATE TABLE service_prices (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  service_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('MOTORCYCLE','SEDAN','SUV','PICKUP','VAN','TRUCK','BUS','OTHER')),
  amount_minor integer NOT NULL CHECK (amount_minor BETWEEN 0 AND 100000000),
  PRIMARY KEY (tenant_id,service_id,category),
  FOREIGN KEY (tenant_id,service_id) REFERENCES services(tenant_id,id)
);
CREATE TABLE wash_workflows (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  states jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1
);
ALTER TABLE auth_users ADD CONSTRAINT auth_users_tenant_id_unique UNIQUE (tenant_id,id);
CREATE TABLE wash_orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  customer_id uuid,
  assigned_user_id uuid,
  state text NOT NULL CHECK (state IN ('RECEIVED','WAITING','ASSIGNED','EXTERIOR','INTERIOR','DETAILING','DRYING','INSPECTION','READY','DELIVERED','CANCELLED')),
  bay text,
  notes text NOT NULL DEFAULT '',
  priority boolean NOT NULL DEFAULT false,
  total_minor integer NOT NULL CHECK (total_minor >= 0),
  version integer NOT NULL DEFAULT 1,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  state_changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,idempotency_key),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  FOREIGN KEY (tenant_id,vehicle_id) REFERENCES vehicles(tenant_id,id),
  FOREIGN KEY (tenant_id,customer_id) REFERENCES customers(tenant_id,id),
  FOREIGN KEY (tenant_id,assigned_user_id) REFERENCES auth_users(tenant_id,id)
);
CREATE UNIQUE INDEX vehicle_active_order_unique ON wash_orders(tenant_id,vehicle_id) WHERE state NOT IN ('DELIVERED','CANCELLED');
CREATE INDEX orders_board ON wash_orders(tenant_id,branch_id,state,created_at);
CREATE TABLE wash_order_lines (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  order_id uuid NOT NULL,
  service_id uuid NOT NULL,
  name text NOT NULL,
  duration_minutes integer NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  UNIQUE (tenant_id,order_id,service_id),
  FOREIGN KEY (tenant_id,order_id) REFERENCES wash_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,service_id) REFERENCES services(tenant_id,id)
);
CREATE TABLE wash_order_history (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  order_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('CREATED','STATE_CHANGED','ASSIGNED')),
  previous_state text,
  new_state text NOT NULL,
  order_version integer NOT NULL,
  elapsed_seconds integer NOT NULL CHECK (elapsed_seconds >= 0),
  details jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,order_id,order_version),
  FOREIGN KEY (tenant_id,order_id) REFERENCES wash_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES auth_users(tenant_id,id)
);
CREATE TRIGGER order_history_immutable BEFORE UPDATE OR DELETE ON wash_order_history FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
CREATE TRIGGER order_lines_immutable BEFORE UPDATE OR DELETE ON wash_order_lines FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['customers','vehicles','services','service_prices','wash_workflows','wash_orders','wash_order_lines','wash_order_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
-- Actualiza solo roles de sistema; conserva roles personalizados y datos existentes.
-- El almacén global de identidad permite enumerar los tenants sin saltarse RLS.
DO $$ DECLARE company uuid; BEGIN
  FOR company IN SELECT DISTINCT tenant_id FROM auth_users WHERE tenant_id IS NOT NULL LOOP
    PERFORM set_config('app.tenant_id',company::text,true);
    UPDATE roles SET permissions = (
      SELECT jsonb_agg(DISTINCT p) FROM jsonb_array_elements(roles.permissions || CASE roles.name
        WHEN 'OWNER' THEN '["customers.read","customers.write","catalog.read","catalog.write","orders.read","orders.create","orders.transition","orders.assign","orders.cancel","orders.deliver","orders.prices","workflow.write"]'::jsonb
        WHEN 'BRANCH_ADMIN' THEN '["customers.read","customers.write","catalog.read","catalog.write","orders.read","orders.create","orders.transition","orders.assign","orders.cancel","orders.deliver","orders.prices"]'::jsonb
        WHEN 'MANAGER' THEN '["customers.read","customers.write","catalog.read","orders.read","orders.create","orders.transition","orders.assign","orders.cancel","orders.deliver","orders.prices"]'::jsonb
        WHEN 'CASHIER' THEN '["customers.read","catalog.read","orders.read","orders.deliver","orders.prices"]'::jsonb
        WHEN 'RECEPTIONIST' THEN '["customers.read","customers.write","catalog.read","orders.read","orders.create","orders.transition","orders.assign","orders.deliver","orders.prices"]'::jsonb
        WHEN 'WASHER' THEN '["orders.read","orders.transition"]'::jsonb
        WHEN 'DETAILER' THEN '["orders.read","orders.transition"]'::jsonb
        WHEN 'SUPERVISOR' THEN '["orders.read","orders.transition","orders.assign"]'::jsonb ELSE '[]'::jsonb END) AS p
    ) WHERE system_role;
  END LOOP;
  PERFORM set_config('app.tenant_id','',true);
END $$;
