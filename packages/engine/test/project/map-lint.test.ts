/**
 * The map lint (RM-02 § 8.2–8.3; #776): the six codes on the fixture of #775, each case of
 * `W-MAPA-PADRE` and `W-MAPA-ENLACE`, targets outside the id grammar, and the Spanish messages.
 * What is reported is what `mapGeometry` does not draw (#783).
 */
import { describe, expect, it } from 'vitest';

import {
  decodeLilaArchive,
  lintMaps,
  mapGeometry,
  readMap,
  withMaps,
  type MapDocument,
  type MapWarning,
  type ProjectDocument,
} from '../../src/project/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { hotelWithMaps, type HotelMapsVariant } from './fixtures/maps-hotel.js';

const documentOf = (variant?: HotelMapsVariant): ProjectDocument => decodeLilaArchive(hotelWithMaps(variant)).document;

/** The code and ids of each warning, without the message. */
const brief = (warnings: readonly MapWarning[]) => warnings.map(({ message: _message, ...rest }) => rest);

/** `hotelRepository()` with one map read from `nodes` and `links` as JSON, as a file would hold it. */
function withMapText(nodes: unknown[], links: unknown[] = []): ProjectDocument {
  const read = readMap('map-t3st00000001', JSON.stringify({ formatVersion: 1, id: 'map-t3st00000001', name: 'Test', revision: 1, nodes, links }));
  if (!('map' in read)) throw new Error(read.problem);
  return withMaps(hotelRepository(), [read.map]);
}

const box = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, kind: 'process', x, y, width: 100, height: 60, ...extra });
const group = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'group', x: 0, y: 0, width: 1000, height: 1000, ...extra });
const M = 'map-t3st00000001';

describe('lintMaps on the fixture of #775', () => {
  it('base: no warnings; no maps: []', () => {
    expect(lintMaps(documentOf())).toEqual([]);
    expect(lintMaps(hotelRepository())).toEqual([]);
  });

  it('broken: seven warnings in order, none below the parent cycle or on the label', () => {
    const map = 'map-br0k3nr3fs01';
    expect(brief(lintMaps(documentOf('broken')))).toEqual([
      { code: 'W-MAPA-PROCESO-AUSENTE', map, node: 'node-m1ss1ngpr0c1', target: 'process-zz9m1ss1ng00' },
      { code: 'W-MAPA-SUBMAPA-AUSENTE', map, node: 'node-m1ss1ngm4p01', target: 'map-n3w3rf0rm4t1' },
      { code: 'W-MAPA-PADRE', map, node: 'node-gr0upa000001', parent: 'node-gr0upb000001' },
      { code: 'W-MAPA-PADRE', map, node: 'node-gr0upb000001', parent: 'node-gr0upa000001' },
      { code: 'W-MAPA-CICLO', map, node: 'node-s3lfc1rcl001', target: map },
      { code: 'W-MAPA-ELEMENTO', map, node: 'node-m1ss1ngpr0c1' },
      { code: 'W-MAPA-ENLACE', map, link: 'link-t0l4b3l00001' },
    ]);
  });

  it('cycle: exactly two W-MAPA-CICLO, maps by id', () => {
    expect(brief(lintMaps(documentOf('cycle')))).toEqual([
      { code: 'W-MAPA-CICLO', map: 'map-b4ck0ff1c3x9', node: 'node-b4ckh0m30001', target: 'map-h0t3lm4pr00t' },
      { code: 'W-MAPA-CICLO', map: 'map-h0t3lm4pr00t', node: 'node-b4ck0ff1c301', target: 'map-b4ck0ff1c3x9' },
    ]);
  });

  it('ids (#762): one W-MAPA-PROCESO-AUSENTE on map and node `constructor`', () => {
    expect(brief(lintMaps(documentOf('ids')))).toEqual([{ code: 'W-MAPA-PROCESO-AUSENTE', map: 'constructor', node: 'constructor', target: 'constructor' }]);
  });

  it('English messages name the ids; `locale: es` gives the same codes and ids in Spanish', () => {
    const document = documentOf('broken');
    const en = lintMaps(document);
    const es = lintMaps(document, { locale: 'es' });
    expect(brief(es)).toEqual(brief(en));
    expect(en[0]!.message).toBe(
      'node node-m1ss1ngpr0c1 (map map-br0k3nr3fs01): the target process "process-zz9m1ss1ng00" matches no process of the repository; the node is drawn broken and kept as it is.',
    );
    expect(es[0]!.message).toBe(
      'nodo node-m1ss1ngpr0c1 (mapa map-br0k3nr3fs01): el proceso destino "process-zz9m1ss1ng00" no coincide con ningún proceso del repositorio; el nodo se dibuja roto y se conserva tal cual.',
    );
    for (const [i, warning] of en.entries()) {
      expect(warning.message).toContain(warning.map);
      expect(warning.message).toContain((warning.node ?? warning.link)!);
      expect(es[i]!.message).not.toBe(warning.message);
    }
  });
});

describe('targets (§ 2.3)', () => {
  it('a BPMN id is a target outside the grammar: W-MAPA-PROCESO-AUSENTE; a number is W-MAPA-ELEMENTO', () => {
    const document = withMapText([box('node-bpmn', 0, 0, { target: { process: 'Process_CheckIn' } }), box('node-num', 200, 0, { target: { process: 7 } })]);
    expect(brief(lintMaps(document))).toEqual([
      { code: 'W-MAPA-PROCESO-AUSENTE', map: M, node: 'node-bpmn', target: 'Process_CheckIn' },
      { code: 'W-MAPA-ELEMENTO', map: M, node: 'node-num' },
    ]);
  });

  it('a sub-map outside the grammar is W-MAPA-SUBMAPA-AUSENTE; a target on a group is ignored', () => {
    const document = withMapText([box('node-up', 0, 0, { target: { map: 'Map_1' } }), group('node-g', { target: { process: 'process-zz' } })]);
    expect(brief(lintMaps(document))).toEqual([{ code: 'W-MAPA-SUBMAPA-AUSENTE', map: M, node: 'node-up', target: 'Map_1' }]);
  });

  it('a faulty item without an id is named by its position', () => {
    const [warning] = lintMaps(withMapText([box('node-a', 0, 0), { kind: 'process' }]));
    expect(warning).toMatchObject({ code: 'W-MAPA-ELEMENTO', map: M });
    expect(warning!.node).toBeUndefined();
    expect(warning!.message).toContain('node #2 ');
  });
});

describe('W-MAPA-PADRE: every case of § 8.2, and only what mapGeometry does not parent', () => {
  const cases: [string, unknown[], string[]][] = [
    ['a missing id', [box('node-a', 0, 0, { parent: 'node-nothing' })], ['node-a']],
    ['a faulty item', [{ id: 'node-f', kind: 'group' }, box('node-a', 0, 0, { parent: 'node-f' })], ['node-a']],
    ['the losing copy of a repeated id', [box('node-r', 0, 0), group('node-r'), box('node-a', 0, 0, { parent: 'node-r' })], ['node-a']],
    ['a non-group', [box('node-p', 0, 0), box('node-a', 0, 0, { parent: 'node-p' })], ['node-a']],
    ['itself', [group('node-a', { parent: 'node-a' })], ['node-a']],
    ['a three-node cycle, every node reported', [group('node-1', { parent: 'node-3' }), group('node-2', { parent: 'node-1' }), group('node-3', { parent: 'node-2' }), box('node-below', 0, 0, { parent: 'node-1' })], ['node-1', 'node-2', 'node-3']],
  ];
  it.each(cases)('%s', (_name, nodes, reported) => {
    const document = withMapText(nodes);
    const warnings = lintMaps(document).filter((w) => w.code === 'W-MAPA-PADRE');
    expect(warnings.map((w) => w.node)).toEqual(reported);
    const geometry = mapGeometry(document.maps![0]!);
    for (const id of reported) expect(geometry.parents.has(id)).toBe(false);
  });

  it('a link id', () => {
    const document = withMapText([box('node-a', 0, 0), box('node-b', 300, 0, { parent: 'link-l' })], [{ id: 'link-l', kind: 'flow', from: 'node-a', to: 'node-b' }]);
    expect(brief(lintMaps(document))).toEqual([{ code: 'W-MAPA-PADRE', map: M, node: 'node-b', parent: 'link-l' }]);
  });
});

describe('W-MAPA-ENLACE: every case of § 8.2, and exactly the links mapGeometry does not draw', () => {
  const link = (id: string, from: string, to: string) => ({ id, kind: 'flow', from, to });
  const cases: [string, unknown[], unknown][] = [
    ['a missing end', [box('node-a', 0, 0)], link('link-x', 'node-a', 'node-nothing')],
    ['a label end', [box('node-a', 0, 0), { id: 'node-l', kind: 'label', name: 'L', x: 300, y: 0, width: 100, height: 20 }], link('link-x', 'node-a', 'node-l')],
    ['the same node', [box('node-a', 0, 0)], link('link-x', 'node-a', 'node-a')],
    ['a group and a child inside it', [group('node-g'), box('node-a', 100, 100, { parent: 'node-g' })], link('link-x', 'node-g', 'node-a')],
    ['two overlapping boxes with no waypoint', [box('node-a', 0, 0), box('node-b', 60, 0)], link('link-x', 'node-a', 'node-b')],
  ];
  it.each(cases)('%s', (_name, nodes, item) => {
    const document = withMapText(nodes, [item, link('link-ok', 'node-a', 'node-far')]);
    const withFar = withMapText([...nodes, box('node-far', 5000, 5000)], [item, link('link-ok', 'node-a', 'node-far')]);
    expect(brief(lintMaps(withFar))).toEqual([{ code: 'W-MAPA-ENLACE', map: M, link: 'link-x' }]);
    const drawn = mapGeometry(withFar.maps![0]!).links.filter(({ path }) => 'points' in path).map(({ link }) => link.id);
    expect(drawn).toEqual(['link-ok']);
    expect(lintMaps(document).filter((w) => w.code === 'W-MAPA-ENLACE').map((w) => w.link)).toEqual(['link-x', 'link-ok']);
  });

  it('a faulty link is W-MAPA-ELEMENTO, not W-MAPA-ENLACE; a node and a link in one item order', () => {
    const document = withMapText([box('node-a', 0, 0), box('node-b', 300, 0)], [{ id: 'node-a', kind: 'flow', from: 'node-a', to: 'node-b' }, { id: 'link-k', kind: 'arrow', from: 'node-a', to: 'node-b' }]);
    expect(brief(lintMaps(document))).toEqual([
      { code: 'W-MAPA-ELEMENTO', map: M, link: 'node-a' },
      { code: 'W-MAPA-ELEMENTO', map: M, link: 'link-k' },
    ]);
  });

  it('a node gets its target warning before its parent warning', () => {
    const document = withMapText([box('node-a', 0, 0, { parent: 'node-none', target: { map: 'map-t3st00000001' } })]);
    expect(lintMaps(document).map((w) => w.code)).toEqual(['W-MAPA-CICLO', 'W-MAPA-PADRE']);
  });
});

it('a document map list that is empty lints to []', () => {
  const document: ProjectDocument = { ...hotelRepository(), maps: [] as MapDocument[] };
  expect(lintMaps(document)).toEqual([]);
});
