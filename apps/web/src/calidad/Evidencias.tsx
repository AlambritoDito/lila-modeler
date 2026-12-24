/**
 * The evidence of a record in its form (#1306, RM-10 § 6): each document with its file and size or its
 * URL, the files still to be added, and the two ways to add. It writes nothing: the form does, on Save.
 */
import { attachmentOf, type ProjectDocument } from '@lila-modeler/engine/project';
import { useMemo } from 'react';
import { useLocale, useStrings } from '../i18n';
import { documentName, shownName, type StagedFile } from './adjuntos';
import { Buscador, type Choice } from './Buscador';
import { qualityTexts } from './comun';

/** Bytes in the units of RM-04 § 2.5: 20 MB are 20,971,520. */
export function sizeText(bytes: number, locale: string): string {
  const [value, unit] = bytes < 1024 ? [bytes, 'B'] : bytes < 1_048_576 ? [bytes / 1024, 'KB'] : [bytes / 1_048_576, 'MB'];
  return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} ${unit}`;
}

export interface EvidenciasProps {
  readonly document: ProjectDocument;
  /** `evidenceRefs` as the form holds them. */
  readonly chosen: readonly string[];
  /** The documents of the catalog, by name. */
  readonly choices: readonly Choice[];
  readonly onChange: (chosen: readonly string[]) => void;
  /** Files picked and not yet in the project. */
  readonly pending: readonly StagedFile[];
  readonly onDrop: (id: string) => void;
  /** Left out where files cannot be added. */
  readonly onAdd?: (() => void) | undefined;
  readonly reading: boolean;
  /** What was not added, and why. */
  readonly notes: readonly string[];
  readonly invalid?: true | undefined;
  readonly described?: string | undefined;
  readonly children?: React.ReactNode;
}

export function Evidencias({ document, chosen, choices, onChange, pending, onDrop, onAdd, reading, notes, invalid, described, children }: EvidenciasProps): React.JSX.Element {
  const S = useStrings();
  const F = S.calidad.formulario;
  const E = S.calidad.evidencias;
  const locale = useLocale();
  const names = new Map(choices.map((c) => [c.value, c.label]));
  const documents = useMemo(() => new Map((document.catalog ?? []).flatMap((o) => (o.type === 'document' ? [[o.id, o] as const] : []))), [document]);

  const file = (name: string, size: number): string => `${shownName(name)} · ${sizeText(size, locale)}`;
  function about(id: string): string | undefined {
    const object = documents.get(id);
    if (object === undefined) return undefined;
    const ref = attachmentOf(object);
    if (ref !== null) return file(ref.name, ref.size);
    if (object['attachment'] !== undefined) return E.archivoInvalido;
    return typeof object['url'] === 'string' ? shownName(object['url']) : undefined;
  }
  const row = (key: string, name: string, known: boolean, detail: string | undefined, remove: () => void): React.JSX.Element => (
    <li key={key}>
      <span className={known ? undefined : 'no-resuelto'}>
        {name}
        {detail !== undefined && <span className="calidad-detalle">{detail}</span>}
      </span>
      <button type="button" className="boton" aria-label={F.quitar(name)} onClick={(e) => {
        // The row goes with its button: the picker below takes the focus.
        e.currentTarget.closest('[data-field]')!.querySelector('input')!.focus();
        remove();
      }}><span aria-hidden="true">✕</span></button>
    </li>
  );

  return (
    <div className="calidad-dato" data-field="evidenceRefs">
      <span className="calidad-rotulo" aria-hidden="true">{F.evidencia}</span>
      {chosen.length + pending.length > 0 && (
        <ul className="calidad-elegidos">
          {chosen.map((v) => row(v, names.get(v) ?? `${v} — ${S.calidad.lista.noEsta}`, names.has(v), about(v), () => onChange(chosen.filter((other) => other !== v))))}
          {pending.map(({ id, attachment }) => row(id, documentName(shownName(attachment.name)), true, `${file(attachment.name, attachment.size)} · ${E.porAgregar}`, () => onDrop(id)))}
        </ul>
      )}
      <Buscador label={F.agregarEvidencia} placeholder={F.agregarEvidencia} choices={choices.filter((c) => !chosen.includes(c.value))}
        invalid={invalid} described={described} onChoose={(v) => onChange([...chosen, v])} />
      {onAdd !== undefined && (
        <>
          <button type="button" className="boton calidad-agregar-archivo" disabled={reading} onClick={onAdd}>{E.agregarArchivo}</button>
          <span className="calidad-pista">{`${E.alGuardar} ${qualityTexts(locale).qualityEvidenceAdded()}`}</span>
        </>
      )}
      <div role="status">
        {reading && <p className="calidad-pista">{E.leyendo}</p>}
        {notes.map((note, i) => <p key={i} className="calidad-error">{note}</p>)}
      </div>
      {children}
    </div>
  );
}
