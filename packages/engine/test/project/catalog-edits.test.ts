/**
 * Catalog cell edits for the table (#805, RM-03 § 10): the typed columns, the cell parser with the
 * empty-cell rule, the no-op rule, and one atomic batch that lists every refused cell. On #820's
 * "Hotel tables" fixture and #822's variants.
 */
import { createHash } from 'node:crypto';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import {
  applyCatalogEdits,
  CATALOG_TABLE_COLUMNS,
  catalogColumns,
  catalogObjectText,
  decodeLilaArchive,
  encodeLila,
  formatCatalogCell,
  parseCatalogEdit,
  usageIndex,
  type CatalogEdit,
  type CatalogObject,
  type LilaPreserved,
  type ProjectDocument,
} from '../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, FINANCE, OPERATIONS, RECEPTION_DESK, RECEPTIONIST } from './fixtures/hotel.js';
import { GHOST_ROLE, hotelTables, INVOICE_TPL, KEY_ENCODER, PMS, REG_CARD } from './fixtures/hotel-tables.js';

// The same baselines as catalog-import.test.ts: they change with the engine version (the manifest names it).
const HOTEL_SHA = '8cb86bba18cf1f3b69d11c88a05efd5edd6a78dac89a8e204dfdff60f0a27b29';
const VARIANTS_SHA = '5bc3a41d1bf42a27078ec7a7ffa934d53c2e14bcdb6f31662d3f14bdc10e14dc';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function hotel(): { document: ProjectDocument; preserved: LilaPreserved } {
  return decodeLilaArchive(encodeLila(hotelTables()));
}

/** #822's variants: unknown `goal`, long text, BEL in a name, an excluded and a hand-formatted file. */
function variants(): { document: ProjectDocument; preserved: LilaPreserved } {
  const base = hotelTables();
  const catalog = [
    ...(base.catalog ?? []),
    { type: 'goal', id: 'goal-h1n0sh0w2r3k', name: 'No-show', revision: 1 },
    { type: 'unit', id: 'unit-h5l0ngd3sc9x', name: 'Housekeeping', revision: 1, description: 'x'.repeat(32_768) },
    { type: 'role', id: 'role-h9b3llb0y4t2', name: 'Bell\u0007boy', revision: 1 },
  ];
  const files = unzipSync(encodeLila({ ...base, catalog }));
  files['catalog/role/role-h0br0k3n0000.json'] = strToU8('{"type":"role","id":"role-h0br0k3n0000","name":"Broken","revision":1,"unitRef":5}\n');
  files['catalog/role/role-h0h4nd0f0rm1.json'] = strToU8('{"type":"role","id":"role-h0h4nd0f0rm1","name":"Night porter","revision":4}');
  return decodeLilaArchive(zipSync(files));
}

const object = (document: ProjectDocument, type: string, id: string): CatalogObject =>
  (document.catalog ?? []).find((o) => o.type === type && o.id === id)!;
const cell = (type: string, id: string, baseRevision: number, key: string, text: string): CatalogEdit => ({ type, id, baseRevision, key, text });
const short = (r: { index: number; type: string; id: string; key: string; reason: string }): string => `${r.index} ${r.type}/${r.id} ${r.key} ${r.reason}`;

const THREE: CatalogEdit[] = [
  cell('system', PMS, 3, 'ownerRef', AUDITOR),
  cell('system', PMS, 3, 'description', 'Front desk and rooms'),
  cell('system', KEY_ENCODER, 1, 'ownerRef', AUDITOR),
];

describe('catalogColumns', () => {
  test('PMS: #820 order, editable cells and reasons', () => {
    const { document } = hotel();
    expect(catalogColumns(object(document, 'system', PMS))).toEqual([
      { key: 'id', editable: false, reason: 'identity' },
      { key: 'name', editable: true },
      { key: 'description', editable: true },
      { key: 'revision', editable: false, reason: 'identity' },
      { key: 'ownerRef', editable: true },
      { key: 'ownerRef.name', editable: false, field: 'ownerRef', reason: 'companion' },
      { key: 'url', editable: true },
      { key: 'dependsOnRefs', editable: true },
      { key: 'dependsOnRefs.name', editable: false, listField: 'dependsOnRefs', reason: 'companion' },
      { key: 'attributes', editable: false, reason: 'edit-in-panel' },
    ]);
  });

  test('a document adds the attachment cells; a role has unitRef and no ownerRef', () => {
    const { document } = hotel();
    const doc = catalogColumns(object(document, 'document', REG_CARD));
    expect(doc.filter((c) => c.reason === 'attachment').map((c) => c.key)).toEqual(['attachment.name', 'attachment.size']);
    const role = catalogColumns(object(document, 'role', RECEPTIONIST)).map((c) => c.key);
    expect(role).toContain('unitRef');
    expect(role).not.toContain('ownerRef');
  });

  test('follows CATALOG_TABLE_COLUMNS: no second list', () => {
    const { document } = hotel();
    const columns = CATALOG_TABLE_COLUMNS as Record<string, unknown>;
    const saved = CATALOG_TABLE_COLUMNS.system;
    try {
      columns['system'] = saved.filter((c) => c.key !== 'url');
      expect(catalogColumns(object(document, 'system', PMS)).map((c) => c.key)).not.toContain('url');
    } finally {
      columns['system'] = saved;
    }
    expect(catalogColumns(object(document, 'system', PMS)).map((c) => c.key)).toContain('url');
  });

  test('an unknown type is read-only on every column', () => {
    const { document } = variants();
    const columns = catalogColumns(object(document, 'goal', 'goal-h1n0sh0w2r3k'));
    expect(columns.every((c) => !c.editable && c.reason === 'read-only')).toBe(true);
  });
});

describe('applyCatalogEdits', () => {
  test('one atomic batch: one revision step per object, updated in catalog order', async () => {
    const { document } = hotel();
    const invoice = catalogObjectText(object(document, 'document', INVOICE_TPL));
    const result = applyCatalogEdits(document, THREE);
    expect(result.refusals).toEqual([]);
    expect(result.changed).toBe(true);
    const pms = object(result.document, 'system', PMS);
    expect(pms).toMatchObject({ revision: 4, ownerRef: AUDITOR, description: 'Front desk and rooms', url: 'https://pms.example.test/' });
    expect(object(result.document, 'system', KEY_ENCODER)).toMatchObject({ revision: 2, ownerRef: AUDITOR });
    expect(result.change.updated).toEqual([`system/${KEY_ENCODER}`, `system/${PMS}`]);
    expect(result.change.wouldUpgrade).toBe(false);
    const uses = (await usageIndex(result.document)).uses;
    const count = (id: string): number => (Object.hasOwn(uses, `role/${id}`) ? uses[`role/${id}`]!.length : -1);
    expect([count(AUDITOR), count(RECEPTIONIST), count(BILLING_CLERK)]).toEqual([4, 4, 3]);
    expect(catalogObjectText(object(result.document, 'document', INVOICE_TPL))).toBe(invoice);
  });

  test('two refusals, nothing applied', () => {
    const { document } = hotel();
    const result = applyCatalogEdits(document, [
      ...THREE,
      cell('document', INVOICE_TPL, 1, 'url', 'not a url'),
      cell('role', AUDITOR, 1, 'unitRef', PMS),
    ]);
    expect(result.document).toBe(document);
    expect(result.changed).toBe(false);
    expect(result.refusals).toEqual([
      { index: 3, type: 'document', id: INVOICE_TPL, key: 'url', reason: 'invalid', message: '"url" must be an http or https URL.' },
      { index: 4, type: 'role', id: AUDITOR, key: 'unitRef', reason: 'no-reference', message: `the unitRef reference "${PMS}" matches no unit object in the catalog.` },
    ]);
  });

  test('references and `constructor` (#762)', () => {
    const { document } = hotel();
    expect(applyCatalogEdits(document, [cell('role', AUDITOR, 1, 'unitRef', 'unit-h0n0n3x1st00')]).refusals.map((r) => r.reason)).toEqual(['no-reference']);
    expect(applyCatalogEdits(document, [cell('system', PMS, 3, 'ownerRef', KEY_ENCODER)]).refusals.map((r) => r.reason)).toEqual(['no-reference']);
    const renamed = applyCatalogEdits(document, [cell('system', KEY_ENCODER, 1, 'name', 'Key encoder')]);
    expect(renamed.refusals).toEqual([]);
    expect(object(renamed.document, 'system', KEY_ENCODER)).toMatchObject({ name: 'Key encoder', revision: 2, ownerRef: GHOST_ROLE });
    const same = applyCatalogEdits(document, [cell('system', KEY_ENCODER, 1, 'ownerRef', GHOST_ROLE)]);
    expect(same).toMatchObject({ document, changed: false, refusals: [] });
  });

  test('no-op: the input document, the same bytes', () => {
    const { document, preserved } = hotel();
    const result = applyCatalogEdits(document, [
      cell('role', RECEPTIONIST, 1, 'name', ' Receptionist '),
      cell('role', RECEPTIONIST, 1, 'unitRef', RECEPTION_DESK),
      cell('role', RECEPTIONIST, 1, 'description', ''),
      cell('document', INVOICE_TPL, 1, 'description', '=HYPERLINK("https://x.test")'),
    ]);
    expect(result).toMatchObject({ document, changed: false, refusals: [] });
    expect(result.change.updated).toEqual([]);
    expect(sha(encodeLila(result.document, preserved))).toBe(HOTEL_SHA);
  });

  test('a stored empty description and an empty cell compare equal', () => {
    const { document } = hotel();
    const stored = { ...document, catalog: document.catalog!.map((o) => (o.id === AUDITOR ? { ...o, description: '' } : o)) };
    const result = applyCatalogEdits(stored, [cell('role', AUDITOR, 1, 'description', '')]);
    expect(result).toMatchObject({ document: stored, changed: false });
    expect(object(result.document, 'role', AUDITOR)).toMatchObject({ description: '', revision: 1 });
  });

  test('columns that are not typed into are refused read-only-column, nothing applied', () => {
    const { document } = hotel();
    const result = applyCatalogEdits(document, [
      cell('system', PMS, 3, 'id', 'system-h0n3w0n3id00'),
      cell('system', PMS, 3, 'revision', '9'),
      cell('system', PMS, 3, 'ownerRef.name', 'Auditor'),
      cell('document', REG_CARD, 2, 'attachment.name', 'x.pdf'),
      cell('document', INVOICE_TPL, 1, 'attributes', '[]'),
      cell('system', PMS, 3, 'name', 'PMS'),
    ]);
    expect(result).toMatchObject({ document, changed: false });
    expect(result.refusals.map((r) => [r.index, r.reason, r.token])).toEqual([
      [0, 'read-only-column', 'identity'],
      [1, 'read-only-column', 'identity'],
      [2, 'read-only-column', 'companion'],
      [3, 'read-only-column', 'attachment'],
      [4, 'read-only-column', 'edit-in-panel'],
    ]);
  });

  test('an empty cell clears; an empty name is invalid', () => {
    const { document } = hotel();
    const cleared = applyCatalogEdits(document, [cell('unit', FINANCE, 1, 'description', '')]);
    expect(cleared.refusals).toEqual([]);
    const finance = object(cleared.document, 'unit', FINANCE);
    expect(catalogObjectText(finance)).not.toContain('"description"');
    expect(finance.revision).toBe(2);
    const empty = applyCatalogEdits(document, [cell('role', RECEPTIONIST, 1, 'name', '')]);
    expect(empty).toMatchObject({ document, changed: false });
    expect(empty.refusals.map(short)).toEqual([`0 role/${RECEPTIONIST} name invalid`]);
    expect(parseCatalogEdit(object(document, 'system', PMS), 'url', '')).toEqual({ value: null });
  });

  test('a cycle inside one batch is refused, nothing applied', () => {
    const { document } = hotel();
    const result = applyCatalogEdits(document, [cell('unit', OPERATIONS, 1, 'parentRef', FINANCE), cell('unit', FINANCE, 1, 'parentRef', OPERATIONS)]);
    expect(result).toMatchObject({ document, changed: false });
    expect(result.refusals.find((r) => r.index === 1)?.reason).toBe('parent-cycle');
    // `applyCatalogBatch` refuses every row on the new cycle, so both cells are named.
    expect(result.refusals.map(short)).toEqual([`0 unit/${OPERATIONS} parentRef parent-cycle`, `1 unit/${FINANCE} parentRef parent-cycle`]);
    for (const edit of [cell('unit', OPERATIONS, 1, 'parentRef', FINANCE), cell('unit', FINANCE, 1, 'parentRef', OPERATIONS)]) {
      expect(applyCatalogEdits(document, [edit]).refusals).toEqual([]);
    }
  });

  test('refusals relayed from the batch', () => {
    const { document } = hotel();
    const one = (edit: CatalogEdit): { reason: string; message: string }[] => applyCatalogEdits(document, [edit]).refusals.map(({ reason, message }) => ({ reason, message }));
    expect(one(cell('role', RECEPTIONIST, 0, 'name', 'Front desk agent'))).toEqual([
      { reason: 'revision', message: `${RECEPTIONIST} is at revision 1, not 0: it changed since it was read.` },
    ]);
    expect(one(cell('role', RECEPTIONIST, 1, 'name', '   '))).toEqual([{ reason: 'invalid', message: '"name" must be text that is not empty.' }]);
    expect(one(cell('role', RECEPTIONIST, 1, 'unitRef', 'Front office'))).toEqual([
      { reason: 'invalid', message: '"unitRef" must be the id of an object (^[a-z0-9][a-z0-9-]{0,63}$).' },
    ]);
    expect(one(cell('unit', OPERATIONS, 1, 'parentRef', RECEPTION_DESK))).toEqual([
      { reason: 'parent-cycle', message: `unit/${RECEPTION_DESK} is unit/${OPERATIONS} or under it: as its parent it would close a parentRef cycle.` },
    ]);
  });

  test('a stale revision on one object names each of its cells', () => {
    const { document } = hotel();
    const result = applyCatalogEdits(document, [cell('system', PMS, 2, 'name', 'PMS'), cell('system', PMS, 2, 'url', 'https://pms.test/')]);
    expect(result.refusals.map(short)).toEqual([`0 system/${PMS} name revision`, `1 system/${PMS} url revision`]);
  });

  test('variants: unknown type, excluded id, hand-formatted no-op', () => {
    const { document, preserved } = variants();
    expect(applyCatalogEdits(document, [cell('goal', 'goal-h1n0sh0w2r3k', 1, 'name', 'Late')]).refusals.map((r) => r.reason)).toEqual(['read-only']);
    expect(applyCatalogEdits(document, [cell('role', 'role-h0br0k3n0000', 1, 'name', 'Fixed')]).refusals.map((r) => r.reason)).toEqual(['unknown-id']);
    const porter = object(document, 'role', 'role-h0h4nd0f0rm1');
    const edits = catalogColumns(porter).filter((c) => c.editable).map((c) => cell('role', porter.id, 4, c.key, formatCatalogCell(porter, c.key)));
    const result = applyCatalogEdits(document, edits);
    expect(result).toMatchObject({ document, changed: false, refusals: [] });
    expect(sha(encodeLila(result.document, preserved))).toBe(VARIANTS_SHA);
  });

  test('round trip: every typed cell given its own text is a no-op', () => {
    for (const { document, preserved, expected } of [{ ...hotel(), expected: HOTEL_SHA }, { ...variants(), expected: VARIANTS_SHA }]) {
      const edits: CatalogEdit[] = [];
      for (const o of document.catalog ?? []) {
        for (const c of catalogColumns(o)) if (c.editable) edits.push(cell(o.type, o.id, o.revision, c.key, formatCatalogCell(o, c.key)));
      }
      expect(edits.length).toBeGreaterThanOrEqual(40);
      const result = applyCatalogEdits(document, edits);
      expect(result).toMatchObject({ document, changed: false, refusals: [] });
      expect(sha(encodeLila(result.document, preserved))).toBe(expected);
    }
  });

  test('formatCatalogCell: numbers, JSON, attachment parts', () => {
    const { document } = hotel();
    const card = object(document, 'document', REG_CARD);
    expect(formatCatalogCell(card, 'revision')).toBe('2');
    expect(formatCatalogCell(card, 'attachment.size')).toBe('23');
    expect(formatCatalogCell(card, 'attachment.name')).toBe('Registration card.pdf');
    expect(formatCatalogCell(card, 'description')).toBe('');
    expect(formatCatalogCell(object(document, 'document', INVOICE_TPL), 'attributes')).toBe(JSON.stringify([{ name: 'Retention', value: '-7 years' }, { name: 'Format', value: 'A4; landscape' }]));
  });

  test('bounded: 5,000 cells of one object apply in well under 5 s', () => {
    const { document } = hotel();
    const edits: CatalogEdit[] = [];
    for (let i = 0; i < 5_000; i++) edits.push(cell('role', AUDITOR, 1, 'description', `note ${i}`));
    const started = performance.now();
    const result = applyCatalogEdits(document, edits);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(object(result.document, 'role', AUDITOR)).toMatchObject({ description: 'note 4999', revision: 2 });
  });
});
