'use client';
import { useState, type FormEvent } from 'react';
import { api, ApiError, useResource } from '../lib/client';
import type { Bay, Page, Session } from '../lib/types';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';

export function WashAreas({ session, branchId }: { session: Session; branchId: string }) {
  const [after, setAfter] = useState<string | null>(null), [previous, setPrevious] = useState<(string | null)[]>([]);
  const bays = useResource<Page<Bay>>(branchId ? '/bays?branchId=' + branchId + '&includeInactive=true&limit=25' + (after ? '&after=' + after : '') : null, 15000);
  const [editing, setEditing] = useState<Bay | 'new' | null>(null),
    [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setSaved('');
    try {
      const body = { name: String(form.get('name')).trim(), capacity: Number(form.get('capacity')) };
      if (editing === 'new') {
        await api('/bays', { method: 'POST', body: { ...body, branchId } });
        setAfter(null); setPrevious([]);
      } else if (editing) await api('/bays/' + editing.id, { method: 'PATCH', body: { ...body, active: form.has('active'), version: editing.version } });
      setEditing(null); bays.refresh(); setSaved('Área guardada y cambio registrado.');
    } catch (error) {
      setError((error as Error).message);
      if (error instanceof ApiError && error.code === 'STALE_VERSION') { setEditing(null); bays.refresh(); }
    } finally { setBusy(false); }
  }
  return <>
    <SectionHeading eyebrow="ESPACIO PARA CADA VEHÍCULO" title="Áreas de lavado"
      description="Organiza las bahías de la sucursal y su capacidad de vehículos simultáneos."
      action={<button className="button primary" disabled={!branchId || session.license.readOnly || busy}
        onClick={() => { setError(''); setEditing('new'); }}><Icon name="plus" />Nueva área</button>} />
    <Notice>{!editing && error || bays.error}</Notice><Notice kind="success">{saved}</Notice>
    <p className="help">Un vehículo ocupa su área desde la recepción o asignación hasta la entrega, cancelación o reasignación. La consulta se actualiza cada 15 segundos.</p>
    {bays.loading && !bays.data ? <Loading /> : bays.data?.items.length === 0 ? <Empty title="Configura tu primera área">
      Crea las bahías reales de tu negocio. Recibir vehículos sin área sigue disponible.
    </Empty> : <div className="area-grid">{bays.data?.items.map((bay) => <section className="surface area-card" key={bay.id}>
      <h2>{bay.name}</h2><span className="badge">{bay.active ? 'Activa' : 'Desactivada'}</span>
      <dl className="detail-list"><div><dt>Capacidad</dt><dd>{bay.capacity} vehículo(s)</dd></div>
        <div><dt>Ocupación actual</dt><dd>{bay.occupied} vehículo(s)</dd></div>
        <div><dt>Disponibles</dt><dd>{bay.active ? Math.max(0, bay.capacity - bay.occupied) : 0}</dd></div></dl>
      <button className="button secondary" disabled={session.license.readOnly || busy}
        onClick={() => { setError(''); setEditing(bay); }} aria-label={'Editar área ' + bay.name}>Editar área</button>
    </section>)}</div>}
    <nav className="pagination" aria-label="Páginas de áreas">
      <button className="button secondary" disabled={!previous.length || bays.loading || busy}
        onClick={() => { setAfter(previous.at(-1) ?? null); setPrevious(previous.slice(0, -1)); }}>Anterior</button>
      <span>Página {previous.length + 1}</span>
      <button className="button secondary" disabled={!bays.data?.hasMore || bays.loading || busy || Boolean(bays.error)}
        onClick={() => { setPrevious([...previous, after]); setAfter(bays.data!.nextCursor); }}>Siguiente</button>
    </nav>
    {editing && <Dialog title={editing === 'new' ? 'Nueva área de lavado' : 'Editar área de lavado'} onClose={() => { if (!busy) setEditing(null); }}>
      <Notice>{error}</Notice><form onSubmit={save}><fieldset disabled={busy || session.license.readOnly}>
        <Field label="Nombre del área"><input name="name" maxLength={120} defaultValue={editing === 'new' ? '' : editing.name} required /></Field>
        <Field label="Vehículos simultáneos permitidos"><input name="capacity" type="number" min={1} max={1000} defaultValue={editing === 'new' ? 1 : editing.capacity} required /></Field>
        {editing !== 'new' && <label className="check-row"><input name="active" type="checkbox" defaultChecked={editing.active} />Área activa</label>}
        <p className="help">Antes de desactivar un área ocupada o reducir su capacidad, reasigna o finaliza sus órdenes.</p>
        <button className="button primary">{busy ? 'Guardando…' : 'Guardar área'}</button>
      </fieldset></form>
    </Dialog>}
  </>;
}
