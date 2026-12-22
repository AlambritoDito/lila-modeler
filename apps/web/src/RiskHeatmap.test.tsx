// @vitest-environment jsdom
/**
 * The risk heatmap (#785): `RiskHeatmap` over the synthetic Risk Hotel (`RiskHotel.fixture.ts`,
 * `docs/EXAMPLES_POLICY.md`). The acceptance values are literal; the sets are also checked against
 * the engine's `riskHeatmap` computed here on its own. The shell's side is `App.test.tsx`.
 */
import { riskHeatmap, riskHeatmapCsv, riskHeatmapWorkbook, type CatalogObject, type RiskBasis } from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from './i18n';
import { DATA_LEAK, LOST_KEYS, OVERBOOKING, RISK_CATALOG, SCALE, SCALE_5X5, SCALE_MISSING } from './RiskHotel.fixture';
import { EN_CASILLA, EN_LISTA, pasoDeBanda, RiskHeatmap } from './RiskHeatmap';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const M = T.mapaRiesgos;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.mapa-riesgos')!;

async function montar(catalogo: readonly CatalogObject[] = RISK_CATALOG, mostrarIds = false) {
  const boton = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(boton, contenedor);
  boton.focus();
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void>();
  const abrir = vi.fn<(id: string) => void>();
  const abrirCatalogo = vi.fn<() => void>();
  let cambiar!: (c: readonly CatalogObject[]) => void;
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    const [c, setC] = useState(catalogo);
    cambiar = setC;
    if (!abierto) return null;
    return <RiskHeatmap catalogo={c} mostrarIds={mostrarIds} onExportar={exportar} onAbrirRiesgo={abrir} onAbrirCatalogo={abrirCatalogo} onCerrar={() => setAbierto(false)} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return { boton, exportar, abrir, abrirCatalogo, cambiar: (c: readonly CatalogObject[]) => act(async () => { cambiar(c); }) };
}

async function pulsar(e: HTMLElement): Promise<void> { await act(async () => { e.click(); }); }
const residual = () => pulsar(dialogo().querySelectorAll<HTMLInputElement>('.mapa-base input')[1]!);
const boton = (texto: string): HTMLButtonElement => [...dialogo().querySelectorAll('button')].find((b) => b.textContent === texto)!;
const nombres = (raiz: ParentNode): string[] => [...raiz.querySelectorAll('button.catalogo-uso')].map((b) => b.textContent!);
/** The cell of a likelihood and an impact level (from 1), found by its row header and column. */
const casilla = (likelihood: number, impact: number): HTMLElement =>
  [...dialogo().querySelectorAll<HTMLElement>('tbody tr')].find((tr) => tr.querySelector('th')!.textContent!.startsWith(`${likelihood} `))!
    .querySelectorAll<HTMLElement>('td')[impact - 1]!;
const lee = (likelihood: number, impact: number) => {
  const c = casilla(likelihood, impact);
  return { puntos: c.querySelector('.mapa-puntos')!.textContent, banda: c.querySelector('.mapa-nombre-banda')?.textContent, riesgos: nombres(c) };
};
const lista = (clave: string): { titulo: string; entradas: string[] } | null => {
  const s = dialogo().querySelector(`[data-lista="${clave}"]`);
  return s && { titulo: s.querySelector('h3')!.textContent!, entradas: [...s.querySelectorAll('li')].map((li) => li.textContent!) };
};
const enCasillas = (): string[] => [...dialogo().querySelectorAll('tbody td')].flatMap(nombres);

describe('the Risk Hotel', () => {
  it('has no scale select, the headers, and the inherent cells and lists', async () => {
    await montar();
    expect(dialogo().querySelector('select')).toBeNull();
    expect([...dialogo().querySelectorAll('thead th')].slice(1).map((c) => c.textContent)).toEqual(['1 · Insignificant', '2 · Minor', '3 · Moderate', '4 · Major', '5 · Severe']);
    expect([...dialogo().querySelectorAll('tbody th')].map((c) => c.textContent)).toEqual(['5 · Almost certain', '4 · Likely', '3 · Possible', '2 · Unlikely', '1 · Rare']);
    expect(lee(4, 3)).toEqual({ puntos: '12', banda: 'High', riesgos: ['Overbooking'] });
    expect(lee(3, 5)).toEqual({ puntos: '15', banda: 'High', riesgos: ['Card fraud at the desk'] });
    expect(lee(2, 4)).toEqual({ puntos: '8', banda: 'Medium', riesgos: ['Archived records lost'] });
    expect(lee(5, 5)).toEqual({ puntos: '25', banda: 'Critical', riesgos: [] });
    expect(casilla(5, 5).className).toBe('mapa-banda-5');
    expect(casilla(1, 1).className).toBe('mapa-banda-1');
    expect(lista('sin-evaluar')).toEqual({ titulo: M.sinEvaluar(1), entradas: ['No-show without deposit'] });
    expect(lista('no-colocables')).toEqual({ titulo: M.noColocables(1), entradas: ['Lost key cards — inherent (6, 2) outside the scale'] });
    expect(lista('sin-escala')).toEqual({ titulo: M.escalaAusente(1), entradas: [`Guest data leak — ${SCALE_MISSING} · inherent (3, 3)`] });
    expect(dialogo().textContent).not.toMatch(/mitigat/i);
  });

  it('has the residual cells and lists, never a risk at its inherent cell', async () => {
    await montar();
    await residual();
    expect(lee(2, 2)).toEqual({ puntos: '4', banda: 'Low', riesgos: ['Lost key cards'] });
    expect(lee(2, 3)).toEqual({ puntos: '6', banda: 'Medium', riesgos: ['Overbooking'] });
    expect(enCasillas().sort()).toEqual(['Lost key cards', 'Overbooking']);
    expect(lista('sin-evaluar')!.entradas).toEqual(['Card fraud at the desk', 'No-show without deposit']);
    expect(lista('no-colocables')!.entradas).toEqual(['Archived records lost — residual incomplete (2, —)']);
    expect(lista('sin-escala')!.entradas).toEqual([`Guest data leak — ${SCALE_MISSING}`]);
  });

  it('shows every risk exactly once per basis, where riskHeatmap puts it', async () => {
    await montar();
    const nombre = new Map(RISK_CATALOG.filter((o) => o.type === 'risk').map((o) => [o.id, o.name]));
    for (const basis of ['inherent', 'residual'] as RiskBasis[]) {
      if (basis === 'residual') await residual();
      const vista = riskHeatmap(RISK_CATALOG, { scale: SCALE_5X5, basis });
      for (const c of vista.cells.flat()) expect(lee(c.likelihood, c.impact).riesgos, basis).toEqual(c.risks.map((id) => nombre.get(id)));
      const enListas = ['sin-evaluar', 'no-colocables', 'sin-escala'].flatMap((k) => [...dialogo().querySelectorAll(`[data-lista="${k}"] button.catalogo-uso`)].map((b) => b.textContent!));
      expect([...enCasillas(), ...enListas].sort(), basis).toEqual([...nombre.values()].sort());
    }
  });

  it('a second scale shows the select; choosing it shows its empty grid and the same missing scale list; deleting it falls back', async () => {
    const pequena: CatalogObject = { type: 'risk-scale', id: 'risk-scale-3x3', name: '3 × 3', revision: 1, likelihoodLevels: ['L1', 'L2', 'L3'], impactLevels: ['I1', 'I2', 'I3'] };
    const { cambiar } = await montar([...RISK_CATALOG, pequena]);
    const select = dialogo().querySelector('select')!;
    // The scale with risks is the one shown first, though the other sorts before it.
    expect(select.value).toBe(SCALE_5X5);
    await act(async () => { select.value = pequena.id; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(dialogo().querySelectorAll('tbody td')).toHaveLength(9);
    expect(enCasillas()).toEqual([]);
    // No bands: the score only, on the neutral cell.
    expect(lee(3, 3)).toEqual({ puntos: '9', banda: undefined, riesgos: [] });
    expect(casilla(3, 3).className).toBe('');
    expect(lista('sin-escala')!.entradas).toEqual([`Guest data leak — ${SCALE_MISSING} · inherent (3, 3)`]);
    await cambiar(RISK_CATALOG);
    expect(dialogo().querySelector('select')).toBeNull();
    expect(dialogo().querySelectorAll('tbody td')).toHaveLength(25);
  });

  it('activating a risk, in a cell or in a list, closes and asks for it; ids with Advanced', async () => {
    const a = await montar(RISK_CATALOG, true);
    await pulsar(boton(`Overbooking${OVERBOOKING}`));
    expect(a.abrir).toHaveBeenLastCalledWith(OVERBOOKING);
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(a.boton);
    for (const [texto, id] of [[`Archived records lost${'constructor'}`, 'constructor'], [`Lost key cards${LOST_KEYS}`, LOST_KEYS], [`Guest data leak${DATA_LEAK}`, DATA_LEAK]] as const) {
      const b = await montar(RISK_CATALOG, true);
      await pulsar(boton(texto));
      expect(b.abrir).toHaveBeenLastCalledWith(id);
    }
  });

  it('exports the CSV of the shown basis and the XLSX of both', async () => {
    const { exportar } = await montar();
    await residual();
    await pulsar(boton(M.exportarCsv));
    const vista = (basis: RiskBasis) => riskHeatmap(RISK_CATALOG, { scale: SCALE_5X5, basis });
    expect(exportar).toHaveBeenLastCalledWith('csv', riskHeatmapCsv(RISK_CATALOG, vista('residual'), 'en').text);
    await pulsar(boton(M.exportarXlsx));
    expect(exportar).toHaveBeenLastCalledWith('xlsx', riskHeatmapWorkbook(RISK_CATALOG, [vista('inherent'), vista('residual')], 'en').bytes);
  });

  it('is in Spanish, and Esc closes and gives the focus back', async () => {
    setLocale('es');
    const { boton: antes } = await montar();
    expect(dialogo().querySelector('h2')!.textContent).toBe(ES.mapaRiesgos.titulo);
    expect(lista('no-colocables')!.entradas).toEqual(['Lost key cards — inherente (6, 2) fuera de la escala']);
    await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(antes);
  });
});

describe('other catalogs', () => {
  it('without a scale says so, offers the catalog and still lists every risk', async () => {
    const sin = RISK_CATALOG.filter((o) => o.type !== 'risk-scale');
    const { abrirCatalogo } = await montar(sin);
    expect(dialogo().querySelector('table')).toBeNull();
    expect(dialogo().textContent).toContain(M.sinEscalas);
    const listados = [...dialogo().querySelectorAll('[data-lista] button.catalogo-uso')];
    expect(listados).toHaveLength(sin.filter((o) => o.type === 'risk').length);
    await pulsar(boton(M.abrirCatalogo));
    expect(abrirCatalogo).toHaveBeenCalledOnce();
  });

  it('shows the stored text of a level that is not a number, never a blank or a dash for it', async () => {
    const riesgo = (id: string, extra: object): CatalogObject => ({ type: 'risk', id, name: id, revision: 1, scaleRef: SCALE_5X5, ...extra });
    await montar([SCALE, riesgo('a', { inherentLikelihood: '1', inherentImpact: '2' }), riesgo('b', { inherentLikelihood: 'x'.repeat(50), inherentImpact: 2 })]);
    expect(lista('no-colocables')!.entradas).toEqual([
      'a — inherent ("1", "2") outside the scale', `b — inherent ("${'x'.repeat(19)}…", 2) outside the scale`,
    ]);
  });

  it('draws a full cell and a long list in steps', async () => {
    const riesgo = (n: number, extra: object): CatalogObject => ({ type: 'risk', id: `risk-${n}`, name: `R ${String(n).padStart(4, '0')}`, revision: 1, scaleRef: SCALE_5X5, ...extra });
    await montar([SCALE,
      ...Array.from({ length: 500 }, (_, n) => riesgo(n, { inherentLikelihood: 1, inherentImpact: 1 })),
      ...Array.from({ length: 300 }, (_, n) => riesgo(1000 + n, {}))]);
    expect(nombres(casilla(1, 1))).toHaveLength(EN_CASILLA);
    const enCasilla = boton(M.mas(EN_CASILLA, 500));
    enCasilla.focus();
    await pulsar(enCasilla);
    expect(nombres(casilla(1, 1))).toHaveLength(EN_CASILLA + 200);
    // The focus is on the first new risk, not on <body>.
    expect(document.activeElement).toBe(casilla(1, 1).querySelectorAll('button.catalogo-uso')[EN_CASILLA]);
    expect(lista('sin-evaluar')!.entradas).toHaveLength(EN_LISTA);
    const enLista = boton(M.mas(EN_LISTA, 300));
    enLista.focus();
    await pulsar(enLista);
    expect(lista('sin-evaluar')!.entradas).toHaveLength(300);
    expect(enLista.isConnected).toBe(false);
    expect(document.activeElement).toBe(dialogo().querySelectorAll('[data-lista="sin-evaluar"] li button')[EN_LISTA]);
  });

  it.each([
    [1, [1]], [2, [1, 5]], [3, [1, 3, 5]], [4, [1, 2, 4, 5]], [5, [1, 2, 3, 4, 5]], [7, [1, 2, 2, 3, 4, 4, 5]],
  ])('maps %i bands to the ramp steps %j', (k, pasos) => {
    const bands = Array.from({ length: k }, (_, j) => ({ name: `b${j}`, from: j + 1 }));
    expect(bands.map((b) => pasoDeBanda(bands, b.name, b.from))).toEqual(pasos);
  });

  it('tells two bands of one name apart by where they start', () => {
    const bands = [{ name: 'Low', from: 1 }, { name: 'Mid', from: 5 }, { name: 'Low', from: 9 }];
    expect([1, 5, 9, 25].map((s) => pasoDeBanda(bands, s >= 5 && s < 9 ? 'Mid' : 'Low', s))).toEqual([1, 3, 5, 5]);
  });
});
