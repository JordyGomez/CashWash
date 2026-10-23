'use client';
import { useEffect, useState } from 'react';
import { useResource } from '../lib/client';
import type { Bay, Page } from '../lib/types';
import { Field, Notice } from './ui';

export function BaySelect({ branchId, currentId, currentName, onChange }: {
  branchId: string; currentId?: string | null; currentName?: string | null; onChange?: () => void;
}) {
  const bays = useResource<Page<Bay>>(branchId ? '/bays?branchId=' + branchId + '&limit=500' : null, 15000);
  const [selected, setSelected] = useState(currentId ?? (currentName ? 'legacy' : ''));
  useEffect(() => { setSelected(currentId ?? (currentName ? 'legacy' : '')); }, [currentId, currentName]);
  return <>
    <Notice>{bays.error}</Notice>
    <Field label="Área o bahía (opcional)" help="La capacidad se comprueba al guardar. Puedes trabajar sin área asignada.">
      <select name="bayId" value={selected} onChange={(event) => { setSelected(event.target.value); onChange?.(); }}>
        <option value="">Sin área asignada</option>
        {currentName && !currentId && <option value="legacy">{currentName} · Ubicación anterior</option>}
        {currentId && !bays.data?.items.some((bay) => bay.id === currentId) && <option value={currentId}>{currentName ?? 'Área actual'} · Actual</option>}
        {bays.data?.items.map((bay) => <option value={bay.id} key={bay.id} disabled={bay.occupied >= bay.capacity && bay.id !== currentId}>
          {bay.name} · {bay.occupied}/{bay.capacity} ocupados{bay.id === currentId ? ' · Actual' : ''}
        </option>)}
      </select>
    </Field>
    {bays.data?.items.length === 0 && !currentName && <p className="help">Todavía no hay áreas activas en esta sucursal. El propietario puede configurarlas en Áreas de lavado.</p>}
    {bays.data?.hasMore && <Notice kind="info">Hay más áreas activas. El propietario debe revisar el catálogo de esta sucursal.</Notice>}
  </>;
}
