-- CashWash: actualización manual de producción del esquema 6 (0.8) al 8 (0.9).
-- Archivo generado por scripts/build-upgrade-sql.mjs; no editar a mano.
-- Ejecutar UNA vez con el rol propietario de las tablas (por ejemplo, en el SQL Editor de Neon).
-- Es una sola transacción: si algo falla no se aplica nada. No modifica licencias,
-- contratos, pagos ni auditoría existentes. Equivale a npm run db:migrate + runtime-grants.sql.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'));
DO $$ BEGIN
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'Esta actualización requiere el esquema 6; la base tiene el %', (SELECT max(version) FROM schema_migrations);
  END IF;
END $$;

-- ===== 007_subscription_payments.sql =====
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

INSERT INTO schema_migrations(version) VALUES (7);

-- ===== 008_platform_commercial.sql =====
-- 0.9: altas sin invitación pendientes de aprobación, altas creadas por LosYordis,
-- pruebas gratuitas, próxima fecha de cobro, recordatorios, preparación fiscal e-CF,
-- terminales de pago y reparto de ingresos entre fundadores.
-- No cambia licencias, contratos, pagos, recibos ni auditoría existentes: solo añade
-- columnas con valores neutros, amplía listas de valores permitidos y crea tablas nuevas.

-- ---------------------------------------------------------------------------
-- Licencias: estado pendiente, ciclos trimestral/semestral y datos de cobro.
-- ---------------------------------------------------------------------------
ALTER TABLE licenses DROP CONSTRAINT licenses_status_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_status_check CHECK (status IN
  ('PENDING_APPROVAL','TRIAL','ACTIVE','PAST_DUE','GRACE_PERIOD','SUSPENDED','CANCELLED','EXPIRED'));
ALTER TABLE licenses DROP CONSTRAINT licenses_billing_cycle_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_billing_cycle_check CHECK (billing_cycle IN
  ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));
-- next_payment_at: fecha acordada del próximo cobro. NULL = coincide con el vencimiento
-- (si hay precio) o no aplica. auto_renew solo puede ser true cuando exista un cobro
-- recurrente real; la API lo rechaza mientras no haya proveedor configurado.
ALTER TABLE licenses
  ADD COLUMN next_payment_at timestamptz,
  ADD COLUMN auto_renew boolean NOT NULL DEFAULT false,
  ADD COLUMN payment_reminders boolean NOT NULL DEFAULT true;
-- Una licencia pendiente nunca tiene aprobación registrada.
ALTER TABLE licenses ADD CONSTRAINT licenses_pending_unapproved
  CHECK (status <> 'PENDING_APPROVAL' OR approved_at IS NULL);

ALTER TABLE subscription_payments DROP CONSTRAINT subscription_payments_billing_cycle_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','CUSTOM'));

-- Origen del alta: invitación con licencia (flujo 0.5), autorregistro o creación por LosYordis.
ALTER TABLE tenants ADD COLUMN registration_source text NOT NULL DEFAULT 'INVITATION'
  CHECK (registration_source IN ('INVITATION','SELF_SERVICE','PLATFORM'));
ALTER TABLE tenants ADD COLUMN contact_phone text
  CHECK (contact_phone IS NULL OR contact_phone ~ '^[0-9+() -]{7,20}$');

-- ---------------------------------------------------------------------------
-- Invitaciones: acceso inicial del propietario de una empresa creada por LosYordis.
-- ---------------------------------------------------------------------------
ALTER TABLE access_invitations
  ADD COLUMN tenant_id uuid REFERENCES tenants(id),
  ADD COLUMN user_id uuid REFERENCES auth_users(id);
ALTER TABLE access_invitations DROP CONSTRAINT access_invitations_purpose_check;
ALTER TABLE access_invitations ADD CONSTRAINT access_invitations_purpose_check
  CHECK (purpose IN ('BUSINESS','FOUNDER','OWNER_ACCESS'));
ALTER TABLE access_invitations DROP CONSTRAINT access_invitations_check;
ALTER TABLE access_invitations ADD CONSTRAINT access_invitations_check CHECK (
  (purpose='BUSINESS' AND license_terms IS NOT NULL AND issued_by IS NOT NULL AND tenant_id IS NULL AND user_id IS NULL)
  OR (purpose='FOUNDER' AND license_terms IS NULL AND tenant_id IS NULL AND user_id IS NULL
      AND email IN ('jordygtbusiness@gmail.com','yordilewis@gmail.com'))
  OR (purpose='OWNER_ACCESS' AND license_terms IS NULL AND issued_by IS NOT NULL
      AND tenant_id IS NOT NULL AND user_id IS NOT NULL));
CREATE INDEX access_invitations_owner ON access_invitations(tenant_id, user_id)
  WHERE purpose='OWNER_ACCESS';

-- ---------------------------------------------------------------------------
-- Recordatorios de pago (tablas de plataforma, sin datos operativos del negocio).
-- ---------------------------------------------------------------------------
CREATE TABLE payment_reminder_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  offsets_days jsonb NOT NULL DEFAULT '[7,2,0]' CHECK (jsonb_typeof(offsets_days)='array'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid REFERENCES auth_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO payment_reminder_settings(id) VALUES (true);

CREATE TABLE payment_reminders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  channel text NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL')),
  due_at timestamptz NOT NULL,
  offset_days integer NOT NULL CHECK (offset_days BETWEEN 0 AND 60),
  recipient text NOT NULL CHECK (recipient = lower(recipient) AND length(recipient) BETWEEN 3 AND 254),
  amount_minor bigint CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency text NOT NULL CHECK (currency IN ('DOP','USD')),
  status text NOT NULL CHECK (status IN ('PENDING','SENDING','SENT','FAILED','CANCELLED','SKIPPED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 300),
  provider text,
  provider_message_id text,
  sent_at timestamptz,
  status_reason text CHECK (status_reason IS NULL OR length(status_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Un aviso por empresa, fecha de cobro, anticipación y canal: evita duplicados
  -- aunque el trabajo programado se ejecute varias veces o en paralelo.
  UNIQUE (tenant_id, due_at, offset_days, channel),
  CHECK (status <> 'SENT' OR sent_at IS NOT NULL)
);
CREATE INDEX payment_reminders_queue ON payment_reminders(next_attempt_at)
  WHERE status IN ('PENDING','SENDING');
CREATE INDEX payment_reminders_recent ON payment_reminders(created_at DESC, id DESC);
CREATE INDEX payment_reminders_tenant ON payment_reminders(tenant_id, due_at);

CREATE TABLE platform_job_runs (
  id uuid PRIMARY KEY,
  job text NOT NULL CHECK (job IN ('maintenance')),
  trigger text NOT NULL CHECK (trigger IN ('SCHEDULE','MANUAL')),
  triggered_by uuid REFERENCES auth_users(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  summary jsonb NOT NULL DEFAULT '{}',
  error text
);
CREATE INDEX platform_job_runs_recent ON platform_job_runs(started_at DESC);

-- ---------------------------------------------------------------------------
-- Reparto de ingresos de suscripción entre los beneficiarios de LosYordis.
-- Solo registro interno: no ejecuta transferencias ni guarda números de cuenta completos.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_beneficiaries (
  id uuid PRIMARY KEY,
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  share_bps integer NOT NULL CHECK (share_bps BETWEEN 0 AND 10000),
  bank_name text CHECK (bank_name IS NULL OR length(btrim(bank_name)) BETWEEN 1 AND 120),
  account_holder text CHECK (account_holder IS NULL OR length(btrim(account_holder)) BETWEEN 1 AND 120),
  account_last4 text CHECK (account_last4 IS NULL OR account_last4 ~ '^[0-9]{4}$'),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Participación inicial acordada 50/50. Datos bancarios pendientes: se completan desde
-- /superadmin; nunca se guardan números de cuenta completos.
INSERT INTO platform_beneficiaries(id,display_name,share_bps) VALUES
  ('6f0b8c1e-3a52-4c55-9d7e-0a1b2c3d4e01','Yordi Gómez',5000),
  ('6f0b8c1e-3a52-4c55-9d7e-0a1b2c3d4e02','Yordi Lewis',5000);

CREATE TABLE revenue_allocations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  payment_id uuid NOT NULL REFERENCES subscription_payments(id),
  beneficiary_id uuid NOT NULL REFERENCES platform_beneficiaries(id),
  currency text NOT NULL CHECK (currency IN ('DOP','USD')),
  gross_minor bigint NOT NULL CHECK (gross_minor > 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0 AND fee_minor <= gross_minor),
  share_bps integer NOT NULL CHECK (share_bps BETWEEN 0 AND 10000),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  status text NOT NULL DEFAULT 'PENDING_TRANSFER'
    CHECK (status IN ('PENDING_TRANSFER','TRANSFERRED','RECONCILED')),
  transfer_reference text CHECK (transfer_reference IS NULL OR length(btrim(transfer_reference)) BETWEEN 1 AND 120),
  transferred_at timestamptz,
  recorded_by uuid REFERENCES auth_users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, beneficiary_id),
  CHECK (status = 'PENDING_TRANSFER' OR (transfer_reference IS NOT NULL AND transferred_at IS NOT NULL))
);
CREATE INDEX revenue_allocations_status ON revenue_allocations(status, created_at DESC);
-- Importes, porcentajes y vínculos son inmutables; solo avanza el estado de transferencia.
CREATE FUNCTION guard_revenue_allocation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id,NEW.tenant_id,NEW.payment_id,NEW.beneficiary_id,NEW.currency,NEW.gross_minor,NEW.fee_minor,NEW.share_bps,NEW.amount_minor,NEW.created_at)
     IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.payment_id,OLD.beneficiary_id,OLD.currency,OLD.gross_minor,OLD.fee_minor,OLD.share_bps,OLD.amount_minor,OLD.created_at)
     OR NEW.version <> OLD.version + 1
     OR (OLD.status = 'RECONCILED')
     OR (OLD.status = 'TRANSFERRED' AND NEW.status = 'PENDING_TRANSFER') THEN
    RAISE EXCEPTION 'revenue allocation is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revenue_allocation_guard BEFORE UPDATE ON revenue_allocations
  FOR EACH ROW EXECUTE FUNCTION guard_revenue_allocation();
CREATE TRIGGER revenue_allocation_no_delete BEFORE DELETE ON revenue_allocations
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- ---------------------------------------------------------------------------
-- Preparación e-CF (DGII). Estructuras sin emisión: ningún documento se marca aceptado
-- sin respuesta de la DGII y nunca se guardan certificados ni claves privadas aquí.
-- ---------------------------------------------------------------------------
CREATE TABLE fiscal_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  rnc text CHECK (rnc IS NULL OR rnc ~ '^([0-9]{9}|[0-9]{11})$'),
  environment text NOT NULL DEFAULT 'TESTECF' CHECK (environment IN ('TESTECF','CERTECF','ECF')),
  status text NOT NULL DEFAULT 'NOT_STARTED'
    CHECK (status IN ('NOT_STARTED','PRECERTIFICATION','CERTIFICATION','AUTHORIZED','SUSPENDED')),
  -- Referencia al gestor de secretos donde vive el certificado; nunca el certificado.
  certificate_ref text CHECK (certificate_ref IS NULL OR length(certificate_ref) <= 200),
  certificate_subject_sn text CHECK (certificate_subject_sn IS NULL OR certificate_subject_sn ~ '^[A-Z0-9-]{5,20}$'),
  certificate_expires_at timestamptz,
  authorized_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'AUTHORIZED' OR (environment = 'ECF' AND rnc IS NOT NULL AND certificate_ref IS NOT NULL AND authorized_at IS NOT NULL))
);
CREATE TABLE fiscal_sequences (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  environment text NOT NULL CHECK (environment IN ('TESTECF','CERTECF','ECF')),
  ecf_type smallint NOT NULL CHECK (ecf_type IN (31,32,33,34,41,43,44,45,46,47)),
  range_from bigint NOT NULL CHECK (range_from BETWEEN 1 AND 9999999999),
  range_to bigint NOT NULL CHECK (range_to BETWEEN 1 AND 9999999999),
  next_number bigint NOT NULL,
  expires_on date,
  authorization_ref text CHECK (authorization_ref IS NULL OR length(authorization_ref) <= 120),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, environment, ecf_type, range_from),
  CHECK (range_to >= range_from AND next_number BETWEEN range_from AND range_to + 1)
);
CREATE TABLE fiscal_documents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  sale_id uuid,
  sequence_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('TESTECF','CERTECF','ECF')),
  ecf_type smallint NOT NULL CHECK (ecf_type IN (31,32,33,34,41,43,44,45,46,47)),
  encf text NOT NULL CHECK (encf ~ '^E(31|32|33|34|41|43|44|45|46|47)[0-9]{10}$'),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN
    ('DRAFT','SIGNED','SUBMITTED','IN_PROCESS','ACCEPTED','CONDITIONALLY_ACCEPTED','REJECTED','CONTINGENCY')),
  buyer_rnc text CHECK (buyer_rnc IS NULL OR buyer_rnc ~ '^([0-9]{9}|[0-9]{11})$'),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  itbis_minor bigint NOT NULL DEFAULT 0 CHECK (itbis_minor >= 0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  signed_at timestamptz,
  xml_sha256 text CHECK (xml_sha256 IS NULL OR xml_sha256 ~ '^[0-9a-f]{64}$'),
  security_code text CHECK (security_code IS NULL OR length(security_code) = 6),
  track_id text CHECK (track_id IS NULL OR length(track_id) <= 100),
  dgii_status_code smallint CHECK (dgii_status_code IS NULL OR dgii_status_code BETWEEN 0 AND 4),
  dgii_messages jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(dgii_messages)='array'),
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, environment, encf),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, sequence_id) REFERENCES fiscal_sequences(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES auth_users(tenant_id, id),
  -- Un estado fiscal solo puede venir de una respuesta registrada de la DGII.
  CHECK (status NOT IN ('ACCEPTED','CONDITIONALLY_ACCEPTED','REJECTED','IN_PROCESS') OR (track_id IS NOT NULL AND dgii_status_code IS NOT NULL)),
  CHECK (status = 'DRAFT' OR (xml_sha256 IS NOT NULL AND signed_at IS NOT NULL AND security_code IS NOT NULL))
);
-- Un comprobante firmado no cambia de contenido; solo avanza su estado ante la DGII.
CREATE FUNCTION guard_fiscal_document() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.status IN ('ACCEPTED','CONDITIONALLY_ACCEPTED','REJECTED')
     OR (OLD.status <> 'DRAFT' AND (NEW.encf,NEW.ecf_type,NEW.total_minor,NEW.itbis_minor,NEW.buyer_rnc,NEW.xml_sha256,NEW.security_code,NEW.signed_at)
        IS DISTINCT FROM (OLD.encf,OLD.ecf_type,OLD.total_minor,OLD.itbis_minor,OLD.buyer_rnc,OLD.xml_sha256,OLD.security_code,OLD.signed_at))
     OR (NEW.id,NEW.tenant_id,NEW.branch_id,NEW.sequence_id,NEW.environment,NEW.created_by,NEW.issued_at)
        IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.branch_id,OLD.sequence_id,OLD.environment,OLD.created_by,OLD.issued_at)
     OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'fiscal document is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_document_guard BEFORE UPDATE ON fiscal_documents
  FOR EACH ROW EXECUTE FUNCTION guard_fiscal_document();
CREATE TRIGGER fiscal_document_no_delete BEFORE DELETE ON fiscal_documents
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- ---------------------------------------------------------------------------
-- Terminales de pago presenciales e intenciones de cobro (sin datos sensibles de tarjeta).
-- ---------------------------------------------------------------------------
CREATE TABLE payment_terminals (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('CARDNET','AZUL')),
  device_family text NOT NULL CHECK (device_family IN ('VERIFONE','INGENICO','PAX','OTHER')),
  model text CHECK (model IS NULL OR length(btrim(model)) BETWEEN 1 AND 80),
  serial_number text NOT NULL CHECK (serial_number ~ '^[A-Za-z0-9-]{3,40}$'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  -- Afiliación del comercio con el adquirente (MID/terminal ID), nunca credenciales.
  merchant_ref text CHECK (merchant_ref IS NULL OR merchant_ref ~ '^[A-Za-z0-9-]{1,40}$'),
  status text NOT NULL DEFAULT 'PENDING_CERTIFICATION'
    CHECK (status IN ('PENDING_CERTIFICATION','ACTIVE','DISABLED')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, branch_id, id),
  UNIQUE (tenant_id, provider, serial_number),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE TABLE terminal_payment_intents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  terminal_id uuid NOT NULL,
  sale_id uuid,
  kind text NOT NULL CHECK (kind IN ('SALE','VOID','REFUND')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL DEFAULT 'DOP' CHECK (currency IN ('DOP','USD')),
  status text NOT NULL DEFAULT 'CREATED'
    CHECK (status IN ('CREATED','SENT','APPROVED','DECLINED','UNKNOWN','CANCELLED','EXPIRED')),
  idempotency_key uuid NOT NULL,
  authorization_code text CHECK (authorization_code IS NULL OR authorization_code ~ '^[A-Za-z0-9]{1,12}$'),
  rrn text CHECK (rrn IS NULL OR rrn ~ '^[0-9]{1,20}$'),
  -- Solo los últimos cuatro dígitos: impide guardar un PAN completo por error.
  card_last4 text CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),
  card_brand text CHECK (card_brand IS NULL OR length(card_brand) <= 20),
  provider_reference text CHECK (provider_reference IS NULL OR length(provider_reference) <= 80),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, branch_id, terminal_id) REFERENCES payment_terminals(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES auth_users(tenant_id, id),
  CHECK (status <> 'APPROVED' OR (authorization_code IS NOT NULL AND resolved_at IS NOT NULL))
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_profiles','fiscal_sequences','fiscal_documents','payment_terminals','terminal_payment_intents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Índices que faltaban para consultas frecuentes ya existentes.
-- (auth_users ya tiene UNIQUE (tenant_id,id), que sirve los filtros por empresa.)
-- Cerrar sesión en todos lados y cambiar contraseña borran sesiones por usuario.
CREATE INDEX auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX platform_audit_events_recent ON platform_audit_events(created_at DESC, id DESC);

INSERT INTO schema_migrations(version) VALUES (8);

-- ===== runtime-grants.sql =====
-- Ejecutar con el propietario del esquema DESPUÉS de db:migrate.
-- La autenticación de este rol se configura por el operador/gestor de secretos.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cashwash_runtime') THEN
    CREATE ROLE cashwash_runtime LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cashwash_runtime;
GRANT SELECT ON schema_migrations TO cashwash_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, branches, roles, auth_users, auth_sessions, licenses, tenant_modules TO cashwash_runtime;
GRANT SELECT, INSERT ON audit_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, vehicles, services, service_prices, wash_workflows, wash_orders TO cashwash_runtime;
GRANT SELECT, INSERT ON wash_order_lines, wash_order_history TO cashwash_runtime;

GRANT SELECT, INSERT ON cash_registers, internal_sales, payment_receipts, payment_refunds, cash_movements TO cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON cash_sessions TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON cash_registers, internal_sales, payment_receipts, payment_refunds, cash_movements FROM cashwash_runtime;
REVOKE DELETE, TRUNCATE ON cash_sessions FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON access_invitations TO cashwash_runtime;
GRANT SELECT, INSERT ON platform_audit_events TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON platform_audit_events FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON wash_bays TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON wash_bays FROM cashwash_runtime;

GRANT SELECT, INSERT ON subscription_payments TO cashwash_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON subscription_payments FROM cashwash_runtime;

-- 0.9 (migración 008)
GRANT SELECT, UPDATE ON payment_reminder_settings TO cashwash_runtime;
REVOKE INSERT, DELETE, TRUNCATE ON payment_reminder_settings FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON payment_reminders TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON payment_reminders FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON platform_job_runs TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON platform_job_runs FROM cashwash_runtime;
GRANT SELECT, UPDATE ON platform_beneficiaries TO cashwash_runtime;
REVOKE INSERT, DELETE, TRUNCATE ON platform_beneficiaries FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON revenue_allocations TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON revenue_allocations FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON fiscal_profiles, fiscal_sequences, fiscal_documents TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON fiscal_profiles, fiscal_sequences, fiscal_documents FROM cashwash_runtime;
GRANT SELECT, INSERT, UPDATE ON payment_terminals, terminal_payment_intents TO cashwash_runtime;
REVOKE DELETE, TRUNCATE ON payment_terminals, terminal_payment_intents FROM cashwash_runtime;

COMMIT;
-- Comprobación: debe devolver 8.
SELECT max(version) AS schema_version FROM schema_migrations;
