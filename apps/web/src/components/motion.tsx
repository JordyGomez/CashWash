'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Icon } from './ui';

type MotionPreference = { enabled: boolean; reduced: boolean; ready: boolean; toggle: () => void };
const MotionContext = createContext<MotionPreference | null>(null);

export function MotionProvider({ children }: { children: ReactNode }) {
  const [manual, setManual] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(media.matches);
    sync();
    try {
      setManual(localStorage.getItem('cashwash_motion') !== 'off');
    } catch {
      /* A visual preference must not block the application. */
    }
    setReady(true);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const enabled = ready && manual && !reduced;
  useEffect(() => {
    document.documentElement.dataset.motion = enabled ? 'on' : 'off';
  }, [enabled]);
  const toggle = useCallback(() => {
    const next = !manual;
    setManual(next);
    try {
      localStorage.setItem('cashwash_motion', next ? 'on' : 'off');
    } catch {
      /* The choice still applies to the current visit. */
    }
  }, [manual]);
  const value = useMemo(
    () => ({ enabled, reduced, ready, toggle }),
    [enabled, reduced, ready, toggle],
  );
  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
}

export function MotionToggle({ label = false }: { label?: boolean }) {
  const motion = useContext(MotionContext);
  if (!motion) return null;
  const title = motion.reduced
    ? 'Movimiento reducido del dispositivo'
    : motion.enabled
      ? 'Desactivar animaciones'
      : 'Activar animaciones';
  return (
    <button
      type="button"
      className={label ? 'motion-switch' : 'icon-button'}
      onClick={motion.toggle}
      disabled={!motion.ready || motion.reduced}
      aria-label={title}
      title={title}
      aria-pressed={motion.enabled}
    >
      <Icon name={motion.enabled ? 'layers' : 'pause'} size={17} />
      {label && (
        <span>
          {motion.reduced
            ? 'Movimiento reducido'
            : motion.enabled
              ? 'Animaciones activadas'
              : 'Animaciones desactivadas'}
        </span>
      )}
    </button>
  );
}
