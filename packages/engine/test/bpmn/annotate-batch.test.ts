/**
 * `annotateElements` (#804): several element edits of one process model as one atomic write, every
 * refusal listed, the input string kept when nothing changes; plus the RACI-letter rule and the
 * id-list cell of the element table. On session 4's "Hotel tables" fixture (#820).
 */
import { parseBpmn } from '../../src/bpmn/parse.js';
import { describe, expect, it, test } from 'vitest';

import {
  AnnotationContentLossError,
  annotatableElements,
  annotateElement,
  annotateElements,
  formatIdListCell,
  parseIdListCell,
  readAnnotations,
  withRaciLetter,
  type Responsibility,
} from '../../src/bpmn/index.js';
import { AGENT_TOOL_MESSAGES } from '../../src/messages/index.js';
import { processesOf, usageIndex, withProcesses, type ProcessDocument } from '../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, LEGACY_ROLE, RECEPTIONIST, SHIFT_SUPERVISOR } from '../project/fixtures/hotel.js';
import { BOOKING } from '../project/fixtures/products-hotel.js';
import { CHECK_IN_XML, GHOST_DOC, hotelTables, hotelTablesIds, PMS, REG_CARD } from '../project/fixtures/hotel-tables.js';

const r = (type: string, roleRef: string): Responsibility => ({ type, roleRef });
const modelOf = (slug: string, document = hotelTables()): string => processesOf(document).find((p) => p.slug === slug)!.model.xml;
const BILLING_XML = modelOf('billing');

const THREE = [
  { elementId: 'Task_Greet', name: 'Welcome guest' },
  { elementId: 'Task_Verify', refs: { systemRef: [] } },
  { elementId: 'Task_Payment', documentation: 'Card or cash.' },
] as const;

describe('annotateElements (#804)', () => {
  test('one RACI-letter cell: Task_Greet gets I Auditor, and the usage index sees it', async () => {
    const before = await readAnnotations(CHECK_IN_XML);
    const greet = before['Task_Greet']!;
    const result = await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Greet', responsibilities: withRaciLetter(greet.responsibilities!, 'I', [AUDITOR]) }]);
    expect(result.refusals).toEqual([]);
    expect(result.changed).toEqual(['Task_Greet']);
    const after = (await readAnnotations(result.xml))['Task_Greet']!;
    expect(after.responsibilities).toEqual([r('R', RECEPTIONIST), r('I', AUDITOR)]);
    expect(after.documentation).toBe(greet.documentation);

    const document = hotelTables();
    const edited = withProcesses(document, processesOf(document).map((p): ProcessDocument =>
      p.slug === 'check-in' ? { ...p, model: { ...p.model, xml: result.xml } } : p));
    const uses = (await usageIndex(edited)).uses[`role/${AUDITOR}`]!.map((u) => ('slug' in u ? `${u.slug}/${u.element} ${u.relation}` : ''));
    expect(uses.sort()).toEqual(['archive/Task_File responsibility:R', 'check-in/Task_Greet responsibility:I', 'check-in/Task_Payment responsibility:I']);
  });

  test('three edits apply in one call, in edit order', async () => {
    const result = await annotateElements(CHECK_IN_XML, THREE);
    expect(result.refusals).toEqual([]);
    expect(result.changed).toEqual(['Task_Greet', 'Task_Verify', 'Task_Payment']);
    expect((await annotatableElements(result.xml))['Task_Greet']!.name).toBe('Welcome guest');
    const after = await readAnnotations(result.xml);
    expect(after['Task_Verify']!.refs).toEqual({ input: [REG_CARD] });
    expect(after['Task_Payment']!.documentation).toBe('Card or cash.');
    expect(Object.keys(after['Task_Payment']!.refs!).sort()).toEqual(['documentRef', 'output', 'systemRef']);
  });

  test('any refusal refuses the whole list, and every refusal is listed, in English and Spanish', async () => {
    const edits = [
      ...THREE,
      { elementId: 'Task_Nope', documentation: 'x' },
      { elementId: 'Task_Payment', responsibilities: [r('X', AUDITOR)] },
    ];
    const en = await annotateElements(CHECK_IN_XML, edits);
    expect(en.xml).toBe(CHECK_IN_XML);
    expect(en.changed).toEqual([]);
    expect(en.refusals).toEqual([
      { index: 3, elementId: 'Task_Nope', reason: 'no-element', detail: AGENT_TOOL_MESSAGES.en.noElement('Task_Nope') },
      { index: 4, elementId: 'Task_Payment', field: 'responsibilities', reason: 'raci-type', detail: AGENT_TOOL_MESSAGES.en.raciType('X') },
    ]);
    expect(en.refusals[0]!.detail).toBe('no element of the model has the id "Task_Nope".');
    const es = await annotateElements(CHECK_IN_XML, edits, { locale: 'es' });
    expect(es.refusals.map((x) => x.detail)).toEqual(['ningún elemento del modelo tiene el id "Task_Nope".', '"X" no es un tipo RACI; usa R, A, C o I.']);
  });

  test('a no-op returns the input string, on hand-written models annotateElement re-serializes', async () => {
    const refs = { systemRef: [PMS], input: [REG_CARD] };
    expect(await annotateElement(CHECK_IN_XML, 'Task_Verify', { refs })).not.toBe(CHECK_IN_XML);
    expect(await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Verify', refs }])).toEqual({ xml: CHECK_IN_XML, changed: [], refusals: [] });

    const invoice = [r('R', BILLING_CLERK), r('C', LEGACY_ROLE)];
    expect((await readAnnotations(BILLING_XML))['Task_Invoice']!.responsibilities).toEqual(invoice);
    const same = await annotateElements(BILLING_XML, [{ elementId: 'Task_Invoice', responsibilities: invoice }]);
    expect(same.xml).toBe(BILLING_XML);
    expect(same.changed).toEqual([]);

    const name = await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Greet', name: 'Greet guest' }]);
    expect(name.xml).toBe(CHECK_IN_XML);
    expect(name.changed).toEqual([]);
    // Replacing one kind re-orders the refs keys: still the same annotations.
    expect((await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Verify', refs: { systemRef: [PMS] } }])).xml).toBe(CHECK_IN_XML);
  });

  test('BPMN references stay free: an unknown role and a ghost document are written as given (trimmed)', async () => {
    const result = await annotateElements(CHECK_IN_XML, [
      { elementId: 'Task_Greet', responsibilities: [r('C', ' rol-legacy ')], refs: { documentRef: [GHOST_DOC] } },
    ]);
    expect(result.refusals).toEqual([]);
    const greet = (await readAnnotations(result.xml))['Task_Greet']!;
    expect(greet.responsibilities).toEqual([r('C', LEGACY_ROLE)]);
    expect(greet.refs).toEqual({ documentRef: [GHOST_DOC] });
  });

  test('two edits of one element merge, the later key winning; a name is set and cleared', async () => {
    const result = await annotateElements(CHECK_IN_XML, [
      { elementId: 'Task_Verify', name: 'Check booking', refs: { systemRef: [] } },
      { elementId: 'Task_Verify', name: '', documentation: 'Look it up.' },
    ]);
    expect(result.changed).toEqual(['Task_Verify']);
    expect((await annotatableElements(result.xml))['Task_Verify']!.name).toBe('');
    expect(result.xml).not.toContain('name="Verify booking"');
    const verify = (await readAnnotations(result.xml))['Task_Verify']!;
    expect(verify.documentation).toBe('Look it up.');
    expect(verify.refs).toEqual({ input: [REG_CARD] });
  });

  test('pool: documentation goes to the process it executes; RACI on that process is refused', async () => {
    const doc = await annotateElements(CHECK_IN_XML, [{ elementId: 'Pool_1', documentation: 'Front desk.' }]);
    expect(doc.changed).toEqual(['Pool_1']);
    const after = await readAnnotations(doc.xml);
    expect(after['Process_CheckIn']!.documentation).toBe('Front desk.');
    expect(after['Pool_1']).toBeUndefined();

    const raci = await annotateElements(CHECK_IN_XML, [{ elementId: 'Process_CheckIn', responsibilities: [r('R', RECEPTIONIST)] }]);
    expect(raci.xml).toBe(CHECK_IN_XML);
    expect(raci.refusals).toEqual([
      { index: 0, elementId: 'Process_CheckIn', field: 'responsibilities', reason: 'process-raci-on-pool', detail: AGENT_TOOL_MESSAGES.en.processRaciOnPool('Process_CheckIn', 'Pool_1') },
    ]);
  });

  test('shape refusals: empty role, unknown reference kind, empty reference, no name', async () => {
    const result = await annotateElements(CHECK_IN_XML, [
      { elementId: 'Task_Greet', responsibilities: [r('R', '  ')] },
      { elementId: 'Task_Greet', refs: { riskRef: [' '], nope: ['a'] } },
      { elementId: 'Defs_Process_CheckIn', name: 'x' },
    ], { locale: 'es' });
    expect(result.xml).toBe(CHECK_IN_XML);
    expect(result.refusals.map(({ index, field, reason }) => [index, field, reason])).toEqual([
      [0, 'responsibilities', 'empty-role'],
      [1, 'refs', 'empty-ref'],
      [1, 'refs', 'unknown-ref-kind'],
      [2, 'name', 'no-name'],
    ]);
    expect(result.refusals[3]!.detail).toBe(AGENT_TOOL_MESSAGES.es.noName('Defs_Process_CheckIn', 'bpmn:Definitions'));
  });

  test('uses and makes (RM-08 § 5) replace the element\'s own lists; refusals name the list', async () => {
    const booking = { type: 'data-entity', ref: BOOKING };
    const written = await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Verify', uses: [booking], makes: [booking] }]);
    expect(written).toMatchObject({ changed: ['Task_Verify'], refusals: [] });
    expect(written.xml).toMatch(new RegExp(`<lilaobjects:uses type="data-entity" ref="${BOOKING}" />\\s*<lilaobjects:makes type="data-entity" ref="${BOOKING}" />`));
    expect((await readAnnotations((await annotateElements(written.xml, [{ elementId: 'Task_Verify', makes: [] }])).xml))['Task_Verify']).toMatchObject({ uses: [booking] });

    const bad = await annotateElements(CHECK_IN_XML, [
      { elementId: 'Task_Verify', uses: [{ type: 'document', ref: 'x' }], makes: [{ type: 'product', ref: ' ' }] },
      { elementId: 'Process_CheckIn', uses: [booking] },
    ]);
    expect(bad.xml).toBe(CHECK_IN_XML);
    expect(bad.refusals.map((x) => [x.index, x.field, x.reason])).toEqual([
      [0, 'uses', 'object-type'], [0, 'makes', 'empty-ref'], [1, 'uses', 'process-raci-on-pool'],
    ]);
    expect(bad.refusals[0]!.detail).toBe('an element makes or uses a product or a data-entity, not "document".');
  });

  test('two edits of one element: an entry of an unknown type it had is carried, whatever the first drops', async () => {
    const xml = (await annotateElements(CHECK_IN_XML, [{ elementId: 'Task_Verify', uses: [{ type: 'product', ref: 'p' }] }])).xml
      .replace('type="product" ref="p"', 'type="service" ref="p" note="kept"');
    const result = await annotateElements(xml, [
      { elementId: 'Task_Verify', uses: [] },
      { elementId: 'Task_Verify', uses: [{ type: 'service', ref: 'p' }, { type: 'product', ref: 'q' }] },
    ]);
    expect(result.refusals).toEqual([]);
    expect(result.xml).toContain('<lilaobjects:uses type="service" ref="p" note="kept" />');
  });

  test('a foreign RACI type already on the element is carried through; a new one is refused', async () => {
    const foreign = [r('R', RECEPTIONIST), r('Owner', 'role-x'), r('A', SHIFT_SUPERVISOR)];
    const xml = await annotateElement(CHECK_IN_XML, 'Task_Verify', { responsibilities: foreign });
    expect((await readAnnotations(xml))['Task_Verify']!.responsibilities).toEqual(foreign);
    const withC = withRaciLetter(foreign, 'C', [AUDITOR]);
    const result = await annotateElements(xml, [{ elementId: 'Task_Verify', responsibilities: withC }]);
    expect(result.refusals).toEqual([]);
    expect((await readAnnotations(result.xml))['Task_Verify']!.responsibilities).toEqual(withC);

    const fresh = await annotateElements(xml, [{ elementId: 'Task_Greet', responsibilities: [r('Owner', 'role-y')] }]);
    expect(fresh.refusals.map((x) => x.reason)).toEqual(['raci-type']);
  });

  test('attribute values are validated and merged; refusals are listed', async () => {
    const withDefinitions = CHECK_IN_XML.replace(
      '<bpmn:collaboration id="Collab_1">',
      '<bpmn:collaboration id="Collab_1"><bpmn:extensionElements><lila:attributeDefinition id="cost" name="Cost" type="number" appliesTo="task" /><lila:attributeDefinition id="lane-code" name="Code" type="text" appliesTo="lane" /></bpmn:extensionElements>',
    );
    const ok = await annotateElements(withDefinitions, [{ elementId: 'Task_Greet', attributes: { Cost: '12' } }]);
    expect((await readAnnotations(ok.xml))['Task_Greet']!.attributes).toEqual([{ ref: 'cost', value: '12' }]);
    const bad = await annotateElements(withDefinitions, [{ elementId: 'Task_Greet', attributes: { cost: 'twelve', nope: '1', 'lane-code': 'x' } }]);
    expect(bad.xml).toBe(withDefinitions);
    expect(bad.refusals.map((x) => x.reason)).toEqual(['attribute-number', 'unknown-attribute', 'attribute-not-applicable']);
  });

  test('`__proto__` (#762): rejects with the ContentLossError annotateElement throws, naming it', async () => {
    const xml = modelOf('archive', hotelTablesIds());
    await expect(annotateElement(xml, '__proto__', { documentation: 'x' })).rejects.toThrow('"kind":"reservedId","id":"__proto__"');
    await expect(annotateElements(xml, [{ elementId: '__proto__', documentation: 'x' }])).rejects.toBeInstanceOf(AnnotationContentLossError);
  });

  test.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty'])('the element id `%s` (#762) is edited and read back', async (id) => {
    const xml = modelOf('archive', hotelTablesIds()).replaceAll('__proto__', 'Task_File').replaceAll('"toString"', '"Task_Shred"').replaceAll('Task_File', id);
    const edited = await annotateElements(xml, [{ elementId: id, documentation: 'x' }]);
    expect(edited.refusals).toEqual([]);
    const read = await readAnnotations(edited.xml);
    expect(Object.hasOwn(read, id) && read[id]!.documentation).toBe('x');
    expect((await parseBpmn(edited.xml)).ir.nodes[id]).toMatchObject({ type: 'task' });
  });
});

describe('withRaciLetter (#804)', () => {
  const input = [r('R', RECEPTIONIST), r('Owner', 'role-x'), r('A', SHIFT_SUPERVISOR)];
  test('replaces the letter in place, appends a new one, and removes an emptied one', () => {
    expect(withRaciLetter(input, 'R', [AUDITOR, BILLING_CLERK])).toEqual([r('R', AUDITOR), r('R', BILLING_CLERK), r('Owner', 'role-x'), r('A', SHIFT_SUPERVISOR)]);
    expect(withRaciLetter(input, 'C', [AUDITOR])).toEqual([r('R', RECEPTIONIST), r('Owner', 'role-x'), r('A', SHIFT_SUPERVISOR), r('C', AUDITOR)]);
    expect(withRaciLetter(input, 'A', [])).toEqual([r('R', RECEPTIONIST), r('Owner', 'role-x')]);
  });
});

describe('the id-list cell (#804, RM-03 § 10)', () => {
  test('parseIdListCell', () => {
    expect(parseIdListCell('constructor; system-h9pms4b7k2xw')).toEqual({ ids: ['constructor', 'system-h9pms4b7k2xw'] });
    expect(parseIdListCell('role-h5rc9p4t1n6s;role-h5rc9p4t1n6s')).toEqual({ refusal: 'duplicate-reference', detail: 'role-h5rc9p4t1n6s' });
    expect(parseIdListCell(' ; ')).toEqual({ ids: [] });
    expect(parseIdListCell('["Night manager"]')).toEqual({ ids: ['Night manager'] });
    expect(parseIdListCell('[1]')).toMatchObject({ refusal: 'invalid' });
    expect(parseIdListCell('[nope')).toMatchObject({ refusal: 'invalid' });
  });

  test('formatIdListCell', () => {
    expect(formatIdListCell(['a-1', 'Night manager'])).toBe('["a-1","Night manager"]');
    expect(formatIdListCell(['constructor', 'system-h9pms4b7k2xw'])).toBe('constructor; system-h9pms4b7k2xw');
    expect(parseIdListCell(formatIdListCell(['a-1', 'Night manager']))).toEqual({ ids: ['a-1', 'Night manager'] });
  });
});
