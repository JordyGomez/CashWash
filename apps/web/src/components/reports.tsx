'use client';
import { useState } from 'react';
import dynamic from 'next/dynamic';
import { money, useResource } from '../lib/client';
import type { Branch, Session } from '../lib/types';
import { Field, Icon, Loading, Notice, SectionHeading } from './ui';

// Reportes del negocio (0.17): separa el análisis de la operación diaria. Reúne el resumen de
// hoy (antes en el panel principal), el período que elija la persona y los movimientos de caja
// (antes una pestaña de Caja). Todo con datos reales y los mismos permisos de la API.
const TodaySummary = dynamic(() => import('./insights').then((m) => m.TodaySummary), { ssr: false });
const CashMovementsReport = dynamic(() => import('./cash').then((m) => m.CashMovementsReport), { ssr: false });

type Summary = {
  orders: { created: number; delivered: number; cancelled: number; active: number };
  money: { collected: string; refunded: string; discounts: string; net: string; payments: number };
  daily: { day: string; amount: string; payments: number }[];
  methods: { method: string; amount: string; uses: number }[];
  services: { name: string; times: number; amount: string }[];
  washers: { name: string; delivered: number; amount: string }[];
  hours: { hour: number; orders: number }[];
  customers: { name: string; visits: number; amount: string }[];
  branches: { name: string; orders: number; delivered_amount: string }[];
};
const methodNames: Record<string, string> = { CASH: 'Efectivo', CARD: 'Tarjeta', TRANSFER: 'Transferencia', OTHER: 'Otro' };
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA');
};
function Bars({ rows }: { rows: { label: string; value: number; text: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="report-bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span>{r.label}</span>
          <span className="report-bar" aria-hidden="true"><i style={{ width: Math.max(2, (r.value / max) * 100) + '%' }} /></span>
          <strong>{r.text}</strong>
        </li>
      ))}
    </ol>
  );
}

export function Reports({ session, branchId, branches }: { session: Session; branchId: string; branches: Branch[] }) {
  const [from, setFrom] = useState(localDay(-29)), [through, setThrough] = useState(localDay());
  const multi = branches.length > 1;
  const [scope, setScope] = useState<'branch' | 'all'>('branch');
  const query = '/reports/summary?from=' + from + '&through=' + through + (scope === 'branch' && branchId ? '&branchId=' + branchId : '');
  const report = useResource<Summary>(from && through && from <= through ? query : null);
  const r = report.data;
  return (
    <>
      <SectionHeading eyebrow="ANÁLISIS DEL NEGOCIO" title="Reportes" description="Ingresos, servicios, equipo y clientes con los datos reales de tu car wash." />
      {branchId && <TodaySummary session={session} branchId={branchId} />}
      <section className="surface">
        <h2>Período</h2>
        <div className="form-grid">
          <Field label="Desde"><input type="date" value={from} max={through} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Hasta"><input type="date" value={through} min={from} onChange={(e) => setThrough(e.target.value)} /></Field>
          {/* Comparar sucursales solo tiene sentido con más de una. */}
          {multi && (
            <Field label="Alcance">
              <select value={scope} onChange={(e) => setScope(e.target.value as 'branch' | 'all')}>
                <option value="branch">Sucursal actual</option>
                <option value="all">Todas las sucursales</option>
              </select>
            </Field>
          )}
        </div>
        <Notice>{report.error}</Notice>
        {!r ? <Loading /> : (
          <>
            <div className="today-tiles report-tiles">
              <div className="today-tile"><span className="today-label">Ingresos netos</span><strong>{money(Number(r.money.net))}</strong><small>{r.money.payments} cobro(s) · reembolsos {money(Number(r.money.refunded))}</small></div>
              <div className="today-tile"><span className="today-label">Órdenes</span><strong>{r.orders.created}</strong><small>{r.orders.delivered} entregadas · {r.orders.active} en curso</small></div>
              <div className="today-tile"><span className="today-label">Canceladas</span><strong>{r.orders.cancelled}</strong><small>en el período</small></div>
              <div className="today-tile"><span className="today-label">Descuentos</span><strong>{money(Number(r.money.discounts))}</strong><small>aplicados al cobrar</small></div>
            </div>
            <div className="report-grid">
              <section><h3>Servicios más solicitados</h3>
                {r.services.length ? <Bars rows={r.services.map((s) => ({ label: s.name, value: s.times, text: s.times + ' · ' + money(Number(s.amount)) }))} /> : <p className="help">Sin órdenes en el período.</p>}
              </section>
              <section><h3>Servicios que más ingresan</h3>
                {r.services.length ? <Bars rows={[...r.services].sort((a, b) => Number(b.amount) - Number(a.amount)).map((s) => ({ label: s.name, value: Number(s.amount), text: money(Number(s.amount)) }))} /> : <p className="help">Sin datos.</p>}
              </section>
              <section><h3>Rendimiento por lavador</h3>
                {r.washers.length ? <Bars rows={r.washers.map((w) => ({ label: w.name, value: w.delivered, text: w.delivered + ' entregada(s)' }))} /> : <p className="help">Sin órdenes entregadas con lavador asignado.</p>}
              </section>
              <section><h3>Horarios de mayor actividad</h3>
                {r.hours.length ? <Bars rows={r.hours.map((h) => ({ label: String(h.hour).padStart(2, '0') + ':00', value: h.orders, text: h.orders + ' orden(es)' }))} /> : <p className="help">Sin datos.</p>}
              </section>
              <section><h3>Métodos de pago</h3>
                {r.methods.length ? <Bars rows={r.methods.map((m) => ({ label: methodNames[m.method] ?? m.method, value: Number(m.amount), text: money(Number(m.amount)) }))} /> : <p className="help">Sin cobros en el período.</p>}
              </section>
              <section><h3>Clientes frecuentes</h3>
                {r.customers.length ? <Bars rows={r.customers.map((c) => ({ label: c.name, value: c.visits, text: c.visits + ' visitas' }))} /> : <p className="help">Aún no hay clientes con más de una visita en el período.</p>}
              </section>
              <section><h3>Ingresos por día</h3>
                {r.daily.length ? <Bars rows={r.daily.map((d) => ({ label: d.day.slice(5), value: Number(d.amount), text: money(Number(d.amount)) }))} /> : <p className="help">Sin cobros en el período.</p>}
              </section>
              {r.branches.length > 1 && (
                <section><h3>Comparación por sucursal</h3>
                  <Bars rows={r.branches.map((b) => ({ label: b.name, value: b.orders, text: b.orders + ' orden(es)' }))} />
                </section>
              )}
            </div>
          </>
        )}
      </section>
      {branchId && <CashMovementsReport branchId={branchId} />}
      <p className="help"><Icon name="lock" size={14} /> Solo quienes administran el negocio ven estos reportes.</p>
    </>
  );
}
