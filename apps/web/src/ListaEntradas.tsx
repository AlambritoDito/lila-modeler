/**
 * The rows of a list of entries of a data entity (#1254, RM-08 § 3.4): `EditorCampos` and
 * `EditorRelaciones` are this with their words and controls. Entries in, the whole list out, the
 * members this build does not know kept. A text is written when it is left or on Enter; one that may
 * not be written stays in its box with the reason. It knows nothing of where it is mounted.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { marcarBorrador } from './edicionEnCurso';
import { sinDobleClic } from './confirmacion';

export type Entrada = Readonly<Record<string, unknown>>;

export interface PropsEditor {
  /** The stored entries, in their order. */
  entradas: readonly Entrada[];
  /** The whole list after one confirmed change; `null` when nothing is left. */
  onCambiar: (entradas: readonly Entrada[] | null) => void;
  /** `true` once the container is closing: leaving a box then writes nothing. */
  descartar?: { readonly current: boolean } | undefined;
  /** Where this leaves what it was typed and not written, by box name, or `null` (`Salida['leer']`). */
  borrador?: { current: (() => string | null) | null } | undefined;
}

/** A box for one member. `valor` is what it shows; `n` is 1-based, `null` in the row to add. */
export interface Casilla {
  readonly nombre: (n: number | null) => string;
  /** What an empty box of a stored row says. */
  readonly pista?: string;
  /** Why the trimmed text may not be written, or `null`. */
  readonly problema: (texto: string) => string | null;
}

interface Props extends PropsEditor {
  titulo: string;
  nota?: string;
  /** The member every entry has, and the one it may have. */
  miembros: readonly [string, string];
  cabeza: Casilla;
  resto: Casilla;
  /** Draws the first member as something other than a text box: a choice writes at once. */
  elegir?: ((n: number | null, valor: string, onElegir: (valor: string) => void) => React.ReactNode) | undefined;
  /** Why a list may not be written (too long, a repeat), or `null`. */
  problemaLista: (entradas: readonly Entrada[]) => string | null;
  descartada: (casilla: string, texto: string) => string;
  textos: { readonly anadir: string; readonly anadirA: string; readonly quitar: (n: number) => string; readonly subir?: (n: number) => string; readonly bajar?: (n: number) => string };
}

/** A box typed in: of the row with the key `clave`, which stays with its entry. */
interface Borrador { clave: number; miembro: string; texto: string }
type Foco = { readonly fila: number; readonly accion: 'subir' | 'bajar' | 'quitar' | 'anadir' };
/** A focus to place once the rows are drawn again: with the same list, or with the one asked for. */
type Pedido = Foco & { readonly total: number; readonly desde: string | null };

const de = (e: Entrada, miembro: string): string => (Object.hasOwn(e, miembro) ? String(e[miembro]) : '');

/**
 * Which entry of `antes` each entry of `ahora` certainly is after a change from outside, `-1` when
 * that is in doubt: text typed for one entry must not end in another. Entries equal to each other are
 * told apart by their order while there are as many of them, and else only by an unmoved place. A
 * changed one is recognised only when it alone changed, in its place, and kept one of its members.
 */
export function emparejar(antes: readonly Entrada[], ahora: readonly Entrada[], miembros: readonly [string, string]): number[] {
  const sitios = (lista: readonly Entrada[]): Map<string, number[]> => {
    const de = new Map<string, number[]>();
    lista.forEach((e, i) => { const clave = JSON.stringify(e); de.set(clave, [...(de.get(clave) ?? []), i]); });
    return de;
  };
  const viejos = sitios(antes);
  const origen = ahora.map(() => -1);
  for (const [clave, nuevos] of sitios(ahora)) {
    const estaban = viejos.get(clave) ?? [];
    nuevos.forEach((j, orden) => { origen[j] = estaban.length === nuevos.length ? estaban[orden]! : estaban.includes(j) ? j : -1; });
  }
  const distintos = antes.length === ahora.length ? ahora.flatMap((e, i) => (JSON.stringify(e) === JSON.stringify(antes[i]) ? [] : [i])) : [];
  if (distintos.length === 1) {
    const i = distintos[0]!;
    if (miembros.some((m) => de(antes[i]!, m) !== '' && de(antes[i]!, m) === de(ahora[i]!, m))) origen[i] = i;
  }
  return origen;
}

export function ListaEntradas({ titulo, nota, miembros, cabeza, resto, elegir, problemaLista, descartada, textos, entradas, onCambiar, descartar, borrador }: Props): React.JSX.Element {
  const [uno, dos] = miembros;
  const base = useId();
  const grupo = useRef<HTMLDivElement>(null);
  const [, setTanda] = useState(0);
  const pintar = (): void => setTanda((t) => t + 1);
  /** Typed and not written: at most the box being typed in, and those holding a refused text. */
  const borradores = useRef<Borrador[]>([]);
  const nueva = useRef<Record<string, string>>({});
  const [rechazo, setRechazo] = useState<{ readonly texto: string; readonly firma: string } | null>(null);
  /** Where the focus goes, and where each row went, once the list asked for is the one stored. */
  const foco = useRef<Pedido | null>(null);
  /** What was typed for entries that are gone, kept on screen until the next change made here. */
  const [perdido, setPerdido] = useState<string | null>(null);
  const movidas = useRef<{ readonly firma: string; readonly a: (fila: number) => number } | null>(null);
  /** The key of each row, which follows its entry: its boxes, their text and the focus go with it. */
  const claves = useRef<number[]>([]);
  const ultima = useRef(0);
  const siguiente = (): number => (ultima.current += 1);

  const firma = JSON.stringify(entradas);
  const vista = useRef<{ readonly firma: string; readonly entradas: readonly Entrada[] }>({ firma: '', entradas: [] });
  if (vista.current.firma !== firma) {
    const plan = movidas.current?.firma === firma ? movidas.current : null;
    movidas.current = null;
    let nuevas: (number | undefined)[];
    if (plan === null) {
      nuevas = emparejar(vista.current.entradas, entradas, miembros).map((i) => claves.current[i]);
    } else {
      nuevas = [];
      claves.current.forEach((clave, i) => { const j = plan.a(i); if (j >= 0) nuevas[j] = clave; });
    }
    const antes = claves.current;
    // A row in doubt with no text of its own keeps the key at its place, and with it the focus.
    const escritas = new Set(borradores.current.map((b) => b.clave));
    // Nor does a picker in use stay on a row in doubt: what is typed there is for its entry.
    const enUso = document.activeElement?.getAttribute('role') === 'combobox' ? document.activeElement.closest('[data-fila]') : null;
    if (enUso !== null && grupo.current?.contains(enUso) === true) escritas.add(antes[Number(enUso.getAttribute('data-fila'))]!);
    claves.current = entradas.map((_, j) => {
      const enSuSitio = antes[j];
      return nuevas[j] ?? (plan === null && enSuSitio !== undefined && !escritas.has(enSuSitio) && !nuevas.includes(enSuSitio) ? enSuSitio : siguiente());
    });
    vista.current = { firma, entradas };
    // A box keeps its text over a change from outside; when its entry is not certainly there, it says so.
    const idos: string[] = [];
    borradores.current = borradores.current.filter((b) => {
      const fila = claves.current.indexOf(b.clave);
      if (fila < 0) idos.push(descartada((b.miembro === uno ? cabeza : resto).nombre(antes.indexOf(b.clave) + 1), b.texto));
      return fila >= 0 && b.texto !== de(entradas[fila]!, b.miembro);
    });
    if (idos.length > 0) setPerdido((ya) => [...(ya === null ? [] : [ya]), ...idos].join(' '));
  }

  const casilla = (miembro: string): Casilla => (miembro === uno ? cabeza : resto);
  const escrito = (fila: number, miembro: string): Borrador | undefined => borradores.current.find((b) => b.clave === claves.current[fila] && b.miembro === miembro);
  /** `e` with `miembro` as typed: the known members first, then the others, as the engine writes them. */
  const con = (e: Entrada, miembro: string, texto: string): Entrada => {
    const nuevo = (m: string): string => (m === miembro ? texto.trim() : de(e, m));
    return Object.fromEntries([
      ...miembros.flatMap((m) => (m === miembro ? (nuevo(m) === '' && m === dos ? [] : [[m, nuevo(m)]]) : Object.hasOwn(e, m) ? [[m, e[m]]] : [])),
      ...Object.entries(e).filter(([m]) => m !== uno && m !== dos),
    ]);
  };
  /** The stored list with every box that may be written; the others stay typed. */
  const confirmadas = (): { readonly lista: Entrada[]; readonly quedan: Borrador[] } => {
    const lista = [...entradas];
    const quedan = borradores.current.filter((b) => {
      const fila = claves.current.indexOf(b.clave);
      const e = lista[fila]!;
      if (b.texto.trim() === de(e, b.miembro)) return false;
      if (casilla(b.miembro).problema(b.texto.trim()) !== null) return true;
      lista[fila] = con(e, b.miembro, b.texto);
      return false;
    });
    return { lista, quedan };
  };
  /**
   * One change: writes `lista`, or says why not and writes nothing. `a` says where each row went.
   * Answers whether the stored list is going to be another, stays the same or was refused.
   */
  const escribir = (lista: readonly Entrada[], quedan: Borrador[], a: (fila: number) => number = (fila) => fila): 'otra' | 'igual' | 'no' => {
    const nuevaFirma = JSON.stringify(lista);
    const cambia = nuevaFirma !== firma;
    const problema = cambia ? problemaLista(lista) : null;
    setRechazo(problema === null ? null : { texto: problema, firma });
    if (problema !== null) return 'no';
    setPerdido(null);
    borradores.current = quedan;
    if (cambia) {
      movidas.current = { firma: nuevaFirma, a };
      onCambiar(lista.length > 0 ? lista : null);
    } else {
      // Two equal entries changed places: the list is the same, their rows are not.
      const nuevas: number[] = [];
      claves.current.forEach((clave, i) => { if (a(i) >= 0) nuevas[a(i)] = clave; });
      claves.current = nuevas;
    }
    pintar();
    return cambia ? 'otra' : 'igual';
  };
  const confirmar = (): void => {
    // Esc and «Close» take the focus away too: that is not a confirmation.
    if (descartar?.current === true) return;
    const { lista, quedan } = confirmadas();
    if (quedan.length !== borradores.current.length || JSON.stringify(lista) !== firma) escribir(lista, quedan);
  };
  const teclear = (fila: number, miembro: string, texto: string): void => {
    const clave = claves.current[fila]!;
    const otros = borradores.current.filter((b) => b.clave !== clave || b.miembro !== miembro);
    borradores.current = texto === de(entradas[fila]!, miembro) ? otros : [...otros, { clave, miembro, texto }];
    setRechazo(null);
    pintar();
  };

  const enfocar = (selector: string): void => { grupo.current?.querySelector<HTMLElement>(selector)?.focus(); };
  const aFila = ({ fila, accion }: Foco, total: number): void => {
    if (total === 0 || accion === 'anadir') return enfocar('[data-nueva] input');
    const i = Math.min(fila, total - 1);
    // At either end the button pressed is disabled: the other one of the same row takes the focus.
    const otra = accion === 'subir' && i === 0 ? 'bajar' : accion === 'bajar' && i === total - 1 ? 'subir' : accion;
    enfocar(`[data-fila="${i}"] [data-accion="${otra}"]:not(:disabled), [data-fila="${i}"] [data-accion="quitar"]`);
  };
  useLayoutEffect(() => {
    const pedido = foco.current;
    if (pedido === null || pedido.desde === firma) return;
    foco.current = null;
    aFila(pedido, pedido.total);
  });

  const actuar = (lista: Entrada[], quedan: Borrador[], a: (fila: number) => number, destino: Foco): void => {
    const hecho = escribir(lista, quedan, a);
    // Never before the rows are drawn again: two equal entries change places in the same list.
    if (hecho === 'no') aFila(destino, lista.length);
    else foco.current = { ...destino, total: lista.length, desde: hecho === 'otra' ? firma : null };
  };
  const mover = (i: number, paso: -1 | 1): void => {
    const { lista, quedan } = confirmadas();
    const j = i + paso;
    [lista[i], lista[j]] = [lista[j]!, lista[i]!];
    const a = (fila: number): number => (fila === i ? j : fila === j ? i : fila);
    actuar(lista, quedan, a, { fila: j, accion: paso < 0 ? 'subir' : 'bajar' });
  };
  /** `saliendo`: an emptied choice was left, so the focus stays wherever it was taken. */
  const quitar = (i: number, saliendo = false): void => {
    const { lista, quedan } = confirmadas();
    lista.splice(i, 1);
    const clave = claves.current[i];
    const resto = quedan.filter((b) => b.clave !== clave);
    const a = (fila: number): number => (fila === i ? -1 : fila > i ? fila - 1 : fila);
    const destino: Foco = { fila: i, accion: 'quitar' };
    if (!saliendo) return actuar(lista, resto, a, destino);
    escribir(lista, resto, a);
    // Once the browser has moved the focus: only one that went with the row is put somewhere.
    setTimeout(() => { if (document.activeElement === document.body) aFila(destino, lista.length); });
  };
  const elegido = (i: number, valor: string): void => {
    if (valor === '') return quitar(i, grupo.current?.querySelector(`[data-fila="${i}"]`)?.contains(document.activeElement) !== true);
    const { lista, quedan } = confirmadas();
    lista[i] = con(lista[i]!, uno, valor);
    escribir(lista, quedan);
  };

  const valorNuevo = (miembro: string): string => nueva.current[miembro] ?? '';
  const teclearNuevo = (miembro: string, texto: string): void => {
    nueva.current = { ...nueva.current, [miembro]: texto };
    setRechazo(null);
    pintar();
  };
  const anadir = (): void => {
    const primero = valorNuevo(uno).trim();
    const segundo = valorNuevo(dos).trim();
    const problema = cabeza.problema(primero) ?? resto.problema(segundo);
    if (problema !== null) return setRechazo({ texto: problema, firma });
    const { lista, quedan } = confirmadas();
    lista.push({ [uno]: primero, ...(segundo === '' ? {} : { [dos]: segundo }) });
    const problemaNueva = problemaLista(lista);
    if (problemaNueva !== null) return setRechazo({ texto: problemaNueva, firma });
    nueva.current = {};
    // Not in this tick: a box elsewhere still has the focus (the button does not take it), and leaving
    // it before the new list is drawn would write it over the revision this change is replacing.
    foco.current = { fila: lista.length - 1, accion: 'anadir', total: lista.length, desde: firma };
    escribir(lista, quedan);
  };

  const sinEscribir = (): string | null => {
    const cajas = [
      ...borradores.current.map((b) => casilla(b.miembro).nombre(claves.current.indexOf(b.clave) + 1)),
      ...miembros.filter((m) => valorNuevo(m).trim() !== '').map((m) => casilla(m).nombre(null)),
    ];
    return cajas.length === 0 ? null : cajas.join(', ');
  };
  // A layout cleanup, so that a container asked as it goes still finds it: its own runs first.
  useLayoutEffect(() => {
    if (borrador === undefined) return;
    borrador.current = sinEscribir;
    return () => { borrador.current = null; };
  });
  // A box typed in and not written makes the project unsaved, wherever this is mounted.
  const marca = useRef({}).current;
  useEffect(() => marcarBorrador(marca, sinEscribir() !== null));
  useEffect(() => () => marcarBorrador(marca, false), [marca]);

  const alEnter = (hacer: () => void) => (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') { e.preventDefault(); hacer(); }
  };
  /** A press must not blur a box first: what it holds goes in the same change. */
  const boton = (accion: Foco['accion'], nombre: string, signo: string, hacer: () => void, apagado = false): React.JSX.Element => (
    <button
      type="button" className="boton" data-accion={accion} aria-label={nombre} title={nombre} disabled={apagado}
      onMouseDown={(e) => e.preventDefault()}
      onClickCapture={sinDobleClic}
      // A held key is one press: the focus is on the next row's button by then.
      onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
      onClick={hacer}
    >
      <span aria-hidden="true">{signo}</span>
    </button>
  );
  const caja = (fila: number, miembro: string): React.JSX.Element => {
    const b = escrito(fila, miembro);
    const valor = b?.texto ?? de(entradas[fila]!, miembro);
    const error = b === undefined ? null : casilla(miembro).problema(b.texto.trim());
    const id = `${base}-${fila}-${miembro}`;
    return <>
      <input
        type="text" className={miembro === uno ? 'entradas-cabeza' : 'entradas-resto'}
        aria-label={casilla(miembro).nombre(fila + 1)} placeholder={casilla(miembro).pista}
        aria-invalid={error !== null ? true : undefined} aria-describedby={error !== null ? id : undefined}
        value={valor}
        onChange={(e) => teclear(fila, miembro, e.target.value)}
        onBlur={confirmar}
        onKeyDown={alEnter(confirmar)}
      />
      {error !== null && <small className="catalogo-aviso" id={id} role="status">{error}</small>}
    </>;
  };
  const cajaNueva = (miembro: string): React.JSX.Element => (
    <input
      type="text" className={miembro === uno ? 'entradas-cabeza' : 'entradas-resto'}
      aria-label={casilla(miembro).nombre(null)} placeholder={casilla(miembro).nombre(null)}
      value={valorNuevo(miembro)}
      onChange={(e) => teclearNuevo(miembro, e.target.value)}
      onKeyDown={alEnter(anadir)}
    />
  );

  return (
    <div ref={grupo} className="campo entradas" role="group" aria-labelledby={`${base}-titulo`}>
      <span id={`${base}-titulo`}>{titulo}</span>
      {entradas.map((entrada, i) => {
        const clave = claves.current[i]!;
        return <div className="entradas-fila" data-fila={i} key={clave}>
          {elegir === undefined
            ? caja(i, uno)
            : <div className="entradas-cabeza">{elegir(i + 1, de(entrada, uno), (valor) => elegido(i, valor))}</div>}
          {caja(i, dos)}
          <span className="entradas-botones">
            {textos.subir !== undefined && boton('subir', textos.subir(i + 1), '↑', () => mover(i, -1), i === 0)}
            {textos.bajar !== undefined && boton('bajar', textos.bajar(i + 1), '↓', () => mover(i, 1), i === entradas.length - 1)}
            {boton('quitar', textos.quitar(i + 1), '×', () => quitar(i))}
          </span>
        </div>;
      })}
      <div className="entradas-fila" data-nueva="">
        {elegir === undefined ? cajaNueva(uno) : <div className="entradas-cabeza">{elegir(null, valorNuevo(uno), (valor) => teclearNuevo(uno, valor))}</div>}
        {cajaNueva(dos)}
        <button type="button" className="boton" aria-label={textos.anadirA} onMouseDown={(e) => e.preventDefault()} onClickCapture={sinDobleClic} onClick={anadir}>{textos.anadir}</button>
      </div>
      {perdido !== null && <p className="catalogo-aviso" role="alert">{perdido}</p>}
      {rechazo?.firma === firma && <p className="catalogo-aviso" role="alert">{rechazo.texto}</p>}
      {nota !== undefined && <small className="catalogo-nota">{nota}</small>}
    </div>
  );
}
