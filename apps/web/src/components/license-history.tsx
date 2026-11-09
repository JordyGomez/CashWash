'use client';
import { useState } from 'react';
import { useResource } from '../lib/client';
import {
  billingCycles, formatMoney, licensePrice, licenseStates, paymentMethods, renewalModes,
  type CommercialLicense,
} from '../lib/licenses';
import type { Page } from '../lib/types';
import { moduleNames } from '../lib/modules';
import { Loading, Notice, RevealPanel } from './ui';

type Snapshot = Partial<CommercialLicense> & {
  status?: string;
  expires_at?: string;
  grace_until?: string | null;
  max_branches?: number;
  max_employees?: number;
  entitled_modules?: string[];
  activated_at?: string | null;
  renewal_mode?: string;
};
type Event = {
  id: string;
  action: string;
  actor_name: string;
  created_at: string;
  details: {
    reason?: string;
    before?: Snapshot;
    after?: Snapshot;
    kind?: 'activation' | 'update' | 'extension' | 'automatic_renewal';
    days?: number;
    activatedAt?: string;
    expiresAt?: string;
    payment?: {
      id: string; amountMinor: number; currency: string; method: string;
      reference: string | null; periodStart: string; periodEnd: string;
    };
    terms?: {
      status: string; expiresAt: string; maxBranches: number; maxEmployees: number; modules: string[];
      commercial?: { planName: string; billingCycle: string; priceMinor: number | null; currency: string };
    };
  };
};
const date = (value: string) => new Date(value).toLocaleString('es-DO', {
  timeZone: 'America/Santo_Domingo',
});
function Conditions({ snapshot }: { snapshot: Snapshot }) {
  return (
    <dl className="detail-list">
      <div><dt>Estado</dt><dd>{licenseStates[snapshot.status ?? ''] ?? snapshot.status ?? 'Sin registrar'}</dd></div>
      <div><dt>Plan y período</dt><dd>{snapshot.plan_name ?? 'Sin registrar'} · {billingCycles[snapshot.billing_cycle ?? ''] ?? 'Sin registrar'}</dd></div>
      <div><dt>Precio acordado</dt><dd>{licensePrice(snapshot)}</dd></div>
      <div><dt>Vencimiento</dt><dd>{snapshot.expires_at ? date(snapshot.expires_at) : 'Sin registrar'}</dd></div>
      <div><dt>Fin de gracia</dt><dd>{snapshot.grace_until ? date(snapshot.grace_until) : 'Sin período de gracia'}</dd></div>
      <div><dt>Límites</dt><dd>{snapshot.max_branches ?? '—'} sucursal(es) · {snapshot.max_employees ?? '—'} persona(s)</dd></div>
      {snapshot.renewal_mode && <div><dt>Renovación</dt><dd>{renewalModes[snapshot.renewal_mode] ?? snapshot.renewal_mode}</dd></div>}
      {snapshot.activated_at && <div><dt>Activada el</dt><dd>{date(snapshot.activated_at)}</dd></div>}
      <div><dt>Módulos contratados</dt><dd>{snapshot.entitled_modules?.map((key) => moduleNames[key] ?? key).join(', ') ?? 'Sin registrar'}</dd></div>
    </dl>
  );
}
function approvedTerms(event: Event): Snapshot | undefined {
  const terms = event.details.terms;
  if (!terms) return undefined;
  return {
    status: terms.status, expires_at: terms.expiresAt,
    max_branches: terms.maxBranches, max_employees: terms.maxEmployees,
    entitled_modules: terms.modules, plan_name: terms.commercial?.planName,
    billing_cycle: terms.commercial?.billingCycle, price_minor: terms.commercial?.priceMinor,
    currency: terms.commercial?.currency,
  };
}
/** Título del evento según lo que ocurrió: activación, pago, días, renovación o cambio de estado. */
function title(event: Event) {
  const { details } = event;
  if (details.payment) return 'Pago registrado y licencia renovada';
  if (event.action === 'license.approved' || details.kind === 'activation') return 'Licencia activada';
  if (details.kind === 'extension') return 'Días adicionales concedidos';
  if (details.kind === 'automatic_renewal') return 'Renovación automática';
  const before = details.before?.status, after = details.after?.status;
  if (after && after !== before) {
    if (after === 'SUSPENDED') return 'Licencia suspendida';
    if (after === 'CANCELLED') return 'Licencia cancelada';
    if (before && ['SUSPENDED', 'CANCELLED', 'EXPIRED'].includes(before)) return 'Licencia reactivada';
  }
  return 'Condiciones actualizadas';
}
export function LicenseHistory({ company, onClose }: {
  company: { id: string; name: string }; onClose: () => void;
}) {
  const [cursor, setCursor] = useState<string | null>(null),
    [previous, setPrevious] = useState<(string | null)[]>([]);
  const events = useResource<Page<Event>>('/platform/tenants/' + company.id + '/license/history' +
    (cursor ? '?cursor=' + cursor : ''));
  return (
    <RevealPanel label={'Historial de licencia de ' + company.name}>
      <h2>Historial de licencia de {company.name}</h2>
      <p>Autorizaciones y cambios registrados, con fecha de República Dominicana.</p>
      <button className="button secondary" onClick={onClose}>Cerrar historial</button>
      <Notice>{events.error}</Notice>
      {events.loading ? <Loading /> : events.data?.items.length === 0 ? <p>No hay cambios registrados.</p> :
        events.data?.items.map((event) => {
          const after = event.details.after ?? approvedTerms(event);
          return <article className="license-event" key={event.id}>
            <h3>
              {title(event)}
            </h3>
            <p>{date(event.created_at)} · {event.actor_name}</p>
            {event.details.activatedAt && (
              <p>
                Activada el {date(event.details.activatedAt)}
                {event.details.expiresAt && ' · vence el ' + date(event.details.expiresAt)}
              </p>
            )}
            {event.details.kind === 'extension' && event.details.days && (
              <p>{event.details.days === 1 ? '1 día concedido' : event.details.days + ' días concedidos'}</p>
            )}
            {event.details.payment && (
              <p>
                {formatMoney(event.details.payment.amountMinor, event.details.payment.currency)} ·{' '}
                {paymentMethods[event.details.payment.method] ?? event.details.payment.method}
                {event.details.payment.reference ? ' · Ref. ' + event.details.payment.reference : ''}
                {' · '}cubre hasta {date(event.details.payment.periodEnd)}
              </p>
            )}
            <p>{event.details.reason ?? (event.action === 'license.approved' ? 'Activación mediante invitación autorizada.' : 'Motivo no registrado en este evento.')}</p>
            {after && <Conditions snapshot={after} />}
            {event.details.before && <details>
              <summary>Ver condiciones anteriores</summary>
              <Conditions snapshot={event.details.before} />
            </details>}
          </article>;
        })}
      <button className="button secondary" disabled={!previous.length || events.loading}
        onClick={() => { setCursor(previous.at(-1) ?? null); setPrevious(previous.slice(0, -1)); }}>
        Cambios más recientes
      </button>
      <button className="button secondary" disabled={!events.data?.hasMore || events.loading || Boolean(events.error)}
        onClick={() => { setPrevious([...previous, cursor]); setCursor(events.data!.nextCursor); }}>
        Cambios anteriores
      </button>
    </RevealPanel>
  );
}
