'use client';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/client';
import { formatDateTime, licenseStates } from '../lib/licenses';
import { Field, Notice, RevealPanel } from './ui';

const dayMs = 86400000;
/** Días adicionales que LosYordis concede a una empresa, con motivo y auditoría. */
export function ExtensionForm({
  company,
  onClose,
  onDone,
  onStale,
}: {
  company: { id: string; name: string; license: { version: number; expires_at: string; status: string } };
  onClose: () => void;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  const [days, setDays] = useState('7'),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const license = company.license,
    count = Number(days),
    // El servidor suma los días al vencimiento vigente, o a hoy si ya venció.
    estimate = Number.isInteger(count) && count >= 1 && count <= 365
      ? new Date(Math.max(Date.now(), new Date(license.expires_at).getTime()) + count * dayMs).toISOString()
      : null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ expires_at: string }>(
        '/platform/tenants/' + company.id + '/license/extensions',
        { method: 'POST', body: { version: license.version, days: count, reason: reason.trim() } },
      );
      onDone(
        (count === 1 ? '1 día concedido' : count + ' días concedidos') + ' a ' + company.name +
          '. Nuevo vencimiento: ' + formatDateTime(result.expires_at),
      );
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === 'STALE_VERSION') onStale();
    } finally {
      setBusy(false);
    }
  }
  return (
    <RevealPanel className="surface narrow" label={'Conceder días a ' + company.name}>
      <h2>Conceder días a {company.name}</h2>
      <p>Vencimiento actual: {formatDateTime(license.expires_at)}</p>
      <p className="help">
        Los días se suman al vencimiento vigente, o a hoy si ya venció. No cuentan como pagados y
        quedan en el historial.
      </p>
      {['SUSPENDED', 'EXPIRED', 'PAST_DUE', 'GRACE_PERIOD'].includes(license.status) && (
        <p className="help">
          La licencia está {licenseStates[license.status]?.toLowerCase()}: conceder días no cambia
          su estado. Para reactivarla, usa Gestionar licencia.
        </p>
      )}
      <Notice>{error}</Notice>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <Field label="Días adicionales" help="Entre 1 y 365.">
            <input
              type="number" min={1} max={365} step={1} required
              value={days} onChange={(event) => setDays(event.target.value)}
            />
          </Field>
          {estimate && <p className="help">Nuevo vencimiento aproximado: {formatDateTime(estimate)}</p>}
          <Field label="Motivo de la concesión">
            <textarea
              minLength={10} maxLength={500} required
              value={reason} onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <button className="button primary">{busy ? 'Guardando…' : 'Conceder días'}</button>
          <button className="button secondary" type="button" onClick={onClose}>
            Cancelar
          </button>
        </fieldset>
      </form>
    </RevealPanel>
  );
}
