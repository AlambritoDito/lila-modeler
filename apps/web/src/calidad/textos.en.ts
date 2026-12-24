/**
 * The texts of the screens of quality records (#919), as `calidad` of `strings.en.ts`. The normative
 * ones of RM-10 § 3.3, the names of the states and the refusals are the engine's: `calidad/comun.ts`. One block per view, named after its file.
 */
export const calidadEn = {
  host: {
    loose: 'A single diagram has no quality records. Save it as a project first.',
    projectChanged: 'Another project is open now. Nothing was changed.',
    undoEdited: (names: string): string => `${names} changed after that change, so it cannot be undone without losing the edit.`,
  },
  ventana: {
    titulo: 'Quality records',
  },
} as const;
