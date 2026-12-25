/**
 * What a save says about the attached files it could not write right (RM-04 § 5.2, § 14.2; #948): the
 * report of any `ProjectSessionStore` names entries, by hash; the user knows files and documents.
 */
import { attachmentOf, type ProjectDocument } from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import { strings } from './i18n';

const LISTED = 10;
// The characters of § 2.3 that a name of a received repository may hold: never shown (§ 16).
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const shown = (name: string): string => JSON.stringify(name.replace(UNSAFE, ''));
const list = (items: readonly string[]): string =>
  `${items.slice(0, LISTED).join(', ')}${items.length > LISTED ? ` ${strings().app.faltantesMas(items.length - LISTED)}` : ''}`;

/** An entry as the user knows it, `"file" ("document", …)`; `null` when no document of `document` names it. */
export function attachmentNames(document: Pick<ProjectDocument, 'catalog'>): (entry: string) => string | null {
  const users = new Map<string, { readonly name: string; readonly documents: string[] }>();
  for (const object of document.catalog ?? []) {
    const ref = attachmentOf(object);
    if (ref === null) continue;
    const user = users.get(ref.file) ?? { name: ref.name, documents: [] };
    user.documents.push(shown(object.name));
    users.set(ref.file, user);
  }
  return (entry) => {
    const user = users.get(entry);
    return user === undefined ? null : `${shown(user.name)} (${list(user.documents)})`;
  };
}

/**
 * One per session: `(document, report)` is the notice of that save, or `null`. Each file is said once,
 * not on every save of a repository that lacks it, and again only if it was right in between.
 */
export function createAttachmentNotice(): (document: ProjectDocument, report: WriteReport) => string | null {
  /** What the last report of each project named, by project id. */
  const told = new Map<string, ReadonlySet<string>>();
  return (document, { attachmentsNotIncluded, attachmentsDamaged, attachmentsWritten }) => {
    const before = told.get(document.id);
    const now = new Set([...attachmentsNotIncluded.map((entry) => `missing ${entry}`), ...attachmentsDamaged.map((entry) => `damaged ${entry}`)]);
    // A save measures only what it copies: one that does not name a damaged file has not found it right.
    const written = new Set(attachmentsWritten.map((entry) => `damaged ${entry}`));
    for (const said of before ?? []) if (said.startsWith('damaged ') && !written.has(said)) now.add(said);
    told.set(document.id, now);
    if (attachmentsNotIncluded.length + attachmentsDamaged.length === 0) return null;
    const nameOf = attachmentNames(document);
    // An entry that no document names is nobody's file: not said.
    const say = (kind: string, entries: readonly string[]): string[] => entries.flatMap((entry) => {
      const name = nameOf(entry);
      return name === null || before?.has(`${kind} ${entry}`) === true ? [] : [name];
    });
    const [missing, damaged] = [say('missing', attachmentsNotIncluded), say('damaged', attachmentsDamaged)];
    const S = strings().app;
    return [
      ...(missing.length > 0 ? [S.adjuntosNoIncluidos(list(missing))] : []),
      ...(damaged.length > 0 ? [S.adjuntosDanados(list(damaged))] : []),
    ].join(' ') || null;
  };
}
