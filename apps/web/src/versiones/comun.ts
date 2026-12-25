/** What several screens of versions share: the engine's texts, the words of a refusal, dates and sizes. */
import { messages, type Locale } from '@lila-modeler/engine/messages';
import { VersionError } from '@lila-modeler/engine/project';

/** The normative texts of RM-09 (§§ 4.1, 4.4, 8 and 9). */
export const versionTexts = (locale: Locale) => messages(locale).versions;

/** Why something was refused, in the language of the screen; a refusal of the engine without its code. */
export function reason(error: unknown, locale: Locale): string {
  if (error instanceof VersionError) return error.textIn(locale).replace(/^E-VERSION: /, '');
  return error instanceof Error ? error.message : String(error);
}

/** `6,653 bytes`, exact: the figures of a version are small, and are compared with those of the CLI. */
export const bytes = (count: number, locale: Locale): string => `${count.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US')} bytes`;
