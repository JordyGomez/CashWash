'use client';
import { useRef, useState, type FormEvent } from 'react';
import { api, can, categoryNames, money, useResource } from '../lib/client';
import type { Customer, Page, Quote, Service, Session, Vehicle } from '../lib/types';
import { Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';
import { BaySelect } from './bay-select';

export function Reception({
  session,
  branchId,
  onCreated,
  onCatalog,
}: {
  session: Session;
  branchId: string;
  onCreated: (id: string) => void;
  onCatalog: () => void;
}) {
  const services = useResource<Page<Service>>(
    branchId ? '/services?branchId=' + branchId + '&limit=100' : null,
  );
  const customers = useResource<Page<Customer>>(
    can(session, 'customers.read') ? '/customers?limit=100' : null,
  );
  const [vehicle, setVehicle] = useState<Vehicle | null>(null),
    [matches, setMatches] = useState<Vehicle[]>([]),
    [plateValue, setPlateValue] = useState(''),
    [noPlate, setNoPlate] = useState(false),
    [vehicleCategory, setCategory] = useState('SEDAN');
  const [selected, setSelected] = useState<string[]>([]),
    [quote, setQuote] = useState<Quote | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [searching, setSearching] = useState(false);
  const pending = useRef<{ key: string; vehicleId: string } | null>(null);
  const priceServices =
    services.data?.items.filter((s) =>
      s.prices.some((p) => p.category === (vehicle?.category ?? vehicleCategory)),
    ) ?? [];
  const readonly = session.license.readOnly;
  function resetIntent() {
    pending.current = null;
    setQuote(null);
  }
  function chooseVehicle(value: Vehicle) {
    setVehicle(value);
    setCategory(value.category);
    setPlateValue(value.plate ?? '');
    setNoPlate(!value.plate);
    setMatches([]);
    setSelected([]);
    resetIntent();
  }
  async function search() {
    if (!plateValue.trim()) return;
    setSearching(true);
    setError('');
    try {
      const result = await api<Page<Vehicle>>('/vehicles?plate=' + encodeURIComponent(plateValue));
      setMatches(result.items);
      if (result.items.length === 1) chooseVehicle(result.items[0]!);
      else if (!result.items.length) {
        setVehicle(null);
        setError('No encontramos esta placa. Puedes registrarla al recibir el vehículo.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!selected.length) throw new Error('Selecciona al menos un servicio');
      let intention = pending.current;
      if (!intention) {
        let vehicleId = vehicle?.id;
        if (!vehicleId) {
          if (!can(session, 'customers.write'))
            throw new Error('Tu rol necesita un vehículo ya registrado');
          const created = await api<Vehicle>('/vehicles', {
            method: 'POST',
            body: {
              plate: noPlate ? null : plateValue.trim() || null,
              category: vehicleCategory,
              make: String(data.get('make') ?? '').trim() || null,
              model: String(data.get('model') ?? '').trim() || null,
              customerId: data.get('customerId') || null,
            },
          });
          vehicleId = created.id;
          setVehicle(created); // Conserva un vehículo creado si se corta la conexión al cotizar/recibir.
        }
        intention = { key: crypto.randomUUID(), vehicleId };
        pending.current = intention;
      }
      const body = { branchId, vehicleId: intention.vehicleId, serviceIds: selected };
      if (can(session, 'orders.prices')) {
        const currentQuote = await api<Quote>('/orders/quote', { method: 'POST', body });
        setQuote(currentQuote);
      }
      const order = await api<{ id: string }>('/orders', {
        method: 'POST',
        key: intention.key,
        body: {
          ...body,
          bayId: data.get('bayId') || null,
          notes: String(data.get('notes') ?? ''),
          priority: data.get('priority') === 'on',
        },
      });
      pending.current = null;
      onCreated(order.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const amount = priceServices
    .filter((s) => selected.includes(s.id))
    .reduce(
      (sum, s) =>
        sum +
        (s.prices.find((p) => p.category === (vehicle?.category ?? vehicleCategory))?.amountMinor ??
          0),
      0,
    );
  return (
    <>
      <SectionHeading
        eyebrow="UNA NUEVA VISITA"
        title="Recibir un vehículo"
        description="Busca una placa o registra una visita rápida. Los datos del cliente son opcionales."
      />
      <Notice>{error || services.error}</Notice>
      {services.loading && !services.data && <Loading />}
      {services.data && !services.data.items.length ? (
        <Empty
          title="Primero, configura tus servicios"
          action={
            can(session, 'catalog.write') && (
              <button className="button primary" onClick={onCatalog}>
                Ir a servicios
              </button>
            )
          }
        >
          Esta sucursal todavía no tiene servicios disponibles para recibir vehículos.
        </Empty>
      ) : (
        <form className="reception-layout" onSubmit={submit}>
          <div className="reception-main">
            <section className="surface">
              <div className="step-heading">
                <span>01</span>
                <div>
                  <h2>El vehículo</h2>
                  <p>Una placa ayuda a reconocer a quien vuelve.</p>
                </div>
              </div>
              <fieldset disabled={busy || readonly}>
                <div className="search-plate">
                  <Field label="Placa" help="También puedes continuar sin placa.">
                    <input
                      name="plate"
                      value={plateValue}
                      disabled={noPlate}
                      onChange={(e) => {
                        setPlateValue(e.target.value);
                        setVehicle(null);
                        setMatches([]);
                        resetIntent();
                      }}
                      maxLength={20}
                      placeholder="Ej. A123456"
                      autoComplete="off"
                    />
                  </Field>
                  <button
                    className="button secondary"
                    type="button"
                    onClick={search}
                    disabled={noPlate || !plateValue.trim() || searching}
                  >
                    <Icon name="search" />
                    {searching ? 'Buscando…' : 'Buscar'}
                  </button>
                </div>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={noPlate}
                    onChange={(e) => {
                      setNoPlate(e.target.checked);
                      setVehicle(null);
                      resetIntent();
                    }}
                  />
                  El vehículo no tiene placa
                </label>
                {vehicle && (
                  <div className="vehicle-found">
                    <Icon name="check" size={18} />
                    <span>Vehículo registrado · {categoryNames[vehicle.category]}</span>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setVehicle(null);
                        setSelected([]);
                        resetIntent();
                      }}
                    >
                      Cambiar
                    </button>
                  </div>
                )}
                {matches.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    className="match-row"
                    onClick={() => chooseVehicle(v)}
                  >
                    {v.plate ?? 'Sin placa'} · {v.make} {v.model}
                  </button>
                ))}
                {!vehicle && (
                  <>
                    <div className="form-grid">
                      <Field label="Tipo de vehículo">
                        <select
                          value={vehicleCategory}
                          onChange={(e) => {
                            setCategory(e.target.value);
                            setSelected([]);
                            resetIntent();
                          }}
                        >
                          {Object.entries(categoryNames).map(([v, text]) => (
                            <option key={v} value={v}>
                              {text}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Marca (opcional)">
                        <input
                          name="make"
                          maxLength={120}
                          placeholder="Marca"
                          onChange={resetIntent}
                        />
                      </Field>
                      <Field label="Modelo (opcional)">
                        <input
                          name="model"
                          maxLength={120}
                          placeholder="Modelo"
                          onChange={resetIntent}
                        />
                      </Field>
                      <Field label="Cliente registrado (opcional)">
                        <select name="customerId" defaultValue="" onChange={resetIntent}>
                          <option value="">Visita sin datos de cliente</option>
                          {customers.data?.items.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name ?? c.phone ?? c.email ?? 'Cliente'}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </>
                )}
              </fieldset>
            </section>
            <section className="surface">
              <div className="step-heading">
                <span>02</span>
                <div>
                  <h2>¿Qué vamos a hacer?</h2>
                  <p>Selecciona los servicios de esta visita.</p>
                </div>
              </div>
              <fieldset disabled={busy || readonly}>
                <div className="service-picker">
                  {priceServices.map((s) => (
                    <label
                      className={'service-choice' + (selected.includes(s.id) ? ' selected' : '')}
                      key={s.id}
                    >
                      <input
                        type="checkbox"
                        checked={selected.includes(s.id)}
                        onChange={(e) => {
                          setSelected((current) =>
                            e.target.checked
                              ? [...current, s.id]
                              : current.filter((id) => id !== s.id),
                          );
                          resetIntent();
                        }}
                      />
                      <span>
                        <strong>{s.name}</strong>
                        <small>{s.duration_minutes} min estimados</small>
                      </span>
                      {can(session, 'orders.prices') && (
                        <b>
                          {money(
                            s.prices.find(
                              (p) => p.category === (vehicle?.category ?? vehicleCategory),
                            )!.amountMinor,
                          )}
                        </b>
                      )}
                    </label>
                  ))}
                </div>
                {!priceServices.length && (
                  <p className="help">
                    No hay tarifas para este tipo de vehículo. Configúralas en Servicios.
                  </p>
                )}
                <BaySelect branchId={branchId} onChange={resetIntent} />
                <Field label="Observaciones (opcional)">
                  <textarea
                    name="notes"
                    maxLength={2000}
                    rows={3}
                    placeholder="Algo que el equipo deba tener en cuenta"
                    onChange={resetIntent}
                  />
                </Field>
                <label className="check-label">
                  <input name="priority" type="checkbox" onChange={resetIntent} />
                  Marcar como prioritario
                </label>
              </fieldset>
            </section>
          </div>
          <aside className="reception-summary surface">
            <span className="eyebrow">RESUMEN DE LA VISITA</span>
            <h2>
              {vehicle?.plate ?? (noPlate || !plateValue ? 'Sin placa' : plateValue.toUpperCase())}
            </h2>
            <p className="muted">{categoryNames[vehicle?.category ?? vehicleCategory]}</p>
            <div className="summary-lines">
              {priceServices
                .filter((s) => selected.includes(s.id))
                .map((s) => (
                  <div key={s.id}>
                    <span>{s.name}</span>
                    {can(session, 'orders.prices') && (
                      <b>
                        {money(
                          s.prices.find(
                            (p) => p.category === (vehicle?.category ?? vehicleCategory),
                          )!.amountMinor,
                        )}
                      </b>
                    )}
                  </div>
                ))}
              {!selected.length && <p className="muted">Los servicios elegidos aparecerán aquí.</p>}
            </div>
            {can(session, 'orders.prices') && (
              <div className="summary-total">
                <span>Importe de la orden</span>
                <strong>{money(quote?.totalMinor ?? amount)}</strong>
              </div>
            )}
            <p className="help">
              El servidor confirmará el precio al recibir. Esta orden no es una factura ni registra
              un pago.
            </p>
            <button
              className="button primary full"
              disabled={busy || readonly || !branchId || !selected.length}
            >
              {busy ? 'Registrando…' : 'Recibir vehículo'}
              <Icon name="arrow" size={18} />
            </button>
            <p className="secure-note">
              <Icon name="lock" size={13} />
              Recepción con control de duplicados
            </p>
          </aside>
        </form>
      )}
    </>
  );
}
