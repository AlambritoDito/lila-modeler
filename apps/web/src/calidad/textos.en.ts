/**
 * The texts of the screens of quality records (#919), as `calidad` of `strings.en.ts`. The normative
 * ones of RM-10 § 3.3, the names of the states and the refusals are the engine's: `calidad/comun.ts`. One block per view, named after its file.
 */
export const calidadEn = {
  ventana: {
    titulo: 'Quality records',
  },
  /** *Save a copy without quality records…* (#1309): the command and its dialog. */
  copia: {
    command: 'Save a copy without quality records…',
    title: 'Save a copy without quality records',
    intro: 'The copy is a new .lila file without the quality records. The open project does not change.',
    stays: 'KPI measurements and versions stay in the copy.',
    reading: 'Reading the project…',
    onlyEvidence: 'Only evidence',
    leaveOut: 'Leave these documents out too, with the files no other document refers to',
    evidenceStays: 'Evidence that stays',
    why: { used: 'Something else uses it.', unknown: 'Something could not be read and may use it.' },
    unreadable: 'Record files that could not be read, so their evidence is not listed',
    unreferenced: 'Attached files with no document',
    more: (shown: number, total: number) => `Show more (${shown} of ${total})`,
    save: 'Save the copy',
    changed: 'The evidence changed while this was open. Check the lists and save again.',
    failed: (why: string) => `The copy was not saved. ${why}`,
    fileName: (project: string) => `${project} (without quality records).lila`,
  },
  /** *Export* of the list: the workbook (#1309). */
  libro: {
    button: 'Export',
    label: 'Export the quality records to Excel (.xlsx)',
    failed: (why: string) => `The workbook was not exported. ${why}`,
    fileName: (project: string) => `${project} quality records.xlsx`,
  },
} as const;
