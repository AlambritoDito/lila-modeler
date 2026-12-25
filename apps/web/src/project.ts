import { marcarExportador } from '@lila-modeler/engine/bpmn';
import type { ProcessIR } from '@lila-modeler/engine';
import { ARCHIVE_BYTES, compareVersionCards, decodeLilaArchive, deletedVersionFiles, encodeLila, isAttachmentEntry, processesOf, ProjectFormatError, readProjectDocument, VERSIONS_DIR } from '@lila-modeler/engine/project';
import type { LilaPreserved, MeasurementFile, ProcessDocument, QualityRecord, VersionCard } from '@lila-modeler/engine/project';
import type { ProjectErrorCode } from '@lila-modeler/engine/project';
import type { ProjectDocument, ProjectSessionStore, ProjectStore, ScenarioDocument } from './store/ProjectStore';
import { attachmentNames } from './avisoAdjuntos';
import { strings } from './i18n';

export function projectStore(store: ProjectStore): ProjectSessionStore | null {
  const candidate = store as Partial<ProjectSessionStore>;
  return typeof candidate.openProject === 'function' && typeof candidate.saveProject === 'function' && typeof candidate.createProject === 'function'
    ? candidate as ProjectSessionStore : null;
}
/**
 * Localized wrapper over the engine's structural validation (ADR-027). The rules themselves moved
 * to `@lila-modeler/engine/project` so that the `.lila` container, the desktop folder reader and this app
 * cannot disagree about what a project is; what stays here is the wording, keyed by the stable
 * `code` each failure carries instead of by its English message.
 */
const MENSAJES: Record<ProjectErrorCode, (S: ReturnType<typeof strings>) => string> = {
  'LILA-DOCUMENT': (S) => S.proyecto.errorDocumento,
  'LILA-PROBLEMS': (S) => S.proyecto.errorDiagnostico,
  'LILA-RUN': (S) => S.proyecto.errorCorrida,
  'LILA-RUN-INPUTS': (S) => S.proyecto.errorEntradasCorrida,
  'LILA-ZIP': (S) => S.proyecto.errorZip,
  'LILA-ARCHIVE-DAMAGED': (S) => S.proyecto.errorArchivoDanado,
  'LILA-NO-MANIFEST': (S) => S.proyecto.errorSinManifiesto,
  'LILA-MANIFEST': (S) => S.proyecto.errorManifiesto,
  'LILA-NO-MODEL': (S) => S.proyecto.errorSinModelo,
  'LILA-ENTRY-PATH': (S) => S.proyecto.errorEntrada,
  'LILA-ARCHIVE-LIMIT': (S) => S.proyecto.errorLimiteArchivo,
  'LILA-NAME-CLASH': (S) => S.proyecto.errorNombreDuplicado,
  'LILA-MAP-LIMIT': (S) => S.proyecto.errorLimiteMapa,
};

/**
 * `Record` and not `Partial<Record<…>>` on purpose: the map is the app's coverage of the engine's
 * codes, so a new one there has to fail the typecheck here instead of leaking the engine's English
 * message into a Spanish UI (finding 5 of the QA on #323).
 */
export function localizado(error: unknown): never {
  if (error instanceof ProjectFormatError) {
    const { proyecto } = strings();
    // Read, not written (RM-04 § 10.1): the file is intact, and the text of a refused save is not true of it.
    if (error.reason === 'inflated') throw new Error(proyecto.errorLimiteDescomprimido);
    throw new Error(error.damagedEntry === undefined ? MENSAJES[error.code](strings()) : proyecto.errorSumaArchivo(JSON.stringify(error.damagedEntry)));
  }
  throw error;
}

export function readProject(value: unknown): ProjectDocument {
  try {
    return readProjectDocument(value);
  } catch (error) {
    localizado(error);
  }
}

/**
 * What the last `.lila` read of each project kept beside its document (RM-01 § 1.4, #92): the
 * entries this build does not interpret and the bytes of its catalog objects, by project id. The
 * document is what reaches `localStorage`, and bytes cannot go there (owner decision 4 of #127), so
 * `encodeProject` writes them back on every save to a file and in the desktop recovery copy. In the
 * browser `BrowserStore` mirrors them in IndexedDB (#818, `keptStore.ts`) and, after a reload,
 * fills this map back through `cargarConservadas`; where IndexedDB is not available a reload loses
 * them, which is what `tomarAvisoRecuperacion` warns about.
 */
const conservadas = new Map<string, LilaPreserved>();

/** Of those entries, the ones that did not match their CRC-32 when read, with the bytes found. */
const danadas = new Map<string, ReadonlyMap<string, Uint8Array>>();

/** Projects read with kept entries whose warning has not been shown yet. */
const avisosPendientes = new Map<string, readonly string[]>();

/**
 * What a reload could not bring back of a project's kept entries (#818, for #819): the entry names
 * `kept.v1` lists that the byte store did not return, and how many object bytes it lacks. Nothing
 * missing is `{ entries: [], objects: 0 }`.
 */
export interface Faltantes {
  readonly entries: readonly string[];
  readonly objects: number;
}
const COMPLETAS: Faltantes = { entries: [], objects: 0 };

/** The pending read of a project's kept entries after a reload, by project id (#818). */
const cargas = new Map<string, Promise<Faltantes>>();

/**
 * After a reload (#818): `carga` reads back what IndexedDB kept for project `id` and what of it is
 * missing; `conservadas` is filled when it resolves, unless a `readLila` of that project came first.
 */
export function cargarConservadas(id: string, carga: Promise<{ readonly preserved: LilaPreserved | null; readonly faltan: Faltantes }>): void {
  const lista: Promise<Faltantes> = carga.then(({ preserved, faltan }) => {
    if (cargas.get(id) !== lista) return COMPLETAS;
    if (preserved !== null) conservadas.set(id, preserved);
    return faltan;
  }, () => COMPLETAS);
  cargas.set(id, lista);
}

/**
 * Resolves once `conservadas` holds what IndexedDB kept for `id`, with what a reload could not
 * bring back (nothing pending, or the project read again from its file: nothing missing). A save
 * awaits it before `encodeProject`, which stays synchronous for the desktop recovery copy; #819
 * asks before a Save that would lack something.
 */
export function conservadasListas(id: string): Promise<Faltantes> {
  return cargas.get(id) ?? Promise.resolve(COMPLETAS);
}

/**
 * #819: the user accepted saving `id` without what `conservadasListas` listed. Nothing is
 * missing any more, so the next save writes the byte store and `kept.v1` from memory.
 */
export function aceptarFaltantes(id: string): void {
  cargas.delete(id);
}

/** What `encodeProject` passes for `id`. */
export function conservadasDe(id: string): LilaPreserved | undefined {
  return conservadas.get(id);
}

export function danadasDe(id: string): ReadonlyMap<string, Uint8Array> {
  return danadas.get(id) ?? new Map();
}

/** What `encodeProject` passes for `id` from now on: a save changed its attachments (#940). */
export function fijarConservadas(id: string, preserved: LilaPreserved): void {
  if (Object.keys(preserved.entries).length > 0 || Object.keys(preserved.objects).length > 0) conservadas.set(id, preserved);
  else conservadas.delete(id);
}

/** What memory holds beside project `id`, to put it back when a file read over it does not open (#940). */
export function fotoConservadas(id: string): () => void {
  const mapas = [conservadas, danadas, cargas, avisosPendientes] as Map<string, unknown>[];
  const antes = mapas.map((mapa) => mapa.get(id));
  return () => mapas.forEach((mapa, i) => { if (antes[i] === undefined) mapa.delete(id); else mapa.set(id, antes[i]); });
}

/** Project `id` was left for another one: its bytes are not held for the rest of the session (#940). */
export function olvidarConservadas(id: string): void {
  conservadas.delete(id);
  danadas.delete(id);
  cargas.delete(id);
}

/**
 * The browser's byte store took the kept entries of `id` (#818): a reload will bring them back, so
 * the recovery warning is no longer true.
 */
export function sinAvisoRecuperacion(id: string): void {
  avisosPendientes.delete(id);
}

/**
 * Refuses a picked `.lila` of `ARCHIVE_BYTES` or more from its size, before its bytes are read
 * (RM-04 § 10.1): `readLila` takes bytes, so the readers of a `File` call this first.
 */
export function assertReadableSize(file: Blob): void {
  if (file.size >= ARCHIVE_BYTES) throw new Error(strings().proyecto.errorLimiteArchivo);
}

/**
 * `decodeLila` with the same localized wording as `readProject` — the only way this app should
 * open a `.lila`. Calling `decodeLila` straight from a store bypasses the catalog and shows the
 * engine's English text. It also keeps what the archive held beside the document, for
 * `encodeProject`.
 */
export function readLila(bytes: Uint8Array): ProjectDocument {
  let leido: ReturnType<typeof decodeLilaArchive>;
  try {
    leido = decodeLilaArchive(bytes);
  } catch (error) {
    localizado(error);
  }
  const { document, preserved, damaged } = leido;
  cargas.delete(document.id);
  const nombres = Object.keys(preserved.entries);
  fijarConservadas(document.id, preserved);
  if (damaged === undefined) danadas.delete(document.id);
  else danadas.set(document.id, new Map(damaged.map((nombre) => [nombre, preserved.entries[nombre]!])));
  if (nombres.length > 0) avisosPendientes.set(document.id, nombres);
  else avisosPendientes.delete(document.id);
  return document;
}

/**
 * #1234: `readLila` of the desktop's recovery copy. The frozen files it holds are those no save had
 * written: they go back to `versionContents`, for the first save to write them, and are not kept
 * entries. `cards` are those of the source that the copy lacks, loaded again (RM-09 § 2.5).
 */
export function readRecovery(bytes: Uint8Array, cards: readonly VersionCard[] = []): ProjectDocument {
  const document = readLila(bytes);
  const previo = conservadas.get(document.id);
  const entries: Record<string, Uint8Array> = Object.assign(Object.create(null), previo?.entries);
  // Byte for byte: a byte-order mark stays in the text.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const contents: [string, NonNullable<ProjectDocument['versionContents']>[string]][] = [];
  for (const card of document.versions ?? []) {
    const paths = card.files.map(({ name }) => `${VERSIONS_DIR}/${card.id}/${name}`);
    if (!paths.every((path) => Object.hasOwn(entries, path))) continue;
    const [model, ...scenarios] = paths.map((path) => decoder.decode(entries[path]));
    // `fromEntries`: a version may be called `constructor`.
    contents.push([card.id, { model: model!, scenarios: Object.fromEntries(scenarios.map((text, at) => [card.files[at + 1]!.name, text])) }]);
    for (const path of paths) delete entries[path];
  }
  if (contents.length > 0) conservadas.set(document.id, { ...previo!, entries });
  const versions = [...(document.versions ?? []), ...cards].sort(compareVersionCards);
  return {
    ...document,
    ...(cards.length > 0 ? { versions } : {}),
    ...(contents.length > 0 ? { versionContents: Object.fromEntries(contents) } : {}),
  };
}

/**
 * `encodeLila` with what the last `readLila` of the same project kept beside it: what every save
 * to a file and the desktop autosave write, so an entry this version does not interpret survives
 * them byte for byte. A browser save passes `preserved` with its attachments settled (#940).
 */
export function encodeProject(
  doc: ProjectDocument,
  preserved: LilaPreserved | null = conservadas.get(doc.id) ?? null,
  onKept?: (name: string, source: string) => void,
): Uint8Array<ArrayBuffer> {
  try {
    return encodeLila(doc, preserved, onKept);
  } catch (error) {
    localizado(error);
  }
}

/**
 * #1233: `datos`, the archive just written for `doc`, becomes what memory keeps when the save added
 * the frozen files of a new version or left out those of a deleted one (RM-09 §§ 2.5, 3.3). The
 * engine's writer already applied both rules; without versions nothing changes.
 */
export function conservarEscrito(doc: ProjectDocument, datos: Uint8Array): void {
  const previo = conservadas.get(doc.id);
  if (doc.versionContents === undefined && (previo === undefined || deletedVersionFiles(doc, Object.entries(previo.objects)).size === 0)) return;
  fijarConservadas(doc.id, decodeLilaArchive(datos).preserved);
}

/**
 * The warning that automatic recovery in the browser will not include the entries the file of `doc`
 * kept (owner decision 4 of #127), or `null`. Once per read: it is taken, not peeked.
 */
export function tomarAvisoRecuperacion(doc: ProjectDocument): string | null {
  const nombres = avisosPendientes.get(doc.id);
  if (nombres === undefined) return null;
  avisosPendientes.delete(doc.id);
  return avisoRecuperacion(nombres, doc);
}

/** That warning, for `nombres`; `null` when there is nothing to say. An attachment no document names is nobody's file: left out. */
export function avisoRecuperacion(nombres: readonly string[], doc: Pick<ProjectDocument, 'catalog'> = {}): string | null {
  const nombreDe = attachmentNames(doc);
  const lista = nombres.map((nombre) => (isAttachmentEntry(nombre) ? nombreDe(nombre) : nombre)).filter((nombre) => nombre !== null);
  if (lista.length === 0) return null;
  return strings().app.avisoEntradasSinRecuperacion(lista.length > 3 ? `${lista.slice(0, 3).join(', ')}, …` : lista.join(', '));
}

/**
 * Parameters a start event or a task gets when nobody has configured it yet (times in seconds):
 * 20 arrivals one minute apart, one minute of work. Used by the default scenarios and, since #420, for each start or task
 * drawn on the canvas, so a process built from «New» runs with numbers and not with zeros.
 */
export function defaultElement(type: 'start' | 'task'): Record<string, unknown> {
  return type === 'start'
    ? { triggerCount: 20, interTriggerTimer: { type: 'constant', value: 60 } }
    : { processingTime: { type: 'constant', value: 60 } };
}

export function defaultScenarios(ir: ProcessIR): Record<string, ScenarioDocument> {
  const S = strings();
  const elements: Record<string, unknown> = {};
  for (const [id, node] of Object.entries(ir.nodes)) {
    if (node.type === 'start' || node.type === 'task') elements[id] = defaultElement(node.type);
  }
  return {
    'as-is.scenario.json': { version: 1, name: S.proyecto.escenarioAsIs, model: 'model.bpmn', run: { start: '2026-09-07T08:00:00Z', duration: 3600, warmup: 0, replications: 3, seed: 42, baseTimeUnit: 'min', currency: 'MXN' }, elements },
    'to-be.scenario.json': { version: 1, name: S.proyecto.escenarioToBe, extends: 'as-is.scenario.json' },
  };
}
/**
 * Documento «New process» (#409): un `bpmn:process` sin figuras, con DI vacío pero enlazado al
 * proceso; ids distintos en cada proyecto. Antes de #409 esta función sembraba inicio → tarea →
 * fin (ver `seedModelXml`); ahora arranca de verdad en blanco, como dice la pista de la bienvenida
 * («⌘N · creates an empty .bpmn»).
 */
export function newModelXml(nombre?: string): string {
  const S = strings();
  const suffix = crypto.randomUUID().replaceAll('-', '');
  const p = `Process_${suffix}`;
  // #498: a process added with the canvas «+» carries the name the user typed.
  const nombreXml = (nombre ?? S.proyecto.procesoNuevo).replace(/[&<>"]/g, (c) => `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' } as const)[c as '&']};`);
  return marcarExportador(`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_${suffix}" targetNamespace="https://lila-modeler.org/bpmn">
<bpmn:process id="${p}" name="${nombreXml}" isExecutable="false"/>
<bpmndi:BPMNDiagram id="Diagram_${suffix}"><bpmndi:BPMNPlane id="Plane_${suffix}" bpmnElement="${p}"/></bpmndi:BPMNDiagram></bpmn:definitions>`);
}

/**
 * Documento inicio → tarea → fin con DI; ids distintos en cada proyecto. Es el `newModelXml` de
 * antes de #409, conservado solo como fixture de pruebas (`App.test.tsx` reescribe su tarea a
 * `Task_Preparar`): la app ya no lo usa para «Nuevo».
 */
export function seedModelXml(): string {
  const S = strings();
  const suffix = crypto.randomUUID().replaceAll('-', '');
  const p = `Process_${suffix}`, a = `Start_${suffix}`, b = `Task_${suffix}`, c = `End_${suffix}`, f = `Flow_A_${suffix}`, g = `Flow_B_${suffix}`;
  return marcarExportador(`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_${suffix}" targetNamespace="https://lila-modeler.org/bpmn">
<bpmn:process id="${p}" name="${S.proyecto.procesoNuevo}" isExecutable="false">
<bpmn:startEvent id="${a}" name="${S.proyecto.inicio}"><bpmn:outgoing>${f}</bpmn:outgoing></bpmn:startEvent>
<bpmn:task id="${b}" name="${S.proyecto.actividad}"><bpmn:incoming>${f}</bpmn:incoming><bpmn:outgoing>${g}</bpmn:outgoing></bpmn:task>
<bpmn:endEvent id="${c}" name="${S.proyecto.fin}"><bpmn:incoming>${g}</bpmn:incoming></bpmn:endEvent>
<bpmn:sequenceFlow id="${f}" sourceRef="${a}" targetRef="${b}"/><bpmn:sequenceFlow id="${g}" sourceRef="${b}" targetRef="${c}"/>
</bpmn:process><bpmndi:BPMNDiagram id="Diagram_${suffix}"><bpmndi:BPMNPlane id="Plane_${suffix}" bpmnElement="${p}">
<bpmndi:BPMNShape id="ShapeA_${suffix}" bpmnElement="${a}"><dc:Bounds x="160" y="180" width="36" height="36"/></bpmndi:BPMNShape>
<bpmndi:BPMNShape id="ShapeB_${suffix}" bpmnElement="${b}"><dc:Bounds x="260" y="158" width="100" height="80"/></bpmndi:BPMNShape>
<bpmndi:BPMNShape id="ShapeC_${suffix}" bpmnElement="${c}"><dc:Bounds x="430" y="180" width="36" height="36"/></bpmndi:BPMNShape>
<bpmndi:BPMNEdge id="EdgeA_${suffix}" bpmnElement="${f}"><di:waypoint x="196" y="198"/><di:waypoint x="260" y="198"/></bpmndi:BPMNEdge>
<bpmndi:BPMNEdge id="EdgeB_${suffix}" bpmnElement="${g}"><di:waypoint x="360" y="198"/><di:waypoint x="430" y="198"/></bpmndi:BPMNEdge>
</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`);
}
/** What the change token (#498) reads from each process. */
export interface ProcessTokenPart {
  readonly slug: string;
  readonly name: string;
  readonly revision: number;
  readonly scenarioRevisions: Readonly<Record<string, number>>;
  readonly runIds: readonly string[];
}

/**
 * The change token of a project: every process in order, so adding, renaming, deleting or editing
 * any of them — not only the one on the canvas — marks it dirty, and switching tabs does not. One
 * process alone also counts with its slug and name (#1033): it may not be the one in the file. The
 * loose-diagram save parses it (`App.tsx`).
 */
export function repositoryToken(id: string, processes: readonly ProcessTokenPart[]): string {
  return JSON.stringify([id, processes.map((p) => [p.slug, p.name, p.revision, p.scenarioRevisions, p.runIds])]);
}

export function tokenPart(process: ProcessDocument): ProcessTokenPart {
  return { slug: process.slug, name: process.name, revision: process.model.revision, scenarioRevisions: process.scenarioRevisions, runIds: process.runs.map((r) => r.id) };
}

/** The change token of a whole document, as opened. */
export function documentToken(doc: ProjectDocument): string {
  return repositoryToken(doc.id, processesOf(doc).map(tokenPart));
}

/**
 * The catalog part of a document's change state (#93): its version 3 mark and its catalog objects.
 * The change token reads processes only, so the app compares this one beside it to tell that a
 * catalog object was created, adopted or undone since the last save.
 */
export function catalogToken(doc: Pick<ProjectDocument, 'formatVersion' | 'catalog'>): string {
  return JSON.stringify([doc.formatVersion ?? null, doc.catalog ?? null]);
}

/**
 * The maps part of a document's change state (#793), compared beside `catalogToken`: each map's id
 * and revision. Every map operation (`map-ops.ts`) gives a map it changes `revision + 1`, so a map
 * created, renamed, deleted or detached changes this token; reading ids and revisions only keeps it
 * cheap on every render whatever the maps hold.
 */
export function mapsToken(doc: Pick<ProjectDocument, 'maps'>): string {
  return JSON.stringify((doc.maps ?? []).map((m) => [m.id, m.revision]));
}

const measurementSerials = new WeakMap<MeasurementFile, number>();
let lastMeasurementSerial = 0;
/**
 * The KPI measurements part of a document's change state (#959): each file's KPI id and the object
 * that holds it. A measurement file has no revision (RM-05 § 2.2) and may hold thousands of lines, so
 * nothing is read: a change stores a new object, and an undo the very object of before.
 */
export function measurementsToken(doc: Pick<ProjectDocument, 'measurements'>): string {
  return (doc.measurements ?? []).map((file) => {
    const serial = measurementSerials.get(file) ?? ++lastMeasurementSerial;
    measurementSerials.set(file, serial);
    return `|${file.id}:${serial}`;
  }).join('');
}

const versionSerials = new WeakMap<VersionCard, number>();
let lastVersionSerial = 0;
/**
 * The saved versions' part of a document's change state (#1233): each card's id and the object that
 * holds it. A card has no revision, and every operation that changes one stores a new object.
 */
export function versionsToken(doc: Pick<ProjectDocument, 'versions'>): string {
  return (doc.versions ?? []).map((card) => {
    const serial = versionSerials.get(card) ?? ++lastVersionSerial;
    versionSerials.set(card, serial);
    return `^${card.id}:${serial}`;
  }).join('');
}

const qualitySerials = new WeakMap<object, number>();
let lastQualitySerial = 0;
function qualitySerial(value: object): number {
  const serial = qualitySerials.get(value) ?? ++lastQualitySerial;
  qualitySerials.set(value, serial);
  return serial;
}
/** By list: the token of 5,000 records is built once per change, not on every render. */
const recordListTokens = new WeakMap<readonly QualityRecord[], string>();
/**
 * The quality part of a document's change state (RM-10, #1300): the content of the switch, which is
 * a few fields, so that off and on again is as saved; and the object of each record. A record has no
 * revision (§ 2.2), so nothing of it is read: a change stores a new object, and an undo the very
 * object of before.
 */
export function qualityToken(doc: Pick<ProjectDocument, 'quality' | 'qualityRecords'>): string {
  const { quality, qualityRecords: records } = doc;
  if (quality === undefined && records === undefined) return '';
  let list = records === undefined ? '' : recordListTokens.get(records);
  if (list === undefined) recordListTokens.set(records!, list = records!.map(qualitySerial).join(','));
  return `q${quality === undefined ? '' : JSON.stringify(quality)}:${list}`;
}

/** The one model file of a project folder or `.lila`. */
export const MODELO_PROYECTO = 'model.bpmn';

/** `scenarios` with every `model` that named `suelto` naming the project's `model.bpmn` instead (#613). */
export function escenariosDelProyecto(scenarios: Readonly<Record<string, ScenarioDocument>>, suelto: string): Record<string, ScenarioDocument> {
  return Object.fromEntries(Object.entries(scenarios).map(([nombre, s]) => [nombre, s['model'] === suelto ? { ...s, model: MODELO_PROYECTO } : s]));
}

/**
 * A process of a loose diagram saved as a project (#613): its model is the project's `model.bpmn`
 * from then on, the name the manifest gives it, and its scenarios that named the loose file (a
 * CLI-style folder, `"model": "ventas.bpmn"`) name `model.bpmn`, or the project would not run once
 * reopened. A process already named `model.bpmn` comes back as it is.
 */
export function procesoDelProyecto<T extends Pick<ProcessDocument, 'model' | 'scenarios'>>(p: T): T {
  if (p.model.name === MODELO_PROYECTO) return p;
  return { ...p, model: { ...p.model, name: MODELO_PROYECTO }, scenarios: escenariosDelProyecto(p.scenarios, p.model.name) };
}

/** `doc`, a loose diagram (and the processes it grew), as the project «Save As» writes (#613). */
export function proyectoDeSuelto(doc: ProjectDocument): ProjectDocument {
  const top = procesoDelProyecto(doc);
  return doc.processes === undefined ? top : { ...top, processes: doc.processes.map(procesoDelProyecto) };
}
