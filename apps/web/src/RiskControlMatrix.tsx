/**
 * The risk–control matrix and the coverage lists (#787, RM-03 § 5.2, § 5.4, § 6.4, § 11). Read-only.
 * A modal `<dialog>` as `RiskRegister`: Esc closes and the focus goes back.
 *
 * No relation is computed here: marks, lists and counts are `riskControlMatrix`'s, and the elements
 * with a risk and no control are `riskCoverage` of each process over the document `leer` gives (the
 * canvas process read live, the others as stored). The exports are the engine's.
 *
 * A repository holds hundreds of risks by hundreds of controls, so the matrix is drawn a page of
 * rows and of columns at a time, and the coverage lists in steps.
 */
import { annotatableElements } from '@lila-modeler/engine/bpmn';
import {
  formatVersionOf, processesOf, riskControlMatrix, riskControlMatrixCsv, riskControlMatrixWorkbook, riskCoverage, usageIndex,
  type ProjectDocument, type RiskControlMatrix as Matriz, type RiskCoverageProcess,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from './i18n';

export const FILAS_MATRIZ = 100;
export const COLUMNAS_MATRIZ = 20;
export const ENTRADAS_POR_TANDA = 200;

type Proceso = ReturnType<typeof processesOf>[number];
interface Cubierto {
  readonly name: string;
  readonly cobertura: RiskCoverageProcess;
  /** Ids of the pools among the listed elements: a pool holds the references of its whole process. */
  readonly piscinas: ReadonlySet<string>;
}
interface Ilegible { readonly slug: string; readonly name: string; readonly message: string }
interface Cobertura { readonly procesos: readonly Cubierto[]; readonly ilegibles: readonly Ilegible[] }

async function leerProceso(documento: ProjectDocument, p: Proceso): Promise<Cubierto> {
  const solo: ProjectDocument = {
    version: 1, id: documento.id, name: documento.name, model: p.model, scenarios: {}, scenarioRevisions: {}, runs: [],
    process: { slug: p.slug, name: p.name, ...(p.id !== undefined ? { id: p.id } : {}) },
  };
  const [cobertura] = await riskCoverage({ ...solo, catalog: documento.catalog ?? [] }, await usageIndex(solo));
  const piscinas = new Set(!cobertura!.elementsWithoutControl.some((e) => !e.processLevel) ? [] : Object.entries(await annotatableElements(p.model.xml))
    .flatMap(([id, e]) => (e.type === 'bpmn:Participant' && e.processRef !== undefined ? [id] : [])));
  return { name: p.name, cobertura: cobertura!, piscinas };
}

/** Process by process, so that one that cannot be read is named and the others are still listed. */
async function leerCobertura(documento: ProjectDocument, vigente: () => boolean): Promise<Cobertura> {
  const procesos: Cubierto[] = [];
  const ilegibles: Ilegible[] = [];
  let pausa = performance.now();
  for (const p of processesOf(documento)) {
    if (!vigente()) break;
    try {
      procesos.push(await leerProceso(documento, p));
    } catch (e) {
      ilegibles.push({ slug: p.slug, name: p.name, message: e instanceof Error ? e.message : String(e) });
    }
    // The parser resolves within microtasks; a message, not a timer, which a hidden tab throttles.
    if (performance.now() - pausa > 50) {
      await new Promise<void>((r) => {
        const canal = new MessageChannel();
        canal.port1.onmessage = () => { canal.port1.close(); r(); };
        canal.port2.postMessage(null);
      });
      pausa = performance.now();
    }
  }
  return { procesos, ilegibles };
}

interface Props {
  /** The repository as it is now, the process on the canvas read live. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** Settings → Advanced: risks, controls and elements show their id too. */
  mostrarIds: boolean;
  /** Saves an export: the CSV text or the XLSX bytes. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void;
  /** Opens the process and selects `element`, or nothing for the process itself; the dialog has closed. */
  onIr: (destino: { readonly slug: string; readonly element: string }, delProceso: boolean) => void;
  /** Opens the catalog panel on the object; the dialog has closed. */
  onAbrirObjeto: (objeto: { readonly type: 'risk' | 'control'; readonly id: string }) => void;
  onCerrar: () => void;
}

const PESTANAS = ['matriz', 'cobertura'] as const;

export function RiskControlMatrix({ leer, mostrarIds, onExportar, onIr, onAbrirObjeto, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const R = S.matrizRiesgos;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primera = useRef<HTMLButtonElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [pestana, setPestana] = useState<(typeof PESTANAS)[number]>('matriz');
  const [documento, setDocumento] = useState<ProjectDocument | null>(null);
  const [cobertura, setCobertura] = useState<Cobertura | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [fila0, setFila0] = useState(0);
  const [columna0, setColumna0] = useState(0);
  /** Entries drawn in each of the three coverage lists. */
  const [limites, setLimites] = useState<readonly number[]>([ENTRADAS_POR_TANDA, ENTRADAS_POR_TANDA, ENTRADAS_POR_TANDA]);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primera.current?.focus();
    let vigente = true;
    void (async () => {
      try {
        const leido = await leer();
        if (!vigente) return;
        setDocumento(leido.documento);
        const hecha = await leerCobertura(leido.documento, () => vigente);
        if (vigente) setCobertura(hecha);
      } catch (e) {
        if (vigente) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const datos = useMemo(() => {
    if (documento === null) return null;
    const matriz: Matriz = riskControlMatrix(documento.catalog ?? []);
    const porColumna = matriz.controls.map(() => 0);
    const porFila = matriz.cells.map((fila) => fila.reduce((n, on, c) => {
      if (!on) return n;
      porColumna[c]! += 1;
      return n + 1;
    }, 0));
    const fuera = new Map<string, Set<string>>();
    for (const { risk, control } of matriz.unresolved) {
      const ids = fuera.get(risk);
      if (ids === undefined) fuera.set(risk, new Set([control]));
      else ids.add(control);
    }
    return { matriz, porFila, porColumna, fuera, riesgos: new Map(matriz.risks.map((r) => [r.id, r.name])), controles: new Map(matriz.controls.map((c) => [c.id, c.name])) };
  }, [documento]);

  /** Closes and puts the focus back where it was; a File menu entry is hidden by now, so its menu button takes it. */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  async function exportar(tipo: 'csv' | 'xlsx'): Promise<void> {
    if (datos === null) return;
    setAviso(null);
    try {
      // A workbook without one process would read as if that process had nothing to list.
      if (tipo === 'xlsx' && cobertura!.ilegibles.length > 0) throw new Error(cobertura!.ilegibles.map((p) => R.ilegible(p.name, p.message)).join(' '));
      const hecho = tipo === 'csv' ? riskControlMatrixCsv(datos.matriz, locale) : riskControlMatrixWorkbook(datos.matriz, cobertura!.procesos.map((p) => p.cobertura), locale);
      onExportar(tipo, 'text' in hecho ? hecho.text : hecho.bytes);
      const perdidas = hecho.report.lossy.length + hecho.report.tooLong.length;
      if (perdidas > 0) setAviso(R.incompleto(perdidas));
    } catch (e) {
      setAviso(R.errorExportar(e instanceof Error ? e.message : String(e)));
    }
  }

  // A repository without a catalog (version 1 or 2) has typed ids: nothing to be missing from.
  const conCatalogo = documento !== null && formatVersionOf(documento) === 3;
  const faltante = (id: string): string => (conCatalogo ? S.catalogo.noEnCatalogo(id) : id);
  const idVisible = (nombre: string, id: string): React.JSX.Element | null => (mostrarIds && nombre !== id ? <span className="matriz-id">{id}</span> : null);

  function objeto(type: 'risk' | 'control', id: string, name: string): React.JSX.Element {
    return (
      <button type="button" className="catalogo-uso" title={type === 'risk' ? R.abrirRiesgo(name) : R.abrirControl(name)} onClick={() => { cerrar(); onAbrirObjeto({ type, id }); }}>
        {name}{idVisible(name, id)}
      </button>
    );
  }

  /** «1–100 of 400» and the two steps; the ends stay focusable, so the focus is not lost there. */
  function paginas(desde: number, tanda: number, total: number, texto: string, anterior: string, siguiente: string, ir: (n: number) => void): React.JSX.Element {
    const paso = (rotulo: string, n: number): React.JSX.Element => {
      const no = n < 0 || n >= total;
      return <button type="button" className="boton" aria-disabled={no} onClick={() => { if (!no) ir(n); }}>{rotulo}</button>;
    };
    return (
      <div className="matriz-paginas">
        <span role="status">{texto}</span>
        {paso(anterior, desde - tanda)}{paso(siguiente, desde + tanda)}
      </div>
    );
  }

  function matriz(): React.JSX.Element {
    const { matriz: m, porFila, porColumna, fuera } = datos!;
    if (m.risks.length === 0 && m.controls.length === 0) return <p className="catalogo-vacio">{R.vacio}</p>;
    if (m.truncated === true) return <p className="catalogo-error" role="status">{R.demasiada(m.risks.length, m.controls.length)}</p>;
    const columnas = m.controls.slice(columna0, columna0 + COLUMNAS_MATRIZ);
    const hasta = (desde: number, tanda: number, total: number): [number, number, number] => [Math.min(desde + 1, total), Math.min(desde + tanda, total), total];
    return (
      <>
        {m.risks.length > FILAS_MATRIZ && paginas(fila0, FILAS_MATRIZ, m.risks.length, R.rangoRiesgos(...hasta(fila0, FILAS_MATRIZ, m.risks.length)), R.riesgosAntes, R.riesgosDespues, setFila0)}
        {m.controls.length > COLUMNAS_MATRIZ && paginas(columna0, COLUMNAS_MATRIZ, m.controls.length, R.rangoControles(...hasta(columna0, COLUMNAS_MATRIZ, m.controls.length)), R.controlesAntes, R.controlesDespues, setColumna0)}
        <div className="matriz-caja" role="region" aria-label={R.pestanaMatriz} tabIndex={0}>
          <table className="matriz-tabla">
            <caption>{`${R.nRiesgos(m.risks.length)} × ${R.nControles(m.controls.length)}`}</caption>
            <thead>
              <tr>
                <th scope="col">{R.riesgo}</th>
                <th scope="col">{R.controles}</th>
                {columnas.map((c) => <th key={c.id} scope="col">{objeto('control', c.id, c.name)}</th>)}
                <th scope="col">{R.fueraDelCatalogo}</th>
              </tr>
            </thead>
            <tbody>
              {m.risks.slice(fila0, fila0 + FILAS_MATRIZ).map((risk, i) => {
                const r = fila0 + i;
                const ids = fuera.get(risk.id);
                return (
                  <tr key={risk.id}>
                    <th scope="row">{objeto('risk', risk.id, risk.name)}</th>
                    <td className="matriz-cuenta">{R.nControles(porFila[r]!)}</td>
                    {columnas.map((c, j) => (
                      <td key={c.id} className="matriz-celda">
                        {m.cells[r]![columna0 + j] === true && <><span aria-hidden="true">●</span><span className="matriz-oculto">{R.aborda}</span></>}
                      </td>
                    ))}
                    <td className={ids === undefined ? undefined : 'matriz-fuera'}>{ids === undefined ? '—' : <ul className="matriz-lista">{[...ids].map((id) => <li key={id}>{id}</li>)}</ul>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{R.riesgos}</th>
                <td />
                {columnas.map((c, j) => <td key={c.id} className="matriz-cuenta">{R.nRiesgos(porColumna[columna0 + j]!)}</td>)}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </>
    );
  }

  /** The last press removes the button: the focus goes to the first entry just drawn, not to `<body>`. */
  function mostrarMas(cual: number, seccion: HTMLElement): void {
    const primera = limites[cual]!;
    flushSync(() => setLimites(limites.map((l, i) => (i === cual ? l + ENTRADAS_POR_TANDA : l))));
    seccion.querySelectorAll('li')[primera]?.querySelector('button')?.focus();
  }

  function lista(cual: number, titulo: string, entradas: readonly { readonly key: string; readonly contenido: React.JSX.Element }[]): React.JSX.Element {
    const limite = limites[cual]!;
    return (
      <section aria-labelledby={`${base}-lista-${cual}`}>
        <h3 id={`${base}-lista-${cual}`}>{titulo}</h3>
        {entradas.length === 0 ? <p className="catalogo-vacio">{R.ninguno}</p> : <ul>{entradas.slice(0, limite).map((e) => <li key={e.key}>{e.contenido}</li>)}</ul>}
        {entradas.length > limite && (
          <button type="button" className="boton" onClick={(e) => mostrarMas(cual, e.currentTarget.parentElement!)}>{R.mas(limite, entradas.length)}</button>
        )}
      </section>
    );
  }

  function huecos(): React.JSX.Element {
    const { matriz: m, riesgos, controles } = datos!;
    const sueltos = (type: 'risk' | 'control', ids: readonly string[], nombres: ReadonlyMap<string, string>) =>
      ids.map((id) => ({ key: id, contenido: objeto(type, id, nombres.get(id)!) }));
    const elementos = (cobertura?.procesos ?? []).flatMap(({ name: proceso, cobertura: { slug, elementsWithoutControl }, piscinas }) =>
      elementsWithoutControl.flatMap((e) => {
        // A reference row added in Properties and not filled in yet holds an empty id: nothing to show.
        const risks = e.risks.filter((r) => r.id !== '');
        if (risks.length === 0) return [];
        const elProceso = e.processLevel || piscinas.has(e.element);
        const nombre = elProceso ? R.elProceso : e.name || e.element;
        return [{
          key: `${slug}/${e.element}`,
          contenido: (
            <button type="button" className="catalogo-uso" title={R.irA(nombre, proceso)}
              onClick={() => { cerrar(); onIr({ slug, element: e.processLevel ? '' : e.element }, e.processLevel); }}>
              {`${proceso} — ${nombre} — ${risks.map((r) => r.name ?? faltante(r.id)).join(', ')}`}
              {!elProceso && idVisible(nombre, e.element)}
            </button>
          ),
        }];
      }));
    const incompleta = (cobertura?.ilegibles.length ?? 0) > 0;
    return (
      <div className="matriz-caja matriz-huecos" role="region" aria-label={R.pestanaCobertura} tabIndex={0}>
        {lista(0, R.sinControles(m.risksWithoutControls.length), sueltos('risk', m.risksWithoutControls, riesgos))}
        {lista(1, R.sinRiesgos(m.controlsWithoutRisks.length), sueltos('control', m.controlsWithoutRisks, controles))}
        {cobertura === null
          ? <p className="catalogo-vacio" role="status">{R.pendiente}</p>
          : <>
            {cobertura.ilegibles.map((p) => <p key={p.slug} className="catalogo-error" role="status">{R.ilegible(p.name, p.message)}</p>)}
            {lista(2, incompleta ? R.sinControlAlMenos(elementos.length) : R.sinControl(elementos.length), elementos)}
          </>}
      </div>
    );
  }

  /** The arrows move between the two tabs, as in the tables view. */
  function teclaPestana(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const otra = PESTANAS[1 - PESTANAS.indexOf(pestana)]!;
    setPestana(otra);
    e.currentTarget.querySelector<HTMLElement>(`[data-pestana="${otra}"]`)?.focus();
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo matriz-riesgos"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{R.titulo}</h2>
        <div role="tablist" aria-label={R.titulo} className="matriz-pestanas" onKeyDown={teclaPestana}>
          {PESTANAS.map((p) => (
            <button key={p} ref={p === 'matriz' ? primera : undefined} type="button" role="tab" id={`${base}-pestana-${p}`} data-pestana={p}
              aria-selected={pestana === p} aria-controls={`${base}-panel`} tabIndex={pestana === p ? 0 : -1} onClick={() => setPestana(p)}>
              {p === 'matriz' ? R.pestanaMatriz : R.pestanaCobertura}
            </button>
          ))}
        </div>
        <button type="button" className="boton" disabled={datos === null} onClick={() => void exportar('csv')}>{R.exportarCsv}</button>
        <button type="button" className="boton" disabled={cobertura === null} onClick={() => void exportar('xlsx')}>{R.exportarXlsx}</button>
        <button type="button" className="boton" onClick={cerrar}>{R.cerrar}</button>
      </header>
      <p className="matriz-nota">{R.nota}</p>
      {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
      {error !== null && <p className="catalogo-error" role="alert">{R.error(error)}</p>}
      <div className="matriz-panel" role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-pestana-${pestana}`}>
        {error === null && datos === null && <p className="catalogo-vacio" role="status">{R.pendiente}</p>}
        {datos !== null && (pestana === 'matriz' ? matriz() : huecos())}
      </div>
    </dialog>
  );
}
