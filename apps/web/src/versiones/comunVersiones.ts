/** What the list and the forms of versions work out from the document (#1235). */
import { readAnnotations } from '@lila-modeler/engine/bpmn';
import { messages, type Locale } from '@lila-modeler/engine/messages';
import {
  isExpired, versionCardText, versionsOf, VersionError,
  type ProcessDocument, type ProjectDocument, type VersionCard, type VersionState,
} from '@lila-modeler/engine/project';
import { versionTexts } from './comun';

/** § 4.2. The engine does not export its table; a test holds the two together. */
export const TRANSITIONS: Readonly<Record<VersionState, readonly VersionState[]>> = {
  draft: ['in-review', 'released', 'archived'],
  'in-review': ['draft', 'released', 'archived'],
  released: ['archived'],
  archived: ['draft'],
};

/** A process of a version 1 project has no id, and no versions: `versionsOf` without one would answer all. */
export const versionsOfProcess = (document: ProjectDocument, id: string | undefined): VersionCard[] =>
  (id === undefined ? [] : versionsOf(document, id));

/** The name proposed for a new version (§ 3.1). */
export async function defaultName(document: ProjectDocument, process: ProcessDocument, locale: Locale): Promise<string> {
  const versions = versionsOfProcess(document, process.id);
  // A model that cannot be read has no tag to offer.
  const annotations = await readAnnotations(process.model.xml).catch(() => ({}) as Awaited<ReturnType<typeof readAnnotations>>);
  const tag = (Object.hasOwn(annotations, process.model.id) ? annotations[process.model.id]!.versionTag : undefined)?.trim() ?? '';
  if (tag !== '' && [...tag].length <= 120 && !/\p{Cc}/u.test(tag) && !versions.some((card) => card.name === tag)) return tag;
  return `${locale === 'es' ? 'Versión' : 'Version'} ${versions.length + 1}`;
}

/** What a saved version takes: its frozen files and its card. */
export const sizeOf = (card: VersionCard): number =>
  card.files.reduce((sum, file) => sum + file.size, new TextEncoder().encode(versionCardText(card)).length);

/** The expiry notice for the header of a process: that of its released version, when there is exactly one (§ 4.3). */
export function expiredNotice(document: ProjectDocument, process: string | undefined, today: string, locale: Locale): string | null {
  const released = versionsOfProcess(document, process).filter((card) => card.state === 'released');
  const [card] = released;
  return released.length === 1 && isExpired(card!, today) ? versionTexts(locale).expired(card!.validUntil!) : null;
}

/** `W-VERSION-LIBERADAS`, for a process with more than one released version among `cards`. */
export function releasedWarning(cards: readonly VersionCard[], name: string, locale: Locale): string | null {
  const ids = cards.filter((card) => card.state === 'released').map((card) => card.id).sort();
  return ids.length < 2 ? null : messages(locale).codes['W-VERSION-LIBERADAS'](ids.length, name, ids.join(', '));
}

/** The field a refusal is about, to say it beside it. */
export const fieldOf = (error: unknown): string | undefined =>
  (error instanceof VersionError && error.reason === 'invalid' ? String((error.params as readonly unknown[])[0]) : undefined);

/** Scenario entry names as they are said. */
export const scenarioNames = (files: readonly string[]): string => files.map((file) => file.replace(/\.scenario\.json$/, '')).join(', ');
