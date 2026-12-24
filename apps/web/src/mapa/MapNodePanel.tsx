/**
 * #795: the map node panel (RM-02 § 2.2, § 2.3, § 2.6, § 8.2, § 15.1), in the right panel while a
 * map is on the canvas (`App.tsx`; the BPMN `PropertiesPanel.tsx` stays the process canvas's).
 *
 * - **One node selected:** its name; for a process box **Opens** (nothing, a process, a map: always
 *   an id, § 2.3) and, for a target that resolves to nothing, what is missing with *Pick another*
 *   and *Detach* (§ 8.2: only when asked); the colour (`MAP_PALETTE`, § 2.6) of a group or process;
 *   the category of a group. An object box (RM-07 § 3): its name, what it shows (`CampoObjeto.tsx`)
 *   and its colour, then what relates to it (`RelacionesDeCaja.tsx`).
 *   An unknown colour token or category is shown and kept until changed.
 * - **Nothing selected:** the map's name and description (`onMapa`) and its problems (`lintMaps`),
 *   each selecting its item on the canvas.
 * - **Several selected:** how many, and no fields. **A link:** a line saying so.
 *
 * Every node change is one undoable `mapa.nodo` command of the canvas (`onNodo`,
 * `MapCanvasHandle.cambiarNodo`). A value equal to the stored one writes nothing. Text fields keep
 * a draft and commit it on blur or Enter (Esc drops it), so one typed name is one undo step.
 *
 * What is derived from the whole document (the map index, the lint, the process and map lists) is
 * computed once per document object (`derivados`), not on every selection change.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  lintMaps, MAP_KINDS, MAP_PALETTE, mapGeometry, mapIndex, processesOf, resolveMapTarget, shownName, withMapKind,
  type MapColorToken, type MapDocument, type MapIndex, type MapNode, type MapTarget, type MapUse, type MapWarning, type ProcessDocument, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { COLORES } from '../colores';
import { marcarBorradorDeMapa } from '../edicionEnCurso';
import { useLocale, useStrings } from '../i18n';
import { mapasEnOrden } from '../MapView';
import { mapasQueCierranCiclo } from './cyclePicker';
import { AvisosRelaciones } from './AvisosRelaciones';
import { CampoObjeto } from './CampoObjeto';
import { NumerosDelObjeto } from './NumerosDelObjeto';
import { RelacionesDeCaja, type AccionesDeCaja } from './RelacionesDeCaja';
import type { RelacionesDelMapa } from './useIndiceDeUsos';
import { nombreDeClase, type DestinoObjeto } from './objetos';

/** The palette tokens in RM-02 § 2.6 order (`blue` … `grey`), the same order as `COLORES`. */
export const TOKENS = Object.keys(MAP_PALETTE) as MapColorToken[];
const CATEGORIAS = ['management', 'core', 'support'] as const;

interface Derivados {
  indice?: MapIndex;
  procesos?: readonly ProcessDocument[];
  mapas?: readonly MapDocument[];
  avisos?: Map<string, readonly MapWarning[]>;
}
/** What the panel derives from a document, by document object (see the module comment). */
const cache = new WeakMap<ProjectDocument, Derivados>();
function derivados(documento: ProjectDocument): Derivados {
  let d = cache.get(documento);
  if (d === undefined) { d = {}; cache.set(documento, d); }
  return d;
}
/** `mapIndex(doc)` once per document object (#796 reuses it: the outline, «On maps», «Open the map»). */
export const indiceDe = (doc: ProjectDocument): MapIndex => (derivados(doc).indice ??= mapIndex(doc));

/**
 * #793: map uses as the confirmations and «On maps» (#796) list them: `<map name> › <node shown
 * name>` (RM-02 § 2.2), in the order given; the bare node id when its map or node is not drawn.
 */
export function etiquetasDeUsos(doc: ProjectDocument, usos: readonly MapUse[]): string[] {
  const mapas = new Map((doc.maps ?? []).map((m) => [m.id, m]));
  const nodos = new Map<string, ReturnType<typeof mapGeometry>['nodes']>();
  return usos.map((uso) => {
    const mapa = mapas.get(uso.map);
    if (mapa === undefined) return uso.node;
    let deMapa = nodos.get(mapa.id);
    if (deMapa === undefined) { deMapa = mapGeometry(mapa).nodes; nodos.set(mapa.id, deMapa); }
    const nodo = deMapa.get(uso.node);
    return `${mapa.name} › ${nodo === undefined ? uso.node : shownName(doc, nodo).name}`;
  });
}
const procesosDe = (doc: ProjectDocument): readonly ProcessDocument[] => (derivados(doc).procesos ??= processesOf(doc));
const mapasDe = (doc: ProjectDocument): readonly MapDocument[] => (derivados(doc).mapas ??= mapasEnOrden(doc.maps));
function avisosDe(doc: ProjectDocument, locale: 'en' | 'es'): readonly MapWarning[] {
  const d = derivados(doc);
  d.avisos ??= new Map();
  let avisos = d.avisos.get(locale);
  if (avisos === undefined) { avisos = lintMaps(doc, { locale }); d.avisos.set(locale, avisos); }
  return avisos;
}

type Campo = 'name' | 'color' | 'category' | 'target';
const mismoDestino = (a: MapTarget | undefined, b: MapTarget | undefined): boolean => a === b || (a !== undefined && b !== undefined
  && ('process' in a ? 'process' in b && a.process === b.process
    : 'map' in a ? 'map' in b && a.map === b.map : 'object' in b && a.type === b.type && a.object === b.object));

/** `nodo` with `campo` set to `valor`, or without it (`undefined`); the same object when nothing changes. */
export function conCampo<K extends Campo>(nodo: MapNode, campo: K, valor: MapNode[K] | undefined): MapNode {
  if (valor === undefined) {
    if (!Object.hasOwn(nodo, campo)) return nodo;
    const copia: Record<string, unknown> = { ...nodo };
    delete copia[campo];
    return copia as unknown as MapNode;
  }
  if (campo === 'target' ? mismoDestino(nodo.target, valor as MapTarget) : nodo[campo] === valor) return nodo;
  return { ...nodo, [campo]: valor };
}

const sinNombre = (nodo: MapNode): boolean => nodo.name === undefined || nodo.name.trim() === '';

/**
 * A resolved node without a target (*Nothing*): the target's current name becomes its own `name`
 * when it has none, so the box stays readable (as § 7.3's detach). An unresolved one keeps what it
 * has and gets no invented name (§ 8.2).
 */
export function sinDestino(documento: ProjectDocument, nodo: MapNode): MapNode {
  if (nodo.target === undefined) return nodo;
  const destino = resolveMapTarget(documento, nodo.target);
  const suelto = conCampo(nodo, 'target', undefined);
  return destino.resolved && sinNombre(nodo) ? { ...suelto, name: destino.name! } : suelto;
}

export interface MapNodePanelProps extends AccionesDeCaja {
  /** The repository with the processes under their tab names and the maps as stored now (`documentoConProcesos`). */
  documento: ProjectDocument;
  /** The map on the canvas, as the canvas last handed it up. */
  mapa: MapDocument;
  /** The map ids of the selected nodes and links. */
  seleccion: readonly string[];
  /** Applies `cambio` to the node `id` as one canvas command (`MapCanvasHandle.cambiarNodo`). */
  onNodo(id: string, cambio: (nodo: MapNode) => MapNode): boolean;
  /** Selects the node or link `id` on the canvas (`MapCanvasHandle.seleccionar`). */
  onSeleccionar(id: string): boolean;
  /** The map with a new name or description, to store (`App.tsx`). */
  onMapa(mapa: MapDocument): void;
  /** #1165: the map with another kind, to store; without it the panel has no kind field. */
  onTipo?: ((mapa: MapDocument) => void) | undefined;
  /** #1165: «Open» of an object box: the card of its object; without it there is no button. */
  onObjeto?: ((destino: DestinoObjeto) => void) | undefined;
  /** #1167: the relations and numbers of the map (`useIndiceDeUsos`). */
  relaciones?: RelacionesDelMapa | undefined;
}

export function MapNodePanel({ documento, mapa, seleccion, onNodo, onSeleccionar, onMapa, onTipo, onObjeto, relaciones, ...acciones }: MapNodePanelProps): React.JSX.Element {
  const S = useStrings();
  const P = S.mapas.panel;
  const geometria = useMemo(() => mapGeometry(mapa), [mapa]);
  const nodos = useMemo(() => [...geometria.nodes.values()], [geometria]);
  const [aviso, setAviso] = useState<string | null>(null);
  // A notice is about the item it was given for: another selection drops it.
  // A node added or taken away (an undo that made room) makes a refusal stale too.
  const clave = `${mapa.id}\n${nodos.length}\n${seleccion.join('\n')}`;
  const [claveAviso, setClaveAviso] = useState(clave);
  if (claveAviso !== clave) { setClaveAviso(clave); setAviso(null); }
  const [unico, ...otros] = seleccion;
  const nodo = unico !== undefined && otros.length === 0 ? geometria.nodes.get(unico) : undefined;

  let cuerpo: React.JSX.Element;
  if (seleccion.length > 1) cuerpo = <p className="propiedades-vacio-pista">{P.variosSeleccionados(seleccion.length)}</p>;
  else if (nodo !== undefined) {
    cuerpo = <PanelNodo key={nodo.id} documento={documento} mapa={mapa} nodo={nodo} avisar={setAviso} onObjeto={onObjeto} relaciones={relaciones} acciones={acciones} nodos={nodos}
      aplicar={(cambio) => {
        let cambia = false;
        const hecho = onNodo(nodo.id, (n) => { const r = cambio(n); cambia = r !== n; return r; });
        setAviso(!hecho && cambia ? P.noCabe : null);
        return hecho || !cambia;
      }} />;
  } else if (unico !== undefined && geometria.links.some(({ link }) => link.id === unico)) {
    cuerpo = <p className="propiedades-vacio-pista">{P.enlaceSeleccionado}</p>;
  } else cuerpo = <PanelMapa key={mapa.id} documento={documento} mapa={mapa} geometria={geometria} avisar={setAviso} onMapa={onMapa} onTipo={onTipo} onSeleccionar={onSeleccionar} />;

  return (
    <section className="panel-mapa" aria-label={P.region}>
      {cuerpo}
      <AvisosRelaciones de={relaciones} />
      {aviso !== null && <p role="status" className="error panel-mapa-aviso">{aviso}</p>}
    </section>
  );
}

/**
 * A text field that commits once: a draft while typing, written on blur or Enter (`confirmar`; a
 * refusal puts the stored value back), dropped with Esc. The stored value replaces the draft when
 * it changes (an undo, another node).
 */
function CampoTexto({ etiqueta, valor, placeholder, multilinea, confirmar }: {
  etiqueta: string;
  valor: string;
  placeholder?: string | undefined;
  /**
   * Absent: one line (an input). `'nombre'`: a node's name, which may hold line breaks (RM-02
   * § 2.2) — Enter commits, Shift+Enter adds a line break, as the in-place editor (#808).
   * `'texto'`: free text — Enter adds a line break, blur commits.
   */
  multilinea?: 'nombre' | 'texto' | undefined;
  confirmar(texto: string): boolean;
}): React.JSX.Element {
  const [borrador, setBorrador] = useState(valor);
  const [previo, setPrevio] = useState(valor);
  if (previo !== valor) { setPrevio(valor); setBorrador(valor); }
  // A draft not written yet makes the project unsaved, as a name typed on the canvas (#1046).
  const [campo] = useState(() => ({}));
  useEffect(() => marcarBorradorDeMapa(campo, borrador !== valor), [campo, borrador, valor]);
  useEffect(() => () => marcarBorradorDeMapa(campo, false), [campo]);
  const fijar = (): void => { if (borrador !== valor && !confirmar(borrador)) setBorrador(valor); };
  const teclas = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') { e.stopPropagation(); setBorrador(valor); }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing && (multilinea === undefined || (multilinea === 'nombre' && !e.shiftKey))) { e.preventDefault(); fijar(); }
  };
  const props = { value: borrador, placeholder, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setBorrador(e.target.value), onBlur: fijar, onKeyDown: teclas };
  return (
    <label className="campo">
      <span>{etiqueta}</span>
      {multilinea === undefined ? <input type="text" {...props} /> : <textarea rows={multilinea === 'nombre' ? 2 : 3} {...props} />}
    </label>
  );
}

function PanelMapa({ documento, mapa, geometria, avisar, onMapa, onTipo, onSeleccionar }: {
  documento: ProjectDocument;
  mapa: MapDocument;
  geometria: ReturnType<typeof mapGeometry>;
  avisar(aviso: string | null): void;
  onMapa(mapa: MapDocument): void;
  onTipo?: ((mapa: MapDocument) => void) | undefined;
  onSeleccionar(id: string): boolean;
}): React.JSX.Element {
  const S = useStrings();
  const P = S.mapas.panel;
  const locale = useLocale();
  const problemas = avisosDe(documento, locale).filter((w) => w.map === mapa.id);
  return (
    <div className="campos">
      <h2 className="propiedades-vacio-titulo">{P.tituloMapa}</h2>
      <CampoTexto etiqueta={P.nombreMapa} valor={mapa.name} confirmar={(texto) => {
        if (texto.trim() === '') { avisar(P.nombreMapaObligatorio); return false; }
        avisar(null);
        // Trimmed, as #793's rename stores it; the same name trimmed writes nothing.
        if (texto.trim() === mapa.name) return false;
        onMapa({ ...mapa, name: texto.trim() });
        return true;
      }} />
      <CampoTexto etiqueta={P.descripcion} valor={mapa.description ?? ''} multilinea="texto" confirmar={(texto) => {
        avisar(null);
        if (texto === '') { const { description: _d, ...resto } = mapa; onMapa(resto); }
        else onMapa({ ...mapa, description: texto });
        return true;
      }} />
      {onTipo !== undefined && (
        <label className="campo">
          <span>{S.mapas.tipo}</span>
          {/* A kind this build does not know is shown, in quotes, and kept until another is chosen (RM-07 § 2). */}
          <select value={mapa.kind ?? ''} onChange={(e) => { avisar(null); onTipo(withMapKind(mapa, e.target.value === '' ? undefined : e.target.value)); }}>
            <option value="">{S.mapas.tipoProcesos}</option>
            {Object.entries(MAP_KINDS).map(([token, fila]) => <option key={token} value={token}>{fila.names[locale]}</option>)}
            {mapa.kind !== undefined && !Object.hasOwn(MAP_KINDS, mapa.kind) && <option value={mapa.kind} disabled>{nombreDeClase(S, locale, mapa.kind)}</option>}
          </select>
        </label>
      )}
      <section className="grupo panel-mapa-problemas" aria-labelledby="panel-mapa-problemas">
        <h3 id="panel-mapa-problemas">{P.problemas}</h3>
        {problemas.length === 0 ? <p className="vacio">{P.sinProblemas}</p> : (
          <ul>
            {problemas.map((w, i) => {
              const id = w.node ?? w.link;
              // `W-MAPA-ELEMENTO` and `W-MAPA-ENLACE` are about items that are not drawn (§ 8.2).
              const dibujado = id !== undefined && w.code !== 'W-MAPA-ELEMENTO' && w.code !== 'W-MAPA-ENLACE'
                && (w.node !== undefined ? geometria.nodes.has(id) : geometria.links.some(({ link }) => link.id === id));
              return (
                <li key={i}>
                  <span className="mono">{w.code}</span> {w.message}
                  {dibujado
                    ? <button type="button" className="boton" aria-label={P.seleccionarItem(id)} onClick={() => onSeleccionar(id)}>{P.seleccionar}</button>
                    : <small className="panel-mapa-nota">{P.noDibujado}</small>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function PanelNodo({ documento, mapa, nodo, nodos, aplicar, avisar, onObjeto, relaciones, acciones }: {
  documento: ProjectDocument;
  mapa: MapDocument;
  nodo: MapNode;
  nodos: readonly MapNode[];
  aplicar(cambio: (nodo: MapNode) => MapNode): boolean;
  avisar(aviso: string | null): void;
  onObjeto?: ((destino: DestinoObjeto) => void) | undefined;
  relaciones?: RelacionesDelMapa | undefined;
  acciones: AccionesDeCaja;
}): React.JSX.Element {
  const S = useStrings();
  const P = S.mapas.panel;
  const destino = (nodo.kind === 'process' || nodo.kind === 'object') && nodo.target !== undefined ? resolveMapTarget(documento, nodo.target) : undefined;
  const placeholder = destino === undefined ? undefined : destino.resolved ? destino.name : destino.id;
  return (
    <div className="campos">
      <h2 className="propiedades-vacio-titulo">{S.mapas.modelado[nodo.kind === 'group' ? 'grupo' : nodo.kind === 'process' ? 'proceso' : nodo.kind === 'object' ? 'objeto' : 'etiqueta']}</h2>
      <CampoTexto etiqueta={P.nombre} valor={nodo.name ?? ''} placeholder={placeholder} multilinea="nombre" confirmar={(texto) => {
        const vacio = texto.trim() === '';
        if (vacio && nodo.kind === 'label') { avisar(P.nombreObligatorio); return false; }
        // Empty: no `name` of its own (a targeted box shows its target's, § 2.2).
        return aplicar((n) => conCampo(n, 'name', vacio ? undefined : texto));
      }} />
      {nodo.kind === 'process' && <CampoDestino documento={documento} mapa={mapa} nodo={nodo} aplicar={aplicar} />}
      {nodo.kind === 'object' && <CampoObjeto documento={documento} mapa={mapa} nodo={nodo} aplicar={aplicar} onObjeto={onObjeto} />}
      {nodo.kind === 'object' && <NumerosDelObjeto destino={destino} de={relaciones} />}
      {nodo.kind !== 'label' && <CampoColor nodo={nodo} aplicar={aplicar} />}
      {nodo.kind === 'group' && <CampoCategoria nodo={nodo} aplicar={aplicar} />}
      {nodo.kind === 'object' && <RelacionesDeCaja documento={documento} mapa={mapa} nodos={nodos} destino={destino} relaciones={relaciones} avisar={avisar} {...acciones} />}
    </div>
  );
}

/** «Opens» (RM-02 § 2.3): nothing, a process in project order, or another map by name then id that closes no cycle. */
function CampoDestino({ documento, mapa, nodo, aplicar }: {
  documento: ProjectDocument;
  mapa: MapDocument;
  nodo: MapNode;
  aplicar(cambio: (nodo: MapNode) => MapNode): boolean;
}): React.JSX.Element {
  const P = useStrings().mapas.panel;
  const select = useRef<HTMLSelectElement>(null);
  const procesos = procesosDe(documento);
  const excluidos = mapasQueCierranCiclo(indiceDe(documento), mapa.id);
  const otros = mapasDe(documento).filter((m) => m.id !== mapa.id);
  const mapas = otros.filter((m) => !excluidos.has(m.id));
  const destino = nodo.target === undefined ? undefined : resolveMapTarget(documento, nodo.target);
  let valor = '';
  if (destino !== undefined) {
    const i = destino.kind === 'process' ? procesos.findIndex((p) => p.id === destino.id) : mapas.findIndex((m) => m.id === destino.id);
    valor = destino.resolved && i >= 0 ? `${destino.kind === 'process' ? 'p' : 'm'}${i}` : 'actual';
  }
  const ausente = destino !== undefined && !destino.resolved ? (destino.kind === 'process' ? P.procesoAusente(destino.id) : P.mapaAusente(destino.id)) : undefined;
  const idAviso = `panel-mapa-ausente-${nodo.id}`;
  const idNota = `panel-mapa-nota-${nodo.id}`;
  const conNota = mapas.length < otros.length;
  const descrito = [...(ausente !== undefined ? [idAviso] : []), ...(conNota ? [idNota] : [])].join(' ');
  return (
    <>
      <label className="campo">
        <span>{P.abre}</span>
        <select ref={select} value={valor} aria-invalid={ausente !== undefined} {...(descrito !== '' ? { 'aria-describedby': descrito } : {})}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') { aplicar((n) => sinDestino(documento, n)); return; }
            const id = v.startsWith('p') ? procesos[Number(v.slice(1))]?.id : v.startsWith('m') ? mapas[Number(v.slice(1))]?.id : undefined;
            if (id === undefined) return;
            aplicar((n) => conCampo(n, 'target', v.startsWith('p') ? { process: id } : { map: id }));
          }}>
          <option value="">{P.nada}</option>
          {valor === 'actual' && <option value="actual" disabled>{ausente ?? destino?.name ?? destino?.id}</option>}
          {procesos.length > 0 && (
            <optgroup label={P.procesos}>
              {procesos.map((p, i) => <option key={i} value={`p${i}`} disabled={p.id === undefined}>{p.name}</option>)}
            </optgroup>
          )}
          {mapas.length > 0 && (
            <optgroup label={P.mapas}>
              {mapas.map((m, i) => <option key={m.id} value={`m${i}`}>{m.name}</option>)}
            </optgroup>
          )}
        </select>
      </label>
      {conNota && <small id={idNota} className="panel-mapa-nota">{P.notaCiclo}</small>}
      {ausente !== undefined && (
        <div className="campo">
          <p id={idAviso} className="error">{ausente}</p>
          <div className="fila">
            <button type="button" className="boton" onClick={() => select.current?.focus()}>{P.elegirOtro}</button>
            {/* Detach: no target, the node's own name kept, none invented (§ 8.2). */}
            <button type="button" className="boton" onClick={() => {
              // The section goes with the target: the focus stays on «Opens».
              aplicar((n) => conCampo(n, 'target', undefined));
              select.current?.focus();
            }}>{P.separar}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** «None» and the eight swatches of `MAP_PALETTE` (§ 2.6), named as the BPMN colour picker's; an unknown token is shown and kept. */
function CampoColor({ nodo, aplicar }: { nodo: MapNode; aplicar(cambio: (nodo: MapNode) => MapNode): boolean }): React.JSX.Element {
  const S = useStrings();
  const P = S.mapas.panel;
  const actual = nodo.color;
  const conocido = actual !== undefined && Object.hasOwn(MAP_PALETTE, actual);
  const nombre = (i: number | null): string => S.propiedades.colores[i === null ? 'ninguno' : COLORES[i]!.id];
  return (
    <div className="campo">
      <span id={`panel-mapa-color-${nodo.id}`}>{P.color}</span>
      <div className="colores" role="group" aria-labelledby={`panel-mapa-color-${nodo.id}`}>
        {[null, ...TOKENS].map((token, i) => (
          <button
            key={token ?? 'ninguno'}
            type="button"
            className={token === null ? 'color-muestra color-ninguno' : 'color-muestra'}
            aria-label={nombre(token === null ? null : i - 1)}
            title={nombre(token === null ? null : i - 1)}
            aria-pressed={token === null ? actual === undefined : actual === token}
            // Diagram colours from the engine's palette, not theme tokens (§ 2.6).
            style={token === null ? undefined : { background: MAP_PALETTE[token].fill, borderColor: MAP_PALETTE[token].stroke }}
            onClick={() => aplicar((n) => conCampo(n, 'color', token ?? undefined))}
          />
        ))}
      </div>
      <output>{actual === undefined ? nombre(null) : conocido ? nombre(TOKENS.indexOf(actual as MapColorToken)) : P.colorDesconocido(actual)}</output>
    </div>
  );
}

/** «Category» of a group (§ 2.2): none or one of the three; another stored value is shown and kept. */
function CampoCategoria({ nodo, aplicar }: { nodo: MapNode; aplicar(cambio: (nodo: MapNode) => MapNode): boolean }): React.JSX.Element {
  const P = useStrings().mapas.panel;
  const actual = nodo.category;
  const otra = actual !== undefined && !(CATEGORIAS as readonly string[]).includes(actual);
  return (
    <label className="campo">
      <span>{P.categoria}</span>
      <select value={actual === undefined ? '' : otra ? '-' : actual}
        onChange={(e) => { const v = e.target.value; if (v !== '-') aplicar((n) => conCampo(n, 'category', v === '' ? undefined : v)); }}>
        <option value="">{P.categorias.ninguna}</option>
        {otra && <option value="-" disabled>{P.otraCategoria(actual)}</option>}
        {CATEGORIAS.map((c) => <option key={c} value={c}>{P.categorias[c]}</option>)}
      </select>
    </label>
  );
}
