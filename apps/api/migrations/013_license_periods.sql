-- 0.14: llegó a `main` como 008_license_periods.sql (PR #3) y se renumeró al integrarse con 008–012.
-- Vigencia calculada desde la activación real. Conserva vencimientos, estados, aprobaciones
-- y pagos existentes: solo añade columnas, amplía los ciclos admitidos y define el cálculo.
ALTER TABLE licenses ADD COLUMN activated_at timestamptz;
ALTER TABLE licenses ADD COLUMN renewal_mode text NOT NULL DEFAULT 'MANUAL'
  CHECK (renewal_mode IN ('MANUAL','AUTOMATIC'));
-- Hasta dónde está cubierta la licencia por la activación o por pagos registrados. Con renovación
-- automática el vencimiento puede adelantarse al pago; un pago cubre primero esos períodos.
ALTER TABLE licenses ADD COLUMN paid_through timestamptz;

-- Ciclos trimestral y semestral, en licencias y en el registro de cobros.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint
    WHERE contype = 'c'
      AND conrelid IN ('licenses'::regclass, 'subscription_payments'::regclass)
      AND pg_get_constraintdef(oid) LIKE '%billing_cycle%' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;
ALTER TABLE licenses ADD CONSTRAINT licenses_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));

-- Meses de cada ciclo; NULL para CUSTOM, que no se calcula.
CREATE FUNCTION license_cycle_months(cycle text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE cycle WHEN 'MONTHLY' THEN 1 WHEN 'QUARTERLY' THEN 3
    WHEN 'SEMIANNUAL' THEN 6 WHEN 'ANNUAL' THEN 12 END
$$;
-- Fin de N períodos contados desde start_at, sumando meses en la hora local del negocio.
-- PostgreSQL ajusta al último día del mes cuando el día no existe (31 ene + 1 mes = 28 o 29 feb),
-- y N períodos se cuentan desde el inicio, no encadenados, para no perder el día original.
CREATE FUNCTION license_period_end(start_at timestamptz, cycle text, periods integer, tz text)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT ((start_at AT TIME ZONE tz) + make_interval(months => periods * license_cycle_months(cycle)))
    AT TIME ZONE tz
$$;
-- Primer fin de período posterior a after_at, avanzando desde current_end.
CREATE FUNCTION license_next_end_after(current_end timestamptz, cycle text, tz text, after_at timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE n integer := 1; result timestamptz;
BEGIN
  IF license_cycle_months(cycle) IS NULL THEN RETURN NULL; END IF;
  LOOP
    result := license_period_end(current_end, cycle, n, tz);
    EXIT WHEN result > after_at OR n >= 1200;
    n := n + 1;
  END LOOP;
  RETURN result;
END $$;

-- Las licencias ya aprobadas se activaron al registrarse la empresa. El propietario de
-- migraciones aplica el backfill y restaura FORCE antes de que el runtime continúe.
ALTER TABLE licenses NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY;
UPDATE licenses l SET activated_at = t.created_at, paid_through = l.expires_at
  FROM tenants t WHERE t.id = l.tenant_id AND l.approved_at IS NOT NULL AND l.activated_at IS NULL
    AND t.deleted_at IS NULL; -- las empresas eliminadas están congeladas (009)
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE licenses FORCE ROW LEVEL SECURITY;
