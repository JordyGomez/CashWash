'use client';
import { useState, type FormEvent } from 'react';
import { permissions, type Permission } from '@cashwash/shared/modules';
import { washStates, type WashState } from '@cashwash/shared/operations';
import { api, can, stateNames, useResource } from '../lib/client';
import type { Branch, Session } from '../lib/types';
import { moduleNames } from '../lib/modules';
import {
  billingCycles, businessTimeZones, formatDateTime, licensePrice, licenseStates, renewalModes,
  type CommercialLicense,
} from '../lib/licenses';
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
          <section className="surface">
            <h2>Mi licencia</h2>
            <dl className="detail-list">
              <div><dt>Estado</dt><dd>{details.data.license.approved ? licenseStates[details.data.license.status] : 'Pendiente de aprobación por LosYordis'}</dd></div>
              <div><dt>Plan</dt><dd>{details.data.license.plan_name}</dd></div>
              <div><dt>Período contratado</dt><dd>{billingCycles[details.data.license.billing_cycle]}</dd></div>
              <div><dt>Precio acordado</dt><dd>{licensePrice(details.data.license)}</dd></div>
              <div><dt>Activada el</dt><dd>{details.data.license.activated_at ? formatDateTime(details.data.license.activated_at, details.data.tenant.timezone) : 'Pendiente de activación'}</dd></div>
              <div><dt>Vencimiento</dt><dd>{formatDateTime(details.data.license.expires_at, details.data.tenant.timezone)}</dd></div>
              <div><dt>Renovación</dt><dd>{renewalModes[details.data.license.renewal_mode] ?? details.data.license.renewal_mode}</dd></div>
              {details.data.license.grace_until && <div><dt>Fin de gracia</dt><dd>{formatDateTime(details.data.license.grace_until, details.data.tenant.timezone)}</dd></div>}
              <div><dt>Límites contratados</dt><dd>{details.data.license.max_branches} sucursal(es) · {details.data.license.max_employees} persona(s), incluido el dueño</dd></div>
            </dl>
            <p className="help">LosYordis autoriza las renovaciones y los cambios de plan.</p>
          </section>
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
