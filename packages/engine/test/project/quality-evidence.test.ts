/** #1294: a document that is evidence of a quality record is protected (RM-10 § 5.3, `docs/QUALITY_RECORDS.md`). */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, test, vi } from 'vitest';

import { main } from '../../src/cli.js';
import {
  attachFile,
  AttachmentError,
  CatalogError,
  decodeLila,
  deleteCatalogObject,
  detachFile,
  encodeLila,
  evidenceText,
  sha256Hex,
} from '../../src/project/index.js';
import type { ProjectDocument } from '../../src/project/index.js';
import { readProjectFolder } from '../../src/project-fs/index.js';
import { hotelPoolsRepository } from './fixtures/hotel-pools.js';
import { NIGHT_AUDIT, RECONCILIATION } from './fixtures/risk-hotel.js';
import { ACTION_DONE, entryOf, FINDING, PHOTO, qualityHotel, withoutQuality } from './fixtures/quality-hotel.js';

const PDF = strToU8('%PDF-1.4 qa synthetic\n');
const NOTHING = `document/${PHOTO}: nothing was changed.`;
const ONE = 'It is evidence of 1 quality records.';
const LEAVES = 'Its file will leave the project unless another document uses it.';
const OFF = 'Quality records are hidden; they are turned on in the view "Quality records" of the app.';
const PASS = 'To go on, pass dropEvidence (CLI: --drop-evidence).';
const BAD = 'records/quality-action/bad.json';
const CONFLICT = '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n';

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lila-evidence-'));
  dirs.push(dir);
  return dir;
}

/** The fixture with the 22-byte PDF on the document `id`. */
async function attached(document: ProjectDocument = qualityHotel(), id = PHOTO): Promise<{ document: ProjectDocument; entry: string; revision: number }> {
  const revision = document.catalog!.find((o) => o.id === id)!.revision;
  const done = attachFile(document, [], { id, baseRevision: revision, name: 'form.pdf', size: PDF.length, sha256: await sha256Hex(PDF) });
  return { document: done.document, entry: done.entry.file, revision: done.object.revision };
}

/** `document` as an archive with `extra` entries, read back. */
function archived(document: ProjectDocument, extra: Readonly<Record<string, string>>): ProjectDocument {
  const entries = unzipSync(encodeLila(document));
  for (const [name, text] of Object.entries(extra)) entries[name] = strToU8(text);
  return decodeLila(zipSync(entries));
}

const other = async () => ({ name: 'form-v2.pdf', size: 3, sha256: await sha256Hex(strToU8('new')) });

async function refusal(work: () => unknown): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (error instanceof AttachmentError) return error.problem.reason;
    expect(error).toBeInstanceOf(CatalogError);
    expect((error as CatalogError).code).toBe('LILA-CATALOG');
    expect((error as CatalogError).problem.reason).toBe('is-evidence');
    return (error as CatalogError).message;
  }
  return 'done';
}

describe('a document that loaded records name', () => {
  test('is deleted only with dropEvidence, and no record changes', async () => {
    const document = qualityHotel();
    expect(await refusal(() => deleteCatalogObject(document, { id: PHOTO }))).toBe(`${NOTHING} ${ONE} ${PASS}`);
    const done = await deleteCatalogObject(document, { id: PHOTO, dropEvidence: true });
    expect(done.document.catalog!.some((o) => o.id === PHOTO)).toBe(false);
    expect(done.document.qualityRecords).toEqual(document.qualityRecords);
  });

  test('says that its file leaves, and with the switch off that records are hidden; in Spanish too', async () => {
    const { document } = await attached();
    expect(await refusal(() => deleteCatalogObject(document, { id: PHOTO }))).toBe(`${NOTHING} ${ONE} ${LEAVES} ${PASS}`);
    const off: ProjectDocument = { ...document, quality: { formatVersion: 1, enabled: false } };
    expect(await refusal(() => deleteCatalogObject(off, { id: PHOTO }))).toBe(`${NOTHING} ${ONE} ${LEAVES} ${OFF} ${PASS}`);
    expect(
      await deleteCatalogObject(off, { id: PHOTO }).catch((error: CatalogError) => evidenceText(error.problem as never, 'es')),
    ).toBe(
      `document/${PHOTO}: no se cambió nada. Es evidencia de 1 registros de calidad. Su archivo saldrá del proyecto salvo que lo use otro documento. ` +
        'Los registros de calidad están ocultos; se encienden en la vista «Registros de calidad» de la app. Para seguir, pasa dropEvidence (CLI: --drop-evidence).',
    );
  });

  test('is refused after its other uses, whatever happens to them', async () => {
    const document = qualityHotel();
    const request = { id: NIGHT_AUDIT };
    await expect(deleteCatalogObject(document, request)).rejects.toMatchObject({ code: 'LILA-OBJECT-IN-USE' });
    const evidence = `document/${NIGHT_AUDIT}: nothing was changed. ${ONE} ${PASS}`;
    expect(await refusal(() => deleteCatalogObject(document, { ...request, removeReferences: true }))).toBe(evidence);
    expect(await refusal(() => deleteCatalogObject(document, { ...request, replaceWith: PHOTO }))).toBe(evidence);
    for (const choice of [{ removeReferences: true }, { replaceWith: PHOTO }]) {
      const done = await deleteCatalogObject(document, { ...request, ...choice, dropEvidence: true });
      expect(done.document.qualityRecords).toEqual(document.qualityRecords);
      // The control names it no more; the finding still does, unresolved.
      expect(done.document.catalog!.find((o) => o.id === RECONCILIATION)!['evidenceRefs'] ?? []).not.toContain(NIGHT_AUDIT);
      expect(done.document.qualityRecords!.find((r) => r.id === FINDING)!.evidenceRefs).toEqual([NIGHT_AUDIT]);
    }
  });

  test('keeps its file from detach and from other bytes; the same bytes replace nothing', async () => {
    const { document, revision } = await attached();
    const target = { id: PHOTO, baseRevision: revision };
    const text = `${NOTHING} ${ONE} ${LEAVES} ${PASS}`;
    expect(await refusal(() => detachFile(document, target))).toBe(text);
    const next = await other();
    expect(await refusal(() => attachFile(document, [], { ...target, ...next }))).toBe(text);
    expect(detachFile(document, { ...target, dropEvidence: true }).document.qualityRecords).toEqual(document.qualityRecords);
    expect(attachFile(document, [], { ...target, ...next, dropEvidence: true }).document.qualityRecords).toEqual(document.qualityRecords);
    const same = { name: 'form.pdf', size: PDF.length, sha256: await sha256Hex(PDF) };
    expect(await refusal(() => attachFile(document, [], { ...target, ...same }))).toBe('done');
  });

  test('is a document: a role with the same id is deleted as ever', async () => {
    const role = { type: 'role', id: PHOTO, name: 'Photographer', revision: 1 } as const;
    const base = qualityHotel();
    const document = { ...base, catalog: [...base.catalog!, role] };
    expect(await refusal(() => deleteCatalogObject(document, { id: PHOTO, type: 'role' }))).toBe('done');
  });

  test('without a file answers no-attachment to a detach', async () => {
    expect(await refusal(() => detachFile(qualityHotel(), { id: PHOTO, baseRevision: 1 }))).toBe('no-attachment');
  });
});

describe('a record file that could not be read', () => {
  test('keeps every document with a file, and only those, whether or not a record names it', async () => {
    const loose = { type: 'document', id: 'document-l00se0000001', name: 'Loose sheet', revision: 1 } as const;
    const base = qualityHotel();
    const plain = { ...base, catalog: [...base.catalog!, loose] };
    const { document, revision } = await attached(plain, loose.id);
    const read = archived(document, { [BAD]: CONFLICT });
    const text = `document/${loose.id}: nothing was changed. 1 files of quality records could not be read and may name it: ${BAD}. ${LEAVES} ${PASS}`;
    const target = { id: loose.id, baseRevision: revision };
    const next = await other();
    expect(await refusal(() => deleteCatalogObject(read, { id: loose.id }))).toBe(text);
    expect(await refusal(() => detachFile(read, target))).toBe(text);
    expect(await refusal(() => attachFile(read, [], { ...target, ...next }))).toBe(text);
    expect(await refusal(() => deleteCatalogObject(read, { id: loose.id, dropEvidence: true }))).toBe('done');
    expect(await refusal(() => detachFile(read, { ...target, dropEvidence: true }))).toBe('done');
    // Without a file and named by no record: as ever.
    expect(await refusal(() => deleteCatalogObject(archived(plain, { [BAD]: CONFLICT }), { id: loose.id }))).toBe('done');
    // Named by a record and without a file: the files are said too.
    expect(await refusal(() => deleteCatalogObject(archived(plain, { [BAD]: CONFLICT }), { id: PHOTO }))).toBe(
      `${NOTHING} ${ONE} 1 files of quality records could not be read and may name it: ${BAD}. ${PASS}`,
    );
  });

  test('names at most 20 of them', async () => {
    const { document } = await attached();
    const bad = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`records/quality-action/bad-${String(i).padStart(2, '0')}.json`, CONFLICT]));
    const names = Object.keys(bad).slice(0, 20).join(', ');
    expect(await refusal(() => deleteCatalogObject(archived(document, bad), { id: PHOTO }))).toBe(
      `${NOTHING} ${ONE} 25 files of quality records could not be read and may name it: ${names}, and 5 more. ${LEAVES} ${PASS}`,
    );
  });

  test('names them sorted, whatever the order of the problems, with control characters escaped', async () => {
    const { document } = await attached();
    const problems = ['b', 'a\u001b[2J'].map((name) => ({ file: `records/quality-action/${name}.json`, message: 'x' }));
    const text = await refusal(() => deleteCatalogObject({ ...document, problems }, { id: PHOTO }));
    expect(text).toContain('may name it: records/quality-action/a\\u{1b}[2J.json, records/quality-action/b.json.');
  });

  test('is not a loaded record that has another problem', async () => {
    const loose = { type: 'document', id: 'document-l00se0000001', name: 'Loose sheet', revision: 1 } as const;
    const base = qualityHotel();
    const { document } = await attached({ ...base, catalog: [...base.catalog!, loose] }, loose.id);
    const problems = [{ file: entryOf('quality-action', ACTION_DONE), message: 'the name may be wrong.' }];
    expect(await refusal(() => deleteCatalogObject({ ...document, problems }, { id: loose.id }))).toBe('done');
  });

  test('is seen in a project folder, a link and a linked folder included', async () => {
    const { document } = await attached();
    const dir = await temp();
    for (const [name, bytes] of Object.entries(unzipSync(encodeLila(document)))) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), bytes);
    }
    const linked = 'records/quality-finding';
    await rm(join(dir, linked), { recursive: true });
    await symlink(await temp(), join(dir, linked));
    await symlink(join(await temp(), 'gone.json'), join(dir, BAD));
    // The reader of a folder gives its problems beside the document.
    const read = await readProjectFolder(dir);
    const text = await refusal(() => deleteCatalogObject({ ...read.document, problems: read.problems }, { id: PHOTO }));
    expect(text).toContain(`2 files of quality records could not be read and may name it: ${BAD}, ${linked}.`);
  });
});

describe('lila catalog', () => {
  const run = async (...argv: string[]): Promise<{ code: number; out: string; err: string }> => {
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: string) => void out.push(line));
    const error = vi.spyOn(console, 'error').mockImplementation((line: string) => void err.push(line));
    try {
      return { code: await main(['catalog', ...argv]), out: out.join('\n'), err: err.join('\n') };
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  };
  const records = (bytes: Uint8Array): Record<string, string> =>
    Object.fromEntries(Object.entries(unzipSync(bytes)).filter(([name]) => name.startsWith('records/')).map(([name, content]) => [name, strFromU8(content)]));

  test('delete, detach and attach refuse, dry runs too, and go on with --drop-evidence', async () => {
    const dir = await temp();
    const file = join(dir, 'hotel.lila');
    await writeFile(file, encodeLila(qualityHotel()));
    const form = join(dir, 'form.pdf');
    await writeFile(form, PDF);
    const v2 = join(dir, 'form-v2.pdf');
    await writeFile(v2, 'new');
    expect((await run('attach', file, PHOTO, '--file', form, '--base-revision', '1')).code).toBe(0);
    const before = await readFile(file);
    const calls = [
      ['delete', file, PHOTO],
      ['detach', file, PHOTO, '--base-revision', '2'],
      ['attach', file, PHOTO, '--file', v2, '--base-revision', '2'],
    ];
    for (const call of calls) {
      for (const dry of [[], ['--dry-run']]) {
        const refused = await run(...call, ...dry);
        expect(refused.code).toBe(1);
        expect(refused.err).toContain(`${NOTHING} ${ONE} ${LEAVES} ${PASS}`);
        expect(refused.err).not.toContain(ACTION_DONE);
      }
      const spanish = await run(...call, '--locale', 'es');
      expect(spanish.err).toContain(`document/${PHOTO}: no se cambió nada. Es evidencia de 1 registros de calidad.`);
      expect((await run(...call, '--drop-evidence', '--dry-run')).code).toBe(0);
      expect(await readFile(file)).toEqual(before);
    }
    expect((await run('attach', file, PHOTO, '--file', v2, '--base-revision', '2', '--drop-evidence')).code).toBe(0);
    expect((await run('detach', file, PHOTO, '--base-revision', '3', '--drop-evidence')).code).toBe(0);
    expect((await run('delete', file, PHOTO, '--drop-evidence')).code).toBe(0);
    const after = await readFile(file);
    expect(records(after)).toEqual(records(before));
    expect(records(after)[entryOf('quality-action', ACTION_DONE)]).toContain(PHOTO);
  });

  test('a repository without records is as ever', async () => {
    const document = withoutQuality(hotelPoolsRepository());
    expect(await refusal(() => deleteCatalogObject(document, { id: PHOTO }))).toBe('done');
    const { document: withPdf, revision } = await attached(document);
    expect(await refusal(() => detachFile(withPdf, { id: PHOTO, baseRevision: revision }))).toBe('done');
  });
});
