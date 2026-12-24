/**
 * The texts of the screens of quality records (#919), as `calidad` of `strings.en.ts`. The normative
 * ones of RM-10 § 3.3, the names of the states and the refusals are the engine's: `calidad/comun.ts`. One block per view, named after its file.
 */
export const calidadEn = {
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
