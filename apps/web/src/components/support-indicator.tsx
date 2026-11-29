'use client';
import { useState } from 'react';
import type { SupportState } from '../lib/types';
import { Icon } from './ui';

const time = (value: string | null) =>
  value ? new Date(value).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }) : '';
/** Termina la frase sin duplicar el punto de «p. m.». */
const sentence = (text: string) => (text.endsWith('.') ? text : text + '.');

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
