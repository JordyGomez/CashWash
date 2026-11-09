'use client';
import { useState, type FormEvent } from 'react';
import { permissions, type Permission } from '@cashwash/shared/modules';
import { washStates, type WashState } from '@cashwash/shared/operations';
import { api, can, stateNames, useResource } from '../lib/client';
import type { Branch, Session } from '../lib/types';
import { moduleNames } from '../lib/modules';
import {
  billingCycles, businessTimeZones, formatDate, formatDateTime, formatMoney, licensePrice, licenseStates, paymentMethods, renewalModes,
  type CommercialLicense,
} from '../lib/licenses';
import type { Subscription } from '../lib/types';
import { Field, Icon, Loading, Notice, SectionHeading } from './ui';

const permissionNames: Record<Permission, string> = {
  'tenant.read': 'Consultar el negocio',
  'tenant.write': 'Editar el negocio',
  'branches.read': 'Consultar sucursales',
  'branches.write': 'Crear sucursales',
  'employees.read': 'Consultar equipo',
  'employees.write': 'Crear y restablecer accesos',
  'roles.write': 'Crear roles',
  'modules.write': 'Configurar módulos',
  'audit.read': 'Consultar auditoría',
  'customers.read': 'Consultar clientes y vehículos',
  'customers.write': 'Registrar clientes y vehículos',
  'catalog.read': 'Consultar catálogo',
  'catalog.write': 'Editar servicios y precios',
  'orders.read': 'Consultar órdenes',
  'orders.create': 'Recibir vehículos',
  'orders.transition': 'Cambiar etapas de lavado',
  'orders.assign': 'Asignar el trabajo',
  'orders.cancel': 'Cancelar órdenes',
  'orders.deliver': 'Registrar entrega',
  'orders.prices': 'Ver importes de órdenes',
  'workflow.write': 'Configurar etapas del negocio',
  'billing.read': 'Consultar cobros y recibos',
  'billing.collect': 'Registrar cobros manuales',
  'billing.partial': 'Autorizar pagos parciales',
  'billing.discount': 'Autorizar descuentos',
  'billing.refund': 'Registrar reembolsos',
  'billing.reports': 'Consultar reportes de caja',
  'cash.manage': 'Crear cajas y operar turnos del equipo',
  'cash.open': 'Abrir turno de caja',
  'cash.close': 'Cerrar turno de caja',
  'cash.adjust': 'Registrar entradas y salidas de efectivo',
};
type SettingsData = {
  tenant: Session['tenant'] & { legal_name: string | null; rnc: string | null; version: number };
  license: CommercialLicense & {
    max_branches: number; max_employees: number; status: string;
    expires_at: string; grace_until: string | null; approved: boolean;
    activated_at: string | null; renewal_mode: string;
  };
};
export function Settings({
  session,
  branches,
  onChanged,
}: {
  session: Session;
  branches: Branch[];
  onChanged: () => void;
}) {
  const subscription = useResource<Subscription>('/subscription');
  const details = useResource<SettingsData>('/tenant'),
    workflow = useResource<{ states: WashState[]; version: number }>('/workflow');
  const [error, setError] = useState(''),
    [success, setSuccess] = useState(''),
    [busy, setBusy] = useState(false);
  async function save(path: string, body: unknown, method = 'PATCH') {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api(path, { method, body });
      setSuccess('Cambios guardados');
      details.refresh();
      workflow.refresh();
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SectionHeading
        eyebrow="A LA MEDIDA DE TU NEGOCIO"
        title="Configuración"
        description="Personaliza tu empresa y mantén únicamente las funciones que necesitas."
      />
      <Notice>{error || details.error || workflow.error}</Notice>
      <Notice kind="success">{success}</Notice>
      {!details.data ? (
        <Loading />
      ) : (
        <div className="settings-grid">
          <section className="surface subscription-panel" id="mi-suscripcion">
            <h2>Mi licencia</h2>
            <SubscriptionDetails license={details.data.license} subscription={subscription.data} />
            <p className="help">LosYordis autoriza las renovaciones y los cambios de plan. <a href="/terminos" target="_blank" rel="noreferrer">Ver términos y condiciones</a></p>
          </section>
          <FiscalReadiness />
          <SupportHistory />
          <section className="surface">
            <h2>Identidad del negocio</h2>
            <p className="help">Estos datos identifican tu empresa dentro de la plataforma.</p>
            <form
              key={details.data.tenant.version}
              onSubmit={async (e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                await save('/tenant', {
                  name: d.get('name'),
                  legalName: String(d.get('legalName') ?? '').trim() || null,
                  rnc: String(d.get('rnc') ?? '').trim() || null,
                  primaryColor: d.get('primaryColor'),
                  timezone: d.get('timezone'),
                  version: details.data!.tenant.version,
                });
              }}
            >
              <fieldset disabled={busy || session.license.readOnly}>
                <Field label="Nombre comercial">
                  <input
                    name="name"
                    defaultValue={details.data.tenant.name}
                    maxLength={120}
                    required
                  />
                </Field>
                <Field label="Razón social (opcional)">
                  <input
                    name="legalName"
                    defaultValue={details.data.tenant.legal_name ?? ''}
                    maxLength={120}
                  />
                </Field>
                <div className="form-grid">
                  <Field label="RNC o cédula (opcional)">
                    <input
                      name="rnc"
                      inputMode="numeric"
                      pattern="[0-9]{9}|[0-9]{11}"
                      defaultValue={details.data.tenant.rnc ?? ''}
                    />
                  </Field>
                  <Field label="Color de la empresa">
                    <input
                      name="primaryColor"
                      type="color"
                      defaultValue={details.data.tenant.primary_color}
                    />
                  </Field>
                </div>
                <Field
                  label="Zona horaria del negocio"
                  help="Se usa para calcular los vencimientos de la licencia y mostrar fechas."
                >
                  <select name="timezone" defaultValue={details.data.tenant.timezone}>
                    {[...new Set([details.data.tenant.timezone, ...businessTimeZones])].map((zone) => (
                      <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </Field>
                <button className="button primary" disabled={busy}>
                  Guardar identidad
                </button>
              </fieldset>
            </form>
            <div className="support-id">
              <small>ID de empresa para soporte</small>
              <code>{session.tenant.id}</code>
              <button
                className="text-button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(session.tenant.id);
                    setSuccess('ID de empresa copiado');
                  } catch {
                    setError('No se pudo copiar. Selecciona el ID y cópialo manualmente.');
                  }
                }}
              >
                Copiar ID
              </button>
            </div>
          </section>
          <section className="surface">
            <h2>Módulos y funcionalidades</h2>
            <p className="help">Al desactivar una función, conservas sus datos e históricos.</p>
            <div className="module-list">
              {session.modules
                .filter((m) => m.available)
                .map((m) => (
                  <div className="module-row" key={m.key}>
                    <div>
                      <strong>{moduleNames[m.key]}</strong>
                      <small>
                        {m.essential
                          ? 'Núcleo esencial del negocio'
                          : !m.entitled
                            ? 'No incluido en la licencia'
                            : m.key === 'billing'
                              ? 'Cobros manuales, recibos internos y arqueo'
                              : 'Gestiona accesos individuales y asignaciones'}
                      </small>
                    </div>
                    {m.essential ? (
                      <span className="badge">
                        <Icon name="lock" size={12} />
                        Esencial
                      </span>
                    ) : (
                      <label className="toggle">
                        <input
                          type="checkbox"
                          aria-label={moduleNames[m.key]}
                          checked={m.effectiveEnabled}
                          disabled={
                            busy ||
                            session.license.readOnly ||
                            !m.entitled ||
                            !can(session, 'modules.write')
                          }
                          onChange={(e) =>
                            void save('/modules/' + m.key, { enabled: e.target.checked })
                          }
                        />
                        <span />
                      </label>
                    )}
                  </div>
                ))}
            </div>
            <details className="planned-modules">
              <summary>Ver funciones previstas</summary>
              <ul>
                {session.modules
                  .filter((m) => !m.available)
                  .map((m) => (
                    <li key={m.key}>
                      <span>{moduleNames[m.key]}</span>
                      <small>En desarrollo</small>
                    </li>
                  ))}
              </ul>
            </details>
            <p className="help">
              DGII, CardNET y AZUL requieren implementación y habilitación oficial. No hay emisión
              ni procesamiento bancario activo.
            </p>
          </section>
          <section className="surface">
            <h2>Sucursales</h2>
            <p className="help">
              Tu licencia permite {details.data.license.max_branches} sucursal(es). Cada operación
              pertenece a una sucursal.
            </p>
            <ul className="branch-list">
              {branches.map((branch) => (
                <li key={branch.id}>
                  <Icon name="pin" size={18} />
                  <div>
                    <strong>{branch.name}</strong>
                    <small>{branch.address || 'Sin dirección registrada'}</small>
                  </div>
                </li>
              ))}
            </ul>
            {can(session, 'branches.write') && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    d = new FormData(form);
                  if (
                    await save(
                      '/branches',
                      { name: d.get('branchName'), address: d.get('address') },
                      'POST',
                    )
                  )
                    form.reset();
                }}
              >
                <fieldset
                  disabled={
                    busy ||
                    session.license.readOnly ||
                    branches.length >= details.data.license.max_branches
                  }
                >
                  <Field label="Nombre de nueva sucursal">
                    <input name="branchName" maxLength={120} required />
                  </Field>
                  <Field label="Dirección (opcional)">
                    <input name="address" maxLength={300} />
                  </Field>
                  <button className="button secondary" disabled={busy}>
                    Crear sucursal
                  </button>
                </fieldset>
                {branches.length >= details.data.license.max_branches && (
                  <p className="help">Se alcanzó el límite de sucursales de esta licencia.</p>
                )}
              </form>
            )}
          </section>
          {can(session, 'workflow.write') && workflow.data && (
            <section className="surface">
              <h2>Etapas de lavado</h2>
              <p className="help">
                Oculta las etapas que tu operación no necesita. Las etapas esenciales y aquellas en
                uso se conservan.
              </p>
              <form
                key={workflow.data.version}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  await save('/workflow', {
                    version: workflow.data!.version,
                    states: washStates.filter(
                      (s) =>
                        ['RECEIVED', 'READY', 'DELIVERED', 'CANCELLED'].includes(s) ||
                        d.getAll('states').includes(s),
                    ),
                  });
                }}
              >
                <fieldset disabled={busy || session.license.readOnly}>
                  <div className="workflow-options">
                    {washStates.map((state) => (
                      <label className="check-label" key={state}>
                        <input
                          type="checkbox"
                          name="states"
                          value={state}
                          defaultChecked={workflow.data!.states.includes(state)}
                          disabled={['RECEIVED', 'READY', 'DELIVERED', 'CANCELLED'].includes(state)}
                        />
                        {stateNames[state]}
                        {['RECEIVED', 'READY', 'DELIVERED', 'CANCELLED'].includes(state) && (
                          <small>Esencial</small>
                        )}
                      </label>
                    ))}
                  </div>
                  <button className="button secondary" disabled={busy}>
                    Guardar etapas
                  </button>
                </fieldset>
              </form>
            </section>
          )}
          {can(session, 'roles.write') && (
            <section className="surface settings-wide">
              <h2>Crear un rol personalizado</h2>
              <p className="help">
                Los roles iniciales ya están disponibles en Equipo. Crea uno específico para dar
                únicamente las acciones necesarias.
              </p>
              <form
                onSubmit={async (e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    d = new FormData(form);
                  if (
                    await save(
                      '/roles',
                      { name: d.get('roleName'), permissions: d.getAll('permissions') },
                      'POST',
                    )
                  )
                    form.reset();
                }}
              >
                <fieldset disabled={busy || session.license.readOnly}>
                  <Field label="Nombre del rol">
                    <input
                      name="roleName"
                      maxLength={120}
                      required
                      placeholder="Ej. Responsable de recepción"
                    />
                  </Field>
                  <div className="permission-options">
                    {permissions
                      .filter((p) => session.permissions.includes(p))
                      .map((p) => (
                        <label className="check-label" key={p}>
                          <input type="checkbox" name="permissions" value={p} />
                          {permissionNames[p]}
                        </label>
                      ))}
                  </div>
                  <button className="button secondary" disabled={busy}>
                    Crear rol
                  </button>
                </fieldset>
              </form>
            </section>
          )}
        </div>
      )}
    </>
  );
}

const sourceText = { SCHEDULED: 'Fecha acordada con LosYordis', EXPIRY: 'Coincide con el vencimiento de la licencia' };
function SubscriptionDetails({ license, subscription }: { license: SettingsData['license']; subscription?: Subscription }) {
  const status = !license.approved
    ? 'Pendiente de aprobación por LosYordis'
    : subscription?.trial
      ? 'Prueba gratuita autorizada'
      : licenseStates[license.status];
  return (
    <>
      <dl className="detail-list">
        <div><dt>Estado</dt><dd>{status}</dd></div>
        <div><dt>Plan</dt><dd>{license.plan_name}</dd></div>
        <div><dt>Período</dt><dd>{billingCycles[license.billing_cycle]}</dd></div>
        <div><dt>Precio acordado</dt><dd>{licensePrice(license)}</dd></div>
        {subscription && (
          <div className="detail-highlight">
            <dt>Próxima fecha de pago</dt>
            <dd>
              {subscription.nextPaymentAt ? (
                <>
                  {formatDate(subscription.nextPaymentAt)}
                  <small>
                    {sourceText[subscription.nextPaymentSource!]}
                    {subscription.daysUntilPayment !== null &&
                      ' · ' + (subscription.daysUntilPayment < 0
                        ? 'vencida hace ' + -subscription.daysUntilPayment + ' día(s)'
                        : subscription.daysUntilPayment === 0 ? 'hoy'
                          : 'en ' + subscription.daysUntilPayment + ' día(s)')}
                  </small>
                </>
              ) : subscription.trial ? 'Sin cobro durante la prueba' : 'Sin cobro programado'}
            </dd>
          </div>
        )}
        <div><dt>{subscription?.trial ? 'Fin de la prueba' : 'Vencimiento de la licencia'}</dt><dd>{new Date(license.expires_at).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo' })}</dd></div>
        {license.grace_until && <div><dt>Fin de gracia</dt><dd>{new Date(license.grace_until).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo' })}</dd></div>}
        {subscription?.autoRenew ? (
          <div><dt>Renovación automática</dt><dd>Activada</dd></div>
        ) : subscription?.renewalMode === 'AUTOMATIC' ? (
          <div><dt>Renovación</dt><dd>Automática, sin cargos: la licencia continúa al terminar cada período y LosYordis registra el pago</dd></div>
        ) : (
          subscription && <div><dt>Renovación</dt><dd>Manual: LosYordis registra cada pago y renueva la licencia</dd></div>
        )}
        {subscription?.activatedAt && <div><dt>Activada el</dt><dd>{new Date(subscription.activatedAt).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo' })}</dd></div>}
        <div><dt>Límites contratados</dt><dd>{license.max_branches} sucursal(es) · {license.max_employees} persona(s), incluido el dueño</dd></div>
      </dl>
      {subscription && subscription.payments.length > 0 && (
        <details className="subscription-payments">
          <summary>Pagos registrados ({subscription.payments.length})</summary>
          <ul>
            {subscription.payments.map((p) => (
              <li key={p.recorded_at}>
                <span>{formatDate(p.recorded_at)}</span>
                <strong>{formatMoney(p.amount_minor, p.currency)}</strong>
                <small>{paymentMethods[p.method] ?? p.method} · cubre hasta {formatDate(p.period_end)}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
type Readiness = { canIssue: boolean; checks: { key: string; ok: boolean; text: string }[] };
function FiscalReadiness() {
  const readiness = useResource<Readiness>('/fiscal/readiness');
  if (!readiness.data) return null;
  return (
    <section className="surface">
      <h2>Facturación electrónica (e-CF)</h2>
      <p className="help">
        CashWash todavía no emite comprobantes fiscales. Los recibos de caja son internos y no sustituyen un e-CF.
        Esta lista muestra lo que falta para habilitarla.
      </p>
      <ul className="readiness-list">
        {readiness.data.checks.map((check) => (
          <li key={check.key} className={check.ok ? 'ok' : 'pending'}>
            <Icon name={check.ok ? 'check' : 'clock'} size={16} />
            <span>{check.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type SupportVisit = { id: string; admin_name: string; reason: string; started_at: string; expires_at: string; ended_at: string | null; active: boolean };
/** Transparencia: cada vez que LosYordis entró en modo soporte, quién, por qué y cuánto duró. */
function SupportHistory() {
  const visits = useResource<SupportVisit[]>('/support/sessions');
  return (
    <section className="surface">
      <h2>Accesos de soporte de LosYordis</h2>
      <p className="help">Cuando LosYordis entra a tu panel para ayudarte verás un ojito arriba. Aquí queda el registro de cada acceso; lo que hagan aparece con su nombre en el historial.</p>
      {!visits.data ? <Loading /> : visits.data.length === 0 ? <p className="help">Nadie de LosYordis ha entrado a tu panel.</p> : (
        <ul className="support-visits">
          {visits.data.map((v) => (
            <li key={v.id} className={v.active ? 'active' : ''}>
              <Icon name="eye" size={15} />
              <div>
                <strong>{v.admin_name}{v.active ? ' · ahora mismo' : ''}</strong>
                <span>{formatDate(v.started_at, true)} · {v.reason}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
