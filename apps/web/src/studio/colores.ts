/**
 * The seven colours Studio derives from a theme (#1101, design 4.5). A theme only promises
 * readable text; where a token falls short of its role here, it moves towards `fg.primary` only
 * as far as needed, so a theme that passes keeps its own value, as written. They go on the root
 * of Studio, never on `:root`: Classic cannot see them and no token changes.
 */
import type { Theme } from '../theme/applyTheme';
import type { TokenName } from '../theme/tokens';
// What `tokens.css` paints for a token the theme leaves out (`theme.test.ts` keeps them equal).
import porDefecto from '../theme/themes/eva-01.json';

export type Derivado = '--ok' | '--warn' | '--err' | '--edge' | '--dia-sel' | '--dia-flow' | '--field-line';

/** Red, green, blue (0–255) and alpha (0–1). */
type Color = readonly [number, number, number, number];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const BLANCO: Color = [255, 255, 255, 1];
const NEGRO: Color = [0, 0, 0, 1];

/** `null` when it is not a hex colour, which is all `docs/THEMES.md` allows. */
function leer(valor: unknown): Color | null {
  const cuerpo = typeof valor === 'string' ? HEX.exec(valor.trim())?.[1] : undefined;
  if (cuerpo === undefined) return null;
  const largo = cuerpo.length < 6 ? [...cuerpo].map((c) => c + c).join('') : cuerpo;
  const n = (i: number): number => Number.parseInt(largo.slice(i, i + 2), 16);
  return [n(0), n(2), n(4), largo.length === 8 ? n(6) / 255 : 1];
}

/** `b` over `a` at `t` (0–1); opaque. */
const mezclar = (a: Color, b: Color, t: number): Color => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
  1,
];
const sobre = (color: Color, fondo: Color): Color => mezclar(fondo, color, color[3]);

function luminancia([r, g, b]: Color): number {
  const l = (n: number): number => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * l(r) + 0.7152 * l(g) + 0.0722 * l(b);
}

function contraste(a: Color, b: Color): number {
  const [x, y] = [luminancia(a), luminancia(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const hex = (c: Color): string => `#${c.slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;

export function derivar(tokens: Theme['tokens']): Record<Derivado, string> {
  const texto = (t: TokenName): string => {
    const valor = tokens[t];
    return leer(valor) ? valor!.trim() : (porDefecto.tokens as Record<string, string>)[t]!;
  };
  const color = (t: TokenName, fondo: Color): Color => sobre(leer(texto(t))!, fondo);

  const base = color('bg.base', BLANCO);
  const panel = color('bg.surface', base);
  const fila = color('bg.hover', panel);
  const lienzo = color('canvas.bg', base);
  const figura = color('diagram.fill', lienzo);
  const fg = color('fg.primary', panel);

  /** `escrito` is returned untouched when it already passes on every one of `fondos`. */
  const hasta = (desde: Color, necesita: number, fondos: readonly Color[], escrito = hex(desde)): string => {
    const peor = (c: Color): number => Math.min(...fondos.map((f) => contraste(sobre(c, f), f)));
    if (peor(desde) >= necesita) return escrito;
    const origen = sobre(desde, fondos[0]!);
    const pasos = Array.from({ length: 20 }, (_, i) => mezclar(origen, fg, (i + 1) / 20));
    // A theme whose own text cannot get there (all one colour): the best there is, black or white included.
    const mejor = pasos.find((c) => peor(c) >= necesita)
      ?? [origen, ...pasos, NEGRO, BLANCO].reduce((a, b) => (peor(b) > peor(a) ? b : a));
    return hex(mejor);
  };
  const token = (t: TokenName, necesita: number, fondos: readonly Color[]): string =>
    hasta(leer(texto(t))!, necesita, fondos, texto(t));

  return {
    // Text, on a panel and on a selected row.
    '--ok': token('status.success', 4.6, [panel, fila]),
    '--warn': token('status.warning', 4.6, [panel, fila]),
    '--err': token('status.error', 4.6, [panel, fila]),
    // Lines and marks.
    '--edge': token('accent.primary', 3.1, [panel, base]),
    '--dia-sel': token('diagram.selected', 3.1, [figura, lienzo]),
    // A diagram without a pool draws its flows straight on the canvas.
    '--dia-flow': token('diagram.connection', 3.1, [figura, lienzo]),
    '--field-line': hasta(mezclar(panel, color('fg.muted', panel), 0.72), 3.1, [panel, base]),
  };
}

/** Writes them on the root of Studio. Call it after `applyTheme`, with the same tokens. */
export function aplicarColores(raiz: HTMLElement, tokens: Theme['tokens']): void {
  for (const [variable, valor] of Object.entries(derivar(tokens))) raiz.style.setProperty(variable, valor);
  // Native menus, scrollbars and pickers follow the panel.
  const fondo = leer(tokens['bg.surface']) ?? leer(porDefecto.tokens['bg.surface'])!;
  raiz.style.colorScheme = luminancia(fondo) < 0.2 ? 'dark' : 'light';
}
