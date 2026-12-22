// Declaración ambiente para `bpmn-moddle` 10.x: el paquete publica tipos de los elementos
// (`bpmn-moddle/types`) pero no del constructor, y su `exports` no expone condición "types",
// así que TypeScript no encuentra nada al importar 'bpmn-moddle'.
//
// ponytail: es un subconjunto escrito a mano con exactamente lo que usa `parse.ts`, no un
// binding completo. Techo: si el parser necesita más campos del modelo, se agregan aquí;
// el camino de mejora es que bpmn-moddle publique su propio `index.d.ts` (upstream) o
// pasar a `@types/bpmn-moddle` si algún día existe.
// The types live in `moddle.ts`: the published `.d.ts` must not name this module, which a consumer
// of the package has no types for (#1017). Here they are only given its names, for this repository.
declare module 'bpmn-moddle' {
  export type ModdleElement = import('./moddle.js').ModdleElement;
  export type ModdleWarning = import('./moddle.js').ModdleWarning;
  export type ModdleReference = import('./moddle.js').ModdleReference;
  export type Moddle = import('./moddle.js').Moddle;

  export function BpmnModdle(packages?: Record<string, unknown>, options?: unknown): Moddle;
}
