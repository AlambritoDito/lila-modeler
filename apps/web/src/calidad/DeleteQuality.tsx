/**
 * What a delete confirmation says about quality records (#1308, RM-10 § 5.3): how many name what is
 * deleted and how many record files could not be read, with the switch off too, each only when it is
 * not 0; and for evidence, the sentences of the refusal. No name or id of a record. The numbers are the
 * engine's `qualityUses`, the words its texts.
 *
 * For a dialog of its own (the delete of a process or of a version): the lines are computed when it asks,
 * compared when it is answered, so that it asks again if they changed, and shown by `QualityDeleteLines`.
 */
import { evidenceText, qualityUses, type CatalogProblem, type DeletedTargets, type ProjectDocument } from '@lila-modeler/engine/project';
import type { Locale } from '../i18n';
import { qualityTexts } from './comun';

/** The lines of the two numbers. */
export function qualityNumberLines({ qualityUses: named, unreadableRecords }: ReturnType<typeof qualityUses>, locale: Locale): string[] {
  const texts = qualityTexts(locale);
  return [...(named > 0 ? [texts.qualityNamedBy(named)] : []), ...(unreadableRecords > 0 ? [texts.qualityUnreadRecords(unreadableRecords)] : [])];
}

/** The lines of deleting `targets` from `document`, which holds its records, its `problems` and its version cards. */
export function qualityDeleteLines(
  document: Pick<ProjectDocument, 'problems' | 'qualityRecords' | 'versions'>,
  targets: DeletedTargets,
  locale: Locale,
): string[] {
  return qualityNumberLines(qualityUses(document, targets), locale);
}

/** The text of § 5.3 for evidence, but for how the command line goes on: here the buttons are that. */
export function evidenceWarning(problem: Extract<CatalogProblem, { reason: 'is-evidence' }>, locale: Locale): string {
  return evidenceText(problem, locale).replace(` ${qualityTexts(locale).evidenceConfirm()}`, '');
}

export function QualityDeleteLines({ lines, className }: { readonly lines: readonly string[]; readonly className?: string | undefined }): React.JSX.Element {
  return <>{lines.map((line) => <p key={line} className={className}>{line}</p>)}</>;
}
