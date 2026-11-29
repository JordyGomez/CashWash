'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { api, useResource } from '../lib/client';
import { Field, Icon, Loading, Notice } from './ui';
import { requestKinds, requestStatuses } from './support-center';

// Herramientas de superadmin por empresa (0.17): funcionalidades, usuarios y cola de soporte.
type Company = { id: string; name: string };

type FeatureRow = { key: string; label: string; description: string; category: string; essential: boolean; enabled: boolean; blockedBy: string | null; updatedAt: string | null; updatedBy: string | null };
type ModuleRow = { key: string; label: string; essential: boolean; available: boolean; entitled: boolean; dependencies: string[] };
type FeatureState = { version: number; features: FeatureRow[]; modules: ModuleRow[] };

/** Activar o desactivar funcionalidades por empresa, agrupadas, con búsqueda y dependencias. */
export function FeaturesPanel({ company, onClose, onSaved }: { company: Company; onClose: () => void; onSaved: (message: string) => void }) {
  const state = useResource<FeatureState>('/platform/tenants/' + company.id + '/features');
  const [draft, setDraft] = useState<Record<string, boolean>>({}), [moduleDraft, setModuleDraft] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState(''), [show, setShow] = useState<'all' | 'on' | 'off'>('all');
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const groups = useMemo(() => {
    const rows = [
      ...(state.data?.features ?? []).map((f) => ({ kind: 'feature' as const, key: f.key, label: f.label, description: f.description, category: f.category, essential: f.essential, enabled: draft[f.key] ?? f.enabled, available: true, note: f.updatedBy ? 'Cambiado por ' + f.updatedBy + ' el ' + new Date(f.updatedAt!).toLocaleString('es-DO') : null })),
      ...(state.data?.modules ?? []).map((m) => ({ kind: 'module' as const, key: m.key, label: m.label, description: m.available ? 'Módulo contratado de la licencia.' : 'Todavía no disponible en CashWash.', category: 'Módulos de la licencia', essential: m.essential, enabled: moduleDraft[m.key] ?? m.entitled, available: m.available, note: m.dependencies.length ? 'Requiere: ' + m.dependencies.join(', ') : null })),
    ];
    const needle = search.trim().toLowerCase();
    const filtered = rows.filter((r) => (!needle || (r.label + ' ' + r.description).toLowerCase().includes(needle)) && (show === 'all' || (show === 'on') === r.enabled));
    const map = new Map<string, typeof filtered>();
    for (const row of filtered) map.set(row.category, [...(map.get(row.category) ?? []), row]);
    return [...map.entries()];
  }, [state.data, draft, moduleDraft, search, show]);
  const changed = Object.keys(draft).length + Object.keys(moduleDraft).length;
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await api('/platform/tenants/' + company.id + '/features', { method: 'PATCH', body: { version: state.data!.version, features: draft, modules: moduleDraft, reason } });
      setDraft({}); setModuleDraft({}); setReason('');
      state.refresh();
      onSaved('Funcionalidades de ' + company.name + ' actualizadas y auditadas.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="panel-head">
        <h3>Funcionalidades de {company.name}</h3>
        <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <p className="help">Lo desactivado se oculta y la API lo bloquea; los datos se conservan y se recuperan al reactivar.</p>
      <Notice>{error || state.error}</Notice>
      {!state.data ? <Loading /> : (
        <form onSubmit={save}>
          <div className="form-grid">
            <Field label="Buscar funcionalidad"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Kanban, reportes, cobros…" /></Field>
            <Field label="Mostrar">
              <select value={show} onChange={(e) => setShow(e.target.value as 'all' | 'on' | 'off')}>
                <option value="all">Todas</option><option value="on">Activas</option><option value="off">Desactivadas</option>
              </select>
            </Field>
          </div>
          {groups.map(([category, rows]) => (
            <fieldset key={category} className="feature-group">
              <legend>{category}</legend>
              {rows.map((r) => (
                <label key={r.kind + r.key} className="check-row feature-row">
                  <input
                    type="checkbox" checked={r.enabled} disabled={busy || r.essential || (!r.available && !r.enabled)}
                    onChange={(e) => (r.kind === 'feature' ? setDraft : setModuleDraft)((d) => ({ ...d, [r.key]: e.target.checked }))}
                  />
                  <span>
                    <strong>{r.label}</strong>{r.essential && <em> · imprescindible</em>}
                    <small>{r.description}</small>
                    {r.note && <small>{r.note}</small>}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
          <Field label="Motivo del cambio" help="Queda en la auditoría de la empresa y de la plataforma.">
            <input value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} required />
          </Field>
          <button className="button primary" disabled={busy || !changed}>{busy ? 'Guardando…' : 'Guardar ' + (changed ? changed + ' cambio(s)' : 'cambios')}</button>
        </form>
      )}
    </>
  );
}

type UserRow = { id: string; email: string; display_name: string; branch_id: string | null; role_id: string; role_name: string; active: boolean; must_change_password: boolean };
type UsersState = { users: UserRow[]; roles: { id: string; name: string }[]; branches: { id: string; name: string }[]; history: { id: string; action: string; created_at: string; actor_name: string | null; details: { reason?: string } }[] };
const actionNames: Record<string, string> = {
  'user.created': 'Usuario creado', 'user.replaced': 'Usuario de reemplazo', 'user.suspended': 'Usuario suspendido',
  'user.reactivated': 'Usuario reactivado', 'user.role_changed': 'Permisos cambiados', 'user.access_reset': 'Acceso restablecido',
  'user.password_changed': 'Contraseña cambiada', 'user.password_reset_by_email': 'Contraseña recuperada por correo',
  'employee.created': 'Empleado creado', 'employee.password_reset': 'Acceso restablecido por el dueño',
};
/** Crear, suspender, reactivar, cambiar permisos, restablecer accesos y reemplazar usuarios. */
export function UsersPanel({ company, onClose }: { company: Company; onClose: () => void }) {
  const state = useResource<UsersState>('/platform/tenants/' + company.id + '/users');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ login: string; temporaryPassword: string } | null>(null);
  const [replaceId, setReplaceId] = useState('');
  async function run(path: string, method: 'POST' | 'PATCH', body: object) {
    setBusy(true); setError('');
    try {
      const result = await api<{ login?: string; temporaryPassword?: string }>(path, { method, body });
      if (result.temporaryPassword && result.login) setSecret({ login: result.login, temporaryPassword: result.temporaryPassword });
      state.refresh();
      return true;
    } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); }
  }
  const ask = (question: string) => { const reason = window.prompt(question + '\nEscribe el motivo (queda auditado):'); return reason && reason.trim().length >= 10 ? reason.trim() : null; };
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    const ok = await run('/platform/tenants/' + company.id + '/users', 'POST', {
      name: data.get('name'), roleId: data.get('roleId'), branchId: data.get('branchId') || null,
      ...(data.get('email') ? { email: data.get('email') } : {}), ...(replaceId ? { replaceUserId: replaceId } : {}), reason: data.get('reason'),
    });
    if (ok) { form.reset(); setReplaceId(''); }
  }
  const users = state.data;
  return (
    <>
      <div className="panel-head">
        <h3>Usuarios de {company.name}</h3>
        <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <Notice>{error || state.error}</Notice>
      {secret && (
        <div className="secret-box">
          <span>Identificador de acceso</span><output>{secret.login}</output>
          <span>Contraseña temporal (se muestra una vez; deberá cambiarla al entrar)</span><output>{secret.temporaryPassword}</output>
          <button type="button" className="button small secondary" onClick={() => setSecret(null)}>Ya la entregué de forma segura</button>
        </div>
      )}
      {!users ? <Loading /> : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Persona</th><th>Rol</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {users.users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.display_name}</strong><small className="table-subtext">{u.email}</small></td>
                    <td>
                      <select aria-label={'Rol de ' + u.display_name} value={u.role_id} disabled={busy} onChange={(e) => { const reason = ask('¿Cambiar el rol de ' + u.display_name + '?'); if (reason) void run('/platform/tenants/' + company.id + '/users/' + u.id, 'PATCH', { roleId: e.target.value, reason }); }}>
                        {users.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    </td>
                    <td>{u.active ? (u.must_change_password ? 'Cambio de contraseña pendiente' : 'Activo') : 'Suspendido'}</td>
                    <td className="button-row">
                      {u.active && <button type="button" className="button small secondary" disabled={busy} onClick={() => { const reason = ask('¿Restablecer el acceso de ' + u.display_name + '? Se cerrarán sus sesiones.'); if (reason) void run('/platform/tenants/' + company.id + '/users/' + u.id + '/reset', 'POST', { reason }); }}>Restablecer acceso</button>}
                      <button type="button" className="button small secondary" disabled={busy} onClick={() => { const reason = ask((u.active ? '¿Suspender a ' : '¿Reactivar a ') + u.display_name + '?'); if (reason) void run('/platform/tenants/' + company.id + '/users/' + u.id, 'PATCH', { active: !u.active, reason }); }}>{u.active ? 'Suspender' : 'Reactivar'}</button>
                      {u.active && <button type="button" className="button small secondary" disabled={busy} onClick={() => setReplaceId(u.id)}>Crear reemplazo</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form onSubmit={create} className="surface-inset">
            <h4>{replaceId ? 'Usuario de reemplazo de ' + users.users.find((u) => u.id === replaceId)?.display_name : 'Crear usuario'}</h4>
            {replaceId && <p className="help">Se crea en la misma empresa (con todos sus datos) y el acceso anterior se desactiva. Úsalo solo tras verificar la identidad. <button type="button" className="text-button" onClick={() => setReplaceId('')}>Cancelar reemplazo</button></p>}
            <fieldset disabled={busy} className="form-grid">
              <Field label="Nombre"><input name="name" required maxLength={120} /></Field>
              <Field label="Correo (opcional)" help="Sin correo se crea un identificador interno."><input name="email" type="email" maxLength={254} /></Field>
              <Field label="Rol">
                <select name="roleId" required defaultValue={replaceId ? users.users.find((u) => u.id === replaceId)?.role_id : ''}>
                  <option value="" disabled>Selecciona un rol</option>
                  {users.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Field>
              {users.branches.length > 1 && (
                <Field label="Sucursal"><select name="branchId">{users.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
              )}
              <Field label="Motivo"><input name="reason" required minLength={10} maxLength={500} placeholder="Solicitud de la empresa, identidad verificada…" /></Field>
            </fieldset>
            <button className="button primary" disabled={busy}>{replaceId ? 'Crear reemplazo' : 'Crear usuario'}</button>
          </form>
          <h4>Historial de cambios</h4>
          <ol className="audit-list">
            {users.history.map((h) => (
              <li key={h.id}><strong>{actionNames[h.action] ?? h.action}</strong><span>{h.actor_name ?? 'Sistema'} · {new Date(h.created_at).toLocaleString('es-DO')}</span>{h.details?.reason && <small>{h.details.reason}</small>}</li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

type QueueItem = { id: string; tenant_id: string; tenant_name: string | null; kind: string; description: string; status: string; created_at: string; requester_name: string; admin_name: string | null; version: number; details: Record<string, string> };
const next: Record<string, string[]> = {
  PENDING: ['IN_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED'], IN_REVIEW: ['NEEDS_INFO', 'APPROVED', 'REJECTED', 'COMPLETED'],
  NEEDS_INFO: ['IN_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED'], APPROVED: ['COMPLETED', 'REJECTED'], REJECTED: [], COMPLETED: [],
};
/** Cola de solicitudes de todas las empresas. */
export function SupportQueue({ onOpenUsers }: { onOpenUsers: (company: Company) => void }) {
  const [open, setOpen] = useState(true);
  const queue = useResource<{ items: QueueItem[] }>('/platform/support-requests?open=' + open);
  const [error, setError] = useState('');
  async function move(item: QueueItem, status: string) {
    const note = ['NEEDS_INFO', 'REJECTED'].includes(status) ? window.prompt('Mensaje para la empresa:') ?? '' : window.prompt('Nota (opcional):') ?? '';
    try { await api('/platform/support-requests/' + item.id, { method: 'PATCH', body: { version: item.version, status, note } }); setError(''); queue.refresh(); }
    catch (e) { setError((e as Error).message); }
  }
  return (
    <section className="surface">
      <h3>Solicitudes de soporte</h3>
      <label className="check-row"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Solo abiertas</label>
      <Notice>{error || queue.error}</Notice>
      {!queue.data ? <Loading /> : queue.data.items.length === 0 ? <p className="help">No hay solicitudes.</p> : (
        <ol className="audit-list">
          {queue.data.items.map((r) => (
            <li key={r.id}>
              <strong>{requestKinds[r.kind] ?? r.kind} · {r.tenant_name ?? 'Empresa'} · <span className={'pill pill-' + r.status.toLowerCase()}>{requestStatuses[r.status]}</span></strong>
              <span>{r.description}</span>
              {Object.keys(r.details ?? {}).length > 0 && <small>{Object.entries(r.details).map(([k, v]) => k + ': ' + v).join(' · ')}</small>}
              <small>Pedida por {r.requester_name} el {new Date(r.created_at).toLocaleString('es-DO')}{r.admin_name ? ' · atiende ' + r.admin_name : ''}</small>
              <div className="button-row">
                <button type="button" className="button small primary" onClick={() => onOpenUsers({ id: r.tenant_id, name: r.tenant_name ?? 'Empresa' })}>Abrir usuarios de la empresa</button>
                {next[r.status]!.map((s) => <button key={s} type="button" className="button small secondary" onClick={() => void move(r, s)}>{requestStatuses[s]}</button>)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Búsqueda global del superadmin: empresas y personas de toda la plataforma. */
export function PlatformSearch({ onCompany }: { onCompany: (company: Company) => void }) {
  const [q, setQ] = useState('');
  const results = useResource<{ tenants: { id: string; name: string; rnc: string | null; license_status: string | null }[]; users: { id: string; display_name: string; email: string; tenant_id: string; tenant_name: string | null }[] }>(
    q.trim().length >= 2 ? '/platform/search?q=' + encodeURIComponent(q.trim()) : null);
  return (
    <div className="platform-search">
      <div className="search-input">
        <Icon name="search" size={18} />
        <input aria-label="Buscar empresas o personas" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar empresa, RNC, persona o correo" maxLength={80} />
      </div>
      {results.data && q.trim().length >= 2 && (
        <ul className="platform-search-results" role="listbox" aria-label="Resultados">
          {results.data.tenants.map((t) => (
            <li key={t.id}><button type="button" className="text-button" onClick={() => { onCompany(t); setQ(''); }}>{t.name}{t.rnc ? ' · RNC ' + t.rnc : ''}</button></li>
          ))}
          {results.data.users.map((u) => (
            <li key={u.id}><button type="button" className="text-button" onClick={() => { onCompany({ id: u.tenant_id, name: u.tenant_name ?? 'Empresa' }); setQ(''); }}>{u.display_name} · {u.email} · {u.tenant_name}</button></li>
          ))}
          {!results.data.tenants.length && !results.data.users.length && <li className="help">Sin resultados.</li>}
        </ul>
      )}
    </div>
  );
}
