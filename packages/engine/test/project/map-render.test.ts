/**
 * `renderMapSvg` (RM-02 §§ 2.2, 2.4, 2.6, 8.2, 11; #783) on the Hotel maps of #775: paint order,
 * names resolved from targets, the link path, the paper and theme looks, broken references, ids
 * named like `Object.prototype` members, the golden SVG, and the time bounds.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { wrapText } from '../../src/bpmn/render-svg.js';
import {
  decodeLilaArchive,
  MAP_LINKS,
  MAP_NODES,
  MapError,
  processesOf,
  renderMapSvg,
  serializeMap,
  withMaps,
  withProcesses,
  type MapDocument,
  type MapLink,
  type MapNode,
  type ProjectDocument,
} from '../../src/project/index.js';
import { HOTEL_MAP_ID, hotelWithMaps } from './fixtures/maps-hotel.js';

const GOLDEN = fileURLToPath(new URL('./golden/hotel-map.paper.svg', import.meta.url));
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const documentOf = (variant?: Parameters<typeof hotelWithMaps>[0]): ProjectDocument => decodeLilaArchive(hotelWithMaps(variant)).document;
const dom = new JSDOM('');

function parse(svg: string): Document {
  const xml = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(xml.getElementsByTagName('parsererror')).toHaveLength(0);
  return xml as unknown as Document;
}

/** The `<g data-map-node="id">` of `svg`. */
function nodeOf(xml: Document, id: string): Element {
  const g = [...xml.querySelectorAll('g[data-map-node]')].find((e) => e.getAttribute('data-map-node') === id);
  if (g === undefined) throw new Error(`no node ${id}`);
  return g;
}

const rectOf = (xml: Document, id: string): Record<string, string | null> => {
  const rect = nodeOf(xml, id).querySelector('rect')!;
  return Object.fromEntries(['x', 'y', 'width', 'height', 'fill', 'stroke', 'stroke-dasharray'].map((a) => [a, rect.getAttribute(a)]));
};
const textOf = (xml: Document, id: string): string => [...nodeOf(xml, id).querySelectorAll('tspan')].map((t) => t.textContent).join(' ');
const textFill = (xml: Document, id: string): string | null | undefined => nodeOf(xml, id).querySelector('text')?.getAttribute('fill');

describe('renderMapSvg on the Hotel map', () => {
  const document = documentOf();
  const svg = renderMapSvg(document, HOTEL_MAP_ID);
  const xml = parse(svg);

  it('is XML with square rectangles, nodes in paint order, then links', () => {
    expect(svg).not.toMatch(/\brx=|\bry=/);
    expect([...xml.querySelectorAll('g[data-map-node]')].map((g) => g.getAttribute('data-map-node'))).toEqual([
      'node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001',
    ]);
    const groups = [...xml.querySelectorAll('g[data-map-node], g[data-map-link]')];
    expect(groups.at(-1)!.getAttribute('data-map-link')).toBe('link-1n2out000001');
    expect(xml.querySelectorAll('g[data-map-link]')).toHaveLength(1);
    expect(rectOf(xml, 'node-ch3ck1n00001')).toMatchObject({ x: '80', y: '240', width: '160', height: '60' });
  });

  it('shows the current names of targets, its own name, and a placeholder name', () => {
    expect(textOf(xml, 'node-ch3ck1n00001')).toBe('Check-in');
    expect(textOf(xml, 'node-ch3ck0ut0001')).toBe('Check-out');
    expect(textOf(xml, 'node-b1ll1ng00001')).toBe('Billing');
    expect(textOf(xml, 'node-arch1v300001')).toBe('Archive');
    expect(textOf(xml, 'node-b4ck0ff1c301')).toBe('Back office');
    expect(textOf(xml, 'node-pl4nn1ng0001')).toBe('Plan the season');
    expect(textOf(xml, 'node-n0t3l4b3l001')).toBe('Draft for the 2027 season');
    expect(svg).not.toContain('stroke-dasharray');
  });

  it('follows a rename of the process; the map itself does not change', () => {
    const renamed = withProcesses(document, processesOf(document).map((p) => (p.id === 'process-h1chk1n0a2b3' ? { ...p, name: 'Arrival' } : p)));
    const after = parse(renderMapSvg(renamed, HOTEL_MAP_ID));
    expect(textOf(after, 'node-ch3ck1n00001')).toBe('Arrival');
    const map = (d: ProjectDocument): MapDocument => d.maps!.find((m) => m.id === HOTEL_MAP_ID)!;
    expect(serializeMap(map(renamed))).toBe(serializeMap(map(document)));
  });

  it('draws the link from border to border with an arrowhead into E and its name at the middle', () => {
    const link = xml.querySelector('g[data-map-link]')!;
    expect(link.querySelector('polyline')!.getAttribute('points')).toBe('240,270 320,270');
    expect(link.querySelector('polygon')!.getAttribute('points')!.startsWith('320,270 ')).toBe(true);
    const name = link.querySelector('tspan')!;
    expect(name.textContent).toBe('guest stays');
    expect(Number(name.getAttribute('x'))).toBe(280);
    expect(Math.abs(Number(name.getAttribute('y')) - 270)).toBeLessThan(20);
  });

  it('paper look: palette entries for coloured nodes, white and black for the others', () => {
    expect(rectOf(xml, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#0D4372' });
    expect(rectOf(xml, 'node-arch1v300001')).toMatchObject({ fill: '#C8E6C9', stroke: '#205022' });
    expect(rectOf(xml, 'node-supp0rt00001')).toMatchObject({ fill: '#E0E0E0', stroke: '#424242' });
    expect(rectOf(xml, 'node-ch3ck1n00001')).toMatchObject({ fill: '#FFFFFF', stroke: '#000000' });
    expect(textFill(xml, 'node-ch3ck1n00001')).toBe('#000000');
  });

  it('theme look on a dark canvas: the theme tokens, the palette fill, dark stroke and text', () => {
    const dark = parse(renderMapSvg(document, HOTEL_MAP_ID, { look: 'theme', canvas: 'dark', colors: { fill: '#1E1E1E', stroke: '#DDDDDD', label: '#EEEEEE' } }));
    expect(rectOf(dark, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#64B5F6' });
    expect(textFill(dark, 'node-c0r3gr0up001')).toBe('#0D4372');
    expect(rectOf(dark, 'node-ch3ck1n00001')).toMatchObject({ fill: '#1E1E1E', stroke: '#DDDDDD' });
    expect(textFill(dark, 'node-ch3ck1n00001')).toBe('#EEEEEE');
    const light = parse(renderMapSvg(document, HOTEL_MAP_ID, { look: 'theme', colors: { fill: '#FAFAFA', stroke: '#222222', label: '#111111' } }));
    expect(rectOf(light, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#0D4372' });
  });

  it('an unknown colour token is drawn as absent', () => {
    const values = parse(renderMapSvg(documentOf('values'), HOTEL_MAP_ID));
    expect(rectOf(values, 'node-arch1v300001')).toMatchObject({ fill: '#FFFFFF', stroke: '#000000' });
  });

  it('the viewBox holds every drawn node, and width and height are set', () => {
    const root = xml.documentElement;
    const [x, y, w, h] = root.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
    expect(x <= 40 && y <= 40 && x + w >= 800 && y + h >= 564).toBe(true);
    expect(Number(root.getAttribute('width'))).toBe(w);
    expect(Number(root.getAttribute('height'))).toBe(h);
  });

  it('draws a group name 8 units in from the top-left corner and a label from its corner', () => {
    const group = nodeOf(xml, 'node-m4n4g3m3nt01').querySelector('tspan')!;
    expect(group.getAttribute('x')).toBe('48');
    expect(Number(group.getAttribute('y'))).toBeGreaterThan(48);
    expect(nodeOf(xml, 'node-n0t3l4b3l001').querySelector('tspan')!.getAttribute('x')).toBe('40');
  });

  it('keeps fractions as read (Back office, hand-formatted)', () => {
    const backOffice = parse(renderMapSvg(document, 'map-b4ck0ff1c3x9'));
    expect(rectOf(backOffice, 'node-b1ll1ng00002').x).toBe('80.5');
    expect(textOf(backOffice, 'node-b1ll1ng00002')).toBe('Billing');
  });

  it('matches the golden SVG byte for byte (LILA_UPDATE_GOLDEN=1 rewrites it)', () => {
    if (process.env['LILA_UPDATE_GOLDEN'] === '1') {
      mkdirSync(fileURLToPath(new URL('./golden/', import.meta.url)), { recursive: true });
      writeFileSync(GOLDEN, svg);
    }
    expect(sha(svg)).toBe(sha(readFileSync(GOLDEN, 'utf8')));
  });
});

describe('renderMapSvg on broken references and odd ids', () => {
  it('draws unresolved targets broken, skips the losing copy, the label link, and paints the parent cycle as roots', () => {
    const svg = renderMapSvg(documentOf('broken'), 'map-br0k3nr3fs01');
    const xml = parse(svg);
    expect(textOf(xml, 'node-m1ss1ngpr0c1')).toContain('process-zz9m1ss1ng00');
    expect(textOf(xml, 'node-m1ss1ngpr0c1')).toContain('!');
    expect(rectOf(xml, 'node-m1ss1ngpr0c1')['stroke-dasharray']).not.toBeNull();
    expect(textOf(xml, 'node-m1ss1ngm4p01')).toContain('map-n3w3rf0rm4t1');
    expect(rectOf(xml, 'node-m1ss1ngm4p01')['stroke-dasharray']).not.toBeNull();
    expect(svg).not.toContain('Repeated id');
    expect(xml.querySelectorAll('g[data-map-link]')).toHaveLength(0);
    expect([...xml.querySelectorAll('g[data-map-node]')].map((g) => g.getAttribute('data-map-node'))).toEqual([
      'node-m1ss1ngpr0c1', 'node-m1ss1ngm4p01', 'node-gr0upa000001', 'node-ch1ld0000001', 'node-gr0upb000001', 'node-l4b3l0000001', 'node-s3lfc1rcl001',
    ]);
    // A self-target resolves: the node is not broken.
    expect(rectOf(xml, 'node-s3lfc1rcl001')['stroke-dasharray']).toBeNull();
  });

  it('ids named like Object.prototype members', () => {
    const document = documentOf('ids');
    const xml = parse(renderMapSvg(document, 'constructor'));
    expect(xml.querySelectorAll('g[data-map-node]')).toHaveLength(1);
    expect(textOf(xml, 'constructor')).toContain('constructor');
    expect(rectOf(xml, 'constructor')['stroke-dasharray']).not.toBeNull();
    for (const id of ['toString', '__proto__', 'Hotel', 'map-0utofb0unds1']) {
      expect(() => renderMapSvg(document, id)).toThrow(MapError);
      try {
        renderMapSvg(document, id);
      } catch (error) {
        expect((error as MapError).code).toBe('LILA-NO-MAP');
      }
    }
  });

  it('escapes names and ids', () => {
    const document = documentOf();
    const map = document.maps!.find((m) => m.id === HOTEL_MAP_ID)!;
    const nodes = map.nodes.map((n) => ('id' in n && n.id === 'node-pl4nn1ng0001' ? { ...(n as MapNode), name: '<b>&"x"' } : n));
    const svg = renderMapSvg(withMaps(document, [{ ...map, nodes }, ...document.maps!.filter((m) => m !== map)]), HOTEL_MAP_ID);
    expect(svg).toContain('&lt;b&gt;&amp;&quot;x&quot;');
    expect(svg).not.toContain('<b>');
    expect(textOf(parse(svg), 'node-pl4nn1ng0001')).toBe('<b>&"x"');
  });
});

describe('renderMapSvg time bounds', () => {
  const base = documentOf();
  const render = (map: MapDocument): { svg: string; ms: number } => {
    const started = performance.now();
    const svg = renderMapSvg(withMaps(base, [map]), map.id);
    return { svg, ms: performance.now() - started };
  };
  const mapOf = (nodes: MapNode[], links: MapLink[] = []): MapDocument => ({ formatVersion: 1, id: 'map-b0unds000001', name: 'Bounds', revision: 1, nodes, links });

  it('a 500-node grid renders in under 1 s', () => {
    const nodes: MapNode[] = Array.from({ length: 500 }, (_, i) => ({
      id: `node-g${i}`,
      kind: 'process',
      name: `Process number ${i} of the grid`,
      x: (i % 25) * 200,
      y: Math.floor(i / 25) * 100,
      width: 160,
      height: 60,
      ...(i % 3 === 0 ? { target: { process: 'process-h1chk1n0a2b3' } } : {}),
    }));
    const links: MapLink[] = Array.from({ length: 499 }, (_, i) => ({ id: `link-g${i}`, kind: 'flow', from: `node-g${i}`, to: `node-g${i + 1}`, name: 'next' }));
    const { svg, ms } = render(mapOf(nodes, links));
    expect(ms).toBeLessThan(1000);
    parse(svg);
  });

  it('2,000 nodes and 4,000 links with long names, inside 2 MiB, render in under 5 s', () => {
    const name = `${'word '.repeat(80)}${'x'.repeat(200)}`; // ~600 characters each
    const nodes: MapNode[] = Array.from({ length: MAP_NODES }, (_, i) => ({
      id: `node-b${i}`,
      kind: i % 10 === 0 ? 'group' : 'process',
      name,
      x: (i % 50) * 200,
      y: Math.floor(i / 50) * 100,
      width: 160,
      height: 60,
      ...(i % 10 === 0 || i === 1 ? {} : { parent: `node-b${i - (i % 10)}` }),
    }));
    const links: MapLink[] = Array.from({ length: MAP_LINKS }, (_, i) => ({
      id: `link-b${i}`,
      kind: 'flow',
      from: `node-b${i % MAP_NODES}`,
      to: `node-b${(i * 7 + 3) % MAP_NODES}`,
      name: 'feeds',
      waypoints: [{ x: -500, y: i }],
    }));
    const { ms } = render(mapOf(nodes, links));
    expect(ms).toBeLessThan(5000);
  });

  it('one name of 2 million characters, in a narrow box and in the widest one, renders in under 5 s', () => {
    for (const [word, width] of [['i'.repeat(2_000_000), 1_000_000], ['m'.repeat(2_000_000), 1], [`${'ab '.repeat(660_000)}`, 1_000_000]] as const) {
      const { ms } = render(mapOf([{ id: 'node-l0ng00000001', kind: 'process', name: word, x: 0, y: 0, width, height: 60 }]));
      expect(ms, `${word.slice(0, 3)} in ${width}`).toBeLessThan(5000);
    }
  });
});

/** `wrapText` as it was before #783 made it linear: the reference it must still agree with. */
function charWidth(ch: string): number {
  if (/[ilj.,:;'|!()[\]{} ]/.test(ch)) return 0.3;
  if (/[mwMW@]/.test(ch)) return 0.85;
  if (/[A-Z0-9#%&]/.test(ch)) return 0.65;
  return 0.53;
}
function textWidth(text: string, size: number): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch);
  return width * size;
}
function wrapTextBefore(text: string, max: number, size: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter((w) => w !== '')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (textWidth(candidate, size) <= max || line === '' && textWidth(word, size) <= max) {
        line = candidate;
        continue;
      }
      if (line !== '') lines.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, size) > max && rest.length > 1) {
        let cut = 1;
        while (cut < rest.length && textWidth(rest.slice(0, cut + 1), size) <= max) cut++;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}

describe('wrapText, made linear, wraps exactly as before', () => {
  it('agrees with the previous implementation on 20,000 random texts', () => {
    // A fixed linear congruential generator: the same texts on every run.
    let seed = 783;
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    const alphabet = ['a', 'i', 'm', 'W', 'Q', '0', '.', ' ', ' ', ' ', '\n', '\r\n', '\t', 'é', '😀', '\uD83D', '\uDE00', 'ñ', '&', '@'];
    for (let run = 0; run < 20_000; run++) {
      const length = Math.floor(random() * 60);
      let text = '';
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(random() * alphabet.length)];
      const size = [11, 12, 13.5][run % 3]!;
      const max = Math.max(random() * 120, size);
      expect(wrapText(text, max, size), JSON.stringify([text, max, size])).toEqual(wrapTextBefore(text, max, size));
    }
  });
});
