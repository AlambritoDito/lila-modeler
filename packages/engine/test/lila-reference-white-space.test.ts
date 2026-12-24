/**
 * White space around the id of a Lila reference (#1426): every reader takes the id without it, a
 * catalog write finds it, and a write of anything else gives it back as the file has it.
 */
import { BpmnModdle as createModdle } from 'bpmn-moddle';
import { describe, expect, test } from 'vitest';

import { annotateElement, compareModels, idSafe, LILA_MODDLE, readAnnotations, readCatalogReferences, rewriteCatalogReferences, roundTripXml } from '../src/bpmn/index.js';
import { editBpmn } from '../src/bpmn/edit.js';
import { adoptReference, deleteCatalogObject, lintCatalog, usageIndex, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { hotelDocument } from './project/fixtures/catalog-hotel.js';

const NBSP = '\u00a0';
const PADS: readonly ((id: string) => string)[] = [
  (id) => ` ${id} `,
  (id) => `&#32;${id}`,
  (id) => `${id}&#9;`,
  (id) => `&#10;${id}&#13;`,
  (id) => `\r\n      ${id}\n    `,
  (id) => `\t${id}`,
];
const TYPES = ['role', 'unit', 'system', 'document', 'risk', 'control', 'kpi', 'product', 'data-entity'] as const;

/** Every kind of reference, on a participant, two processes, a lane, a subprocess and a task inside it. */
function model(pad: (id: string) => string, id = (type: string) => `${type}-1`): string {
  let next = 0;
  const ref = (element: string, type: string, extra = ''): string => {
    const [name, attribute] = element === 'lila:responsibility' ? [element, 'roleRef'] : [element, 'ref'];
    return `<${name}${extra} ${attribute}="${pad(id(type), next++)}" />`;
  };
  const values = (...list: string[]): string => `<bpmn:extensionElements>${list.join('')}</bpmn:extensionElements>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="${LILA_MODDLE.lila.uri}" xmlns:lilasipoc="${LILA_MODDLE.lilasipoc.uri}" xmlns:lilaobjects="${LILA_MODDLE.lilaobjects.uri}" id="D" targetNamespace="x">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" processRef="P">
    ${values(ref('lila:systemRef', 'system'))}
  </bpmn:participant></bpmn:collaboration>
  <bpmn:process id="P">
    ${values(ref('lilasipoc:supplier', 'unit', ' type="unit"'), ref('lilasipoc:customer', 'role', ' type="role"'), ref('lila:kpiRef', 'kpi'))}
    <bpmn:laneSet id="LS"><bpmn:lane id="L">${values(ref('lila:riskRef', 'risk'))}<bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
    <bpmn:task id="T" name="Task">
      ${values(
        ref('lila:responsibility', 'role', ' type="R"'),
        ref('lila:systemRef', 'system'),
        ref('lila:documentRef', 'document'),
        ref('lila:controlRef', 'control'),
        ref('lila:input', 'document'),
        ref('lila:output', 'document'),
        ref('lilaobjects:uses', 'product', ' type="product"'),
        ref('lilaobjects:makes', 'data-entity', ' type="data-entity"'),
      )}
    </bpmn:task>
    <bpmn:subProcess id="S"><bpmn:task id="Inner">${values(ref('lila:responsibility', 'role', ' type="A"'))}</bpmn:task></bpmn:subProcess>
  </bpmn:process>
  <bpmn:process id="Q"><bpmn:task id="Other">${values(ref('lila:responsibility', 'role', ' type="C"'))}</bpmn:task></bpmn:process>
</bpmn:definitions>`;
}
const clean = model((id) => id);
const padded = model((id: string, at?: number) => PADS[at! % PADS.length]!(id));
const written = (xml: string): string[] => xml.match(/(?:roleRef|\bref)="[^"]*"/g) ?? [];

const catalog: CatalogObject[] = TYPES.flatMap((type) => [1, 2].map((n) => ({ type, id: `${type}-${n}`, name: `${type} ${n}`, revision: 1 })));
function project(xml: string): ProjectDocument {
  const base = hotelDocument(2);
  const [process] = base.processes!;
  return { ...base, catalog, processes: [{ ...process!, model: { ...process!.model, xml } }] };
}

describe('white space around a Lila reference (#1426)', () => {
  test('reads as without it', async () => {
    const references = await readCatalogReferences(padded);
    expect(references).toHaveLength(15);
    expect(references).toEqual(await readCatalogReferences(clean));
    expect(await readAnnotations(padded)).toEqual(await readAnnotations(clean));
    expect((await compareModels(clean, padded))).toEqual(await compareModels(clean, clean));
    const [dirty, tidy] = [await usageIndex(project(padded)), await usageIndex(project(clean))];
    expect(dirty).toEqual(tidy);
    expect(dirty.unresolved).toEqual([]);
    expect(await lintCatalog(project(padded))).toEqual(await lintCatalog(project(clean)));
  });

  test('keeps the text in a write of something else', async () => {
    const kept = written(padded);
    // moddle writes the text it read, escaped its way: the references of an untouched file and of one
    // with another element written are the same.
    const same = written(await roundTripXml(padded));
    expect(same).toHaveLength(kept.length);
    expect(same.every((text) => /="(?:\s|&#)|(?:\s|&#\w+;)"$/.test(text))).toBe(true);
    for (const out of [
      await annotateElement(padded, 'T', { documentation: 'new' }),
      (await editBpmn(padded, [{ op: 'rename', id: 'T', name: 'Renamed' }])).xml,
      (await rewriteCatalogReferences(padded, ({ kind }) => (kind === 'kpi' || kind === 'kpiRef' ? 'kpi-2' : undefined))).xml,
    ]) {
      expect(written(out).filter((text) => !text.includes('kpi-'))).toEqual(same.filter((text) => !text.includes('kpi-')));
    }
    expect(written(await annotateElement(model((id) => ` ${id} `), 'T', { documentation: 'new' }))).toEqual(written(model((id) => ` ${id} `)));
  });

  test('keeps the tabs and returns the file writes as references (#1417)', async () => {
    const xml = model((id) => `&#10;&#13;${id}&#9;`);
    for (const out of [await roundTripXml(xml), await annotateElement(xml, 'T', { documentation: 'new' })]) {
      expect(written(out)).toEqual(written(xml));
    }
  });

  test('a moddle of its own, as the canvas has, reads it trimmed and saves it as it was', async () => {
    const moddle = idSafe(createModdle(LILA_MODDLE));
    const xml = model((id) => ` ${id} `);
    const { rootElement } = await moddle.fromXML(xml);
    const task = rootElement.rootElements[1].flowElements[0];
    const [responsibility] = task.extensionElements.values;
    expect(responsibility.roleRef).toBe('role-1');
    expect(written((await moddle.toXML(rootElement)).xml)).toEqual(written(xml));
    expect(responsibility.roleRef).toBe('role-1');
    responsibility.roleRef = 'role-2';
    const out = written((await moddle.toXML(rootElement)).xml);
    expect(out).toContain('roleRef="role-2"');
    expect(out).toContain('ref=" system-1 "');
  });

  test.each(TYPES)('delete of a used %s is refused, replaced and removed', async (type) => {
    const document = project(padded);
    const target = { type, id: `${type}-1` };
    await expect(deleteCatalogObject(document, target)).rejects.toThrow(/in use/);
    const uses = async (result: { document: ProjectDocument }, id: string): Promise<number> =>
      (await readCatalogReferences(result.document.processes![0]!.model.xml)).filter((r) => r.ref === id).length;
    const before = (await readCatalogReferences(clean)).filter((r) => r.ref === target.id).length;
    expect(before).toBeGreaterThan(0);
    const replaced = await deleteCatalogObject(document, { ...target, replaceWith: `${type}-2` });
    expect([await uses(replaced, target.id), await uses(replaced, `${type}-2`)]).toEqual([0, before]);
    const removed = await deleteCatalogObject(document, { ...target, removeReferences: true });
    expect([await uses(removed, target.id), (await readCatalogReferences(removed.document.processes![0]!.model.xml)).length]).toEqual([0, 15 - before]);
  });

  test('adopt finds a padded reference, asked with or without the space', async () => {
    const xml = model((id) => ` ${id} `, (type) => (type === 'role' ? 'Head  cashier' : `${type}-1`));
    for (const ref of ['Head  cashier', ' Head  cashier ']) {
      const { document, object } = await adoptReference(project(xml), { type: 'role', ref });
      const roles = (await readCatalogReferences(document.processes![0]!.model.xml)).filter((r) => r.kind === 'responsibility');
      expect(roles.map((r) => r.ref)).toEqual([object.id, object.id, object.id]);
    }
  });

  test('two references equal once trimmed are two equal ones', async () => {
    const twice = (first: string, second: string): string =>
      clean.replace('<lila:responsibility type="R" roleRef="role-1" />', `<lila:responsibility type="R" roleRef="${first}" /><lila:responsibility type="R" roleRef="${second}" />`);
    const [dirty, tidy] = [twice('role-1', ' role-1 '), twice('role-1', 'role-1')];
    expect(await readAnnotations(dirty)).toEqual(await readAnnotations(tidy));
    expect(await usageIndex(project(dirty))).toEqual(await usageIndex(project(tidy)));
    const replace = async (xml: string): Promise<unknown> =>
      readCatalogReferences((await rewriteCatalogReferences(xml, (r) => (r.ref === 'role-1' ? 'role-2' : undefined))).xml);
    expect(await replace(dirty)).toEqual(await replace(tidy));
  });

  test('only XML white space, and only around the id', async () => {
    const xml = model((id) => id, (type) => (type === 'role' ? `${NBSP}a  b${NBSP}` : '  '));
    const refs = (await readCatalogReferences(xml)).map((r) => r.ref);
    expect([...new Set(refs)].sort()).toEqual(['', `${NBSP}a  b${NBSP}`]);
    // Blank refers to nothing, as empty does.
    expect((await usageIndex(project(xml))).unresolved.every((u) => u.id !== '  ')).toBe(true);
  });
});
