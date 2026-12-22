/**
 * The descriptors of Lila's own BPMN namespaces (ADR-014, ADR-039), for every `BpmnModdle(…)` and
 * every `moddleExtensions` of the repository. Registering only one of them would make the other's
 * elements foreign content, which no reader of annotations sees (`sipoc-elements.test.ts` greps it).
 */
import lila from './lila.moddle.json' with { type: 'json' };
import lilasipoc from './sipoc.moddle.json' with { type: 'json' };

export const LILA_MODDLE = { lila, lilasipoc };
