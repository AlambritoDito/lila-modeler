/** Test-only (#1050): models the reader refuses, with the reason each must be given (a key of `catalogo`). */
const BPMN = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const tarea = (xml: string, atributos: string): string => xml.replace(/(<(?:bpmn:)?task)\b/, `$1 ${atributos}`);

export const MODELOS_ILEGIBLES: readonly (readonly [string, (xml: string) => string, 'xmlRoto' | 'noEsBpmn'])[] = [
  ['<html>', () => '<html><body/></html>', 'noEsBpmn'],
  ['another namespace', () => '<definitions xmlns="http://x" id="d"/>', 'noEsBpmn'],
  ['a bare <bpmn:process> root', () => `<bpmn:process xmlns:bpmn="${BPMN}" id="p"/>`, 'noEsBpmn'],
  ['a repeated attribute', (xml) => tarea(xml, 'name="a" name="b"'), 'xmlRoto'],
  ['an unquoted attribute', (xml) => tarea(xml, 'foo=bar'), 'xmlRoto'],
  ['a trailing NUL', (xml) => `${xml}\0`, 'xmlRoto'],
  ['a second <definitions>', (xml) => `${xml}\n<bpmn:definitions xmlns:bpmn="${BPMN}" id="d2"/>`, 'xmlRoto'],
];
