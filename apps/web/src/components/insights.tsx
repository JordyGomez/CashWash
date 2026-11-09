'use client';
import { useEffect, useState } from 'react';
import { can, money, useResource } from '../lib/client';
import type { Session } from '../lib/types';
import { Icon } from './ui';

// Resumen del día y guía de primeros pasos. Se cargan bajo demanda desde el tablero
// para no aumentar la descarga inicial.

type Today = {
  observedAt: string;
  scope: 'mine' | 'branch';
  totals: Record<'received' | 'active' | 'waiting' | 'washing' | 'ready' | 'delivered' | 'cancelled' | 'priority' | 'avg_minutes', number>;
  hourly: { hour: number; count: number }[];
  services: { name: string; count: number }[];
  money: { collected_minor: number; refunded_minor: number; payments: number } | null;
};
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
};
const minutesText = (m: number) => (m <= 0 ? '—' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min');

export function TodaySummary({ session, branchId }: { session: Session; branchId: string }) {
  const today = useResource<Today>(branchId ? '/dashboard/today?branchId=' + branchId : null, 30000);
  const t = today.data;
  const peak = Math.max(1, ...(t?.hourly.map((h) => h.count) ?? [1]));
  const hours = Array.from({ length: 14 }, (_, i) => i + 7); // 7:00 a 20:00
  const nowHour = new Date().getHours();
  const tiles: { label: string; value: string | number; hint?: string; tone?: string; icon: string }[] = t
    ? [
        { label: 'Recibidos hoy', value: t.totals.received, hint: t.totals.priority ? t.totals.priority + ' con prioridad' : undefined, icon: 'car' },
        { label: 'En espera', value: t.totals.waiting, tone: t.totals.waiting > 5 ? 'warn' : undefined, icon: 'clock' },
        { label: 'Lavándose', value: t.totals.washing, icon: 'layers' },
        { label: 'Listos para entregar', value: t.totals.ready, tone: t.totals.ready ? 'ok' : undefined, icon: 'check' },
        { label: 'Entregados hoy', value: t.totals.delivered, hint: 'Tiempo promedio ' + minutesText(t.totals.avg_minutes), icon: 'arrow' },
        ...(t.money
          ? [{ label: 'Cobrado hoy', value: money(t.money.collected_minor - t.money.refunded_minor), hint: t.money.payments + ' cobro(s)' + (t.money.refunded_minor ? ' · reembolsos ' + money(t.money.refunded_minor) : ''), icon: 'cash' }]
          : []),
      ]
    : [];
  return (
    <section className="today-summary" aria-label="Resumen de hoy">
      <div className="today-head">
        <div>
          <strong>{greeting()}, {session.user.name.split(' ')[0]}</strong>
          <span>{t?.scope === 'mine' ? 'Tus vehículos de hoy' : 'Así va tu sucursal hoy'}</span>
        </div>
        {t && <time>Actualizado {new Date(t.observedAt).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}</time>}
      </div>
      <div className="today-tiles">
        {!t
          ? Array.from({ length: 5 }, (_, i) => <div key={i} className="today-tile skeleton-tile" aria-hidden="true" />)
          : tiles.map((tile) => (
              <div key={tile.label} className={'today-tile' + (tile.tone ? ' tone-' + tile.tone : '')}>
                <span className="today-icon"><Icon name={tile.icon} size={16} /></span>
                <span className="today-label">{tile.label}</span>
                <strong>{tile.value}</strong>
                {tile.hint && <small>{tile.hint}</small>}
              </div>
            ))}
      </div>
      {t && (
        <div className="today-detail">
          <div className="today-chart" role="img" aria-label={'Llegadas por hora: ' + t.hourly.map((h) => h.hour + ':00 ' + h.count).join(', ')}>
            <span className="today-chart-title">Llegadas por hora</span>
            <div className="bars">
              {hours.map((hour) => {
                const count = t.hourly.find((h) => h.hour === hour)?.count ?? 0;
                return (
                  <div key={hour} className={'bar' + (hour === nowHour ? ' now' : '')} title={hour + ':00 · ' + count + ' vehículo(s)'}>
                    <i style={{ height: Math.max(4, (count / peak) * 100) + '%' }} data-empty={count === 0 || undefined} />
                    <span>{hour % 3 === 1 ? hour : ''}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="today-services">
            <span className="today-chart-title">Lo más pedido hoy</span>
            {t.services.length === 0 ? (
              <p className="help">Aún no hay servicios registrados hoy.</p>
            ) : (
              <ol>
                {t.services.map((s, i) => (
                  <li key={s.name}>
                    <span className="rank">{i + 1}</span>
                    <span>{s.name}</span>
                    <em>{s.count}</em>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
      {today.error && <p className="help">{today.error}</p>}
    </section>
  );
}

type Progress = { steps: { key: string; view: string; done: boolean; title: string; text: string }[]; completed: number; total: number };
const dismissKey = (tenantId: string) => 'cashwash_getting_started:' + tenantId;
export function GettingStarted({ session, onNavigate }: { session: Session; onNavigate: (view: string) => void }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(dismissKey(session.tenant.id)) === '1');
    } catch {
      setHidden(false);
    }
  }, [session.tenant.id]);
  const progress = useResource<Progress>(can(session, 'tenant.write') && !hidden ? '/onboarding/progress' : null);
  const p = progress.data;
  if (hidden || !p || p.completed === p.total) return null;
  const next = p.steps.find((s) => !s.done);
  const percent = Math.round((p.completed / p.total) * 100);
  return (
    <section className="getting-started" aria-label="Primeros pasos">
      <div className="gs-head">
        <div className="gs-ring" style={{ '--p': percent } as React.CSSProperties} aria-hidden="true">
          <span>{p.completed}/{p.total}</span>
        </div>
        <div>
          <strong>Primeros pasos con CashWash</strong>
          <span>Deja tu car wash listo para operar. {next ? 'Siguiente: ' + next.title.toLowerCase() + '.' : ''}</span>
        </div>
        <button type="button" className="icon-button" aria-label="Ocultar primeros pasos" onClick={() => {
          setHidden(true);
          try { localStorage.setItem(dismissKey(session.tenant.id), '1'); } catch { /* opcional */ }
        }}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <ol className="gs-steps">
        {p.steps.map((step) => (
          <li key={step.key} className={step.done ? 'done' : step === next ? 'next' : ''}>
            <span className="gs-check" aria-hidden="true">{step.done ? <Icon name="check" size={14} /> : null}</span>
            <div>
              <strong>{step.title}</strong>
              <small>{step.text}</small>
            </div>
            {!step.done && (
              <button type="button" className={'button small ' + (step === next ? 'primary' : 'secondary')} onClick={() => onNavigate(step.view)}>
                {step === next ? 'Empezar' : 'Ir'}
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
