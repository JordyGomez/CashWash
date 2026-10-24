'use client';
import { useState, type FormEvent } from 'react';
import { api, ApiError, useResource } from '../lib/client';
import { billingCycles, licensePrice, licenseStates, type CommercialLicense } from '../lib/licenses';
import { LicenseHistory } from './license-history';
import { Field, Loading, Notice } from './ui';

type Terms = CommercialLicense & {
  version: number;
  status: string;
  expires_at: string;
  grace_until: string | null;
  max_branches: number;
  max_employees: number;
  entitled_modules: string[];
  approved_at: string | null;
};
type Company = { id: string; name: string; license: Terms };
type Invite = {
  id: string;
  email: string;
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
};
const dateInput = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function LicenseFields({ license, invite = false }: { license?: Terms; invite?: boolean }) {
  return (
    <>
      <Field label="Nombre del plan">
        <input name="planName" defaultValue={license?.plan_name ?? 'Personalizado'} maxLength={80} required />
      </Field>
      <Field label="Período contratado">
        <select name="billingCycle" defaultValue={license?.billing_cycle ?? 'CUSTOM'}>
          {Object.entries(billingCycles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
      <Field label="Precio acordado por período (opcional)">
        <input name="price" type="number" min={0} max={9999999.99} step="0.01"
          defaultValue={license?.price_minor == null ? '' : (license.price_minor / 100).toFixed(2)} />
      </Field>
      <Field label="Moneda de la licencia">
        <select name="currency" defaultValue={license?.currency ?? 'DOP'}>
          <option value="DOP">Pesos dominicanos (DOP)</option>
          <option value="USD">Dólares estadounidenses (USD)</option>
        </select>
      </Field>
      <p className="help">Deja el precio vacío si aún no se ha acordado. El vencimiento se establece por separado al autorizar o renovar.</p>
      <Field label="Estado de licencia">
        <select name="status" defaultValue={license?.status ?? 'ACTIVE'}>
          {(invite
            ? ['ACTIVE', 'TRIAL']
            : ['ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED', 'EXPIRED']
          ).map((s) => (
            <option key={s} value={s}>{licenseStates[s]}</option>
          ))}
        </select>
      </Field>
      <Field label="Vencimiento de licencia">
        <input
          name="expiresAt"
          type="datetime-local"
          defaultValue={dateInput(license?.expires_at)}
          required
        />
      </Field>
      {!invite && (
        <Field label="Fin del período de gracia (opcional)">
          <input
            name="graceUntil"
            type="datetime-local"
            defaultValue={dateInput(license?.grace_until)}
          />
        </Field>
      )}
      <Field label="Sucursales permitidas">
        <input
          name="maxBranches"
          type="number"
          min={1}
          max={1000}
          defaultValue={license?.max_branches ?? 1}
          required
        />
      </Field>
      <Field label="Personas permitidas, incluido el dueño">
        <input
          name="maxEmployees"
          type="number"
          min={1}
          max={10000}
          defaultValue={license?.max_employees ?? 5}
          required
        />
      </Field>
      <p>Operaciones está incluido. Selecciona los módulos contratados:</p>
      {(['employees', 'billing'] as const).map((key) => (
        <label className="check-row" key={key}>
          <input
            name={key}
            type="checkbox"
            defaultChecked={license?.entitled_modules.includes(key) ?? false}
          />
          {key === 'employees' ? 'Equipo y empleados' : 'Caja y cobros manuales'}
        </label>
      ))}
      <Field label="Motivo o referencia de autorización">
        <textarea name="reason" minLength={10} maxLength={500} required />
      </Field>
    </>
  );
}
function terms(data: FormData, license?: Terms) {
  return {
    status: String(data.get('status')),
    expiresAt: new Date(String(data.get('expiresAt'))).toISOString(),
    maxBranches: Number(data.get('maxBranches')),
    maxEmployees: Number(data.get('maxEmployees')),
    commercial: {
      planName: String(data.get('planName')).trim(),
      billingCycle: String(data.get('billingCycle')),
      priceMinor: String(data.get('price')).trim() === '' ? null : Math.round(Number(data.get('price')) * 100),
      currency: String(data.get('currency')),
    },
    modules: [
      'operations',
      ...(data.has('employees') ? ['employees'] : []),
      ...(data.has('billing') ? ['billing'] : []),
      ...(license?.entitled_modules.filter((key) => !['operations', 'employees', 'billing'].includes(key)) ?? []),
    ],
  };
}
export function PlatformAdmin() {
  const [cursor, setCursor] = useState<string | null>(null),
    [history, setHistory] = useState<(string | null)[]>([]);
  const companies = useResource<{ items: Company[]; hasMore: boolean; nextCursor: string | null }>(
    '/platform/tenants' + (cursor ? '?cursor=' + cursor : ''),
  );
  const invites = useResource<Invite[]>('/platform/invitations');
  const [selected, setSelected] = useState<Company | null>(null),
    [creating, setCreating] = useState(false);
  const [auditing, setAuditing] = useState<Company | null>(null),
    [auditRevision, setAuditRevision] = useState(0);
  const [issued, setIssued] = useState<{ email: string; invitationCode: string } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      data = new FormData(form);
    setBusy(true);
    setError('');
    setSaved('');
    try {
      if (creating) {
        const result = await api<{ email: string; invitationCode: string }>(
          '/platform/invitations',
          {
            method: 'POST',
            body: { email: data.get('email'), license: terms(data), reason: data.get('reason') },
          },
        );
        setIssued(result);
        setCreating(false);
        invites.refresh();
      } else if (selected) {
        await api('/platform/tenants/' + selected.id + '/license', {
          method: 'PATCH',
          body: {
            ...terms(data, selected.license),
            version: selected.license.version,
            graceUntil: data.get('graceUntil')
              ? new Date(String(data.get('graceUntil'))).toISOString()
              : null,
            reason: data.get('reason'),
          },
        });
        setSelected(null);
        companies.refresh();
        setAuditRevision((value) => value + 1);
        setSaved('Licencia actualizada y autorización auditada.');
      }
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === 'STALE_VERSION') {
        setSelected(null);
        companies.refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    setError('');
    try {
      await api('/platform/invitations/' + id + '/revoke', { method: 'POST', body: {} });
      invites.refresh();
      setSaved('Invitación revocada.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface platform-admin">
      <p className="eyebrow">LOSYORDIS · SUPERADMIN</p>
      <h1>Empresas y licencias</h1>
      <p className="muted">
        Los accesos se conceden por invitación con licencia. Las pruebas requieren autorización
        expresa. Activar una licencia registra tu aprobación; no confirma un cobro bancario.
      </p>
      <Notice>{error || companies.error || invites.error}</Notice>
      <Notice kind="success">{saved}</Notice>
      <button
        className="button primary"
        disabled={busy}
        onClick={() => {
          setSelected(null);
          setCreating(true);
          setIssued(null);
        }}
      >
        Invitar empresa con licencia
      </button>
      {issued && (
        <section className="surface narrow">
          <h2>Entrega la invitación de forma privada</h2>
          <p>Correo autorizado: {issued.email}. Caduca en 48 horas y se usa una sola vez.</p>
          <Field label="Código de invitación generado">
            <input readOnly type="password" value={issued.invitationCode} autoComplete="off" />
          </Field>
          <button
            className="button secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(issued.invitationCode);
                setSaved('Código copiado. Entrégalo al propietario por un canal privado.');
              } catch {
                setError('No se pudo copiar. Selecciona el código y cópialo manualmente.');
              }
            }}
          >
            Copiar código
          </button>
          <p>El propietario debe abrir la web y elegir «Tengo una invitación».</p>
          <button className="button secondary" onClick={() => setIssued(null)}>
            Ya guardé el código
          </button>
        </section>
      )}
      {(creating || selected) && (
        <section className="surface narrow">
          <h2>{creating ? 'Asignar licencia e invitación' : 'Licencia de ' + selected!.name}</h2>
          <form key={creating ? 'new' : selected!.id} onSubmit={submit}>
            <fieldset disabled={busy}>
              {creating && (
                <Field label="Correo del propietario">
                  <input name="email" type="email" required maxLength={254} />
                </Field>
              )}
              <LicenseFields license={selected?.license} invite={creating} />
              <button className="button primary">
                {busy
                  ? 'Guardando…'
                  : creating
                    ? 'Emitir invitación autorizada'
                    : 'Guardar licencia'}
              </button>
              <button
                className="button secondary"
                type="button"
                onClick={() => {
                  setCreating(false);
                  setSelected(null);
                }}
              >
                Cancelar
              </button>
            </fieldset>
          </form>
        </section>
      )}
      {auditing && <LicenseHistory key={auditing.id + ':' + auditRevision} company={auditing} onClose={() => setAuditing(null)} />}
      <h2>Empresas registradas</h2>
      {companies.loading && <Loading />}
      {companies.data?.items.length === 0 && <p>No hay empresas en esta página.</p>}
      {companies.data?.items.map((company) => (
        <section className="surface" key={company.id}>
          <h3>{company.name}</h3>
          <p>
            {company.license.approved_at
              ? licenseStates[company.license.status]
              : 'Pendiente de activación por LosYordis'}{' '}
            · Vence:{' '}
            {new Date(company.license.expires_at).toLocaleString('es-DO', {
              timeZone: 'America/Santo_Domingo',
            })}
          </p>
          <p>{company.license.plan_name} · {billingCycles[company.license.billing_cycle]} · {licensePrice(company.license)}</p>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setSelected(company);
              setCreating(false);
              setIssued(null);
            }}
          >
            Gestionar licencia de {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => setAuditing(company)}>
            Ver historial de {company.name}
          </button>
        </section>
      ))}
      <button
        className="button secondary"
        disabled={!history.length || busy}
        onClick={() => {
          setCursor(history.at(-1) ?? null);
          setHistory(history.slice(0, -1));
        }}
      >
        Anterior
      </button>
      <button
        className="button secondary"
        disabled={!companies.data?.hasMore || busy}
        onClick={() => {
          setHistory([...history, cursor]);
          setCursor(companies.data!.nextCursor);
        }}
      >
        Siguiente
      </button>
      <h2>Invitaciones recientes</h2>
      {invites.data?.map((invite) => (
        <section className="surface" key={invite.id}>
          <p>
            {invite.email} ·{' '}
            {invite.consumed_at
              ? 'Utilizada'
              : invite.revoked_at
                ? 'Revocada'
                : new Date(invite.expires_at).getTime() <= Date.now()
                  ? 'Caducada'
                  : 'Pendiente'}
          </p>
          {!invite.consumed_at && !invite.revoked_at && (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void revoke(invite.id)}
            >
              Revocar invitación de {invite.email}
            </button>
          )}
        </section>
      ))}
    </section>
  );
}
