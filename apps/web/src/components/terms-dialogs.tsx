'use client';
import { useEffect, useRef, useState } from 'react';
import { termsSections, termsUpdated } from '@cashwash/shared/legal';
import { api } from '../lib/client';
import type { ReleaseNote } from '../lib/types';
import { Icon, Notice } from './ui';

/** El propietario debe aceptar la versión vigente de los términos para continuar. */
export function TermsGate({ version, onAccepted, onLogout }: { version: string; onAccepted: () => void; onLogout: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => { if (d?.open) d.close(); };
  }, []);
  async function accept() {
    setBusy(true);
    setError('');
    try {
      await api('/terms/accept', { method: 'POST', body: { version } });
      onAccepted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className="terms-dialog" aria-labelledby="terms-title" onCancel={(e) => e.preventDefault()}>
      <div className="terms-dialog-head">
        <span className="terms-dialog-icon"><Icon name="check" size={20} /></span>
        <div>
          <h2 id="terms-title">Términos y condiciones de CashWash</h2>
          <p>Antes de continuar, revisa y acepta los términos de uso (actualizados el {termsUpdated}).</p>
        </div>
      </div>
      <div className="terms-dialog-body" tabIndex={0}>
        <p className="help">Lo más importante, en pocas palabras:</p>
        <ul className="terms-highlights">
          <li>Tu información es tuya; solo la usamos para darte el servicio y nunca la vendemos.</li>
          <li>Los recibos de CashWash son internos: todavía no son comprobantes fiscales de la DGII.</li>
          <li>La renovación es manual; no hacemos cargos automáticos a tu tarjeta.</li>
          <li>Si te ayudamos desde soporte verás un ojo arriba y todo queda registrado con nuestro nombre.</li>
          <li>Si cierras tu cuenta, tu historial se conserva archivado de forma segura.</li>
        </ul>
        <details>
          <summary>Leer los términos completos aquí</summary>
          {termsSections.map((s) => (
            <section key={s.id}>
              <h3>{s.title}</h3>
              {s.paragraphs.map((p) => <p key={p.slice(0, 40)}>{p}</p>)}
            </section>
          ))}
        </details>
        <p className="help"><a href="/terminos" target="_blank" rel="noreferrer">Abrir los términos en una pestaña nueva</a></p>
      </div>
      <Notice>{error}</Notice>
      <label className="check-row terms-accept">
        <input type="checkbox" autoFocus checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        He leído y acepto los Términos y condiciones en nombre de mi empresa
      </label>
      <div className="terms-dialog-actions">
        <button type="button" className="button secondary" onClick={onLogout}>Cerrar sesión</button>
        <button type="button" className="button primary" disabled={!checked || busy} onClick={() => void accept()}>
          {busy ? 'Guardando…' : 'Aceptar y continuar'}
        </button>
      </div>
    </dialog>
  );
}

/** «Novedades»: lo nuevo de cada versión, en lenguaje sencillo. Se muestra una sola vez. */
export function WhatsNew({ releases, onDone }: { releases: ReleaseNote[]; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => { if (d?.open) d.close(); };
  }, []);
  async function close() {
    setBusy(true);
    try {
      await api('/release-notes/seen', { method: 'POST', body: { version: releases[0]!.version } });
    } catch {
      /* Si falla, volverá a mostrarse en la próxima visita; no bloquea el trabajo. */
    }
    onDone();
  }
  return (
    <dialog ref={ref} className="whats-new" aria-labelledby="whats-new-title" onCancel={(e) => { e.preventDefault(); void close(); }}>
      <div className="whats-new-head">
        <span className="whats-new-badge"><Icon name="spark" size={18} /> Novedades</span>
        <h2 id="whats-new-title">{releases[0]!.title}</h2>
        <p>Mejoramos CashWash. Esto es lo nuevo para ti:</p>
      </div>
      <div className="whats-new-body">
        {releases.map((release) => (
          <section key={release.version}>
            {releases.length > 1 && <h3>{release.title} <small>· {release.date}</small></h3>}
            <ul>
              {release.items.map((item) => (
                <li key={item.title}>
                  <span className="whats-new-icon"><Icon name={item.icon} size={17} /></span>
                  <div>
                    <strong>{item.title}</strong>
                    <p>{item.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="whats-new-actions">
        <button type="button" className="button primary" autoFocus disabled={busy} onClick={() => void close()}>Entendido</button>
      </div>
    </dialog>
  );
}
