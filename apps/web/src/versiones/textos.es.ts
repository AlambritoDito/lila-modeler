import type { Widen } from '../strings.types';
import type { versionesEn } from './textos.en';

/** Spanish of `textos.en.ts`. */
export const versionesEs: Widen<typeof versionesEn> = {
  ventana: {
    cerrar: 'Cerrar',
  },
  canvas: {
    zoomIn: 'Acercar',
    zoomOut: 'Alejar',
    fit: 'Ajustar',
    keys: 'En el diagrama: las flechas lo mueven, + y - acercan y alejan, 0 lo ajusta.',
    cannotDraw: 'Este diagrama no se puede dibujar.',
    partly: 'Una parte de este diagrama no se dibuja.',
  },
  visor: {
    title: 'Versión guardada',
    close: 'Cerrar',
    expired: '! Vencida',
    reading: 'Leyendo la versión…',
    documentWord: 'Exportar documento (Word)',
    documentHtml: 'Exportar documento (HTML)',
    diagramSvg: 'Exportar diagrama (SVG)',
    diagramPng: 'Exportar diagrama (PNG)',
    diagramPdf: 'Exportar diagrama (PDF)',
    bpmn: 'Exportar BPMN',
    exportFailed: (why) => `No se pudo exportar. ${why}`,
    diagramOf: (name) => `Diagrama de la versión ${name}`,
    properties: 'Propiedades',
    element: 'Elemento',
    noElement: 'Elige un elemento',
    type: 'Tipo',
    id: 'Id',
    documentation: 'Documentación',
    attribute: 'Atributo',
    versionTag: 'Etiqueta de versión',
    note: 'Nota',
    unresolved: 'Sin resolver',
    noCall: 'Ninguno',
    thisProcess: 'Este proceso',
    scenarios: 'Escenarios',
    noScenarios: 'Esta versión no tiene escenarios.',
    unreadableScenario: 'No se pudo leer.',
    extends: (name) => `Hereda de ${name}`,
  },
};
