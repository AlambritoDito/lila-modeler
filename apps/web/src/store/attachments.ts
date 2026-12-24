/**
 * What a browser save does with the attachments (RM-04 § 4.3, § 9.1, § 14.2; #940), as
 * `writeLilaFile` does it on disk (`settleArchive`, `project-fs/lilaFile.ts`). Pure: it changes
 * neither the kept entries nor the held bytes it is given, so a save that fails leaves both alone.
 */
import {
  attachmentOf,
  catalogTextOf,
  isAttachmentEntry,
  referredEntries,
  settleAttachments,
  sha256Hex,
  withAttachments,
  type LilaPreserved,
  type ProjectDocument,
  type UnloadedCatalogFile,
} from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';

interface Measured { readonly sha256: string; readonly size: number }

/** Whether `found` are the bytes `entry` is named after. */
const matches = (entry: string, found: Measured): boolean => entry.startsWith(`attachments/${found.sha256}`);

/** `crypto.subtle` needs a secure context: elsewhere nothing can be staged, and a copy is written unverified. */
const canHash = (): boolean => globalThis.crypto?.subtle !== undefined;

/** The bytes `preserved` keeps as `entry`: an own property, since an entry may be called `constructor`. */
export function keptBytes(preserved: LilaPreserved | undefined, entry: string): Uint8Array | undefined {
  return preserved !== undefined && Object.hasOwn(preserved.entries, entry) ? preserved.entries[entry] : undefined;
}

export interface Settled {
  /** What the save writes beside the document: `kept` itself when nothing changes. */
  readonly preserved: LilaPreserved | undefined;
  /** The entries taken out, with the bytes that leave the file: what an undo needs. */
  readonly removed: ReadonlyMap<string, Uint8Array>;
  readonly report: WriteReport;
}

/**
 * `kept` with the entries of `held` that `document` refers to and, in a save in place, without those
 * § 4.3 lets go. `baseline`: the document as last read from or written to the file the save is made
 * to; `null` for a copy, which removes nothing. `damaged`: the kept entries that did not match their
 * CRC-32, whose text decides nothing.
 */
export async function settleSave(
  document: ProjectDocument,
  kept: LilaPreserved | undefined,
  { held, baseline, damaged }: {
    readonly held: ReadonlyMap<string, Uint8Array>;
    readonly baseline: ProjectDocument | null;
    readonly damaged: { has(entry: string): boolean };
  },
): Promise<Settled> {
  const referred = referredEntries(document.catalog ?? []);
  const measured = new Map<string, Measured>();
  const measure = async (bytes: Uint8Array): Promise<Measured> => ({ sha256: await sha256Hex(bytes), size: bytes.length });

  const put = new Map<string, Uint8Array>();
  for (const [entry, bytes] of held) {
    if (!referred(entry)) continue;
    const carried = keptBytes(kept, entry);
    if (carried === bytes) continue;
    // Right bytes in the file are never replaced; wrong ones only by right ones.
    const found = carried === undefined ? undefined : await measure(carried);
    if (found !== undefined) measured.set(entry, found);
    if (found !== undefined && matches(entry, found)) continue;
    const next = await measure(bytes);
    if (found !== undefined && !matches(entry, next)) continue;
    put.set(entry, bytes);
    measured.set(entry, next);
  }

  let remove: readonly string[] = [];
  if (baseline !== null && kept !== undefined) {
    const listed = Object.keys(kept.entries).map((file) => ({ file, size: kept.entries[file]!.length }));
    const decide = (unloaded: readonly UnloadedCatalogFile[]): readonly string[] => settleAttachments(baseline, document, listed, unloaded).remove;
    // The kept catalog files are read only when something may be removed.
    if (decide([]).length > 0) {
      remove = decide(Object.keys(kept.entries)
        .filter((file) => file.startsWith('catalog/') && file.toLowerCase().endsWith('.json'))
        .map((file) => ({ file, text: damaged.has(file) ? null : catalogTextOf(kept.entries[file]!) })));
    }
  }

  const preserved = put.size === 0 && remove.length === 0 ? kept
    : withAttachments(document, kept ?? { entries: {}, objects: {}, slugs: [] }, { staged: put, remove });
  const names = Object.keys(preserved?.entries ?? {}).filter(isAttachmentEntry);
  if (baseline === null && canHash()) {
    // A copy verifies what a document refers to (§ 9.1): a mismatch is copied as found and reported.
    for (const entry of names) if (!measured.has(entry) && referred(entry)) measured.set(entry, await measure(preserved!.entries[entry]!));
  }

  const wrong = new Set([...measured].filter(([entry, found]) => !matches(entry, found)).map(([entry]) => entry));
  const missing = new Set<string>();
  for (const object of document.catalog ?? []) {
    const ref = attachmentOf(object);
    if (ref === null) continue;
    if (keptBytes(preserved, ref.file) === undefined) missing.add(ref.file);
    else if ((measured.get(ref.file)?.size ?? ref.size) !== ref.size) wrong.add(ref.file);
  }
  return {
    preserved,
    removed: new Map(remove.map((entry) => [entry, kept!.entries[entry]!])),
    report: {
      attachmentsWritten: (baseline === null ? names : [...put.keys()]).sort(),
      attachmentsRemoved: [...remove].sort(),
      attachmentsNotIncluded: [...missing].sort(),
      attachmentsDamaged: [...wrong].sort(),
    },
  };
}
