/**
 * The texts of the screens of quality records (#919), as `calidad` of `strings.en.ts`. The normative
 * ones of RM-10 § 3.3, the names of the states and the refusals are the engine's: `calidad/comun.ts`. One block per view, named after its file.
 */
export const calidadEn = {
  host: {
    loose: 'A single diagram has no quality records. Save it as a project first.',
    projectChanged: 'Another project is open now. Nothing was changed.',
    undoEdited: (names: readonly string[]): string => `${names.join(', ')} changed after that change, so it cannot be undone without losing the edit.`,
    /** The version 3 question, asked when records are turned on. */
    upgradeTitle: 'Upgrade this project for quality records?',
    upgradeText: (version: string): string =>
      `Turning quality records on saves this project as a version 3 repository. Versions of Lila Modeler earlier than ${version} cannot open it after that. You are asked only once for this project.`,
  },
  ventana: {
    titulo: 'Quality records',
  },
  /** `QualityRecords.tsx` (#1302): the view and its switch. The texts of RM-10 § 3.3 are the engine's. */
  vista: {
    abrir: 'Quality records…',
    interruptor: 'Keep quality records in this project',
    apagar: 'Hide the records',
    cancelar: 'Cancel',
    suelto: 'A single .bpmn file holds no quality records. Save it as a project first.',
    leyendo: 'Reading the project…',
  },
} as const;
