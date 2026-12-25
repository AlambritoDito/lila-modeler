/** What several screens of quality records share: the engine's texts and the words of a refusal. */
import { agentToolMessages, type Locale } from '@lila-modeler/engine/messages';
import { RecordError, recordProblemText } from '@lila-modeler/engine/project';

/** The texts of the engine: the normative ones of RM-10 § 3.3 (`qualityNotRecommended`, `qualityOwnNotes`, `qualityTurningOff`, `qualityHidden`, `qualityFreeText`, `qualityEvidenceAdded`), the names of the states, evidence. */
export const qualityTexts = (locale: Locale) => agentToolMessages(locale);

/** Why something was refused, in the language of the screen; a refusal of the engine without its code. */
export function reason(error: unknown, locale: Locale): string {
  if (error instanceof RecordError) return recordProblemText(error.problem, locale).replace(/^E-REGISTRO: /, '');
  return error instanceof Error ? error.message : String(error);
}
