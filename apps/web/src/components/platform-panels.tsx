'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, useResource } from '../lib/client';
import { billingCycles, formatDate, formatMoney, licenseStates, trialPresets } from '../lib/licenses';
import { Field, Icon, Loading, Notice } from './ui';

export type PanelLicense = {
  version: number; status: string; expires_at: string; approved_at: string | null;
  max_branches: number; max_employees: number; entitled_modules: string[];
  plan_name: string; billing_cycle: string; price_minor: number | null; currency: string;
};
export type PanelCompany = { id: string; name: string; license: PanelLicense };
type Done = (message: string) => void;
const reasonField = (label = 'Motivo de autorización') => (
  <Field label={label} help="Queda registrado en la auditoría con tu nombre.">
    <textarea name="reason" minLength={10} maxLength={500} required />
  </Field>
);
const moneyText = (values: Record<string, number> | undefined) =>
  values && Object.keys(values).length
    ? Object.entries(values).map(([currency, minor]) => formatMoney(minor, currency)).join(' · ')
    : '—';

/** Botón de dos pasos para acciones que no se deshacen con un clic. */
export function ConfirmButton({ label, confirm, onConfirm, disabled, danger = false }: {
  label: string; confirm: string; onConfirm: () => void; disabled?: boolean; danger?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return <button type="button" className={'button ' + (danger ? 'danger' : 'secondary')} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="confirm-inline" role="group" aria-label={confirm}>
      <span>{confirm}</span>
      <button type="button" className={'button small ' + (danger ? 'danger' : 'primary')} disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }}>Sí, continuar</button>
      <button type="button" className="button small secondary" onClick={() => setAsking(false)}>No</button>
    </div>
  );
}

function PanelShell({ title, onClose, children, label }: { title: string; onClose: () => void; children: ReactNode; label?: string }) {
  return (
    <section className="surface narrow platform-panel" role="region" aria-label={label ?? title}>
      <div className="platform-panel-head">
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label={'Cerrar ' + title.toLowerCase()} onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {children}
    </section>
  );
}
function useAction(onStale?: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    setError('');
    try {
      return await work();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === 'STALE_VERSION') onStale?.();
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function MetricsPanel() {
  const metrics = useResource<{
    tenants: { total: number; pendingApproval: number; activeTrials: number; selfService: number; platformCreated: number; byStatus: Record<string, number> };
    collections: { dueIn7Days: number; dueIn30Days: number; overdue: number; monthlyRecurringMinor: Record<string, number>; paymentsLast30DaysMinor: Record<string, number> };
    reminders: { status: string; count: number }[];
    lastRun: { started_at: string; summary: Record<string, number>; error: string | null } | null;
    pendingInvitations: number;
    integrations: Record<string, string>;
  }>('/platform/metrics');
  if (metrics.error) return <Notice>{metrics.error}</Notice>;
  if (!metrics.data) return <Loading text="Calculando métricas…" />;
  const m = metrics.data;
  const tiles: [string, string | number, string?][] = [
    ['Empresas', m.tenants.total, m.tenants.selfService + ' autorregistro · ' + m.tenants.platformCreated + ' creadas por LosYordis'],
    ['Pendientes de aprobación', m.tenants.pendingApproval, 'Revisa y asigna licencia o prueba'],
    ['Pruebas vigentes', m.tenants.activeTrials],
    ['Pagos en 7 días', m.collections.dueIn7Days, m.collections.dueIn30Days + ' más en 30 días'],
    ['Pagos vencidos', m.collections.overdue],
    ['Ingreso mensual equivalente', moneyText(m.collections.monthlyRecurringMinor), 'Contratos activos con precio'],
    ['Cobrado en 30 días', moneyText(m.collections.paymentsLast30DaysMinor)],
    ['Invitaciones vigentes', m.pendingInvitations],
  ];
  const integrationNames: Record<string, string> = {
    email: 'Correo', scheduler: 'Tareas programadas', dgii: 'DGII e-CF', cardnet: 'CardNET', azul: 'AZUL', recurringBilling: 'Cobro recurrente',
  };
  return (
    <div className="platform-overview">
      <div className="metric-grid">
        {tiles.map(([label, value, hint]) => (
          <div className="metric-tile" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            {hint && <small>{hint}</small>}
          </div>
        ))}
      </div>
      <section className="surface">
        <h3>Integraciones</h3>
        <ul className="status-list">
          {Object.entries(m.integrations).map(([key, value]) => (
            <li key={key} className={value === 'configured' ? 'ok' : 'pending'}>
              <span>{integrationNames[key] ?? key}</span>
              <em>{value === 'configured' ? 'Configurado' : value === 'not_available' ? 'No disponible' : 'Pendiente de credenciales o contrato'}</em>
            </li>
          ))}
        </ul>
        <p className="help">
          Última tarea programada: {m.lastRun ? formatDate(m.lastRun.started_at, true) + (m.lastRun.error ? ' · con error' : ' · correcta') : 'todavía no se ha ejecutado'}.
        </p>
      </section>
    </div>
  );
}

export function TrialPanel({ company, onClose, onDone, onStale }: { company: PanelCompany; onClose: () => void; onDone: Done; onStale: () => void }) {
  const license = company.license;
  const trial = license.status === 'TRIAL' && Boolean(license.approved_at);
  const live = trial && new Date(license.expires_at).getTime() > Date.now();
  const [preset, setPreset] = useState<string>('7');
  const action = useAction(onStale);
  const base = '/platform/tenants/' + company.id + '/trial';
  const daysOf = (data: FormData) => (data.get('preset') === 'custom' ? Number(data.get('customDays')) : Number(data.get('preset')));
  const modulesOf = (data: FormData) => ['operations', ...(data.has('employees') ? ['employees'] : []), ...(data.has('billing') ? ['billing'] : [])];
  async function submit(event: FormEvent<HTMLFormElement>, kind: 'grant' | 'extend' | 'convert') {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = await action.run(() => {
      if (kind === 'grant')
        return api(base, { method: 'POST', body: {
          version: license.version, days: daysOf(data), modules: modulesOf(data),
          maxBranches: Number(data.get('maxBranches')), maxEmployees: Number(data.get('maxEmployees')), reason: data.get('reason'),
        } });
      if (kind === 'extend')
        return api(base + '/extend', { method: 'POST', body: { version: license.version, days: daysOf(data), reason: data.get('reason') } });
      const price = String(data.get('price')).trim();
      return api(base + '/convert', { method: 'POST', body: {
        version: license.version, expiresAt: new Date(String(data.get('expiresAt'))).toISOString(),
        nextPaymentAt: data.get('nextPaymentAt') ? new Date(String(data.get('nextPaymentAt'))).toISOString() : null,
        commercial: { planName: String(data.get('planName')).trim(), billingCycle: data.get('billingCycle'), priceMinor: price === '' ? null : Math.round(Number(price) * 100), currency: data.get('currency') },
        modules: modulesOf(data), maxBranches: Number(data.get('maxBranches')), maxEmployees: Number(data.get('maxEmployees')), reason: data.get('reason'),
      } });
    });
    if (result)
      onDone(kind === 'grant' ? 'Prueba gratis otorgada a ' + company.name + '. Vence sola al terminar el plazo.'
        : kind === 'extend' ? 'Prueba de ' + company.name + ' extendida.' : company.name + ' ahora tiene licencia comercial activa.');
  }
  async function end(reason: string) {
    if (reason.trim().length < 10) return;
    const result = await action.run(() => api(base + '/end', { method: 'POST', body: { version: license.version, reason } }));
    if (result) onDone('Prueba de ' + company.name + ' finalizada. La empresa conserva sus datos en modo consulta.');
  }
  const durations = (
    <>
      <Field label="Duración">
        <select name="preset" value={preset} onChange={(e) => setPreset(e.target.value)}>
          {trialPresets.map((d) => <option key={d} value={d}>{d === 1 ? '1 día' : d + ' días'}</option>)}
          <option value="custom">Duración personalizada</option>
        </select>
      </Field>
      {preset === 'custom' && (
        <Field label="Días de prueba (1 a 90)">
          <input name="customDays" type="number" min={1} max={90} required defaultValue={10} />
        </Field>
      )}
    </>
  );
  const limits = (
    <div className="form-row">
      <Field label="Sucursales permitidas"><input name="maxBranches" type="number" min={1} max={1000} defaultValue={license.max_branches} required /></Field>
      <Field label="Personas permitidas"><input name="maxEmployees" type="number" min={1} max={10000} defaultValue={license.max_employees} required /></Field>
    </div>
  );
  const modules = (
    <fieldset className="check-group">
      <legend>Módulos habilitados (operaciones siempre incluido)</legend>
      <label className="check-row"><input type="checkbox" name="employees" defaultChecked={license.entitled_modules.includes('employees') || !license.approved_at} /> Equipo y empleados</label>
      <label className="check-row"><input type="checkbox" name="billing" defaultChecked={license.entitled_modules.includes('billing') || !license.approved_at} /> Caja y cobros manuales</label>
    </fieldset>
  );
  return (
    <PanelShell title={(trial ? 'Gestionar prueba de ' : 'Otorgar prueba gratis a ') + company.name} onClose={onClose}>
      <Notice>{action.error}</Notice>
      {!trial && (
        <form onSubmit={(e) => void submit(e, 'grant')}>
          <fieldset disabled={action.busy}>
            <p className="help">Solo superadministradores. Si la empresa tiene un contrato vigente, la prueba se rechaza para no sobrescribirlo.</p>
            {durations}
            {modules}
            {limits}
            {reasonField()}
            <button className="button primary">{action.busy ? 'Guardando…' : 'Otorgar prueba gratis'}</button>
          </fieldset>
        </form>
      )}
      {trial && (
        <>
          <p>
            {live ? 'Prueba vigente hasta el ' : 'La prueba venció el '}
            <strong>{formatDate(license.expires_at, true)}</strong>.
          </p>
          <details open>
            <summary>Extender prueba</summary>
            <form onSubmit={(e) => void submit(e, 'extend')}>
              <fieldset disabled={action.busy}>
                {durations}
                {reasonField()}
                <button className="button primary">Extender prueba</button>
              </fieldset>
            </form>
          </details>
          <details>
            <summary>Convertir en licencia comercial</summary>
            <form onSubmit={(e) => void submit(e, 'convert')}>
              <fieldset disabled={action.busy}>
                <Field label="Nombre del plan"><input name="planName" defaultValue={license.plan_name} maxLength={80} required /></Field>
                <Field label="Período contratado">
                  <select name="billingCycle" defaultValue={license.billing_cycle === 'CUSTOM' ? 'MONTHLY' : license.billing_cycle}>
                    {Object.entries(billingCycles).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </Field>
                <div className="form-row">
                  <Field label="Precio por período (opcional)"><input name="price" type="number" min={0} max={9999999.99} step="0.01" defaultValue={license.price_minor == null ? '' : (license.price_minor / 100).toFixed(2)} /></Field>
                  <Field label="Moneda"><select name="currency" defaultValue={license.currency}><option value="DOP">DOP</option><option value="USD">USD</option></select></Field>
                </div>
                <Field label="Vencimiento de licencia"><input name="expiresAt" type="datetime-local" required /></Field>
                <Field label="Próxima fecha de pago (opcional)" help="Vacía: el pago corresponde al vencimiento."><input name="nextPaymentAt" type="datetime-local" /></Field>
                {modules}
                {limits}
                {reasonField()}
                <button className="button primary">Convertir en licencia comercial</button>
              </fieldset>
            </form>
          </details>
          <details>
            <summary>Finalizar prueba</summary>
            <EndTrial busy={action.busy} onEnd={end} />
          </details>
        </>
      )}
    </PanelShell>
  );
}
function EndTrial({ busy, onEnd }: { busy: boolean; onEnd: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <div className="stack">
      <Field label="Motivo de finalización">
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} />
      </Field>
      <ConfirmButton danger label="Finalizar prueba" confirm="La empresa quedará en modo consulta. ¿Finalizar ahora?" disabled={busy || reason.trim().length < 10} onConfirm={() => onEnd(reason)} />
    </div>
  );
}

export function CreateCompanyPanel({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const action = useAction();
  const [issued, setIssued] = useState<{ ownerEmail: string; accessCode: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const optional = (key: string) => (String(data.get(key) ?? '').trim() ? String(data.get(key)).trim() : undefined);
    const result = await action.run(() => api<{ ownerEmail: string; accessCode: string; expiresAt: string }>('/platform/tenants', {
      method: 'POST',
      body: {
        businessName: data.get('businessName'), legalName: optional('legalName'), rnc: optional('rnc'), phone: optional('phone'),
        branchName: optional('branchName'), ownerName: data.get('ownerName'), ownerEmail: data.get('ownerEmail'), reason: data.get('reason'),
      },
    }));
    if (result) {
      setIssued(result);
      onCreated();
    }
  }
  if (issued)
    return (
      <PanelShell title="Entrega el acceso de forma privada" onClose={onClose}>
        <p>Empresa creada con licencia pendiente. Correo del propietario: <strong>{issued.ownerEmail}</strong>. El código caduca el {formatDate(issued.expiresAt, true)} y se usa una sola vez.</p>
        <Field label="Código de acceso del propietario">
          <input readOnly type="password" value={issued.accessCode} autoComplete="off" />
        </Field>
        <button type="button" className="button secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(issued.accessCode); setCopied('Código copiado. Entrégalo por un canal privado.'); }
          catch { setCopied('No se pudo copiar. Selecciona el código y cópialo manualmente.'); }
        }}>Copiar código de acceso</button>
        <Notice kind="success">{copied}</Notice>
        <p className="help">El propietario abre CashWash, elige «LosYordis creó mi empresa», escribe su correo, este código y su propia contraseña. Después asígnale una prueba gratis o una licencia desde la lista de empresas.</p>
        <button type="button" className="button primary" onClick={onClose}>Ya entregué el código</button>
      </PanelShell>
    );
  return (
    <PanelShell title="Crear empresa para cliente" onClose={onClose}>
      <Notice>{action.error}</Notice>
      <form onSubmit={submit}>
        <fieldset disabled={action.busy}>
          <Field label="Nombre comercial del negocio"><input name="businessName" required maxLength={120} /></Field>
          <div className="form-row">
            <Field label="Razón social (opcional)"><input name="legalName" maxLength={120} /></Field>
            <Field label="RNC o cédula (opcional)"><input name="rnc" inputMode="numeric" pattern="\d{9}|\d{11}" maxLength={11} /></Field>
          </div>
          <div className="form-row">
            <Field label="Teléfono (opcional)"><input name="phone" type="tel" maxLength={20} /></Field>
            <Field label="Sucursal principal (opcional)"><input name="branchName" maxLength={120} placeholder="Principal" /></Field>
          </div>
          <div className="form-row">
            <Field label="Nombre del propietario"><input name="ownerName" required maxLength={120} /></Field>
            <Field label="Correo del propietario para la empresa"><input name="ownerEmail" type="email" required maxLength={254} /></Field>
          </div>
          {reasonField('Motivo o referencia del alta')}
          <p className="help">La empresa se crea sin licencia activa. El propietario elige su contraseña con un código de un solo uso; LosYordis nunca conoce esa contraseña.</p>
          <button className="button primary">{action.busy ? 'Creando…' : 'Crear empresa y generar acceso'}</button>
        </fieldset>
      </form>
    </PanelShell>
  );
}

type Overview = {
  tenant: { deleted_at: string | null; name: string; legal_name: string | null; rnc: string | null; contact_phone: string | null; registration_source: string; created_at: string };
  license: PanelLicense & { next_payment_at: string | null; payment_reminders: boolean };
  owners: { id: string; display_name: string; email: string; active: boolean }[];
  people: { active: number; total: number };
  branches: { id: string; name: string; address: string; people: number; bays: number }[];
  modules: { module_key: string; enabled: boolean }[];
  payments: { id: string; recorded_at: string; amount_minor: number; currency: string; period_end: string }[];
  reminders: { id: string; kind?: string; due_at: string; offset_days: number; status: string; sent_at: string | null; last_error: string | null }[];
  ownerAccess: { id: string; expires_at: string; consumed_at: string | null; revoked_at: string | null }[];
  terminals: { id: string; provider: string; label: string; status: string }[];
  fiscal: { environment: string; status: string } | null;
};
const sources: Record<string, string> = { INVITATION: 'Invitación con licencia', SELF_SERVICE: 'Autorregistro del cliente', PLATFORM: 'Creada por LosYordis' };
export const reminderStates: Record<string, string> = {
  PENDING: 'Pendiente', SENDING: 'Enviando', SENT: 'Enviado', FAILED: 'Fallido', CANCELLED: 'Cancelado', SKIPPED: 'Omitido',
};
export const reminderKinds: Record<string, string> = {
  PAYMENT_DUE: 'Recordatorio de pago', LICENSE_EXPIRED: 'Licencia vencida',
  LICENSE_ACTIVATED: 'Sistema activado', LICENSE_REACTIVATED: 'Activado nuevamente',
};
const reminderLine = (r: { kind?: string; due_at: string; offset_days: number }) => (r.kind ?? 'PAYMENT_DUE') === 'PAYMENT_DUE'
  ? formatDate(r.due_at) + ' · ' + r.offset_days + ' día(s) antes'
  : reminderKinds[r.kind!] + ' · ' + formatDate(r.due_at);
export function CompanyDetail({ company, onClose, onChanged }: { company: PanelCompany; onClose: () => void; onChanged: (message: string) => void }) {
  const overview = useResource<Overview>('/platform/tenants/' + company.id + '/overview');
  const action = useAction(), [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const o = overview.data;
  return (
    <PanelShell title={'Detalle de ' + company.name} onClose={onClose}>
      <Notice>{overview.error || action.error}</Notice>
      {!o ? <Loading /> : (
        <div className="company-detail">
          {o.tenant.deleted_at && <DeletionRecord tenantId={company.id} />}
          <dl className="detail-list">
            <div><dt>Origen</dt><dd>{sources[o.tenant.registration_source]}</dd></div>
            <div><dt>Alta</dt><dd>{formatDate(o.tenant.created_at)}</dd></div>
            <div><dt>Razón social · RNC</dt><dd>{o.tenant.legal_name ?? '—'} · {o.tenant.rnc ?? '—'}</dd></div>
            <div><dt>Teléfono</dt><dd>{o.tenant.contact_phone ?? '—'}</dd></div>
            <div><dt>Licencia</dt><dd>{o.license.approved_at ? licenseStates[o.license.status] : 'Pendiente de aprobación'} · vence {formatDate(o.license.expires_at)}</dd></div>
            <div><dt>Próximo pago acordado</dt><dd>{o.license.next_payment_at ? formatDate(o.license.next_payment_at) : 'Coincide con el vencimiento'}</dd></div>
            <div><dt>Recordatorios de pago</dt><dd>{o.license.payment_reminders ? 'Activos' : 'Desactivados para esta empresa'}</dd></div>
            <div><dt>Personas</dt><dd>{o.people.active} activas de {o.people.total} cuentas</dd></div>
          </dl>
          <h3>Propietarios</h3>
          <ul className="plain-list">
            {o.owners.map((owner) => <li key={owner.id}>{owner.display_name} · {owner.email} · {owner.active ? 'Acceso activo' : 'Acceso sin activar'}</li>)}
          </ul>
          {!o.tenant.deleted_at && o.owners.some((owner) => !owner.active) && (
            <div className="stack">
              <Field label="Motivo para generar un código nuevo"><textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} /></Field>
              <ConfirmButton label="Generar nuevo código de acceso" confirm="El código anterior dejará de funcionar. ¿Generar uno nuevo?" disabled={action.busy || reason.trim().length < 10}
                onConfirm={async () => {
                  const result = await action.run(() => api<{ accessCode: string }>('/platform/tenants/' + company.id + '/owner-access', { method: 'POST', body: { reason } }));
                  if (result) { setCode(result.accessCode); overview.refresh(); onChanged('Nuevo código de acceso generado para ' + company.name + '.'); }
                }} />
              {code && <Field label="Nuevo código de acceso"><input readOnly type="password" value={code} autoComplete="off" /></Field>}
            </div>
          )}
          <h3>Sucursales</h3>
          <ul className="plain-list">
            {o.branches.map((b) => <li key={b.id}><strong>{b.name}</strong> · {b.people} persona(s) · {b.bays} área(s){b.address ? ' · ' + b.address : ''}</li>)}
          </ul>
          <h3>Módulos encendidos</h3>
          <p>{o.modules.filter((m) => m.enabled).map((m) => m.module_key).join(', ') || 'Ninguno'}</p>
          <h3>Pagos recientes</h3>
          {o.payments.length ? (
            <ul className="plain-list">{o.payments.map((p) => <li key={p.id}>{formatDate(p.recorded_at)} · {formatMoney(p.amount_minor, p.currency)} · cubre hasta {formatDate(p.period_end)}</li>)}</ul>
          ) : <p className="help">Sin pagos registrados.</p>}
          <h3>Recordatorios enviados</h3>
          {o.reminders.length ? (
            <ul className="plain-list">{o.reminders.map((r) => <li key={r.id}>{reminderLine(r)} · {reminderStates[r.status]}{r.last_error ? ' · ' + r.last_error : ''}</li>)}</ul>
          ) : <p className="help">Ningún recordatorio todavía.</p>}
          <h3>Terminales e integraciones</h3>
          <p>{o.terminals.length ? o.terminals.map((t) => t.label + ' (' + t.provider + ', ' + (t.status === 'ACTIVE' ? 'activa' : 'pendiente de certificación') + ')').join(' · ') : 'Sin terminales registradas.'}</p>
          <p>Facturación electrónica: {o.fiscal ? o.fiscal.status + ' · ' + o.fiscal.environment : 'no iniciada'}.</p>
        </div>
      )}
    </PanelShell>
  );
}

export function RejectPanel({ company, onClose, onDone, onStale }: { company: PanelCompany; onClose: () => void; onDone: Done; onStale: () => void }) {
  const action = useAction(onStale), [reason, setReason] = useState('');
  return (
    <PanelShell title={'Rechazar registro de ' + company.name} onClose={onClose}>
      <Notice>{action.error}</Notice>
      <p className="help">Cancela la licencia pendiente, desactiva las cuentas de la empresa y libera el correo para un alta legítima. No se borran datos ni auditoría.</p>
      <Field label="Motivo del rechazo"><textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} /></Field>
      <ConfirmButton danger label="Rechazar registro" confirm="Esta acción desactiva las cuentas de la empresa. ¿Continuar?" disabled={action.busy || reason.trim().length < 10}
        onConfirm={async () => {
          const result = await action.run(() => api('/platform/tenants/' + company.id + '/reject', { method: 'POST', body: { version: company.license.version, reason } }));
          if (result) onDone('Registro de ' + company.name + ' rechazado.');
        }} />
    </PanelShell>
  );
}

type ReminderSettings = {
  enabled: boolean; offsets_days: number[]; version: number;
  provider: { name: string; configured: boolean }; scheduler: { cronConfigured: boolean };
  lastRuns: { id: string; trigger: string; started_at: string; summary: Record<string, number>; error: string | null }[];
};
type Reminder = { id: string; tenant_id: string; kind: string; due_at: string; offset_days: number; recipient: string; status: string; attempts: number; last_error: string | null; sent_at: string | null; status_reason: string | null; created_at: string };
export function RemindersPanel() {
  const settings = useResource<ReminderSettings>('/platform/reminders/settings');
  const [status, setStatus] = useState(''), [kind, setKind] = useState('');
  const filters = new URLSearchParams(Object.entries({ status, kind }).filter(([, v]) => v)).toString();
  const list = useResource<{ items: Reminder[] }>('/platform/reminders' + (filters ? '?' + filters : ''));
  const action = useAction(() => settings.refresh());
  const [saved, setSaved] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const offsets = String(data.get('offsets')).split(',').map((v) => Number(v.trim())).filter((v) => Number.isInteger(v));
    const result = await action.run(() => api('/platform/reminders/settings', { method: 'PATCH', body: { version: settings.data!.version, enabled: data.has('enabled'), offsetsDays: offsets, reason: data.get('reason') } }));
    if (result) { setSaved('Configuración de recordatorios guardada y auditada.'); settings.refresh(); }
  }
  async function runNow() {
    const result = await action.run(() => api<{ summary: Record<string, number> }>('/platform/reminders/run', { method: 'POST', body: {} }));
    if (result) {
      const s = result.summary;
      setSaved('Revisión completada: ' + s.scheduled + ' programado(s), ' + s.sent + ' enviado(s), ' + s.cancelled + ' cancelado(s)' + (s.waitingProvider ? ', ' + s.waitingProvider + ' esperando proveedor de correo' : '') + '.');
      settings.refresh(); list.refresh();
    }
  }
  const s = settings.data;
  return (
    <div className="stack">
      <Notice>{settings.error || list.error || action.error}</Notice>
      <Notice kind="success">{saved}</Notice>
      {!s ? <Loading /> : (
        <section className="surface">
          <h3>Recordatorios automáticos por correo</h3>
          {!s.provider.configured && (
            <Notice kind="info">No hay proveedor de correo configurado (faltan RESEND_API_KEY y EMAIL_FROM en el servidor). Los avisos se programan, pero no se envía ningún correo ni se marca como enviado.</Notice>
          )}
          {!s.scheduler.cronConfigured && (
            <p className="help">La ejecución diaria automática requiere CRON_SECRET en el servidor. Mientras tanto puedes ejecutar la revisión manualmente.</p>
          )}
          <form key={s.version} onSubmit={save}>
            <fieldset disabled={action.busy}>
              <label className="check-row"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Enviar recordatorios de pago</label>
              <Field label="Días antes del pago" help="Separados por comas. 0 = el día del pago. Máximo 5 valores entre 0 y 30.">
                <input name="offsets" defaultValue={s.offsets_days.join(', ')} required pattern="\s*\d{1,2}(\s*,\s*\d{1,2}){0,4}\s*" />
              </Field>
              {reasonField('Motivo del cambio')}
              <button className="button primary">Guardar recordatorios</button>
              <button type="button" className="button secondary" onClick={() => void runNow()}>Ejecutar revisión ahora</button>
            </fieldset>
          </form>
          {s.lastRuns.length > 0 && (
            <p className="help">Última revisión: {formatDate(s.lastRuns[0]!.started_at, true)} ({s.lastRuns[0]!.trigger === 'MANUAL' ? 'manual' : 'programada'}).</p>
          )}
        </section>
      )}
      <section className="surface">
        <h3>Historial de envíos</h3>
        <Field label="Estado del aviso">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(reminderStates).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </Field>
        <Field label="Tipo de aviso">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(reminderKinds).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </Field>
        {!list.data ? <Loading /> : list.data.items.length === 0 ? <p className="help">Sin avisos.</p> : (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Tipo</th><th>Fecha</th><th>Anticipación</th><th>Destinatario</th><th>Estado</th><th>Intentos</th><th>Detalle</th></tr></thead>
              <tbody>
                {list.data.items.map((r) => (
                  <tr key={r.id}>
                    <td>{reminderKinds[r.kind] ?? r.kind}</td><td>{formatDate(r.due_at)}</td><td>{r.kind === 'PAYMENT_DUE' ? r.offset_days + ' día(s)' : '—'}</td><td>{r.recipient}</td>
                    <td><span className={'pill pill-' + r.status.toLowerCase()}>{reminderStates[r.status]}</span></td>
                    <td>{r.attempts}</td><td>{r.sent_at ? 'Enviado ' + formatDate(r.sent_at, true) : r.status_reason ?? r.last_error ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

type Beneficiary = { id: string; display_name: string; share_bps: number; bank_name: string | null; account_holder: string | null; account_last4: string | null; version: number };
type Allocation = { id: string; beneficiary_name: string; currency: string; gross_minor: number; fee_minor: number; share_bps: number; amount_minor: number; status: string; transfer_reference: string | null; transferred_at: string | null; version: number; created_at: string };
const allocationStates: Record<string, string> = { PENDING_TRANSFER: 'Pendiente de transferir', TRANSFERRED: 'Transferido', RECONCILED: 'Conciliado' };
export function RevenuePanel() {
  const beneficiaries = useResource<Beneficiary[]>('/platform/beneficiaries');
  const allocations = useResource<{ items: Allocation[]; totals: { beneficiary_name: string; currency: string; status: string; amount_minor: number }[] }>('/platform/allocations');
  const action = useAction(() => { beneficiaries.refresh(); allocations.refresh(); });
  const [saved, setSaved] = useState(''), [editing, setEditing] = useState<string | null>(null), [transferring, setTransferring] = useState<string | null>(null);
  return (
    <div className="stack">
      <Notice>{beneficiaries.error || allocations.error || action.error}</Notice>
      <Notice kind="success">{saved}</Notice>
      <section className="surface">
        <h3>Beneficiarios de LosYordis</h3>
        <p className="help">
          Los clientes pagan una sola vez a la cuenta empresarial. Ni AZUL ni CardNET documentan públicamente un reparto automático
          entre beneficiarios, así que CashWash calcula la participación de cada fundador y registra la transferencia que hace una persona en su banco.
          No se ejecutan ni simulan transferencias.
        </p>
        {beneficiaries.data?.map((b) => (
          <div key={b.id} className="beneficiary-row">
            <div>
              <strong>{b.display_name}</strong> · {(b.share_bps / 100).toFixed(0)} %
              <small>{b.bank_name ? b.bank_name + ' · ' + (b.account_holder ?? '') + (b.account_last4 ? ' · ****' + b.account_last4 : '') : 'Datos bancarios pendientes'}</small>
            </div>
            <button type="button" className="button small secondary" onClick={() => setEditing(editing === b.id ? null : b.id)}>Editar datos de {b.display_name}</button>
            {editing === b.id && (
              <form className="stack" onSubmit={async (e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget), text = (k: string) => String(d.get(k) ?? '').trim() || null;
                const result = await action.run(() => api('/platform/beneficiaries/' + b.id, { method: 'PATCH', body: { version: b.version, bankName: text('bankName'), accountHolder: text('accountHolder'), accountLast4: text('accountLast4'), reason: d.get('reason') } }));
                if (result) { setEditing(null); setSaved('Datos de ' + b.display_name + ' actualizados.'); beneficiaries.refresh(); }
              }}>
                <div className="form-row">
                  <Field label="Banco"><input name="bankName" defaultValue={b.bank_name ?? ''} maxLength={120} /></Field>
                  <Field label="Titular de la cuenta"><input name="accountHolder" defaultValue={b.account_holder ?? ''} maxLength={120} /></Field>
                </div>
                <Field label="Últimos 4 dígitos de la cuenta" help="Nunca escribas el número completo."><input name="accountLast4" defaultValue={b.account_last4 ?? ''} inputMode="numeric" pattern="\d{4}" maxLength={4} /></Field>
                {reasonField('Motivo del cambio')}
                <button className="button primary" disabled={action.busy}>Guardar datos</button>
              </form>
            )}
          </div>
        ))}
      </section>
      <section className="surface">
        <h3>Reparto de cobros</h3>
        {allocations.data && allocations.data.totals.length > 0 && (
          <ul className="status-list">
            {allocations.data.totals.map((t) => <li key={t.beneficiary_name + t.currency + t.status}><span>{t.beneficiary_name} · {allocationStates[t.status]}</span><em>{formatMoney(t.amount_minor, t.currency)}</em></li>)}
          </ul>
        )}
        {!allocations.data ? <Loading /> : allocations.data.items.length === 0 ? <p className="help">Aún no hay cobros registrados para repartir.</p> : (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Fecha</th><th>Beneficiario</th><th>Cobro</th><th>Parte</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                {allocations.data.items.map((a) => (
                  <tr key={a.id}>
                    <td>{formatDate(a.created_at)}</td><td>{a.beneficiary_name} ({a.share_bps / 100} %)</td>
                    <td>{formatMoney(a.gross_minor, a.currency)}{a.fee_minor ? ' − comisión ' + formatMoney(a.fee_minor, a.currency) : ''}</td>
                    <td><strong>{formatMoney(a.amount_minor, a.currency)}</strong></td>
                    <td>{allocationStates[a.status]}{a.transfer_reference ? ' · ' + a.transfer_reference : ''}</td>
                    <td>
                      {a.status === 'PENDING_TRANSFER' && (transferring === a.id ? (
                        <form className="inline-form" onSubmit={async (e) => {
                          e.preventDefault();
                          const d = new FormData(e.currentTarget);
                          const result = await action.run(() => api('/platform/allocations/' + a.id + '/transfer', { method: 'POST', body: { version: a.version, reference: d.get('reference'), transferredAt: new Date(String(d.get('transferredAt'))).toISOString() } }));
                          if (result) { setTransferring(null); setSaved('Transferencia anotada.'); allocations.refresh(); }
                        }}>
                          <input name="reference" aria-label="Referencia bancaria" placeholder="Referencia" required maxLength={120} />
                          <input name="transferredAt" aria-label="Fecha de la transferencia" type="datetime-local" required />
                          <button className="button small primary" disabled={action.busy}>Guardar</button>
                        </form>
                      ) : <button type="button" className="button small secondary" onClick={() => setTransferring(a.id)}>Anotar transferencia</button>)}
                      {a.status === 'TRANSFERRED' && (
                        <button type="button" className="button small secondary" disabled={action.busy} onClick={async () => {
                          const result = await action.run(() => api('/platform/allocations/' + a.id + '/reconcile', { method: 'POST', body: { version: a.version } }));
                          if (result) { setSaved('Reparto conciliado.'); allocations.refresh(); }
                        }}>Conciliar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const auditNames: Record<string, string> = {
  'invitation.issued': 'Invitación emitida', 'invitation.revoked': 'Invitación revocada', 'founder.activated': 'Fundador activado',
  'founder.invited': 'Invitación de fundador emitida',
  'tenant.self_registered': 'Empresa autorregistrada', 'tenant.created_for_client': 'Empresa creada para cliente',
  'tenant.registration_rejected': 'Registro rechazado', 'owner_access.reissued': 'Nuevo código de acceso',
  'reminders.settings_updated': 'Recordatorios configurados', 'jobs.maintenance_run': 'Revisión manual ejecutada',
  'tenant.deleted': 'Empresa eliminada (datos archivados)',
  'support.started': 'Entrada en modo soporte', 'support.ended': 'Salida del modo soporte',
  'beneficiary.updated': 'Beneficiario actualizado', 'allocation.transferred': 'Transferencia anotada', 'allocation.reconciled': 'Reparto conciliado',
};
const securityNames: Record<string, string> = {
  'auth.login_failed': 'Inicio de sesión fallido',
  'auth.login_locked': 'Acceso bloqueado por intentos repetidos',
  'auth.login_blocked': 'Intento durante un bloqueo',
  'auth.platform_login': 'Entrada de superadmin',
  'auth.password_change_failed': 'Cambio de contraseña con clave actual incorrecta',
};
const outcomeNames: Record<string, string> = { BLOCKED: 'Bloqueado', FAILED: 'Fallido', SUCCEEDED: 'Correcto', DETECTED: 'Detectado' };
/** Eventos de seguridad (solo lectura): ayuda a detectar ataques de contraseña y accesos inesperados. */
function SecurityEventsList() {
  const [cursor, setCursor] = useState<string | null>(null);
  const page = useResource<{ items: { id: string; event: string; outcome: string; created_at: string; user_name: string | null; tenant_name: string | null; ip_ref: string | null }[]; hasMore: boolean; nextCursor: string | null }>(
    '/platform/security-events' + (cursor ? '?cursor=' + cursor : ''));
  return (
    <section className="surface">
      <h3>Eventos de seguridad</h3>
      <p className="help">Intentos fallidos, bloqueos automáticos y cada entrada de superadmin. La IP se muestra como una referencia anónima.</p>
      <Notice>{page.error}</Notice>
      {!page.data ? <Loading /> : page.data.items.length === 0 ? <p className="help">Sin eventos.</p> : (
        <ol className="audit-list">
          {page.data.items.map((e) => (
            <li key={e.id}>
              <strong>{securityNames[e.event] ?? e.event} · {outcomeNames[e.outcome] ?? e.outcome}</strong>
              <span>{[e.user_name, e.tenant_name].filter(Boolean).join(' · ') || 'Cuenta no identificada'} · {formatDate(e.created_at, true)}{e.ip_ref ? ' · IP ' + e.ip_ref : ''}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="button-row">
        <button type="button" className="button small secondary" disabled={!cursor} onClick={() => setCursor(null)}>Más recientes</button>
        <button type="button" className="button small secondary" disabled={!page.data?.hasMore} onClick={() => setCursor(page.data!.nextCursor)}>Más antiguos</button>
      </div>
    </section>
  );
}
export function PlatformAuditPanel() {
  return <><PlatformAuditList /><SecurityEventsList /></>;
}
function PlatformAuditList() {
  const [cursor, setCursor] = useState<string | null>(null);
  const page = useResource<{ items: { id: string; action: string; actor_name: string | null; created_at: string; details: Record<string, unknown> }[]; hasMore: boolean; nextCursor: string | null }>(
    '/platform/audit' + (cursor ? '?cursor=' + cursor : ''));
  return (
    <section className="surface">
      <h3>Auditoría de plataforma</h3>
      <p className="help">Registro append-only de las acciones de LosYordis. Los cambios de licencia de cada empresa están en su historial.</p>
      <Notice>{page.error}</Notice>
      {!page.data ? <Loading /> : (
        <ol className="audit-list">
          {page.data.items.map((e) => (
            <li key={e.id}>
              <strong>{auditNames[e.action] ?? e.action}</strong>
              <span>{e.actor_name ?? 'Sistema o cliente'} · {formatDate(e.created_at, true)}</span>
              {typeof e.details.reason === 'string' && <small>{e.details.reason}</small>}
            </li>
          ))}
        </ol>
      )}
      <div className="button-row">
        <button type="button" className="button small secondary" disabled={!cursor} onClick={() => setCursor(null)}>Más recientes</button>
        <button type="button" className="button small secondary" disabled={!page.data?.hasMore} onClick={() => setCursor(page.data!.nextCursor)}>Más antiguos</button>
      </div>
    </section>
  );
}

type Deletion = {
  id: string; tenant_name: string; deleted_by_name: string; deleted_at: string; reason: string;
  row_counts: Record<string, number>; snapshot_sha256: string;
};
/** Registro permanente de una empresa eliminada y descarga de la copia completa de sus datos. */
export function DeletionRecord({ tenantId }: { tenantId: string }) {
  const record = useResource<Deletion>('/platform/tenants/' + tenantId + '/deletion');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    setError('');
    try {
      const full = await api<Deletion & { snapshot: unknown }>('/platform/tenants/' + tenantId + '/deletion?include=snapshot');
      const blob = new Blob([JSON.stringify(full, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'cashwash-archivo-' + full.tenant_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-' + full.deleted_at.slice(0, 10) + '.json';
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!record.data) return <Notice>{record.error}</Notice>;
  const r = record.data;
  const total = Object.values(r.row_counts).reduce((sum, n) => sum + n, 0);
  return (
    <div className="deletion-record" role="note" aria-label="Registro de eliminación">
      <strong>Empresa eliminada el {formatDate(r.deleted_at, true)}</strong>
      <span>Por {r.deleted_by_name}. Motivo: {r.reason}</span>
      <span>{total} registros archivados de forma permanente. Huella SHA-256: <code>{r.snapshot_sha256.slice(0, 16)}…</code></span>
      <Notice>{error}</Notice>
      <button type="button" className="button small secondary" disabled={busy} onClick={() => void download()}>
        {busy ? 'Preparando…' : 'Descargar copia de los datos'}
      </button>
    </div>
  );
}

export function DeletePanel({ company, onClose, onDone }: { company: PanelCompany; onClose: () => void; onDone: Done }) {
  const action = useAction(), [reason, setReason] = useState(''), [confirmName, setConfirmName] = useState('');
  const ready = reason.trim().length >= 10 && confirmName.trim() === company.name.trim();
  return (
    <PanelShell title={'Eliminar ' + company.name} onClose={onClose}>
      <Notice>{action.error}</Notice>
      <div className="deletion-warning">
        <p><strong>Qué ocurre al eliminar:</strong></p>
        <ul>
          <li>Se guarda una copia completa e inmutable de todos los datos de la empresa (órdenes, clientes, caja, pagos, equipo y auditoría).</li>
          <li>Se desactivan sus cuentas, se cierran sus sesiones y su licencia queda cancelada.</li>
          <li>La empresa queda congelada: nadie puede modificarla ni reactivarla después.</li>
          <li>La eliminación queda registrada con tu nombre, la fecha y el motivo.</li>
        </ul>
        <p className="help">Ningún dato se borra de la base de datos. El correo del propietario queda libre para un alta nueva.</p>
      </div>
      <Field label="Motivo de la eliminación"><textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} /></Field>
      <Field label={'Escribe «' + company.name + '» para confirmar'}>
        <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" maxLength={120} />
      </Field>
      <ConfirmButton danger label="Eliminar empresa" confirm="Esta acción no se puede deshacer. ¿Eliminar definitivamente?" disabled={action.busy || !ready}
        onConfirm={async () => {
          const result = await action.run(() => api<{ rowCounts: Record<string, number> }>('/platform/tenants/' + company.id + '/delete', { method: 'POST', body: { confirmName, reason } }));
          if (result) onDone(company.name + ' fue eliminada. Sus datos quedaron archivados y la eliminación registrada.');
        }} />
    </PanelShell>
  );
}

/** Entrar al panel de una empresa en modo soporte. El cliente verá el ojito mientras dure. */
export function SupportPanel({ company, onClose }: { company: PanelCompany; onClose: () => void }) {
  const [reason, setReason] = useState(''), [minutes, setMinutes] = useState('60');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function start() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/support/start', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenantId: company.id, reason, minutes: Number(minutes) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message ?? 'No se pudo entrar en modo soporte');
      window.location.href = '/';
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <PanelShell title={'Entrar al panel de ' + company.name} onClose={onClose}>
      <Notice>{error}</Notice>
      <div className="support-explainer">
        <Icon name="eye" size={18} />
        <p>
          Verás y usarás el panel de {company.name} como su dueño, para ayudarle (por ejemplo, registrar un cobro).
          Tendrás el mismo control que su dueño (equipo, roles, módulos, datos del negocio, caja y todo lo demás), excepto
          cambiar la contraseña del dueño o aceptar los términos por él. El cliente verá un ojito
          mientras estés dentro y cada acción quedará firmada como «Soporte LosYordis» en su historial.
        </p>
      </div>
      <Field label="Motivo del acceso"><textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} placeholder="Ej.: El dueño pidió ayuda para cobrar la orden de la placa A123456" /></Field>
      <Field label="Duración máxima">
        <select value={minutes} onChange={(e) => setMinutes(e.target.value)}>
          <option value="15">15 minutos</option>
          <option value="30">30 minutos</option>
          <option value="60">1 hora</option>
          <option value="120">2 horas</option>
        </select>
      </Field>
      <button type="button" className="button primary" disabled={busy || reason.trim().length < 10} onClick={() => void start()}>
        {busy ? 'Entrando…' : 'Entrar en modo soporte'}
      </button>
    </PanelShell>
  );
}
