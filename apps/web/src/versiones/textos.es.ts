import type { Widen } from '../strings.types';
import type { versionesEn } from './textos.en';

/** Spanish of `textos.en.ts`. */
export const versionesEs: Widen<typeof versionesEn> = {
  ventana: {
    cerrar: 'Cerrar',
  },
  compare: {
    title: 'Comparar versiones',
    before: 'Antes',
    after: 'Después',
    draft: 'Borrador de trabajo',
    swap: 'Intercambiar',
    comparing: 'Comparando…',
    sameSide: 'Los dos lados son el mismo. Elige otro.',
    noVersions: 'No hay ninguna versión con la cual comparar.',
    deleted: 'Versión eliminada',
    failed: 'No se pudo hacer la comparación.',
    retry: 'Reintentar',
    unreadableOnly: 'No se pudo leer un escenario.',
    none: 'No hay diferencias.',
    onlyVisual: 'Solo hay cambios visuales.',
    onlyScenarios: 'Solo difieren los escenarios.',
    totals: (added: number, removed: number, changed: number, visual: number): string =>
      `Agregados ${added}, eliminados ${removed}, cambiados ${changed}, visuales ${visual}.`,
    changes: { added: 'Agregado', removed: 'Eliminado', changed: 'Cambiado', visual: 'Movido o redibujado' },
    file: 'El archivo del diagrama',
    scenarios: 'Escenarios',
    unreadableScenario: (sides: string): string => `no se pudo leer (${sides})`,
    incomplete: (side: string): string => `${side}: partes del diagrama no se pudieron leer y no se comparan.`,
    nothing: '(nada)',
    showAll: 'Mostrar todo',
    more: (shown: number, total: number): string => `Mostrar más (${shown} de ${total})`,
    fields: {
      type: 'Tipo', name: 'Nombre', documentation: 'Documentación', parent: 'Dentro de', lane: 'Carril', source: 'Desde', target: 'Hacia',
      references: 'Referencias', attributes: 'Atributo', properties: 'Propiedad', order: 'Orden', extensions: 'Extensión',
    },
    orders: { boundaryEvents: 'eventos de borde', outgoing: 'flujos de salida', startEvents: 'eventos de inicio', processes: 'procesos' },
    aspects: { drawn: 'dibujo', position: 'posición', size: 'tamaño', route: 'trazo', label: 'etiqueta', appearance: 'apariencia' },
    sections: { run: 'Corrida', elements: 'Elementos', resources: 'Recursos', calendars: 'Calendarios' },
  },
  results: {
    title: 'Resultados',
    loading: 'Buscando corridas guardadas…',
    failed: 'No se pudieron leer las corridas guardadas.',
    retry: 'Reintentar',
    noScenario: 'Ningún escenario está en los dos lados.',
    saved: 'Corrida guardada',
    session: 'Simulada en esta sesión. Sin guardar.',
    notSaved: (side: string): string => `${side}, sin guardar`,
    none: 'Sin corrida guardada',
    why: 'Una corrida guardada cuenta para una versión solo si simuló exactamente ese diagrama y ese escenario, nombres incluidos. Simula esta versión para ver sus resultados.',
    simulate: 'Simular esta versión',
  },
};
