// @vitest-environment jsdom
/** The line of a KPI series (#969, RM-05 § 6.3). */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from './i18n';
import { KpiLine, marcasY } from './KpiLine';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desmontar: Array<() => void> = [];
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

function montar(points: readonly { date: string; value: number }[], target?: number): SVGSVGElement {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  act(() => { raiz.render(<KpiLine points={points} target={target} unit="min" titulo="Check-in time" ancho={600} />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); });
  return contenedor.querySelector('svg')!;
}
const puntos = (svg: SVGSVGElement): [number, number][] =>
  [...svg.querySelectorAll('.kpi-punto')].map((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))]);
const metaY = (svg: SVGSVGElement): number => Number(svg.querySelector('.kpi-meta line')!.getAttribute('y1'));

describe('the line', () => {
  it('joins the points by date, shows the target and says the last value and its date', () => {
    const svg = montar([{ date: '2026-09-30', value: 6 }, { date: '2026-10-31', value: 5.2 }, { date: '2026-12-31', value: 4.6 }], 4);
    const [a, b, c] = puntos(svg);
    // 31 days then 61: the dates, not the order, space them.
    expect((c![0] - b![0]) / (b![0] - a![0])).toBeCloseTo(61 / 31);
    expect(svg.querySelector('polyline')!.getAttribute('points')).toBe(puntos(svg).map((p) => p.join(',')).join(' '));
    expect(metaY(svg)).toBeGreaterThan(c![1]);
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.querySelector('title')!.textContent).toBe('Check-in time');
    expect(svg.querySelector('desc')!.textContent).toBe('3 values, from 2026-09-30 to 2026-12-31. Last value on the line: 4.6 min, 2026-12-31. Target: 4 min.');
    expect(svg.querySelector('.kpi-meta text')!.textContent).toBe('Target 4 min');
  });

  it('draws one value as one point, without a line', () => {
    const svg = montar([{ date: '2026-11-30', value: 1.5 }]);
    expect(puntos(svg)).toHaveLength(1);
    expect(svg.querySelector('polyline')).toBeNull();
    expect(svg.querySelector('.kpi-meta')).toBeNull();
    expect(svg.textContent).toContain('No target.');
  });

  it('keeps a target far from the values, negative values and equal values inside the plot', () => {
    for (const [points, target] of [
      [[{ date: '2026-01-01', value: -5 }, { date: '2026-01-02', value: -3 }], 100],
      [[{ date: '2026-01-01', value: 7 }, { date: '2026-01-02', value: 7 }], 7],
      [[{ date: '2026-01-01', value: 0 }], undefined],
      [[{ date: '2026-01-01', value: -1.7e308 }, { date: '2026-01-02', value: 1.7e308 }], 0],
    ] as const) {
      const svg = montar(points, target);
      const alto = Number(svg.getAttribute('height'));
      const ys = [...puntos(svg).map((p) => p[1]), ...(target === undefined ? [] : [metaY(svg)])];
      for (const y of ys) { expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(alto); }
      expect(svg.innerHTML).not.toMatch(/NaN|Infinity/);
    }
  });

  it('has round marks that hold both ends', () => {
    expect(marcasY(4, 5.2)).toEqual([4, 4.5, 5, 5.5]);
    expect(marcasY(-5, 100)[0]).toBeLessThanOrEqual(-5);
    expect(marcasY(7, 7).length).toBeGreaterThan(1);
  });
});
