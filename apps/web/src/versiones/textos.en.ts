/**
 * The texts of the screens of versions (#918), as `versiones` of `strings.en.ts`. The normative ones
 * of RM-09 § 4.4, the names of the states and the refusals of § 9 are the engine's: `versionTexts`.
 * One block per view, named after its file.
 */
export const versionesEn = {
  ventana: {
    cerrar: 'Close',
  },
  canvas: {
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit',
    keys: 'On the diagram: arrows move it, + and - zoom, 0 fits it.',
    up: (name: string): string => `Leave ${name}`,
    open: (name: string): string => `Open ${name}`,
    subprocess: 'sub-process',
    cannotDraw: 'This diagram cannot be drawn.',
    partly: 'Part of this diagram is not drawn.',
  },
  visor: {
    title: 'Saved version',
    close: 'Close',
    expired: '! Expired',
    reading: 'Reading the version…',
    documentWord: 'Export document (Word)',
    documentHtml: 'Export document (HTML)',
    diagramSvg: 'Export diagram (SVG)',
    diagramPng: 'Export diagram (PNG)',
    diagramPdf: 'Export diagram (PDF)',
    bpmn: 'Export BPMN',
    exportFailed: (why: string): string => `It could not be exported. ${why}`,
    diagramOf: (name: string): string => `Diagram of version ${name}`,
    properties: 'Properties',
    element: 'Element',
    noElement: 'Choose an element',
    type: 'Type',
    id: 'Id',
    documentation: 'Documentation',
    attribute: 'Attribute',
    versionTag: 'Version tag',
    note: 'Note',
    unresolved: 'Unresolved',
    noCall: 'None',
    thisProcess: 'This process',
    scenarios: 'Scenarios',
    noScenarios: 'This version has no scenarios.',
    unreadableScenario: 'Could not be read.',
    extends: (name: string): string => `Extends ${name}`,
  },
} as const;
