export const licenseStates: Record<string, string> = {
  PENDING_APPROVAL: 'Pendiente de aprobación', ACTIVE: 'Activa', TRIAL: 'Prueba autorizada', PAST_DUE: 'Pago pendiente',
  GRACE_PERIOD: 'Período de gracia', SUSPENDED: 'Suspendida',
  CANCELLED: 'Cancelada', EXPIRED: 'Vencida',
};
export const billingCycles: Record<string, string> = {
  MONTHLY: 'Mensual', QUARTERLY: 'Trimestral', SEMIANNUAL: 'Semestral', ANNUAL: 'Anual', CUSTOM: 'Personalizado',
};
/** Ciclos cuyo vencimiento se calcula; CUSTOM usa una fecha explícita. */
export const isPeriodic = (cycle: string) => cycle !== 'CUSTOM';
/** Etiqueta del campo de períodos pagados según el ciclo. */
export const paidPeriodLabels: Record<string, string> = {
  MONTHLY: 'Meses pagados', QUARTERLY: 'Trimestres pagados',
  SEMIANNUAL: 'Semestres pagados', ANNUAL: 'Años pagados',
};
export const renewalModes: Record<string, string> = {
  MANUAL: 'Manual: se renueva al registrar el pago',
  AUTOMATIC: 'Automática: se renueva sola al terminar el período',
};
/** Zonas horarias ofrecidas; cualquier otra válida en el servidor también se conserva. */
export const businessTimeZones = [
  'America/Santo_Domingo', 'America/Puerto_Rico', 'America/New_York', 'America/Panama',
  'America/Bogota', 'America/Mexico_City', 'America/Caracas', 'America/Lima',
  'America/Guatemala', 'Europe/Madrid', 'UTC',
];
export const formatDateTime = (value: string, timeZone = 'America/Santo_Domingo') =>
  new Date(value).toLocaleString('es-DO', { timeZone });
export const paymentMethods: Record<string, string> = {
  TRANSFER: 'Transferencia bancaria', CASH: 'Efectivo',
  EXTERNAL_CARD: 'Tarjeta cobrada por otro canal', OTHER: 'Otro medio',
};
export type CommercialLicense = {
  plan_name: string;
  billing_cycle: string;
  price_minor: number | null;
  currency: string;
};
export function formatMoney(minor: number, currency: string) {
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency }).format(minor / 100);
}
export function licensePrice(license: Partial<CommercialLicense>) {
  if (license.price_minor == null) return 'Precio sin registrar';
  return formatMoney(license.price_minor, license.currency ?? 'DOP');
}

const timeZone = 'America/Santo_Domingo';
const dayMs = 86400000;
export type ExpiryKey = 'pending' | 'ok' | 'soon' | 'overdue';
export type ExpiryFilter = 'all' | 'soon' | 'overdue' | 'pending';
type Expiring = {
  approved_at: string | null; expires_at: string; grace_until: string | null;
};
/** Cuánto falta (o cuánto lleva vencida) una licencia, para ordenar el trabajo de cobranza. */
export function expiryStatus(license: Expiring, now = Date.now()): { key: ExpiryKey; text: string } {
  if (!license.approved_at) return { key: 'pending', text: 'Pendiente de activación por LosYordis' };
  const end = new Date(license.expires_at).getTime();
  if (end > now) {
    const days = Math.ceil((end - now) / dayMs);
    return { key: days <= 30 ? 'soon' : 'ok', text: days === 1 ? 'Vence en 1 día' : 'Vence en ' + days + ' días' };
  }
  const grace = license.grace_until ? new Date(license.grace_until).getTime() : 0;
  if (grace > now)
    return { key: 'overdue', text: 'Vencida; en gracia hasta el ' + new Date(grace).toLocaleDateString('es-DO', { timeZone }) };
  const days = Math.max(1, Math.floor((now - end) / dayMs));
  return { key: 'overdue', text: days === 1 ? 'Vencida hace 1 día' : 'Vencida hace ' + days + ' días' };
}
export function matchesExpiry(license: Expiring, filter: ExpiryFilter, now = Date.now()) {
  if (filter === 'all') return true;
  return expiryStatus(license, now).key === filter;
}
/** Mensaje para copiar y enviar por el canal que use LosYordis (no se envía nada desde el sistema). */
export function reminderText(
  name: string,
  license: Expiring & Partial<CommercialLicense>,
  now = Date.now(),
) {
  const due = new Date(license.expires_at);
  const when = due.toLocaleDateString('es-DO', { timeZone, day: 'numeric', month: 'long', year: 'numeric' });
  const price = license.price_minor == null ? '' : ', ' + licensePrice(license);
  return (
    'Hola, te escribimos de LosYordis (CashWash). La suscripción de ' + name +
    ' (' + (license.plan_name ?? 'plan acordado') + price + ') ' +
    (due.getTime() > now ? 'vence el ' : 'venció el ') + when +
    '. Para renovarla, realiza el pago y respóndenos con la referencia para registrarlo. Gracias.'
  );
}

/** Meses que cubre cada período pagado (para etiquetas; el cálculo real lo hace el servidor). */
export const cycleMonths: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, SEMIANNUAL: 6, ANNUAL: 12 };
export const periodLabel: Record<string, string> = {
  MONTHLY: 'Meses pagados', QUARTERLY: 'Trimestres pagados', SEMIANNUAL: 'Semestres pagados', ANNUAL: 'Años pagados',
};
export const formatDate = (value: string | null | undefined, withTime = false) =>
  value
    ? new Date(value).toLocaleString('es-DO', {
        timeZone, day: 'numeric', month: 'long', year: 'numeric',
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : '—';
export const trialPresets = [1, 3, 7, 14, 30] as const;
