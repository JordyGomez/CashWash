'use client';
import { useEffect, useState } from 'react';
import type { SubscriptionNotice } from '../lib/types';
import { formatDate } from '../lib/licenses';
import { Icon } from './ui';

// Aviso discreto de próximo pago o fin de prueba. No bloquea la operación, no suena y se
// puede ocultar. Frecuencia:
// - de 3 a 7 días: una vez para esa fecha de pago;
// - de 1 a 2 días, el día del pago y si está vencido: como máximo una vez al día.
// La clave incluye la fecha de pago: cuando LosYordis registra el pago, la fecha cambia
// y los avisos anteriores dejan de aplicar solos.
const storageKey = (tenantId: string, notice: SubscriptionNotice) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
  return ['cashwash_notice', tenantId, notice.kind, notice.dueAt, notice.stage, notice.stage === 'upcoming' ? '' : today].join(':');
};
function copy(notice: SubscriptionNotice) {
  const when = notice.days <= 0 ? 'hoy' : notice.days === 1 ? 'mañana' : 'en ' + notice.days + ' días';
  if (notice.kind === 'trial')
    return notice.stage === 'overdue'
      ? { title: 'Tu prueba gratuita terminó', text: 'Puedes seguir consultando tu información. Escríbenos para elegir un plan.' }
      : { title: 'Tu prueba gratuita termina ' + when, text: 'Puedes revisar las condiciones de tu licencia cuando quieras.' };
  if (notice.stage === 'overdue')
    return { title: 'Tu pago está pendiente', text: 'La fecha de pago fue el ' + formatDate(notice.dueAt) + '. Si ya pagaste, LosYordis lo registrará pronto.' };
  if (notice.stage === 'due') return { title: 'Tu pago vence hoy', text: 'Puedes consultar los detalles de tu suscripción cuando quieras.' };
  return { title: 'Tu próximo pago se acerca', text: 'Tu suscripción vence ' + when + '. Puedes consultar los detalles cuando quieras.' };
}

export function SubscriptionNoticeCard({ tenantId, notice, onOpen }: { tenantId: string; notice: SubscriptionNotice | null | undefined; onOpen: () => void }) {
  const [visible, setVisible] = useState(false);
  const key = notice && notice.stage !== 'none' ? storageKey(tenantId, notice) : null;
  useEffect(() => {
    if (!key) return setVisible(false);
    let seen = false;
    try {
      seen = localStorage.getItem(key) === '1';
    } catch {
      /* Sin almacenamiento el aviso se muestra y puede ocultarse durante la visita. */
    }
    // Pequeña espera: el aviso aparece después de la pantalla de trabajo, nunca antes.
    const timer = window.setTimeout(() => setVisible(!seen), 1200);
    return () => window.clearTimeout(timer);
  }, [key]);
  if (!notice || !key || !visible) return null;
  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(key, '1');
    } catch {
      /* Preferencia opcional. */
    }
  };
  const text = copy(notice);
  return (
    <aside className={'subscription-notice stage-' + notice.stage} role="status" aria-live="polite" aria-label="Aviso de suscripción">
      <span className="subscription-notice-icon" aria-hidden="true">
        <Icon name="clock" size={18} />
      </span>
      <div className="subscription-notice-body">
        <strong>{text.title}</strong>
        <p>{text.text}</p>
        <button
          type="button"
          className="button secondary small"
          onClick={() => {
            dismiss();
            onOpen();
          }}
        >
          Ver mi suscripción
        </button>
      </div>
      <button type="button" className="icon-button subscription-notice-close" onClick={dismiss} aria-label="Ocultar aviso">
        <Icon name="close" size={16} />
      </button>
    </aside>
  );
}
