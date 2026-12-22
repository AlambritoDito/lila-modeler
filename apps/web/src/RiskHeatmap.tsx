/**
 * The risk heatmap (#785, RM-03 § 4.4, § 6.3–6.5, § 10): one scale, inherent or residual, as a grid
 * with the theme's band ramp, and under it the risks the grid cannot hold. Read-only. A modal
 * `<dialog>` as `RiskRegister`: Esc closes and the focus goes back.
 *
 * Nothing is computed here: cells, sets, scores and band names are `riskHeatmap`'s, the state and
 * stored numbers of a listed risk are `riskAssessment`'s, and the exports are `riskHeatmapCsv` and
 * `riskHeatmapWorkbook`.
 */
import {
  riskAssessment, riskHeatmap, riskHeatmapCsv, riskHeatmapWorkbook,
  type CatalogObject, type RiskBasis, type RiskHeatmap as Vista,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocale, useStrings } from './i18n';
import { dibujarMas, unaLinea } from './RiskRegister';

/** Risks drawn at a time in a cell and in a list, and how many more on asking: both hold hundreds. */
export const EN_CASILLA = 20;
export const EN_LISTA = 200;
export const POR_TANDA = 200;

const collator = new Intl.Collator('en', { sensitivity: 'base' });
const porNombre = (a: CatalogObject, b: CatalogObject): number => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const BASES: readonly RiskBasis[] = ['inherent', 'residual'];

/**
 * The step of the five-step ramp of band `j` (from 0) of `k` (RM-03 § 4.4). `j` is the band the
 * engine named; a name two bands share is told apart by where each starts.
 */
export function pasoDeBanda(bands: readonly { readonly name: string; readonly from: number }[], name: string, score: number): number {
  let j = bands.length - 1;
  while (j > 0 && (bands[j]!.name !== name || bands[j]!.from > score)) j--;
  return bands.length < 2 ? 1 : Math.round(1 + (j * 4) / (bands.length - 1));
}

interface Props {
  /** The catalog as it is now. */
  catalogo: readonly CatalogObject[];
  /** Settings → Advanced: risks show their id too. */
  mostrarIds: boolean;
  /** Saves an export: the CSV text or the XLSX bytes. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void;
  /** Opens the catalog panel on the risk; the dialog has closed. */
  onAbrirRiesgo: (id: string) => void;
  /** Opens the catalog panel, for a repository without a scale; the dialog has closed. */
  onAbrirCatalogo: () => void;
  onCerrar: () => void;
}

export function RiskHeatmap({ catalogo, mostrarIds, onExportar, onAbrirRiesgo, onAbrirCatalogo, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const M = S.mapaRiesgos;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLInputElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [elegida, setElegida] = useState<string | null>(null);
  const [basis, setBasis] = useState<RiskBasis>('inherent');
  const [aviso, setAviso] = useState<string | null>(null);
  /** By cell or list, how many of its risks are drawn once more were asked for. */
  const [abiertos, setAbiertos] = useState<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
  }, []);

  const { riesgos, escalas, porOmision } = useMemo(() => {
    const riesgos = new Map<string, CatalogObject>();
    const escalas: CatalogObject[] = [];
    const usos = new Map<unknown, number>();
    for (const o of catalogo) {
      if (o.type === 'risk-scale') escalas.push(o);
      else if (o.type === 'risk') {
        riesgos.set(o.id, o);
        usos.set(o['scaleRef'], (usos.get(o['scaleRef']) ?? 0) + 1);
      }
    }
    escalas.sort(porNombre);
    // The scale most risks are on; by name among equals.
    const porOmision = escalas.reduce<CatalogObject | undefined>((m, e) => (m === undefined || (usos.get(e.id) ?? 0) > (usos.get(m.id) ?? 0) ? e : m), undefined);
    return { riesgos, escalas, porOmision };
  }, [catalogo]);

  // A chosen scale that is no longer there falls back to the default.
  const escala = escalas.find((e) => e.id === elegida) ?? porOmision;

  const vistas = useMemo(() => {
    // Without any scale the sets of § 6.5 still hold their risks: ask for one without a grid, as the agent tools do.
    const catalog = escala === undefined ? [...catalogo, { type: 'risk-scale', id: '', name: '', revision: 1 } as CatalogObject] : catalogo;
    return new Map<RiskBasis, Vista>(BASES.map((b) => [b, riskHeatmap(catalog, { scale: escala?.id ?? '', basis: b })]));
  }, [catalogo, escala]);
  const vista = vistas.get(basis)!;

  /** Closes and puts the focus back where it was; a File menu entry is hidden by now, so its menu button takes it. */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  function exportar(tipo: 'csv' | 'xlsx'): void {
    setAviso(null);
    try {
      const hecho = tipo === 'csv' ? riskHeatmapCsv(catalogo, vista, locale) : riskHeatmapWorkbook(catalogo, [...vistas.values()], locale);
      onExportar(tipo, 'text' in hecho ? hecho.text : hecho.bytes);
      const perdidas = hecho.report.lossy.length + hecho.report.tooLong.length;
      if (perdidas > 0) setAviso(M.incompleto(perdidas));
    } catch (e) {
      setAviso(M.errorExportar(unaLinea(e)));
    }
  }

  function riesgo(id: string): React.JSX.Element {
    const name = riesgos.get(id)!.name;
    return (
      <button type="button" className="catalogo-uso" title={M.abrirRiesgo(name)} onClick={() => { cerrar(); onAbrirRiesgo(id); }}>
        {name}{mostrarIds && <span className="mapa-id">{id}</span>}
      </button>
    );
  }

  /**
   * A risk reached by keyboard is scrolled clear of the sticky headers and the grid's edges: the
   * browser leaves a partly hidden one where it is. Not for the mouse, whose click would miss.
   */
  function mostrar(e: React.FocusEvent<HTMLDivElement>): void {
    const boton = e.target as HTMLElement;
    if (boton.scrollIntoView === undefined || !boton.matches(':focus-visible')) return;
    const rejilla = e.currentTarget;
    rejilla.style.scrollPadding = `${rejilla.querySelector('thead')!.offsetHeight}px 0 0 ${rejilla.querySelector('tbody th')!.getBoundingClientRect().width}px`;
    boton.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** The first risks of `ids`, and a button for the next ones. */
  function lista(clave: string, ids: readonly string[], primeros: number, detalle?: (id: string) => string): React.JSX.Element {
    const visibles = abiertos.get(clave) ?? primeros;
    return (
      <>
        <ul className="registro-lista">
          {ids.slice(0, visibles).map((id) => <li key={id}>{riesgo(id)}{detalle !== undefined && <span className="mapa-detalle">{detalle(id)}</span>}</li>)}
        </ul>
        {ids.length > visibles && <button type="button" className="boton" onClick={(e) => dibujarMas(() => setAbiertos(new Map(abiertos).set(clave, visibles + POR_TANDA)), e.currentTarget.parentElement!, 'li', visibles)}>{M.mas(visibles, ids.length)}</button>}
      </>
    );
  }

  /** A stored level as it is, a number or not: a read-only risk may hold text (RM-03 § 2.6). */
  const guardado = (v: unknown): string =>
    v === undefined ? '—' : typeof v === 'number' ? String(v) : typeof v === 'string' ? `"${v.length > 20 ? `${v.slice(0, 19)}…` : v}"` : '?';

  /** What a listed risk says after its name: why it is not in a cell, with the stored values. */
  function motivo(id: string): string {
    const at = riskAssessment(catalogo, id, basis);
    const risk = riesgos.get(id)!;
    const [probabilidad, impacto] = [risk[`${basis}Likelihood`], risk[`${basis}Impact`]];
    const numeros = probabilidad === undefined && impacto === undefined ? '' : `(${guardado(probabilidad)}, ${guardado(impacto)})`;
    const nombreBase = M.bases[basis];
    if (at.state === 'scale-not-in-catalog') return ` — ${String(risk['scaleRef'])}${numeros && ` · ${nombreBase} ${numeros}`}`;
    if (at.reason === 'incomplete') return ` — ${M.incompleta(nombreBase)} ${numeros}`;
    const porque = at.reason === 'outside' ? M.fueraDeEscala : at.reason === 'no-scale' ? M.sinEscala : M.sinNiveles;
    return ` — ${nombreBase} ${numeros} ${porque}`;
  }

  const listas = [
    { clave: 'sin-evaluar', titulo: M.sinEvaluar, ids: vista.notAssessed, detalle: undefined },
    { clave: 'no-colocables', titulo: M.noColocables, ids: vista.notPlaceable, detalle: motivo },
    { clave: 'sin-escala', titulo: M.escalaAusente, ids: vista.unresolvedScale, detalle: motivo },
  ].filter((l) => l.ids.length > 0);

  const niveles = (campo: string): readonly string[] => (Array.isArray(escala?.[campo]) ? (escala[campo] as unknown[]).map(String) : []);
  const probabilidad = niveles('likelihoodLevels');
  const impacto = niveles('impactLevels');
  const bandas = Array.isArray(escala?.['bands']) ? (escala['bands'] as { name: string; from: number }[]) : [];
  const repetida = (nombre: string): boolean => escalas.filter((e) => e.name === nombre).length > 1;

  return (
    <dialog
      ref={dialogo}
      className="catalogo mapa-riesgos"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{M.titulo}</h2>
        {escalas.length > 1 && (
          <label className="mapa-escala">{M.escala}
            <select value={escala!.id} onChange={(e) => { setElegida(e.target.value); setAbiertos(new Map()); }}>
              {escalas.map((e) => <option key={e.id} value={e.id}>{mostrarIds || repetida(e.name) ? `${e.name} (${e.id})` : e.name}</option>)}
            </select>
          </label>
        )}
        <fieldset className="mapa-base">
          <legend>{M.base}</legend>
          {BASES.map((b) => (
            <label key={b}>
              <input ref={b === 'inherent' ? primero : undefined} type="radio" name={`${base}-base`} checked={basis === b} onChange={() => { setBasis(b); setAbiertos(new Map()); }} />
              {M.opciones[b]}
            </label>
          ))}
        </fieldset>
        <button type="button" className="boton" disabled={riesgos.size === 0 && escala === undefined} onClick={() => exportar('csv')}>{M.exportarCsv}</button>
        <button type="button" className="boton" disabled={riesgos.size === 0 && escala === undefined} onClick={() => exportar('xlsx')}>{M.exportarXlsx}</button>
        <button type="button" className="boton" onClick={cerrar}>{M.cerrar}</button>
      </header>
      <div className="mapa-cuerpo">
        {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
        {escala === undefined && (
          <p className="catalogo-vacio">
            {M.sinEscalas} <button type="button" className="boton" onClick={() => { cerrar(); onAbrirCatalogo(); }}>{M.abrirCatalogo}</button>
          </p>
        )}
        {escala !== undefined && vista.cells.length === 0 && <p className="catalogo-vacio">{M.sinRejilla(escala.name)}</p>}
        {vista.cells.length > 0 && (
          <div className="mapa-rejilla" onFocus={mostrar}>
            <table>
              <caption>{M.leyenda(escala!.name, M.opciones[basis])}</caption>
              <thead>
                <tr>
                  <th scope="col" className="mapa-esquina">{M.esquina}</th>
                  {vista.cells[0]!.map((c) => <th key={c.impact} scope="col"><span title={impacto[c.impact - 1]}>{`${c.impact} · ${impacto[c.impact - 1]}`}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {[...vista.cells].reverse().map((fila) => (
                  <tr key={fila[0]!.likelihood}>
                    <th scope="row"><span title={probabilidad[fila[0]!.likelihood - 1]}>{`${fila[0]!.likelihood} · ${probabilidad[fila[0]!.likelihood - 1]}`}</span></th>
                    {fila.map((c) => (
                      <td key={c.impact} className={c.band === null ? undefined : `mapa-banda-${pasoDeBanda(bandas, c.band, c.score)}`}>
                        <div className="mapa-casilla">
                          <span className="mapa-puntos">{c.score}</span>
                          {c.band !== null && <span className="mapa-nombre-banda">{c.band}</span>}
                          {c.risks.length > 0 && lista(`${c.likelihood},${c.impact}`, c.risks, EN_CASILLA)}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {listas.map((l) => (
          <section key={l.clave} className="mapa-lista" data-lista={l.clave} aria-labelledby={`${base}-${l.clave}`}>
            <h3 id={`${base}-${l.clave}`}>{l.titulo(l.ids.length)}</h3>
            {lista(l.clave, l.ids, EN_LISTA, l.detalle)}
          </section>
        ))}
      </div>
    </dialog>
  );
}
