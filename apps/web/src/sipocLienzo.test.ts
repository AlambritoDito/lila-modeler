// @vitest-environment jsdom
/**
 * #1013 adds the panel's writes of suppliers and customers, and what pools do to them (RM-06 § 15).
 *
 * #1003: a file with suppliers and customers through the real editor: `importXML`, a task renamed
 * with the modeling command, `saveXML`. jsdom has no SVG geometry, so the few calls diagram-js makes
 * while drawing are stubbed with plain numbers, as in `carrilRol.test.ts`.
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { annotateElement, LILA_MODDLE, readAnnotations } from '@lila-modeler/engine/bpmn';
import { processesOf } from '@lila-modeler/engine/project';
import { beforeAll, expect, it } from 'vitest';
import { SIPOC_PARTIES, sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { moduloDatosProceso } from './datosProceso';
import { moduloLote } from './lote';
import { escribirPartes, procesoRelacionado, type ElementoLienzo, type Escritor } from './PropertiesPanel';

beforeAll(() => {
  class Matriz {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    multiply(): Matriz { return this; }
    inverse(): Matriz { return this; }
    translate(): Matriz { return this; }
    scale(): Matriz { return this; }
    rotate(): Matriz { return this; }
  }
  class Transformacion { matrix = new Matriz(); setMatrix(m: Matriz): void { this.matrix = m; } setTranslate(): void {} setScale(): void {} setRotate(): void {} }
  const lista = () => {
    const items: Transformacion[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transformacion) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transformacion) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => items[0] ?? null,
      createSVGTransformFromMatrix: (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; },
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matriz;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', {
    configurable: true,
    get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: lista() }); },
  });
  proto['getBBox'] = function getBBox(this: Element) {
    return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 };
  };
  proto['getComputedTextLength'] = function getComputedTextLength(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matriz();
  proto['createSVGMatrix'] = () => new Matriz();
  proto['createSVGTransform'] = () => new Transformacion();
  proto['createSVGTransformFromMatrix'] = (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; };
});

it('renaming a task on the canvas keeps the six elements of Check-in', async () => {
  const source = processesOf(await sipocHotelRepository()).find((p) => p.slug === 'check-in')!.model.xml;
  // The fixture has no diagram: one shape is what the canvas needs to rename its task.
  const drawn = source
    .replace(' id="Defs_', ' xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Defs_')
    .replace('</bpmn:definitions>', '<bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Plane" bpmnElement="Process_CheckIn"><bpmndi:BPMNShape id="Task_Greet_di" bpmnElement="Task_Greet"><dc:Bounds x="0" y="0" width="100" height="80" /></bpmndi:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, moddleExtensions: LILA_MODDLE });
  const { warnings } = await modeler.importXML(drawn);
  expect(warnings).toEqual([]);
  const save = async (): Promise<string> => (await modeler.saveXML({ format: true })).xml!;

  const task = modeler.get<{ get(id: string): unknown }>('elementRegistry').get('Task_Greet');
  modeler.get<{ updateLabel(element: unknown, label: string): void }>('modeling').updateLabel(task, 'Welcome guest');
  const after = await save();
  expect(after).toContain('name="Welcome guest"');
  expect((await readAnnotations(after))['Process_CheckIn']).toMatchObject(SIPOC_PARTIES['check-in']);

  modeler.get<{ undo(): void }>('commandStack').undo();
  expect((await readAnnotations(await save()))['Process_CheckIn']).toMatchObject(SIPOC_PARTIES['check-in']);
});

/* ------------------------------------------------------------------ *
 * #1013: the writes of the properties panel, and pools, on the same editor.
 * ------------------------------------------------------------------ */

const PARTIES_OF = (process: string, parties: string): string => `  <bpmn:process id="${process}" isExecutable="false">
    <bpmn:extensionElements>
      <lila:riskRef ref="risk-x" />
${parties}    </bpmn:extensionElements>
    <bpmn:task id="Task_${process}" name="Work" />
  </bpmn:process>
`;
const SHAPE = (id: string, x: number, y: number, width = 100, height = 80): string =>
  `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}" /></bpmndi:BPMNShape>`;
const DEFINITIONS = (body: string, plane: string, shapes: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:other="urn:other" id="D" targetNamespace="urn:test">
${body}  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="${plane}">${shapes}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

const HELD = `      <lilasipoc:supplier type="person" ref="person-ben" other:since="2020" />
      <lilasipoc:supplier type="unit" ref="constructor" />
      <other:note>keep</other:note>
      <lilasipoc:customer type="role" ref="__proto__" />
      <lilasipoc:customer type="unit" ref="  unit-b  " />
      <lilasipoc:customer type="role" ref="__proto__" />
      <lilasipoc:supplier type="role" ref="" />
`;

const POOLS = DEFINITIONS(
  `  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" name="A" processRef="Process_A">
      <bpmn:extensionElements>
        <lilasipoc:supplier type="person" ref="person-pool" other:since="1999" />
        <lilasipoc:customer type="role" ref="role-pool" />
        <other:note>pool</other:note>
      </bpmn:extensionElements>
    </bpmn:participant>
    <bpmn:participant id="Pool_B" name="B" processRef="Process_B" />
    <bpmn:participant id="Pool_Black" name="Black box" />
  </bpmn:collaboration>
${PARTIES_OF('Process_A', HELD)}${PARTIES_OF('Process_B', '      <lilasipoc:supplier type="role" ref="role-b" />\n')}`,
  'C',
  SHAPE('Pool_A', 0, 0, 600, 200) + SHAPE('Pool_B', 0, 250, 600, 200) + SHAPE('Pool_Black', 0, 500, 600, 60)
    + SHAPE('Task_Process_A', 100, 50) + SHAPE('Task_Process_B', 100, 300),
);

const LOOSE = DEFINITIONS(
  PARTIES_OF('Process_A', HELD),
  'Process_A',
  SHAPE('Task_Process_A', 100, 100),
);

async function editor(xml: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, moddleExtensions: LILA_MODDLE, additionalModules: [moduloLote, moduloDatosProceso] });
  const { warnings } = await modeler.importXML(xml);
  expect(warnings).toEqual([]);
  const get = <T>(name: string): T => modeler.get<T>(name);
  const registry = get<{ get(id: string): ElementoLienzo & Record<string, never>; filter(test: (e: ElementoLienzo) => boolean): ElementoLienzo[] }>('elementRegistry');
  const stack = get<{ undo(): void; redo(): void }>('commandStack');
  const writer: Escritor = { modeling: get('modeling'), bpmnFactory: get('bpmnFactory'), lote: get<{ ejecutar: (f: () => void) => void }>('lilaLote').ejecutar };
  const save = async (): Promise<string> => (await modeler.saveXML({ format: true })).xml!;
  const root = (): ElementoLienzo => get<{ getRootElement(): ElementoLienzo }>('canvas').getRootElement();
  return { modeler, get, registry, stack, writer, save, root };
}

/** The lines of the extension elements of the participant or process `id`. */
function held(xml: string, id: string): string[] {
  const from = xml.indexOf(`id="${id}"`);
  const to = xml.indexOf(`</bpmn:${id.startsWith('Pool') ? 'participant' : 'process'}>`, from);
  return xml.slice(from, to).split('\n').map((l) => l.trim()).filter((l) => /^<(lila|lilasipoc|other):/.test(l));
}
const withoutLines = (xml: string, lines: readonly string[]): string =>
  xml.split('\n').filter((l) => !lines.includes(l.trim())).join('\n');

it('#1013: one change of a list moves nothing else in the file, and is one undo step', async () => {
  const { registry, stack, writer, save } = await editor(POOLS);
  const before = await save();
  const pool = registry.get('Pool_A');
  const process = procesoRelacionado(pool)!;

  // Removing the repeated customer removes both, writes the pool's on the process as they are, and
  // drops the empty row. Suppliers, foreign content and the other process stay.
  escribirPartes(writer, process, 'customers', [{ type: 'unit', ref: 'unit-b' }, { type: 'role', ref: 'role-pool' }]);
  const after = await save();
  expect(held(after, 'Process_A')).toEqual([
    '<lila:riskRef ref="risk-x" />',
    '<lilasipoc:supplier type="person" ref="person-ben" other:since="2020" />',
    '<lilasipoc:supplier type="unit" ref="constructor" />',
    '<other:note>keep</other:note>',
    '<lilasipoc:customer type="unit" ref="  unit-b  " />',
    '<lilasipoc:customer type="role" ref="role-pool" />',
    '<lilasipoc:supplier type="role" ref="" />',
  ]);
  expect(held(after, 'Pool_A')).toEqual([
    '<lilasipoc:supplier type="person" ref="person-pool" other:since="1999" />',
    '<other:note>pool</other:note>',
  ]);
  const changed = ['<lilasipoc:customer type="role" ref="__proto__" />', '<lilasipoc:customer type="role" ref="role-pool" />', '<lilasipoc:customer type="unit" ref="  unit-b  " />'];
  expect(withoutLines(after, changed)).toBe(withoutLines(before, changed));

  stack.undo();
  expect(await save()).toBe(before);
  stack.redo();
  expect(await save()).toBe(after);
  stack.undo();

  // Removing one entry from the pool's list of an unknown type, then adding: the other one from the
  // pool is written on the process with its attributes, and the file reads as `annotateElement` writes it.
  const next = [{ type: 'unit', ref: 'constructor' }, { type: 'person', ref: 'person-pool' }, { type: 'role', ref: 'role-new' }];
  escribirPartes(writer, process, 'suppliers', next);
  const added = await save();
  expect(added).toContain('<lilasipoc:supplier type="person" ref="person-pool" other:since="1999" />');
  expect(held(added, 'Pool_A')).toEqual(['<lilasipoc:customer type="role" ref="role-pool" />', '<other:note>pool</other:note>']);
  const byEngine = await annotateElement(POOLS, 'Pool_A', { suppliers: next });
  expect((await readAnnotations(added))['Process_A']!.suppliers).toEqual((await readAnnotations(byEngine))['Process_A']!.suppliers);
  expect((await readAnnotations(added))['Process_B']).toEqual((await readAnnotations(before))['Process_B']);
  stack.undo();
  expect(await save()).toBe(before);
});

it('#1013: emptying a list leaves no empty container behind, and ⌘Z brings it back', async () => {
  const { registry, stack, writer, save } = await editor(POOLS);
  const before = await save();
  const process = procesoRelacionado(registry.get('Pool_B'))!;
  escribirPartes(writer, process, 'suppliers', []);
  expect(held(await save(), 'Process_B')).toEqual(['<lila:riskRef ref="risk-x" />']);
  stack.undo();
  expect(await save()).toBe(before);
});

it('#1013: an entry moved from a pool takes the prefix its attributes are declared with there', async () => {
  const xml = POOLS.replace('<bpmn:extensionElements>\n        <lilasipoc:supplier type="person"', '<bpmn:extensionElements xmlns:near="urn:near">\n        <lilasipoc:supplier near:k="1" type="person"');
  expect(xml).not.toBe(POOLS);
  const { registry, writer, save } = await editor(xml);
  escribirPartes(writer, procesoRelacionado(registry.get('Pool_A'))!, 'suppliers', [{ type: 'person', ref: 'person-pool' }]);
  const moved = held(await save(), 'Process_A').find((l) => l.includes('person-pool'))!;
  expect(moved).toContain('near:k="1"');
  expect(moved).toContain('xmlns:near="urn:near"');
});

const SUPPLIERS = ['<lilasipoc:supplier type="person" ref="person-ben" other:since="2020" />', '<lilasipoc:supplier type="unit" ref="constructor" />', '<lila:riskRef ref="risk-x" />'];

it('#1013: drawing the first pool keeps suppliers and risks on the process, and so does ⌘Z', async () => {
  const { get, stack, save, root, registry } = await editor(LOOSE);
  const before = await save();
  const shape = get<{ createParticipantShape(): unknown }>('elementFactory').createParticipantShape();
  get<{ createShape(s: unknown, p: unknown, parent: unknown): void }>('modeling').createShape(shape, { x: 300, y: 140 }, root());
  const pooled = await save();
  expect(pooled).toMatch(/<bpmn:participant [^>]*processRef="Process_A"/);
  for (const line of SUPPLIERS) expect(held(pooled, 'Process_A')).toContain(line);
  stack.undo();
  expect(registry.filter((e) => e.type === 'bpmn:Participant')).toEqual([]);
  expect(await save()).toBe(before);
});

it('#1013: deleting the only pool drops its process with its parties and risks; ⌘Z restores them', async () => {
  const xml = DEFINITIONS(
    `  <bpmn:collaboration id="C"><bpmn:participant id="Pool_A" processRef="Process_A" /></bpmn:collaboration>\n${PARTIES_OF('Process_A', HELD)}`,
    'C', SHAPE('Pool_A', 0, 0, 600, 200) + SHAPE('Task_Process_A', 100, 50));
  const { get, stack, save, registry } = await editor(xml);
  const before = await save();
  get<{ removeElements(e: unknown[]): void }>('modeling').removeElements([registry.get('Pool_A')]);
  const after = await save();
  expect(after).not.toMatch(/lilasipoc:supplier|lila:riskRef/);
  stack.undo();
  expect(await save()).toBe(before);
});

/** The parties of the process of each pool, as the engine reads them, by the pool's name. */
async function byPool(xml: string): Promise<[string, unknown, unknown][]> {
  const read = await readAnnotations(xml);
  return [...xml.matchAll(/<bpmn:participant id="([^"]+)" name="(\w)" processRef="([^"]+)"/g)]
    .map(([, , name, process]) => [name!, read[process!]?.suppliers, read[process!]?.customers]);
}

it.each(['copy', 'cut'] as const)('#1013: a pool keeps its suppliers and customers through %s and paste', async (how) => {
  const { get, stack, save, root, registry } = await editor(POOLS);
  const before = await save();
  const [, suppliers, customers] = (await byPool(before))[0]!;
  const copyPaste = get<{ copy(e: unknown[]): unknown; cut(e: unknown[]): unknown; paste(to: unknown): unknown[] }>('copyPaste');
  copyPaste[how]([registry.get('Pool_A')]);
  copyPaste.paste({ element: root(), point: { x: 300, y: 800 } });
  const after = await save();
  const pools = (await byPool(after)).filter(([name]) => name === 'A');
  expect(pools).toHaveLength(how === 'copy' ? 2 : 1);
  for (const pool of pools) expect(pool).toEqual(['A', suppliers, customers]);
  // What the pool itself holds goes with it too (bpmn-js copies no foreign attribute or element).
  expect(after.match(/<lilasipoc:supplier type="person" ref="person-pool"/g)).toHaveLength(pools.length);
  stack.undo();
  if (how === 'cut') stack.undo();
  expect(await save()).toBe(before);
});

it('#1013: pasted tasks take no supplier or customer with them, as they take no process risk', async () => {
  const { get, save, registry } = await editor(POOLS);
  const count = (xml: string, what: RegExp): number => xml.match(what)?.length ?? 0;
  const before = await save();
  const copyPaste = get<{ copy(e: unknown[]): unknown; paste(to: unknown): unknown[] }>('copyPaste');
  copyPaste.copy([registry.get('Task_Process_A')]);
  copyPaste.paste({ element: registry.get('Pool_B'), point: { x: 400, y: 340 } });
  const after = await save();
  expect(count(after, /<bpmn:task /g)).toBe(count(before, /<bpmn:task /g) + 1);
  for (const what of [/<lilasipoc:/g, /<lila:riskRef /g]) expect(count(after, what)).toBe(count(before, what));
});
