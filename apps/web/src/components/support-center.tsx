'use client';
import { useState, type FormEvent } from 'react';
import { api, useResource } from '../lib/client';
import type { Branch, Session } from '../lib/types';
import { Field, Icon, Loading, Notice, SectionHeading } from './ui';

// Soporte (0.17): las cuentas nuevas, la recuperación de acceso y los cambios de permisos los
// hace el equipo de CashWash. Aquí la empresa los solicita y sigue cada solicitud.
export const requestKinds: Record<string, string> = {
  NEW_USER: 'Nuevo usuario', ACCESS_RECOVERY: 'Recuperar un acceso', PERMISSION_CHANGE: 'Cambio de permisos',
  SUSPEND_USER: 'Suspender un usuario', REACTIVATE_USER: 'Reactivar un usuario', OTHER: 'Otra gestión de cuentas',
};
export const requestStatuses: Record<string, string> = {
  PENDING: 'Pendiente', IN_REVIEW: 'En revisión', NEEDS_INFO: 'Requiere información',
  APPROVED: 'Aprobada', REJECTED: 'Rechazada', COMPLETED: 'Completada',
};
type Request = {
  id: string; kind: string; description: string; status: string; created_at: string; requester_name: string;
  events: { id: string; status: string; note: string; created_at: string; actor_name: string; by_support: boolean }[];
};
const roleOptions: Record<string, string> = {
  WASHER: 'Lavador', DETAILER: 'Detallista', CASHIER: 'Cajero', RECEPTIONIST: 'Recepción',
  SUPERVISOR: 'Supervisor', MANAGER: 'Encargado', BRANCH_ADMIN: 'Administrador de sucursal',
};

export function SupportCenter({ branches }: { session: Session; branches: Branch[] }) {
  const list = useResource<{ items: Request[] }>('/support/requests');
  const [kind, setKind] = useState('NEW_USER'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    const details: Record<string, string> = {};
    for (const key of ['personName', 'branchId', 'roleName']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) details[key] = value;
    }
    setBusy(true); setError(''); setDone('');
    try {
      await api('/support/requests', { method: 'POST', body: { kind, description: data.get('description'), details } });
      form.reset();
      setDone('Solicitud enviada. Te responderemos aquí mismo.');
      list.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo enviar'); }
    finally { setBusy(false); }
  }
  async function reply(id: string, note: string) {
    try { await api('/support/requests/' + id + '/reply', { method: 'POST', body: { note } }); list.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo responder'); }
  }
  const needsPerson = ['NEW_USER', 'ACCESS_RECOVERY', 'PERMISSION_CHANGE', 'SUSPEND_USER', 'REACTIVATE_USER'].includes(kind);
  return (
    <>
      <SectionHeading eyebrow="TE AYUDAMOS" title="Soporte" description="Pide usuarios nuevos, recuperar un acceso o cambiar permisos. El equipo de CashWash lo hace por ti de forma segura." />
      <Notice>{error || list.error}</Notice>
      <Notice kind="success">{done}</Notice>
      <section className="surface">
        <h2>Nueva solicitud</h2>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="form-grid">
              <Field label="¿Qué necesitas?">
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {Object.entries(requestKinds).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select>
              </Field>
              {needsPerson && <Field label="Nombre de la persona"><input name="personName" maxLength={120} autoComplete="off" /></Field>}
              {kind === 'NEW_USER' && (
                <Field label="Función">
                  <select name="roleName" defaultValue="WASHER">
                    {Object.entries(roleOptions).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                  </select>
                </Field>
              )}
              {kind === 'NEW_USER' && branches.length > 1 && (
                <Field label="Sucursal">
                  <select name="branchId">{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                </Field>
              )}
            </div>
            <Field label="Detalles" help="Explica lo necesario para ayudarte. Nunca escribas contraseñas.">
              <textarea name="description" required minLength={10} maxLength={2000} rows={3} />
            </Field>
            <button className="button primary"><Icon name="help" size={16} /> Enviar a soporte</button>
          </fieldset>
        </form>
      </section>
      <section className="surface">
        <h2>Mis solicitudes</h2>
        {!list.data ? <Loading /> : list.data.items.length === 0 ? <p className="help">Todavía no has enviado solicitudes.</p> : (
          <ol className="audit-list">
            {list.data.items.map((r) => (
              <li key={r.id}>
                <strong>{requestKinds[r.kind] ?? r.kind} · <span className={'pill pill-' + r.status.toLowerCase()}>{requestStatuses[r.status] ?? r.status}</span></strong>
                <span>{r.description}</span>
                <small>Enviada por {r.requester_name} el {new Date(r.created_at).toLocaleString('es-DO')}</small>
                {r.events.filter((e) => e.by_support && e.note).map((e) => (
                  <small key={e.id}>Soporte: {e.note}</small>
                ))}
                {r.status === 'NEEDS_INFO' && <ReplyForm onReply={(note) => reply(r.id, note)} />}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
function ReplyForm({ onReply }: { onReply: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  return (
    <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (note.trim().length >= 2) void onReply(note.trim()).then(() => setNote('')); }}>
      <input aria-label="Respuesta para soporte" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Escribe la información que te pidieron" />
      <button className="button small primary">Responder</button>
    </form>
  );
}
