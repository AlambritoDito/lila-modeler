/**
 * Where saved versions use a catalog object (RM-09, ADR-042, `docs/VERSIONS.md` § 3.4). The usage
 * index covers the working drafts only; this is a separate question, asked on demand, and it never
 * refuses a delete. It reads the frozen model of each version and parses only those that can name
 * the id.
 */
import { readCatalogReferences, type CatalogReference } from '../bpmn/annotate.js';
import { expectedTypeOf, relationOf } from './usage.js';
import type { ProjectDocument } from './types.js';
import { readVersion, type ReadVersionFile } from './versions.js';

/** One use inside a version: `relation` as the usage index writes it. */
export interface VersionUse {
  readonly version: string;
  /** The id of the process frozen; it may be gone. */
  readonly process: string;
  readonly element: string;
  readonly relation: string;
}

export interface VersionUses {
  /** By version id, and inside a version in document order. */
  readonly uses: VersionUse[];
  /** The versions whose content could not be read, by id: the object may be used there. */
  readonly unreadable: string[];
}

const CARD_FILE = /^records\/process-version\/([^/]+)\.json$/;

/** `true` when the project has a version, loaded or not: what a card that could not be read holds is one too. */
export function hasVersions(document: ProjectDocument): boolean {
  return (document.versions?.length ?? 0) > 0 || (document.problems ?? []).some(({ file }) => CARD_FILE.test(file));
}

/** @internal `xml` with its numeric character references decoded as the reader does it (`bpmn/moddle.ts`). */
export function decodedCharacterReferences(xml: string): string {
  return xml.replace(/&#(?:(\d+)|x([0-9a-f]+));/gi, (_, decimal: string | undefined, hex: string) => {
    const code = decimal === undefined ? parseInt(hex, 16) : Number(decimal);
    return code > 0xffff && code <= 0x10ffff ? String.fromCodePoint(code) : String.fromCharCode(code);
  });
}

/** `false` only when no reference of `xml` can be `id`: a character reference could spell it. */
function mayName(xml: string, id: string): boolean {
  // Another character could be written as a named entity or be normalized: then every model is parsed.
  if (!/^[\w.-]+$/.test(id) || xml.includes(id)) return true;
  if (!xml.includes('&#')) return false;
  return decodedCharacterReferences(xml).includes(id);
}

/** The ids of the cards that are there and were not loaded, by id. */
export function unreadCards(document: ProjectDocument): string[] {
  const loaded = new Set((document.versions ?? []).map((card) => card.id));
  const ids = (document.problems ?? []).flatMap(({ file }) => CARD_FILE.exec(file)?.[1] ?? []);
  return [...new Set(ids.filter((id) => !loaded.has(id)))].sort();
}

/**
 * Every use of the object `type`/`id` in the frozen models of `document`'s versions. Without `type`,
 * every reference to `id`: what is asked of an id that no object has.
 */
export async function versionUses(document: ProjectDocument, read: ReadVersionFile, object: { type?: string | undefined; id: string }): Promise<VersionUses> {
  const uses: VersionUse[] = [];
  // A card that was not loaded is a version too.
  const unreadable = new Set(unreadCards(document));
  for (const card of document.versions ?? []) {
    let references: CatalogReference[];
    try {
      const { integrity, content } = await readVersion(document, read, card.id);
      if (content === undefined) {
        unreadable.add(card.id);
        continue;
      }
      // A `changed` model is parsed whatever it holds: a damaged one must not pass for one without uses.
      if (integrity === 'ok' && !mayName(content.model, object.id)) continue;
      references = await readCatalogReferences(content.model);
    } catch {
      unreadable.add(card.id);
      continue;
    }
    /** A supplier or customer an element repeats counts once, as in the usage index (RM-06 § 2.4). */
    const parties = new Set<string>();
    for (const reference of references) {
      if (reference.ref !== object.id || (object.type !== undefined && expectedTypeOf(reference) !== object.type)) continue;
      const use = { version: card.id, process: card.process, element: reference.elementId, relation: relationOf(reference) };
      if (reference.kind === 'supplier' || reference.kind === 'customer') {
        const key = JSON.stringify([use.element, use.relation]);
        if (parties.has(key)) continue;
        parties.add(key);
      }
      uses.push(use);
    }
  }
  return { uses, unreadable: [...unreadable].sort() };
}
