// Reglas comerciales compartidas por licencias, cobros manuales, avisos y recordatorios.
// Todo cálculo de fechas se hace en el servidor; la web solo muestra el resultado.

export const billingCycleValues = ['MONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL', 'CUSTOM'] as const;
export type BillingCycle = (typeof billingCycleValues)[number];
/** Meses que cubre un período pagado; CUSTOM no se renueva por períodos. */
export const cycleMonths: Record<Exclude<BillingCycle, 'CUSTOM'>, number> = {
  MONTHLY: 1, QUARTERLY: 3, SEMIANNUAL: 6, ANNUAL: 12,
};
export const trialPresetDays = [1, 3, 7, 14, 30] as const;
export const maxTrialDays = 90;
const dayMs = 86400000;

export type CommercialLicense = {
  status: string;
  approved_at: Date | string | null;
  expires_at: Date | string;
  grace_until?: Date | string | null;
  next_payment_at?: Date | string | null;
  price_minor: number | null;
  currency: string;
  billing_cycle: string;
  plan_name: string;
  auto_renew?: boolean;
  payment_reminders?: boolean;
};
export type NextPayment = { at: Date; source: 'SCHEDULED' | 'EXPIRY' } | null;

/**
 * Próxima fecha de cobro. No siempre coincide con el vencimiento: LosYordis puede acordar
 * otra fecha (next_payment_at). Sin fecha acordada, un contrato con precio se paga al vencer.
 * Pruebas, licencias pendientes, suspendidas o canceladas no tienen cobro próximo.
 */
export function nextPayment(license: CommercialLicense): NextPayment {
  if (!license.approved_at) return null;
  if (!['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED'].includes(license.status)) return null;
  if (license.next_payment_at) return { at: new Date(license.next_payment_at), source: 'SCHEDULED' };
  if (license.price_minor === null || license.price_minor === undefined) return null;
  return { at: new Date(license.expires_at), source: 'EXPIRY' };
}

const localDay = (instant: number, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
};
/**
 * Días de calendario hasta la fecha en la zona horaria del negocio: 0 = hoy, 1 = mañana,
 * negativo si ya pasó. Así «vence hoy» significa lo mismo para el aviso y para el correo.
 */
export function daysUntil(at: Date, now = Date.now(), timeZone = 'America/Santo_Domingo') {
  return Math.round((localDay(at.getTime(), timeZone) - localDay(now, timeZone)) / dayMs);
}

export type ReminderStage = 'none' | 'upcoming' | 'soon' | 'due' | 'overdue';
/**
 * Cercanía del pago para el aviso dentro del sistema:
 * - upcoming (3 a 7 días): se muestra una vez por etapa.
 * - soon (1 a 2 días) y due (hoy): una vez por día.
 * - overdue (vencido): una vez por día mientras no se registre el pago.
 */
export function reminderStage(at: Date | null, now = Date.now(), timeZone = 'America/Santo_Domingo'): ReminderStage {
  if (!at) return 'none';
  const days = daysUntil(at, now, timeZone);
  if (days > 7) return 'none';
  if (days >= 3) return 'upcoming';
  if (days >= 1) return 'soon';
  if (days === 0) return 'due';
  return 'overdue';
}

/** Una prueba vigente o un contrato pagado que todavía no venció. */
export function hasActiveContract(license: CommercialLicense, now = Date.now()) {
  if (!license.approved_at) return false;
  const live = new Date(license.expires_at).getTime() > now;
  if (['ACTIVE', 'PAST_DUE'].includes(license.status) && live) return true;
  return license.status === 'GRACE_PERIOD' && !!license.grace_until && new Date(license.grace_until).getTime() > now;
}

/** Ingreso mensual equivalente de un contrato, para métricas internas (no contable). */
export function monthlyEquivalentMinor(license: CommercialLicense) {
  if (license.price_minor === null || license.price_minor === undefined) return null;
  const months = cycleMonths[license.billing_cycle as keyof typeof cycleMonths];
  return months ? Math.round(license.price_minor / months) : null;
}

/**
 * Reparto de un importe entre beneficiarios por puntos básicos (10000 = 100 %).
 * Usa el método del mayor resto: la suma siempre coincide con el total, sin centavos perdidos.
 */
export function splitByShares<T extends { id: string; share_bps: number }>(total: number, beneficiaries: T[]) {
  const bps = beneficiaries.reduce((sum, b) => sum + b.share_bps, 0);
  if (bps !== 10000) throw new Error('Las participaciones deben sumar 100 %');
  const parts = beneficiaries.map((b, index) => {
    const exact = (total * b.share_bps) / 10000;
    return { beneficiary: b, amount: Math.floor(exact), remainder: exact - Math.floor(exact), index };
  });
  let left = total - parts.reduce((sum, p) => sum + p.amount, 0);
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (left <= 0) break;
    part.amount += 1;
    left -= 1;
  }
  return parts.map((p) => ({ beneficiary: p.beneficiary, amount: p.amount }));
}

/** La licencia permite operar (escribir) en este momento, según la hora del servidor. */
export function licenseAllowsWrites(license: { status: string; expires_at: Date | string; grace_until?: Date | string | null; approved_at: Date | string | null }, now = Date.now()): boolean {
  if (!license.approved_at) return false;
  if (['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(license.status) && new Date(license.expires_at).getTime() > now) return true;
  return ['PAST_DUE', 'GRACE_PERIOD'].includes(license.status) && license.grace_until != null && new Date(license.grace_until).getTime() > now;
}
