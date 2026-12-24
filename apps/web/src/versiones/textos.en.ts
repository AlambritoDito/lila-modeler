/**
 * The texts of the screens of versions (#918), as `versiones` of `strings.en.ts`. The normative ones
 * of RM-09 § 4.4, the names of the states and the refusals of § 9 are the engine's: `versionTexts`.
 * One block per view, named after its file.
 */
export const versionesEn = {
  ventana: {
    cerrar: 'Close',
  },
  compare: {
    title: 'Compare versions',
    before: 'Before',
    after: 'After',
    draft: 'Working draft',
    swap: 'Swap',
    comparing: 'Comparing…',
    sameSide: 'Both sides are the same. Choose another one.',
    noVersions: 'There is no version to compare with.',
    deleted: 'Deleted version',
    failed: 'The comparison could not be made.',
    retry: 'Try again',
    unreadableOnly: 'A scenario could not be read.',
    none: 'There are no differences.',
    onlyVisual: 'Only visual changes exist.',
    onlyScenarios: 'Only the scenarios differ.',
    totals: (added: number, removed: number, changed: number, visual: number): string =>
      `Added ${added}, removed ${removed}, changed ${changed}, visual ${visual}.`,
    changes: { added: 'Added', removed: 'Removed', changed: 'Changed', visual: 'Moved or redrawn' },
    file: 'The diagram file',
    scenarios: 'Scenarios',
    unreadableScenario: (sides: string): string => `could not be read (${sides})`,
    incomplete: (side: string): string => `${side}: parts of the diagram could not be read and are not compared.`,
    nothing: '(nothing)',
    showAll: 'Show all',
    more: (shown: number, total: number): string => `Show more (${shown} of ${total})`,
    fields: {
      type: 'Type', name: 'Name', documentation: 'Documentation', parent: 'Inside', lane: 'Lane', source: 'From', target: 'To',
      references: 'References', attributes: 'Attribute', properties: 'Property', order: 'Order', extensions: 'Extension',
    },
    orders: { boundaryEvents: 'boundary events', outgoing: 'outgoing flows', startEvents: 'start events', processes: 'processes' },
    aspects: { drawn: 'drawn', position: 'position', size: 'size', route: 'route', label: 'label', appearance: 'appearance' },
    sections: { run: 'Run', elements: 'Elements', resources: 'Resources', calendars: 'Calendars' },
  },
  results: {
    title: 'Results',
    loading: 'Looking for saved runs…',
    failed: 'The saved runs could not be read.',
    retry: 'Try again',
    noScenario: 'No scenario is on both sides.',
    saved: 'Saved run',
    session: 'Simulated in this session. Not saved.',
    notSaved: (side: string): string => `${side}, not saved`,
    none: 'No saved run',
    why: 'A saved run counts for a version only when it ran exactly that diagram and that scenario, names included. Simulate this version to see its results.',
    simulate: 'Simulate this version',
    notRun: 'The simulation could not be run.',
    stopped: 'The simulation was stopped because the comparison changed.',
    sheetNotSaved: (side: string, name: string): string => `${side}, not saved (${name})`,
    units: (unit: string): string => `Time unit ${unit} · Utilization in %`,
  },
} as const;
