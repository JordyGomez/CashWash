'use client';
import { useEffect, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { canTransition, type WashState } from '@cashwash/shared/operations';
import {
  api,
  ApiError,
  can,
  categoryNames,
  moduleEnabled,
  money,
  stateNames,
  useResource,
} from '../lib/client';
import type { Board as BoardData, History, Order, Session } from '../lib/types';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';
import { BaySelect } from './bay-select';

// Columnas según el estado real de la orden (0.17). Entregadas y canceladas están en Historial.
const groups = [
  { key: 'pending', name: 'Pendientes', states: ['RECEIVED'] },
  { key: 'queued', name: 'En espera', states: ['WAITING'] },
  { key: 'assigned', name: 'Asignadas', states: ['ASSIGNED'] },
  {
    key: 'washing',
    name: 'En proceso',
    states: ['EXTERIOR', 'INTERIOR', 'DETAILING', 'DRYING', 'INSPECTION'],
  },
  { key: 'ready', name: 'Terminadas', states: ['READY'] },
];
const GettingStarted = dynamic(() => import('./insights').then((m) => m.GettingStarted), { ssr: false });

export function Board({
  session,
  branchId,
  onReceive,
  onNavigate,
  selectedOrder,
  onSelect,
}: {
  session: Session;
  branchId: string;
  onReceive: () => void;
  onNavigate?: (view: string) => void;
  selectedOrder: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [filter, setFilter] = useState('');
  const board = useResource<BoardData>(
    can(session, 'orders.read') && branchId ? '/board?branchId=' + branchId + '&limit=100' : null,
    15000,
  );
  const items =
    board.data?.items.filter(
      (o) =>
        (o.plate ?? 'sin placa').toLowerCase().includes(filter.toLowerCase()) ||
        o.id.toLowerCase().includes(filter.toLowerCase()),
    ) ?? [];
  const count = Object.values(board.data?.counts ?? {}).reduce(
    (sum, value) => sum + (value ?? 0),
    0,
  );
  return (
    <>
      <SectionHeading
        eyebrow="LA SUCURSAL, DE UN VISTAZO"
        title="Tu operación, en orden"
        description="Acompaña cada vehículo desde la recepción hasta la entrega."
        action={
          can(session, 'orders.create') && (
            <button
              className="button primary"
              onClick={onReceive}
              disabled={session.license.readOnly}
            >
              <Icon name="plus" />
              Nueva recepción
            </button>
          )
        }
      />
      <div className="board-toolbar">
        <div className="search-input">
          <Icon name="search" size={18} />
          <input
            aria-label="Buscar placa u orden en el tablero"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Buscar placa u orden"
          />
        </div>
        <div className="update-status">
          <span className={'status-dot' + (board.error ? ' offline' : '')} />
          <span>
            {board.error
              ? 'No se pudo actualizar'
              : board.data
                ? 'Actualizado ' +
                  new Date(board.data.asOf).toLocaleTimeString('es-DO', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'Consultando operación'}
            <small>Se consulta cada 15 segundos</small>
          </span>
          <button
            className="icon-button"
            title="Actualizar tablero"
            aria-label="Actualizar tablero"
            onClick={board.refresh}
            disabled={board.loading}
          >
            <Icon name="refresh" size={18} />
          </button>
        </div>
      </div>
      <Notice>{board.error}</Notice>
      {!can(session, 'orders.read') ? (
        <Empty title="Sin acceso al tablero">
          Tu rol todavía no tiene permisos operativos. Solicita al propietario que los revise.
        </Empty>
      ) : board.loading && !board.data ? (
        <Loading />
      ) : board.data && count === 0 ? (
        <Empty
          title={
            can(session, 'orders.create')
              ? 'Todo listo para tu próxima visita'
              : 'No tienes vehículos asignados'
          }
          action={
            can(session, 'orders.create') && (
              <button
                className="button primary"
                disabled={session.license.readOnly}
                onClick={onReceive}
              >
                <Icon name="plus" />
                Recibir primer vehículo
              </button>
            )
          }
        >
          {can(session, 'orders.create')
            ? 'Las órdenes reales de esta sucursal aparecerán aquí cuando recibas un vehículo.'
            : 'Aquí verás los vehículos que el equipo te asigne para trabajar.'}
        </Empty>
      ) : (
        <div className="kanban">
          {groups.map((group) => (
            <section className={'kanban-column ' + group.key} key={group.key}>
              <div className="column-title">
                <h2>
                  <span className="column-dot" />
                  {group.name}
                </h2>
                <span className="column-count">
                  {group.states.reduce(
                    (sum, state) => sum + (board.data?.counts[state as WashState] ?? 0),
                    0,
                  )}
                </span>
              </div>
              <div className="column-content">
                {items
                  .filter((order) => group.states.includes(order.state))
                  .map((order) => (
                    <OrderCard key={order.id} order={order} onSelect={() => onSelect(order.id)} />
                  ))}
                {!items.some((order) => group.states.includes(order.state)) && (
                  <p className="column-empty">
                    {filter ? 'Sin coincidencias' : 'Sin vehículos en esta etapa'}
                  </p>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
      {board.data?.hasMore && (
        <Notice kind="info">
          Hay más de 100 órdenes activas. El tablero prioriza las urgentes y las recibidas primero.
        </Notice>
      )}
      {/* El Kanban es lo primero; la guía de primeros pasos queda debajo. */}
      {onNavigate && <GettingStarted session={session} onNavigate={onNavigate} />}
      <p className="board-footnote">
        <Icon name="lock" size={14} />
        Las etapas de lavado y el estado de pago son independientes.
      </p>
      {selectedOrder && (
        <Dialog title="Detalle de la orden" onClose={() => onSelect(null)}>
          <OrderDetail orderId={selectedOrder} session={session} onUpdated={board.refresh} />
        </Dialog>
      )}
    </>
  );
}
function OrderCard({ order, onSelect }: { order: Order; onSelect: () => void }) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000),
  );
  return (
    <article className={'order-card' + (order.state === 'READY' ? ' ready-card' : '')}>
      <div className="order-card-top">
        <span className="vehicle-icon">
          <Icon name="car" size={23} />
        </span>
        <span className="order-number">#{order.id.slice(0, 6).toUpperCase()}</span>
        {order.priority && <span className="priority-badge">Prioridad</span>}
      </div>
      <h3>{order.plate ?? 'Sin placa'}</h3>
      <p className="vehicle-model">
        {[order.make, order.model].filter(Boolean).join(' ') || categoryNames[order.category]}
      </p>
      <p className="order-service">{order.lines.map((line) => line.name).join(' + ')}</p>
      <div className="order-meta">
        <span>
          <Icon name="clock" size={14} />
          {minutes < 1 ? 'Recién recibido' : minutes + ' min desde recepción'}
        </span>
        <span>
          <Icon name="people" size={14} />
          {order.assigned_name ?? (order.state === 'WAITING' ? 'Esperando lavador o área libre' : 'Sin asignar')}
          {order.bay ? ' · ' + order.bay : ''}
        </span>
      </div>
      <div className="order-card-bottom">
        <span className={'badge state-' + order.state.toLowerCase()}>
          {stateNames[order.state]}
        </span>
        <button
          className="text-button"
          onClick={onSelect}
          aria-label={'Ver orden ' + (order.plate ?? order.id.slice(0, 6))}
        >
          Ver orden
          <Icon name="arrow" size={15} />
        </button>
      </div>
      {order.total_minor !== undefined && (
        <p className="order-amount">
          Importe de la orden <strong>{money(order.total_minor)}</strong>
        </p>
      )}
    </article>
  );
}
export function OrderDetail({
  orderId,
  session,
  onUpdated,
}: {
  orderId: string;
  session: Session;
  onUpdated: () => void;
}) {
  const order = useResource<Order>('/orders/' + orderId),
    history = useResource<History[]>('/orders/' + orderId + '/history');
  const workflow = useResource<{ states: WashState[]; version: number }>('/workflow');
  const operators = useResource<{ id: string; display_name: string }[]>(
    order.data && can(session, 'orders.assign') && moduleEnabled(session, 'employees')
      ? '/operators?branchId=' + order.data.branch_id
      : null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState(''),
    [target, setTarget] = useState('');
  const current = order.data;
  const nextStates = current
    ? (workflow.data?.states ?? []).filter(
        (state) =>
          canTransition(current.state, state, workflow.data?.states ?? []) &&
          can(
            session,
            state === 'DELIVERED'
              ? 'orders.deliver'
              : state === 'CANCELLED'
                ? 'orders.cancel'
                : 'orders.transition',
          ),
      )
    : [];
  useEffect(() => {
    setTarget('');
  }, [current?.version]);
  async function mutate(path: string, body: unknown) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api(path, { method: 'PATCH', body });
      order.refresh();
      history.refresh();
      onUpdated();
      setSuccess('Orden actualizada');
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        order.refresh();
        history.refresh();
        onUpdated();
      }
    } finally {
      setBusy(false);
    }
  }
  async function transition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !target) return;
    if (
      target === 'DELIVERED' &&
      !window.confirm(
        '¿Marcar el vehículo como entregado? Esta acción no registra ni confirma un pago.',
      )
    )
      return;
    const data = new FormData(event.currentTarget);
    await mutate('/orders/' + current.id + '/state', {
      state: target,
      version: current.version,
      note: String(data.get('note') ?? ''),
    });
  }
  if (!current)
    return (
      <>
        <Notice>{order.error}</Notice>
        <Loading />
      </>
    );
  const closed = ['DELIVERED', 'CANCELLED'].includes(current.state);
  return (
    <>
      <Notice>{error || order.error}</Notice>
      <Notice kind="success">{success}</Notice>
      <div className="detail-vehicle">
        <div className="vehicle-icon large">
          <Icon name="car" size={32} />
        </div>
        <div>
          <h2>{current.plate ?? 'Vehículo sin placa'}</h2>
          <p>
            {[current.make, current.model].filter(Boolean).join(' ') ||
              categoryNames[current.category]}
          </p>
        </div>
        <span className="badge">{stateNames[current.state]}</span>
      </div>
      <dl className="detail-grid">
        <div>
          <dt>Referencia</dt>
          <dd>#{current.id.slice(0, 8).toUpperCase()}</dd>
        </div>
        <div>
          <dt>Recibido</dt>
          <dd>
            {new Date(current.created_at).toLocaleString('es-DO', {
              timeZone: session.tenant.timezone,
            })}
          </dd>
        </div>
        <div>
          <dt>Responsable</dt>
          <dd>{current.assigned_name ?? 'Sin asignar'}</dd>
        </div>
        <div>
          <dt>Área de lavado</dt>
          <dd>{current.bay ?? 'Sin área asignada'}</dd>
        </div>
        <div>
          <dt>Prioridad</dt>
          <dd>{current.priority ? 'Prioritario' : 'Normal'}</dd>
        </div>
      </dl>
      <div className="detail-lines">
        {current.lines.map((line) => (
          <div key={line.id}>
            <span>
              {line.name}
              <small>{line.duration_minutes} min estimados</small>
            </span>
            {line.amount_minor !== undefined && <strong>{money(line.amount_minor)}</strong>}
          </div>
        ))}
        {current.total_minor !== undefined && (
          <div className="detail-total">
            <span>Importe de la orden</span>
            <strong>{money(current.total_minor)}</strong>
          </div>
        )}
      </div>
      {current.notes && (
        <div className="detail-note">
          <strong>Observaciones</strong>
          <p>{current.notes}</p>
        </div>
      )}
      <p className="help">
        Esta orden no es una factura. La entrega operativa no confirma que se haya realizado el
        cobro.
      </p>
      {!closed && nextStates.length > 0 && (
        <form className="detail-section" onSubmit={transition}>
          <h3>Avanzar la operación</h3>
          <fieldset disabled={busy || session.license.readOnly}>
            <Field label="Nuevo estado">
              <select value={target} onChange={(e) => setTarget(e.target.value)} required>
                <option value="">Elige el siguiente estado</option>
                {nextStates.map((state) => (
                  <option key={state} value={state}>
                    {stateNames[state]}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={
                target === 'CANCELLED' ? 'Motivo de cancelación' : 'Nota del cambio (opcional)'
              }
            >
              <input
                name="note"
                key={current.version}
                maxLength={1000}
                minLength={target === 'CANCELLED' ? 5 : undefined}
                required={target === 'CANCELLED'}
              />
            </Field>
            <button className="button primary" disabled={busy || !target}>
              {busy ? 'Guardando…' : 'Guardar estado'}
            </button>
          </fieldset>
        </form>
      )}
      {!closed && can(session, 'orders.assign') && (
        <form
          className="detail-section"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            await mutate('/orders/' + current.id + '/assignment', {
              assignedUserId: moduleEnabled(session, 'employees') ? data.get('assignedUserId') || null : current.assigned_user_id,
              ...(data.get('bayId') === 'legacy' ? {} : { bayId: data.get('bayId') || null }),
              version: current.version,
            });
          }}
        >
          <h3>Asignación de trabajo</h3>
          <Notice>{operators.error}</Notice>
          <fieldset key={current.version} disabled={busy || session.license.readOnly}>
            {moduleEnabled(session, 'employees') && <Field label="Empleado responsable">
              <select name="assignedUserId" defaultValue={current.assigned_user_id ?? ''}>
                <option value="">Sin asignar</option>
                {operators.data?.map((person) => (
                  <option value={person.id} key={person.id}>
                    {person.display_name}
                  </option>
                ))}
              </select>
            </Field>}
            <BaySelect branchId={current.branch_id} currentId={current.bay_id} currentName={current.bay} />
            <button className="button secondary" disabled={busy || operators.loading}>
              Guardar asignación
            </button>
          </fieldset>
        </form>
      )}
      <section className="detail-section">
        <h3>Historial de la orden</h3>
        <Notice>{history.error}</Notice>
        {history.loading && !history.data && <Loading />}
        <ol className="history-list">
          {history.data?.map((event) => (
            <li key={event.id}>
              <span className="history-dot" />
              <div>
                <strong>
                  {event.event_type === 'CREATED'
                    ? 'Vehículo recibido'
                    : event.event_type === 'ASSIGNED'
                      ? 'Asignación actualizada'
                      : stateNames[event.new_state]}
                </strong>
                <time>
                  {new Date(event.occurred_at).toLocaleString('es-DO', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                    timeZone: session.tenant.timezone,
                  })}
                  {' · ' + event.actor_name}
                  {event.previous_state &&
                    ' · ' +
                      Math.floor(event.elapsed_seconds / 60) +
                      ' min desde ' +
                      (stateNames[event.previous_state] ?? 'estado anterior').toLowerCase()}
                </time>
                {event.details.note && <p>{event.details.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
