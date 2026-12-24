/**
 * A map as an image (#797, RM-02 § 11): the SVG the diagram export path (`exportarDiagrama.ts`,
 * #451) writes, rasterises or prints when a map is on the canvas, drawn by the engine's
 * `renderMapSvg` — the same picture as the canvas, never a second exporter.
 *
 * The looks mirror the BPMN export: the SVG in the theme's colours (the `--diagram-*` tokens and the
 * scheme's palette strokes, § 2.6), PNG, PDF and print on paper (white fill, black stroke and text
 * for uncoloured nodes, the palette's light-canvas colours for the others).
 */
import { renderMapSvg, type MapRelations, type ProjectDocument } from '@lila-modeler/engine/project';
import { getLocale } from './i18n';

/** A design token resolved right now; `''` when it is not set. */
function token(nombre: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
}

/**
 * The SVG of map `mapId` of `documento` for `tipo`. `canvas` is the theme's scheme. Without the three
 * diagram tokens (no theme applied yet) the theme look falls back to paper colours, as `MapView` does.
 * #1167: `relations` draws the relations and numbers; every export of a map with object boxes gives them.
 */
export function svgDelMapa(documento: ProjectDocument, mapId: string, tipo: 'svg' | 'png' | 'pdf' | 'imprimir', canvas: 'light' | 'dark', relations?: MapRelations): string {
  const options = { locale: getLocale(), ...(relations === undefined ? {} : { relations }) };
  if (tipo !== 'svg') return renderMapSvg(documento, mapId, { look: 'paper', ...options });
  const fill = token('--diagram-fill');
  const stroke = token('--diagram-stroke');
  const label = token('--diagram-label');
  return renderMapSvg(documento, mapId, { look: 'theme', canvas, ...options, ...(fill && stroke && label ? { colors: { fill, stroke, label } } : {}) });
}
