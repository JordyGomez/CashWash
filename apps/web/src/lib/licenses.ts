export const licenseStates: Record<string, string> = {
  ACTIVE: 'Activa', TRIAL: 'Prueba autorizada', PAST_DUE: 'Pago pendiente',
  GRACE_PERIOD: 'Período de gracia', SUSPENDED: 'Suspendida',
  CANCELLED: 'Cancelada', EXPIRED: 'Vencida',
};
export const billingCycles: Record<string, string> = {
  MONTHLY: 'Mensual', ANNUAL: 'Anual', CUSTOM: 'Personalizado',
};
export type CommercialLicense = {
  plan_name: string;
  billing_cycle: string;
  price_minor: number | null;
  currency: string;
};
export function licensePrice(license: Partial<CommercialLicense>) {
  if (license.price_minor == null) return 'Precio sin registrar';
  return new Intl.NumberFormat('es-DO', {
    style: 'currency', currency: license.currency ?? 'DOP',
  }).format(license.price_minor / 100);
}
