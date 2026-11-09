'use client';
import { useState, type FormEvent } from 'react';
import { api, ApiError, useResource } from '../lib/client';
import { billingCycles, formatMoney, licensePrice, paidPeriodLabels, paymentMethods } from '../lib/licenses';
import type { Page } from '../lib/types';
import { Field, Loading, Notice, RevealPanel } from './ui';

type License = {
  version: number;
  billing_cycle: string;
  plan_name: string;
  price_minor: number | null;
  currency: string;
  expires_at: string;
};
type Preview = { previousExpiresAt: string; periodStart: string; periodEnd: string; periods: number };
type Recorded = { payment: { period_end: string }; license: { expires_at: string } };
type Payment = {
  id: string;
  recorded_by_name: string;
  recorded_at: string;
  amount_minor: number;
  currency: string;
  method: string;
  reference: string | null;
  note: string | null;
  plan_name: string;
  billing_cycle: string;
  period_start: string;
  period_end: string;
};
const date = (value: string) =>
  new Date(value).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo' });

/** Registra a mano un pago recibido fuera del sistema y renueva la licencia. */
export function PaymentForm({
  company,
  onClose,
  onRecorded,
  onStale,
}: {
  company: { id: string; name: string; license: License };
  onClose: () => void;
  onRecorded: (message: string) => void;
  onStale: () => void;
}) {
  const license = company.license,
    custom = license.billing_cycle === 'CUSTOM',
    path = '/platform/tenants/' + company.id + '/license/payments';
  const [draft, setDraft] = useState({
    amount: license.price_minor == null ? '' : (license.price_minor / 100).toFixed(2),
    currency: license.currency,
    method: 'TRANSFER',
    reference: '',
    note: '',
    periods: '1',
    periodEnd: '',
  });
  const [preview, setPreview] = useState<Preview | null>(null),
    [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const set = (name: keyof typeof draft) => (event: { target: { value: string } }) =>
    setDraft((value) => ({ ...value, [name]: event.target.value }));
  const amountMinor = Math.round(Number(draft.amount) * 100);
  const period = custom
    ? { periodEnd: draft.periodEnd ? new Date(draft.periodEnd).toISOString() : undefined }
    : { periods: Number(draft.periods) };
  function fail(e: unknown) {
    setError((e as Error).message);
    if (e instanceof ApiError && e.code === 'STALE_VERSION') onStale();
  }
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(amountMinor > 0)) {
      setError('Indica un importe mayor que cero.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<Preview>(path + '/preview', {
        method: 'POST',
        body: { version: license.version, ...period },
      });
      setPreview(result);
      // Una clave por revisión: si la red falla, reintentar confirma el mismo pago, no otro.
      setKey(crypto.randomUUID());
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const result = await api<Recorded>(path, {
        method: 'POST',
        key,
        body: {
          version: license.version,
          ...period,
          amountMinor,
          currency: draft.currency,
          method: draft.method,
          ...(draft.reference.trim() ? { reference: draft.reference.trim() } : {}),
          ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
        },
      });
      onRecorded(
        'Pago de ' + formatMoney(amountMinor, draft.currency) + ' registrado. ' + company.name +
          ' queda activa hasta ' + date(result.license.expires_at),
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <RevealPanel className="surface narrow" label={'Registrar pago de ' + company.name}>
      <h2>Registrar pago de {company.name}</h2>
      <p>
        {license.plan_name} · {billingCycles[license.billing_cycle]} · {licensePrice(license)} ·
        Vence {date(license.expires_at)}
      </p>
      <p className="help">
        Anota un cobro que ya recibiste fuera del sistema. La licencia se renueva y queda en el
        historial. No es un comprobante fiscal.
      </p>
      <Notice>{error}</Notice>
      {preview ? (
        <>
          <h3>Revisa el pago</h3>
          <dl className="detail-list">
            <div><dt>Importe</dt><dd>{formatMoney(amountMinor, draft.currency)}</dd></div>
            <div><dt>Medio de pago</dt><dd>{paymentMethods[draft.method]}</dd></div>
            {draft.reference.trim() && (
              <div><dt>Referencia</dt><dd>{draft.reference.trim()}</dd></div>
            )}
            <div><dt>Período que cubre</dt><dd>{date(preview.periodStart)} a {date(preview.periodEnd)}</dd></div>
            <div><dt>Vencimiento actual</dt><dd>{date(preview.previousExpiresAt)}</dd></div>
            <div><dt>Estado al guardar</dt><dd>Activa, sin período de gracia</dd></div>
          </dl>
          <p className="help">
            El registro no se puede editar después. Revisa el importe y el período antes de
            confirmar.
          </p>
          <button className="button primary" disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Registrando…' : 'Confirmar pago y renovar'}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => setPreview(null)}>
            Corregir datos
          </button>
        </>
      ) : (
        <form onSubmit={review}>
          <fieldset disabled={busy}>
            <Field label="Importe recibido">
              <input
                type="number" min={0.01} max={999999999.99} step="0.01" required
                value={draft.amount} onChange={set('amount')}
              />
            </Field>
            <Field label="Moneda del pago">
              <select value={draft.currency} onChange={set('currency')}>
                <option value="DOP">Pesos dominicanos (DOP)</option>
                <option value="USD">Dólares estadounidenses (USD)</option>
              </select>
            </Field>
            <Field label="Medio de pago">
              <select value={draft.method} onChange={set('method')}>
                {Object.entries(paymentMethods).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <Field
              label="Referencia (opcional)"
              help="Número de transferencia, de recibo o de depósito. No escribas datos de tarjeta."
            >
              <input maxLength={120} value={draft.reference} onChange={set('reference')} />
            </Field>
            {custom ? (
              <Field label="Nuevo vencimiento" help="Las licencias personalizadas no se renuevan por períodos.">
                <input type="datetime-local" required value={draft.periodEnd} onChange={set('periodEnd')} />
              </Field>
            ) : (
              <Field
                label={paidPeriodLabels[license.billing_cycle] ?? 'Períodos pagados'}
                help="Se extiende desde el vencimiento actual, o desde hoy si ya venció. Con renovación automática, cubre primero lo ya renovado sin pagar."
              >
                <input
                  type="number" min={1} max={24} step={1} required
                  value={draft.periods} onChange={set('periods')}
                />
              </Field>
            )}
            <Field label="Nota (opcional)">
              <textarea maxLength={500} value={draft.note} onChange={set('note')} />
            </Field>
            <button className="button primary">{busy ? 'Calculando…' : 'Revisar pago'}</button>
            <button className="button secondary" type="button" onClick={onClose}>
              Cancelar
            </button>
          </fieldset>
        </form>
      )}
    </RevealPanel>
  );
}

/** Pagos registrados de una empresa, del más reciente al más antiguo. */
export function PaymentList({
  company,
  onClose,
}: {
  company: { id: string; name: string };
  onClose: () => void;
}) {
  const [cursor, setCursor] = useState<string | null>(null),
    [previous, setPrevious] = useState<(string | null)[]>([]);
  const payments = useResource<Page<Payment>>(
    '/platform/tenants/' + company.id + '/license/payments' + (cursor ? '?cursor=' + cursor : ''),
  );
  return (
    <RevealPanel label={'Pagos de ' + company.name}>
      <h2>Pagos de {company.name}</h2>
      <p>Cobros registrados a mano, del más reciente al más antiguo. No son comprobantes fiscales.</p>
      <button className="button secondary" onClick={onClose}>Cerrar pagos</button>
      <Notice>{payments.error}</Notice>
      {payments.loading ? (
        <Loading />
      ) : payments.data?.items.length === 0 ? (
        <p>Todavía no hay pagos registrados.</p>
      ) : (
        payments.data?.items.map((payment) => (
          <article className="license-event" key={payment.id}>
            <h3>
              {formatMoney(payment.amount_minor, payment.currency)} ·{' '}
              {paymentMethods[payment.method] ?? payment.method}
            </h3>
            <p>{date(payment.recorded_at)} · {payment.recorded_by_name}</p>
            <dl className="detail-list">
              <div><dt>Período cubierto</dt><dd>{date(payment.period_start)} a {date(payment.period_end)}</dd></div>
              <div><dt>Plan</dt><dd>{payment.plan_name} · {billingCycles[payment.billing_cycle]}</dd></div>
              {payment.reference && <div><dt>Referencia</dt><dd>{payment.reference}</dd></div>}
              {payment.note && <div><dt>Nota</dt><dd>{payment.note}</dd></div>}
            </dl>
          </article>
        ))
      )}
      <button
        className="button secondary"
        disabled={!previous.length || payments.loading}
        onClick={() => {
          setCursor(previous.at(-1) ?? null);
          setPrevious(previous.slice(0, -1));
        }}
      >
        Pagos más recientes
      </button>
      <button
        className="button secondary"
        disabled={!payments.data?.hasMore || payments.loading || Boolean(payments.error)}
        onClick={() => {
          setPrevious([...previous, cursor]);
          setCursor(payments.data!.nextCursor);
        }}
      >
        Pagos anteriores
      </button>
    </RevealPanel>
  );
}
