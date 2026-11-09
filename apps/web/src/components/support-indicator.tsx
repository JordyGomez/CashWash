'use client';
import { useState } from 'react';
import type { SupportState } from '../lib/types';
import { Icon } from './ui';

const time = (value: string | null) =>
  value ? new Date(value).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }) : '';
/** Termina la frase sin duplicar el punto de «p. m.». */
const sentence = (text: string) => (text.endsWith('.') ? text : text + '.');

/** «Ojito» discreto: avisa al negocio que LosYordis está revisando su panel. */
export function SupportEye({ support }: { support: SupportState }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="support-eye-wrap">
      <button type="button" className="support-eye" aria-expanded={open} aria-label="LosYordis está revisando tu panel"
        title="LosYordis está revisando tu panel" onClick={() => setOpen((v) => !v)}>
        <Icon name="eye" size={17} />
      </button>
      {open && (
        <div className="support-popover" role="dialog" aria-label="Soporte de LosYordis">
          <strong>LosYordis está revisando tu panel</strong>
          <p>
            {sentence((support.by ?? 'El equipo de soporte') + ' está ayudándote' + (support.until ? ' hasta las ' + time(support.until) : ''))}{' '}
            Todo lo que haga queda registrado con su nombre en tu historial.
          </p>
          <small>Puedes ver los accesos de soporte en Configuración.</small>
        </div>
      )}
    </div>
  );
}

/** Franja para quien ayuda: deja claro en qué empresa está y permite salir. */
export function SupportBanner({ support, tenantName }: { support: SupportState; tenantName: string }) {
  const [busy, setBusy] = useState(false);
  async function exit() {
    setBusy(true);
    try {
      await fetch('/api/auth/support/end', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    } finally {
      window.location.href = '/superadmin';
    }
  }
  return (
    <div className="support-banner" role="status">
      <Icon name="eye" size={16} />
      <span>
        <strong>Modo soporte</strong> {sentence('en ' + tenantName + (support.until ? ' · hasta las ' + time(support.until) : ''))} El cliente ve que estás dentro y cada acción queda registrada.
      </span>
      <button type="button" className="button small secondary" disabled={busy} onClick={() => void exit()}>
        {busy ? 'Saliendo…' : 'Salir del modo soporte'}
      </button>
    </div>
  );
}
