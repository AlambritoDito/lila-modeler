// @vitest-environment jsdom
/**
 * #1255: what an element uses and makes (RM-08 § 5) on the real editor: the panel's write, its
 * place among the extension elements, ⌘Z, and copy, cut and change of type (§ 15). jsdom has no
 * SVG geometry, so the calls diagram-js makes while drawing are stubbed, as in `sipocLienzo.test.ts`.
 */
import Modeler from 'bpmn-js/lib/Modeler';
import { annotateElement, LILA_MODDLE, readAnnotations } from '@lila-modeler/engine/bpmn';
import { beforeAll, expect, it } from 'vitest';
import { moduloDatosProceso } from './datosProceso';
import { moduloLote } from './lote';
import { OBJECT_ELEMENT, objectPlace, type ObjectList } from './MakesUses';
import { escribirEntradas, type ElementoLienzo, type Escritor } from './PropertiesPanel';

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

const shape = (id: string, x: number, y: number, width = 100, height = 80): string =>
  `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}" /></bpmndi:BPMNShape>`;
const definitions = (body: string, plane: string, shapes: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" id="D" targetNamespace="urn:test">
${body}  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="${plane}">${shapes}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

/** A process with a task, and every kind of thing the two lists go between. */
const LOOSE = definitions(`  <bpmn:process id="Process_A" isExecutable="false">
    <bpmn:extensionElements>
      <lilasipoc:customer type="role" ref="role-a" />
      <lila:versionTag value="1" />
    </bpmn:extensionElements>
    <bpmn:task id="Task_A" name="Work">
      <bpmn:extensionElements>
        <lila:output ref="doc-a" />
      </bpmn:extensionElements>
    </bpmn:task>
    <bpmn:task id="Task_B" name="Rest" />
  </bpmn:process>
`, 'Process_A', shape('Task_A', 100, 100) + shape('Task_B', 300, 100));

const POOL = definitions(`  <bpmn:collaboration id="C"><bpmn:participant id="Pool_A" name="A" processRef="Process_A">
    <bpmn:extensionElements xmlns:lilaobjects="https://lila-modeler.org/schema/bpmn/objects/1"><lilaobjects:makes type="product" ref="product-pool" /></bpmn:extensionElements>
  </bpmn:participant></bpmn:collaboration>
  <bpmn:process id="Process_A"><bpmn:task id="Task_A" /></bpmn:process>
`, 'C', shape('Pool_A', 0, 0, 600, 200) + shape('Task_A', 100, 50));

async function editor(xml: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, moddleExtensions: LILA_MODDLE, additionalModules: [moduloLote, moduloDatosProceso] });
  const { warnings } = await modeler.importXML(xml);
  expect(warnings).toEqual([]);
  const get = <T>(name: string): T => modeler.get<T>(name);
  const registry = get<{ get(id: string): ElementoLienzo; filter(test: (e: ElementoLienzo) => boolean): ElementoLienzo[] }>('elementRegistry');
  const stack = get<{ undo(): void; redo(): void; canUndo(): boolean }>('commandStack');
  const writer: Escritor = { modeling: get('modeling'), bpmnFactory: get('bpmnFactory'), lote: get<{ ejecutar: (f: () => void) => void }>('lilaLote').ejecutar };
  const save = async (): Promise<string> => (await modeler.saveXML({ format: true })).xml!;
  const root = (): ElementoLienzo => get<{ getRootElement(): ElementoLienzo }>('canvas').getRootElement();
  const write = (element: ElementoLienzo, list: ObjectList, entries: { type: string; ref: string }[]): void => {
    escribirEntradas(writer, element, OBJECT_ELEMENT[list], entries, (_, others) => objectPlace(others as never, list));
  };
  return { get, registry, stack, save, root, write };
}

const extensions = (xml: string): string[] => xml.split('\n').map((l) => l.trim()).filter((l) => /^<(lila|lilasipoc|lilaobjects):/.test(l));

it('the lists go after the customers and before the version tag, `uses` first, as `annotateElement` writes them; ⌘Z leaves the bytes', async () => {
  const { registry, stack, save, root, write } = await editor(LOOSE);
  const before = await save();
  expect(before).not.toContain('lilaobjects');

  write(root(), 'makes', [{ type: 'product', ref: 'product-a' }]);
  write(root(), 'uses', [{ type: 'data-entity', ref: 'data-entity-a' }]);
  write(registry.get('Task_A'), 'uses', [{ type: 'product', ref: 'product-b' }]);
  const after = await save();
  const lines = [
    '<lilasipoc:customer type="role" ref="role-a" />',
    '<lilaobjects:uses type="data-entity" ref="data-entity-a" />',
    '<lilaobjects:makes type="product" ref="product-a" />',
    '<lila:versionTag value="1" />',
    '<lila:output ref="doc-a" />',
    '<lilaobjects:uses type="product" ref="product-b" />',
  ];
  expect(extensions(after)).toEqual(lines);
  let byEngine = await annotateElement(LOOSE, 'Process_A', { makes: [{ type: 'product', ref: 'product-a' }] });
  byEngine = await annotateElement(byEngine, 'Process_A', { uses: [{ type: 'data-entity', ref: 'data-entity-a' }] });
  byEngine = await annotateElement(byEngine, 'Task_A', { uses: [{ type: 'product', ref: 'product-b' }] });
  expect(extensions(byEngine)).toEqual(lines);

  stack.undo();
  stack.undo();
  stack.undo();
  expect(stack.canUndo()).toBe(false);
  expect(await save()).toBe(before);
});

it('a list on a pool counts for its process: the next change writes it there, in one undo step', async () => {
  const { registry, stack, save, write } = await editor(POOL);
  const before = await save();
  const pool = registry.get('Pool_A');
  const process = { id: 'Process_A', type: 'bpmn:Process', businessObject: pool.businessObject.processRef! };
  write(process, 'makes', [{ type: 'product', ref: 'product-pool' }, { type: 'product', ref: 'product-new' }]);
  const after = await readAnnotations(await save());
  expect(after['Process_A']!.makes).toEqual([{ type: 'product', ref: 'product-pool' }, { type: 'product', ref: 'product-new' }]);
  expect(after['Pool_A']).toBeUndefined();
  stack.undo();
  expect(await save()).toBe(before);
});

it.each(['copy', 'cut', 'type'] as const)('a task keeps what it uses and makes through %s', async (how) => {
  const { get, registry, stack, save, root, write } = await editor(LOOSE);
  write(registry.get('Task_A'), 'uses', [{ type: 'product', ref: 'constructor' }]);
  write(registry.get('Task_A'), 'makes', [{ type: 'data-entity', ref: 'constructor' }]);
  const before = await save();
  const task = registry.get('Task_A');
  if (how === 'type') {
    get<{ replaceElement(e: unknown, to: unknown): unknown }>('bpmnReplace').replaceElement(task, { type: 'bpmn:UserTask' });
  } else {
    const copyPaste = get<{ copy(e: unknown[]): unknown; cut(e: unknown[]): unknown; paste(to: unknown): unknown[] }>('copyPaste');
    copyPaste[how]([task]);
    copyPaste.paste({ element: root(), point: { x: 500, y: 300 } });
  }
  const after = await save();
  const holders = Object.values(await readAnnotations(after)).filter((a) => a.uses !== undefined);
  expect(holders).toHaveLength(how === 'copy' ? 2 : 1);
  for (const holder of holders) {
    expect(holder).toMatchObject({ uses: [{ type: 'product', ref: 'constructor' }], makes: [{ type: 'data-entity', ref: 'constructor' }] });
  }
  if (how === 'type') expect(after).toContain('<bpmn:userTask ');
  stack.undo();
  if (how === 'cut') stack.undo();
  expect(await save()).toBe(before);
});
