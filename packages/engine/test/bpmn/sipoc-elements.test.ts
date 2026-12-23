/**
 * Suppliers and customers of a process (#1003, RM-06 § 2): reading and writing
 * `lilasipoc:supplier` and `lilasipoc:customer`, the refusals of § 7, a file that uses one of
 * Lila's prefixes for another namespace, and what must not change with the elements in a file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, test } from 'vitest';

import { drawMissingDiagram, editBpmn, EditError, layoutMissingDiagram } from '../../src/bpmn/edit.js';
import {
  annotateElement,
  annotateElements,
  foreignPrefixUse,
  LILA_MODDLE,
  parseBpmn,
  PartyRefusedError,
  PrefixInUseError,
  readAnnotations,
  readCatalogReferences,
  rewriteCatalogReferences,
  roundTripXml,
  writeAttributeDefinitions,
  type Party,
} from '../../src/bpmn/index.js';
import { withDiagram } from '../../src/project-fs/agent-tools.js';
import { AGENT_TOOL_MESSAGES } from '../../src/messages/index.js';
import { buildProcessDocument, toHtml } from '../../src/process-document.js';
import {
  adoptReference,
  catalogCsv,
  deleteCatalogObject,
  lintCatalog,
  objectCard,
  processCard,
  processCardWorkbook,
  processesOf,
  raciView,
  raciViewCsv,
  repositoryElementTable,
  repositorySummary,
  riskRegisterWorkbook,
  usageIndex,
  withProcesses,
  type ProjectDocument,
} from '../../src/project/index.js';
import { buildRepositoryManual } from '../../src/repository-manual.js';
import { RECEPTIONIST, SHIFT_SUPERVISOR } from '../project/fixtures/hotel.js';
import { BOOKING_DESK, SIPOC_PARTIES, sipocHotelRepository } from '../project/fixtures/sipoc-hotel.js';

const SIPOC = 'https://lila-modeler.org/schema/bpmn/sipoc/1';
const LILA = 'https://lila-modeler.org/schema/bpmn/1';
const OBJECTS = 'https://lila-modeler.org/schema/bpmn/objects/1';
const ACME = 'http://acme.example/sipoc';

const hotel = await sipocHotelRepository();
const plain = await sipocHotelRepository({ parties: false });
const modelOf = (slug: string, document = hotel): string => processesOf(document).find((p) => p.slug === slug)!.model.xml;
const CHECK_IN = modelOf('check-in');
const unit = (ref: string): Party => ({ type: 'unit', ref });
const role = (ref: string): Party => ({ type: 'role', ref });
const person = (ref: string): Party => ({ type: 'person', ref });

/** The Lila elements and attributes of parties in `xml`, as written, in order. */
const partyTags = (xml: string): string[] => xml.match(/<\w+:(?:supplier|customer)\b[^>]*>/g) ?? [];

interface Parts {
  readonly process?: string;
  readonly pool?: string;
  readonly task?: string;
  /** More attributes of `definitions`, of the process and of the pool. */
  readonly root?: string;
  readonly processAttrs?: string;
  readonly poolAttrs?: string;
}
const extensions = (content: string | undefined): string => (content === undefined ? '' : `<bpmn:extensionElements>${content}</bpmn:extensionElements>`);
/** A process with one task and one lane, in a pool, next to a black-box pool. */
const pooled = ({ process, pool, task, root = '', processAttrs = '', poolAttrs = '' }: Parts = {}): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lilasipoc="${SIPOC}"${root} id="Defs" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:collaboration id="Collab">
    <bpmn:participant id="Pool" name="Hotel" processRef="Process"${poolAttrs}>${extensions(pool)}</bpmn:participant>
    <bpmn:participant id="BlackBox" name="Bank" />
  </bpmn:collaboration>
  <bpmn:process id="Process" isExecutable="false"${processAttrs}>${extensions(process)}
    <bpmn:laneSet id="Lanes"><bpmn:lane id="Lane"><bpmn:flowNodeRef>Task</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
    <bpmn:task id="Task" name="Greet">${extensions(task)}</bpmn:task>
  </bpmn:process>
</bpmn:definitions>
`;

describe('reading', () => {
  it('gives the parties of each process in file order, an unknown type as found', async () => {
    expect(await readAnnotations(CHECK_IN).then((all) => all['Process_CheckIn'])).toMatchObject(SIPOC_PARTIES['check-in']);
    const billing = (await readAnnotations(modelOf('billing')))['Process_Billing']!;
    expect(billing.customers).toEqual(SIPOC_PARTIES.billing.customers);
    expect(billing.suppliers).toBeUndefined();
  });

  it('is total: no type is the empty text, no ref too, and `Role` is not `role`', async () => {
    const xml = pooled({ process: '<lilasipoc:supplier ref="a" /><lilasipoc:supplier type="Role" ref="b" /><lilasipoc:supplier type="unit" />' });
    expect((await readAnnotations(xml))['Process']!.suppliers).toEqual([{ type: '', ref: 'a' }, { type: 'Role', ref: 'b' }, unit('')]);
  });

  it('goes by namespace: another prefix reads the same, and `lila:supplier` is not read', async () => {
    const other = CHECK_IN.replace('xmlns:lilasipoc=', 'xmlns:s=').replaceAll('<lilasipoc:', '<s:');
    expect(await readAnnotations(other)).toEqual(await readAnnotations(CHECK_IN));
    const written = await annotateElement(other, 'Process_CheckIn', { suppliers: [unit('u')] });
    expect(partyTags(written).at(-1)).toBe('<s:supplier type="unit" ref="u" />');
    expect(written).not.toContain('lilasipoc');
    const lila = pooled({ root: ` xmlns:lila="${LILA}"`, process: '<lila:supplier type="unit" ref="u" /><lilasipoc:customer type="unit" ref="c" />' });
    expect((await readAnnotations(lila))['Process']).toEqual({ customers: [unit('c')] });
  });

  it('gives the same internal model and the same usage index with and without the elements', async () => {
    for (const slug of ['check-in', 'billing']) expect(await parseBpmn(modelOf(slug))).toEqual(await parseBpmn(modelOf(slug, plain)));
    // #1004: they are catalog references, and the only ones the elements add.
    const others = (await readCatalogReferences(CHECK_IN)).filter((r) => r.kind !== 'supplier' && r.kind !== 'customer');
    expect(others).toEqual(await readCatalogReferences(modelOf('check-in', plain)));
  });
});

describe('writing', () => {
  it('replaces the list named and nothing else, after the kept elements', async () => {
    const source = pooled({ root: ` xmlns:lila="${LILA}" xmlns:acme="${ACME}"`, process: '<lila:riskRef ref="r" /><lilasipoc:supplier type="unit" ref="old" /><lilasipoc:customer type="role" ref="c" /><acme:x k="1" />' });
    const xml = await annotateElement(source, 'Process', { suppliers: [unit(BOOKING_DESK)] });
    expect(xml).toContain(`      <lila:riskRef ref="r" />
      <lilasipoc:customer type="role" ref="c" />
      <acme:x k="1" />
      <lilasipoc:supplier type="unit" ref="unit-h6b00k1ngd3k" />
    </bpmn:extensionElements>`);
    expect(await annotateElement(xml, 'Process', { suppliers: [unit(BOOKING_DESK)] })).toBe(xml);
    expect(await annotateElements(xml, [{ elementId: 'Process', suppliers: [unit(BOOKING_DESK)] }])).toEqual({ xml, changed: [], refusals: [] });
  });

  it('writes the kinds in one order: references, suppliers, customers, version tag, attributes', async () => {
    const xml = await annotateElement(pooled({ root: ` xmlns:lila="${LILA}"` }), 'Process', {
      attributes: [{ ref: 'a', value: '1' }], versionTag: '1', customers: [role('c')], suppliers: [unit('s2'), unit('s1')], refs: { riskRef: ['r'] },
    });
    expect(xml.match(/<lila(?:sipoc)?:\w+/g)).toEqual(['<lila:riskRef', '<lilasipoc:supplier', '<lilasipoc:supplier', '<lilasipoc:customer', '<lila:versionTag', '<lila:attributeValue']);
    expect(partyTags(xml)[0]).toContain('s2');
  });

  it('declares the namespace only in a file that has an element, and takes it away with the last one', async () => {
    const source = modelOf('archive');
    const added = await annotateElement(source, 'Process_Archive', { suppliers: [unit('u')] });
    expect(added).toContain(`xmlns:lilasipoc="${SIPOC}"`);
    const cleared = await annotateElement(added, 'Process_Archive', { suppliers: [] });
    expect(cleared).not.toMatch(/<bpmn:process [^>]*>\s*<bpmn:extensionElements/);
    expect(await annotateElement(source, 'Task_File', { documentation: 'x' })).not.toContain('lilasipoc');
    // An empty list where there is none leaves no empty `extensionElements` either.
    expect(await annotateElement(source, 'Process_Archive', { customers: [] })).toBe(await annotateElement(source, 'Process_Archive', {}));
  });

  it('leaves a list that is undefined alone, and `[]` clears it', async () => {
    const xml = await annotateElement(CHECK_IN, 'Process_CheckIn', { documentation: 'x', suppliers: undefined } as never);
    expect((await readAnnotations(xml))['Process_CheckIn']).toMatchObject(SIPOC_PARTIES['check-in']);
    const cleared = (await readAnnotations(await annotateElement(CHECK_IN, 'Process_CheckIn', { suppliers: [] })))['Process_CheckIn']!;
    expect(cleared.suppliers).toBeUndefined();
    expect(cleared.customers).toEqual(SIPOC_PARTIES['check-in'].customers);
  });

  it('writes a repeated entry once, at its first place, and trims a ref', async () => {
    const xml = await annotateElement(pooled(), 'Process', { suppliers: [unit('b'), role('b'), unit(' b '), unit('a'), unit('b')] });
    expect((await readAnnotations(xml))['Process']!.suppliers).toEqual([unit('b'), role('b'), unit('a')]);
  });

  it('writes an entry that was there as found, the first of a repeated one', async () => {
    const source = pooled({
      root: ` xmlns:acme="${ACME}"`,
      process: '<lilasipoc:supplier ref="u" type="unit" note="x" acme:since="2026" /><lilasipoc:supplier type="unit" ref="u" note="second" /><lilasipoc:supplier ref=" spaced " />',
    });
    const xml = await annotateElement(source, 'Process', { suppliers: [unit('new'), unit('u'), { type: '', ref: ' spaced ' }] });
    expect(partyTags(xml)).toEqual(['<lilasipoc:supplier type="unit" ref="new" />', expect.stringMatching(/ref="u".*note="x" acme:since="2026"/), '<lilasipoc:supplier ref=" spaced " />']);
  });

  it('keeps what an entry holds besides its attributes', async () => {
    const source = pooled({ root: ` xmlns:acme="${ACME}"`, pool: '<lilasipoc:supplier type="unit" ref="u"><acme:n acme:k="1">hey</acme:n></lilasipoc:supplier>' });
    const xml = await annotateElement(source, 'Process', { suppliers: [unit('u'), unit('v')] });
    expect(xml).toContain('<acme:n acme:k="1">hey</acme:n>\n      </lilasipoc:supplier>\n      <lilasipoc:supplier type="unit" ref="v" />');
  });

  it.each(['constructor', 'toString', '__proto__'])('a ref %s is one like any other (#762)', async (ref) => {
    const xml = await annotateElement(pooled(), 'Process', { suppliers: [unit(ref)], customers: [role(ref)] });
    expect((await readAnnotations(xml))['Process']).toEqual({ suppliers: [unit(ref)], customers: [role(ref)] });
    const next = await annotateElement(xml, 'Process', { suppliers: [unit(ref), unit('u')] });
    expect((await readAnnotations(next))['Process']!.suppliers).toEqual([unit(ref), unit('u')]);
  });

  it('elements with the id `toString` and `constructor` are written; `__proto__` is refused as today', async () => {
    for (const id of ['toString', 'constructor']) {
      const xml = pooled().replaceAll('"Process"', `"${id}"`);
      const [byPool, byId] = await Promise.all(['Pool', id].map((element) => annotateElement(xml, element, { suppliers: [unit('u')] })));
      expect(byPool).toBe(byId);
      expect(Object.hasOwn(await readAnnotations(byId!), id)).toBe(true);
    }
    await expect(annotateElement(pooled().replace('id="Task"', 'id="__proto__"'), 'Process', { suppliers: [unit('u')] })).rejects.toThrow('reservedId');
  });

  it('writes 20 000 suppliers, all of them carried, in time', async () => {
    const list = Array.from({ length: 20_000 }, (_, i) => ({ type: 'x', ref: `u${i}` }));
    const source = pooled({ pool: list.map(({ type, ref }) => `<lilasipoc:supplier type="${type}" ref="${ref}" />`).join('') });
    const started = performance.now();
    const { xml, refusals } = await annotateElements(source, [{ elementId: 'Process', suppliers: list }]);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(refusals).toEqual([]);
    expect(partyTags(xml)).toHaveLength(list.length);
  });
});

describe('a process and its pool (§ 2.3, § 2.4)', () => {
  it('a write to the pool goes to its process, and the rest of it where it goes today', async () => {
    const xml = await annotateElement(pooled({ root: ` xmlns:lila="${LILA}"` }), 'Pool', { suppliers: [unit('u')], refs: { riskRef: ['r'] } });
    expect(await readAnnotations(xml)).toEqual({ Process: { suppliers: [unit('u')] }, Pool: { refs: { riskRef: ['r'] } } });
  });

  it('takes the list of the pool away, and its other list stays', async () => {
    const source = pooled({ pool: '<lilasipoc:supplier type="unit" ref="hand" /><lilasipoc:customer type="unit" ref="c" />' });
    const all = await readAnnotations(await annotateElement(source, 'Process', { suppliers: [unit('u')] }));
    expect(all).toEqual({ Process: { suppliers: [unit('u')] }, Pool: { customers: [unit('c')] } });
    const both = await annotateElement(source, 'Process', { suppliers: [], customers: [] });
    expect(both).not.toContain('extensionElements');
  });

  it('a write that changes only the pool is a change', async () => {
    const source = pooled({ process: '<lilasipoc:supplier type="unit" ref="u" />', pool: '<lilasipoc:supplier type="unit" ref="u" />' });
    for (const elementId of ['Process', 'Pool']) {
      const { xml, changed } = await annotateElements(source, [{ elementId: 'Task', name: 'Greet' }, { elementId, suppliers: [unit('u')] }]);
      expect(changed).toEqual([elementId]);
      expect(partyTags(xml)).toEqual(['<lilasipoc:supplier type="unit" ref="u" />']);
      expect(await annotateElements(xml, [{ elementId, suppliers: [unit('u')] }])).toEqual({ xml, changed: [], refusals: [] });
    }
    // Also when an earlier edit of the same element does not name the list.
    expect((await annotateElements(source, [{ elementId: 'Process', name: '' }, { elementId: 'Process', suppliers: [unit('u')] }])).changed).toEqual(['Process']);
  });

  it('every pool of the process counts, in any collaboration', async () => {
    const source = pooled({ pool: '<lilasipoc:supplier type="x" ref="1" />' }).replace('  <bpmn:process', `  <bpmn:collaboration id="Other"><bpmn:participant id="Pool2" processRef="Process">${extensions('<lilasipoc:supplier type="x" ref="2" />')}</bpmn:participant></bpmn:collaboration>\n  <bpmn:process`);
    const xml = await annotateElement(source, 'Pool2', { suppliers: [{ type: 'x', ref: '2' }, { type: 'x', ref: '1' }] });
    expect(await readAnnotations(xml)).toEqual({ Process: { suppliers: [{ type: 'x', ref: '2' }, { type: 'x', ref: '1' }] } });
  });

  it('an entry that moves from the pool keeps an attribute whose prefix only the pool binds', async () => {
    const pool = '<lilasipoc:supplier type="unit" ref="u" acme:note="x" />';
    const bound = ` xmlns:acme="${ACME}"`;
    const inner = await annotateElement(pooled({ pool, poolAttrs: bound }), 'Pool', { suppliers: [unit('u')] });
    expect(partyTags(inner)).toEqual([`<lilasipoc:supplier xmlns:acme="${ACME}" type="unit" ref="u" acme:note="x" />`]);
    const root = await annotateElement(pooled({ pool, root: bound }), 'Pool', { suppliers: [unit('u')] });
    expect(partyTags(root)).toEqual(['<lilasipoc:supplier type="unit" ref="u" acme:note="x" />']);
  });

  it('two writes of the same list of a process: the later one wins, by its id or by its pool', async () => {
    const source = pooled({ pool: '<lilasipoc:supplier type="person" ref="ben" note="x" />' });
    for (const [first, second] of [['Process', 'Pool'], ['Pool', 'Process']] as const) {
      // The first write removes `ben`; the second still carries it: "already has" is asked of the model as read.
      const { xml, refusals } = await annotateElements(source, [{ elementId: first, suppliers: [unit('a')] }, { elementId: second, suppliers: [unit('b'), person('ben')] }]);
      expect(refusals).toEqual([]);
      expect(partyTags(xml)).toEqual(['<lilasipoc:supplier type="unit" ref="b" />', '<lilasipoc:supplier type="person" ref="ben" note="x" />']);
      // Nor does an entry the first write adds count for the second.
      const added = await annotateElements(source, [{ elementId: first, suppliers: [person('ben')] }, { elementId: second, customers: [person('ben')] }]);
      expect(added.refusals.map((r) => [r.index, r.field, r.reason])).toEqual([[1, 'customers', 'party-type']]);
    }
  });
});

describe('refusals (§ 7)', () => {
  it.each(['Task', 'Lane', 'Collab', 'BlackBox'])('%s is not a process', async (elementId) => {
    const source = pooled();
    const texts = { en: `${elementId}: suppliers and customers go on a process, or on a pool that has one.`, es: `${elementId}: los proveedores y clientes van en un proceso, o en un pool que tenga uno.` };
    for (const locale of ['en', 'es'] as const) {
      const result = await annotateElements(source, [{ elementId, customers: [unit('u')] }], { locale });
      expect(result).toEqual({ xml: source, changed: [], refusals: [{ index: 0, elementId, field: 'customers', reason: 'not-a-process', detail: texts[locale] }] });
      const single = annotateElement(source, elementId, { customers: [] }, { locale });
      await expect(single).rejects.toThrow(texts[locale]);
      await expect(single).rejects.toMatchObject({ name: 'PartyRefusedError', reason: 'not-a-process' });
    }
  });

  it('a type that is neither role nor unit is only carried, from the process or from its pool', async () => {
    const entry = '<lilasipoc:supplier type="person" ref="ben" note="x" />';
    for (const source of [pooled({ process: entry }), pooled({ pool: entry })]) {
      for (const elementId of ['Process', 'Pool']) {
        const { xml, refusals } = await annotateElements(source, [{ elementId, suppliers: [unit('u'), person('ben')] }]);
        expect(refusals).toEqual([]);
        expect(await annotateElement(source, elementId, { suppliers: [unit('u'), person('ben')] })).toBe(xml);
        expect(partyTags(xml)).toEqual(['<lilasipoc:supplier type="unit" ref="u" />', entry]);
        expect(xml.indexOf(entry)).toBeGreaterThan(xml.indexOf('<bpmn:process '));
      }
      for (const [customers, suppliers] of [[[person('ben')], undefined], [undefined, [person('other')]]] as const) {
        const { xml, refusals } = await annotateElements(source, [{ elementId: 'Process', customers, suppliers }], { locale: 'es' });
        expect(xml).toBe(source);
        expect(refusals.map((r) => [r.reason, r.detail])).toEqual([['party-type', 'un proveedor o cliente es un rol o una unidad, no "person".']]);
      }
    }
    await expect(annotateElement(pooled(), 'Process', { suppliers: [person('ben')] })).rejects.toThrow('a supplier or customer is a role or a unit, not "person".');
    await expect(annotateElement(pooled(), 'Process', { suppliers: [{ type: 'Role', ref: 'r' }] })).rejects.toBeInstanceOf(PartyRefusedError);
  });

  it('an empty ref is refused, and one in the file goes away with a write of its list', async () => {
    const source = pooled({ process: '<lilasipoc:supplier type="unit" ref="" /><lilasipoc:supplier type="unit" /><lilasipoc:customer type="unit" ref="" />', pool: '<lilasipoc:supplier type="role" ref="" />' });
    for (const ref of ['', '  ']) {
      const { refusals } = await annotateElements(source, [{ elementId: 'Process', suppliers: [unit(ref)] }]);
      expect(refusals).toEqual([{ index: 0, elementId: 'Process', field: 'suppliers', reason: 'empty-ref', detail: AGENT_TOOL_MESSAGES.en.emptyRef('supplier') }]);
      await expect(annotateElement(source, 'Pool', { customers: [unit(ref)] }, { locale: 'es' })).rejects.toThrow(AGENT_TOOL_MESSAGES.es.emptyRef('customer'));
    }
    const all = await readAnnotations(await annotateElement(source, 'Process', { suppliers: [unit('u')] }));
    expect(all).toEqual({ Process: { suppliers: [unit('u')], customers: [unit('')] } });
  });

  it('one refusal of a batch writes nothing, and every one is listed', async () => {
    const source = pooled();
    const result = await annotateElements(source, [
      { elementId: 'Task', name: 'New' },
      { elementId: 'Task', suppliers: [unit('u')], customers: [person('b')] },
      { elementId: 'Pool', suppliers: [person('b'), unit('')] },
      { elementId: 'Nothing', suppliers: [] },
    ]);
    expect(result.xml).toBe(source);
    expect(result.changed).toEqual([]);
    expect(result.refusals.map((r) => [r.index, r.field, r.reason])).toEqual([
      [1, 'suppliers', 'not-a-process'], [1, 'customers', 'not-a-process'], [2, 'suppliers', 'empty-ref'], [2, 'suppliers', 'party-type'], [3, undefined, 'no-element'],
    ]);
  });
});

/** A model with `inner` on its process, `rootAttrs` on its definitions and `taskAttrs` on its task. */
const foreign = (rootAttrs: string, { inner = '', taskAttrs = '', taskInner = '' } = {}): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"${rootAttrs} id="Defs" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process" isExecutable="false">${extensions(inner)}
    <bpmn:startEvent id="Start" />
    <bpmn:task id="Task" name="Greet"${taskAttrs}>${extensions(taskInner)}</bpmn:task>
    <bpmn:sequenceFlow id="Flow" sourceRef="Start" targetRef="Task" />
  </bpmn:process>
</bpmn:definitions>
`;
const EN = (prefix: string, iri = ACME): string => `this file uses the prefix "${prefix}" for ${iri}, so it cannot be written.`;
const ES = (prefix: string, iri = ACME): string => `este archivo usa el prefijo "${prefix}" para ${iri}, así que no se puede escribir.`;

/** Every write of a model refuses `xml` with the text of § 7, before anything else that is wrong with it. */
async function refusedEverywhere(xml: string, prefix: string, namespace = ACME): Promise<void> {
  for (const [locale, text] of [['en', EN(prefix, namespace)], ['es', ES(prefix, namespace)]] as const) {
    for (const edit of [{ elementId: 'Task', name: 'New' }, { elementId: 'Process', suppliers: [unit('u')] }, { elementId: 'Nothing', name: 'x' }, { elementId: 'Task', suppliers: [person('')] }]) {
      expect(await annotateElements(xml, [edit], { locale })).toEqual({ xml, changed: [], refusals: [{ index: 0, elementId: edit.elementId, reason: 'prefix-in-use', detail: text }] });
    }
    for (const id of ['Task', 'Nothing']) {
      const single = annotateElement(xml, id, { suppliers: [person('')] }, { locale });
      await expect(single).rejects.toThrow(text);
      await expect(single).rejects.toMatchObject({ name: 'PrefixInUseError', reason: 'prefix-in-use', use: { prefix, namespace } });
    }
    for (const layout of [true, false]) {
      for (const operations of [[{ op: 'rename', id: 'Task', name: 'New' }], [{ op: 'nonsense' }], []]) {
        const edited = editBpmn(xml, operations, { locale, layout });
        await expect(edited).rejects.toBeInstanceOf(EditError);
        await expect(edited).rejects.toMatchObject({ issues: [{ op: null, path: 'bpmn', message: text }] });
      }
    }
    expect(await drawMissingDiagram(xml, { locale })).toEqual({ gap: { kind: 'prefix-in-use', detail: text } });
  }
  expect(await layoutMissingDiagram(xml)).toBeUndefined();
  await expect(roundTripXml(xml)).rejects.toThrow(EN(prefix, namespace));
  await expect(writeAttributeDefinitions(xml, [])).rejects.toThrow(EN(prefix, namespace));
}

describe('a foreign use of a prefix (§ 2.2)', () => {
  const own = (prefix: string): string => `<${prefix}:supplier code="7" />`;

  it.each(['lilasipoc', 'lila'])('%s on an element or an attribute, at any depth: every write is refused and every read works', async (prefix) => {
    const bound = ` xmlns:${prefix}="${ACME}"`;
    const acme = ' xmlns:other="urn:other"';
    const files = {
      element: foreign(bound, { inner: own(prefix) }),
      attribute: foreign(bound, { taskAttrs: ` ${prefix}:x="1"` }),
      'attribute of a third namespace': foreign(bound + acme, { taskInner: `<other:a><other:b ${prefix}:x="1" /></other:a>` }),
      'declared on an inner element': foreign('', { taskAttrs: `${bound} ${prefix}:x="1"` }),
      'declared on the element itself': foreign('', { inner: `<${prefix}:supplier${bound} code="7" />` }),
      'an inner element that binds it again': foreign(` xmlns:${prefix}="${prefix === 'lila' ? LILA : SIPOC}"`, { taskInner: `<other:a xmlns:other="urn:other"${bound}><other:b ${prefix}:x="1" /></other:a>` }),
      'in entities': foreign(` xmlns:${prefix}="http://acme.example&#47;sipoc"`, { inner: own(prefix) }),
    };
    for (const [name, xml] of Object.entries(files)) {
      expect(foreignPrefixUse(xml), name).toEqual({ prefix, namespace: ACME });
      await refusedEverywhere(xml, prefix);
      // Reading never refuses, and a write with nothing to change gives the text back.
      expect(await readCatalogReferences(xml)).toEqual([]);
      expect(await rewriteCatalogReferences(xml, () => null)).toEqual({ xml, changed: 0 });
      expect(await annotateElements(xml, [{ elementId: 'Task', name: 'Greet' }])).toEqual({ xml, changed: [], refusals: [] });
      expect((await parseBpmn(xml)).ir).toEqual((await parseBpmn(foreign(''))).ir);
    }
  });

  it('is said before a content that cannot be written back', async () => {
    const xml = foreign(` xmlns:lila="${ACME}"`, { taskAttrs: ' lila:x="1"' }).replace('<bpmn:startEvent id="Start" />', '<bpmn:startEvent id="Start" /><bpmn:task id="Start" />');
    await expect(annotateElement(xml, 'Task', { documentation: 'x' })).rejects.toThrow(EN('lila'));
    expect((await annotateElements(xml, [{ elementId: 'Task', name: 'x' }])).refusals.map((r) => r.reason)).toEqual(['prefix-in-use']);
    await expect(readCatalogReferences(xml)).rejects.toThrow('duplicateId');
  });

  it('names the first use in file order, of an element before its attributes', () => {
    const bound = ' xmlns:lila="urn:l" xmlns:lilasipoc="urn:s"';
    expect(foreignPrefixUse(foreign(bound, { inner: '<lilasipoc:a lila:x="1" />' }))).toEqual({ prefix: 'lilasipoc', namespace: 'urn:s' });
    expect(foreignPrefixUse(foreign(bound, { inner: '<x:a xmlns:x="urn:x" lila:x="1" lilasipoc:y="1" />' }))).toEqual({ prefix: 'lila', namespace: 'urn:l' });
  });

  it('a prefix of another name, or one that is only declared, is written with everything kept', async () => {
    const sipoc = foreign(` xmlns:sipoc="${ACME}"`, { inner: own('sipoc'), taskAttrs: ' sipoc:x="1"' });
    for (const id of ['Process', 'Task']) {
      const xml = await annotateElement(sipoc, id, id === 'Process' ? { suppliers: [unit('u')] } : { documentation: 'x' });
      expect(xml).toContain('<sipoc:supplier code="7" />');
      expect(xml).toContain('sipoc:x="1"');
    }
    const edited = await editBpmn(sipoc, [{ op: 'rename', id: 'Task', name: 'New' }]);
    expect(edited.xml).toContain('<sipoc:supplier code="7" />');

    for (const prefix of ['lilasipoc', 'lila']) {
      const declared = foreign(` xmlns:${prefix}="${ACME}"`);
      expect(foreignPrefixUse(declared)).toBeUndefined();
      const xml = await annotateElement(declared, 'Process', { suppliers: [unit('u')], refs: { riskRef: ['r'] } });
      expect(xml).toContain(prefix === 'lila' ? '<lila_1:riskRef ref="r" />' : '<lilasipoc_1:supplier type="unit" ref="u" />');
      expect((await readAnnotations(xml))['Process']).toEqual({ suppliers: [unit('u')], refs: { riskRef: ['r'] } });
    }
  });

  it('text, comments, CDATA, instructions and values are not a use', () => {
    const bound = ` xmlns:lila="${ACME}"`;
    const noise = ['<!-- <lila:x/> -->', '<![CDATA[<lila:x/>]]>', '<?pi <lila:x/> ?>', '&lt;lila:x/&gt;', 'lila:x="1"'];
    for (const text of noise) expect(foreignPrefixUse(foreign(bound, { taskInner: text })), text).toBeUndefined();
    expect(foreignPrefixUse(foreign(bound, { taskAttrs: ' note="lila:x > <lila:x/>"' }))).toBeUndefined();
    expect(foreignPrefixUse(`<!DOCTYPE a [<!ENTITY b "<lila:x/>">]>${foreign(bound).slice(38)}`)).toBeUndefined();
    // A declaration in a comment binds nothing, and one goes out of scope with its element.
    expect(foreignPrefixUse(foreign(` xmlns:lila="${LILA}"`, { inner: `<!-- xmlns:lila="${ACME}" --><lila:riskRef ref="r" />` }))).toBeUndefined();
    expect(foreignPrefixUse(foreign(` xmlns:lila="${LILA}" xmlns:o="urn:o"`, { inner: `<o:a xmlns:lila="${ACME}" /><lila:riskRef ref="r" />` }))).toBeUndefined();
    expect(foreignPrefixUse(foreign(` xmlns:lila="${LILA}" xmlns:o="urn:o"`, { inner: `<o:a xmlns:lila="${ACME}"><o:b /></o:a><lila:riskRef ref="r" />` }))).toBeUndefined();
  });

  it('the other namespace of Lila is another one: swapped, or under one of the two prefixes, it is refused', async () => {
    const swapped = foreign(` xmlns:lilasipoc="${LILA}" xmlns:lila="${SIPOC}"`, { inner: '<lilasipoc:riskRef ref="r" /><lila:supplier type="unit" ref="w" />' });
    await refusedEverywhere(swapped, 'lilasipoc', LILA);
    await refusedEverywhere(foreign(` xmlns:lila="${SIPOC}"`, { inner: '<lila:supplier type="unit" ref="w" />' }), 'lila', SIPOC);
    expect((await readAnnotations(swapped))['Process']).toEqual({ suppliers: [unit('w')], refs: { riskRef: ['r'] } });
    // Only declared, it is written: the other namespace takes a prefix that is free.
    const declared = await annotateElement(foreign(` xmlns:lilasipoc="${LILA}"`), 'Process', { suppliers: [unit('u')], refs: { riskRef: ['r'] } });
    expect((await readAnnotations(declared))['Process']).toEqual({ suppliers: [unit('u')], refs: { riskRef: ['r'] } });
  });

  /** `riskRef` under the alias `b`, on a task where `prefix`, an alias of the same namespace, is bound again to that of suppliers. */
  const rebound = (prefix: string): string =>
    foreign(` xmlns:b="${LILA}" xmlns:${prefix}="${LILA}"`, { taskAttrs: ` xmlns:${prefix}="${SIPOC}"`, taskInner: `<b:riskRef ref="risk-1" /><${prefix}:supplier type="unit" ref="u" />` });

  it('a reference of Lila does not move to its other namespace with a write of another element', async () => {
    const xml = rebound('lila');
    expect((await readAnnotations(xml))['Task']).toEqual({ refs: { riskRef: ['risk-1'] }, suppliers: [unit('u')] });
    await refusedEverywhere(xml, 'lila', SIPOC);
    expect(await withDiagram(xml, 'Process', 'en')).toEqual({ xml, laidOut: false, note: AGENT_TOOL_MESSAGES.en.diagramRefused(EN('lila', SIPOC)) });
  });

  it('nor when the prefix is a neutral one', async () => {
    const xml = rebound('x');
    expect(foreignPrefixUse(xml)).toBeUndefined();
    const issues = [{ kind: 'reboundPrefix', prefix: 'x', namespace: SIPOC }];
    for (const write of [
      () => annotateElement(xml, 'Process', { documentation: 'x' }),
      () => annotateElements(xml, [{ elementId: 'Start', name: 'x' }]),
      () => roundTripXml(xml),
      () => writeAttributeDefinitions(xml, []),
    ]) await expect(write()).rejects.toMatchObject({ name: 'ContentLossError', issues });
    await expect(editBpmn(xml, [{ op: 'rename', id: 'Start', name: 'New' }], { locale: 'es' })).rejects.toThrow(ES('x', SIPOC));
    expect(await drawMissingDiagram(xml, { locale: 'es' })).toEqual({ gap: { kind: 'unwritable', detail: ES('x', SIPOC) } });
    expect((await withDiagram(xml, 'Process', 'en')).xml).toBe(xml);
  });

  it('nor an element of BPMN, when it is a prefix of BPMN that is bound to one of Lila', async () => {
    const xml = foreign(' xmlns:b="http://www.omg.org/spec/BPMN/20100524/MODEL"', { taskAttrs: ` xmlns:b="${SIPOC}"`, taskInner: '<b:supplier type="unit" ref="u" />' });
    await expect(annotateElement(xml, 'Process', { documentation: 'x' })).rejects.toMatchObject({ issues: [{ kind: 'reboundPrefix', prefix: 'b' }] });
  });

  it('a new supplier is not written under a prefix bound to another namespace there', async () => {
    const xml = foreign(` xmlns:x="${SIPOC}"`, { inner: '<x:riskRef ref="r" />' }).replace('<bpmn:process', `<bpmn:process xmlns:x="${LILA}"`);
    await expect(annotateElement(xml, 'Process', { suppliers: [unit('u')] })).rejects.toMatchObject({ issues: [{ kind: 'reboundPrefix', prefix: 'x', namespace: LILA }] });
    // Nothing of Lila's changes namespace with this one: it is written.
    expect((await readAnnotations(await annotateElement(xml, 'Process', { documentation: 'x' })))['Process']).toEqual({ documentation: 'x', refs: { riskRef: ['r'] } });
    // Nor where bpmn-moddle gives the other namespace a prefix that is free.
    const acme = await annotateElement(foreign(` xmlns:x="${SIPOC}"`).replace('<bpmn:process', `<bpmn:process xmlns:x="${ACME}"`), 'Process', { suppliers: [unit('u')] });
    expect(acme).toContain(`xmlns:x_1="${ACME}"`);
    expect((await readAnnotations(acme))['Process']).toEqual({ suppliers: [unit('u')] });
  });

  it('counts a namespace one of the prefixes was the first to bind, through any prefix: it would be lost', async () => {
    const xml = foreign(` xmlns:lila="${ACME}" xmlns:acme="${ACME}"`, { taskAttrs: ' acme:x="1"' });
    expect(foreignPrefixUse(xml)).toEqual({ prefix: 'lila', namespace: ACME });
    const safe = foreign(` xmlns:acme="${ACME}" xmlns:lila="${ACME}"`, { taskAttrs: ' acme:x="1"' });
    expect(foreignPrefixUse(safe)).toBeUndefined();
    expect(await annotateElement(safe, 'Task', { documentation: 'x' })).toContain('acme:x="1"');
  });

  it('takes linear time on large and hostile files', () => {
    const open = '<a xmlns:lila="urn:x" xmlns:b="urn:b"';
    const files = [
      `${open} ${'a'.repeat(1e6)}/>`,
      `${open}>${'<!a>'.repeat(250_000)}</a>`,
      `${open}>${'<!--'.repeat(250_000)}`,
      `${open}>${"xmlns:lila='".repeat(80_000)}`,
      `${open}>${Array.from({ length: 50_000 }, (_, i) => `<b:c xmlns:p${i}="u${i}">`).join('')}${'</b:c>'.repeat(50_000)}</a>`,
      `${open}>${'<b:c x="1" />'.repeat(200_000)}</a>`,
    ];
    for (const xml of files) {
      const started = performance.now();
      expect(foreignPrefixUse(xml)).toBeUndefined();
      expect(performance.now() - started).toBeLessThan(5000);
    }
  });

  it('a catalog delete, replace or adopt that would write such a model writes none; one with no use in it goes through', async () => {
    const withModel = (slug: string, change: (xml: string) => string): ProjectDocument =>
      withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: change(p.model.xml) } } : p)), { repository: true });
    // Check-out comes after Check-in, which is written first and must not be.
    const document = withModel('check-out', (xml) => xml.replace('<bpmn:task id="Task_Close"', `<bpmn:task xmlns:lilasipoc="${ACME}" lilasipoc:x="1" id="Task_Close"`));
    const before = JSON.stringify(document);
    for (const choice of [{ removeReferences: true }, { replaceWith: SHIFT_SUPERVISOR }]) {
      await expect(deleteCatalogObject(document, { id: RECEPTIONIST, type: 'role', ...choice })).rejects.toBeInstanceOf(PrefixInUseError);
    }
    expect(JSON.stringify(document)).toBe(before);
    const other = await deleteCatalogObject(document, { id: 'system-h9pms4b7k2xw', type: 'system', removeReferences: true });
    expect(other.change.processes.map((p) => p.slug)).toEqual(['check-in']);
    expect(modelOf('check-out', other.document)).toBe(modelOf('check-out', document));

    const adoptable = withModel('billing', (xml) => xml.replace('roleRef="rol-legacy"', 'roleRef="Legacy role"').replace('<bpmn:task id="Task_Invoice"', `<bpmn:task xmlns:lila="${ACME}" lila:x="1" id="Task_Invoice"`));
    // `lila` bound again there: its own references on that task are no longer Lila's, so nothing to adopt in it.
    expect((await adoptReference(adoptable, { type: 'role', ref: 'Legacy role' })).change.processes).toEqual([]);
    const used = withModel('billing', (xml) => xml.replace('roleRef="rol-legacy"', 'roleRef="Legacy role"').replace('<bpmn:startEvent id="Start_1"', `<bpmn:startEvent xmlns:lila="${ACME}" lila:x="1" id="Start_1"`));
    await expect(adoptReference(used, { type: 'role', ref: 'Legacy role' })).rejects.toBeInstanceOf(PrefixInUseError);
    expect((await usageIndex(used)).unresolved.some((r) => r.id === 'Legacy role')).toBe(true);
  });
});

describe('what the elements must not change (§ 11)', () => {
  const outputs = async (document: ProjectDocument): Promise<Record<string, unknown>> => {
    const parsed = await parseBpmn(modelOf('check-in', document));
    return {
      raci: raciViewCsv(await raciView(document)),
      risks: (await riskRegisterWorkbook(document)).bytes,
      elements: await repositoryElementTable(document),
      summary: await repositorySummary(document),
      cards: await Promise.all(processesOf(document).map((p) => processCard(document, p.id!))),
      book: processCardWorkbook(await processCard(document, processesOf(document)[0]!.id!)).bytes,
      role: catalogCsv(document, 'role'),
      unit: catalogCsv(document, 'unit'),
      object: await objectCard(document, 'role', RECEPTIONIST),
      lint: await lintCatalog(document),
      manual: (await buildRepositoryManual(document, { date: '2026-12-22', locale: 'en', format: 'html' })).doc,
      document: toHtml(buildProcessDocument({ ...parsed, annotations: await readAnnotations(modelOf('check-in', document)), title: 'Check-in', date: '2026-12-22' })),
    };
  };

  test('the reports, the cards and the sheets of the fixture', async () => {
    const [with_, without] = [await outputs(hotel), await outputs(plain)];
    // The summary and the lint see the elements as references (#1004); nothing else changes.
    const { summary, lint, ...rest } = with_;
    const { summary: before, lint: warnings, ...others } = without;
    expect(rest).toEqual(others);
    expect(summary).not.toEqual(before);
    expect((lint as unknown[]).length).toBe((warnings as unknown[]).length + 2);
  });

  test('a file without the elements: no declaration of the namespace after any write', async () => {
    const xml = modelOf('check-in', plain);
    expect(foreignPrefixUse(xml)).toBeUndefined();
    for (const out of [
      await annotateElement(xml, 'Task_Greet', { documentation: 'x' }),
      (await editBpmn(xml, [{ op: 'rename', id: 'Task_Greet', name: 'New' }])).xml,
      (await layoutMissingDiagram(xml))!,
      await roundTripXml(xml),
    ]) expect(out).not.toContain('lilasipoc');
  });
});

describe('one set of descriptors', () => {
  const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
  /** The sources without their comments, by path. */
  const sources = ['packages/engine/src', 'packages/engine/bench', 'packages/mcp/src', 'apps/web/src', 'apps/desktop/src'].flatMap((folder) =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$/.test(name))
      .map((name) => [`${folder}/${name}`.replaceAll('\\', '/'), readFileSync(join(ROOT, folder, name), 'utf8').replace(/^\s*(?:\/?\*|\/\/).*$/gm, '')] as const),
  );

  test('every `BpmnModdle(` and `moddleExtensions` of the sources takes all the descriptors', () => {
    const found = sources.flatMap(([file, text]) => [...text.matchAll(/\b(?:BpmnModdle\(([^)]*)\)|moddleExtensions\s*:\s*([^\n]*?)\s*(?:[,}]|$))/gm)].map((match) => [file, match[1] ?? match[2]!]));
    // Two read or write no element of Lila: they take no descriptor. `moddle.ts` declares the function.
    const bare = found.filter(([, given]) => !/^LILA_MODDLE(?:,|$)/.test(given)).map(([file]) => file!);
    expect([...new Set(bare)].sort()).toEqual(['packages/engine/src/bpmn/drawable.ts', 'packages/engine/src/bpmn/edit-layout.ts', 'packages/engine/src/bpmn/moddle.ts']);
    expect(found.length - bare.length).toBeGreaterThanOrEqual(15);
    const importers = sources.filter(([, text]) => /from '[^']*\.moddle\.json'/.test(text)).map(([file]) => file);
    expect(importers).toEqual(['packages/engine/src/bpmn/moddle-extensions.ts']);
  });

  test('the constant holds the three descriptors under their prefixes', () => {
    expect(Object.entries(LILA_MODDLE).map(([key, { prefix, uri }]) => [key, prefix, uri])).toEqual([['lila', 'lila', LILA], ['lilasipoc', 'lilasipoc', SIPOC], ['lilaobjects', 'lilaobjects', OBJECTS]]);
  });
});
