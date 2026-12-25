// @vitest-environment jsdom
/**
 * `svgDelMapa` (#797, RM-02 § 11): which SVG a map export writes — the theme look for SVG, paper for
 * PNG, PDF and print — on the Hotel maps of #775, and the time bound at the format's limits.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MAP_LINKS, MAP_NODES, MAP_PALETTE, mapRelations, renderMapSvg, usageIndex, withMaps, type MapDocument, type MapLink, type MapNode } from '@lila-modeler/engine/project';
import { APPLICATIONS_MAP_ID, mapKindsHotel } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { svgDelMapa } from './exportarMapa';
import { setLocale } from './i18n';
import { HOTEL_MAP_ID, hotelWithMapsDocument } from './maps.fixture';

const TOKENS = { '--diagram-fill': '#1F1A36', '--diagram-stroke': '#EDE7FF', '--diagram-label': '#F5F1FF' } as const;
const conTokens = (): void => { for (const [k, v] of Object.entries(TOKENS)) document.documentElement.style.setProperty(k, v); };
afterEach(() => { for (const k of Object.keys(TOKENS)) document.documentElement.style.removeProperty(k); });

/** The fill painted at map point (`x`, `y`): the last node rectangle (paint order) that holds it. */
function rellenoEn(svg: string, x: number, y: number): string | null {
  const hoja = new DOMParser().parseFromString(svg, 'image/svg+xml');
  let relleno: string | null = null;
  for (const r of hoja.querySelectorAll('[data-map-node] > rect')) {
    const [rx, ry, ancho, alto] = ['x', 'y', 'width', 'height'].map((a) => Number(r.getAttribute(a)));
    if (r.getAttribute('fill') !== 'none' && x >= rx! && x <= rx! + ancho! && y >= ry! && y <= ry! + alto!) relleno = r.getAttribute('fill');
  }
  return relleno;
}

describe('svgDelMapa', () => {
  const doc = hotelWithMapsDocument();

  it('SVG: renderMapSvg in the theme look with the resolved diagram tokens and the scheme', () => {
    conTokens();
    const colors = { fill: TOKENS['--diagram-fill'], stroke: TOKENS['--diagram-stroke'], label: TOKENS['--diagram-label'] };
    for (const canvas of ['light', 'dark'] as const) {
      expect(svgDelMapa(doc, HOTEL_MAP_ID, 'svg', canvas)).toBe(renderMapSvg(doc, HOTEL_MAP_ID, { look: 'theme', canvas, colors }));
    }
    // The dark scheme draws a coloured node with the palette's dark stroke, as the canvas does (§ 2.6).
    expect(svgDelMapa(doc, HOTEL_MAP_ID, 'svg', 'dark')).toContain(`stroke="${MAP_PALETTE.green.strokeDark}"`);
  });

  it('SVG without a theme applied yet: the theme look on paper colours, as MapView draws it', () => {
    expect(svgDelMapa(doc, HOTEL_MAP_ID, 'svg', 'light')).toBe(renderMapSvg(doc, HOTEL_MAP_ID, { look: 'theme', canvas: 'light' }));
  });

  it('PNG, PDF and print: the paper SVG whatever the theme and scheme', () => {
    conTokens();
    const papel = renderMapSvg(doc, HOTEL_MAP_ID, { look: 'paper' });
    for (const tipo of ['png', 'pdf', 'imprimir'] as const) for (const canvas of ['light', 'dark'] as const) expect(svgDelMapa(doc, HOTEL_MAP_ID, tipo, canvas), `${tipo} ${canvas}`).toBe(papel);
    expect(papel).toContain('<rect x="');
    expect(papel).not.toContain(TOKENS['--diagram-fill']);
  });

  it('the paper SVG paints Check-in white, Guest stay and Archive in their palette fills at the PNG check points', () => {
    const papel = svgDelMapa(doc, HOTEL_MAP_ID, 'png', 'dark');
    expect([rellenoEn(papel, 86, 246), rellenoEn(papel, 790, 206), rellenoEn(papel, 474, 474)]).toEqual(['#FFFFFF', '#BBDEFB', '#C8E6C9']);
    // The PNG is 2× this size (`aPng`): the size comes from the SVG's own width and height.
    expect(/^<svg[^>]* width="(\d+)" height="(\d+)"/.test(papel)).toBe(true);
  });

  it('with the relations (#1167), every format has the lines and the numbers, in the language on screen', async () => {
    const hotel = mapKindsHotel();
    const r = mapRelations(hotel, APPLICATIONS_MAP_ID, await usageIndex(hotel));
    for (const tipo of ['svg', 'png', 'pdf', 'imprimir'] as const) {
      const svg = svgDelMapa(hotel, APPLICATIONS_MAP_ID, tipo, 'light', r);
      expect(svg.match(/data-map-relation="/g), tipo).toHaveLength(2);
      expect(svg).toContain('Used by 1 process');
    }
    setLocale('es');
    expect(svgDelMapa(hotel, APPLICATIONS_MAP_ID, 'png', 'light', r)).toContain('Lo usa 1 proceso');
    setLocale('en');
    expect(svgDelMapa(hotel, APPLICATIONS_MAP_ID, 'png', 'light')).not.toContain('data-map-relation');
  });

  it('a map at the format bounds (2,000 nodes, 4,000 links) exports as SVG and paper in under 5 s', () => {
    conTokens();
    const nombre = `${'word '.repeat(80)}${'x'.repeat(200)}`;
    const nodes: MapNode[] = Array.from({ length: MAP_NODES }, (_, i) => ({
      id: `node-b${i}`, kind: i % 10 === 0 ? 'group' : 'process', name: nombre,
      x: (i % 50) * 200, y: Math.floor(i / 50) * 100, width: 160, height: 60,
      ...(i % 10 === 0 || i === 1 ? {} : { parent: `node-b${i - (i % 10)}` }),
    }));
    const links: MapLink[] = Array.from({ length: MAP_LINKS }, (_, i) => ({
      id: `link-b${i}`, kind: 'flow', from: `node-b${i % MAP_NODES}`, to: `node-b${(i * 7 + 3) % MAP_NODES}`, name: 'feeds', waypoints: [{ x: -500, y: i }],
    }));
    const grande: MapDocument = { formatVersion: 1, id: 'map-b0unds000001', name: 'Bounds', revision: 1, nodes, links };
    const conGrande = withMaps(doc, [grande]);
    for (const tipo of ['svg', 'png'] as const) {
      const inicio = performance.now();
      const svg = svgDelMapa(conGrande, grande.id, tipo, 'light');
      expect(performance.now() - inicio, tipo).toBeLessThan(5000);
      expect(svg.startsWith('<svg')).toBe(true);
    }
  });
});

it('the words the engine writes are in the language of the app, in every format (#1165)', () => {
  const doc = mapKindsHotel();
  setLocale('es');
  for (const tipo of ['svg', 'png', 'pdf', 'imprimir'] as const) expect(svgDelMapa(doc, APPLICATIONS_MAP_ID, tipo, 'light'), tipo).toContain('>Sistema</tspan>');
  setLocale('en');
  expect(svgDelMapa(doc, APPLICATIONS_MAP_ID, 'png', 'light')).toContain('>System</tspan>');
});
