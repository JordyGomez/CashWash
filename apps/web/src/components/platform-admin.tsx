'use client';
import { useState, type FormEvent } from 'react';
import { api, ApiError, useResource } from '../lib/client';
import {
  billingCycles, expiryStatus, formatDateTime, isPeriodic, licensePrice, licenseStates,
  matchesExpiry, reminderText, renewalModes, type CommercialLicense, type ExpiryFilter,
} from '../lib/licenses';
import { ExtensionForm } from './license-extension';
import { LicenseHistory } from './license-history';
import { PaymentForm, PaymentList } from './subscription-payments';
import {
  CompanyDetail, CreateCompanyPanel, DeletePanel, MetricsPanel, SupportPanel, PlatformAuditPanel, RejectPanel, RemindersPanel, RevenuePanel, TrialPanel,
} from './platform-panels';
import { FeaturesPanel, PlatformSearch, SupportQueue, UsersPanel } from './platform-company-admin';
import { Field, Icon, Loading, Notice, RevealPanel } from './ui';

type Terms = CommercialLicense & {
  version: number;
  status: string;
  expires_at: string;
  grace_until: string | null;
  max_branches: number;
  max_employees: number;
  entitled_modules: string[];
  approved_at: string | null;
  next_payment_at?: string | null;
  payment_reminders?: boolean;
  activated_at: string | null;
  renewal_mode: string;
  paid_through: string | null;
};
type Company = { id: string; name: string; license: Terms; deleted_at?: string | null };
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
  const [cycle, setCycle] = useState(license?.billing_cycle ?? 'MONTHLY');
  const periodic = isPeriodic(cycle);
  return (
    <>
      <Field label="Nombre del plan">
        <input name="planName" defaultValue={license?.plan_name ?? 'Personalizado'} maxLength={80} required />
      </Field>
      <Field label="Período contratado">
        <select name="billingCycle" value={cycle} onChange={(event) => setCycle(event.target.value)}>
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
      <p className="help">Deja el precio vacío si aún no se ha acordado.</p>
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
      {invite && periodic ? (
        <p className="help">
          El vencimiento se calcula al activarse la empresa: un período{' '}
          {billingCycles[cycle]?.toLowerCase()} desde la fecha y hora en que el dueño activa su
          cuenta. La licencia no consume días mientras la invitación espera.
        </p>
      ) : (
        <Field
          label="Vencimiento de licencia"
          help={
            invite
              ? undefined
              : 'Cámbialo solo para corregir la vigencia. El cambio queda en el historial.'
          }
        >
          <input
            name="expiresAt"
            type="datetime-local"
            defaultValue={dateInput(license?.expires_at)}
            required={invite || (!license?.activated_at && !periodic)}
          />
        </Field>
      )}
      <Field label="Renovación">
        <select name="renewalMode" defaultValue={license?.renewal_mode ?? 'MANUAL'}>
          {Object.entries(renewalModes).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </Field>
      {!invite && (
        <Field label="Próxima fecha de pago (opcional)" help="Vacía: el pago corresponde al vencimiento de la licencia.">
          <input name="nextPaymentAt" type="datetime-local" defaultValue={dateInput(license?.next_payment_at)} />
        </Field>
      )}
      {!invite && (
        <label className="check-row">
          <input name="paymentReminders" type="checkbox" defaultChecked={license?.payment_reminders ?? true} />
          Enviar recordatorios de pago a esta empresa
        </label>
      )}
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
  // Solo se envía el vencimiento si se escribió o se cambió: así guardar otros datos no lo altera.
  const expiry = String(data.get('expiresAt') ?? '');
  const changed = expiry !== '' && expiry !== dateInput(license?.expires_at);
  return {
    status: String(data.get('status')),
    ...(changed ? { expiresAt: new Date(expiry).toISOString() } : {}),
    renewalMode: String(data.get('renewalMode')),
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
  const [tab, setTab] = useState<'overview' | 'companies' | 'support' | 'reminders' | 'revenue' | 'audit'>('companies');
  const [trialFor, setTrialFor] = useState<Company | null>(null),
    [detailFor, setDetailFor] = useState<Company | null>(null),
    [rejectFor, setRejectFor] = useState<Company | null>(null),
    [deleteFor, setDeleteFor] = useState<Company | null>(null),
    [supportFor, setSupportFor] = useState<Company | null>(null),
    [featuresFor, setFeaturesFor] = useState<{ id: string; name: string } | null>(null),
    [usersFor, setUsersFor] = useState<{ id: string; name: string } | null>(null),
    [creatingCompany, setCreatingCompany] = useState(false);
  const [paying, setPaying] = useState<Company | null>(null),
    [viewingPayments, setViewingPayments] = useState<Company | null>(null),
    [paymentsRevision, setPaymentsRevision] = useState(0),
    [extending, setExtending] = useState<Company | null>(null),
    [filter, setFilter] = useState<ExpiryFilter | 'deleted'>('all');
  // Un solo panel de trabajo abierto a la vez; cada uno se muestra desde su inicio.
  function openPanel(panel: 'license' | 'pay' | 'payments' | 'extend' | 'trial' | 'detail' | 'reject' | 'delete' | 'support' | 'features' | 'users' | 'none', company?: Company | { id: string; name: string }) {
    setSelected(panel === 'license' ? ((company as Company) ?? null) : null);
    setPaying(panel === 'pay' ? ((company as Company) ?? null) : null);
    setViewingPayments(panel === 'payments' ? ((company as Company) ?? null) : null);
    setExtending(panel === 'extend' ? ((company as Company) ?? null) : null);
    setTrialFor(panel === 'trial' ? ((company as Company) ?? null) : null);
    setDetailFor(panel === 'detail' ? ((company as Company) ?? null) : null);
    setRejectFor(panel === 'reject' ? ((company as Company) ?? null) : null);
    setDeleteFor(panel === 'delete' ? ((company as Company) ?? null) : null);
    setSupportFor(panel === 'support' ? ((company as Company) ?? null) : null);
    setFeaturesFor(panel === 'features' ? (company ?? null) : null);
    setUsersFor(panel === 'users' ? (company ?? null) : null);
    setCreatingCompany(false);
    if (panel !== 'none') setAuditing(null);
    setCreating(false);
    setIssued(null);
  }
  async function copyReminder(company: Company) {
    try {
      await navigator.clipboard.writeText(reminderText(company.name, company.license));
      setSaved('Recordatorio de ' + company.name + ' copiado. Envíalo por el canal que uses con el cliente.');
    } catch {
      setError('No se pudo copiar el recordatorio. Inténtalo de nuevo.');
    }
  }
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
            nextPaymentAt: data.get('nextPaymentAt')
              ? new Date(String(data.get('nextPaymentAt'))).toISOString()
              : null,
            paymentReminders: data.has('paymentReminders'),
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
  // Las empresas eliminadas solo aparecen con su filtro; sus datos siguen archivados.
  const visible = companies.data?.items.filter((company) =>
    filter === 'deleted' ? Boolean(company.deleted_at) : !company.deleted_at && matchesExpiry(company.license, filter)) ?? [];
  const finish = (message: string) => {
    openPanel('none');
    companies.refresh();
    setAuditRevision((value) => value + 1);
    setSaved(message);
  };
  const tabs = [
    ['overview', 'Resumen'], ['companies', 'Empresas'], ['support', 'Soporte'], ['reminders', 'Recordatorios'], ['revenue', 'Ingresos y reparto'], ['audit', 'Auditoría'],
  ] as const;
  return (
    <section className="surface platform-admin">
      <p className="eyebrow">LOSYORDIS · SUPERADMIN</p>
      <h1>Empresas y licencias</h1>
      <nav className="segmented platform-tabs" aria-label="Secciones del superadmin">
        {tabs.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {text}
          </button>
        ))}
      </nav>
      {/* Búsqueda global de la plataforma (solo superadmin). */}
      <PlatformSearch onCompany={(company) => { setTab('companies'); openPanel('users', company); }} />
      {tab === 'overview' && <MetricsPanel />}
      {tab === 'support' && <SupportQueue onOpenUsers={(company) => { setTab('companies'); openPanel('users', company); }} />}
      {tab === 'reminders' && <RemindersPanel />}
      {tab === 'revenue' && <RevenuePanel />}
      {tab === 'audit' && <PlatformAuditPanel />}
      {tab === 'companies' && (<>
      <p className="muted">
        Los accesos se conceden por invitación con licencia. Las pruebas requieren autorización
        expresa. Activar una licencia registra tu aprobación; no confirma un cobro bancario.
        Los cobros se registran a mano: recibes el pago fuera del sistema y lo anotas aquí para
        renovar la licencia.
      </p>
      <Notice>{error || companies.error || invites.error}</Notice>
      <Notice kind="success">{saved}</Notice>
      <button
        className="button primary"
        disabled={busy}
        onClick={() => {
          openPanel('none');
          setCreating(true);
        }}
      >
        Invitar empresa con licencia
      </button>
      <button
        className="button secondary"
        disabled={busy}
        onClick={() => {
          openPanel('none');
          setCreating(false);
          setCreatingCompany(true);
        }}
      >
        Crear empresa para cliente
      </button>
      {creatingCompany && (
        <RevealPanel className="panel-host" label="Crear empresa para cliente"><CreateCompanyPanel onClose={() => setCreatingCompany(false)} onCreated={() => companies.refresh()} /></RevealPanel>
      )}
      {trialFor && (
        <RevealPanel className="panel-host" label={'Prueba de ' + trialFor.name}>
          <TrialPanel key={trialFor.id + ':' + trialFor.license.version} company={trialFor} onClose={() => setTrialFor(null)} onDone={finish}
            onStale={() => { setTrialFor(null); companies.refresh(); }} />
        </RevealPanel>
      )}
      {detailFor && <RevealPanel className="panel-host" label={'Detalle de ' + detailFor.name}><CompanyDetail key={detailFor.id} company={detailFor} onClose={() => setDetailFor(null)} onChanged={setSaved} /></RevealPanel>}
      {supportFor && <RevealPanel className="panel-host" label={'Soporte en ' + supportFor.name}><SupportPanel company={supportFor} onClose={() => setSupportFor(null)} /></RevealPanel>}
      {deleteFor && <RevealPanel className="panel-host" label={'Eliminar ' + deleteFor.name}><DeletePanel company={deleteFor} onClose={() => setDeleteFor(null)} onDone={finish} /></RevealPanel>}
      {featuresFor && <RevealPanel label={'Funcionalidades de ' + featuresFor.name}><FeaturesPanel key={featuresFor.id} company={featuresFor} onClose={() => setFeaturesFor(null)} onSaved={setSaved} /></RevealPanel>}
      {usersFor && <RevealPanel label={'Usuarios de ' + usersFor.name}><UsersPanel key={usersFor.id} company={usersFor} onClose={() => setUsersFor(null)} /></RevealPanel>}
      {rejectFor && (
        <RevealPanel className="panel-host" label={'Rechazar ' + rejectFor.name}><RejectPanel company={rejectFor} onClose={() => setRejectFor(null)} onDone={finish}
          onStale={() => { setRejectFor(null); companies.refresh(); }} /></RevealPanel>
      )}
      {issued && (
        <RevealPanel className="surface narrow" label="Invitación emitida">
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
        </RevealPanel>
      )}
      {(creating || selected) && (
        <RevealPanel
          key={creating ? 'new' : selected!.id}
          className="surface narrow"
          label={creating ? 'Asignar licencia e invitación' : 'Licencia de ' + selected!.name}
        >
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
        </RevealPanel>
      )}
      {auditing && <LicenseHistory key={auditing.id + ':' + auditRevision} company={auditing} onClose={() => setAuditing(null)} />}
      {extending && (
        <ExtensionForm
          key={extending.id + ':' + extending.license.version}
          company={extending}
          onClose={() => setExtending(null)}
          onStale={() => {
            setExtending(null);
            companies.refresh();
          }}
          onDone={(message) => {
            setExtending(null);
            companies.refresh();
            setAuditRevision((value) => value + 1);
            setSaved(message);
          }}
        />
      )}
      {paying && (
        <PaymentForm
          key={paying.id + ':' + paying.license.version}
          company={paying}
          onClose={() => setPaying(null)}
          onStale={() => {
            setPaying(null);
            companies.refresh();
          }}
          onRecorded={(message) => {
            setPaying(null);
            companies.refresh();
            setAuditRevision((value) => value + 1);
            setPaymentsRevision((value) => value + 1);
            setSaved(message);
          }}
        />
      )}
      {viewingPayments && (
        <PaymentList
          key={viewingPayments.id + ':' + paymentsRevision}
          company={viewingPayments}
          onClose={() => setViewingPayments(null)}
        />
      )}
      <h2>Empresas registradas</h2>
      {companies.loading && <Loading />}
      <Field label="Mostrar empresas" help="El filtro aplica a las empresas de esta página.">
        <select value={filter} onChange={(event) => setFilter(event.target.value as ExpiryFilter | 'deleted')}>
          <option value="all">Todas</option>
          <option value="soon">Vencen en 30 días o menos</option>
          <option value="overdue">Vencidas o en gracia</option>
          <option value="pending">Pendientes de activación</option>
          <option value="deleted">Eliminadas (archivo)</option>
        </select>
      </Field>
      {companies.data?.items.length === 0 && <p>No hay empresas en esta página.</p>}
      {companies.data && companies.data.items.length > 0 && visible.length === 0 && (
        <p>Ninguna empresa de esta página coincide con el filtro.</p>
      )}
      {visible.map((company) => company.deleted_at ? (
        <section className="surface company-deleted" key={company.id}>
          <h3>{company.name}</h3>
          <p>Eliminada el {new Date(company.deleted_at).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo' })} · datos archivados de forma permanente</p>
          <button className="button secondary" disabled={busy} onClick={() => openPanel('detail', company)}>
            Ver registro de eliminación de {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => setAuditing(company)}>
            Ver historial de {company.name}
          </button>
        </section>
      ) : (
        <section className="surface" key={company.id}>
          <div className="company-title">
            <h3>{company.name}</h3>
            <button className="button small primary support-enter" disabled={busy} onClick={() => openPanel('support', company)}>
              <Icon name="eye" size={15} /> Entrar al panel de {company.name}
            </button>
          </div>
          <div className="button-row">
            <button className="button small secondary" disabled={busy} onClick={() => openPanel('users', company)}>
              <Icon name="people" size={15} /> Usuarios de {company.name}
            </button>
            <button className="button small secondary" disabled={busy} onClick={() => openPanel('features', company)}>
              <Icon name="settings" size={15} /> Funcionalidades de {company.name}
            </button>
          </div>
          <p>
            {company.license.approved_at
              ? licenseStates[company.license.status]
              : 'Pendiente de activación por LosYordis'}{' '}
            · Vence: {formatDateTime(company.license.expires_at)}
            {company.license.approved_at && <> · {expiryStatus(company.license).text}</>}
          </p>
          <p>
            {company.license.plan_name} · {billingCycles[company.license.billing_cycle]} ·{' '}
            {licensePrice(company.license)} · Renovación{' '}
            {company.license.renewal_mode === 'AUTOMATIC' ? 'automática' : 'manual'}
          </p>
          <p className="help">
            {company.license.activated_at
              ? 'Activada el ' + formatDateTime(company.license.activated_at)
              : 'Sin activar: el período empieza al aprobarse'}
            {company.license.renewal_mode === 'AUTOMATIC' && company.license.paid_through &&
              new Date(company.license.paid_through) < new Date(company.license.expires_at) &&
              ' · Renovada automáticamente; pagada hasta el ' + formatDateTime(company.license.paid_through)}
          </p>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => openPanel('license', company)}
          >
            Gestionar licencia de {company.name}
          </button>
          <button className="button primary" disabled={busy} onClick={() => openPanel('pay', company)}>
            Registrar pago de {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => openPanel('extend', company)}>
            Conceder días a {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => openPanel('payments', company)}>
            Ver pagos de {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => void copyReminder(company)}>
            Copiar recordatorio de {company.name}
          </button>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => {
              openPanel('none');
              setAuditing(company);
            }}
          >
            Ver historial de {company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => openPanel('trial', company)}>
            {company.license.status === 'TRIAL' && company.license.approved_at
              ? 'Gestionar prueba de ' + company.name
              : 'Otorgar prueba gratis a ' + company.name}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => openPanel('detail', company)}>
            Ver detalle de {company.name}
          </button>
          {company.license.status === 'PENDING_APPROVAL' && (
            <button className="button secondary" disabled={busy} onClick={() => openPanel('reject', company)}>
              Rechazar registro de {company.name}
            </button>
          )}
          <button className="button secondary" disabled={busy} onClick={() => openPanel('delete', company)}>
            Eliminar empresa {company.name}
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
      </>)}
    </section>
  );
}
