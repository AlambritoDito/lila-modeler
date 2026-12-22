/**
 * The descriptors of Lila's own BPMN namespaces (ADR-014, ADR-039, ADR-041), for every
 * `BpmnModdle(…)` and every `moddleExtensions` of the repository. The elements of one left out would
 * be foreign content, which no reader of annotations sees and the canvas drops from a shape it copies,
 * cuts or changes the type of (`sipoc-elements.test.ts` greps the registrations).
 */
import lila from './lila.moddle.json' with { type: 'json' };
import lilaobjects from './lilaobjects.moddle.json' with { type: 'json' };
import lilasipoc from './sipoc.moddle.json' with { type: 'json' };

export const LILA_MODDLE = { lila, lilasipoc, lilaobjects };
