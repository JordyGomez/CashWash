import { branding } from '../../../packages/config/src/branding.js';

// Proveedor de correo. CashWash no tenía ninguno: se prepara Resend (API HTTPS) porque no
// requiere dependencias nuevas. Sin RESEND_API_KEY y EMAIL_FROM el proveedor queda
// «no configurado» y ningún aviso se marca como enviado.
export type EmailMessage = { to: string; subject: string; html: string; text: string; idempotencyKey: string };
export type EmailResult = { ok: true; messageId: string | null } | { ok: false; retryable: boolean; error: string };
export interface EmailProvider {
  readonly name: string;
  readonly configured: boolean;
  send(message: EmailMessage): Promise<EmailResult>;
}

export const unconfiguredEmail: EmailProvider = {
  name: 'none',
  configured: false,
  async send() { return { ok: false, retryable: true, error: 'EMAIL_PROVIDER_NOT_CONFIGURED' }; },
};

export function resendProvider(apiKey: string, from: string, fetcher: typeof fetch = fetch): EmailProvider {
  return {
    name: 'resend',
    configured: true,
    async send(message) {
      try {
        const response = await fetcher('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + apiKey,
            'content-type': 'application/json',
            // El proveedor descarta un segundo envío con la misma clave (reintentos seguros).
            'idempotency-key': message.idempotencyKey,
          },
          body: JSON.stringify({ from, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          const data = await response.json().catch(() => ({})) as { id?: string };
          return { ok: true, messageId: typeof data.id === 'string' ? data.id.slice(0, 120) : null };
        }
        // 4xx (salvo 429) son errores de datos o credenciales: reintentar no los arregla.
        return { ok: false, retryable: response.status === 429 || response.status >= 500, error: 'HTTP_' + response.status };
      } catch {
        return { ok: false, retryable: true, error: 'NETWORK_ERROR' };
      }
    },
  };
}

export function emailProviderFromEnv(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const key = env.RESEND_API_KEY, from = env.EMAIL_FROM;
  if (!key || !from) return unconfiguredEmail;
  return resendProvider(key, from);
}

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export type ReminderEmail = {
  companyName: string; dueAt: Date; amountMinor: number | null; currency: string;
  planName: string; offsetDays: number; link: string; timeZone?: string;
};
export function paymentReminderEmail(input: ReminderEmail) {
  const timeZone = input.timeZone ?? 'America/Santo_Domingo';
  const date = input.dueAt.toLocaleDateString('es-DO', { timeZone, day: 'numeric', month: 'long', year: 'numeric' });
  const amount = input.amountMinor === null ? null
    : new Intl.NumberFormat('es-DO', { style: 'currency', currency: input.currency }).format(input.amountMinor / 100);
  const when = input.offsetDays === 0 ? 'vence hoy' : input.offsetDays === 1 ? 'vence mañana' : 'vence en ' + input.offsetDays + ' días';
  const subject = input.offsetDays === 0 ? 'Tu renovación de CashWash vence hoy' : 'Tu próxima renovación de CashWash';
  const text = [
    'Hola,',
    '',
    'La suscripción de ' + input.companyName + ' a ' + branding.productName + ' (' + input.planName + ') ' + when + ', el ' + date + '.',
    amount ? 'Importe: ' + amount + '.' : '',
    'Puedes consultar los detalles en: ' + input.link,
    '',
    'Si ya realizaste el pago, ignora este mensaje.',
    '— ' + branding.developer,
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n');
  const brand = branding.primaryColor;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f3f8fa;font-family:Segoe UI,Arial,sans-serif;color:#10242c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;box-shadow:0 1px 2px rgba(16,36,44,.06),0 12px 32px rgba(16,36,44,.08);overflow:hidden">
<tr><td style="background:${brand};padding:20px 28px;color:#ffffff;font-weight:700;font-size:18px;letter-spacing:.2px">${escape(branding.productName)}</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#4b6670">Recordatorio de renovación</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Tu próximo pago se acerca</h1>
<p style="margin:0 0 16px;line-height:1.6">La suscripción de <strong>${escape(input.companyName)}</strong> ${when}, el <strong>${escape(date)}</strong>.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 20px;background:#f3f8fa;border-radius:12px">
<tr><td style="padding:14px 16px;color:#4b6670">Plan</td><td style="padding:14px 16px;text-align:right;font-weight:600">${escape(input.planName)}</td></tr>
${amount ? `<tr><td style="padding:0 16px 14px;color:#4b6670">Importe</td><td style="padding:0 16px 14px;text-align:right;font-weight:600">${escape(amount)}</td></tr>` : ''}
</table>
<a href="${escape(input.link)}" style="display:inline-block;background:${brand};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Ver mi suscripción</a>
<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#4b6670">Si ya realizaste el pago, puedes ignorar este mensaje. Por seguridad, este correo no contiene enlaces de pago directos: el enlace abre CashWash, donde inicias sesión como siempre.</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e3edf0;font-size:12px;color:#6b838b">${escape(branding.productName)} · desarrollado por ${escape(branding.developer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
