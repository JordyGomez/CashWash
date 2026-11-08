'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui';

// Búsqueda rápida (Ctrl/Cmd + K): ir a cualquier sección o ejecutar una acción frecuente
// sin buscarla en el menú. Se carga la primera vez que se abre.
export type Command = { id: string; label: string; hint?: string; icon: string; keywords?: string; run: () => void };

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState(''), [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const results = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return commands;
    return commands.filter((c) => normalize(c.label + ' ' + (c.keywords ?? '') + ' ' + (c.hint ?? '')).includes(q));
  }, [commands, query]);
  useEffect(() => {
    const d = dialog.current;
    d?.showModal();
    input.current?.focus();
    return () => { if (d?.open) d.close(); };
  }, []);
  useEffect(() => setActive(0), [query]);
  function run(command?: Command) {
    if (!command) return;
    onClose();
    command.run();
  }
  return (
    <dialog ref={dialog} className="command-palette" aria-label="Búsqueda rápida" onCancel={onClose}
      onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="palette-search">
        <Icon name="search" size={18} />
        <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="¿Qué quieres hacer? Escribe para buscar…"
          aria-label="Buscar sección o acción" aria-controls="palette-results" aria-activedescendant={results[active] ? 'cmd-' + results[active].id : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); run(results[active]); }
          }} />
        <kbd>Esc</kbd>
      </div>
      <ul id="palette-results" role="listbox" className="palette-results">
        {results.length === 0 && <li className="palette-empty">Sin resultados para «{query}».</li>}
        {results.map((c, i) => (
          <li key={c.id} id={'cmd-' + c.id} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
            onMouseEnter={() => setActive(i)} onClick={() => run(c)}>
            <span className="palette-icon"><Icon name={c.icon} size={16} /></span>
            <span className="palette-label">{c.label}</span>
            {c.hint && <small>{c.hint}</small>}
          </li>
        ))}
      </ul>
      <p className="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> para moverte · <kbd>Enter</kbd> para abrir</p>
    </dialog>
  );
}
