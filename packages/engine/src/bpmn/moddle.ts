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

import { BpmnModdle as createModdle } from 'bpmn-moddle';
import { Reader } from 'moddle-xml';

/** Nodo del árbol moddle. Solo los campos que lee el parser. */
export interface ModdleElement {
  $type: string;
  id: string;
  name?: string;
  /** Elemento que lo contiene; `undefined` en `bpmn:Definitions`. */
  $parent?: ModdleElement;
  /** `bpmn:Definitions` */
  rootElements?: ModdleElement[];
  exporter?: string;
  exporterVersion?: string;
  /** `bpmn:Process` / `bpmn:SubProcess` */
  isExecutable?: boolean;
  flowElements?: ModdleElement[];
  laneSets?: ModdleElement[];
  triggeredByEvent?: boolean;
  /** `bpmn:LaneSet` */
  lanes?: ModdleElement[];
  /** `bpmn:Lane` */
  childLaneSet?: ModdleElement;
  flowNodeRef?: ModdleElement[];
  /** eventos */
  eventDefinitions?: ModdleElement[];
  eventDefinitionRef?: ModdleElement[];
  parallelMultiple?: boolean;
  /** `bpmn:BoundaryEvent` */
  attachedToRef?: ModdleElement;
  cancelActivity?: boolean;
  /** `bpmn:EventBasedGateway` */
  instantiate?: boolean;
  eventGatewayType?: string;
  /** `bpmn:Activity` */
  loopCharacteristics?: ModdleElement;
  startQuantity?: number;
  completionQuantity?: number;
  /** `bpmn:MultiInstanceLoopCharacteristics` (ADR-033 § 4) */
  isSequential?: boolean;
  loopCardinality?: ModdleElement;
  /** `bpmn:Expression` / `bpmn:FormalExpression` */
  body?: string;
  /** `bpmn:SequenceFlow` (referencias ya resueltas por moddle) */
  sourceRef?: ModdleElement;
  targetRef?: ModdleElement;
  conditionExpression?: ModdleElement;
  /** flujo por defecto de un gateway o actividad */
  default?: ModdleElement;
  /** `bpmn:documentation` de cualquier elemento */
  documentation?: ModdleElement[];
  /** texto de un `bpmn:Documentation` */
  text?: string;
  /** `bpmn:extensionElements` */
  extensionElements?: ModdleElement;
  /** hijos de `bpmn:ExtensionElements` */
  values?: ModdleElement[];
  /** `bpmn:Collaboration` */
  participants?: ModdleElement[];
  /** `bpmn:Participant` */
  processRef?: ModdleElement;
  messageFlows?: ModdleElement[];
  conversations?: ModdleElement[];
  conversationNodes?: ModdleElement[];
  artifacts?: ModdleElement[];
  /** atributos de los elementos `lila:` */
  type?: string;
  roleRef?: string;
  ref?: string;
  value?: string;
  /** `lila:attributeDefinition` (#509); its `default` is a string, not the gateway's flow above. */
  appliesTo?: string;
  options?: ModdleElement[];
  /** Attributes of namespaces moddle does not know, by qualified name. */
  $attrs?: Record<string, unknown>;
  /** A property by qualified name, known (`bioc:fill`, `color:border-color`) or not. */
  get?(name: string): unknown;
  set?(name: string, value: unknown): void;
  /** The type's descriptor: its properties by qualified name (`bpmn:messageRef`). */
  $descriptor?: {
    /** A generic element: content of a namespace bpmn-moddle has no descriptor for. */
    isGeneric?: boolean;
    propertiesByName: Record<string, { name: string; isMany?: boolean; isReference?: boolean } | undefined>;
  };
  /** `bpmn:Definitions` → `bpmndi:BPMNDiagram` → `bpmndi:BPMNPlane` (DI, read by `render-svg.ts`). */
  diagrams?: ModdleElement[];
  plane?: ModdleElement;
  planeElement?: ModdleElement[];
  /** `bpmndi:BPMNShape` / `BPMNEdge` / `BPMNPlane` */
  bpmnElement?: ModdleElement;
  bounds?: { x: number; y: number; width: number; height: number };
  waypoint?: { x: number; y: number }[];
  label?: ModdleElement;
  isExpanded?: boolean;
  isHorizontal?: boolean;
  isMarkerVisible?: boolean;
  /** `bpmn:BoundaryEvent` / event sub-process start */
  isInterrupting?: boolean;
}

/**
 * Aviso que moddle-xml recoge en vez de lanzar, por dos motivos distintos: una referencia que
 * no se pudo resolver (`property` es la propiedad rota, p. ej. `bpmn:sourceRef`, `element` el
 * elemento que la declara) o un elemento entero descartado al leer el XML ("unparsable
 * content", con la razón en `error.message`: `illegal ID <...>` o `unknown type <...>`).
 */
export interface ModdleWarning {
  message: string;
  error?: { message: string };
  element?: ModdleElement;
  property?: string;
  /** The id an unresolved reference names. */
  value?: unknown;
}

/** A reference as read: `property` (qualified) of `element` names the element with the id `id`. */
export interface ModdleReference {
  element: ModdleElement;
  property: string;
  id: string;
}

export interface Moddle {
  fromXML(
    xml: string,
    typeName?: string,
  ): Promise<{
    rootElement: ModdleElement;
    warnings: ModdleWarning[];
    references: ModdleReference[];
    elementsById: Record<string, ModdleElement>;
  }>;
  toXML(element: ModdleElement, options?: unknown): Promise<{ xml: string }>;
  create(type: string, attrs?: Record<string, unknown>): ModdleElement;
  /** The packages (namespaces) this moddle has a descriptor for. */
  getPackages(): { uri: string; prefix: string }[];
}

export function BpmnModdle(packages?: Record<string, unknown>): Moddle {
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
