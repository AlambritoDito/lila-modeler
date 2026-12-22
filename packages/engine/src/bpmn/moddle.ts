/// <reference path="./moddle-xml.d.ts" />
/**
 * The one BPMN reader of the engine and the web app (#762).
 *
 * moddle-xml keeps the elements it has read in a plain `{}` (`elementsById`), so an id named like
 * an `Object.prototype` member (`constructor`, `toString`, `valueOf`, `hasOwnProperty`) looked
 * already taken: the element was dropped as a "duplicate ID". This is `BpmnModdle` with that map
 * made prototype-less, through moddle-xml's public `Reader` and nothing patched.
 *
 * `__proto__` stays out, by name: the scenario cannot key an element with it (`extends` and the
 * schema drop it against prototype pollution), and every record keyed by element id would write
 * its prototype instead.
 */

import { BpmnModdle as createModdle, type Moddle } from 'bpmn-moddle';
import { Reader } from 'moddle-xml';

export function BpmnModdle(packages?: Parameters<typeof createModdle>[0]): Moddle {
  return idSafe(createModdle(packages));
}

/** Makes `moddle.fromXML` safe for those ids; bpmn-js reads with its own instance of moddle. */
export function idSafe<T extends object>(moddle: T): T {
  const target = moddle as unknown as Moddle;
  target.fromXML = (xml, typeName = 'bpmn:Definitions') => {
    // The same three steps as `BpmnModdle.prototype.fromXML`.
    const reader = new Reader({ model: target, lax: true });
    const rootHandler = reader.handler(typeName);
    let context: unknown;
    Object.defineProperty(rootHandler, 'context', {
      get: () => context,
      set: (created: ReadContext) => {
        created.elementsById = Object.create(null) as Record<string, unknown>;
        const add = created.addElement;
        created.addElement = function (element) {
          // Thrown here, a lax reader reports it as it does an illegal or a repeated id. Only for
          // the types whose `id` identifies them (moddle-xml's own test): a `lila:` definition
          // id is not one.
          if (element?.id === '__proto__' && element.$descriptor?.idProperty !== undefined) throw new Error('reserved ID <__proto__>');
          add.call(this, element);
        };
        context = created;
      },
    });
    return reader.fromXML(xml, rootHandler) as ReturnType<Moddle['fromXML']>;
  };
  return moddle;
}

interface ReadContext {
  elementsById: Record<string, unknown>;
  addElement: (element: { id?: unknown; $descriptor?: { idProperty?: unknown } } | undefined) => void;
}
