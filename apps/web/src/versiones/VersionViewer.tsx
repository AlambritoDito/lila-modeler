/**
 * A saved version, opened read-only (RM-09 § 3.2, #1236): its frozen diagram, the properties of the
 * selected element as text, its scenarios, and the exports. Nothing here calls `host.change`: recovering is
 * `RecoverVersion` and deleting is `DeleteVersion`, which the mounter opens.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import {
  documentationHolder, effectiveAttributes, readAnnotations, readTextNotes, REF_KINDS,
  type Annotations,
} from '@lila-modeler/engine/bpmn';
import { versionOriginLines } from '@lila-modeler/engine/process-document';
import {
  expectedTypeOf, isExpired, processesOf, processTree, readVersion, VersionError, withProcesses,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { aPng, limpiarSvg, nombreArchivo } from '../exportarDiagrama';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { colores } from '../MapasComparados';
import { nombreDeTipo } from '../PropertiesPanel';
import { reason, versionTexts } from './comun';
import { versionDocument, versionTitle, type SavedVersion } from './exportarVersion';
import type { VersionsHost } from './host';
import { Ventana } from './Ventana';
import { VersionCanvas, type CanvasReady } from './VersionCanvas';
import './versiones.css';

/** A file for the app to save: a download in the browser, a save dialog on the desktop. */
export interface VersionExport {
  /** The suggested file name, without extension. */
  readonly name: string;
  /** Also the extension. `pdf`: `data` is the SVG on white paper, to be printed. */
  readonly type: 'docx' | 'html' | 'svg' | 'png' | 'pdf' | 'bpmn';
  readonly data: Uint8Array | string;
  readonly mime: string;
}

export interface VersionViewerProps {
  readonly host: VersionsHost;
  /** The id of the version. */
  readonly version: string;
  /** Rejects when the file could not be saved: the view says why. */
  readonly onExport: (file: VersionExport) => Promise<void> | void;
  /** Without them the button is not drawn. */
  readonly onCompare?: ((id: string) => void) | undefined;
  readonly onRecover?: ((id: string) => void) | undefined;
  /** A released version has no button: it says to archive it first. */
  readonly onDelete?: ((id: string) => void) | undefined;
  /** Back to the list. Left out where the window or tab around the view already closes it. */
  readonly onClose?: (() => void) | undefined;
}

const MIME: Readonly<Record<VersionExport['type'], string>> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  html: 'text/html', svg: 'image/svg+xml', png: 'image/png', pdf: 'image/svg+xml', bpmn: 'application/bpmn+xml',
};

/** The version as read from the project of that moment; `content` is missing when a file is. */
interface Opened {
  readonly document: ProjectDocument;
  readonly saved: Omit<SavedVersion, 'content'> & Partial<Pick<SavedVersion, 'content'>>;
}

export function VersionViewer(props: VersionViewerProps): React.JSX.Element {
  // Another version starts from nothing: no selection, viewer or export of the last one.
  return <Version key={props.version} {...props} />;
}

function Version({ host, version, onExport, onCompare, onRecover, onDelete, onClose }: VersionViewerProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.visor;
  const locale = useLocale();
  const [here, setHere] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<{ readonly ready: CanvasReady | null } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState<{ xml: string; annotations: Record<string, Annotations>; texts: Readonly<Record<string, readonly string[]>> } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const alive = useRef(true);
  const heading = useId();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { document } = await host.current();
        const { integrity, content } = await readVersion(document, host.read, version);
        const card = document.versions!.find((held) => held.id === version)!;
        if (!current) return;
        setError(null);
        setHere({ document, saved: { card, integrity, ...(content === undefined ? {} : { content }) } });
      } catch (e) {
        if (!current) return;
        setHere(null);
        setError(reason(e, locale));
      }
    })();
    return () => { current = false; };
  }, [host.revision, version, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  const content = here?.saved.content;
  const xml = content?.model;

  useEffect(() => {
    if (xml === undefined) return undefined;
    let current = true;
    // A model bpmn-moddle cannot rewrite still shows, without the descriptions.
    void Promise.all([readAnnotations(xml).catch(() => ({})), readTextNotes(xml).catch(() => ({}))])
      .then(([annotations, texts]) => { if (current) setNotes({ xml, annotations, texts }); });
    return () => { current = false; };
  }, [xml]);

  function onReady(ready: CanvasReady | null): () => void {
    // Until it is drawn again there is nothing to export or to pick from.
    const release = (): void => setDrawn(null);
    if (ready === null) { setDrawn({ ready }); return release; }
    ready.viewer.on('selection.changed', ({ newSelection }: { newSelection: { id: string; type: string; labelTarget?: { id: string } }[] }) => {
      const element = newSelection[0];
      setSelected(element === undefined ? null : element.labelTarget?.id ?? element.id);
    });
    setDrawn({ ready });
    // Drawn again (the theme): what was selected stays so, and the view stays where the canvas put it.
    if (selected !== null) {
      const element = ready.viewer.get<ElementRegistry>('elementRegistry').get(selected);
      const canvas = ready.viewer.get<Canvas>('canvas');
      if (element !== undefined && canvas.findRoot(element) === canvas.getRootElement()) ready.viewer.get<Selection>('selection').select(element);
      else setSelected(null);
    }
    return release;
  }

  function select(ready: CanvasReady, id: string | null): void {
    const element = id === null ? undefined : ready.viewer.get<ElementRegistry>('elementRegistry').get(id);
    const selection = ready.viewer.get<Selection>('selection');
    if (element === undefined) { selection.select(null); setSelected(null); return; }
    const canvas = ready.viewer.get<Canvas>('canvas');
    const root = canvas.findRoot(element);
    if (root !== undefined && root !== canvas.getRootElement()) canvas.setRootElement(root);
    selection.select(element);
    canvas.scrollToElement(element, 1); // Its default (0 too) is 100, and moves an element that is already in view.
  }

  /** The frozen diagram as SVG, whatever sub-process is on screen, which stays as it was. */
  async function diagram(paper: boolean): Promise<string> {
    const { viewer, top } = drawn!.ready!;
    const canvas = viewer.get<Canvas>('canvas');
    const selection = viewer.get<Selection>('selection');
    const shown = canvas.getRootElement();
    let saving: ReturnType<typeof viewer.saveSVG>;
    if (shown === top) saving = viewer.saveSVG();
    else {
      // Changing the root drops the selection and may move the view. `saveSVG` reads the diagram before it returns.
      const chosen = selection.get();
      const { x, y, width, height } = canvas.viewbox();
      try {
        canvas.setRootElement(top);
        saving = viewer.saveSVG();
      } finally {
        canvas.setRootElement(shown);
        canvas.viewbox({ x, y, width, height });
        selection.select(chosen);
      }
    }
    const c = colores();
    const background = getComputedStyle(document.documentElement).getPropertyValue('--canvas-bg').trim();
    return limpiarSvg((await saving).svg, {
      papel: paper,
      colores: { fill: c.defaultFillColor, stroke: c.defaultStrokeColor, label: c.defaultLabelColor, fondo: background },
    });
  }

  const png = async (): Promise<Uint8Array> => new Uint8Array(await (await aPng(await diagram(true))).arrayBuffer());

  async function exportAs(type: VersionExport['type']): Promise<void> {
    if (busy.current || here === null || here.saved.content === undefined) return;
    const { card, integrity, content } = here.saved as SavedVersion;
    busy.current = true;
    setWorking(true);
    setFailed(null);
    try {
      // As the project is now, a value being typed included.
      const { document } = await host.current();
      let data: Uint8Array | string;
      if (type === 'bpmn') {
        // The file as it is held, not the decoded text: the same bytes (M1).
        data = (document.versionContents !== undefined && Object.hasOwn(document.versionContents, card.id) ? null : await host.read(card.id, 'model.bpmn'))
          ?? new TextEncoder().encode(content.model);
      } else if (type === 'docx' || type === 'html') {
        data = await versionDocument(document, { card, integrity, content }, {
          format: type, date: host.today(), locale, png: drawn?.ready == null ? undefined : await png(),
        });
      } else {
        data = type === 'png' ? await png() : await diagram(type === 'pdf');
      }
      if (!alive.current) return;
      await onExport({ name: nombreArchivo(`${versionTitle(document, card)} ${card.name.trim()}`), type, data, mime: MIME[type] });
    } catch (e) {
      if (alive.current) setFailed(T.exportFailed(reason(e, locale)));
    } finally {
      busy.current = false;
      if (alive.current) setWorking(false);
    }
  }

  const button = (type: VersionExport['type'], label: string, needsDrawing: boolean): React.JSX.Element => {
    // Not `disabled`: the button pressed would lose the focus. The document waits for its picture.
    const off = working || drawn === null || (needsDrawing && drawn.ready === null);
    return <button type="button" className="boton" aria-disabled={off} onClick={() => { if (!off) void exportAs(type); }}>{label}</button>;
  };

  const card = here?.saved.card;
  const process = here === null || card === undefined ? undefined : processesOf(here.document).find((p) => p.id === card.process);

  return (
    <article
      className="versiones-visor" aria-labelledby={heading} data-viewer-of={version}
      // A file dropped here is not opened, by the app or by the browser.
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'none'; }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <header>
        <div className="versiones-visor-titulo">
          <h3 id={heading}>{card === undefined ? T.title : texto(card.name)}</h3>
          {card !== undefined && <span className="versiones-visor-estado">{versionTexts(locale).states[card.state]}</span>}
          {card !== undefined && isExpired(card, host.today()) && <span className="versiones-visor-estado vencida">{T.expired}</span>}
          {onClose !== undefined && <button type="button" className="boton versiones-visor-cerrar" onClick={onClose}>{T.close}</button>}
        </div>
        {card !== undefined && <p className="versiones-visor-proceso">{texto(process?.name ?? card.processName)}</p>}
      </header>
      {error !== null && <p className="versiones-fallo" role="alert">{error}</p>}
      {here === null && error === null && <p role="status">{T.reading}</p>}
      {here !== null && here.saved.content === undefined && <p className="versiones-fallo" role="alert">{versionTexts(locale).missing()}</p>}
      {here !== null && content !== undefined && (
        <>
          <ul className="versiones-visor-avisos">
            {versionOriginLines(here.saved.card, here.saved.integrity, host.today(), locale).map((line) => <li key={line}>{texto(line)}</li>)}
          </ul>
          <div className="versiones-visor-acciones">
            {onRecover !== undefined && <button type="button" className="boton primario" onClick={() => onRecover(version)}>{S.versiones.versionsView.recover}</button>}
            {onCompare !== undefined && <button type="button" className="boton" onClick={() => onCompare(version)}>{S.versiones.versionsView.compare}</button>}
            {button('docx', T.documentWord, false)}
            {button('html', T.documentHtml, false)}
            {button('svg', T.diagramSvg, true)}
            {button('png', T.diagramPng, true)}
            {button('pdf', T.diagramPdf, true)}
            {button('bpmn', T.bpmn, false)}
            {onDelete !== undefined && card!.state !== 'released' && <button type="button" className="boton" onClick={() => onDelete(version)}>{S.versiones.versionsView.remove}</button>}
          </div>
          {onDelete !== undefined && card!.state === 'released' && <p className="versiones-visor-proceso versiones-mayuscula">{reason(new VersionError('released'), locale)}</p>}
          {failed !== null && <p className="versiones-fallo" role="alert">{failed}</p>}
          <div className="versiones-visor-partes">
            <VersionCanvas xml={content.model} theme={host.theme} label={T.diagramOf(here.saved.card.name)} onReady={onReady} />
            <div className="versiones-visor-lado">
              <Properties
                document={here.document} process={here.saved.card.process} xml={content.model}
                ready={drawn?.ready ?? null} selected={selected} showIds={host.showIds}
                notes={notes?.xml === content.model ? notes : null}
                onSelect={(id) => { if (drawn?.ready != null) select(drawn.ready, id); }}
              />
              <Scenarios scenarios={content.scenarios} />
            </div>
          </div>
        </>
      )}
    </article>
  );
}

interface CanvasElement {
  readonly id: string;
  readonly type: string;
  readonly parent?: unknown;
  readonly labelTarget?: unknown;
  readonly businessObject?: {
    readonly name?: string;
    readonly text?: string;
    readonly calledElement?: string;
    readonly processRef?: { readonly id: string };
  };
}

/** By id, without what an object inherits: `constructor` is an id. */
const at = <V,>(map: Readonly<Record<string, V>>, id: string): V | undefined => (Object.hasOwn(map, id) ? map[id] : undefined);

function Properties({ document, process, xml, ready, selected, showIds, notes, onSelect }: {
  document: ProjectDocument;
  process: string;
  xml: string;
  ready: CanvasReady | null;
  selected: string | null;
  showIds: boolean;
  notes: { annotations: Record<string, Annotations>; texts: Readonly<Record<string, readonly string[]>> } | null;
  onSelect: (id: string | null) => void;
}): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.visor;
  const picker = useId();
  const registry = ready?.viewer.get<ElementRegistry>('elementRegistry');
  const elements = (registry?.getAll() ?? []).filter((e) => e.parent !== undefined && !('labelTarget' in e && e.labelTarget !== undefined)) as unknown as CanvasElement[];
  const fileId = (id: string): string => ready?.originalIds.get(id) ?? id;
  const nameOf = (e: CanvasElement): string => e.businessObject?.name?.trim() || e.businessObject?.text?.trim() || nombreDeTipo(e.type);
  const element = elements.find((e) => e.id === selected);

  const withId = (name: string, id: string): React.ReactNode => <>{texto(name)}{showIds && <span className="registro-id">{id}</span>}</>;

  function facts(e: CanvasElement): [string, React.ReactNode][] {
    const id = fileId(e.id);
    const annotations = notes?.annotations ?? {};
    const own = at(annotations, id) ?? {};
    const ref = e.businessObject?.processRef;
    const holder = documentationHolder({ id, type: e.type, ...(ref === undefined ? {} : { processRef: fileId(ref.id) }) });
    const held = at(annotations, holder) ?? {};
    const catalog = new Map((document.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o.name]));
    const object = (type: string | undefined, refId: string): React.ReactNode => {
      const name = catalog.get(`${type}/${refId}`);
      return name !== undefined ? withId(name, refId) : withId(T.unresolved, refId);
    };
    const relations: Readonly<Record<string, string>> = S.catalogo.panel.relaciones;
    const out: [string, React.ReactNode][] = [[T.type, nombreDeTipo(e.type)]];
    if (showIds) out.push([T.id, id]);
    if (held.documentation !== undefined) out.push([T.documentation, <span className="versiones-visor-texto">{held.documentation}</span>]);
    for (const { type, roleRef } of own.responsibilities ?? []) out.push([relations[`responsibility:${type}`] ?? type, object('role', roleRef)]);
    for (const kind of REF_KINDS) {
      for (const refId of own.refs?.[kind] ?? []) out.push([relations[kind] ?? kind, object(expectedTypeOf({ kind }), refId)]);
    }
    // A pool's process says who supplies and receives it.
    for (const source of holder === id ? [own] : [own, held]) {
      for (const [kind, list] of [['supplier', source.suppliers], ['customer', source.customers], ['uses', source.uses], ['makes', source.makes]] as const) {
        for (const entry of list ?? []) out.push([relations[`${kind}:${entry.type}`] ?? kind, object(entry.type, entry.ref)]);
      }
    }
    if (e.type === 'bpmn:CallActivity') out.push([S.propiedades.procesoLlamado, called(id, e.businessObject?.calledElement ?? '')]);
    const definitions = Object.values(annotations).flatMap((a) => a.attributeDefinitions ?? []);
    for (const { name, value } of effectiveAttributes(definitions, undefined, held.attributes ?? [])) out.push([name || T.attribute, texto(value)]);
    if (held.versionTag !== undefined) out.push([T.versionTag, held.versionTag]);
    for (const note of at(notes?.texts ?? {}, id) ?? []) out.push([T.note, <span className="versiones-visor-texto">{note}</span>]);
    return out;
  }

  /** The process of today that the call names, by the engine's rule (RM-01 § 3.2), with the frozen model in place of its own. */
  function called(elementId: string, calledElement: string): React.ReactNode {
    const all = processesOf(document);
    const own = all.find((p) => p.id === process);
    const frozen = { ...(own ?? all[0]!), slug: '', model: { ...(own ?? all[0]!).model, id: process, xml } };
    const tree = processTree(withProcesses(document, [frozen, ...all.filter((p) => p !== own)], { repository: true }));
    const target = tree.calls['']?.find((c) => c.element === elementId)?.target;
    if (target === undefined) return calledElement === '' ? T.noCall : withId(T.unresolved, calledElement);
    const found = target === '' ? own : all.find((p) => p.slug === target);
    return withId(found?.name ?? T.thisProcess, calledElement);
  }

  return (
    <section className="versiones-visor-propiedades" aria-label={T.properties}>
      <h4>{T.properties}</h4>
      <label htmlFor={picker}>{T.element}</label>
      <select id={picker} value={element?.id ?? ''} onChange={(e) => onSelect(e.currentTarget.value || null)}>
        <option value="">{T.noElement}</option>
        {elements.map((e) => <option key={e.id} value={e.id}>{`${nameOf(e)}${nameOf(e) === nombreDeTipo(e.type) ? '' : ` (${nombreDeTipo(e.type)})`}${showIds ? ` · ${fileId(e.id)}` : ''}`}</option>)}
      </select>
      <div aria-live="polite">
        {element !== undefined && (
          <>
            <p className="versiones-visor-nombre">{texto(nameOf(element))}</p>
            <dl>{facts(element).map(([label, value], i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          </>
        )}
      </div>
    </section>
  );
}

function Scenarios({ scenarios }: { scenarios: Readonly<Record<string, string>> }): React.JSX.Element {
  const T = useStrings().versiones.visor;
  const heading = useId();
  const read = new Map(Object.entries(scenarios).map(([file, text]) => {
    let value: { name?: unknown; extends?: unknown } | null = null;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) value = parsed;
    } catch { /* Said below. */ }
    return [file, value] as const;
  }));
  const nameOf = (file: string): string => {
    const name = read.get(file)?.name;
    return typeof name === 'string' && name.trim() !== '' ? name : file.replace(/\.scenario\.json$/, '');
  };
  return (
    <section aria-labelledby={heading}>
      <h4 id={heading}>{T.scenarios}</h4>
      {read.size === 0 ? <p>{T.noScenarios}</p> : (
        <ul className="versiones-visor-escenarios">
          {[...read].map(([file, value]) => (
            <li key={file}>
              <strong>{texto(nameOf(file))}</strong>
              {value === null && <span>{T.unreadableScenario}</span>}
              {typeof value?.extends === 'string' && <span>{T.extends(nameOf(value.extends.replace(/^\.\//, '')))}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The view in the window Classic opens it in; closing goes back to the row it was opened from. */
export function VersionWindow({ onClose, ...view }: VersionViewerProps & { readonly onClose: () => void }): React.JSX.Element {
  const S = useStrings();
  return (
    <Ventana title={S.versiones.visor.title} size="ancha" onClose={onClose}>
      <VersionViewer {...view} />
    </Ventana>
  );
}
