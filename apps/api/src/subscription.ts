import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { License, TenantAction } from './context.js';
import { daysUntil, nextPayment, reminderStage, type CommercialLicense } from './commercial.js';

/**
 * Resumen comercial para el propietario. Diferencia el vencimiento de la licencia de la
 * próxima fecha de cobro y solo informa renovación automática si realmente está activa.
 */
export function subscriptionSummary(license: License, now = Date.now(), timeZone = 'America/Santo_Domingo') {
  const l = license as unknown as CommercialLicense & { grace_until: string | null; auto_renew: boolean; payment_reminders: boolean; renewal_mode?: string; activated_at?: string | Date | null };
  const next = nextPayment(l);
  const trial = l.status === 'TRIAL' && Boolean(l.approved_at);
  const trialEnd = trial ? new Date(l.expires_at) : null;
  return {
    approved: Boolean(l.approved_at),
    status: l.status,
    planName: l.plan_name,
    billingCycle: l.billing_cycle,
    priceMinor: l.price_minor,
    currency: l.currency,
    expiresAt: new Date(l.expires_at).toISOString(),
    graceUntil: l.grace_until ? new Date(l.grace_until).toISOString() : null,
    trial,
    nextPaymentAt: next?.at.toISOString() ?? null,
    nextPaymentSource: next?.source ?? null,
    daysUntilPayment: next ? daysUntil(next.at, now, timeZone) : null,
    autoRenew: l.auto_renew === true,
    // Renovación acordada sin cargos: el período continúa solo y el pago se registra después.
    renewalMode: l.renewal_mode === 'AUTOMATIC' ? 'AUTOMATIC' : 'MANUAL',
    activatedAt: l.activated_at ? new Date(l.activated_at).toISOString() : null,
    remindersEnabled: l.payment_reminders !== false,
    notice: next
      ? { kind: 'payment' as const, stage: reminderStage(next.at, now, timeZone), dueAt: next.at.toISOString(), days: daysUntil(next.at, now, timeZone) }
      : trialEnd
        ? { kind: 'trial' as const, stage: reminderStage(trialEnd, now, timeZone), dueAt: trialEnd.toISOString(), days: daysUntil(trialEnd, now, timeZone) }
        : null,
  };
}

export function registerSubscription(app: FastifyInstance, tenantAction: TenantAction) {
  // Solo quien administra el negocio (tenant.write: propietario) ve importes y fechas de cobro.
  app.get('/v1/subscription', async (request, reply) => {
    const result = await tenantAction(request, 'tenant.write', false, async (sql, c) => {
      z.object({}).strict().parse(request.query);
      const payments = await sql.query(
        `SELECT recorded_at,amount_minor::float8 AS amount_minor,currency,method,periods,period_start,period_end
         FROM subscription_payments ORDER BY recorded_at DESC,id DESC LIMIT 6`,
      );
      return { ...subscriptionSummary(c.license), payments };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
