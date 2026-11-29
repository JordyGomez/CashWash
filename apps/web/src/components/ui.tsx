'use client';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
const paths: Record<string, string> = {
  back: 'M19 12H5M11 6l-6 6 6 6',
  layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  pause: 'M8 5v14M16 5v14',
  car: 'M5 17H3v-5l2-6h14l2 6v5h-2M5 17h14M5 12h14M7 17v3M17 17v3M6 8l-1 4M18 8l1 4M7 14h.01M17 14h.01',
  cash: 'M3 6h18v14H3zM3 10h18M7 15h4M16 14v3M14.5 15.5h3M7 3h10',
  board: 'M3 4h7v16H3zM14 4h7v10h-7zM6 8h1M6 12h1M17 8h1',
  plus: 'M12 5v14M5 12h14',
  people:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0a4 4 0 0 1 8 0',
  services: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h4',
  settings:
    'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1M16 12a4 4 0 1 1-8 0a4 4 0 0 1 8 0',
  refresh: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0a8 8 0 0 1 16 0',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  clock: 'M12 8v4l3 2M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0',
  check: 'M5 12l4 4L19 6',
  close: 'M6 6l12 12M6 18L18 6',
  logout: 'M9 5H4v14h5M9 12h12M17 8l4 4-4 4',
  moon: 'M21 12.8A9 9 0 0 1 11.2 3a9 9 0 1 0 9.8 9.8',
  sun: 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1M16 12a4 4 0 1 1-8 0a4 4 0 0 1 8 0',
  lock: 'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4M12 14v3',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0a3 3 0 0 1 6 0',
  menu: 'M4 6h16M4 12h16M4 18h16',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4.5M12 17.5v.01',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name] ?? paths.car} />
    </svg>
  );
}
export function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: ReactElement<{ id?: string; 'aria-describedby'?: string }>;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(children, { id, ...(help ? { 'aria-describedby': id + '-help' } : {}) })
        : children}
      {help && <small id={id + '-help'}>{help}</small>}
    </div>
  );
}
export function Notice({
  children,
  kind = 'error',
}: {
  children?: ReactNode;
  kind?: 'error' | 'success' | 'info';
}) {
  return children ? (
    <div className={'notice ' + kind} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  ) : null;
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-symbol">
        <Icon name="car" size={36} />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
export function Loading({ text = 'Cargando información…' }: { text?: string }) {
  return (
    <p className="loading" role="status">
      <span className="spinner" />
      {text}
    </p>
  );
}
export function ScreenLoading() {
  return (
    <div className="screen-loading" role="status" aria-label="Abriendo sección">
      <div className="skeleton-heading" />
      <div className="skeleton-line" />
      <div className="skeleton-panels">
        <i />
        <i />
        <i />
      </div>
      <span className="sr-only">Abriendo sección…</span>
    </div>
  );
}
export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose}>
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar detalle">
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
/**
 * Panel que se abre en la misma página que el botón que lo activa: al montarse se coloca
 * arriba de inmediato (sin animación, para no producir saltos) y mueve el foco a su título.
 */
export function useRevealOnOpen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollIntoView({ block: 'start', behavior: 'auto' });
    const heading = element.querySelector<HTMLElement>('h1, h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, []);
  return ref;
}
/** Sección que se abre desde un botón de una lista: aparece desde su inicio. */
export function RevealPanel({
  className = 'surface',
  label,
  children,
}: {
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  const ref = useRevealOnOpen<HTMLElement>();
  return (
    <section ref={ref} className={className + ' revealed-panel'} aria-label={label}>
      {children}
    </section>
  );
}
