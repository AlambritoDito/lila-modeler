/**
 * The relations between the boxes of a map (RM-07 §§ 4.1, 4.3–4.5, 7.1; #1159), on the map-kinds
 * Hotel of #1154 and on hand-made maps, against a naive full enumeration written here.
 */
import { describe, expect, it } from 'vitest';

import {
  linkPath,
  MAP_RELATION_LIMIT,
  MAP_RELATIONS,
  mapRelations,
  processesOf,
  usageIndex,
  usageOfReadable,
  withMaps,
  withProcesses,
  type CatalogObject,
  type CatalogUse,
  type MapDocument,
  type MapNode,
  type MapRelation,
  type MapRelationFact,
  type MapRelationRow,
  type ProcessUse,
  type ProjectDocument,
  type UsageIndex,
} from '../../src/project/index.js';
import { hotelRepository } from './fixtures/hotel.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM, REGISTRATION_CARD } from './fixtures/map-kinds-hotel.js';

const CHECK_IN = 'process-h1chk1n0a2b3';
const MAP = 'map-t3st00000001';

type Uses = Pick<UsageIndex, 'uses' | 'unreadable'>;

/** A 10 × 10 box on a grid, so that no two boxes touch. */
const box = (n: number) => ({ id: `node-${n}`, x: (n % 50) * 30, y: Math.floor(n / 50) * 30, width: 10, height: 10 });
const processNode = (n: number, process: string): MapNode => ({ ...box(n), kind: 'process', target: { process } });
const objectNode = (n: number, type: string, object: string): MapNode => ({ ...box(n), kind: 'object', target: { type, object } });
const mapWith = (nodes: MapDocument['nodes']): MapDocument => ({ formatVersion: 1, id: MAP, name: 'Test', revision: 1, nodes, links: [] });
const system = (id: string, fields: Record<string, unknown> = {}): CatalogObject => ({ type: 'system', id, name: id, revision: 1, ...fields });

/** The Hotel with `catalog`, `ids.length` processes `p0`, `p1`… of those ids, and one map. */
function documentWith(nodes: MapDocument['nodes'], catalog: readonly CatalogObject[] = [], ids: readonly string[] = []): ProjectDocument {
  const hotel = hotelRepository(catalog);
  const [first] = processesOf(hotel);
  const document = ids.length === 0 ? hotel : withProcesses(hotel, ids.map((id, n) => ({ ...first!, id, slug: `p${n}`, name: `P${n}` })));
  return withMaps(document, [mapWith(nodes)]);
}

/** An index made by hand: `[slug, relation, <type>/<id>]`. */
function indexOf(uses: readonly (readonly [string, string, string])[]): Uses {
  const table: Record<string, CatalogUse[]> = Object.create(null) as Record<string, CatalogUse[]>;
  uses.forEach(([slug, relation, key], n) => (table[key] ??= []).push({ slug, element: `Task_${n}`, relation }));
  return { uses: table };
}

const pairs = (relations: readonly MapRelation[]): string[] => relations.map((r) => `${r.relation} ${r.from} ${r.to}`);

/** The Hotel of #1154 with `xml` put in `Task_Verify` instead of its two references. */
function hotelNaming(xml: string, maps?: readonly MapDocument[]): ProjectDocument {
  const hotel = mapKindsHotel(maps);
  const plain = hotel.model.xml.replace(/<lila:(systemRef|documentRef) ref="[^"]*" \/>/g, '');
  return { ...hotel, model: { ...hotel.model, xml: plain.replace(/(<bpmn:task id="Task_Verify".*\n.*?)(<\/bpmn:extensionElements>)/, `$1${xml}$2`) } };
}

describe('the rows (§ 7.1)', () => {
  it('in the order of RM-07 § 4.1 and RM-08 § 8, looked up as own keys', () => {
    expect(Object.keys(MAP_RELATIONS)).toEqual(['depends-on', 'uses', 'has-component', 'makes', 'relates-to']);
    expect(MAP_RELATIONS['constructor']).toBeUndefined();
    expect(MAP_RELATIONS['uses']!.source).toEqual({
      usage: { system: ['systemRef'], document: ['documentRef', 'input', 'output'], product: ['uses:product'], 'data-entity': ['uses:data-entity'] },
    });
  });
});

describe('the map-kinds Hotel', () => {
  it('§ 8: the two relations, in order, and who uses each system', async () => {
    const document = mapKindsHotel();
    const result = mapRelations(document, APPLICATIONS_MAP_ID, await usageIndex(document));
    expect(result.relations).toEqual([
      { relation: 'depends-on', from: 'node-pms000000001', to: 'node-pay000000001', drawn: true },
      { relation: 'uses', from: 'node-ch3ck1n00001', to: 'node-pms000000001', drawn: true },
    ]);
    expect([...result.processes]).toEqual([
      [`system/${PROPERTY_SYSTEM}`, [{ slug: 'check-in', relations: ['systemRef'] }]],
      [`system/${PAYMENT_GATEWAY}`, []],
    ]);
    expect(result).toMatchObject({ partial: false, notListed: 0 });
  });

  it('a document map: the process that is not on the map is counted, and there is no relation', async () => {
    const document = mapKindsHotel();
    const result = mapRelations(document, DOCUMENTS_MAP_ID, await usageIndex(document));
    expect(result.relations).toEqual([]);
    expect([...result.processes]).toEqual([[`document/${REGISTRATION_CARD}`, [{ slug: 'check-in', relations: ['documentRef'] }]]]);
  });

  it('documentRef, input, output and a reference of the process itself: one relation, the process once', async () => {
    const maps = [mapWith([processNode(0, CHECK_IN), objectNode(1, 'document', REGISTRATION_CARD)])];
    const card = REGISTRATION_CARD;
    for (const [xml, relations] of [
      [`<lila:documentRef ref="${card}" />`, ['documentRef']],
      [`<lila:input ref="${card}" />`, ['input']],
      [`<lila:output ref="${card}" />`, ['output']],
      [`<lila:output ref="${card}" /><lila:input ref="${card}" /><lila:documentRef ref="${card}" />`, ['documentRef', 'input', 'output']],
    ] as const) {
      const document = hotelNaming(xml, maps);
      const result = mapRelations(document, MAP, await usageIndex(document));
      expect(pairs(result.relations)).toEqual(['uses node-0 node-1']);
      expect([...result.processes.values()]).toEqual([[{ slug: 'check-in', relations }]]);
    }
    const bare = hotelNaming('', maps);
    const xml = bare.model.xml.replace(/(<bpmn:process [^>]*>)/, `$1<bpmn:extensionElements><lila:documentRef ref="${card}" /></bpmn:extensionElements>`);
    const document = { ...bare, model: { ...bare.model, xml } };
    const result = mapRelations(document, MAP, await usageIndex(document));
    expect(pairs(result.relations)).toEqual(['uses node-0 node-1']);
    expect([...result.processes.values()]).toEqual([[{ slug: 'check-in', relations: ['documentRef'] }]]);
  });

  it('a process that cannot be read: partial, the others counted', async () => {
    const document = mapKindsHotel();
    const broken = withProcesses(document, processesOf(document).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<broken' } } : p)));
    const { index } = await usageOfReadable(broken);
    const result = mapRelations(broken, APPLICATIONS_MAP_ID, index);
    expect(result.partial).toBe(true);
    expect(result.relations).toHaveLength(2);
    expect(result.processes.get(`system/${PROPERTY_SYSTEM}`)).toHaveLength(1);
  });

  it('no such map: LILA-NO-MAP', () => {
    expect(() => mapRelations(mapKindsHotel(), 'map-none', { uses: {} })).toThrow(expect.objectContaining({ code: 'LILA-NO-MAP' }) as Error);
  });
});

describe('what one relation is (§ 4.3)', () => {
  it('six elements are one relation; two copies of a system node are one per pair', () => {
    const document = documentWith([objectNode(0, 'system', 'system-a'), processNode(1, 'process-a'), objectNode(2, 'system', 'system-a')], [system('system-a')], ['process-a']);
    const result = mapRelations(document, MAP, indexOf(Array.from({ length: 6 }, () => ['p0', 'systemRef', 'system/system-a'] as const)));
    expect(pairs(result.relations)).toEqual(['uses node-1 node-0', 'uses node-1 node-2']);
    expect([...result.processes]).toEqual([['system/system-a', [{ slug: 'p0', relations: ['systemRef'] }]]]);
  });

  it('a system that lists itself: nothing; A and B that depend on each other: two', () => {
    const catalog = [system('system-a', { dependsOnRefs: ['system-a', 'system-b', 'system-b', 7, 'system-gone'] }), system('system-b', { dependsOnRefs: ['system-a'] })];
    const document = documentWith([objectNode(0, 'system', 'system-b'), objectNode(1, 'system', 'system-a')], catalog);
    const result = mapRelations(document, MAP, { uses: {} });
    expect(pairs(result.relations)).toEqual(['depends-on node-0 node-1', 'depends-on node-1 node-0']);
    expect(result.notListed).toBe(0);
  });

  it('boxes that overlap or contain each other: not drawn, in their place', () => {
    const catalog = [system('system-a', { dependsOnRefs: ['system-b'] }), system('system-b')];
    const a = objectNode(0, 'system', 'system-a');
    const at = (n: number, x: number): MapNode => ({ ...objectNode(n, 'system', 'system-b'), x, y: 0 });
    const document = documentWith([a, at(1, 0), at(2, 9), at(3, 100)], catalog);
    expect(mapRelations(document, MAP, { uses: {} }).relations.map((r) => [r.to, r.drawn])).toEqual([['node-1', false], ['node-2', false], ['node-3', true]]);
  });

  it('labels: 5 of 64 characters and the number of the others; none when there is none', () => {
    const facts: MapRelationFact[] = ['one', 'one', '\u{1F600}'.repeat(65), 'x'.repeat(65), 'four', 'five', 'six', 'seven', ''].map((label) => ({ type: 'system', id: 'system-b', label }));
    const document = documentWith([objectNode(0, 'system', 'system-a'), objectNode(1, 'system', 'system-b')], [system('system-a', { facts }), system('system-b', { facts: [{ type: 'system', id: 'system-a' }] })]);
    expect(mapRelations(document, MAP, { uses: {} }, { rows: { links: TEST_ROW } }).relations).toEqual([
      { relation: 'links', from: 'node-0', to: 'node-1', drawn: true, labels: ['one', '\u{1F600}'.repeat(64), 'x'.repeat(64), 'four', 'five'], moreLabels: 2 },
      { relation: 'links', from: 'node-1', to: 'node-0', drawn: true },
    ]);
  });

  it('a thing related to itself, where the row allows it: each node to itself only', () => {
    const facts: MapRelationFact[] = [{ type: 'system', id: 'system-a', label: 'manager' }, { type: 'system', id: 'system-b' }];
    const document = documentWith([objectNode(0, 'system', 'system-a'), objectNode(1, 'system', 'system-b'), objectNode(2, 'system', 'system-a')], [system('system-a', { facts }), system('system-b')]);
    const result = mapRelations(document, MAP, { uses: {} }, { rows: { links: TEST_ROW } });
    expect(pairs(result.relations)).toEqual(['links node-0 node-0', 'links node-0 node-1', 'links node-2 node-1', 'links node-2 node-2']);
    expect(result.relations[0]).toEqual({ relation: 'links', from: 'node-0', to: 'node-0', drawn: true, labels: ['manager'] });
  });
});

describe('what is an end (§ 4.1)', () => {
  it('a placeholder, a broken node, a group, a map target, a missing process and a type without a row are none', () => {
    const catalog = [system('system-a'), { type: 'role', id: 'role-a', name: 'A', revision: 1 }];
    const document = documentWith(
      [
        { ...box(0), kind: 'object' },
        { ...box(1), kind: 'process' },
        objectNode(2, 'system', 'system-gone'),
        { ...box(3), kind: 'group' },
        { ...box(4), kind: 'process', target: { map: MAP } },
        processNode(5, 'process-gone'),
        objectNode(6, 'role', 'role-a'),
        objectNode(7, 'system', 'system-a'),
        { ...box(8), kind: 'label', name: 'Text' },
      ],
      catalog,
      ['process-a'],
    );
    const index = indexOf([['p0', 'systemRef', 'system/system-a'], ['gone', 'systemRef', 'system/system-a'], ['p0', 'systemRef', 'system/system-gone'], ['p0', 'responsibility:R', 'role/role-a']]);
    const result = mapRelations(document, MAP, index);
    expect(result.relations).toEqual([]);
    expect([...result.processes]).toEqual([['system/system-a', [{ slug: 'p0', relations: ['systemRef'] }]]]);
  });

  it('ids `constructor` and `__proto__` (#762), and an index with a prototype', () => {
    // `__proto__` is outside the grammar of ids, so a target with it is broken (RM-02 § 2.3).
    const catalog = [system('constructor', { dependsOnRefs: ['tostring', '__proto__', 'constructor'] }), system('tostring')];
    const nodes = [objectNode(0, 'system', 'tostring'), objectNode(1, 'system', 'constructor'), processNode(2, 'constructor'), processNode(3, '__proto__'), objectNode(4, 'system', '__proto__'), objectNode(5, 'constructor', 'constructor'), objectNode(6, '__proto__', '__proto__')];
    const document = documentWith(nodes, catalog, ['constructor']);
    const index = indexOf([['p0', 'systemRef', 'system/constructor'], ['constructor', 'systemRef', 'system/tostring'], ['__proto__', 'systemRef', 'system/tostring']]);
    const result = mapRelations(document, MAP, index);
    expect(pairs(result.relations)).toEqual(['depends-on node-1 node-0', 'uses node-2 node-1']);
    expect([...result.processes]).toEqual([['system/tostring', []], ['system/constructor', [{ slug: 'p0', relations: ['systemRef'] }]]]);
    expect(mapRelations(document, MAP, { uses: {} }).relations).toHaveLength(1);
  });

  it('a row with more ends and tokens counts each token (RM-08 § 8)', () => {
    const rows: Record<string, MapRelationRow> = {
      uses: { ...MAP_RELATIONS['uses']!, source: { usage: { system: ['uses:system'] } } },
      makes: { ...MAP_RELATIONS['uses']!, source: { usage: { system: ['makes:system'] } } },
    };
    const document = documentWith([processNode(0, 'process-a'), processNode(1, 'process-b'), objectNode(2, 'system', 'system-a')], [system('system-a')], ['process-a', 'process-b']);
    const result = mapRelations(document, MAP, indexOf([['p1', 'makes:system', 'system/system-a'], ['p0', 'makes:system', 'system/system-a'], ['p0', 'uses:system', 'system/system-a'], ['p0', 'systemRef', 'system/system-a']]), { rows });
    expect(pairs(result.relations)).toEqual(['uses node-0 node-2', 'makes node-0 node-2', 'makes node-1 node-2']);
    expect(result.processes.get('system/system-a')).toEqual([{ slug: 'p0', relations: ['uses:system', 'makes:system'] }, { slug: 'p1', relations: ['makes:system'] }]);
  });
});

describe('the limit (§ 4.5)', () => {
  it('one process and one system on 1,000 nodes each', () => {
    const nodes = Array.from({ length: 2000 }, (_, n) => (n < 1000 ? processNode(n, 'process-a') : objectNode(n, 'system', 'system-a')));
    const result = mapRelations(documentWith(nodes, [system('system-a')], ['process-a']), MAP, indexOf([['p0', 'systemRef', 'system/system-a']]));
    expect(result.relations).toHaveLength(MAP_RELATION_LIMIT);
    expect(result.notListed).toBe(996_000);
    expect(result.relations.at(-1)).toMatchObject({ from: 'node-3', to: 'node-1999' });
    expect(result.processes.size).toBe(1);
  });

  it('2,000 different things, all related', () => {
    const ids = Array.from({ length: 1000 }, (_, n) => String(n));
    const nodes = Array.from({ length: 2000 }, (_, n) => (n < 1000 ? processNode(n, `process-${n}`) : objectNode(n, 'system', `system-${n - 1000}`)));
    const document = documentWith(nodes, ids.map((id) => system(`system-${id}`)), ids.map((id) => `process-${id}`));
    const uses = Object.fromEntries(ids.map((s) => [`system/system-${s}`, ids.map((p): ProcessUse => ({ slug: `p${p}`, element: 'Task_1', relation: 'systemRef' }))]));
    const result = mapRelations(document, MAP, { uses });
    expect(result.relations).toHaveLength(MAP_RELATION_LIMIT);
    expect(result.notListed).toBe(1_000_000 - MAP_RELATION_LIMIT);
  });
});

/** A row as RM-08's `relates-to`: a function, labels, and to itself. Its facts are the field `facts` of a system. */
const TEST_ROW: MapRelationRow = {
  from: ['system'],
  to: ['system'],
  source: { field: { system: (object) => (object['facts'] ?? []) as MapRelationFact[] } },
  names: { forward: { en: 'links', es: 'enlaza' }, backward: { en: 'linked by', es: 'enlazado por' } },
  line: 'dashed',
  self: true,
};

describe('against a naive enumeration', () => {
  const ROWS = { ...MAP_RELATIONS, links: TEST_ROW };

  /** Every pair of nodes, row by row, asking the document and the index whether a fact joins them. */
  function naive(document: ProjectDocument, index: Uses): MapRelation[] {
    const nodes = document.maps![0]!.nodes as readonly MapNode[];
    const objectOf = (node: MapNode) => document.catalog!.find((o) => node.target !== undefined && 'type' in node.target && o.type === node.target.type && o.id === node.target.object);
    const slugOf = (node: MapNode) => processesOf(document).find((p) => node.target !== undefined && 'process' in node.target && p.id === node.target.process)?.slug;
    const out: MapRelation[] = [];
    for (const relation of Object.keys(ROWS)) {
      for (const from of nodes) {
        for (const to of nodes) {
          const target = objectOf(to);
          if (target === undefined) continue;
          let labels: (string | undefined)[] = [];
          if (relation === 'uses') {
            const slug = slugOf(from);
            const tokens = target.type === 'system' ? ['systemRef'] : ['documentRef', 'input', 'output'];
            if ((index.uses[`${target.type}/${target.id}`] ?? []).some((u) => 'slug' in u && u.slug === slug && tokens.includes(u.relation))) labels = [undefined];
          } else if (relation === 'depends-on' || relation === 'links') {
            const source = objectOf(from);
            if (source?.type !== 'system' || target.type !== 'system') continue;
            if (source === target && (relation === 'depends-on' || from !== to)) continue;
            if (relation === 'depends-on') labels = (source['dependsOnRefs'] as string[]).includes(target.id) ? [undefined] : [];
            else labels = (source['facts'] as MapRelationFact[]).filter((f) => f.id === target.id).map((f) => f.label);
          } // The rows of RM-08 join products and data entities, which these documents have none of.
          if (labels.length === 0) continue;
          const distinct = [...new Set(labels.filter((l) => l !== undefined))];
          out.push({
            relation, from: from.id, to: to.id, drawn: from === to || 'points' in linkPath(from, to, []),
            ...(distinct.length > 0 ? { labels: distinct.slice(0, 5) } : {}),
            ...(distinct.length > 5 ? { moreLabels: distinct.length - 5 } : {}),
          });
        }
      }
    }
    return out;
  }

  let state = 1159;
  const random = (below: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
  const some = <T>(count: number, make: () => T): T[] => Array.from({ length: random(count + 1) }, make);
  const shuffled = <T>(list: readonly T[]): T[] => list.map((value) => [random(1e6), value] as const).sort((a, b) => a[0] - b[0]).map(([, value]) => value);

  it('60 random maps, some over the limit; the order of the index changes nothing', () => {
    let over = 0;
    let labelled = 0;
    let undrawn = 0;
    for (let round = 0; round < 60; round++) {
      const ids = ['a', 'b', 'c', 'd'];
      const id = (): string => ids[random(5)] ?? 'gone';
      const catalog: CatalogObject[] = ids.flatMap((n) => [
        { type: 'document', id: n, name: n, revision: 1 },
        system(n, { dependsOnRefs: some(4, id), facts: some(40, () => ({ type: 'system', id: id(), ...(random(3) > 0 ? { label: `label ${random(9)}` } : {}) })) }),
      ]);
      const count = round % 6 === 0 ? 300 : 2 + random(20);
      const nodes = Array.from({ length: count }, (_, n): MapNode => {
        const at = random(4) === 0 ? { x: random(40), y: random(40) } : {};
        const kind = random(3);
        return { ...(kind === 0 ? processNode(n, id()) : objectNode(n, kind === 1 ? 'system' : 'document', id())), ...at };
      });
      const document = documentWith(nodes, catalog, ids);
      const relations = ['systemRef', 'documentRef', 'input', 'output', 'riskRef'];
      const uses = some(40, () => [`p${random(4)}`, relations[random(5)]!, `${random(2) === 0 ? 'system' : 'document'}/${id()}`] as const);
      const index = indexOf(uses);
      const expected = naive(document, index);
      const result = mapRelations(document, MAP, index, { rows: ROWS });
      expect(result.relations).toEqual(expected.slice(0, MAP_RELATION_LIMIT));
      expect(result.notListed).toBe(Math.max(0, expected.length - MAP_RELATION_LIMIT));
      const other = mapRelations(document, MAP, indexOf(shuffled(uses)), { rows: ROWS });
      expect({ ...other, processes: [...other.processes] }).toEqual({ ...result, processes: [...result.processes] });
      if (result.notListed > 0) over++;
      if (expected.some((r) => r.moreLabels !== undefined)) labelled++;
      if (expected.some((r) => !r.drawn)) undrawn++;
    }
    // The cases the oracle is for did come up.
    expect([over, labelled, undrawn].map((n) => n > 4), `${over} ${labelled} ${undrawn}`).toEqual([true, true, true]);
  });
});
