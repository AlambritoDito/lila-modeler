/**
 * What a task makes and uses (#1243, RM-08 § 5): `lilaobjects:uses` and `lilaobjects:makes` have a
 * descriptor, and nothing reads or writes them yet. What a write of the model does with them, with
 * a file that uses the prefix for another namespace, and with a file that has none of them. The
 * canvas half is in `apps/web/src/bpmnRoundtrip.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { editBpmn, EditError, layoutMissingDiagram } from '../../src/bpmn/edit.js';
import { annotateElement, annotateElements, foreignPrefixUse, parseBpmn, readAnnotations, readCatalogReferences, roundTripXml } from '../../src/bpmn/index.js';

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

  it('is read as one without them: nothing uses them yet', async () => {
    expect(await parseBpmn(WITH)).toEqual(await parseBpmn(model('')));
    expect(await readAnnotations(WITH)).toEqual({});
    expect(await readCatalogReferences(WITH)).toEqual([]);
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
