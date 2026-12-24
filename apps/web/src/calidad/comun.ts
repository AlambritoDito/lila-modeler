/** What several screens of quality records share: the engine's texts and the words of a refusal. */
import { agentToolMessages, type Locale } from '@lila-modeler/engine/messages';
import { QUALITY_SETTINGS_FILE, qualityEnabled, qualityList, RecordError, recordProblemText, type ProjectDocument } from '@lila-modeler/engine/project';

/** The texts of the engine: the normative ones of RM-10 § 3.3 (`qualityNotRecommended`, `qualityOwnNotes`, `qualityTurningOff`, `qualityHidden`, `qualityFreeText`, `qualityEvidenceAdded`), the names of the states, evidence. */
export const qualityTexts = (locale: Locale) => agentToolMessages(locale);

/** Why something was refused, in the language of the screen; a refusal of the engine without its code. */
export function reason(error: unknown, locale: Locale): string {
  if (error instanceof RecordError) return recordProblemText(error.problem, locale).replace(/^E-REGISTRO: /, '');
  return error instanceof Error ? error.message : String(error);
}

/** The record files of the project, excluded ones included: the `<n>` of RM-10 § 3.3. The numbers of the engine's list, asked as of a repository that is off, which computes nothing else. */
export function recordCount(document: ProjectDocument): number {
  const { quality: _quality, ...off } = document;
  const { counts } = qualityList(off, { drafts: new Map(), versions: new Map() }, { today: '2000-01-01' });
  return counts.audits + counts.findings + counts.actions + counts.unreadable;
}

/**
 * The notice "hidden" of § 3.3, or `null` when there is nothing to say: the switch is on, or there is no record.
 * The app says it once per open of the project: it asks when it opens one, and never again for that one.
 */
export function hiddenNotice(document: ProjectDocument, locale: Locale): string | null {
  const count = qualityEnabled(document) ? 0 : recordCount(document);
  return count === 0 ? null : qualityTexts(locale).qualityHidden(count);
}

/** `records/quality.json` could not be read: the switch cannot be changed (§ 3.2). */
export const switchUnreadable = (document: ProjectDocument): boolean => document.problems?.some((p) => p.file === QUALITY_SETTINGS_FILE) === true;
