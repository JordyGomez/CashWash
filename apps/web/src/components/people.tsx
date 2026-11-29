'use client';
import { useState, type FormEvent } from 'react';
import { api, can, categoryNames, roleNames, useResource } from '../lib/client';
import type { Customer, Employee, Page, Role, Session, Vehicle } from '../lib/types';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';

export function Customers({ session }: { session: Session }) {
  const [tab, setTab] = useState<'customers' | 'vehicles'>('customers'),
    [query, setQuery] = useState(''),
    [after, setAfter] = useState<string | null>(null),
    [previous, setPrevious] = useState<(string | null)[]>([]),
    [creating, setCreating] = useState(false);
  const path =
    '/' +
    tab +
    '?limit=25' +
    (after ? '&after=' + after : '') +
    (query.trim()
      ? '&' + (tab === 'vehicles' ? 'plate' : 'search') + '=' + encodeURIComponent(query.trim())
      : '');
  const rows = useResource<Page<Customer & Vehicle>>(path);
  const writable = can(session, 'customers.write') && !session.license.readOnly;
  function reset() {
    setAfter(null);
    setPrevious([]);
  }
  return (
    <>
      <SectionHeading
        eyebrow="CONOCE A QUIENES VUELVEN"
        title="Clientes y vehículos"
        description="Una visita puede comenzar con una placa, un teléfono o simplemente un vehículo."
        action={
          writable && (
            <button className="button primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              {tab === 'customers' ? 'Nuevo cliente' : 'Nuevo vehículo'}
            </button>
          )
        }
      />
      <div className="list-toolbar">
        <div className="segmented" aria-label="Tipo de registro">
          <button
            aria-pressed={tab === 'customers'}
            className={tab === 'customers' ? 'active' : ''}
            onClick={() => {
              setTab('customers');
              setQuery('');
              reset();
            }}
          >
            Clientes
          </button>
          <button
            aria-pressed={tab === 'vehicles'}
            className={tab === 'vehicles' ? 'active' : ''}
            onClick={() => {
              setTab('vehicles');
              setQuery('');
              reset();
            }}
          >
            Vehículos
          </button>
        </div>
        <form
          className="search-input"
          onSubmit={(e) => {
            e.preventDefault();
            reset();
            rows.refresh();
          }}
        >
          <Icon name="search" size={18} />
          <input
            aria-label={tab === 'vehicles' ? 'Buscar vehículo por placa' : 'Buscar cliente'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
            placeholder={tab === 'vehicles' ? 'Placa exacta' : 'Nombre, teléfono o correo'}
          />
        </form>
      </div>
      <Notice>{rows.error}</Notice>
      {rows.loading && !rows.data && <Loading />}
      {rows.data &&
        (rows.data.items.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {tab === 'customers' ? (
                    <>
                      <th>Cliente</th>
                      <th>Teléfono</th>
                      <th>Correo</th>
                    </>
                  ) : (
                    <>
                      <th>Placa</th>
                      <th>Vehículo</th>
                      <th>Categoría</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.data.items.map((row) => (
                  <tr key={row.id}>
                    {tab === 'customers' ? (
                      <>
                        <td>
                          <strong>{row.name ?? 'Sin nombre registrado'}</strong>
                        </td>
                        <td>{row.phone ?? '—'}</td>
                        <td>{row.email ?? '—'}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          <strong>{row.plate ?? 'Sin placa'}</strong>
                        </td>
                        <td>
                          {[row.make, row.model].filter(Boolean).join(' ') || 'Sin marca o modelo'}
                        </td>
                        <td>{categoryNames[row.category]}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={
              query
                ? 'No encontramos coincidencias'
                : tab === 'customers'
                  ? 'Cada cliente tiene su historia'
                  : 'Tu primer vehículo está por llegar'
            }
          >
            {query
              ? 'Revisa tu búsqueda o crea un nuevo registro si corresponde.'
              : 'Los registros reales de tu negocio aparecerán aquí.'}
          </Empty>
        ))}
      <div className="pagination">
        <button
          className="button secondary small"
          disabled={!previous.length || rows.loading}
          onClick={() => {
            setAfter(previous.at(-1) ?? null);
            setPrevious((v) => v.slice(0, -1));
          }}
        >
          Anterior
        </button>
        <span>Página {previous.length + 1}</span>
        <button
          className="button secondary small"
          disabled={!rows.data?.hasMore || rows.loading}
          onClick={() => {
            setPrevious((v) => [...v, after]);
            setAfter(rows.data!.nextCursor);
          }}
        >
          Siguiente
        </button>
      </div>
      {creating && (
        <Dialog
          title={tab === 'customers' ? 'Nuevo cliente' : 'Nuevo vehículo'}
          onClose={() => setCreating(false)}
        >
          <CustomerVehicleForm
            type={tab}
            onSaved={() => {
              setCreating(false);
              reset();
              rows.refresh();
            }}
          />
        </Dialog>
      )}
    </>
  );
}
function CustomerVehicleForm({
  type,
  onSaved,
}: {
  type: 'customers' | 'vehicles';
  onSaved: () => void;
}) {
  const customers = useResource<Page<Customer>>(
    type === 'vehicles' ? '/customers?limit=100' : null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget),
      optional = (name: string) => String(data.get(name) ?? '').trim() || null;
    setBusy(true);
    setError('');
    try {
      const body =
        type === 'customers'
          ? {
              name: optional('name'),
              phone: optional('phone'),
              email: optional('email'),
              rnc: optional('rnc'),
            }
          : {
              plate: optional('plate'),
              category: data.get('category'),
              customerId: optional('customerId'),
              make: optional('make'),
              model: optional('model'),
              color: optional('color'),
              year: optional('year') ? Number(data.get('year')) : null,
            };
      await api('/' + type, { method: 'POST', body });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <Notice>{error}</Notice>
      <fieldset disabled={busy}>
        {type === 'customers' ? (
          <>
            <p className="help">
              Registra al menos un dato. No necesitas completar todos los campos.
            </p>
            <Field label="Nombre (opcional)">
              <input name="name" maxLength={120} autoComplete="name" />
            </Field>
            <div className="form-grid">
              <Field label="Teléfono (opcional)">
                <input name="phone" type="tel" minLength={5} maxLength={30} />
              </Field>
              <Field label="Correo (opcional)">
                <input name="email" type="email" maxLength={254} />
              </Field>
            </div>
            <Field label="RNC o cédula (opcional)">
              <input name="rnc" inputMode="numeric" pattern="[0-9]{9}|[0-9]{11}" />
            </Field>
          </>
        ) : (
          <>
            <Field label="Placa (opcional)">
              <input name="plate" maxLength={20} placeholder="Deja vacío si no tiene placa" />
            </Field>
            <Field label="Categoría">
              <select name="category">
                {Object.entries(categoryNames).map(([v, text]) => (
                  <option key={v} value={v}>
                    {text}
                  </option>
                ))}
              </select>
            </Field>
            <div className="form-grid">
              <Field label="Marca (opcional)">
                <input name="make" maxLength={120} />
              </Field>
              <Field label="Modelo (opcional)">
                <input name="model" maxLength={120} />
              </Field>
              <Field label="Color (opcional)">
                <input name="color" maxLength={120} />
              </Field>
              <Field label="Año (opcional)">
                <input name="year" type="number" min={1900} max={new Date().getFullYear() + 2} />
              </Field>
            </div>
            <Field label="Cliente (opcional)">
              <select name="customerId">
                <option value="">Sin cliente asociado</option>
                {customers.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name ?? c.phone ?? c.email}
                  </option>
                ))}
              </select>
            </Field>
            <Notice>{customers.error}</Notice>
          </>
        )}
        <button className="button primary" disabled={busy}>
          {busy ? 'Guardando…' : type === 'customers' ? 'Guardar cliente' : 'Guardar vehículo'}
        </button>
      </fieldset>
    </form>
  );
}
export function Team({ session, branchId }: { session: Session; branchId: string }) {
  const employees = useResource<Employee[]>('/employees'),
    roles = useResource<Role[]>('/roles');
  const [creating, setCreating] = useState(false),
    [secret, setSecret] = useState<{ login?: string; initialPassword: string } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const writable = can(session, 'employees.write') && !session.license.readOnly;
  // 0.17: solo el equipo de CashWash crea cuentas (en modo soporte). La empresa las solicita.
  const supportSelf = session.support?.mode === 'self';
  const [requested, setRequested] = useState('');
  const availableRoles =
    roles.data?.filter(
      (r) => r.name !== 'OWNER' && r.permissions.every((p) => session.permissions.includes(p)),
    ) ?? [];
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!supportSelf) {
        const role = availableRoles.find((r) => r.id === data.get('roleId'));
        await api('/support/requests', {
          method: 'POST',
          body: {
            kind: 'NEW_USER',
            description: String(data.get('note') || '').trim() || 'Nueva persona para el equipo: ' + String(data.get('name')),
            details: { personName: data.get('name'), roleName: role?.name, branchId },
          },
        });
        setCreating(false);
        setRequested('Solicitud enviada a soporte. Te avisaremos en Soporte cuando la cuenta esté lista.');
        return;
      }
      const result = await api<{ login: string; initialPassword: string }>('/employees', {
        method: 'POST',
        body: { name: data.get('name'), roleId: data.get('roleId'), branchId },
      });
      setCreating(false);
      setSecret(result);
      employees.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // 0.17: los accesos los restablece CashWash. La empresa lo pide a soporte con un clic.
  async function requestReset(person: Employee) {
    if (!window.confirm('¿Pedir a CashWash que restablezca el acceso de ' + person.display_name + '?')) return;
    setBusy(true);
    setError('');
    setRequested('');
    try {
      await api('/support/requests', {
        method: 'POST',
        body: {
          kind: 'ACCESS_RECOVERY',
          description: 'Restablecer el acceso de ' + person.display_name + '.',
          details: { personName: person.display_name, userId: person.id },
        },
      });
      setRequested('Solicitud enviada. CashWash restablecerá el acceso de ' + person.display_name + ' y te dará la contraseña temporal en Soporte.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function reset(person: Employee) {
    if (
      !window.confirm(
        '¿Restablecer el acceso de ' + person.display_name + '? Se cerrarán todas sus sesiones.',
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ initialPassword: string }>(
        '/employees/' + person.id + '/reset-password',
        { method: 'POST', body: {} },
      );
      setSecret({ login: person.email, ...result });
      employees.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const people = employees.data?.filter((p) => !p.branch_id || p.branch_id === branchId) ?? [];
  return (
    <>
      <SectionHeading
        eyebrow="QUIENES HACEN QUE PASE"
        title="Tu equipo"
        description="Cada persona tiene su acceso individual con solo los permisos que necesita. Las cuentas nuevas las crea el equipo de CashWash."
        action={
          writable && (
            <button
              className="button primary"
              disabled={!branchId}
              onClick={() => {
                setError('');
                setCreating(true);
              }}
            >
              <Icon name="plus" />
              {supportSelf ? 'Nueva persona' : 'Solicitar nueva persona'}
            </button>
          )
        }
      />
      <Notice>{error || employees.error || roles.error}</Notice>
      <Notice kind="success">{requested}</Notice>
      {employees.loading && !employees.data && <Loading />}
      {people.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Persona</th>
                <th>Rol</th>
                <th>Acceso</th>
                <th>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {people.map((person) => {
                const role = roles.data?.find((r) => r.id === person.role_id);
                return (
                  <tr key={person.id}>
                    <td>
                      <strong>{person.display_name}</strong>
                      <small className="table-subtext">{person.email}</small>
                    </td>
                    <td>{roleNames[role?.name ?? ''] ?? role?.name ?? 'Rol personalizado'}</td>
                    <td>
                      <span
                        className={
                          'badge ' + (person.must_change_password ? 'muted-badge' : 'state-ready')
                        }
                      >
                        {!person.active
                          ? 'Desactivado'
                          : person.must_change_password
                            ? 'Cambio inicial pendiente'
                            : 'Activo'}
                      </span>
                    </td>
                    <td>
                      {writable &&
                        role &&
                        role.name !== 'OWNER' &&
                        role.permissions.every((p) => session.permissions.includes(p)) && (
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() => (supportSelf ? reset(person) : requestReset(person))}
                          >
                            {supportSelf ? 'Restablecer acceso' : 'Pedir a soporte que restablezca'}
                          </button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        !employees.loading && (
          <Empty title="Tu equipo se reúne aquí">
            Añade las personas que trabajan en esta sucursal para darles un acceso individual.
          </Empty>
        )
      )}
      {creating && (
        <Dialog title={supportSelf ? 'Añadir persona al equipo' : 'Solicitar una persona nueva'} onClose={() => setCreating(false)}>
          <Notice>{error}</Notice>
          <form onSubmit={create}>
            <fieldset disabled={busy}>
              <Field label="Nombre y apellido">
                <input name="name" maxLength={120} required />
              </Field>
              <Field label="Rol de acceso">
                <select name="roleId" required defaultValue="">
                  <option value="" disabled>
                    Selecciona un rol
                  </option>
                  {availableRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {roleNames[role.name] ?? role.name}
                    </option>
                  ))}
                </select>
              </Field>
              {!supportSelf && (
                <Field label="Comentario para soporte (opcional)">
                  <input name="note" maxLength={500} placeholder="Por ejemplo: entra el lunes en el turno de la tarde" />
                </Field>
              )}
              <p className="help">
                {supportSelf
                  ? 'Se creará un identificador interno y una contraseña aleatoria. La persona tendrá que cambiarla al entrar.'
                  : 'El equipo de CashWash creará la cuenta y te entregará el acceso de forma segura. Puedes seguir la solicitud en Soporte.'}
              </p>
              <button className="button primary" disabled={busy || roles.loading}>
                {busy ? 'Enviando…' : supportSelf ? 'Crear acceso' : 'Enviar solicitud'}
              </button>
            </fieldset>
          </form>
        </Dialog>
      )}
      {secret && (
        <Dialog title="Guarda este acceso ahora" onClose={() => setSecret(null)}>
          <Notice kind="info">
            Esta contraseña se muestra una sola vez. Entrégala a la persona por un canal privado.
          </Notice>
          <div className="secret-box">
            <span>Identificador de acceso</span>
            <output aria-label="Identificador de acceso">{secret.login}</output>
            <span>Contraseña inicial</span>
            <output aria-label="Contraseña inicial">{secret.initialPassword}</output>
          </div>
          <p className="help">
            El identificador terminado en .cashwash.local sirve para entrar; no es un correo
            electrónico de entrega.
          </p>
          <button className="button primary" onClick={() => setSecret(null)}>
            Ya guardé los datos
          </button>
        </Dialog>
      )}
    </>
  );
}
