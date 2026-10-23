'use client';
import { useState, type FormEvent } from 'react';
import { washStates } from '@cashwash/shared/operations';
import { can, categoryNames, money, stateNames, useResource } from '../lib/client';
import type { Order, Page, Session } from '../lib/types';
import { OrderDetail } from './board';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';

type Filters = { plate: string; state: string; fromDate: string; throughDate: string };
const emptyFilters: Filters = { plate: '', state: '', fromDate: '', throughDate: '' };
export function OrdersHistory({ session, branchId }: { session: Session; branchId: string }) {
  const [draft, setDraft] = useState<Filters>(emptyFilters),
    [filters, setFilters] = useState<Filters>(emptyFilters),
    [after, setAfter] = useState<string | null>(null),
    [previous, setPrevious] = useState<(string | null)[]>([]),
    [selected, setSelected] = useState<string | null>(null),
    [error, setError] = useState('');
  const query = new URLSearchParams({ branchId, sort: 'recent', limit: '25' });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (after) query.set('after', after);
  const orders = useResource<Page<Order>>(branchId && can(session, 'orders.read') ? '/orders?' + query : null);
  const prices = can(session, 'orders.prices');
  function resetPage() { setAfter(null); setPrevious([]); setSelected(null); }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const plate = draft.plate.replace(/[\s-]+/g, '').toUpperCase();
    if (plate && !/^[A-Z0-9]{2,16}$/.test(plate)) {
      setError('Indica al menos dos letras o números de la placa.');
      return;
    }
    if (draft.fromDate && draft.throughDate && draft.fromDate > draft.throughDate) {
      setError('La fecha final debe ser igual o posterior a la inicial.');
      return;
    }
    setError('');
    setFilters({ ...draft, plate });
    resetPage();
    orders.refresh();
  }
  return (
    <>
      <SectionHeading eyebrow="CADA VISITA CUENTA" title="Historial de órdenes"
        description="Consulta las visitas de la sucursal, incluidos vehículos entregados y órdenes canceladas."
        action={<button className="button secondary" onClick={orders.refresh} disabled={orders.loading || !branchId}>
          <Icon name="refresh" size={18} />Actualizar historial
        </button>} />
      <form className="surface order-history-filters" onSubmit={apply} aria-label="Filtros del historial">
        <Field label="Buscar placa en historial" help="Placa completa o parcial, con al menos dos caracteres.">
          <input value={draft.plate} maxLength={32} placeholder="Ej. A123456"
            onChange={(e) => setDraft({ ...draft, plate: e.target.value })} />
        </Field>
        <Field label="Estado de la orden">
          <select value={draft.state} onChange={(e) => setDraft({ ...draft, state: e.target.value })}>
            <option value="">Todos los estados</option>
            {washStates.map((state) => <option key={state} value={state}>{stateNames[state]}</option>)}
          </select>
        </Field>
        <Field label="Recibido desde">
          <input type="date" value={draft.fromDate} max={draft.throughDate || undefined}
            onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })} />
        </Field>
        <Field label="Recibido hasta">
          <input type="date" value={draft.throughDate} min={draft.fromDate || undefined}
            onChange={(e) => setDraft({ ...draft, throughDate: e.target.value })} />
        </Field>
        <div className="order-history-actions">
          <button className="button primary" disabled={orders.loading || !branchId}><Icon name="search" size={18} />Buscar órdenes</button>
          <button className="button secondary" type="button" disabled={orders.loading}
            onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setError(''); resetPage(); orders.refresh(); }}>
            Limpiar filtros
          </button>
        </div>
        <p className="help">Las fechas corresponden a la recepción, en la hora del negocio. Se incluye todo el día final.</p>
      </form>
      <Notice>{error || orders.error}</Notice>
      {!branchId ? <Notice kind="info">Selecciona una sucursal para consultar sus órdenes.</Notice> :
        orders.loading ? <Loading text="Consultando historial…" /> : orders.data && !orders.error && (
          orders.data.items.length === 0 ? <Empty title="Sin órdenes para esta búsqueda">
            Prueba otra placa, estado o período, o limpia los filtros para consultar todas las visitas.
          </Empty> : <>
            <p className="help">Más recientes primero · {orders.data.items.length} orden(es) en esta página</p>
            <div className="table-wrap order-history-results" role="region" aria-label="Resultados del historial" tabIndex={0}>
              <table>
                <caption className="sr-only">Órdenes de la sucursal seleccionada</caption>
                <thead><tr><th scope="col">Orden / vehículo</th><th scope="col">Recibido</th><th scope="col">Estado</th><th scope="col">Responsable</th>{prices && <th scope="col">Importe de orden</th>}<th scope="col">Detalle</th></tr></thead>
                <tbody>{orders.data.items.map((order) => <tr key={order.id}>
                  <td><strong>{order.plate ?? 'Sin placa'}</strong><small className="table-subtext">#{order.id.slice(0, 8).toUpperCase()} · {[order.make, order.model].filter(Boolean).join(' ') || categoryNames[order.category]}</small></td>
                  <td data-label="Recibido">{new Date(order.created_at).toLocaleString('es-DO', { timeZone: session.tenant.timezone, dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td data-label="Estado"><span className={'badge state-' + order.state.toLowerCase()}>{stateNames[order.state]}</span></td>
                  <td data-label="Responsable">{order.assigned_name ?? 'Sin asignar'}</td>
                  {prices && <td data-label="Importe de orden">{order.total_minor === undefined ? '—' : money(order.total_minor)}</td>}
                  <td><button className="text-button" onClick={() => setSelected(order.id)}
                    aria-label={'Ver visita ' + order.id.slice(0, 8).toUpperCase() + ' de ' + (order.plate ?? 'vehículo sin placa')}>
                    Ver detalle<Icon name="arrow" size={15} />
                  </button></td>
                </tr>)}</tbody>
              </table>
            </div>
          </>
        )}
      <nav className="pagination" aria-label="Páginas del historial">
        <button className="button secondary" disabled={!previous.length || orders.loading}
          onClick={() => { setAfter(previous.at(-1) ?? null); setPrevious(previous.slice(0, -1)); setSelected(null); }}>
          Anterior
        </button>
        <span>Página {previous.length + 1}</span>
        <button className="button secondary" disabled={!orders.data?.hasMore || orders.loading || Boolean(orders.error)}
          onClick={() => { setPrevious([...previous, after]); setAfter(orders.data!.nextCursor); setSelected(null); }}>
          Siguiente
        </button>
      </nav>
      {selected && <Dialog title="Detalle de la orden" onClose={() => setSelected(null)}>
        <OrderDetail key={selected} orderId={selected} session={session} onUpdated={orders.refresh} />
      </Dialog>}
    </>
  );
}
