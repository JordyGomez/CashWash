CREATE TABLE wash_bays (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  capacity integer NOT NULL DEFAULT 1 CHECK (capacity > 0),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id)
);
CREATE UNIQUE INDEX wash_bays_branch_name ON wash_bays(tenant_id,branch_id,lower(name));
ALTER TABLE wash_orders ADD COLUMN bay_id uuid;
ALTER TABLE wash_orders ADD CONSTRAINT wash_orders_bay_fk
  FOREIGN KEY (tenant_id,branch_id,bay_id) REFERENCES wash_bays(tenant_id,branch_id,id);

-- Conservar textos, precios, versiones e historial. Agrupar las ubicaciones
-- existentes por sucursal sin cambiar el nombre guardado en ninguna orden.
-- El propietario mantiene el bloqueo DDL hasta COMMIT y restaura FORCE antes.
ALTER TABLE wash_orders NO FORCE ROW LEVEL SECURITY;
DO $$ DECLARE tenant uuid; BEGIN
  FOR tenant IN SELECT DISTINCT tenant_id FROM wash_orders LOOP
    PERFORM set_config('app.tenant_id',tenant::text,true);
    INSERT INTO wash_bays(id,tenant_id,branch_id,name,capacity)
      SELECT gen_random_uuid(),tenant_id,branch_id,min(bay),
        greatest(1,count(*) FILTER (WHERE state NOT IN ('DELIVERED','CANCELLED')))::int
      FROM wash_orders WHERE tenant_id=tenant AND bay IS NOT NULL
      GROUP BY tenant_id,branch_id,lower(bay);
    UPDATE wash_orders o SET bay_id=b.id FROM wash_bays b
      WHERE o.tenant_id=tenant AND b.tenant_id=tenant AND o.branch_id=b.branch_id
        AND lower(o.bay)=lower(b.name);
  END LOOP;
  PERFORM set_config('app.tenant_id','',true);
END $$;
ALTER TABLE wash_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE wash_bays ENABLE ROW LEVEL SECURITY;
ALTER TABLE wash_bays FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON wash_bays
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE INDEX orders_bay_occupancy ON wash_orders(tenant_id,branch_id,bay_id)
  WHERE state NOT IN ('DELIVERED','CANCELLED');
