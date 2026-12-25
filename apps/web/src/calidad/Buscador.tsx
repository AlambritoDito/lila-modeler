/**
 * The picker of the form of quality records (#1304): an ARIA combobox over a list of choices, with the
 * look and the keys of `SelectorCatalogo`. It only picks what exists: nothing is created or adopted
 * here. Typing filters; at most `FILAS_MAXIMAS` rows are drawn, so 5,000 objects stay quick.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useStrings } from '../i18n';
import { FILAS_MAXIMAS } from '../SelectorCatalogo';

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** Accents and case ignored, as the catalog picker searches. */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

interface Props {
  /** The accessible name of the field. */
  readonly label: string;
  readonly choices: readonly Choice[];
  /** The value held, shown while nothing is typed; absent in a field that only adds. */
  readonly value?: string | undefined;
  /** What the field shows when the value held is not among the choices. */
  readonly missing?: ((value: string) => string) | undefined;
  readonly placeholder?: string | undefined;
  readonly described?: string | undefined;
  readonly invalid?: boolean | undefined;
  /** Picked, or `''` when a held value was emptied. */
  readonly onChoose: (value: string) => void;
}

export function Buscador({ label, choices, value, missing, placeholder, described, invalid, onChoose }: Props): React.JSX.Element {
  const S = useStrings();
  const id = useId();
  /** What is being typed; `null` while the field shows the value held. */
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const held = value === undefined || value === '' ? '' : choices.find((c) => c.value === value)?.label ?? missing?.(value) ?? value;
  const needle = fold(query?.trim() ?? '');
  const found = !open ? [] : needle === '' ? choices : choices.filter((c) => fold(c.label).includes(needle) || c.value.includes(needle));
  const drawn = found.slice(0, FILAS_MAXIMAS);
  const at = Math.min(active, drawn.length - 1);

  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    if (open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, at]);

  const close = (): void => { setQuery(null); setOpen(false); setActive(0); };
  const choose = (next: string): void => { close(); if (next !== (value ?? '')) onChoose(next); };
  /** Typed and not chosen: the form asks before dropping it, and writes nothing while it is there. */
  const unchosen = needle !== '' && needle !== fold(held);
  /** Leaving the field: an emptied one drops the value held; a name that was not chosen stays to be seen. */
  const leave = (): void => {
    if (value !== undefined && query !== null && query.trim() === '') choose('');
    else if (unchosen) { setOpen(false); setActive(0); }
    else close();
  };

  return (
    <div className="selector-catalogo">
      <div className="selector-catalogo-campo">
        <input
          type="text" role="combobox" autoComplete="off" aria-label={label} aria-autocomplete="list" aria-expanded={open} aria-controls={id}
          aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined} aria-describedby={described} aria-invalid={invalid === true ? true : undefined}
          placeholder={placeholder} value={query ?? held} data-typed={unchosen ? '' : undefined}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
          onClick={() => setOpen(true)}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) { setOpen(true); setActive(0); } else if (drawn.length > 0) setActive((at + (e.key === 'ArrowDown' ? 1 : drawn.length - 1)) % drawn.length);
            } else if (e.key === 'Enter') {
              // Never the submit of the form around it.
              e.preventDefault();
              // A held key chooses nothing: the focus may have come from the button that took a row away.
              if (e.repeat) return;
              const row = drawn[at];
              if (value !== undefined && query !== null && query.trim() === '') choose('');
              else if (open && row !== undefined) choose(row.value);
              else setOpen(true);
            } else if (e.key === 'Escape' && (open || query !== null)) {
              // Only when there is something to close: otherwise Esc is the form's.
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        {open && (
          // The field keeps the focus: a press on the list must not blur it first.
          <ul ref={list} className="selector-catalogo-lista" role="listbox" id={id} aria-label={label} onMouseDown={(e) => e.preventDefault()}>
            {drawn.length === 0 && <li className="vacio" role="presentation">{S.catalogo.sinResultados}</li>}
            {drawn.map((c, i) => (
              <li key={c.value} id={`${id}-${i}`} role="option" aria-selected={i === at} onClick={() => choose(c.value)}>{c.label}</li>
            ))}
            {found.length > drawn.length && <li className="selector-catalogo-aviso" role="presentation">{S.catalogo.masFilas(found.length - drawn.length)}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
