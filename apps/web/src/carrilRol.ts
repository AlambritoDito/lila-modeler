/**
 * Lane → role (#734, ROADMAP S5): makes a catalog role Responsible (R) for the activities of a
 * lane, the way ADONIS's «Assign responsibilities to tasks» does from a lane's resource. Lila's lane
 * stores no role: the role is picked when the command runs (`LaneRole.tsx`), and nothing is ever
 * assigned by itself.
 *
 * Which activities: the flow nodes the lane lists in `flowNodeRef`, its nested lanes' included, of
 * the types the lint's `W-ACTIVIDAD-SIN-RESPONSABLE` checks. Membership is read from the model,
 * never from the geometry, so a vertical pool behaves like a horizontal one; what sits inside an
 * expanded sub-process belongs to the sub-process, not to the lane.
 *
 * What it writes: one `lila:responsibility type="R" roleRef=<id>` appended to each activity that has
 * no `R` yet. An activity with any `R`, the same role included, is skipped and reported; its A/C/I
 * entries are never touched. `lila.carril.rol` is one `commandStack` step, like `lila.carril.mover`
 * (`carriles.ts`): the `modeling` calls made in its `postExecute` are recorded as part of it, so one
 * ⌘Z removes every added entry and ⌘⇧Z puts them back. The simulation scenario is not touched
 * (RM-01 § 2.2: a role never creates simulation capacity); that is `laneToPool.ts`, another feature.
 */
import { anadirExtension, type ElementoLienzo, type ElementoModdle, type Escritor } from './PropertiesPanel';

/** The BPMN types the engine's `W-ACTIVIDAD-SIN-RESPONSABLE` looks at (`catalog-lint.ts`, `ACTIVITY_TYPES`). */
const TIPOS_ACTIVIDAD: ReadonlySet<string> = new Set([
  'bpmn:Task',
  'bpmn:UserTask',
  'bpmn:ManualTask',
  'bpmn:ServiceTask',
  'bpmn:ScriptTask',
  'bpmn:BusinessRuleTask',
  'bpmn:SendTask',
  'bpmn:ReceiveTask',
  'bpmn:SubProcess',
  'bpmn:AdHocSubProcess',
  'bpmn:Transaction',
  'bpmn:CallActivity',
]);

/** The few moddle properties of lanes and their container this file reads. */
interface Nodo extends ElementoModdle {
  flowNodeRef?: Nodo[];
  childLaneSet?: { lanes?: Nodo[] };
  flowElements?: Nodo[];
}

/** What the command would do on a lane, in the process's order. */
export interface PlanCarrilRol {
  /** The activities without an `R`: each gets the role. */
  readonly asignar: readonly ElementoModdle[];
  /** The activities that already have an `R`, with the `roleRef` of each (`''` when it has none). */
  readonly omitidas: readonly { readonly actividad: ElementoModdle; readonly roles: readonly string[] }[];
}

/** The `roleRef`s of `actividad`'s `R` entries, in file order. */
function responsables(actividad: ElementoModdle): string[] {
  return (actividad.extensionElements?.values ?? [])
    .filter((v) => v.$type === 'lila:Responsibility' && v.type === 'R')
    .map((v) => v.roleRef ?? '');
}

/** The flow nodes `carril` and its nested lanes list. */
function miembros(carril: Nodo, en: Set<unknown>): void {
  for (const nodo of carril.flowNodeRef ?? []) en.add(nodo);
  for (const hijo of carril.childLaneSet?.lanes ?? []) miembros(hijo, en);
}

/** The process (or sub-process) whose lane set holds `carril`, at any nesting depth. */
function contenedor(carril: Nodo): Nodo | undefined {
  let el: Nodo | undefined = carril;
  // lane → its laneSet (or childLaneSet) → the process, or the parent lane of a nested one.
  while (el?.$type === 'bpmn:Lane') el = (el.$parent as Nodo | undefined)?.$parent as Nodo | undefined;
  return el;
}

/**
 * What `lila.carril.rol` would do on the lane `carril` (its business object): its activities, in the
 * order of their process, split into those that get the role and those that already have an `R`.
 */
export function planCarrilRol(carril: ElementoModdle): PlanCarrilRol {
  const lane = carril as Nodo;
  const en = new Set<unknown>();
  miembros(lane, en);
  // Only the container's own flow elements: one inside an expanded sub-process is not a lane member.
  const actividades = (contenedor(lane)?.flowElements ?? []).filter((n) => en.has(n) && TIPOS_ACTIVIDAD.has(n.$type));
  const asignar: ElementoModdle[] = [];
  const omitidas: { actividad: ElementoModdle; roles: string[] }[] = [];
  for (const actividad of actividades) {
    const roles = responsables(actividad);
    if (roles.length === 0) asignar.push(actividad);
    else omitidas.push({ actividad, roles });
  }
  return { asignar, omitidas };
}

interface CommandStack {
  register(nombre: string, handler: { postExecute(ctx: Contexto): void }): void;
  execute(nombre: string, ctx: Contexto): void;
}
interface Contexto { actividades: ElementoLienzo[]; rol: string }

export class LilaCarrilRol {
  static $inject = ['commandStack', 'modeling', 'bpmnFactory', 'elementRegistry'];

  constructor(
    private readonly commandStack: CommandStack,
    modeling: Escritor['modeling'],
    bpmnFactory: Escritor['bpmnFactory'],
    private readonly elementRegistry: { get(id: string): unknown },
  ) {
    const escritor: Escritor = { modeling, bpmnFactory };
    commandStack.register('lila.carril.rol', {
      postExecute: ({ actividades, rol }) => {
        for (const actividad of actividades) anadirExtension(escritor, actividad, 'lila:Responsibility', { type: 'R', roleRef: rol });
      },
    });
  }

  /**
   * Makes the role `rol` (a catalog id) Responsible for the activities of the lane `carril` that have
   * no `R`, as one undo step; nothing is executed (no empty undo step) when there is none.
   */
  asignar(carril: ElementoLienzo, rol: string): { asignadas: number; omitidas: number } {
    const plan = planCarrilRol(carril.businessObject);
    const actividades = plan.asignar
      .map((a) => (a.id === undefined ? undefined : this.elementRegistry.get(a.id) as ElementoLienzo | undefined))
      .filter((a): a is ElementoLienzo => a !== undefined);
    if (actividades.length > 0) this.commandStack.execute('lila.carril.rol', { actividades, rol });
    return { asignadas: actividades.length, omitidas: plan.omitidas.length };
  }
}

/** didi module for `additionalModules` in `Modeler.tsx`. */
export const moduloCarrilRol = {
  __init__: ['lilaCarrilRol'],
  lilaCarrilRol: ['type', LilaCarrilRol],
};
