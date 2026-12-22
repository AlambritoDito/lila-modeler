/**
 * #1030: with its only pool gone, bpmn-js draws the diagram on a new, empty `bpmn:process`, and a
 * pool pasted there takes that one (`CreateParticipantBehavior`) instead of the copy it carries: a
 * cut and paste dropped the process' id, name, documentation and extensions. Here the pasted
 * process stays, and a plain delete of the only pool is remembered so the shell can say what left.
 */

interface Proceso {
  id?: string;
  name?: string;
  $type?: string;
  $attrs?: object;
  $parent?: { rootElements: Proceso[] } | null;
  documentation?: unknown[];
  extensionElements?: { values?: Extension[]; $parent?: unknown };
}

interface Extension { $type: string; $descriptor?: { isGeneric?: boolean } }

/** What bpmn-js's copy leaves behind: other tools' elements and attributes. */
interface Ajeno { valores: Extension[]; atributos: object }

interface Figura {
  type?: string;
  businessObject: Proceso & { processRef?: Proceso; participants?: unknown[]; set(nombre: string, valor: unknown): void };
  parent?: Figura;
}

interface Contexto {
  shape: Figura;
  process?: Figura;
  processRef?: Proceso;
  hints?: { process?: Figura; processRef?: Proceso; participant?: Figura };
  newRoot?: Figura;
  lilaSalida?: Salida;
}

/** A pool's process leaving the diagram, by a delete of the only pool or by a cut. */
interface Salida { proceso: Proceso; definiciones: { rootElements: Proceso[] }; cortado: boolean }

interface Evento { context: Contexto; descriptor: { processRef?: Proceso }; element: Figura }

interface CopyPaste { cut(elementos: unknown[]): unknown }

/** What the issue counts as a process' own data: name, documentation or any extension element. */
const tieneDatos = (p: Proceso): boolean =>
  Boolean(p.name) || (p.documentation?.length ?? 0) > 0 || (p.extensionElements?.values?.length ?? 0) > 0;

export class DatosDelProceso {
  static $inject = ['eventBus', 'copyPaste', 'moddle', 'bpmnFactory'];

  /** Pasted process → the id of the one it is a copy of. */
  private readonly copias = new WeakMap<Proceso, string | undefined>();
  /** The empty processes bpmn-js made when the last pool left: the only ones a paste replaces. */
  private readonly vacios = new WeakSet<Proceso>();
  /** The departures that are applied now, in order: undo takes one out and redo puts it back. */
  private readonly salidas = new Map<Contexto, Salida>();

  constructor(
    eventBus: { on(evento: string, prioridad: number, escuchar: (e: Evento) => void): void },
    copyPaste: CopyPaste,
    moddle: { ids: { assigned(id: string): unknown; claim(id: string, elemento: unknown): void } },
    bpmnFactory: { create(tipo: 'bpmn:ExtensionElements'): NonNullable<Proceso['extensionElements']> },
  ) {
    // Only `modeling.makeProcess` swaps the root for a process: one the file came with stays.
    eventBus.on('commandStack.canvas.updateRoot.execute', 500, ({ context }) => {
      const raiz = context.newRoot?.businessObject;
      if (raiz?.$type === 'bpmn:Process') this.vacios.add(raiz);
    });

    // A cut takes the data with it to the clipboard: nothing to tell. bpmn-js fires no event of its own.
    let cortando = false;
    const cortar = copyPaste.cut.bind(copyPaste);
    copyPaste.cut = (elementos) => {
      cortando = true;
      try { return cortar(elementos); } finally { cortando = false; }
    };

    // Kept beside the clipboard's process, then beside the pasted copy of it.
    const ajenos = new WeakMap<Proceso, Ajeno>();
    // Below bpmn-js's own listener, which puts the process copy on the descriptor.
    eventBus.on('copyPaste.copyElement', 500, ({ descriptor, element }) => {
      const original = element.businessObject.processRef;
      if (descriptor.processRef === undefined || original === undefined) return;
      ajenos.set(descriptor.processRef, { valores: [...(original.extensionElements?.values ?? [])], atributos: { ...original.$attrs } });
    });
    // Around bpmn-js's own listener, which swaps the clipboard's process for a copy of it.
    const origen = new WeakMap<object, Proceso>();
    eventBus.on('copyPaste.pasteElement', 1500, ({ descriptor }) => {
      if (descriptor.processRef !== undefined) origen.set(descriptor, descriptor.processRef);
    });
    eventBus.on('copyPaste.pasteElement', 500, ({ descriptor }) => {
      const copiado = origen.get(descriptor);
      if (descriptor.processRef === undefined || copiado === undefined) return;
      this.copias.set(descriptor.processRef, copiado.id);
      const ajeno = ajenos.get(copiado);
      if (ajeno !== undefined) ajenos.set(descriptor.processRef, ajeno);
    });

    // After `CreateParticipantBehavior` has put the canvas' process on the pasted pool. The pasted one
    // wins over an empty process of `vacios` nobody wrote on; bpmn-js's revert restores it on undo.
    eventBus.on('commandStack.shape.create.execute', 500, ({ context }) => {
      const { shape, hints = {} } = context;
      const raiz = (context.process ?? hints.process)?.businessObject;
      if (raiz === undefined || (hints.participant !== undefined && hints.participant !== shape)) return;
      const pegado = context.processRef ?? hints.processRef;
      if (pegado === undefined || !this.copias.has(pegado)) return;
      if (!this.vacios.has(raiz) || tieneDatos(raiz) || Object.keys(raiz.$attrs ?? {}).length > 0) return;
      // The copy gets a new id when the old one is still claimed, by an undone or cancelled paste
      // or because it is named like a member of `Object`. Nothing in the diagram holds it then.
      const id = this.copias.get(pegado);
      const dueno = id === undefined ? undefined : moddle.ids.assigned(id) as { $parent?: unknown } | false;
      if (id !== undefined && pegado.id !== id && (!dueno || !dueno.$parent)) {
        pegado.id = id;
        moddle.ids.claim(id, pegado);
      }
      const ajeno = ajenos.get(pegado);
      if (ajeno !== undefined) {
        ajenos.delete(pegado); // Redo passes here again with the same object.
        Object.assign(pegado.$attrs ?? {}, ajeno.atributos);
        if (ajeno.valores.some((v) => v.$descriptor?.isGeneric)) {
          // In the order they had; attribute definitions stay with the diagram (`atributos.ts`).
          const copiados = [...(pegado.extensionElements?.values ?? [])];
          const valores = ajeno.valores
            .filter((v) => v.$type !== 'lila:AttributeDefinition')
            .flatMap((v) => (v.$descriptor?.isGeneric ? [v] : copiados.splice(0, 1)));
          const extensiones = pegado.extensionElements ?? bpmnFactory.create('bpmn:ExtensionElements');
          extensiones.$parent = pegado;
          extensiones.values = [...valores, ...copiados];
          pegado.extensionElements = extensiones;
        }
      }
      shape.businessObject.set('processRef', pegado);
    });

    // Below `GuardiaAtributos`, which takes the attribute definitions off the process: they stay.
    eventBus.on('commandStack.shape.delete.preExecute', 500, ({ context }) => {
      const pool = context.shape;
      const proceso = pool.businessObject.processRef;
      if (pool.type !== 'bpmn:Participant' || !proceso?.$parent) return;
      if (!cortando && !(pool.parent?.businessObject.participants?.length === 1 && tieneDatos(proceso))) return;
      context.lilaSalida = { proceso, definiciones: proceso.$parent, cortado: cortando };
    });
    // Redo runs `executed` again with the same context, so it needs no `preExecute` of its own.
    eventBus.on('commandStack.shape.delete.executed', 500, ({ context }) => {
      if (context.lilaSalida !== undefined) this.salidas.set(context, context.lilaSalida);
    });
    eventBus.on('commandStack.shape.delete.reverted', 500, ({ context }) => { this.salidas.delete(context); });
  }

  /**
   * Whether a delete of the only pool has a process' data out of the diagram right now. A later cut
   * of the same process has the last word: the clipboard has it.
   */
  perdidos(): boolean {
    const ultimas = new Map([...this.salidas.values()].map((s) => [s.proceso.id, s]));
    return [...ultimas.values()].some(({ proceso, definiciones, cortado }) => !cortado &&
      !definiciones.rootElements.some((r) => r === proceso || (proceso.id !== undefined && this.copias.get(r) === proceso.id)));
  }

  descartar(): void {
    this.salidas.clear();
  }
}

/** didi module for `additionalModules` in `Modeler.tsx`. */
export const moduloDatosProceso = {
  __init__: ['lilaDatosProceso'],
  lilaDatosProceso: ['type', DatosDelProceso],
};
