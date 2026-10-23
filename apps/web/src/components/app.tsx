'use client';
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { branding } from '@cashwash/config/branding';
import type { Permission } from '@cashwash/shared/modules';
import { api, ApiError, can, moduleEnabled, useResource } from '../lib/client';
import type { Branch, Me, Session } from '../lib/types';
import { Auth, PasswordForm } from './auth';
import { Cash } from './cash';
import { Board } from './board';
import { Catalog } from './catalog';
import { Reception } from './reception';
import { Customers, Team } from './people';
import { Settings } from './settings';
import { Icon, Field, Loading, Notice } from './ui';

type View =
  | 'cash'
  | 'board'
  | 'reception'
  | 'customers'
  | 'services'
  | 'team'
  | 'settings'
  | 'password';
const navigation: {
  key: View;
  text: string;
  icon: string;
  permission: Permission;
  module?: string;
}[] = [
  { key: 'board', text: 'Operación', icon: 'board', permission: 'orders.read' },
  { key: 'reception', text: 'Recepción', icon: 'plus', permission: 'orders.create' },
  { key: 'customers', text: 'Clientes y vehículos', icon: 'car', permission: 'customers.read' },
  { key: 'services', text: 'Servicios', icon: 'services', permission: 'catalog.read' },
  {
    key: 'team',
    text: 'Equipo',
    icon: 'people',
    permission: 'employees.read',
    module: 'employees',
  },
  { key: 'cash', text: 'Caja y cobros', icon: 'cash', permission: 'billing.read' },
  { key: 'settings', text: 'Configuración', icon: 'settings', permission: 'tenant.write' },
];
export function CashWashApp() {
  const [me, setMe] = useState<Me | null>(),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [dark, setDark] = useState(false);
  const loadMe = useCallback(async () => {
    setError('');
    try {
      setMe(await api<Me>('/me'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const unauthenticated = () => setMe(null),
      passwordRequired = () =>
        setMe((value) => (value ? { ...value, mustChangePassword: true } : value));
    window.addEventListener('cashwash:unauthenticated', unauthenticated);
    window.addEventListener('cashwash:password-required', passwordRequired);
    void loadMe();
    try {
      setDark(localStorage.getItem('cashwash_theme') === 'dark');
    } catch {
      /* preferencia opcional */
    }
    return () => {
      window.removeEventListener('cashwash:unauthenticated', unauthenticated);
      window.removeEventListener('cashwash:password-required', passwordRequired);
    };
  }, [loadMe]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);
  function toggleTheme() {
    setDark((current) => {
      try {
        localStorage.setItem('cashwash_theme', current ? 'light' : 'dark');
      } catch {
        /* preferencia opcional */
      }
      return !current;
    });
  }
  async function logout() {
    setMessage('');
    try {
      const result = await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      setMessage(
        result.ok
          ? 'Sesión cerrada.'
          : 'Se cerró el acceso de este navegador. No se pudo confirmar la revocación en el servicio.',
      );
    } catch {
      setMessage('No se pudo cerrar la sesión. Comprueba tu conexión e inténtalo de nuevo.');
      return;
    }
    setMe(null);
  }
  const passwordChanged = () => {
    setMe(null);
    setMessage('Contraseña actualizada. Inicia sesión con tu nueva contraseña.');
  };
  if (me === undefined)
    return (
      <main className="boot">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="car" />
          </span>
          {branding.productName}
        </div>
        {error ? (
          <>
            <Notice>{error}</Notice>
            <button className="button primary" onClick={loadMe}>
              Reintentar conexión
            </button>
          </>
        ) : (
          <Loading text="Preparando tu espacio de trabajo…" />
        )}
      </main>
    );
  if (!me)
    return (
      <Auth
        onLogin={() => {
          setMessage('');
          void loadMe();
        }}
        message={message}
      />
    );
  if (me.mustChangePassword || me.platformAdmin)
    return (
      <main className="standalone">
        <header>
          <div className="brand">
            <span className="brand-mark">
              <Icon name="car" />
            </span>
            {branding.productName}
          </div>
          <button className="button secondary" onClick={logout}>
            <Icon name="logout" />
            Cerrar sesión
          </button>
        </header>
        <Notice>{message}</Notice>
        {me.mustChangePassword ? (
          <PasswordForm forced onChanged={passwordChanged} />
        ) : (
          <PlatformLicense />
        )}
      </main>
    );
  return (
    <Workspace
      me={me}
      logout={logout}
      dark={dark}
      toggleTheme={toggleTheme}
      onPasswordChanged={passwordChanged}
      message={message}
    />
  );
}
function Workspace({
  me,
  logout,
  dark,
  toggleTheme,
  onPasswordChanged,
  message,
}: {
  me: Me;
  logout: () => Promise<void>;
  dark: boolean;
  toggleTheme: () => void;
  onPasswordChanged: () => void;
  message: string;
}) {
  const context = useResource<Session>('/session/context', 30000);
  const [view, setView] = useState<View>('board'),
    [branchId, setBranchId] = useState(''),
    [mobileNav, setMobileNav] = useState(false),
    [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const branches = useResource<Branch[]>(
    context.data && can(context.data, 'branches.read') ? '/branches' : null,
  );
  useEffect(() => {
    if (context.data && !can(context.data, 'branches.read')) {
      setBranchId(me.branchId ?? '');
      return;
    }
    if (branches.data && !branches.data.some((b) => b.id === branchId))
      setBranchId(me.branchId ?? branches.data[0]?.id ?? '');
  }, [context.data, branches.data, branchId, me.branchId]);
  const session = context.data;
  const color = session?.tenant.primary_color || branding.primaryColor;
  const channels = [1, 3, 5].map((offset) => {
    const channel = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels.reduce(
    (sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index]!,
    0,
  );
  const nav = session
    ? navigation.filter(
        (item) =>
          can(session, item.permission) && (!item.module || moduleEnabled(session, item.module)),
      )
    : [];
  useEffect(() => {
    if (session && view !== 'password' && !nav.some((n) => n.key === view))
      setView(nav[0]?.key ?? 'password');
  }, [session, view, nav]);
  function go(next: View) {
    setView(next);
    setMobileNav(false);
    setSelectedOrder(null);
    window.scrollTo({ top: 0 });
  }
  if (!session)
    return (
      <main className="boot">
        <Loading text="Consultando permisos y sucursal…" />
        <Notice>{context.error}</Notice>
        {context.error && (
          <>
            <button className="button primary" onClick={context.refresh}>
              Reintentar
            </button>
            <button className="text-button" onClick={logout}>
              Cerrar sesión
            </button>
          </>
        )}
      </main>
    );
  return (
    <div
      className="app-layout"
      style={
        { '--brand': color, '--on-brand': luminance > 0.179 ? '#000' : '#fff' } as CSSProperties
      }
    >
      <a href="#main" className="skip-link">
        Saltar al contenido
      </a>
      {mobileNav && (
        <button
          className="nav-backdrop"
          aria-label="Cerrar navegación"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside className={'sidebar' + (mobileNav ? ' open' : '')}>
        <div className="brand">
          <span className="brand-mark">
            <Icon name="car" size={24} />
          </span>
          {branding.productName}
        </div>
        <div className="business-label">
          <span className="business-avatar">{session.tenant.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{session.tenant.name}</strong>
            <span>Tu espacio de trabajo</span>
          </div>
        </div>
        <p className="nav-caption">DÍA A DÍA</p>
        <nav aria-label="Menú principal">
          {nav.map((item) => (
            <button
              key={item.key}
              className={view === item.key ? 'active' : ''}
              aria-current={view === item.key ? 'page' : undefined}
              onClick={() => go(item.key)}
            >
              <Icon name={item.icon} />
              <span>{item.text}</span>
              {view === item.key && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <Icon name="check" size={18} />
            <span>
              Un vehículo a la vez.
              <br />
              <strong>Todo bajo control.</strong>
            </span>
          </div>
          <p>
            Desarrollado por <strong>{branding.developer}</strong>
          </p>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              aria-label="Abrir navegación"
              onClick={() => setMobileNav(true)}
            >
              <Icon name="menu" />
            </button>
            <Icon name="pin" size={17} />
            <select
              aria-label="Sucursal de trabajo"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setSelectedOrder(null);
              }}
            >
              {branches.data?.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
              {!branches.data?.length &&
                (session.user.branchId ? (
                  <option value={session.user.branchId}>Mi sucursal</option>
                ) : (
                  <option value="">Sin sucursal disponible</option>
                ))}
            </select>
          </div>
          <div className="topbar-right">
            <time>
              {new Date().toLocaleDateString('es-DO', {
                day: 'numeric',
                month: 'short',
                timeZone: session.tenant.timezone,
              })}
            </time>
            <button
              className="icon-button"
              aria-label={dark ? 'Usar tema claro' : 'Usar tema oscuro'}
              title={dark ? 'Usar tema claro' : 'Usar tema oscuro'}
              onClick={toggleTheme}
            >
              <Icon name={dark ? 'sun' : 'moon'} size={18} />
            </button>
            <button className="profile-button" onClick={() => go('password')} title="Mi acceso">
              <span className="avatar">
                {me.name
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((n) => n[0])
                  .join('')
                  .toUpperCase()}
              </span>
              <span>
                {me.name}
                <small>Mi acceso</small>
              </span>
            </button>
            <button
              className="icon-button"
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              onClick={logout}
            >
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>
        <main id="main" className="main-content" tabIndex={-1}>
          <Notice>{message || context.error || branches.error}</Notice>
          {session.license.readOnly && (
            <Notice kind="info">
              Tu licencia permite consultar el historial. Las nuevas operaciones están restringidas;
              contacta al propietario para regularizarla.
            </Notice>
          )}
          {view === 'board' && (
            <Board
              session={session}
              branchId={branchId}
              onReceive={() => go('reception')}
              selectedOrder={selectedOrder}
              onSelect={setSelectedOrder}
            />
          )}
          {view === 'reception' && (
            <Reception
              key={branchId}
              session={session}
              branchId={branchId}
              onCatalog={() => go('services')}
              onCreated={(id) => {
                setView('board');
                setSelectedOrder(id);
              }}
            />
          )}
          {view === 'services' && <Catalog key={branchId} session={session} branchId={branchId} />}
          {view === 'cash' && <Cash key={branchId} session={session} branchId={branchId} />}
          {view === 'customers' && <Customers session={session} />}
          {view === 'team' && <Team key={branchId} session={session} branchId={branchId} />}
          {view === 'settings' && (
            <Settings
              session={session}
              branches={branches.data ?? []}
              onChanged={() => {
                context.refresh();
                branches.refresh();
              }}
            />
          )}
          {view === 'password' && <PasswordForm onChanged={onPasswordChanged} />}
        </main>
        <footer className="workspace-footer">
          <span>{session.tenant.name}</span>
          <span>Operación especializada para car wash · {branding.productName}</span>
        </footer>
      </div>
    </div>
  );
}
function PlatformLicense() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const tenantId = String(data.get('tenantId'));
      await api('/platform/tenants/' + tenantId + '/license', {
        method: 'PATCH',
        body: {
          status: data.get('status'),
          expiresAt: new Date(String(data.get('expiresAt'))).toISOString(),
          graceUntil: data.get('graceUntil')
            ? new Date(String(data.get('graceUntil'))).toISOString()
            : null,
          maxBranches: Number(data.get('maxBranches')),
          maxEmployees: Number(data.get('maxEmployees')),
          modules: [
            'operations',
            ...(data.get('employees') === 'on' ? ['employees'] : []),
            ...(data.get('billing') === 'on' ? ['billing'] : []),
          ],
          reason: data.get('reason'),
        },
      });
      setSaved('Licencia actualizada y acción auditada.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface narrow">
      <p className="eyebrow">LOSYORDIS · PLATAFORMA</p>
      <h1>Administración de licencias</h1>
      <p className="muted">
        Acción administrativa limitada a una empresa identificada. No concede acceso a sus
        operaciones. Revisa todos los campos: al guardar se reemplazan las condiciones de la
        licencia.
      </p>
      <Notice>{error}</Notice>
      <Notice kind="success">{saved}</Notice>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <Field label="ID de empresa">
            <input name="tenantId" required pattern="[0-9a-fA-F-]{36}" />
          </Field>
          <Field label="Estado de licencia">
            <select name="status">
              {[
                'ACTIVE',
                'TRIAL',
                'PAST_DUE',
                'GRACE_PERIOD',
                'SUSPENDED',
                'CANCELLED',
                'EXPIRED',
              ].map((state) => (
                <option key={state}>{state}</option>
              ))}
            </select>
          </Field>
          <Field label="Vencimiento" help="Hora local de este navegador.">
            <input name="expiresAt" type="datetime-local" required />
          </Field>
          <Field
            label="Fin de gracia (opcional)"
            help="Necesario para permitir operaciones durante un período de gracia. Hora local de este navegador."
          >
            <input name="graceUntil" type="datetime-local" />
          </Field>
          <div className="form-grid">
            <Field label="Sucursales permitidas">
              <input
                name="maxBranches"
                type="number"
                min={1}
                max={1000}
                defaultValue={1}
                required
              />
            </Field>
            <Field label="Personas permitidas">
              <input
                name="maxEmployees"
                type="number"
                min={1}
                max={10000}
                defaultValue={5}
                required
              />
            </Field>
          </div>
          <label className="check-label">
            <input name="employees" type="checkbox" defaultChecked />
            Módulo de empleados contratado
          </label>
          <label className="check-label">
            <input name="billing" type="checkbox" defaultChecked />
            Módulo de caja y cobros contratado
          </label>
          <Field label="Motivo administrativo">
            <textarea name="reason" minLength={10} maxLength={500} required />
          </Field>
          <button className="button primary" disabled={busy}>
            Guardar licencia
          </button>
        </fieldset>
      </form>
    </section>
  );
}
