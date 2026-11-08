'use client';
import { Icon } from './ui';

const titles: Record<string, string> = {
  EXPIRED: 'Tu licencia de CashWash venció',
  SUSPENDED: 'Tu licencia de CashWash está suspendida',
  CANCELLED: 'Tu licencia de CashWash fue cancelada',
};
/**
 * Pantalla de bloqueo: aparece sola en el momento en que la licencia deja de estar vigente.
 * No se puede operar; la información sigue guardada y se puede consultar en modo lectura.
 */
export function LicenseLock({ reason, expiresAt, tenantName, isOwner, onSubscription, onBrowse }: {
  reason: string; expiresAt: string; tenantName: string; isOwner: boolean;
  onSubscription: () => void; onBrowse: () => void;
}) {
  const date = new Date(expiresAt).toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Santo_Domingo' });
  return (
    <section className="license-lock" role="alertdialog" aria-labelledby="license-lock-title" aria-describedby="license-lock-text">
      <span className="license-lock-icon" aria-hidden="true"><Icon name="lock" size={26} /></span>
      <p className="eyebrow">{tenantName.toUpperCase()}</p>
      <h1 id="license-lock-title">{titles[reason] ?? titles.EXPIRED}</h1>
      <p id="license-lock-text">
        {reason === 'EXPIRED' ? 'La licencia terminó el ' + date + '. ' : ''}
        Por ahora no se pueden recibir vehículos, cobrar ni hacer cambios. Tu información está guardada y segura.
      </p>
      <p className="help">
        {isOwner
          ? 'En cuanto LosYordis registre tu pago, CashWash vuelve a funcionar al instante y te avisamos por correo.'
          : 'Avisa al propietario del negocio para que renueve la licencia.'}
      </p>
      <div className="license-lock-actions">
        {isOwner && (
          <button type="button" className="button primary" onClick={onSubscription}>
            <Icon name="clock" size={16} /> Ver mi licencia y pagos
          </button>
        )}
        <button type="button" className="button secondary" onClick={onBrowse}>
          Consultar mi historial (solo lectura)
        </button>
      </div>
    </section>
  );
}
