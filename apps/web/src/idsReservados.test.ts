/** #762: ids bpmn-js cannot draw are refused by name, from the parsed model, before the import. */
import { expect, it } from 'vitest';
import { advertenciasDePerdida, exigirIdsDibujables, idsNoDibujados, type ImportableBpmn } from './modelerXml';

const xml = (process: string, rest = '', di = ''): string =>
  `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:x="urn:x" id="Defs" targetNamespace="x">${rest}<bpmn:process id="P">${process}</bpmn:process><bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Pl" bpmnElement="P">${di}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;

it.each([
  ['<bpmn:task name="A" id="constructor" />', 'constructor'],
  // A `>` inside an attribute got past a textual check.
  ['<bpmn:task name="amount > 100" id="constructor" />', 'constructor'],
  ['<bpmn:sequenceFlow name="a>b" id=\'toString\' />', 'toString'],
  ['<bpmn:task name="a > b" id="__proto__" />', '__proto__'],
])('refuses %s by name', async (body, id) => {
  await expect(exigirIdsDibujables(xml(body))).rejects.toThrow(id);
});

it('lets through what is not drawn under its id', async () => {
  await expect(exigirIdsDibujables(xml(
    '<bpmn:extensionElements><x:thing id="constructor" /></bpmn:extensionElements><bpmn:task id="prototype" name="id=\'constructor\'" /><bpmn:dataObject id="valueOf" />',
    '<bpmn:message id="toString" />',
    '<bpmndi:BPMNShape id="hasOwnProperty" bpmnElement="prototype"><dc:Bounds x="0" y="0" width="1" height="1" /></bpmndi:BPMNShape>',
  ))).resolves.toBeUndefined();
});

it('counts as loss what the canvas did not draw, and a reserved DI id', () => {
  const task = (id: string) => ({ bpmnElement: { id, $instanceOf: (type: string) => type === 'bpmn:FlowElement' } });
  const candidato = {
    getDefinitions: () => ({ diagrams: [{ plane: { planeElement: [task('A'), task('constructor')] } }] }),
    get: () => ({ getAll: () => [{ id: 'A' }] }),
  } as unknown as ImportableBpmn;
  expect(idsNoDibujados(candidato)).toEqual(['constructor']);
  expect(advertenciasDePerdida(['unparsable content <bpmndi:BPMNShape> detected; nested error: reserved ID <__proto__>'])).toHaveLength(1);
});
