'use client';
import {
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from 'react';
import dynamic from 'next/dynamic';
import { branding } from '@cashwash/config/branding';
import type { Permission } from '@cashwash/shared/modules';
import { api, ApiError, can, moduleEnabled, useResource } from '../lib/client';
import type { Branch, Me, Session } from '../lib/types';
import { Auth, PasswordForm } from './auth';
import { Icon, Loading, Notice, ScreenLoading } from './ui';
import { BrandMark } from './brand';
import { MotionToggle } from './motion';
import { Board } from './board';
import { SubscriptionNoticeCard } from './subscription-notice';
import { SupportBanner, SupportEye } from './support-indicator';
import { LicenseLock } from './license-lock';
import type { Command } from './command-palette';

// Secondary modules are downloaded on demand; the shared shell and primary board stay ready.
// Persistent boundaries below let a transition keep the current screen while code arrives.
// A separate boundary inside each module would impose React's fallback throttle on every first visit.
const PlatformAdmin = dynamic(() => import('./platform-admin').then((m) => m.PlatformAdmin));
const Cash = dynamic(() => import('./cash').then((m) => m.Cash));
const OrdersHistory = dynamic(() => import('./orders-history').then((m) => m.OrdersHistory));
const WashAreas = dynamic(() => import('./wash-areas').then((m) => m.WashAreas));
const Catalog = dynamic(() => import('./catalog').then((m) => m.Catalog));
const Reception = dynamic(() => import('./reception').then((m) => m.Reception));
const Customers = dynamic(() => import('./people').then((m) => m.Customers));
const Team = dynamic(() => import('./people').then((m) => m.Team));
const Settings = dynamic(() => import('./settings').then((m) => m.Settings));
const TermsGate = dynamic(() => import('./terms-dialogs').then((m) => m.TermsGate), { ssr: false });
const WhatsNew = dynamic(() => import('./terms-dialogs').then((m) => m.WhatsNew), { ssr: false });
const CommandPalette = dynamic(() => import('./command-palette').then((m) => m.CommandPalette), { ssr: false });

const preloads = {
  board: () => import('./board'),
  cash: () => import('./cash'),
  history: () => import('./orders-history'),
  areas: () => import('./wash-areas'),
  services: () => import('./catalog'),
  reception: () => import('./reception'),
  customers: () => import('./people'),
  team: () => import('./people'),
  settings: () => import('./settings'),
};
function preloadView(view: View) {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData)
    return;
  if (view !== 'password')
    void preloads[view]().catch(() => {
      /* A failed preload is retried when the section opens. */
    });
}

type View =
  | 'cash'
  | 'board'
  | 'history'
  | 'areas'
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
  { key: 'history', text: 'Historial', icon: 'clock', permission: 'orders.read' },
  { key: 'reception', text: 'Recepción', icon: 'plus', permission: 'orders.create' },
  { key: 'customers', text: 'Clientes y vehículos', icon: 'car', permission: 'customers.read' },
  { key: 'services', text: 'Servicios', icon: 'services', permission: 'catalog.read' },
  { key: 'areas', text: 'Áreas de lavado', icon: 'pin', permission: 'workflow.write' },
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
export function CashWashApp({ platformOnly = false }: { platformOnly?: boolean } = {}) {
  return (
    <Suspense
      fallback={
        <main className="boot">
          <BrandMark />
          <Loading text="Abriendo tu espacio de trabajo…" />
        </main>
      }
    >
      <CashWashSession platformOnly={platformOnly} />
    </Suspense>
  );
}
function CashWashSession({ platformOnly }: { platformOnly: boolean }) {
  const [me, setMe] = useState<Me | null>(),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [dark, setDark] = useState(false);
  const loadMe = useCallback(async () => {
    setError('');
    try {
      const result = await api<Me>('/me');
      startTransition(() => setMe(result));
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
          <BrandMark />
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
        platformOnly={platformOnly}
      />
    );
  if (platformOnly && !me.platformAdmin)
    return (
      <main className="standalone">
        <section className="surface narrow">
          <h1>Acceso exclusivo de LosYordis</h1>
          <p>Tu cuenta pertenece a una empresa. Utiliza el panel de tu negocio.</p>
          <a href="/">Ir a mi empresa</a>
          <button className="button secondary" onClick={logout}>
            Cerrar sesión
          </button>
        </section>
      </main>
    );
  if (me.mustChangePassword || me.platformAdmin)
    return (
      <AdministrativeWorkspace
        me={me}
        logout={logout}
        message={message}
        onPasswordChanged={passwordChanged}
        dark={dark}
        toggleTheme={toggleTheme}
      />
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
function AdministrativeWorkspace({
  me,
  logout,
  message,
  onPasswordChanged,
  dark,
  toggleTheme,
}: {
  me: Me;
  logout: () => Promise<void>;
  message: string;
  onPasswordChanged: () => void;
  dark: boolean;
  toggleTheme: () => void;
}) {
  return (
    <main className="standalone">
      <header>
        <div className="brand">
          <BrandMark />
          {branding.productName}
        </div>
        <div className="standalone-actions">
          <MotionToggle />
          <button
            type="button"
            className="icon-button"
            aria-label={dark ? 'Usar tema claro' : 'Usar tema oscuro'}
            onClick={toggleTheme}
          >
            <Icon name={dark ? 'sun' : 'moon'} size={18} />
          </button>
          <button className="button secondary" onClick={logout}>
            <Icon name="logout" />
            Cerrar sesión
          </button>
        </div>
      </header>
      <Notice>{message}</Notice>
      {me.mustChangePassword ? (
        <PasswordForm forced onChanged={onPasswordChanged} />
      ) : (
        <PlatformAdmin />
      )}
    </main>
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
  const [navigating, startNavigation] = useTransition();
  const visitedViews = useRef(new Set<View>(['board', 'password']));
  const [view, setView] = useState<View>('board'),
    [branchId, setBranchId] = useState(''),
    [mobileNav, setMobileNav] = useState(false),
    [palette, setPalette] = useState(false),
    [browseLocked, setBrowseLocked] = useState(false),
    [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  // Búsqueda rápida: Ctrl/Cmd + K desde cualquier pantalla.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!navigating) visitedViews.current.add(view);
  }, [view, navigating]);
  // Cada sección abre desde su inicio, también al cambiar de vista desde un formulario
  // (por ejemplo, al crear una orden en Recepción). Se ejecuta tras renderizar la vista nueva.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [view]);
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
  const nav = useMemo(
    () =>
      session
        ? navigation.filter(
            (item) =>
              can(session, item.permission) &&
              (!item.module || moduleEnabled(session, item.module)),
          )
        : [],
    [session],
  );
  useEffect(() => {
    if (session && view !== 'password' && !nav.some((n) => n.key === view))
      startNavigation(() => setView(nav[0]?.key ?? 'password'));
  }, [session, view, nav, startNavigation]);
  function go(next: View) {
    setMobileNav(false);
    // Volver a pulsar la sección actual también la muestra desde el inicio.
    if (next === view) window.scrollTo({ top: 0, behavior: 'auto' });
    if (visitedViews.current.has(next)) setView(next);
    else startNavigation(() => setView(next));
    setSelectedOrder(null);
  }
  const canSeeSubscription = nav.some((n) => n.key === 'settings');
  const supportSelf = session?.support?.mode === 'self';
  const commands: Command[] = [
    ...nav.map((item) => ({ id: 'go-' + item.key, label: item.text, hint: 'Ir a la sección', icon: item.icon, run: () => go(item.key) })),
    ...(nav.some((n) => n.key === 'reception') && !session?.license.readOnly
      ? [{ id: 'new-order', label: 'Recibir un vehículo', hint: 'Nueva recepción', icon: 'plus', keywords: 'orden lavado placa', run: () => go('reception') }]
      : []),
    ...(nav.some((n) => n.key === 'cash') ? [{ id: 'cash', label: 'Cobrar una orden', hint: 'Caja y cobros', icon: 'cash', keywords: 'pago recibo factura cobro', run: () => go('cash') }] : []),
    ...(canSeeSubscription ? [{ id: 'sub', label: 'Ver mi licencia y próximo pago', hint: 'Configuración', icon: 'clock', keywords: 'suscripcion pago plan', run: openSubscription }] : []),
    { id: 'theme', label: dark ? 'Usar tema claro' : 'Usar tema oscuro', icon: dark ? 'sun' : 'moon', keywords: 'tema oscuro claro', run: toggleTheme },
    { id: 'password', label: 'Cambiar mi contraseña', icon: 'lock', keywords: 'acceso clave', run: () => go('password') },
  ];
  function openSubscription() {
    if (!canSeeSubscription) return;
    go('settings');
    // La sección se monta tras la navegación; se desplaza cuando ya existe.
    window.setTimeout(() => document.getElementById('mi-suscripcion')?.scrollIntoView({ block: 'start' }), 350);
  }
  // Enlace de los correos de recordatorio: /?vista=suscripcion abre Mi suscripción.
  useEffect(() => {
    if (!session || !canSeeSubscription) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('vista') !== 'suscripcion') return;
    params.delete('vista');
    window.history.replaceState(null, '', window.location.pathname + (params.size ? '?' + params : ''));
    openSubscription();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(session), canSeeSubscription]);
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
          <BrandMark />
          {branding.productName}
        </div>
        <div className="business-label">
          <span className="business-avatar">{session.tenant.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{session.tenant.name}</strong>
            <span>Tu espacio de trabajo</span>
          </div>
        </div>
        <p className="nav-caption">CONTROL OPERATIVO</p>
        <nav aria-label="Menú principal">
          {nav.map((item) => (
            <button
              key={item.key}
              className={view === item.key ? 'active' : ''}
              aria-current={view === item.key ? 'page' : undefined}
              onClick={() => go(item.key)}
              onPointerEnter={() => preloadView(item.key)}
              onFocus={() => preloadView(item.key)}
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
              Gestión especializada.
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
          {navigating && (
            <span className="navigation-progress" role="status">
              Abriendo sección…
            </span>
          )}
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
                window.scrollTo({ top: 0 });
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
            <button type="button" className="palette-trigger" onClick={() => setPalette(true)} aria-label="Búsqueda rápida (Ctrl + K)">
              <Icon name="search" size={15} />
              <span>Buscar o ir a…</span>
              <kbd>Ctrl K</kbd>
            </button>
            {session.support?.mode === 'observed' && <SupportEye support={session.support} />}
            <MotionToggle />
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
        <main id="main" className="main-content" tabIndex={-1} aria-busy={navigating}>
          {session.support?.mode === 'self' && <SupportBanner support={session.support} tenantName={session.tenant.name} />}
          <Notice>{message || context.error || branches.error}</Notice>
          {session.license.readOnly && !(session.license.locked && !browseLocked && !supportSelf) && (
            <Notice kind="info">
              {session.license.approved
                ? session.license.locked && (session.license.reason ?? 'EXPIRED') === 'EXPIRED'
                  ? 'Licencia vencida: estás viendo tu historial en modo de solo lectura. En cuanto se registre el pago, CashWash vuelve a funcionar.'
                  : 'Tu licencia permite consultar el historial. Las nuevas operaciones están restringidas; contacta a LosYordis para regularizarla.'
                : 'Tu licencia está pendiente de activación por LosYordis. Puedes consultar tus datos; las nuevas operaciones están bloqueadas.'}
            </Notice>
          )}
          {session.license.locked && !supportSelf && !browseLocked ? (
            <LicenseLock
              reason={session.license.reason ?? 'EXPIRED'}
              expiresAt={session.license.expiresAt}
              tenantName={session.tenant.name}
              isOwner={canSeeSubscription}
              onSubscription={() => { setBrowseLocked(true); openSubscription(); }}
              onBrowse={() => setBrowseLocked(true)}
            />
          ) : (
          <div className="work-panel" role="region" aria-label="Espacio de trabajo">
            <Suspense fallback={<ScreenLoading />}>
              {view === 'board' && (
                <Board
                  session={session}
                  branchId={branchId}
                  onReceive={() => go('reception')}
                  onNavigate={(next) => { if (nav.some((n) => n.key === next)) go(next as View); }}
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
              {view === 'history' && (
                <OrdersHistory key={branchId} session={session} branchId={branchId} />
              )}
              {view === 'areas' && (
                <WashAreas key={branchId} session={session} branchId={branchId} />
              )}
              {view === 'services' && (
                <Catalog key={branchId} session={session} branchId={branchId} />
              )}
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
            </Suspense>
          </div>
          )}
        </main>
        {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
        {session.termsPending && !supportSelf && (
          <TermsGate version={session.termsPending.version} onAccepted={context.refresh} onLogout={() => void logout()} />
        )}
        {!session.termsPending && !supportSelf && session.releaseNotes && session.releaseNotes.length > 0 && (
          <WhatsNew releases={session.releaseNotes} onDone={context.refresh} />
        )}
        {canSeeSubscription && !supportSelf && (
          <SubscriptionNoticeCard tenantId={session.tenant.id} notice={session.subscriptionNotice} onOpen={openSubscription} />
        )}
        <footer className="workspace-footer">
          <span>{session.tenant.name}</span>
          <span>Operación especializada para car wash · {branding.productName} · <a href="/terminos" target="_blank" rel="noreferrer">Términos y condiciones</a></span>
        </footer>
      </div>
    </div>
  );
}
