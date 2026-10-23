'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** A visit hides the current screen; it never serializes business drafts. */
export function useWorldVisit() {
  const [open, setOpen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const scrollPosition = useRef<number | null>(null);
  const show = useCallback(() => {
    scrollPosition.current ??= window.scrollY;
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const discard = useCallback(() => {
    scrollPosition.current = null;
    setOpen(false);
  }, []);

  useLayoutEffect(() => {
    if (open) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else if (scrollPosition.current !== null) {
      workspaceRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: scrollPosition.current, behavior: 'instant' });
      scrollPosition.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  return { open, show, close, discard, workspaceRef };
}
