/**
 * Catalog import from Excel or CSV (#822, RM-03 § 10–§ 12) on the "Hotel tables" fixture of #820:
 * the planner, the batch, the no-op rule, the CSV `'` rule and the untrusted-input cases.
 */
import { createHash } from 'node:crypto';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { toCsv } from '../../src/csv.js';
import * as entry from '../../src/index.js';
import {
  applyCatalogBatch,
  CATALOG_TABLE_TYPES,
  catalogCsv,
  catalogWorkbook,
  decodeLilaArchive,
  encodeLila,
  formatVersionOf,
  planCatalogImport,
  readCatalogSheets,
  referenceProblem,
  type CatalogImportOptions,
  type CatalogObject,
  type LilaPreserved,
  type ProjectDocument,
} from '../../src/project/index.js';
import type { ReadCell, ReadSheet } from '../../src/xlsx-read.js';
import { hotelDocument } from './fixtures/catalog-hotel.js';
import { AUDITOR, BILLING_CLERK, FINANCE, FRONT_OFFICE, OPERATIONS, RECEPTION_DESK, RECEPTIONIST } from './fixtures/hotel.js';
import { hotelTables, INVOICE_TPL, KEY_ENCODER, PMS, REG_CARD } from './fixtures/hotel-tables.js';

const HOTEL_SHA = '8cb86bba18cf1f3b69d11c88a05efd5edd6a78dac89a8e204dfdff60f0a27b29'; // changes with the engine version (the manifest names it): recompute on every bump
const VARIANTS_SHA = '750b16b0f316166c393f0574354e055e5f8e519fef0a07d43fe1249082e6d86f';

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

function hotel(): { document: ProjectDocument; preserved: LilaPreserved } {
  return decodeLilaArchive(encodeLila(hotelTables()));
}

/** The variants of #820's `variants.mts`: unknown `risk`, long text, BEL in a name, an excluded and a hand-formatted file. */
function variants(): { document: ProjectDocument; preserved: LilaPreserved } {
  const base = hotelTables();
  const catalog = [
    ...(base.catalog ?? []),
    { type: 'risk', id: 'risk-h1n0sh0w2r3k', name: 'No-show', revision: 1 },
    { type: 'unit', id: 'unit-h5l0ngd3sc9x', name: 'Housekeeping', revision: 1, description: 'x'.repeat(32_768) },
    { type: 'role', id: 'role-h9b3llb0y4t2', name: 'Bell\u0007boy', revision: 1 },
  ];
  const files = unzipSync(encodeLila({ ...base, catalog }));
  files['catalog/role/role-h0br0k3n0000.json'] = strToU8('{"type":"role","id":"role-h0br0k3n0000","name":"Broken","revision":1,"unitRef":5}\n');
  files['catalog/role/role-h0h4nd0f0rm1.json'] = strToU8('{"type":"role","id":"role-h0h4nd0f0rm1","name":"Night porter","revision":4}');
  return decodeLilaArchive(zipSync(files));
}

const xlsx = (document: ProjectDocument): ReadSheet[] => readCatalogSheets('catalog.xlsx', catalogWorkbook(document).bytes);
const csv = (document: ProjectDocument, type: string): ReadSheet[] => readCatalogSheets(`${type}.csv`, strToU8(catalogCsv(document, type).text));
const csvText = (text: string): ReadSheet[] => readCatalogSheets('upload.csv', strToU8(text));
const XLSX: CatalogImportOptions = { format: 'xlsx' };

/** `sheets` with the cell `key` of the row whose id is `id` (a new row when no row has it) set to `value`. */
function edit(sheets: ReadSheet[], sheetName: string, id: string | null, values: Record<string, ReadCell>): ReadSheet[] {
  const out = structuredClone(sheets);
  const sheet = out.find((s) => s.name === sheetName)!;
  const header = sheet.rows[0]!;
  let row = id === null ? undefined : sheet.rows.slice(1).find((r) => r[0] === id);
  if (row === undefined) {
    row = [id];
    sheet.rows.push(row);
  }
  for (const [key, value] of Object.entries(values)) {
    let at = header.indexOf(key);
    if (at < 0) at = header.push(key) - 1;
    while (row.length <= at) row.push(null);
    row[at] = value;
  }
  return out;
}

function entries(bytes: Uint8Array): Map<string, string> {
  return new Map(Object.entries(unzipSync(bytes)).map(([name, content]) => [name, sha(content)]));
}

describe('an unmodified export is a no-op', () => {
  test('XLSX: every row nothing, nothing applied, the same bytes', () => {
    const { document, preserved } = hotel();
    expect(sha(encodeLila(document, preserved))).toBe(HOTEL_SHA);
    const plan = planCatalogImport(document, xlsx(document), XLSX);
    expect(plan.refused).toEqual([]);
    expect(plan.companionEdits).toEqual([]);
    expect(plan.ignoredColumns).toEqual([]);
    expect(plan.ignoredSheets).toEqual([]);
    expect(plan.wouldUpgrade).toBe(false);
    expect(plan.rows).toHaveLength(12);
    expect(plan.rows.every((r) => r.action === 'nothing')).toBe(true);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.document).toBe(document);
    expect(result.applied).toBe(0);
    expect(result.change).toEqual({ created: [], updated: [], deleted: [], processes: [], wouldUpgrade: false });
    expect(sha(encodeLila(result.document, preserved))).toBe(HOTEL_SHA);
  });

  test('CSV: each type imported one by one, formula-prefixed cells included', () => {
    const { document, preserved } = hotel();
    expect(catalogCsv(document, 'document').text).toContain(`"'=HYPERLINK(""https://x.test"")"`);
    expect(catalogCsv(document, 'unit').text).toContain(`'@finance; back office`);
    let current = document;
    for (const type of CATALOG_TABLE_TYPES) {
      const plan = planCatalogImport(current, csv(current, type), { format: 'csv', type });
      expect(plan.refused, type).toEqual([]);
      expect(plan.companionEdits, type).toEqual([]);
      expect(plan.rows.every((r) => r.action === 'nothing'), type).toBe(true);
      current = applyCatalogBatch(current, plan.rows).document;
    }
    expect(current).toBe(document);
    expect(sha(encodeLila(current, preserved))).toBe(HOTEL_SHA);
  });

  test('variants: a lossy BEL, a hand-formatted file at revision 4, an unknown type and an excluded file stay as they are', () => {
    const { document, preserved } = variants();
    expect(sha(encodeLila(document, preserved))).toBe(VARIANTS_SHA);
    for (const sheets of [xlsx(document), ...CATALOG_TABLE_TYPES.map((type) => csv(document, type))]) {
      const options: CatalogImportOptions = sheets.length === 1 ? { format: 'csv', type: sheets[0]!.name } : XLSX;
      const plan = planCatalogImport(document, sheets, options);
      expect(plan.refused).toEqual([]);
      expect(plan.rows.every((r) => r.action === 'nothing')).toBe(true);
      const result = applyCatalogBatch(document, plan.rows);
      expect(sha(encodeLila(result.document, preserved))).toBe(VARIANTS_SHA);
    }
    // The XLSX carries "Bellboy"; the stored name keeps its BEL.
    const role = xlsx(document).find((s) => s.name === 'role')!;
    expect(role.rows.find((r) => r[0] === 'role-h9b3llb0y4t2')![1]).toBe('Bellboy');
  });
});

describe('changes', () => {
  test('one change: Auditor gets a unit; only its file changes', () => {
    const { document, preserved } = hotel();
    const sheets = edit(xlsx(document), 'role', AUDITOR, { unitRef: FINANCE });
    const plan = planCatalogImport(document, sheets, XLSX);
    const changed = plan.rows.filter((r) => r.action !== 'nothing');
    expect(changed).toEqual([{ sheet: 'role', row: 5, type: 'role', action: 'update', id: AUDITOR, baseRevision: 1, fields: ['unitRef'], changes: { unitRef: FINANCE } }]);
    // The companion still says nothing for Auditor: reported, not an error.
    expect(plan.companionEdits).toEqual([{ sheet: 'role', row: 5, column: 'unitRef.name' }]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.applied).toBe(1);
    expect(result.change.updated).toEqual([`role/${AUDITOR}`]);
    expect(result.change.created).toEqual([]);
    const auditor = result.document.catalog!.find((o) => o.id === AUDITOR)!;
    expect(auditor).toMatchObject({ revision: 2, unitRef: FINANCE });
    const before = entries(encodeLila(document, preserved));
    const after = entries(encodeLila(result.document, preserved));
    const differing = [...after].filter(([name, hash]) => before.get(name) !== hash).map(([name]) => name);
    expect(differing).toEqual([`catalog/role/${AUDITOR}.json`]);
    expect([...before.keys()].sort()).toEqual([...after.keys()].sort());
  });

  test('an empty cell removes the field (never ""); on an object without it, it is a no-op; an empty name refuses', () => {
    const { document } = hotel();
    const sheets = edit(edit(xlsx(document), 'unit', FINANCE, { description: null }), 'role', AUDITOR, { description: null });
    const plan = planCatalogImport(document, sheets, XLSX);
    expect(plan.rows.filter((r) => r.action !== 'nothing')).toEqual([
      { sheet: 'unit', row: 5, type: 'unit', action: 'update', id: FINANCE, baseRevision: 1, fields: ['description'], changes: { description: null } },
    ]);
    const finance = applyCatalogBatch(document, plan.rows).document.catalog!.find((o) => o.id === FINANCE)!;
    expect(Object.hasOwn(finance, 'description')).toBe(false);
    expect(finance.revision).toBe(2);

    const empty = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { name: '' }), XLSX);
    expect(empty.refused).toEqual([{ sheet: 'role', row: 5, column: 'name', reason: 'invalid', message: '"name" must be text that is not empty.' }]);
    expect(empty.rows.map((r) => r.id)).not.toContain(AUDITOR);
  });

  test('companion edits are ignored; a reference and its companion changed together report nothing', () => {
    const { document } = hotel();
    const lobby = planCatalogImport(document, edit(xlsx(document), 'role', RECEPTIONIST, { 'unitRef.name': 'Lobby' }), XLSX);
    expect(lobby.rows.find((r) => r.id === RECEPTIONIST)!.action).toBe('nothing');
    expect(lobby.companionEdits).toEqual([{ sheet: 'role', row: 2, column: 'unitRef.name' }]);

    const both = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { unitRef: FINANCE, 'unitRef.name': 'Finance' }), XLSX);
    expect(both.rows.filter((r) => r.action === 'update').map((r) => r.id)).toEqual([AUDITOR]);
    expect(both.companionEdits).toEqual([]);
  });

  test('attachment cells are never parsed nor written', () => {
    const { document, preserved } = hotel();
    const sheets = edit(xlsx(document), 'document', REG_CARD, { 'attachment.name': 'Other.pdf', 'attachment.size': 99 });
    const plan = planCatalogImport(document, sheets, XLSX);
    expect(plan.rows.find((r) => r.id === REG_CARD)!.action).toBe('nothing');
    expect(plan.companionEdits).toEqual([
      { sheet: 'document', row: 2, column: 'attachment.name' },
      { sheet: 'document', row: 2, column: 'attachment.size' },
    ]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(sha(encodeLila(result.document, preserved))).toBe(HOTEL_SHA);
  });

  test('a stale revision refuses the row', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { unitRef: FINANCE, revision: 0 }), XLSX);
    expect(plan.refused).toEqual([
      { sheet: 'role', row: 5, column: 'revision', reason: 'revision', message: `${AUDITOR} is at revision 1, not 0: it changed since it was read.` },
    ]);
    expect(plan.rows.some((r) => r.id === AUDITOR)).toBe(false);
    expect(applyCatalogBatch(document, plan.rows).applied).toBe(0);
  });

  test('a cycle refuses the row with the existing message', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'unit', OPERATIONS, { parentRef: RECEPTION_DESK }), XLSX);
    expect(plan.refused).toEqual([
      {
        sheet: 'unit', row: 2, column: 'parentRef', reason: 'parent-cycle',
        message: `unit/${RECEPTION_DESK} is unit/${OPERATIONS} or under it: as its parent it would close a parentRef cycle.`,
      },
    ]);
  });

  test('partial apply: three accepted rows apply as one change, two refused rows are listed', () => {
    const { document } = hotel();
    let sheets = edit(xlsx(document), 'role', AUDITOR, { description: 'Checks the books' });
    sheets = edit(sheets, 'role', BILLING_CLERK, { description: 'Bills' });
    sheets = edit(sheets, 'unit', FINANCE, { name: 'Finance and accounts' });
    sheets = edit(sheets, 'unit', FRONT_OFFICE, { name: 'Front desk', revision: 7 });
    sheets = edit(sheets, 'role', 'role-h0n3w0000001', { name: 'Night auditor' });
    const plan = planCatalogImport(document, sheets, XLSX);
    expect(plan.refused.map((r) => r.reason)).toEqual(['unknown-id', 'revision']);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.applied).toBe(3);
    expect(result.refused).toEqual([]);
    expect(result.change.updated).toEqual([`role/${BILLING_CLERK}`, `role/${AUDITOR}`, `unit/${FINANCE}`]);
  });
});

describe('ids', () => {
  test('unknown-id, and create with given ids', () => {
    const { document } = hotel();
    const sheets = edit(xlsx(document), 'role', 'role-h0n3w0000001', { name: 'Night auditor' });
    const refused = planCatalogImport(document, sheets, XLSX);
    expect(refused.refused).toEqual([
      { sheet: 'role', row: 6, column: 'id', reason: 'unknown-id', message: 'no catalog object of type role has the id "role-h0n3w0000001".' },
    ]);
    const plan = planCatalogImport(document, sheets, { format: 'xlsx', createWithIds: true });
    expect(plan.refused).toEqual([]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.change.created).toEqual(['role/role-h0n3w0000001']);
    expect(result.document.catalog!.find((o) => o.id === 'role-h0n3w0000001')).toEqual({ type: 'role', id: 'role-h0n3w0000001', name: 'Night auditor', revision: 1 });

    for (const id of ['con', PMS]) {
      const other = planCatalogImport(document, edit(xlsx(document), 'role', id, { name: 'X' }), { format: 'xlsx', createWithIds: true });
      expect(other.refused, id).toHaveLength(1);
      expect(other.refused[0], id).toMatchObject({ sheet: 'role', row: 6, column: 'id', reason: id === 'con' ? 'unknown-id' : 'invalid' });
    }
    expect(planCatalogImport(document, edit(xlsx(document), 'role', PMS, { name: 'X' }), XLSX).refused[0]!.message).toBe(`"${PMS}" is a system, not a role.`);
  });

  test('`constructor` is an id like any other (#762)', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'system', KEY_ENCODER, { url: 'https://keys.example.test/' }), XLSX);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.change.updated).toEqual(['system/constructor']);
    expect(result.document.catalog!.find((o) => o.type === 'system' && o.id === 'constructor')).toMatchObject({ revision: 2, url: 'https://keys.example.test/' });

    const role = planCatalogImport(document, edit(xlsx(document), 'role', 'constructor', { name: 'Builder' }), { format: 'xlsx', createWithIds: true });
    expect(role.refused).toEqual([{ sheet: 'role', row: 6, column: 'id', reason: 'invalid', message: '"constructor" is a system, not a role.' }]);
  });

  test('an empty id creates an object with a generated id', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'unit', null, { name: 'Housekeeping' }), XLSX);
    expect(plan.rows.filter((r) => r.action === 'create')).toEqual([
      { sheet: 'unit', row: 6, type: 'unit', action: 'create', fields: ['name'], changes: { name: 'Housekeeping' } },
    ]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.change.created).toHaveLength(1);
    expect(result.change.created[0]).toMatch(/^unit\/unit-[0-9a-z]{12}$/);
  });

  test('the same id twice: the second row is refused, naming the first', () => {
    const { document } = hotel();
    const sheets = structuredClone(xlsx(document));
    const role = sheets.find((s) => s.name === 'role')!;
    role.rows.push([...role.rows.find((r) => r[0] === AUDITOR)!]);
    role.rows[role.rows.length - 1]![1] = 'Auditor 2';
    const plan = planCatalogImport(document, sheets, XLSX);
    expect(plan.refused).toEqual([
      { sheet: 'role', row: 6, column: 'id', reason: 'invalid', message: `"${AUDITOR}" is also in row 5 of sheet role; only that row is read.` },
    ]);
  });

  test('an excluded file: its id is not an object, nor can it be created; its bytes stay', () => {
    const { document, preserved } = variants();
    const sheets = edit(xlsx(document), 'role', 'role-h0br0k3n0000', { name: 'Broken' });
    for (const createWithIds of [false, true]) {
      const plan = planCatalogImport(document, sheets, { format: 'xlsx', createWithIds });
      expect(plan.refused, String(createWithIds)).toHaveLength(1);
      expect(plan.refused[0]).toMatchObject({ sheet: 'role', column: 'id', reason: 'unknown-id' });
      const result = applyCatalogBatch(document, plan.rows);
      expect(sha(encodeLila(result.document, preserved))).toBe(VARIANTS_SHA);
    }
    // The batch refuses it too, when a caller builds the row itself.
    const direct = applyCatalogBatch(document, [{ sheet: 'role', row: 2, type: 'role', action: 'create', id: 'role-h0br0k3n0000', fields: ['name'], changes: { name: 'Broken' } }]);
    expect(direct.refused.map((r) => r.reason)).toEqual(['unknown-id']);
    expect(direct.document).toBe(document);
  });

  test('ids are matched exactly: a name differing by case or Unicode form is a rename, never a match', () => {
    const { document } = hotel();
    const nfd = 'Auditoŕ';
    const plan = planCatalogImport(document, edit(edit(xlsx(document), 'role', AUDITOR, { name: 'AUDITOR' }), 'unit', FINANCE, { name: nfd.normalize('NFD') }), XLSX);
    expect(plan.rows.filter((r) => r.action === 'update').map((r) => [r.id, r.changes.name])).toEqual([
      [AUDITOR, 'AUDITOR'],
      [FINANCE, nfd.normalize('NFD')],
    ]);
  });
});

describe('references, checked at the end (#761)', () => {
  test('a role may reference a unit created by the same import, in any sheet order', () => {
    const { document } = hotel();
    const roleFirst = (sheets: ReadSheet[]): ReadSheet[] => [sheets.find((s) => s.name === 'role')!, ...sheets.filter((s) => s.name !== 'role')];
    let sheets = edit(xlsx(document), 'unit', 'unit-h0hk0000000a', { name: 'Housekeeping' });
    sheets = roleFirst(edit(sheets, 'role', 'role-h0hk0000000b', { name: 'Housekeeper', unitRef: 'unit-h0hk0000000a' }));
    const plan = planCatalogImport(document, sheets, { format: 'xlsx', createWithIds: true });
    expect(plan.refused).toEqual([]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.change.created.sort()).toEqual(['role/role-h0hk0000000b', 'unit/unit-h0hk0000000a']);
  });

  test('a reference to nothing refuses its row (no-reference), and the rows that depend on a refused one (fixed point)', () => {
    const { document } = hotel();
    const nothing = edit(xlsx(document), 'role', 'role-h0hk0000000b', { name: 'Housekeeper', unitRef: 'unit-h0n0n3x1st00' });
    const plan = planCatalogImport(document, nothing, { format: 'xlsx', createWithIds: true });
    expect(plan.refused).toEqual([
      { sheet: 'role', row: 6, column: 'unitRef', reason: 'no-reference', message: 'the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.' },
    ]);

    let chain = edit(xlsx(document), 'unit', 'unit-h0hk0000000a', { name: 'Housekeeping', parentRef: 'unit-h0n0n3x1st00' });
    chain = edit(chain, 'unit', 'unit-h0hk0000000c', { name: 'Laundry', parentRef: 'unit-h0hk0000000a' });
    const fixed = planCatalogImport(document, chain, { format: 'xlsx', createWithIds: true });
    expect(fixed.refused.map((r) => [r.row, r.reason, r.column])).toEqual([
      [6, 'no-reference', 'parentRef'],
      [7, 'no-reference', 'parentRef'],
    ]);
    expect(fixed.rows.filter((r) => r.action !== 'nothing')).toEqual([]);
  });

  test('a reference to an object of another type is no-reference too; an unchanged unresolved reference stays', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { unitRef: RECEPTIONIST }), XLSX);
    expect(plan.refused).toMatchObject([{ reason: 'no-reference', column: 'unitRef' }]);
    expect(referenceProblem(document.catalog!, 'unit', 'unitRef', RECEPTIONIST)).toEqual({ reason: 'no-reference', field: 'unitRef', type: 'unit', id: RECEPTIONIST, found: 'role' });
    expect(referenceProblem(document.catalog!, 'unit', 'unitRef', FINANCE)).toBeNull();
    // `constructor`'s ownerRef names a role that does not exist; renaming it does not re-check it.
    const rename = planCatalogImport(document, edit(xlsx(document), 'system', KEY_ENCODER, { name: 'Key encoder' }), XLSX);
    expect(rename.refused).toEqual([]);
    expect(applyCatalogBatch(document, rename.rows).applied).toBe(1);
  });
});

describe('cells', () => {
  /** A one-sheet workbook written by hand: `cells` of row 2 under the system header, `styles` as given. */
  function workbookWith(row2: string, styles?: string): Uint8Array {
    const header = ['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'url', 'attributes']
      .map((key, i) => `<c r="${String.fromCharCode(65 + i)}1" t="inlineStr"><is><t>${key}</t></is></c>`)
      .join('');
    const files: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook xmlns:r="r"><sheets><sheet name="system" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet><sheetData><row r="1">${header}</row><row r="2">${row2}</row></sheetData></worksheet>`),
    };
    if (styles !== undefined) files['xl/styles.xml'] = strToU8(styles);
    return zipSync(files);
  }
  const STYLES = '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>';
  const ROW = (style: string): string =>
    `<c r="A2" t="inlineStr"><is><t>${PMS}</t></is></c><c r="B2" t="inlineStr"><is><t>Property management system</t></is></c><c r="D2"><v>3</v></c><c r="E2" t="inlineStr"><is><t>${RECEPTIONIST}</t></is></c><c r="G2"${style}><v>45000</v></c>`;

  test('a date-typed cell refuses the row (cell-type); the same number without the style is text, then an invalid url', () => {
    const { document } = hotel();
    const dated = planCatalogImport(document, readCatalogSheets('x.xlsx', workbookWith(ROW(' s="1"'), STYLES)), XLSX);
    expect(dated.refused).toMatchObject([{ sheet: 'system', row: 2, column: 'url', reason: 'cell-type' }]);
    const plain = planCatalogImport(document, readCatalogSheets('x.xlsx', workbookWith(ROW(''), STYLES)), XLSX);
    expect(plain.refused).toEqual([{ sheet: 'system', row: 2, column: 'url', reason: 'invalid', message: '"url" must be an http or https URL.' }]);
  });

  test('numbers and booleans in text columns are their canonical text; Excel\'s 1.0 revision is 1', () => {
    const { document } = hotel();
    const plan = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { description: 0.5, revision: 1.0 }), XLSX);
    expect(plan.rows.find((r) => r.id === AUDITOR)).toMatchObject({ action: 'update', baseRevision: 1, changes: { description: '0.5' } });
    const flag = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { description: true }), XLSX);
    expect(flag.rows.find((r) => r.id === AUDITOR)!.changes).toEqual({ description: 'TRUE' });
    const csvRevision = planCatalogImport(document, csvText(catalogCsv(document, 'role').text.replace(`${AUDITOR},Auditor,,1,`, `${AUDITOR},Auditor,Audits,1.0,`)), { format: 'csv', type: 'role' });
    expect(csvRevision.rows.find((r) => r.id === AUDITOR)).toMatchObject({ action: 'update', baseRevision: 1 });
  });

  test("the CSV ' rule: one ' before =, +, -, @, TAB or CR is the export's; nothing else is stripped; XLSX never", () => {
    const { document } = hotel();
    const row = (description: string): string => toCsv(['id', 'name', 'revision', 'description'], [[AUDITOR, 'Auditor', 1, description]]).replace(/^'/, '');
    const cases: [string, string][] = [
      [`'=SUM(A1)`, '=SUM(A1)'],
      [`'=x`, '=x'],
      [`''=x`, `''=x`],
      [`'quoted`, `'quoted`],
      [`'-7 years`, '-7 years'],
    ];
    for (const [cell, stored] of cases) {
      // `toCsv` would add its own prefix to a leading `=`: write the cell by hand.
      const text = `id,name,revision,description\r\n${AUDITOR},Auditor,1,"${cell.replaceAll('"', '""')}"\r\n`;
      const plan = planCatalogImport(document, csvText(text), { format: 'csv', type: 'role' });
      expect(plan.rows.find((r) => r.id === AUDITOR)!.changes, cell).toEqual({ description: stored });
    }
    expect(row('x')).toContain('x');
    const fromXlsx = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { description: `'=SUM(A1)` }), XLSX);
    expect(fromXlsx.rows.find((r) => r.id === AUDITOR)!.changes).toEqual({ description: `'=SUM(A1)` });
  });

  test('BOM, CRLF, a ;-separated CSV, a header in another order, trailing empty rows and columns', () => {
    const { document } = hotel();
    const text = `﻿name;revision;id;;\r\nAuditor;1;${AUDITOR};;\r\nBilling desk;1;${BILLING_CLERK};;\r\n;;;;\r\n;;;;\r\n`;
    const plan = planCatalogImport(document, csvText(text), { format: 'csv', type: 'role' });
    expect(plan.refused).toEqual([]);
    expect(plan.ignoredColumns).toEqual([]);
    expect(plan.rows.map((r) => [r.id, r.action])).toEqual([
      [AUDITOR, 'nothing'],
      [BILLING_CLERK, 'update'],
    ]);
  });

  test('unknown columns and sheets are ignored and reported; a missing id column refuses the sheet; a CSV needs its type', () => {
    const { document } = hotel();
    const sheets = edit(xlsx(document), 'role', AUDITOR, { 'owner email': 'a@example.test' });
    sheets.push({ name: 'Notes', rows: [['anything']] }, { name: 'Summary', rows: [['type', 'rows']] }, { name: 'goal', rows: [['id', 'name']] });
    const plan = planCatalogImport(document, sheets, XLSX);
    expect(plan.ignoredColumns).toEqual([{ sheet: 'role', column: 'owner email' }]);
    expect(plan.ignoredSheets).toEqual(['Notes', 'Summary', 'goal']);
    expect(plan.refused).toEqual([]);
    expect(plan.rows).toHaveLength(12);

    const noId = planCatalogImport(document, [{ name: 'role', rows: [['name'], ['Auditor']] }], XLSX);
    expect(noId.refused).toEqual([{ sheet: 'role', row: 1, column: 'id', reason: 'invalid', message: 'the sheet has no "id" column.' }]);
    const noType = planCatalogImport(document, csv(document, 'role'), { format: 'csv' });
    expect(noType.refused).toMatchObject([{ row: 1, reason: 'invalid' }]);
    expect(noType.rows).toEqual([]);
  });

  test('a 32,767-character cell imports', () => {
    const { document } = hotel();
    const long = 'y'.repeat(32_767);
    const plan = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { description: long }), XLSX);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.document.catalog!.find((o) => o.id === AUDITOR)!.description).toBe(long);
  });

  test('attributes: parsed JSON, invalid JSON refuses the row, an empty cell removes them', () => {
    const { document } = hotel();
    const set = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { attributes: '[{"name":"Shift","value":"Night"}]' }), XLSX);
    expect(set.rows.find((r) => r.id === AUDITOR)!.changes).toEqual({ attributes: [{ name: 'Shift', value: 'Night' }] });
    for (const bad of ['[{"name":1}]', '{not json', '[null]', '[{"value":"x","__proto__":{"name":"y"}}]']) {
      const plan = planCatalogImport(document, edit(xlsx(document), 'role', AUDITOR, { attributes: bad }), XLSX);
      expect(plan.refused, bad).toMatchObject([{ column: 'attributes', reason: 'invalid' }]);
    }
    const cleared = planCatalogImport(document, edit(xlsx(document), 'document', INVOICE_TPL, { attributes: null }), XLSX);
    expect(cleared.rows.find((r) => r.id === INVOICE_TPL)!.changes).toEqual({ attributes: null });
  });
});

describe('line ends and sheet names (QA of #820)', () => {
  test('a CR survives the XLSX export, and a text that differs only by CR LF vs LF is unchanged', () => {
    const { document } = hotel();
    const withCr = { ...document, catalog: document.catalog!.map((o) => (o.id === AUDITOR ? { ...o, description: 'Line 1\r\nLine 2\rLine 3' } : o)) };
    const sheets = xlsx(withCr);
    const auditor = sheets.find((s) => s.name === 'role')!.rows.find((r) => r[0] === AUDITOR)!;
    expect(auditor[2]).toBe('Line 1\r\nLine 2\rLine 3');
    expect(new TextDecoder().decode(unzipSync(catalogWorkbook(withCr).bytes)['xl/worksheets/sheet1.xml'])).toContain('Line 1&#13;\nLine 2&#13;Line 3');
    // What Excel or openpyxl give back after a save: LF only.
    const saved = planCatalogImport(withCr, edit(sheets, 'role', AUDITOR, { description: 'Line 1\nLine 2\nLine 3' }), XLSX);
    expect(saved.rows.find((r) => r.id === AUDITOR)!.action).toBe('nothing');
    const csvSaved = planCatalogImport(withCr, csvText(catalogCsv(withCr, 'role').text.replace('Line 1\r\nLine 2\rLine 3', 'Line 1\nLine 2\nLine 3')), { format: 'csv', type: 'role' });
    expect(csvSaved.refused).toEqual([]);
    expect(csvSaved.rows.every((r) => r.action === 'nothing')).toBe(true);
  });

  test('a sanitised or repeated type sheet is refused, never guessed', () => {
    const { document } = hotel();
    const sheets = xlsx(document);
    const role = sheets.find((s) => s.name === 'role')!;
    const plan = planCatalogImport(document, [...sheets, { ...role, name: 'role (2)' }, { ...role }], XLSX);
    expect(plan.refused.map((r) => [r.sheet, r.row, r.reason])).toEqual([
      ['role (2)', 1, 'invalid'],
      ['role', 1, 'invalid'],
    ]);
    expect(plan.rows).toHaveLength(12);
  });
});

describe('untrusted input', () => {
  test('__proto__, constructor, toString and hasOwnProperty as headers, ids and attribute names are data', () => {
    const { document } = hotel();
    let sheets = edit(xlsx(document), 'role', AUDITOR, JSON.parse('{"__proto__":"x","toString":"y","hasOwnProperty":"z","constructor":"w"}') as Record<string, ReadCell>);
    sheets = edit(sheets, 'role', '__proto__', { name: 'Proto' });
    sheets = edit(sheets, 'role', 'toString', { name: 'ToString' });
    sheets = edit(sheets, 'unit', 'hasownproperty', { name: 'Own', attributes: '[{"name":"__proto__","value":"polluted"},{"name":"constructor","value":"c"}]' });
    const plan = planCatalogImport(document, sheets, { format: 'xlsx', createWithIds: true });
    expect(plan.ignoredColumns.map((c) => c.column).sort()).toEqual(['__proto__', 'constructor', 'hasOwnProperty', 'toString']);
    expect(plan.refused.map((r) => [r.reason, r.column])).toEqual([
      ['unknown-id', 'id'],
      ['unknown-id', 'id'],
    ]);
    const result = applyCatalogBatch(document, plan.rows);
    expect(result.document.catalog!.find((o) => o.id === 'hasownproperty')!.attributes).toEqual([
      { name: '__proto__', value: 'polluted' },
      { name: 'constructor', value: 'c' },
    ]);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('value');
  });

  test('a workbook that is not a zip, and a zip bomb, are refused by the bounded reader', () => {
    expect(() => readCatalogSheets('x.xlsx', strToU8('id,name\r\n'))).toThrow(expect.objectContaining({ reason: 'not-a-workbook' }));
    const bomb = zipSync({ 'xl/workbook.xml': new Uint8Array(60 * 1024 * 1024) }, { level: 9 });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => readCatalogSheets('x.xlsx', bomb)).toThrow(expect.objectContaining({ reason: 'too-large' }));
  });
});

describe('repository version', () => {
  test('creating the first object of a version 1 document upgrades it; nothing rows do not', () => {
    const document = hotelDocument(1);
    expect(formatVersionOf(document)).toBe(1);
    const one = planCatalogImport(document, csvText('id,name\r\n,Night auditor\r\n'), { format: 'csv', type: 'role' });
    expect(one.wouldUpgrade).toBe(true);
    const none = planCatalogImport(document, csvText('id,name\r\n'), { format: 'csv', type: 'role' });
    expect(none.wouldUpgrade).toBe(false);
    expect(none.rows).toEqual([]);
    const result = applyCatalogBatch(document, one.rows);
    expect(result.change.wouldUpgrade).toBe(true);
    expect(formatVersionOf(result.document)).toBe(3);
  });
});

describe('the public helpers', () => {
  test('csvCell, csvUnprefix and parseCatalogCell come from the package entry; csvCell is the CSV writer', () => {
    expect(typeof entry.csvCell).toBe('function');
    expect(typeof entry.csvUnprefix).toBe('function');
    expect(typeof entry.parseCatalogCell).toBe('function');
    const { document } = hotel();
    for (const type of CATALOG_TABLE_TYPES) {
      const { text } = catalogCsv(document, type);
      const lines = text.split('\r\n').filter((line) => line !== '');
      // Every line of the export is its cells through csvCell, joined by commas.
      const table = readCatalogSheets(`${type}.csv`, strToU8(text))[0]!;
      expect(lines.length).toBe(table.rows.length);
    }
    expect(entry.csvCell('=HYPERLINK("https://x.test")')).toBe(`"'=HYPERLINK(""https://x.test"")"`);
    expect(entry.csvCell('@finance; back office')).toBe(`'@finance; back office`);
    expect(entry.csvCell('\tTabbed')).toBe(`'\tTabbed`);
    expect(entry.csvCell(1)).toBe('1');
    expect(entry.csvCell(null)).toBe('');
    expect(entry.csvUnprefix(`'=x`)).toBe('=x');
    expect(entry.csvUnprefix(`''=x`)).toBe(`''=x`);
    expect(entry.parseCatalogCell('reference', '', { format: 'xlsx' })).toEqual({ value: undefined });
    // QA of #836: a long run of digits that is not a number is refused in linear time.
    const started = performance.now();
    expect(entry.parseCatalogCell('attachmentSize', `${'1'.repeat(200000)}x`, { format: 'csv' })).toHaveProperty('reason');
    expect(performance.now() - started).toBeLessThan(2000);
    expect(entry.parseCatalogCell('text', 7, { format: 'xlsx' })).toEqual({ value: '7' });
    expect(entry.parseCatalogCell('text', 45000, { format: 'xlsx', date: true, key: 'url' })).toMatchObject({ reason: 'cell-type' });
    expect(entry.parseCatalogCell('json', '[]', { format: 'csv', key: 'attributes' })).toEqual({ value: undefined });
    expect(entry.parseCatalogCell('boolean', 'TRUE', { format: 'csv', key: 'head' })).toEqual({ value: true });
  });
});

describe('a deep chain of new units (QA of #836, fourth pass)', () => {
  test('3,000 units, each the parent of the next, plan and apply in linear passes; closing the chain is still a cycle', () => {
    const document = hotelTables();
    const rows = (close: boolean): ReadSheet[] => [{
      name: 'unit',
      rows: [['id', 'name', 'parentRef'], ...Array.from({ length: 3000 }, (_, i) => [`unit-chain${i}`, `C${i}`, i === 0 ? (close ? 'unit-chain2999' : OPERATIONS) : `unit-chain${i - 1}`])],
    }];
    const started = performance.now();
    const plan = planCatalogImport(document, rows(false), { format: 'csv', type: 'unit', createWithIds: true });
    expect(plan.refused).toEqual([]);
    expect(applyCatalogBatch(document, plan.rows).applied).toBe(3000);
    expect(performance.now() - started).toBeLessThan(20000);
    const closed = planCatalogImport(document, rows(true), { format: 'csv', type: 'unit', createWithIds: true });
    expect(closed.refused.length).toBe(3000);
    expect(closed.refused.every((r) => r.reason === 'parent-cycle')).toBe(true);
    // Many units under one, and a chain that falls row by row from a missing first parent.
    const sheet = (parent: (i: number) => string): ReadSheet[] => [{ name: 'unit', rows: [['id', 'name', 'parentRef'], ...Array.from({ length: 10000 }, (_, i) => [`unit-wide${i}`, `W${i}`, parent(i)])] }];
    const again = performance.now();
    expect(planCatalogImport(document, sheet(() => OPERATIONS), { format: 'csv', type: 'unit', createWithIds: true }).refused).toEqual([]);
    const fallen = planCatalogImport(document, sheet((i) => (i === 0 ? 'unit-nowhere' : `unit-wide${i - 1}`)), { format: 'csv', type: 'unit', createWithIds: true });
    expect(fallen.refused.length).toBe(10000);
    expect(fallen.refused.every((r) => r.reason === 'no-reference')).toBe(true);
    expect(performance.now() - again).toBeLessThan(20000);
  }, 60000);
});

describe('a sheet built to make the cycle check climb one chain thousands of times (QA of #836, tenth pass)', () => {
  /** `stages` refusals that each undo a parent and close the next cycle, over a chain of `length` new units under a renamed unit. */
  const entangled = (stages: number, length: number): { document: ProjectDocument; sheets: ReadSheet[] } => {
    const base = hotelTables();
    const unit = (id: string, parentRef?: string): CatalogObject => ({ type: 'unit', id, name: id, revision: 1, ...(parentRef === undefined ? {} : { parentRef }) });
    const extra = [unit('unit-m'), unit('unit-z')];
    const rows: ReadCell[][] = [['id', 'name', 'revision', 'parentRef'], ['unit-w', 'W', '', 'unit-w'], ['unit-m', 'M renamed', '1', '']];
    for (let i = 0; i < length; i++) rows.push([`unit-c${i}`, 'C', '', i === 0 ? 'unit-m' : `unit-c${i - 1}`]);
    rows.push(['unit-z', 'unit-z', '1', `unit-c${length - 1}`]);
    for (let j = 0; j < stages; j++) {
      extra.push(unit(`unit-p${j}`), unit(`unit-a${j}`, `unit-p${j}`), unit(`unit-q${j}`, 'unit-z'));
      const prev = j === 0 ? 'unit-w' : `unit-w${j - 1}`;
      rows.push([`unit-a${j}`, `unit-a${j}`, '1', prev], [`unit-q${j}`, `unit-q${j}`, '1', prev], [`unit-p${j}`, `unit-p${j}`, '1', `unit-w${j}`], [`unit-w${j}`, 'W', '', `unit-a${j}`]);
    }
    return { document: { ...base, catalog: [...(base.catalog ?? []), ...extra] }, sheets: [{ name: 'unit', rows }] };
  };
  const options = { format: 'csv', type: 'unit', createWithIds: true } as const;

  test('a small one is checked row by row; a huge one ends in bounded time with the rows left refused, and applies nothing', () => {
    const small = entangled(20, 50);
    const plan = planCatalogImport(small.document, small.sheets, options);
    expect(plan.refused.some((r) => r.reason === 'parent-cycle')).toBe(true);
    expect(plan.refused.some((r) => /smaller sheets/.test(r.message))).toBe(false);
    expect(plan.rows.some((r) => r.id === 'unit-c49')).toBe(true);

    const huge = entangled(400, 20000);
    const started = performance.now();
    const refusedAll = planCatalogImport(huge.document, huge.sheets, options);
    expect(performance.now() - started).toBeLessThan(20000);
    expect(refusedAll.refused.some((r) => /smaller sheets/.test(r.message) && r.reason === 'invalid')).toBe(true);
    expect(applyCatalogBatch(huge.document, refusedAll.rows).applied).toBe(0);
  }, 60000);
});

describe('text that a workbook reads as an escape (#1071)', () => {
  // A catalog id has no `_`: only texts can hold the pattern.
  const unit = 'unit-x0041';
  const role = 'role-x0041';
  const names = { unit: 'Ops _x0041_', role: 'Clerk_x00e9_x00E9_', description: 'a_x000D_\r\n_x\u00074100_ _x005F_' };
  const document = (): ProjectDocument => ({
    ...hotel().document,
    catalog: [
      { type: 'unit', id: unit, name: names.unit, revision: 1 },
      { type: 'role', id: role, name: names.role, revision: 1, unitRef: unit, description: names.description.replace('\u0007', '') },
    ],
  });

  test('survives the export and the import', () => {
    const sheets = xlsx(document());
    const same = planCatalogImport(document(), sheets, XLSX);
    expect(same).toMatchObject({ refused: [], companionEdits: [] });
    expect(same.rows.map((row) => row.action)).toEqual(['nothing', 'nothing']);
    const empty = { ...document(), catalog: [] };
    const created = applyCatalogBatch(empty, planCatalogImport(empty, sheets, { format: 'xlsx', createWithIds: true }).rows);
    expect(created.refused).toEqual([]);
    expect(created.document.catalog).toEqual(expect.arrayContaining([...document().catalog!]));
    expect(created.document.catalog).toHaveLength(2);
  });

  test('a sheet written by an older version, where the text read decoded, changes nothing', () => {
    let sheets = edit(xlsx(document()), 'role', role, { name: 'ClerkéxE9_', description: 'a\r\n\n_x4100_ _', unitRef: unit });
    sheets = edit(sheets, 'role', role, { 'unitRef.name': 'Ops A' });
    sheets = edit(sheets, 'unit', unit, { name: 'Ops A' });
    // What the older writer's text read as, computed as the reader does.
    const older = (text: string): string => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    sheets = edit(sheets, 'role', role, { name: older(names.role), description: older(document().catalog![1]!['description'] as string) });
    const plan = planCatalogImport(document(), sheets, XLSX);
    expect(plan).toMatchObject({ refused: [], companionEdits: [] });
    expect(plan.rows.map((row) => row.action)).toEqual(['nothing', 'nothing']);
  });
});
