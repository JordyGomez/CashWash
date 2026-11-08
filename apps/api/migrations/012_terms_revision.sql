-- 0.13: los términos pueden tener más de una revisión el mismo día (AAAA-MM-DD o AAAA-MM-DD.N).
ALTER TABLE terms_acceptances DROP CONSTRAINT terms_acceptances_version_check;
ALTER TABLE terms_acceptances ADD CONSTRAINT terms_acceptances_version_check
  CHECK (version ~ '^\d{4}-\d{2}-\d{2}(\.\d{1,3})?$');

-- Ciclo de vida automático de la licencia: el sistema la vence solo y avisa por correo.
-- Las acciones automáticas quedan en la auditoría sin persona (actor vacío = «Sistema CashWash»).
ALTER TABLE audit_events ALTER COLUMN actor_id DROP NOT NULL;

-- La cola de correos sirve también para «licencia vencida» y «sistema activado».
ALTER TABLE payment_reminders
  ADD COLUMN kind text NOT NULL DEFAULT 'PAYMENT_DUE'
    CHECK (kind IN ('PAYMENT_DUE','LICENSE_EXPIRED','LICENSE_ACTIVATED','LICENSE_REACTIVATED')),
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object');
ALTER TABLE payment_reminders DROP CONSTRAINT IF EXISTS payment_reminders_tenant_id_due_at_offset_days_channel_key;
ALTER TABLE payment_reminders ADD CONSTRAINT payment_reminders_unique_notice
  UNIQUE (tenant_id, kind, due_at, offset_days, channel);
