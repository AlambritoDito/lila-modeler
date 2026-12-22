// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Theme } from '../theme/applyTheme';
import { COLOR_TOKEN_NAMES } from '../theme/tokens';
import { aplicarColores, derivar, type Derivado } from './colores';

const leer = (ruta: string): string => readFileSync(resolve(__dirname, ruta), 'utf8');
const INTEGRADOS = ['lila-light', 'lila-dark', 'papel', 'tieso', 'eva-01', 'akira', 'montana'] as const;
const temas = INTEGRADOS.map((id) => [id, (JSON.parse(leer(`../theme/themes/${id}.json`)) as Theme).tokens] as const);

// Its own arithmetic, on purpose: not the one under test.
function canales(v: string): number[] {
  let h = v.slice(1);
  if (h.length < 6) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4, 6].map((i) => (i < h.length ? Number.parseInt(h.slice(i, i + 2), 16) : 255));
}
function ratio(color: string, fondo: string): number {
  const f = canales(fondo);
  const c = canales(color);
  const lum = (v: number[]): number => {
    const [r, g, b] = v.map((n) => { const x = n / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const x = lum(f.map((n, i) => n + (c[i]! - n) * (c[3]! / 255)).slice(0, 3));
  const y = lum(f.slice(0, 3));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** A translucent ground (the risk bands of some themes) as it shows on a panel. */
function opaco(color: string, debajo: string): string {
  const [c, d] = [canales(color), canales(debajo)];
  return `#${[0, 1, 2].map((i) => Math.round(d[i]! + (c[i]! - d[i]!) * (c[3]! / 255)).toString(16).padStart(2, '0')).join('')}`;
}

/** The rows of the table of design 4.5: what is painted, on what, and what it needs. */
const PARES: readonly (readonly [string, string, string, number])[] = [
  ['text on a panel', 'fg.primary', 'bg.surface', 4.5],
  ['text on the frame', 'fg.primary', 'bg.base', 4.5],
  ['text on a selected row', 'fg.primary', 'bg.hover', 4.5],
  ['secondary text on a panel', 'fg.muted', 'bg.surface', 4.5],
  ['secondary text on the frame', 'fg.muted', 'bg.base', 4.5],
  ['secondary text on a selected row', 'fg.muted', 'bg.hover', 4.5],
  ['main button', 'fg.onAccent', 'accent.primary', 4.5],
  ['field boundary', '--field-line', 'bg.surface', 3],
  ['field boundary, inside', '--field-line', 'bg.base', 3],
  ['focus ring', 'fg.primary', 'bg.surface', 3],
  ['selected edge', '--edge', 'bg.surface', 3],
  ['selection on the diagram', '--dia-sel', 'diagram.fill', 3],
  ['flow on the diagram', '--dia-flow', 'diagram.fill', 3],
  ['flow on the canvas', '--dia-flow', 'canvas.bg', 3],
  ['diagram label', 'diagram.label', 'diagram.fill', 4.5],
  ['error text', '--err', 'bg.surface', 4.5],
  ['error on a selected row', '--err', 'bg.hover', 4.5],
  ['warning text', '--warn', 'bg.surface', 4.5],
  ['warning on a selected row', '--warn', 'bg.hover', 4.5],
  ['success text', '--ok', 'bg.surface', 4.5],
  ['success on a selected row', '--ok', 'bg.hover', 4.5],
  ...[1, 2, 3, 4, 5].map((n) => [`risk band ${n}`, 'fg.primary', `risk.band.${n}`, 4.5] as const),
];

describe('derived colours of Studio', () => {
  it.each(temas)('the table of 4.5 holds in %s', (_id, tokens) => {
    const d = derivar(tokens) as Record<string, string>;
    const valor = (n: string): string => d[n] ?? (tokens as Record<string, string>)[n]!;
    const bajos = PARES.filter(([, a, b, necesita]) => ratio(valor(a), opaco(valor(b), tokens['bg.surface']!)) < necesita).map(([n]) => n);
    expect(bajos).toEqual([]);
  });

  it.each(temas)('a token of %s that passes is kept as written', (_id, tokens) => {
    const d = derivar(tokens);
    const t = tokens as Record<string, string>;
    const casos: [Derivado, string, string[], number][] = [
      ['--ok', 'status.success', ['bg.surface', 'bg.hover'], 4.6],
      ['--warn', 'status.warning', ['bg.surface', 'bg.hover'], 4.6],
      ['--err', 'status.error', ['bg.surface', 'bg.hover'], 4.6],
      ['--edge', 'accent.primary', ['bg.surface', 'bg.base'], 3.1],
      ['--dia-sel', 'diagram.selected', ['diagram.fill', 'canvas.bg'], 3.1],
      ['--dia-flow', 'diagram.connection', ['diagram.fill', 'canvas.bg'], 3.1],
    ];
    for (const [variable, token, fondos, necesita] of casos) {
      const pasa = fondos.every((f) => ratio(t[token]!, t[f]!) >= necesita);
      expect(d[variable] === t[token], `${variable} (passes: ${pasa})`).toBe(pasa);
    }
  });

  it('a theme whose accent equals its panel gets a visible selection', () => {
    for (const [, base] of temas) {
      const tokens = { ...base, 'accent.primary': base['bg.surface']! };
      const { '--edge': borde } = derivar(tokens);
      expect(ratio(borde, tokens['bg.surface']!)).toBeGreaterThanOrEqual(3);
      expect(ratio(borde, tokens['bg.base']!)).toBeGreaterThanOrEqual(3);
    }
  });

  it('a theme of one colour, and one whose text is its panel, still get something visible', () => {
    for (const unico of ['#000000', '#ffffff', '#777777', '#7028f0']) {
      const d = derivar(Object.fromEntries(COLOR_TOKEN_NAMES.map((n) => [n, unico])));
      // Black or white, whichever is further: at least 4.5 : 1 exists against any colour.
      for (const v of Object.values(d)) expect(ratio(v, unico)).toBeGreaterThanOrEqual(4.5);
    }
    const [, claro] = temas[0]!;
    const sinTexto = derivar({ ...claro, 'fg.primary': claro['bg.surface']! });
    for (const v of Object.values(sinTexto)) expect(ratio(v, claro['bg.surface']!)).toBeGreaterThanOrEqual(3);
  });

  it('a missing or unreadable token takes the fallback of tokens.css', () => {
    const eva = temas.find(([id]) => id === 'eva-01')![1];
    expect(derivar({})).toEqual(derivar(eva));
    const rotos = Object.fromEntries(COLOR_TOKEN_NAMES.map((n, i) => [n, ['', 'red', '#12', '#gggggg'][i % 4]!]));
    expect(derivar(rotos)).toEqual(derivar(eva));
    const { 'status.warning': _, ...sinAviso } = temas[0]![1];
    expect(derivar(sinAviso)['--warn']).toBe(derivar({ ...sinAviso, 'status.warning': eva['status.warning']! })['--warn']);
  });

  it('reads short and translucent hex', () => {
    const d = derivar({ 'bg.base': '#fff', 'bg.surface': '#ffff', 'bg.hover': '#eee', 'fg.primary': '#000', 'status.error': '#ff000010' });
    expect(ratio(d['--err'], '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('writes on the element it is given and not on :root', () => {
    const raiz = document.createElement('div');
    aplicarColores(raiz, temas[0]![1]);
    expect(raiz.style.getPropertyValue('--edge')).toBe(temas[0]![1]['accent.primary']);
    expect(raiz.style.colorScheme).toBe('light');
    expect(document.documentElement.getAttribute('style')).toBeNull();
  });
});

describe('base.css', () => {
  const css = leer('base.css').replace(/\/\*[\s\S]*?\*\//g, '');

  /** Every selector on its own: commas inside :where() or :is() do not separate them. */
  const selectores = [...css.matchAll(/([^{};]+)\{/g)]
    .map((m) => m[1]!.trim())
    .filter((s) => !s.startsWith('@'))
    .flatMap((lista) => {
      let fondo = 0;
      return [...lista].reduce((partes, c) => {
        fondo += c === '(' ? 1 : c === ')' ? -1 : 0;
        if (c === ',' && fondo === 0) partes.push('');
        else partes[partes.length - 1] += c;
        return partes;
      }, ['']);
    })
    .map((s) => s.trim());

  it('has no selector without .studio', () => {
    expect(selectores.length).toBeGreaterThan(50);
    expect(selectores.filter((s) => !/^\.studio(?![\w-])/.test(s))).toEqual([]);
  });

  it('lets no disabled control answer the pointer', () => {
    const conPuntero = selectores.filter((s) => /:(hover|active)/.test(s));
    expect(conPuntero.length).toBeGreaterThan(8);
    expect(conPuntero.filter((s) => !s.includes(":where(:disabled, [aria-disabled='true']"))).toEqual([]);
  });

  it('draws no text under 11 px in any density', () => {
    const tamanos = [...css.matchAll(/(?:--fs[\w-]*|font-size|font):\s*([^;}]+)/g)]
      .flatMap((m) => [...m[1]!.matchAll(/([\d.]+)(px|em|rem|%|pt)\b/g)])
      .map((m) => (m[2] === 'px' ? Number(m[1]) : NaN));
    expect(tamanos.length).toBeGreaterThan(5);
    expect(tamanos.filter((n) => !(n >= 11))).toEqual([]);
  });
});
