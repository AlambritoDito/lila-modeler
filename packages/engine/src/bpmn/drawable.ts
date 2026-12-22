/**
 * Ids bpmn-js cannot draw (#762). Its importer and element registry keep what they draw by id on
 * plain objects, so an element named like an `Object.prototype` member is dropped or throws a raw
 * `TypeError`. Decided from the model the same reader as the engine's gives, never from the text,
 * and only for what bpmn-js draws: definitions, messages, `lila:` and foreign extension elements
 * and the DI's own ids are not.
 */

import { BpmnModdle } from './moddle.js';

export interface El {
  id?: unknown;
  $instanceOf?: (type: string) => boolean;
  diagrams?: { plane?: { bpmnElement?: El; planeElement?: { bpmnElement?: El }[] } }[];
}

const DRAWN = ['bpmn:FlowElement', 'bpmn:Artifact', 'bpmn:Lane', 'bpmn:Participant', 'bpmn:MessageFlow', 'bpmn:DataAssociation', 'bpmn:DataInput', 'bpmn:DataOutput'];
/** Whether bpmn-js draws an element of this kind (a DI on a `dataObject` is ignored, say). */
export const isDrawnKind = (el: El | undefined): boolean =>
  el?.$instanceOf !== undefined && !el.$instanceOf('bpmn:DataObject') && DRAWN.some((type) => el.$instanceOf!(type));

/** The ids of the elements of `xml` the canvas cannot show; empty when the XML cannot be read. */
export async function undrawableIds(xml: string): Promise<string[]> {
  const moddle = BpmnModdle();
  let read;
  try {
    read = await moddle.fromXML(xml);
  } catch {
    return []; // bpmn-js says what is wrong with it.
  }
  const elementsById = read.elementsById as unknown as Record<string, El | undefined>;
  const planes = ((read.rootElement as unknown as El).diagrams ?? []).flatMap((d) => (d.plane === undefined ? [] : [d.plane]));
  const shown = new Set(planes.flatMap((plane) => [plane.bpmnElement, ...(plane.planeElement ?? []).map((di) => di.bpmnElement)]));
  const ids = Object.getOwnPropertyNames(Object.prototype).filter((id) => {
    const el = elementsById[id];
    return el !== undefined && (isDrawnKind(el) || shown.has(el));
  });
  // `__proto__` never enters the model: the reader's warning says which element it was.
  const reserved = read.warnings.some((warning) => {
    const tag = /unparsable content <(?:[\w.-]+:)?(\w+)>[\s\S]*reserved ID <__proto__>/.exec(String((warning as { message?: unknown }).message))?.[1];
    if (tag === undefined) return false;
    const type = tag.charAt(0).toUpperCase() + tag.slice(1);
    if (type === 'Process' || type === 'Collaboration' || type === 'Definitions') return true;
    try {
      return isDrawnKind(moddle.create(`bpmn:${type}`) as unknown as El);
    } catch {
      return false; // Not a BPMN type: the DI, say.
    }
  });
  return reserved ? [...ids, '__proto__'] : ids;
}
