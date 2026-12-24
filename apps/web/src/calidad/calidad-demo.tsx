/**
 * The demo page of the screens of quality records (#919): any `.lila`, in memory, with one button per screen,
 * so that each can be tried in a browser before `App.tsx` mounts it. Not part of the build.
 */
import { StrictMode, useMemo, useReducer, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/600.css';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '../theme/tokens.css';
import '../app.css';
import { decodeLilaArchive, processesOf, versionFileReader, qualityEnabled, type LilaPreserved } from '@lila-modeler/engine/project';
import { guardarArchivo } from '../guardarArchivo';
import { setLocale, strings } from '../i18n';
import { en } from '../strings.en';
import { temaDeLaDemo } from '../temaDemo';
import { browserFiles } from './adjuntos';
import { memoryQualityHost, TODAY, type MemoryQualityHost } from './fixture';
import type { QualityHost } from './host';
import { Ventana } from '../versiones/Ventana';
import { PreguntaEvidencia } from './PreguntaEvidencia';
import { QualityRecordsWindow } from './QualityRecords';
import { ObjectCard } from '../ObjectCard';
import { ProcessCard } from '../ProcessCard';
import { PanelPropiedades } from '../PropertiesPanel';
import type { Modelador } from '../Modeler';
import { PestanasProcesos } from '../PestanasProcesos';
import { qualityDeleteLines } from './DeleteQuality';
import { CopyWithoutRecords } from './CopyWithoutRecords';
import { ExportWorkbook } from './ExportWorkbook';
import { QualityRecordWindow } from './QualityRecordWindow';
import type { QualityCards, QualityOpenRecord } from './QualitySection';
import './calidad.css';

const query = new URLSearchParams(location.search);
setLocale(query.get('lang') === 'es' ? 'es' : 'en');
document.documentElement.dataset.esquema = temaDeLaDemo();

const ASKED = new Map<string, { readonly type: string; readonly id: string }>();
/** The same object each time, as the app holds it: a new one makes the card open it again. */
function asked(type: string, id: string): { readonly type: string; readonly id: string } {
  const key = `${type}/${id}`;
  return ASKED.get(key) ?? ASKED.set(key, { type, id }).get(key)!;
}

/** One entry per screen, in the order of the issues. Each branch adds its own. */
const SCREENS: Readonly<Record<string, (host: QualityHost, slug: string, close: () => void, kept: LilaPreserved) => ReactNode>> = {
  // What the app would open or go to is only written to the console.
  Records: (host, _slug, close) => <QualityRecordsWindow host={host} onClose={close} onOpenVersion={(target) => console.log('open version', target)} onGoTo={(target) => console.log('go to', target)} />,
  // The cards and the panel with their section (#1307).
  ...Object.fromEntries(['risk', 'control', 'role', 'document'].map((type) => [`Card: ${type}`, (host: QualityHost, _slug: string, close: () => void) => {
    const of = window.quality!.document;
    const named = new Set((of.qualityRecords ?? []).flatMap((r) => [r.ownerRef, ...r.evidenceRefs ?? [], ...(r.about ?? []).map((e) => (e as { object?: { id: string } }).object?.id)]));
    const object = of.catalog?.find((o) => o.type === type && named.has(o.id)) ?? of.catalog?.find((o) => o.type === type);
    return object === undefined ? null : (
      <ObjectCard
        leer={async () => ({ documento: await host.current() })} revision={host.revision} pedido={asked(type, object.id)} mostrarIds={host.showIds} tapada={false}
        quality={cards(host)} onExportar={async () => null} onIr={() => {}} onCatalogo={() => 'no'} onCerrar={close}
      />
    );
  }])),
  'Card: process': (host, slug, close) => (
    <ProcessCard
      leer={async () => ({ documento: await host.current(), enLienzo: slug })} revision={host.revision} inicial={slug} mostrarIds={host.showIds}
      quality={cards(host)} onExportar={() => {}} onIr={() => {}} onFicha={() => {}} onCerrar={close}
    />
  ),
  // The delete confirmation of a process with its quality line (#1308).
  Tabs: (_host, slug) => {
    const of = window.quality!.document;
    const all = processesOf(of);
    return (
      <PestanasProcesos
        procesos={all} activo={all.findIndex((p) => p.slug === slug)} archivo="hotel.lila" deshabilitado={false} origen={null} idRegion="tabs"
        onVolver={() => {}} onCambiar={() => {}} onNuevo={() => {}} onRenombrar={() => {}} onBorrar={(i) => console.log('delete process', i)} onCerrarProyecto={() => {}}
        registrosDeProceso={(i) => qualityDeleteLines(of, { process: all[i]!.id }, strings() === en ? 'en' : 'es')}
      />
    );
  },
  Panel: (host, slug) => <Panel host={host} slug={slug} />,
  // What Replace and Remove of a file (#941) are refused with, over a made-up document.
  'Evidence question': (_host, _slug, close) => <PreguntaEvidencia problem={{ reason: 'is-evidence', id: 'document-h0ph0t000001', records: 2, files: [], attachment: true, off: true }} onConfirm={close} onCancel={close} />,
  Window: (_host, slug, close) => <Ventana title={strings().calidad.ventana.titulo} onClose={close}><p>{slug}</p></Ventana>,
  'Copy without records': (host, _slug, close, kept) => <CopyWithoutRecords host={host} kept={() => kept} onClose={close} onSave={download} />,
  'Export workbook': (host, _slug, close) => (
    <Ventana title={strings().calidad.ventana.titulo} onClose={close}><ExportWorkbook host={host} onFile={(datos, name) => guardarArchivo(name, { tipo: 'xlsx', datos })} /></Ventana>
  ),
};

const cards = (host: QualityHost): QualityCards => ({
  on: qualityEnabled(window.quality!.document),
  host,
  onShowAll: (filters) => console.log('show all', filters),
  onOpen: (record) => openRecord(record),
});

/** What `Demo` mounts the window of a record with. */
let openRecord: (record: QualityOpenRecord) => void = () => {};

/** The properties panel on one element, with a canvas that only says what is selected. */
function Panel({ host, slug }: { readonly host: QualityHost; readonly slug: string }): ReactNode {
  const [element, setElement] = useState('Task_Verify');
  // One per element: the panel reads the selection again when the canvas is another.
  const modeler = useMemo(() => ({
    servicios: { selection: { get: () => [{ id: element, type: 'bpmn:Task', businessObject: { $type: 'bpmn:Task', id: element, name: element } }] }, elementRegistry: { filter: () => [] } },
    suscribir: () => () => {},
  }) as unknown as Modelador, [element]);
  return (
    <aside className="panel" style={{ width: 'min(320px, 100%)', flexBasis: '100%' }}>
      <label>Element <input aria-label="Element" value={element} onChange={(e) => setElement(e.target.value)} /></label>
      <PanelPropiedades key={element} modelador={modeler} pestana="documentacion" quality={{ ...cards(host), proceso: slug }} />
    </aside>
  );
}

function download(data: Uint8Array<ArrayBuffer>, name: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.lila-modeler+zip' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

declare global { interface Window { quality?: MemoryQualityHost } }

function Demo(): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [host, setHost] = useState<MemoryQualityHost | null>(null);
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [kept, setKept] = useState<LilaPreserved | null>(null);
  const [record, setRecord] = useState<QualityOpenRecord | null>(null);
  openRecord = setRecord;

  async function load(file: File): Promise<void> {
    const { document: project, preserved } = decodeLilaArchive(new Uint8Array(await file.arrayBuffer()));
    const first = processesOf(project)[0]!.slug;
    // The staged bytes go to a map and are lost with the page.
    const staged = new Map<string, Uint8Array>();
    const made: MemoryQualityHost = memoryQualityHost(project, versionFileReader(preserved), {
      files: browserFiles({
        // Nothing is saved here: the page stands for a store that would.
        savesStaged: true,
        limits: () => made.document,
        open: () => (entry, bytes) => { staged.set(entry, bytes); },
        entries: () => [...Object.entries(preserved.entries), ...staged].flatMap(([file, bytes]) => (file.startsWith('attachments/') ? [{ file, size: bytes.length }] : [])),
      }),
      today: query.get('today') ?? TODAY, showIds: query.has('ids'), onChange: redraw,
    });
    window.quality = made;
    setSlug(first);
    setKept(preserved);
    setRecord(null);
    setHost(made);
  }

  return (
    <main style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 16 }}>
      <input type="file" accept=".lila" aria-label="File" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); }} />
      {host !== null && <>
        <select aria-label="Process" value={slug} onChange={(e) => setSlug(e.target.value)}>
          {processesOf(host.document).map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
        </select>
        {Object.keys(SCREENS).map((name) => <button type="button" className="boton" key={name} onClick={() => setOpen(name)}>{name}</button>)}
        {open !== null && SCREENS[open]!(host, slug, () => setOpen(null), kept!)}
        {record !== null && <QualityRecordWindow host={host} record={record} onClose={() => setRecord(null)} onGoTo={(target) => console.log('go to', target)} />}
      </>}
    </main>
  );
}

createRoot(document.getElementById('demo')!).render(<StrictMode><Demo /></StrictMode>);
