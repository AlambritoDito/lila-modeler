/**
 * What a task makes and uses (#1243, #1247, RM-08 § 5): `lilaobjects:uses` and `lilaobjects:makes`
 * read and written, what a write of anything else does with them, with a file that uses the prefix
 * for another namespace, and with a file that has none of them. The canvas half is in
 * `apps/web/src/bpmnRoundtrip.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { editBpmn, EditError, layoutMissingDiagram } from '../../src/bpmn/edit.js';
import {
  annotateElement, annotateElements, foreignPrefixUse, ObjectRefusedError, parseBpmn, readAnnotations, readCatalogReferences, rewriteCatalogReferences,
  roundTripXml, type ObjectReference,
} from '../../src/bpmn/index.js';
import { buildProcessDocument, toHtml } from '../../src/process-document.js';
import { catalogCsv, processesOf, raciView, raciViewCsv, riskControlMatrix, riskRegisterWorkbook, type ProjectDocument } from '../../src/project/index.js';
import { buildRepositoryManual } from '../../src/repository-manual.js';
import { buildRiskReport } from '../../src/risk-report.js';
import { productsHotel, withMakesAndUses } from '../project/fixtures/products-hotel.js';
import { RISK_OBJECTS } from '../project/fixtures/risk-hotel.js';

const OBJECTS = 'https://lila-modeler.org/schema/bpmn/objects/1';
const SIPOC = 'https://lila-modeler.org/schema/bpmn/sipoc/1';
const ACME = 'http://acme.example/objects';

/** The example of § 5.1, and a product whose id is `constructor` (#762). */
const ELEMENTS = `<bpmn:extensionElements>
        <lilaobjects:uses type="data-entity" ref="data-entity-h0b00k1ng0a1" />
        <lilaobjects:makes type="data-entity" ref="data-entity-h0b00k1ng0a1" />
        <lilaobjects:makes type="product" ref="constructor" />
      </bpmn:extensionElements>`;
const model = (inner: string, root = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"${root} id="Defs" targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process" isExecutable="false">
    <bpmn:task id="Task_Verify" name="Verify booking">
      ${inner}
    </bpmn:task>
    <bpmn:task id="Task_Other" name="Greet" />
  </bpmn:process>
</bpmn:definitions>
`;
const WITH = model(ELEMENTS, ` xmlns:lilaobjects="${OBJECTS}"`);
const PLAIN = model('<bpmn:documentation>x</bpmn:documentation>');

/** `xml` after each write of the engine, none of which names the first task. */
const written = async (xml: string): Promise<string[]> => [
  await annotateElement(xml, 'Task_Other', { documentation: 'x', refs: { riskRef: ['r'] } }),
  await annotateElement(xml, 'Process', { suppliers: [{ type: 'unit', ref: 'u' }] }),
  (await editBpmn(xml, [{ op: 'rename', id: 'Task_Other', name: 'New' }])).xml,
  (await layoutMissingDiagram(xml))!,
];

describe('a model with the elements', () => {
  it('keeps them byte for byte when something else is written', async () => {
    for (const xml of await written(WITH)) {
      expect(xml).toContain(ELEMENTS);
      expect(xml).toContain(`xmlns:lilaobjects="${OBJECTS}"`);
    }
    // This one is not indented.
    expect(await roundTripXml(WITH)).toContain(ELEMENTS.replace(/\n\s*/g, ''));
  });

  it('keeps them on their own task when it is annotated or renamed', async () => {
    const annotated = await annotateElement(WITH, 'Task_Verify', { refs: { riskRef: ['r'] } });
    expect(annotated).toContain(ELEMENTS.replace(/\s*<\/bpmn:extensionElements>$/, '\n        <lila:riskRef ref="r" />'));
    expect((await editBpmn(WITH, [{ op: 'rename', id: 'Task_Verify', name: 'New' }])).xml).toContain(ELEMENTS);
  });

  it('reads them, and simulates as one without them', async () => {
    expect(await parseBpmn(WITH)).toEqual(await parseBpmn(model('')));
    const booking = { type: 'data-entity', ref: 'data-entity-h0b00k1ng0a1' };
    expect(await readAnnotations(WITH)).toEqual({ Task_Verify: { uses: [booking], makes: [booking, { type: 'product', ref: 'constructor' }] } });
    expect(await readCatalogReferences(WITH)).toEqual([
      { elementId: 'Task_Verify', kind: 'uses', ...booking }, { elementId: 'Task_Verify', kind: 'makes', ...booking },
      { elementId: 'Task_Verify', kind: 'makes', type: 'product', ref: 'constructor' },
    ]);
  });

  it('keeps an element of the namespace that has no type here', async () => {
    const xml = await annotateElement(WITH.replace('lilaobjects:uses', 'lilaobjects:later'), 'Task_Other', { documentation: 'x' });
    expect(xml).toMatch(/<lilaobjects:later [^>]*type="data-entity" ref="data-entity-h0b00k1ng0a1" \/>/);
  });
});

it('a model without them does not declare the namespace after any write', async () => {
  for (const xml of [...(await written(PLAIN)), await roundTripXml(PLAIN)]) expect(xml).not.toContain('lilaobjects');
});

describe('the prefix for another namespace (RM-06 § 2.2)', () => {
  it.each([
    ['an element', ACME, model('<bpmn:extensionElements><lilaobjects:uses code="7" /></bpmn:extensionElements>', ` xmlns:lilaobjects="${ACME}"`)],
    ['an attribute', ACME, PLAIN.replace('id="Task_Verify"', `xmlns:lilaobjects="${ACME}" lilaobjects:x="1" id="Task_Verify"`)],
    ['the one of suppliers', SIPOC, WITH.replace(OBJECTS, SIPOC)],
  ])('%s: refused on write, and the file is as it was', async (_name, namespace, xml) => {
    expect(foreignPrefixUse(xml)).toEqual({ prefix: 'lilaobjects', namespace });
    const texts = {
      en: `this file uses the prefix "lilaobjects" for ${namespace}, so it cannot be written.`,
      es: `este archivo usa el prefijo "lilaobjects" para ${namespace}, así que no se puede escribir.`,
    };
    for (const locale of ['en', 'es'] as const) {
      expect(await annotateElements(xml, [{ elementId: 'Task_Other', name: 'New' }], { locale })).toEqual({
        xml, changed: [], refusals: [{ index: 0, elementId: 'Task_Other', reason: 'prefix-in-use', detail: texts[locale] }],
      });
      const edited = editBpmn(xml, [{ op: 'rename', id: 'Task_Other', name: 'New' }], { locale });
      await expect(edited).rejects.toBeInstanceOf(EditError);
      await expect(edited).rejects.toMatchObject({ issues: [{ op: null, path: 'bpmn', message: texts[locale] }] });
    }
  });
});

describe('writing what an element uses and makes (#1247, § 5.3)', () => {
  const ROOT = ` xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="${SIPOC}" xmlns:lilaobjects="${OBJECTS}"`;
  const A: ObjectReference = { type: 'product', ref: 'product-a' };
  const B: ObjectReference = { type: 'data-entity', ref: 'product-a' };
  const element = (list: 'uses' | 'makes', { type, ref }: ObjectReference): string => `<lilaobjects:${list} type="${type}" ref="${ref}" />`;
  const inside = (body: string): string => model(`<bpmn:extensionElements>${body}</bpmn:extensionElements>`, ROOT);
  /** The extension elements of the first element of `xml` that has any, one per line. */
  const held = (xml: string): string[] =>
    (/<bpmn:extensionElements[^>]*>([\s\S]*?)<\/bpmn:extensionElements>/.exec(xml)?.[1] ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '');

  it('goes after the parties and before the version tag, uses and then makes, on the process itself', async () => {
    const first = await annotateElement(PLAIN, 'Process', {
      makes: [A], uses: [A, B], customers: [{ type: 'role', ref: 'r' }], refs: { riskRef: ['x'] }, versionTag: '1',
    });
    expect(first).toContain(`xmlns:lilaobjects="${OBJECTS}"`);
    const all = ['<lila:riskRef ref="x" />', '<lilasipoc:customer type="role" ref="r" />', element('uses', A), element('uses', B), element('makes', A), '<lila:versionTag value="1" />'];
    expect(held(first)).toEqual(all);
    // Each list alone, over a file that has the rest: the same place.
    for (const list of ['uses', 'makes'] as const) {
      const entries = (await readAnnotations(first))['Process']![list]!;
      const without = await annotateElement(first, 'Process', { [list]: [] });
      expect(held(without)).toEqual(all.filter((line) => !line.startsWith(`<lilaobjects:${list}`)));
      expect(await annotateElement(without, 'Process', { [list]: entries })).toBe(first);
    }
  });

  it('replaces the list it names and leaves the rest of the element as it is', async () => {
    const rest = ['<lila:riskRef ref="x" />', '<acme:note a="1" b="2">text</acme:note>', '<lilaobjects:makes type="later" ref="z" /><lilaobjects:makes type="later" ref="z" />', '<lila:versionTag value="1" />'];
    const xml = inside([...rest.slice(0, 2), element('uses', B), ...rest.slice(2)].join('')).replace(' id="Defs"', ` xmlns:acme="${ACME}" id="Defs"`);
    const after = held(await annotateElement(xml, 'Task_Verify', { uses: [A] }));
    expect(after.join('')).toBe([...rest.slice(0, 2), element('uses', A), ...rest.slice(2)].join(''));
    expect(held(await annotateElement(xml, 'Task_Verify', { uses: [] })).join('')).toBe(rest.join(''));
  });

  it('writes a repeated entry once, and one that was there as found', async () => {
    const noted = '<lilaobjects:uses type="product" ref="product-a" note="kept" />';
    const xml = inside(`${noted}${element('uses', A)}<lilaobjects:uses type="product" ref="" />`);
    expect(held(await annotateElement(xml, 'Task_Verify', { uses: [B, { ...A, ref: ' product-a ' }, A, B] }))).toEqual([element('uses', B), noted]);
    // The other list does not have it.
    expect(held(await annotateElement(xml, 'Task_Verify', { uses: [], makes: [A] }))).toEqual([element('makes', A)]);
  });

  it('carries an entry of an unknown type and refuses a new one, and an empty ref', async () => {
    const odd = '<lilaobjects:uses type="__proto__" ref="constructor" note="1" />';
    const untyped = '<lilaobjects:uses ref="x" />';
    const xml = inside(odd + untyped);
    expect((await readAnnotations(xml))['Task_Verify']!.uses).toEqual([{ type: '__proto__', ref: 'constructor' }, { type: '', ref: 'x' }]);
    expect(held(await annotateElement(xml, 'Task_Verify', { uses: [{ type: '', ref: 'x' }, A, { type: '__proto__', ref: 'constructor' }] }))).toEqual([untyped, element('uses', A), odd]);
    const refused = async (given: Parameters<typeof annotateElement>[2], locale?: 'en' | 'es'): Promise<unknown> =>
      annotateElement(xml, 'Task_Verify', given, { ...(locale === undefined ? {} : { locale }) }).catch((error: unknown) => error);
    // Of the other list, of another element's type or of a prototype's name: none of them was there.
    expect(await refused({ makes: [{ type: '__proto__', ref: 'constructor' }] })).toBeInstanceOf(ObjectRefusedError);
    expect(await refused({ uses: [{ type: 'constructor', ref: 'constructor' }] })).toMatchObject({ reason: 'object-type' });
    expect(await refused({ uses: [{ type: 'document', ref: 'd' }] }, 'en')).toMatchObject({ message: 'an element makes or uses a product or a data-entity, not "document".' });
    expect(await refused({ uses: [{ type: 'document', ref: 'd' }] }, 'es')).toMatchObject({ message: 'un elemento produce o usa un product o una data-entity, no "document".' });
    expect(await refused({ makes: [{ type: 'product', ref: ' ' }] })).toMatchObject({ reason: 'empty-ref', message: 'a makes reference cannot be empty.' });
  });

  it('takes the empty extensionElements away, and declares nothing in a file with none', async () => {
    expect(await annotateElement(inside(element('uses', A)), 'Task_Verify', { uses: [] })).not.toContain('extensionElements');
    expect(await annotateElement(PLAIN, 'Task_Verify', { uses: [], makes: [] })).toBe(await roundTripped(PLAIN));
  });

  it('writes on the pool named, not on its process', async () => {
    const pool = PLAIN.replace('<bpmn:process', '<bpmn:collaboration id="C"><bpmn:participant id="Pool" processRef="Process" /></bpmn:collaboration><bpmn:process');
    expect(await readAnnotations(await annotateElement(pool, 'Pool', { makes: [A], suppliers: [{ type: 'unit', ref: 'u' }] }))).toMatchObject({
      Pool: { makes: [A] }, Process: { suppliers: [{ type: 'unit', ref: 'u' }] },
    });
  });

  it('keeps an entry whose attribute uses a prefix bound on the extensionElements', async () => {
    const xml = model(`<bpmn:extensionElements xmlns:n="${ACME}"><lilaobjects:uses type="product" ref="product-a" n:x="1" /></bpmn:extensionElements>`, ROOT);
    const after = await annotateElement(xml, 'Task_Verify', { uses: [B, A] });
    expect(after).toContain(`xmlns:n="${ACME}"`);
    expect(after).toContain('<lilaobjects:uses type="product" ref="product-a" n:x="1" />');
  });

  it('a file that binds the namespace to another prefix keeps it, and one that binds that prefix again is refused', async () => {
    const other = (inner: string): string => inside(inner).replace('xmlns:lilaobjects', 'xmlns:o');
    expect(held(await annotateElement(other('<o:uses type="product" ref="product-a" />'), 'Task_Verify', { makes: [B] }))).toEqual([
      '<o:uses type="product" ref="product-a" />', '<o:makes type="data-entity" ref="product-a" />',
    ]);
    const again = other('<o:uses type="product" ref="product-a" />')
      .replace('<bpmn:task id="Task_Other" name="Greet" />', `<bpmn:task xmlns:o="${SIPOC}" id="Task_Other"><bpmn:extensionElements><o:supplier type="unit" ref="u" /></bpmn:extensionElements></bpmn:task>`);
    // Written there, the element would be read as one of the other namespace.
    await expect(annotateElement(again, 'Task_Other', { uses: [A] })).rejects.toMatchObject({ issues: [{ kind: 'reboundPrefix', prefix: 'o' }] });
    const { xml } = await rewriteCatalogReferences(again, ({ kind }) => (kind === 'uses' ? 'product-b' : undefined));
    expect(await readAnnotations(xml)).toEqual({ Task_Verify: { uses: [{ type: 'product', ref: 'product-b' }] }, Task_Other: { suppliers: [{ type: 'unit', ref: 'u' }] } });
  });

  it('a rewrite tells the types apart and never leaves an entry twice', async () => {
    const xml = inside(`${element('uses', A)}${element('uses', B)}<lilaobjects:uses type="product" ref="product-b" note="1" />${element('makes', A)}`);
    const { xml: after, changed } = await rewriteCatalogReferences(xml, ({ type, ref }) => (type === 'product' && ref === 'product-a' ? 'product-b' : undefined));
    expect(changed).toBe(2);
    expect(held(after)).toEqual([element('uses', B), '<lilaobjects:uses type="product" ref="product-b" note="1" />', element('makes', { type: 'product', ref: 'product-b' })]);
  });

  it('reads and writes thousands of entries without trouble', async () => {
    const many = Array.from({ length: 5000 }, (_, i): ObjectReference => ({ type: 'product', ref: `product-${i}` }));
    const xml = await annotateElement(PLAIN, 'Task_Verify', { uses: [...many, ...many] });
    expect((await readAnnotations(xml))['Task_Verify']!.uses).toEqual(many);
  });
});

/** `xml` as the writer gives it with nothing changed. */
const roundTripped = (xml: string): Promise<string> => annotateElement(xml, 'Task_Verify', { documentation: 'x' });

describe('what the elements must not change (§ 16)', () => {
  const outputs = async (document: ProjectDocument): Promise<Record<string, unknown>> => {
    const process = processesOf(document).find((p) => p.slug === 'check-in')!;
    return {
      document: toHtml(buildProcessDocument({ ...await parseBpmn(process.model.xml), annotations: await readAnnotations(process.model.xml), title: 'Check-in', date: '2026-12-22' })),
      manual: (await buildRepositoryManual(document, { date: '2026-12-22', locale: 'en', format: 'html', persons: true })).doc,
      riskReport: (await buildRiskReport(document, { date: '2026-12-22', locale: 'en', format: 'html' })).doc,
      raci: raciViewCsv(await raciView(document)),
      register: (await riskRegisterWorkbook(document)).bytes,
      matrix: riskControlMatrix(document.catalog!),
      roles: catalogCsv(document, 'role'),
    };
  };

  it('the documents, the RACI, the manual and the risk outputs, with entries that resolve and that do not', async () => {
    const plain = productsHotel(...RISK_OBJECTS);
    const odd = '<lilaobjects:uses type="system" ref="constructor" /><lilaobjects:makes type="__proto__" ref="x" /><lilaobjects:makes type="product" ref="gone" /><lilaobjects:uses />';
    expect(await outputs(withMakesAndUses(plain, odd))).toEqual(await outputs(plain));
  });
});
