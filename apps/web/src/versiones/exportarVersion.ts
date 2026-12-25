/** The process document of a saved version, built from the same parts as `lila export doc --version` (RM-09 §§ 3.2, 8). */
import { parseBpmn, readAnnotations, readTextNotes } from '@lila-modeler/engine/bpmn';
import type { Locale } from '@lila-modeler/engine/messages';
import { buildProcessDocument, toDocx, toHtml, versionOriginLines } from '@lila-modeler/engine/process-document';
import {
  formatVersionOf, processesOf,
  type ProjectDocument, type VersionCard, type VersionContent, type VersionIntegrity,
} from '@lila-modeler/engine/project';

export interface SavedVersion {
  readonly card: VersionCard;
  readonly integrity: VersionIntegrity;
  readonly content: VersionContent;
}

/** What the files of a version are called after: its process as the document titles it. */
export function versionTitle(document: ProjectDocument, card: VersionCard): string {
  const all = processesOf(document);
  const process = all.find((p) => p.id === card.process);
  // A process that is gone is called as the card remembers it.
  return process === undefined ? card.processName || document.name : all.length > 1 ? process.name : document.name;
}

export async function versionDocument(
  document: ProjectDocument,
  { card, integrity, content }: SavedVersion,
  options: { readonly format: 'docx' | 'html'; readonly date: string; readonly locale: Locale; readonly png?: Uint8Array | undefined },
): Promise<Uint8Array | string> {
  const { format, date, locale, png } = options;
  // The frozen scenarios only say which pool of the model is documented (#546).
  const scenarios = Object.values(content.scenarios).flatMap((text) => {
    try {
      const value = JSON.parse(text) as unknown;
      return typeof value === 'object' && value !== null ? [value as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(content.model, { scenarios });
  const annotations = await readAnnotations(content.model).catch(() => ({}));
  const textNotes = await readTextNotes(content.model).catch(() => ({}));
  const made = buildProcessDocument({
    ir, annotations, textNotes, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
    title: versionTitle(document, card), date, locale, origin: versionOriginLines(card, integrity, date, locale),
    ...(png === undefined ? {} : { png }),
    ...(formatVersionOf(document) === 3 ? { catalog: document.catalog ?? [] } : {}),
  });
  return format === 'docx' ? toDocx(made) : toHtml(made);
}
