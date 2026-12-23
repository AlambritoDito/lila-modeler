/**
 * The catalog table per type and its Excel and CSV exports (#820, RM-03 § 10), on the "Hotel
 * tables" fixture (`fixtures/hotel-tables.ts`) and the seeded synthetic repository of RM-01 § 9.1.
 */
import { createHash } from 'node:crypto';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { toCsv } from '../../src/csv.js';
import { CATALOG_TYPES, TYPE_FIELDS } from '../../src/project/catalog.js';
import {
  CATALOG_TABLE_COLUMNS,
  CATALOG_TABLE_TYPES,
  CatalogError,
  catalogCsv,
  formatCatalogCell,
  planCatalogImport,
  readCatalogSheets,
  catalogTable,
  catalogTableCsv,
  catalogTableWorkbook,
  catalogWorkbook,
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  processesOf,
  REFERENCE_FIELDS,
  usageIndex,
  type CatalogObject,
  type ProjectDocument,
} from '../../src/project/index.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import { syntheticOrg } from '../fixtures/synthetic-org.js';
import { hotelDocument } from './fixtures/catalog-hotel.js';
import { FINANCE, FRONT_OFFICE, RECEPTION_DESK } from './fixtures/hotel.js';
import { hotelTables, INVOICE_TPL, PMS, REG_CARD } from './fixtures/hotel-tables.js';
import { decodeLila as decodeLilaV1, encodeLila as encodeLilaV1 } from './fixtures/lila-v1.js';

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const doc = (): ProjectDocument => decodeLilaArchive(encodeLila(hotelTables())).document;
const withObjects = (base: ProjectDocument, ...objects: CatalogObject[]): ProjectDocument => ({ ...base, catalog: [...(base.catalog ?? []), ...objects] });

describe('the Hotel tables fixture', () => {
  test('encodes to the bytes the issue measured, with no problems', () => {
    const bytes = encodeLila(hotelTables());
    expect(sha(bytes)).toBe('efe6bb40ad2c7749544445c3b6e4c054f2d22c54132ed753328072cf62cf4e67');
    expect(bytes.length).toBe(6538);
    expect(decodeLilaArchive(bytes).document.problems ?? []).toEqual([]);
  });
});

describe('the column list', () => {
  test('every known type has columns covering its type fields, each reference with its companion', () => {
    for (const type of CATALOG_TABLE_TYPES) {
      const columns = CATALOG_TABLE_COLUMNS[type];
      expect(columns, type).toBeDefined();
      for (const field of TYPE_FIELDS[type]) {
        const kinds = columns.filter((c) => c.field === field).map((c) => c.kind);
        if (field === 'attachment') expect(kinds, `${type}.${field}`).toEqual(['attachmentName', 'attachmentSize']);
        else expect(kinds.length, `${type}.${field}`).toBeGreaterThan(0);
      }
      for (const [field, { many }] of Object.entries(REFERENCE_FIELDS[type] ?? {})) {
        expect(columns.filter((c) => c.field === field).map((c) => [c.key, c.kind]), `${type}.${field}`).toEqual([
          [field, { ids: 'idList', entries: 'entries', one: 'reference' }[many === true ? 'ids' : many ?? 'one']],
          [`${field}.name`, 'companion'],
        ]);
      }
    }
  });
});

describe('catalogTable', () => {
  test('system: the header and the rows, `constructor` an ordinary row with an unresolved owner', () => {
    const table = catalogTable(doc(), 'system');
    expect(table.columns).toEqual(['id', 'name', 'description', 'revision', 'ownerRef', 'ownerRef.name', 'url', 'dependsOnRefs', 'dependsOnRefs.name', 'attributes']);
    expect(table.rows).toEqual([
      ['constructor', 'Key card encoder', null, 1, 'role-h0gh0st0000r', '[role-h0gh0st0000r]', null, null, null, null],
      [PMS, 'Property management system', null, 3, 'role-h5rc9p4t1n6s', 'Receptionist', 'https://pms.example.test/', null, null, null],
    ]);
    expect(table.report).toEqual({ unknownTypes: 0, excluded: 0, lossy: [], tooLong: [] });
  });

  test('companions go through a Map: a `parentRef` of `constructor` with no such unit stays unresolved', () => {
    const base = doc();
    const document = withObjects(
      base,
      { type: 'role', id: 'constructor', name: 'Night auditor', revision: 1 },
      { type: 'unit', id: 'unit-h9c0nstr0ct0', name: 'Night shift', revision: 1, parentRef: 'constructor' },
    );
    const unit = catalogTable(document, 'unit').rows.find((row) => row[0] === 'unit-h9c0nstr0ct0');
    expect(unit!.slice(4, 6)).toEqual(['constructor', '[constructor]']);
    expect(catalogTable(document, 'role').rows.find((row) => row[0] === 'constructor')!.slice(0, 2)).toEqual(['constructor', 'Night auditor']);
  });

  test('document: attachment cells, stored text and compact JSON attributes', () => {
    const table = catalogTable(doc(), 'document');
    expect(table.columns.slice(-4)).toEqual(['url', 'attachment.name', 'attachment.size', 'attributes']);
    const row = (id: string) => table.rows.find((r) => r[0] === id)!;
    expect(row(REG_CARD).slice(7, 9)).toEqual(['Registration card.pdf', 23]);
    expect(row(INVOICE_TPL)[2]).toBe('=HYPERLINK("https://x.test")');
    expect(row(INVOICE_TPL)[9]).toBe('[{"name":"Retention","value":"-7 years"},{"name":"Format","value":"A4; landscape"}]');
  });

  test('role and unit', () => {
    const roles = catalogTable(doc(), 'role');
    expect(roles.columns).toEqual(['id', 'name', 'description', 'revision', 'unitRef', 'unitRef.name', 'poolLinks', 'attributes']);
    expect(roles.rows.find((r) => r[0] === 'role-h5rc9p4t1n6s')!.slice(4, 6)).toEqual([RECEPTION_DESK, 'Reception desk']);
    expect(roles.rows.find((r) => r[0] === 'role-h8ad7t0r3x5q')!.slice(4, 6)).toEqual([null, null]);
    const units = catalogTable(doc(), 'unit');
    expect(units.rows.find((r) => r[0] === RECEPTION_DESK)!.slice(4, 6)).toEqual([FRONT_OFFICE, 'Front office']);
  });

  test('an unknown type throws LILA-CATALOG', () => {
    expect(() => catalogTable(doc(), 'goal')).toThrow(CatalogError);
    try {
      catalogTable(doc(), 'goal');
    } catch (error) {
      expect((error as CatalogError).code).toBe('LILA-CATALOG');
      expect((error as CatalogError).message).toBe('"goal" is not a catalog type of this build (role, unit, system, document, position, person, risk-scale, risk, control, kpi, product, data-entity).');
    }
  });

  test('a version 1 document: the header and no rows; the workbook has one header-only sheet per type', () => {
    const v1 = decodeLilaV1(encodeLilaV1(hotelDocument(1)));
    expect(v1.catalog).toBeUndefined();
    expect(catalogTable(v1, 'role')).toMatchObject({
      columns: ['id', 'name', 'description', 'revision', 'unitRef', 'unitRef.name', 'poolLinks', 'attributes'],
      rows: [],
    });
    const sheets = readWorkbook(catalogWorkbook(v1).bytes);
    expect(sheets.map((s) => [s.name, s.rows.length])).toEqual(CATALOG_TYPES.map((type) => [type, 1]));
  });
});

describe('CSV', () => {
  test('document: byte for byte `toCsv` of the table, formulas neutralised', () => {
    const table = catalogTable(doc(), 'document');
    const { text, report } = catalogCsv(doc(), 'document');
    expect(text).toBe(toCsv(table.columns, table.rows as never));
    expect(text).toContain(`${INVOICE_TPL},Invoice template,"'=HYPERLINK(""https://x.test"")",1,role-h7bl1l5g4c2k,Billing clerk,,,,"[{""name"":""Retention"",""value"":""-7 years""},{""name"":""Format"",""value"":""A4; landscape""}]"\r\n`);
    expect(report).toEqual({ unknownTypes: 0, excluded: 0, lossy: [], tooLong: [] });
  });

  test('unit: a description starting with @ is prefixed', () => {
    expect(catalogCsv(doc(), 'unit').text).toContain(`${FINANCE},Finance,'@finance; back office,`);
  });

  test('a projection: some columns, some rows', () => {
    const table = catalogTable(doc(), 'system');
    const two = { type: 'system', columns: ['id', 'name'], rows: table.rows.map((r) => r.slice(0, 2)) };
    expect(catalogTableCsv(two)).toEqual({
      text: 'id,name\r\nconstructor,Key card encoder\r\nsystem-h9pms4b7k2xw,Property management system\r\n',
      report: { lossy: [], tooLong: [] },
    });
    const one = catalogTableCsv({ ...table, rows: table.rows.filter((r) => r[0] === PMS) }).text;
    expect(one.split('\r\n').filter((line) => line !== '')).toHaveLength(2);
  });
});

describe('workbook', () => {
  test('one sheet per type; row 1 the keys, every other cell the table’s', () => {
    const document = doc();
    const sheets = readWorkbook(catalogWorkbook(document).bytes);
    expect(sheets.map((s) => s.name)).toEqual([...CATALOG_TYPES]);
    for (const sheet of sheets) {
      const table = catalogTable(document, sheet.name);
      expect(sheet.rows[0]).toEqual(table.columns);
      // An empty cell is not written, so a row read back ends at its last value: compare cell by cell.
      expect(sheet.rows.slice(1).map((row) => table.columns.map((_, at) => row[at] ?? null))).toEqual(table.rows);
    }
  });

  test('the document-level writers are byte-identical to the table writers', () => {
    const document = doc();
    for (const type of CATALOG_TABLE_TYPES) expect(catalogCsv(document, type).text).toBe(catalogTableCsv(catalogTable(document, type)).text);
    const tables = CATALOG_TABLE_TYPES.map((type) => catalogTable(document, type));
    expect(sha(catalogWorkbook(document).bytes)).toBe(sha(catalogTableWorkbook(tables).bytes));
  });

  test('deterministic: the same input, the same bytes', () => {
    expect(sha(catalogWorkbook(doc()).bytes)).toBe(sha(catalogWorkbook(doc()).bytes));
    expect(catalogCsv(doc(), 'document').text).toBe(catalogCsv(doc(), 'document').text);
  });
});

describe('the report', () => {
  /** The variants of the issue's `variants.mts`: an unknown type, a long text, a control character, an excluded file. */
  function variants(): ProjectDocument {
    const base = hotelTables();
    const catalog = [
      ...(base.catalog ?? []),
      { type: 'goal', id: 'goal-h1n0sh0w2r3k', name: 'No-show', revision: 1 },
    ];
    const files = unzipSync(encodeLila({ ...base, catalog }));
    files['catalog/role/role-h0br0k3n0000.json'] = strToU8('{"type":"role","id":"role-h0br0k3n0000","name":"Broken","revision":1,"unitRef":5}\n');
    return decodeLila(zipSync(files));
  }

  test('unknown types and excluded files are counted, not exported', () => {
    const document = variants();
    const { bytes, report } = catalogWorkbook(document);
    expect(report).toMatchObject({ unknownTypes: 1, excluded: 1 });
    const ids = readWorkbook(bytes).flatMap((s) => s.rows.slice(1).map((r) => r[0]));
    expect(ids).not.toContain('risk-h1n0sh0w2r3k');
    expect(ids).not.toContain('role-h0br0k3n0000');
    expect(catalogCsv(document, 'role').report).toMatchObject({ unknownTypes: 1, excluded: 1 });
  });

  test('a control character: exported without it and listed as lossy in XLSX; kept in CSV', () => {
    const document = withObjects(doc(), { type: 'role', id: 'role-h9b3llb0y4t2', name: 'Front\u0007desk', revision: 1 });
    const { bytes, report } = catalogWorkbook(document);
    expect(report.lossy).toEqual([{ id: 'role-h9b3llb0y4t2', column: 'name' }]);
    const role = readWorkbook(bytes)[0]!.rows.find((r) => r[0] === 'role-h9b3llb0y4t2');
    expect(role![1]).toBe('Frontdesk');
    const csv = catalogCsv(document, 'role');
    expect(csv.text).toContain('Front\u0007desk');
    expect(csv.report.lossy).toEqual([]);
  });

  test('a cell over 32,767 characters: the row is left out and listed; 32,767 is exported', () => {
    const document = withObjects(
      doc(),
      { type: 'unit', id: 'unit-h5l0ngd3sc9x', name: 'Housekeeping', revision: 1, description: 'x'.repeat(32_768) },
      { type: 'unit', id: 'unit-h6f1tsd3sc9x', name: 'Laundry', revision: 1, description: 'y'.repeat(32_767) },
    );
    const { bytes, report } = catalogWorkbook(document);
    expect(report.tooLong).toEqual([{ id: 'unit-h5l0ngd3sc9x', column: 'description', length: 32_768 }]);
    const ids = readWorkbook(bytes)[1]!.rows.map((r) => r[0]);
    expect(ids).not.toContain('unit-h5l0ngd3sc9x');
    expect(ids).toContain('unit-h6f1tsd3sc9x');
    const csv = catalogCsv(document, 'unit');
    expect(csv.text).not.toContain('unit-h5l0ngd3sc9x');
    expect(csv.text).toContain('unit-h6f1tsd3sc9x');
    expect(csv.report.tooLong).toEqual([{ id: 'unit-h5l0ngd3sc9x', column: 'description', length: 32_768 }]);
    // The table itself keeps every object; only the export leaves the row out.
    expect(catalogTable(document, 'unit').rows.map((r) => r[0])).toContain('unit-h5l0ngd3sc9x');
  });
});

describe('the synthetic repository (RM-01 § 9.1)', () => {
  const FLOW_NODE = /<bpmn:(?:startEvent|endEvent|task|exclusiveGateway|intermediateThrowEvent) /g;

  test('synthetic-org-l: the counts of the table', async () => {
    const document = syntheticOrg('l', 1);
    const processes = processesOf(document);
    expect(processes).toHaveLength(200);
    expect(processes.reduce((sum, p) => sum + (p.model.xml.match(FLOW_NODE) ?? []).length, 0)).toBe(14_000);
    expect(processes.every((p) => (p.model.xml.match(/<bpmn:lane /g) ?? []).length === 4 && Object.keys(p.scenarios).length === 2)).toBe(true);
    const count = (type: string) => (document.catalog ?? []).filter((o) => o.type === type).length;
    expect([count('role'), count('unit'), count('system'), count('document')]).toEqual([1500, 300, 700, 2500]);
    expect((document.catalog ?? []).filter((o) => o['attachment'] !== undefined)).toHaveLength(300);
    const index = await usageIndex(document);
    const fromProcesses = Object.values(index.uses).flat().filter((use) => 'slug' in use).length;
    const unresolved = index.unresolved.filter((use) => 'slug' in use).length;
    expect(fromProcesses + unresolved).toBe(50_000);
    expect(unresolved).toBe(500);
    expect(index.unresolved).toHaveLength(500);

    const start = performance.now();
    const table = catalogTable(document, 'document');
    const ms = performance.now() - start;
    expect(table.rows).toHaveLength(2500);
    console.log(`catalogTable(syntheticOrg('l'), 'document'): ${table.rows.length} rows in ${ms.toFixed(1)} ms`);
  }, 120_000);

  test('deterministic from the seed', () => {
    const a = sha(encodeLila(syntheticOrg('l', 1)));
    expect(sha(encodeLila(syntheticOrg('l', 1)))).toBe(a);
    expect(sha(encodeLila(syntheticOrg('l', 2)))).not.toBe(a);
  }, 120_000);

  test('synthetic-org-s: the counts of the table', () => {
    const document = syntheticOrg('s');
    const processes = processesOf(document);
    expect(processes).toHaveLength(10);
    expect(processes.reduce((sum, p) => sum + (p.model.xml.match(FLOW_NODE) ?? []).length, 0)).toBe(700);
    expect(document.catalog).toHaveLength(200);
    expect((document.catalog ?? []).filter((o) => o['attachment'] !== undefined)).toHaveLength(10);
  });
});

describe('a list entry or a field with no text form (#1274)', () => {
  // As a hand-edited file holds them: `String` throws for the first four.
  const ENTRIES = '{"toString":1},{"toString":null},{"valueOf":1,"toString":1},[[{"toString":1}]],{"toJSON":1},{"__proto__":{"toString":1}},null,5,true';
  const WORDED = '[{"toString":1}]; [{"toString":null}]; [{"valueOf":1,"toString":1}]; [[[{"toString":1}]]]; [[object Object]]; [[object Object]]; [null]; [5]; [true]';
  const object = (type: string, field: string, json: string): CatalogObject =>
    ({ type, id: `bad-${type}`, name: 'Bad', revision: 1, [field]: JSON.parse(json) as unknown });
  const lists = Object.entries(REFERENCE_FIELDS).flatMap(([type, fields]) =>
    Object.entries(fields).flatMap(([field, { many }]) => (many === true ? [[type, field] as const] : [])));
  const cellsOf = (document: ProjectDocument, type: string): Map<string, unknown> => {
    const { columns, rows } = catalogTable(document, type);
    const row = rows.find((cells) => cells[0] === `bad-${type}`)!;
    return new Map(columns.map((key, at) => [key, row[at]]));
  };

  test.each(lists)('%s.%s: the sheet and the CSV are written, and imported back change nothing', (type, field) => {
    const bad = object(type, field, `[${ENTRIES}]`);
    const document = withObjects(doc(), bad);
    const cells = cellsOf(document, type);
    expect(cells.get(field)).toBe(`[${ENTRIES}]`);
    // `dependsOnRefs` and `componentRefs` name only their text entries (RM-07 § 5).
    expect(cells.get(`${field}.name`)).toBe(field === 'dependsOnRefs' || field === 'componentRefs' ? null : WORDED);
    expect(formatCatalogCell(bad, `${field}.name`)).toBe(cells.get(`${field}.name`) ?? '');

    for (const format of ['xlsx', 'csv'] as const) {
      const bytes = format === 'xlsx' ? catalogWorkbook(document, [type]).bytes : strToU8(catalogCsv(document, type).text);
      const plan = planCatalogImport(document, readCatalogSheets(`sheet.${format}`, bytes), { format, type });
      expect(plan.refused).toEqual([]);
      expect(plan.rows.filter((row) => row.action !== 'nothing')).toEqual([]);
      expect(plan.companionEdits).toEqual([]);
    }
  });

  test('a list nested past the stack is a too-long row, in an id list and in a text field', () => {
    let deep: unknown = [];
    for (let at = 0; at < 200_000; at++) deep = [deep];
    for (const [type, field] of [['position', 'roleRefs'], ['system', 'url']] as const) {
      const document = withObjects(doc(), { type, id: 'deep', name: 'Deep', revision: 1, [field]: [deep] });
      const { report } = catalogWorkbook(document, [type]);
      expect(report.tooLong.map((entry) => entry.id)).toContain('deep');
      // It was never written, so it has no length (#1416).
      expect(report.tooLong.filter((entry) => Object.hasOwn(entry, 'length'))).toEqual([]);
      expect(catalogCsv(document, type).text).not.toContain('Deep');
    }
  });
});
