/**
 * The texts of the screens of versions (#918), as `versiones` of `strings.en.ts`. The normative ones
 * of RM-09 § 4.4, the names of the states and the refusals of § 9 are the engine's: `versionTexts`.
 * One block per view, named after its file.
 */
export const versionesEn = {
  ventana: {
    cerrar: 'Close',
  },
  versionsView: {
    title: 'Versions',
    of: (process: string) => `Versions of ${process}`,
    deleted: 'Versions of deleted processes',
    none: 'This process has no saved versions.',
    total: (count: number, size: string) => `Total: ${size} in ${count} ${count === 1 ? 'version' : 'versions'}.`,
    created: (date: string) => `Created on ${date} (UTC).`,
    notChecked: 'Content: not checked.',
    unchanged: 'Content: unchanged since it was created.',
    create: 'Create a version',
    rename: 'Rename and note',
    state: 'State and dates',
    view: 'Open',
    recover: 'Recover',
    compare: 'Compare',
    remove: 'Delete',
    actionOf: (action: string, name: string) => `${action}: ${name}`,
    more: (shown: number, total: number) => `Show more (${shown} of ${total})`,
    unreadable: 'Version files that could not be read',
    unsaved: 'There is something typed. Save it or press Cancel first.',
    reading: 'Reading the versions…',
  },
  createVersion: {
    heading: 'New version',
    name: 'Name',
    note: 'Note (optional)',
    repeated: 'Another version of this process already has this name.',
    leftOut: (names: string) => `These scenarios could not be read and will not be in the version: ${names}.`,
    wasLeftOut: (names: string) => `Left out because they could not be read: ${names}.`,
    notUtf8: (names: string) => `These scenarios were not UTF-8; the version keeps them with replacement characters: ${names}.`,
    submit: 'Create',
    cancel: 'Cancel',
  },
  editVersion: {
    nameHeading: (name: string) => `Rename and note: ${name}`,
    stateHeading: (name: string) => `State and dates: ${name}`,
    state: 'State',
    releasedOn: 'Released on',
    validUntil: 'Valid until (optional)',
    badDate: 'Complete the date or clear it.',
    checking: 'Checking the content…',
    archives: (name: string, previous: string) => `Releasing "${name}" archives ${previous}.`,
    release: 'Release and archive',
    save: 'Save',
    cancel: 'Cancel',
    saved: (name: string) => `Version "${name}" updated.`,
    released: (name: string, previous: string) => `Version "${name}" released; ${previous} archived.`,
  },
} as const;
