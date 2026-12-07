/**
 * The RACI view of a repository (#731): matrices across processes, catalog names and units, the
 * filter by unit, the units tree and the CSV/XLSX exports. Synthetic hotel of `fixtures/hotel.ts`.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

import type { RaciMatrix } from '../../src/process-document.js';
import { lilaRaciMatrix, raciCsv } from '../../src/project-fs/index.js';
import {
  encodeLila,
  processesOf,
  raciView,
  raciViewCsv,
  raciViewWorkbook,
  roleAssignments,
  unitsUnder,
  unitTree,
  withProcesses,
  type CatalogObject,
  type ProjectDocument,
  type RaciView,
  type UnitNode,
} from '../../src/project/index.js';
import { readWorkbook } from '../../src/xlsx-read.js';
import {
  AUDITOR,
  BILLING_CLERK,
  FINANCE,
  FRONT_OFFICE,
  HOTEL_CATALOG,
  LEGACY_ROLE,
  OPERATIONS,
  RECEPTION_DESK,
  RECEPTIONIST,
  SHIFT_SUPERVISOR,
  hotelRepository,
} from './fixtures/hotel.js';

const edited = (id: string, fields: Record<string, unknown>): CatalogObject[] =>
  HOTEL_CATALOG.map((o) => (o.id === id ? { ...o, ...fields } : o));

/** The tree as nested `[name, children]` pairs, with `!` after a unit flagged `cycle`. */
const shape = (nodes: readonly UnitNode[]): unknown[] => nodes.map((n) => [n.unit.name + (n.cycle === true ? '!' : ''), shape(n.children)]);

/** The hotel as a version 2 document: no catalog, no process ids. */
function hotelVersion2(): ProjectDocument {
  const { formatVersion: _version, catalog: _catalog, ...rest } = hotelRepository();
  return withProcesses(rest, processesOf(rest).map(({ id: _id, ...process }) => process));
}

describe('raciView', () => {
  test('every matrix is the one lilaRaciMatrix gives for that process', async () => {
    const document = hotelRepository();
    const directory = await mkdtemp(join(tmpdir(), 'lila-raci-view-'));
    try {
      const file = join(directory, 'hotel.lila');
      await writeFile(file, encodeLila(document));
      const view = await raciView(document);
      expect(view.unreadable).toEqual([]);
      expect(view.processes.map((p) => [p.slug, p.id, p.name])).toEqual(processesOf(document).map((p) => [p.slug, p.id, p.name]));
      for (const process of view.processes) {
        const { roles, rows } = await lilaRaciMatrix({ file, process: process.slug });
        expect(process.matrix).toEqual({ roles, rows });
      }
      expect(view.processes.map((p) => p.matrix.rows.map((row) => row.name))).toEqual([
        ['Greet guest', 'Verify booking', 'Take payment'],
        ['Issue invoice'],
        ['Close the stay'],
        ['File documents'],
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('roles are the union in order of first appearance, with catalog names and units', async () => {
    const view = await raciView(hotelRepository());
    expect(view.roles).toEqual([
      { id: RECEPTIONIST, name: 'Receptionist', unit: { id: RECEPTION_DESK, name: 'Reception desk' } },
      { id: SHIFT_SUPERVISOR, name: 'Shift supervisor', unit: { id: FRONT_OFFICE, name: 'Front office' } },
      { id: BILLING_CLERK, name: 'Billing clerk', unit: { id: FINANCE, name: 'Finance' } },
      { id: AUDITOR, name: 'Auditor' },
      { id: LEGACY_ROLE },
    ]);
  });

  test('options.processes keeps only those slugs', async () => {
    const view = await raciView(hotelRepository(), { processes: ['archive', 'billing'] });
    expect(view.processes.map((p) => p.slug)).toEqual(['billing', 'archive']);
    expect(view.roles.map((role) => role.id)).toEqual([BILLING_CLERK, LEGACY_ROLE, AUDITOR]);
  });

  test('options.unit keeps the roles of the unit and of the units under it', async () => {
    const view = await raciView(hotelRepository(), { unit: FRONT_OFFICE });
    expect(view.roles.map((role) => role.name)).toEqual(['Receptionist', 'Shift supervisor']);
    expect(view.processes.map((p) => [p.slug, p.matrix.roles, p.matrix.rows.map((row) => [row.name, row.cells])])).toEqual([
      ['check-in', [RECEPTIONIST, SHIFT_SUPERVISOR], [['Greet guest', { [RECEPTIONIST]: 'R' }], ['Verify booking', { [RECEPTIONIST]: 'R', [SHIFT_SUPERVISOR]: 'A' }]]],
      ['billing', [], []],
      ['check-out', [RECEPTIONIST, SHIFT_SUPERVISOR], [['Close the stay', { [RECEPTIONIST]: 'R', [SHIFT_SUPERVISOR]: 'C' }]]],
      ['archive', [], []],
    ]);
    expect(view.processes[0]!.matrix.rows[1]!.responsibilities).toEqual([
      { type: 'R', roleRef: RECEPTIONIST },
      { type: 'A', roleRef: SHIFT_SUPERVISOR },
    ]);
    expect(await raciView(hotelRepository(), { unit: OPERATIONS })).toEqual(view);
    expect((await raciView(hotelRepository(), { unit: RECEPTION_DESK })).roles.map((role) => role.name)).toEqual(['Receptionist']);
    expect((await raciView(hotelRepository(), { unit: 'unit-nowhere' })).roles).toEqual([]);
  });

  test('a version 2 document gives the same matrices with every role unresolved', async () => {
    const view = await raciView(hotelVersion2());
    const version3 = await raciView(hotelRepository());
    expect(view.unreadable).toEqual([]);
    expect(view.processes.map((p) => p.matrix)).toEqual(version3.processes.map((p) => p.matrix));
    expect(view.processes.every((p) => p.id === undefined)).toBe(true);
    expect(view.roles).toEqual(version3.roles.map((role) => ({ id: role.id })));
    expect((await raciView(hotelVersion2(), { unit: FRONT_OFFICE })).roles).toEqual([]);
    expect(raciViewCsv(view, 'en').split('\r\n')[0]).toBe(`Process,Id,Name,Lane,${version3.roles.map((role) => role.id).join(',')}`);
  });

  test('a version 1 document works the same', async () => {
    const [first] = processesOf(hotelVersion2());
    const { process: _process, ...document } = withProcesses(hotelVersion2(), [first!]);
    const view = await raciView(document);
    expect(view.processes.map((p) => p.matrix)).toEqual([(await raciView(hotelRepository())).processes[0]!.matrix]);
    expect(view.roles).toEqual([RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR].map((id) => ({ id })));
  });

  test('a model that cannot be read is reported, and the rest of the view is still built', async () => {
    const document = hotelRepository();
    const processes = processesOf(document).map((p) => (p.slug === 'billing' ? { ...p, model: { ...p.model, xml: '<not-bpmn' } } : p));
    const view = await raciView(withProcesses(document, processes));
    expect(view.processes.map((p) => p.slug)).toEqual(['check-in', 'check-out', 'archive']);
    expect(view.unreadable).toHaveLength(1);
    expect(view.unreadable[0]).toMatchObject({ slug: 'billing', name: 'Billing' });
    expect(view.unreadable[0]!.message).not.toBe('');
    expect(view.roles.map((role) => role.id)).toEqual([RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR]);
  });
});

describe('roleAssignments', () => {
  test('is the column of the role, per process', async () => {
    const view = await raciView(hotelRepository());
    expect(roleAssignments(view, RECEPTIONIST)).toEqual([
      {
        slug: 'check-in', id: 'process-h1chk1n0a2b3', name: 'Check-in',
        rows: [{ id: 'Task_Greet', name: 'Greet guest', letters: 'R' }, { id: 'Task_Verify', name: 'Verify booking', letters: 'R' }],
      },
      { slug: 'check-out', id: 'process-h3chk0ut6d7e', name: 'Check-out', rows: [{ id: 'Task_Close', name: 'Close the stay', letters: 'R' }] },
    ]);
    expect(roleAssignments(view, 'role-nobody')).toEqual([]);
  });
});

describe('unitTree and unitsUnder', () => {
  test('roots and children by name', () => {
    expect(shape(unitTree(HOTEL_CATALOG))).toEqual([
      ['Finance', []],
      ['Operations', [['Front office', [['Reception desk', []]]]]],
    ]);
    expect(unitsUnder(HOTEL_CATALOG, OPERATIONS)).toEqual([OPERATIONS, FRONT_OFFICE, RECEPTION_DESK]);
    expect(unitsUnder(HOTEL_CATALOG, FINANCE)).toEqual([FINANCE]);
  });

  test('a unit whose parentRef names no unit is a root', () => {
    expect(shape(unitTree(edited(FRONT_OFFICE, { parentRef: 'unit-gone' })))).toEqual([
      ['Finance', []],
      ['Front office', [['Reception desk', []]]],
      ['Operations', []],
    ]);
  });

  test('a parentRef cycle is shown broken at the repeated unit, every unit once', async () => {
    // Finance hangs from the cycle without being on it: it must stay under Operations.
    const catalog = edited(OPERATIONS, { parentRef: RECEPTION_DESK }).map((o) => (o.id === FINANCE ? { ...o, parentRef: OPERATIONS } : o));
    expect(shape(unitTree(catalog))).toEqual([
      ['Operations!', [['Finance', []], ['Front office', [['Reception desk', []]]]]],
    ]);
    expect(unitsUnder(catalog, OPERATIONS).sort()).toEqual([FINANCE, FRONT_OFFICE, OPERATIONS, RECEPTION_DESK].sort());
    expect(unitsUnder(catalog, RECEPTION_DESK)).toHaveLength(4);
    const view = await raciView(hotelRepository(catalog), { unit: FRONT_OFFICE });
    expect(view.roles.map((role) => role.name)).toEqual(['Receptionist', 'Shift supervisor', 'Billing clerk']);
  });

  test('a pure cycle is broken at its first unit by name', () => {
    // The acceptance input of #731: only Operations.parentRef = Reception desk.
    const catalog = edited(OPERATIONS, { parentRef: RECEPTION_DESK });
    expect(shape(unitTree(catalog))).toEqual([
      ['Finance', []],
      ['Front office!', [['Reception desk', [['Operations', []]]]]],
    ]);
    expect(unitsUnder(catalog, OPERATIONS)).toHaveLength(3);
  });
});

describe('raciViewCsv and raciViewWorkbook', () => {
  const roleHeaders = (name: string): string[] => [
    `${name} (${RECEPTIONIST})`, `Shift supervisor (${SHIFT_SUPERVISOR})`, `Billing clerk (${BILLING_CLERK})`, `Auditor (${AUDITOR})`, LEGACY_ROLE,
  ];
  const cells = [
    ['Check-in (check-in)', 'Task_Greet', 'Greet guest', '', 'R', '', '', '', ''],
    ['Check-in (check-in)', 'Task_Verify', 'Verify booking', '', 'R', 'A', '', '', ''],
    ['Check-in (check-in)', 'Task_Payment', 'Take payment', '', '', '', 'R', 'I', ''],
    ['Billing (billing)', 'Task_Invoice', 'Issue invoice', '', '', '', 'R', '', 'C'],
    ['Check-out (check-out)', 'Task_Close', 'Close the stay', '', 'R', 'C', '', '', ''],
    ['Archive (archive)', 'Task_File', 'File documents', '', '', '', '', 'R', ''],
  ];
  const csv = (rows: readonly (readonly string[])[]): string => rows.map((row) => `${row.join(',')}\r\n`).join('');

  test('the CSV carries the name and the id of every role; a rename changes the headers and no cell', async () => {
    const view = await raciView(hotelRepository());
    expect(raciViewCsv(view, 'en')).toBe(csv([['Process', 'Id', 'Name', 'Lane', ...roleHeaders('Receptionist')], ...cells]));
    const renamed = await raciView(hotelRepository(edited(RECEPTIONIST, { name: 'Front desk agent' })));
    expect(raciViewCsv(renamed, 'es')).toBe(csv([['Proceso', 'Id', 'Nombre', 'Carril', ...roleHeaders('Front desk agent')], ...cells]));
  });

  test('a role id that is a property of Object.prototype gets an empty cell, not the inherited value', () => {
    const row = (id: string, roleRef: string) => ({ id, name: id, cells: { [roleRef]: 'R' }, responsibilities: [{ type: 'R', roleRef }] });
    const view = {
      processes: [{ slug: 'p', name: 'P', matrix: { roles: ['constructor', 'jefe'], rows: [row('T1', 'constructor'), row('T2', 'jefe')] } }],
      roles: [{ id: 'constructor' }, { id: 'jefe' }],
      unreadable: [],
    } as unknown as RaciView;
    expect(raciViewCsv(view, 'en')).toBe(csv([['Process', 'Id', 'Name', 'Lane', 'constructor', 'jefe'], ['P (p)', 'T1', 'T1', '', 'R', ''], ['P (p)', 'T2', 'T2', '', '', 'R']]));
    expect(readWorkbook(raciViewWorkbook(view, 'en'))[0]!.rows).toHaveLength(3);
  });

  test('raciCsv: role ids constructor and __proto__ get their own cells only (#743)', () => {
    const cells = (roleRef: string): Record<string, string> => Object.assign(Object.create(null) as Record<string, string>, { [roleRef]: 'R' });
    const matrix = {
      roles: ['__proto__', 'constructor', 'jefe'],
      rows: [
        { id: 'T1', name: 'T1', cells: { ...cells('__proto__') }, responsibilities: [] },
        { id: 'T2', name: 'T2', cells: { ...cells('jefe') }, responsibilities: [] },
        { id: 'T3', name: 'T3', cells: { ...cells('constructor') }, responsibilities: [] },
      ],
    } as unknown as RaciMatrix;
    expect(raciCsv(matrix)).toBe('id,name,lane,__proto__,constructor,jefe\r\nT1,T1,,R,,\r\nT2,T2,,,,R\r\nT3,T3,,,R,\r\n');
  });

  test('a name, id or role that starts like a formula is written as text in both CSVs (#743)', () => {
    const row = { id: 'T1', name: '=HYPERLINK("http://x","y")', lane: '@lane', cells: { '-role': 'R' }, responsibilities: [] };
    const matrix = { roles: ['-role'], rows: [row] } as unknown as RaciMatrix;
    expect(raciCsv(matrix)).toBe(`id,name,lane,'-role\r\nT1,"'=HYPERLINK(""http://x"",""y"")",'@lane,R\r\n`);
    const view = {
      processes: [{ slug: 'p', name: '+P', matrix }],
      roles: [{ id: '-role', name: '=Boss' }],
      unreadable: [],
    } as unknown as RaciView;
    expect(raciViewCsv(view, 'en')).toBe(
      `Process,Id,Name,Lane,'=Boss (-role)\r\n'+P (p),T1,"'=HYPERLINK(""http://x"",""y"")",'@lane,R\r\n`,
    );
  });

  test('the workbook has the same sheet and a Roles sheet', async () => {
    const sheets = (document: ProjectDocument) => raciView(document).then((view) => readWorkbook(raciViewWorkbook(view, 'en')));
    // The reader drops a row's trailing empty cells: pad each row back to the header's width.
    const text = (rows: readonly (readonly unknown[])[]): string[][] =>
      rows.map((row) => Array.from({ length: rows[0]!.length }, (_, column) => String(row[column] ?? '')));
    const [matrix, roles] = await sheets(hotelRepository());
    expect([matrix!.name, roles!.name]).toEqual(['RACI', 'Roles']);
    expect(text(matrix!.rows)).toEqual([['Process', 'Id', 'Name', 'Lane', ...roleHeaders('Receptionist')], ...cells]);
    expect(text(roles!.rows)).toEqual([
      ['Id', 'Name', 'Unit', 'Unit id', 'In catalog'],
      [RECEPTIONIST, 'Receptionist', 'Reception desk', RECEPTION_DESK, 'yes'],
      [SHIFT_SUPERVISOR, 'Shift supervisor', 'Front office', FRONT_OFFICE, 'yes'],
      [BILLING_CLERK, 'Billing clerk', 'Finance', FINANCE, 'yes'],
      [AUDITOR, 'Auditor', '', '', 'yes'],
      [LEGACY_ROLE, '', '', '', 'no'],
    ]);
    const [renamed] = await sheets(hotelRepository(edited(RECEPTIONIST, { name: 'Front desk agent' })));
    expect(text(renamed!.rows)).toEqual([['Process', 'Id', 'Name', 'Lane', ...roleHeaders('Front desk agent')], ...cells]);
  });
});
