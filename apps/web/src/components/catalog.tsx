'use client';
import { useState, type FormEvent } from 'react';
import { api, can, categoryNames, minorAmount, money, useResource } from '../lib/client';
import type { Page, Service, Session } from '../lib/types';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';

export function Catalog({ session, branchId }: { session: Session; branchId: string }) {
  const [inactive, setInactive] = useState(false),
    [editing, setEditing] = useState<Service | 'new' | null>(null);
  const services = useResource<Page<Service>>(
    branchId ? '/services?branchId=' + branchId + '&includeInactive=' + inactive : null,
  );
  const writable = can(session, 'catalog.write') && !session.license.readOnly;
  return (
    <>
      <SectionHeading
        eyebrow="ELIGE QUÉ OFRECE TU NEGOCIO"
        title="Servicios que hacen la diferencia"
        description="Define tus lavados, sus tiempos y sus precios por tipo de vehículo."
        action={
          writable && (
            <button
              className="button primary"
              disabled={!branchId}
              onClick={() => setEditing('new')}
            >
              <Icon name="plus" />
              Nuevo servicio
            </button>
          )
        }
      />
      <div className="list-toolbar">
        <p className="muted">Catálogo de la sucursal seleccionada</p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={inactive}
            onChange={(e) => setInactive(e.target.checked)}
          />
          Mostrar archivados
        </label>
      </div>
      <Notice>{services.error}</Notice>
      {services.loading && !services.data && <Loading />}
      {services.data &&
        (services.data.items.length ? (
          <div className="service-list">
            {services.data.items.map((service) => (
              <article
                className={'service-row' + (!service.active ? ' archived' : '')}
                key={service.id}
              >
                <div className="service-symbol">
                  <Icon name="services" size={24} />
                </div>
                <div className="service-info">
                  <div className="inline">
                    <h3>{service.name}</h3>
                    {!service.active && <span className="badge muted-badge">Archivado</span>}
                  </div>
                  <p>{service.description || 'Servicio de lavado'}</p>
                  <span className="meta">
                    <Icon name="clock" size={14} />
                    {service.duration_minutes} min estimados
                  </span>
                </div>
                <div className="service-prices">
                  {service.prices.map((price) => (
                    <div key={price.category}>
                      <span>{categoryNames[price.category]}</span>
                      <strong>{money(price.amountMinor)}</strong>
                    </div>
                  ))}
                </div>
                {writable && (
                  <button className="button secondary small" onClick={() => setEditing(service)}>
                    Editar
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <Empty
            title="Tu catálogo empieza aquí"
            action={
              writable && (
                <button className="button primary" onClick={() => setEditing('new')}>
                  Crear primer servicio
                </button>
              )
            }
          >
            Añade los servicios y precios reales de tu negocio para comenzar a recibir vehículos.
          </Empty>
        ))}
      {services.data?.hasMore && (
        <Notice kind="info">
          Se muestran los primeros 50 servicios. Usa una sucursal específica para reducir el
          catálogo.
        </Notice>
      )}
      {editing && (
        <Dialog
          title={editing === 'new' ? 'Nuevo servicio' : 'Editar servicio'}
          onClose={() => setEditing(null)}
        >
          <ServiceForm
            branchId={branchId}
            service={editing === 'new' ? undefined : editing}
            onSaved={() => {
              setEditing(null);
              services.refresh();
            }}
          />
        </Dialog>
      )}
    </>
  );
}
function ServiceForm({
  branchId,
  service,
  onSaved,
}: {
  branchId: string;
  service?: Service;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(
      service?.prices.map((p) => p.category) ?? ['SEDAN'],
    ),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!selected.length) throw new Error('Configura al menos una categoría de vehículo');
      const base = {
        name: form.get('name'),
        description: form.get('description'),
        durationMinutes: Number(form.get('duration')),
        prices: selected.map((category) => ({
          category,
          amountMinor: minorAmount(form.get('price_' + category)),
        })),
      };
      await api(service ? '/services/' + service.id : '/services', {
        method: service ? 'PATCH' : 'POST',
        body: {
          ...base,
          ...(service
            ? { version: service.version, active: form.get('active') === 'on' }
            : { branchId }),
        },
      });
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
        <Field label="Nombre del servicio">
          <input
            name="name"
            defaultValue={service?.name}
            required
            maxLength={120}
            placeholder="Ej. Lavado exterior"
          />
        </Field>
        <Field label="Descripción">
          <textarea
            name="description"
            defaultValue={service?.description}
            maxLength={1000}
            rows={2}
            placeholder="Qué incluye este servicio"
          />
        </Field>
        <Field label="Duración estimada (minutos)">
          <input
            name="duration"
            type="number"
            min={1}
            max={1440}
            defaultValue={service?.duration_minutes ?? 20}
            required
          />
        </Field>
        <h3 className="form-subheading">Precios por vehículo</h3>
        <p className="help">
          Activa las categorías que atiendes. Los precios se guardan en pesos dominicanos.
        </p>
        <div className="price-editor">
          {Object.entries(categoryNames).map(([category, name]) => (
            <div key={category}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={selected.includes(category)}
                  onChange={(e) =>
                    setSelected((values) =>
                      e.target.checked
                        ? [...values, category]
                        : values.filter((v) => v !== category),
                    )
                  }
                />
                {name}
              </label>
              <div className="amount-input">
                <span>RD$</span>
                <input
                  name={'price_' + category}
                  aria-label={'Precio para ' + name}
                  inputMode="decimal"
                  required={selected.includes(category)}
                  disabled={!selected.includes(category)}
                  defaultValue={
                    service?.prices.find((p) => p.category === category)
                      ? (
                          service.prices.find((p) => p.category === category)!.amountMinor / 100
                        ).toFixed(2)
                      : ''
                  }
                  placeholder="0.00"
                />
              </div>
            </div>
          ))}
        </div>
        {service && (
          <label className="check-label">
            <input name="active" type="checkbox" defaultChecked={service.active} />
            Disponible para nuevas órdenes
          </label>
        )}
        <div className="form-actions">
          <button className="button primary" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar servicio'}
            <Icon name="check" size={17} />
          </button>
        </div>
      </fieldset>
    </form>
  );
}
