// The texts of the dock of Studio (#1102), both languages together.
import type { PanelId, Side } from '../contracts';

export interface Textos {
  readonly panels: Readonly<Record<PanelId, string>>;
  readonly docks: Readonly<Record<Side, string>>;
  /** The two groups of a dock, first and second. */
  readonly groups: Readonly<Record<Side, readonly [string, string]>>;
  readonly options: (panel: string) => string;
  readonly resize: (dock: string) => string;
  readonly moveTo: Readonly<Record<Side, string>>;
  readonly moveToGroup: (move: string, group: string) => string;
  readonly splitOwn: readonly [string, string];
  readonly splitInto: (dock: string, at: 0 | 1, side: Side) => string;
  readonly bigger: (side: Side) => string;
  readonly smaller: (side: Side) => string;
  readonly fold: string;
  readonly close: string;
  readonly drop: { readonly stack: string; readonly split: string; readonly dock: string };
  readonly moved: (panel: string, dock: string, group: string | null) => string;
  readonly closed: (panel: string) => string;
  readonly folded: (dock: string) => string;
  readonly sized: (dock: string, px: number) => string;
  readonly cancelled: string;
  readonly broke: (panel: string) => string;
  readonly retry: string;
}

export const textos: Readonly<Record<'en' | 'es', Textos>> = {
  en: {
    panels: {
      navigator: 'Repository', shapes: 'Shapes', scenario: 'Scenario', inspector: 'Inspector', summary: 'Summary',
      results: 'Results', elements: 'Elements', uses: 'Where used', problems: 'Problems', help: 'Help',
    },
    docks: { left: 'Left dock', right: 'Right dock', bottom: 'Bottom dock' },
    groups: { left: ['top group', 'bottom group'], right: ['top group', 'bottom group'], bottom: ['left group', 'right group'] },
    options: (panel) => `Panel options: ${panel}`,
    resize: (dock) => `Resize: ${dock.toLowerCase()}`,
    moveTo: { left: 'Move to the left', right: 'Move to the right', bottom: 'Move to the bottom' },
    moveToGroup: (move, group) => `${move}, ${group}`,
    splitOwn: ['Split from its group, above', 'Split from its group'],
    splitInto: (dock, at, side) =>
      `Split the ${dock.toLowerCase()}: ${side === 'bottom' ? (at ? 'on the right' : 'on the left') : at ? 'below' : 'above'}`,
    bigger: (side) => side === 'bottom' ? 'Make taller' : 'Make wider',
    smaller: (side) => side === 'bottom' ? 'Make shorter' : 'Make narrower',
    fold: 'Fold this dock',
    close: 'Close panel',
    drop: { stack: 'Stack here', split: 'Split here', dock: 'Dock here' },
    moved: (panel, dock, group) => `${panel} moved to the ${dock.toLowerCase()}${group ? `, ${group}` : ''}.`,
    closed: (panel) => `${panel} closed.`,
    folded: (dock) => `${dock} folded.`,
    sized: (dock, px) => `${dock}: ${px} pixels.`,
    cancelled: 'Cancelled.',
    broke: (panel) => `${panel} stopped working.`,
    retry: 'Try again',
  },
  es: {
    panels: {
      navigator: 'Repositorio', shapes: 'Figuras', scenario: 'Escenario', inspector: 'Inspector', summary: 'Resumen',
      results: 'Resultados', elements: 'Elementos', uses: 'Dónde se usa', problems: 'Problemas', help: 'Ayuda',
    },
    docks: { left: 'Zona izquierda', right: 'Zona derecha', bottom: 'Zona inferior' },
    groups: { left: ['grupo de arriba', 'grupo de abajo'], right: ['grupo de arriba', 'grupo de abajo'], bottom: ['grupo izquierdo', 'grupo derecho'] },
    options: (panel) => `Opciones del panel: ${panel}`,
    resize: (dock) => `Cambiar el tamaño: ${dock.toLowerCase()}`,
    moveTo: { left: 'Mover a la izquierda', right: 'Mover a la derecha', bottom: 'Mover abajo' },
    moveToGroup: (move, group) => `${move}, ${group}`,
    splitOwn: ['Separar de su grupo, arriba', 'Separar de su grupo'],
    splitInto: (dock, at, side) =>
      `Dividir la ${dock.toLowerCase()}: ${side === 'bottom' ? (at ? 'a la derecha' : 'a la izquierda') : at ? 'abajo' : 'arriba'}`,
    bigger: (side) => side === 'bottom' ? 'Hacer más alta' : 'Hacer más ancha',
    smaller: (side) => side === 'bottom' ? 'Hacer más baja' : 'Hacer más angosta',
    fold: 'Plegar esta zona',
    close: 'Cerrar el panel',
    drop: { stack: 'Apilar aquí', split: 'Dividir aquí', dock: 'Acoplar aquí' },
    moved: (panel, dock, group) => `${panel} se movió a la ${dock.toLowerCase()}${group ? `, ${group}` : ''}.`,
    closed: (panel) => `Se cerró ${panel}.`,
    folded: (dock) => `${dock} plegada.`,
    sized: (dock, px) => `${dock}: ${px} píxeles.`,
    cancelled: 'Cancelado.',
    broke: (panel) => `${panel} dejó de funcionar.`,
    retry: 'Reintentar',
  },
};
