import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseBpmn, readAnnotations } from '@lila-modeler/engine/bpmn';
import { buildProcessDocument, buildRoleReport, toDocx, toHtml } from '@lila-modeler/engine/process-document';
import {
  copyLilaEntries,
  decodeLilaArchive,
  encodeLila,
  processesOf,
  raciView,
  roleAssignments,
  updateCatalogObject,
  versionFileReader,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { copyLilaProject, lilaQualityExport } from '@lila-modeler/engine/project-fs';
import { buildRepositoryManual } from '@lila-modeler/engine/repository-manual';
import { buildRiskReport } from '@lila-modeler/engine/risk-report';
import { PHOTO, QUALITY_FILES, SWITCH_ENTRY } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { NIGHT_AUDIT } from '../../../../packages/engine/test/project/fixtures/risk-hotel';
import { copyWithoutRecords, exportWorkbook, holdsQualityData } from './copy';
import { BAD, copyFixture, MAP_ENTRY, PHOTO_ENTRY } from './fixture-copy';
import { TODAY } from './fixture';
import { accionesPaleta, menuArchivo, type EstadoPaleta } from '../comandos';
import { en } from '../strings.en';

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'lila-web-copy-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

let files = 0;
async function onDisk(bytes: Uint8Array): Promise<string> {
  const file = join(dir, `hotel-${++files}.lila`);
  await writeFile(file, bytes);
  return file;
}
const names = (bytes: Uint8Array): string[] => Object.keys(unzipSync(bytes)).sort();

/** The project and what it keeps, as the app holds them after opening `bytes`. */
const open = (bytes: Uint8Array) => decodeLilaArchive(bytes);

const orphan = 'attachments/' + 'a'.repeat(64) + '.pdf';
const CASES: readonly (readonly [string, Readonly<Record<string, Uint8Array | null>>])[] = [
  ['the fixture', {}],
  ['the switch off', { [SWITCH_ENTRY]: strToU8('{"formatVersion":1,"enabled":false}\n') }],
  ['a broken map', { [MAP_ENTRY]: strToU8('not json') }],
  ['an attached file no document refers to', { [orphan]: strToU8('orphan') }],
];

describe('the copy without quality records (#1309)', () => {
  describe.each(CASES)('of %s', (_name, changes) => {
    it.each([false, true])('is, byte for byte, the one of the command (box %s)', async (withoutEvidence) => {
      const { bytes } = await copyFixture(changes);
      const file = await onDisk(bytes);
      const out = join(dir, `out-${files}-${withoutEvidence}.lila`);
      const answer = await copyLilaProject({ file, out, withoutRecords: true, withoutEvidence });
      const { document, preserved } = open(bytes);
      const made = await copyWithoutRecords(document, preserved, { withoutEvidence });

      expect(Buffer.from(made.bytes).equals(await readFile(out))).toBe(true);
      expect(made.recordsLeftOut).toBe(answer.recordsLeftOut);
      expect(made.evidence.only).toEqual(answer.evidenceOnly ?? []);
      expect(made.evidence.kept).toEqual(answer.evidenceKept ?? []);
      expect(made.evidence.unreadable).toEqual(answer.recordsUnreadable ?? []);
      expect(made.unreferencedAttachments).toBe(answer.unreferencedAttachments ?? 0);
      expect(names(made.bytes).filter((n) => /^records\/(quality[.-])/i.test(n))).toEqual([]);
      expect(open(made.bytes).document.quality).toBeUndefined();
      expect(await readFile(file)).toEqual(Buffer.from(bytes));
    });
  });

  it('lists the photo as only evidence and the night audit as evidence that stays; the box takes the photo and its file', async () => {
    const { bytes, pdfEntry } = await copyFixture();
    const { document, preserved } = open(bytes);
    const stays = await copyWithoutRecords(document, preserved);
    expect(stays.evidence.only.map((id) => stays.names.get(id))).toEqual(['Photo of the check-in form']);
    expect(stays.evidence.kept.map(({ id }) => stays.names.get(id))).toEqual(['Night audit report']);
    expect(stays.evidence.unreadable).toEqual([BAD]);
    expect(Object.keys(stays.entries)).toEqual(expect.arrayContaining([PHOTO_ENTRY, pdfEntry, 'records/other.txt', MAP_ENTRY]));
    const gone = await copyWithoutRecords(document, preserved, { withoutEvidence: true });
    expect(names(stays.bytes).filter((n) => !names(gone.bytes).includes(n))).toEqual([pdfEntry, PHOTO_ENTRY].sort());
  });

  it('with a broken map both documents are evidence that stays', async () => {
    const { bytes } = await copyFixture({ [MAP_ENTRY]: strToU8('not json') });
    const { document, preserved } = open(bytes);
    const made = await copyWithoutRecords(document, preserved, { withoutEvidence: true });
    expect(made.evidence.only).toEqual([]);
    expect(made.evidence.kept.map(({ id }) => id)).toEqual([PHOTO, NIGHT_AUDIT]);
  });

  it('has the unsaved catalog changes and leaves the open project and what it keeps as they were', async () => {
    const { bytes } = await copyFixture();
    const { document, preserved } = open(bytes);
    const night = document.catalog!.find((o) => o.id === NIGHT_AUDIT)!;
    const changed = updateCatalogObject(document, { id: NIGHT_AUDIT, baseRevision: night.revision, name: 'Not saved yet' }).document;
    const before = structuredClone(changed);
    const kept = Object.entries(preserved.entries).map(([name, data]) => [name, data.slice()]);
    const made = await copyWithoutRecords(changed, preserved, { withoutEvidence: true });
    expect(open(made.bytes).document.catalog!.find((o) => o.id === NIGHT_AUDIT)!.name).toBe('Not saved yet');
    expect(changed).toEqual(before);
    expect(Object.entries(preserved.entries)).toEqual(kept);
  });

  it('any other copy keeps the four names byte for byte', async () => {
    const { bytes } = await copyFixture();
    const source = unzipSync(bytes);
    const copy = copyLilaEntries(bytes, { withoutAttachments: true });
    const quality = Object.keys(source).filter((n) => /^records\/quality[.-]/i.test(n));
    expect(quality.length).toBeGreaterThan(8);
    for (const name of quality) expect(copy.entries[name], name).toEqual(source[name]);
  });
});

/** `document` without its switch and records; the same catalog. */
const withoutRecords = ({ quality: _quality, qualityRecords: _records, ...document }: ProjectDocument): ProjectDocument => document;

describe('the condition of the command', () => {
  const none = async (): Promise<ProjectDocument> => withoutRecords(open((await copyFixture()).bytes).document);

  it('is off with none of the four names', async () => {
    const changes = Object.fromEntries(
      [...Object.keys(QUALITY_FILES), 'records/quality-audit/sub/x.txt', 'records/Quality-Audit/x.json', BAD].map((name) => [name, null]),
    );
    const { bytes } = await copyFixture(changes);
    const { document, preserved } = open(bytes);
    expect(holdsQualityData(document, preserved)).toBe(false);
  });

  it.each(['records/quality.json', 'records/quality-audit/x.json', 'records/Quality-Finding/notes.txt', 'records/quality-action/sub/y'])(
    'is on with %s alone',
    async (name) => {
      const document = { ...(await none()), problems: [] };
      expect(holdsQualityData(document)).toBe(false);
      expect(holdsQualityData(document, { entries: { [name]: strToU8('{') }, objects: {}, slugs: [] })).toBe(true);
      // What opening could not read says it too, without the kept entries (the desktop's renderer).
      expect(holdsQualityData({ ...document, problems: [{ file: name, message: 'x' }] })).toBe(true);
    },
  );

  it('is on with the switch off, or with a record', async () => {
    const document = { ...(await none()), problems: [] };
    expect(holdsQualityData({ ...document, quality: { formatVersion: 1, enabled: false } })).toBe(true);
    expect(holdsQualityData(open((await copyFixture()).bytes).document)).toBe(true);
  });
});

describe('the workbook of the app', () => {
  it.each(['en', 'es'] as const)('is the one of `lila quality export` (%s)', async (locale) => {
    const { bytes } = await copyFixture();
    const command = await lilaQualityExport({ file: await onDisk(bytes), today: TODAY, locale });
    const { document, preserved } = open(bytes);
    const made = await exportWorkbook(document, versionFileReader(preserved), TODAY, locale);
    expect(Buffer.from(made.data).equals(command.data)).toBe(true);
  });

  it('is refused while off', async () => {
    const { bytes } = await copyFixture({ [SWITCH_ENTRY]: strToU8('{"formatVersion":1,"enabled":false}\n') });
    const { document, preserved } = open(bytes);
    await expect(exportWorkbook(document, versionFileReader(preserved), TODAY, 'en')).rejects.toThrow('turned off');
  });
});

describe('documents and reports are the same with and without records', () => {
  it('process document, role report, risk report and manual', async () => {
    const { document } = open((await copyFixture()).bytes);
    const bare = withoutRecords(document);
    expect(document.qualityRecords!.length).toBeGreaterThan(0);

    const outputs = async (d: ProjectDocument): Promise<(string | Uint8Array)[]> => {
      // As `App.tsx` builds it: the canvas model and the catalog.
      const { xml } = processesOf(d)[0]!.model;
      const [{ ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types }, annotations] = await Promise.all([parseBpmn(xml), readAnnotations(xml)]);
      const process = buildProcessDocument({ ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: d.name, date: TODAY, locale: 'en', png: new Uint8Array(), charts: [], catalog: d.catalog ?? [] });
      // As `RaciView.tsx` builds it.
      const view = await raciView(d, { locale: 'en' });
      const role = d.catalog!.find((o) => o.type === 'role')!;
      const report = buildRoleReport({ role, assignments: roleAssignments(view, role.id), date: TODAY, locale: 'en', catalog: d.catalog ?? [] });
      // The app exports neither of these two yet; the engine's, which it would call.
      const risk = await buildRiskReport(d, { date: TODAY, locale: 'en' });
      const manual = await buildRepositoryManual(d, { date: TODAY, locale: 'en', format: 'html', rasterize: async () => new Uint8Array() });
      return [toHtml(process), toDocx(process), toHtml(report), toDocx(report), JSON.stringify(risk), JSON.stringify(manual)];
    };
    expect(await outputs(document)).toEqual(await outputs(bare));
  });
});

describe('the command of the copy (#1309)', () => {
  const state: EstadoPaleta = { escritorio: false, ioBusy: false, hayModelador: true, suelto: false, bpmnEnLienzo: true, hayDeshacerCatalogo: false,
    datosDeCalidad: true, hayListaDeMapas: false, hayMapas: false, bpmnFilesEnabled: true, corriendo: false, comparando: false, enResultados: false, hayReplay: false, puedeAlinear: () => false };
  const offered = (e: EstadoPaleta) => [
    menuArchivo(en, e).some((row) => typeof row !== 'string' && row.id === 'copiaSinRegistros'),
    accionesPaleta(en, e).some((row) => typeof row !== 'string' && 'id' in row && row.id === 'copiaSinRegistros'),
  ];

  it('is in the File menu and ⌘K of the browser only, for a project that holds records', () => {
    expect(offered(state)).toEqual([true, true]);
    expect(offered({ ...state, escritorio: true })).toEqual([false, false]);
    expect(offered({ ...state, datosDeCalidad: false })).toEqual([false, false]);
    expect(offered({ ...state, suelto: true })).toEqual([false, false]);
  });
});
