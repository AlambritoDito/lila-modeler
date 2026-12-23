/**
 * The risk and control report (#987, epic #914): one `ProcessDocument`, written by `toDocx` and
 * `toHtml`, from the same functions as the screen views and the sheets, so their figures cannot
 * disagree: `riskAssessment` and `riskControlMatrix` (register, matrix), `repositorySummary`
 * (summary and gaps) and `usageOfReadable` (the processes that reference each object). Nothing is
 * assessed or counted here but the size of the matrix. Pure: no `node:*`, no clock.
 *
 * Every owner, control and missing id is written through `catalogName` (#984), which leaves a
 * person's id out unless `persons`. Text written by users is printed as written, and the message
 * of a model that cannot be read goes to `notes` only.
 */
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import { catalogName, draftsLine, indexCatalog, storedValueText, type DocBlock, type ProcessDocument } from './process-document.js';
import type { CatalogObject } from './project/catalog.js';
import { CONTROL_TOKENS } from './project/catalog-values.js';
import { repositorySummary, type SummarySection } from './project/insights-summary.js';
import { processesOf } from './project/repository.js';
import { withoutPersonValues } from './project/insights-persons.js';
import { assessmentText, checkSize, guarded, list, stateName } from './project/risk-exports.js';
import { byName, riskAssessment, riskControlMatrix } from './project/risk-views.js';
import type { ProjectDocument } from './project/types.js';
import { formatVersionOf } from './project/upgrade.js';
import { referencesOf, usageOfReadable, type Pause } from './project/usage.js';
import { version as ENGINE_VERSION } from './version.js';

/** Above this many risk × control cells the matrix is a sentence: the register has the same links. */
const MAX_MATRIX_CELLS = 20_000;
/** Control columns of one matrix table, beside the risk's. */
const MATRIX_COLUMNS = 8;

export interface RiskReportOptions {
  /** `YYYY-MM-DD`, from the caller: the engine has no clock. */
  readonly date: string;
  readonly locale?: Locale | undefined;
  /** Names the persons who hold the owner roles. Off by default: no person's name or id is read from the catalog. */
  readonly persons?: boolean | undefined;
  /** Awaited between processes. */
  readonly pause?: Pause | undefined;
}

export interface RiskReport {
  readonly doc: ProcessDocument;
  /** For the caller to show, not part of the file: one line per process that could not be read. */
  readonly notes: readonly string[];
}

/**
 * The report of a version 3 repository. Throws an `Error` for a version 1 or 2 project, and a
 * `RangeError` when it would be over the size limit of the risk exports.
 */
export async function buildRiskReport(given: ProjectDocument, options: RiskReportOptions): Promise<RiskReport> {
  const { locale = 'en', pause } = options;
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  if (formatVersionOf(given) !== 3) throw new Error(C.riskReportNeedsCatalog());
  const withoutPersons = options.persons !== true;
  const document = withoutPersons ? withoutPersonValues(given, locale) : given;
  const catalog = document.catalog ?? [];
  const summary = await repositorySummary(document, { locale, pause });
  const { index, unreadable } = await usageOfReadable(document, { locale, pause });
  const matrix = riskControlMatrix(catalog);

  const names = indexCatalog(catalog);
  const named = (type: 'role' | 'risk' | 'control', id: string): string => {
    const person = withoutPersons || names.get(type)?.objects.has(id) === true ? undefined : names.get('person')?.objects.get(id);
    if (person !== undefined) return C.riskReportIsPerson(person.name);
    const text = catalogName(names, type, id, locale, withoutPersons);
    // With no object of its type at all, a risk or control id reads bare: here it always says so.
    return names.get(type)?.objects.has(id) === true || text === C.docPersonOmitted() ? text : C.docNotInCatalog(id);
  };
  const risks = names.get('risk')?.objects;
  const controls = names.get('control')?.objects;
  const owner = (object: CatalogObject): string =>
    typeof object.ownerRef === 'string' && object.ownerRef !== '' ? named('role', object.ownerRef) : C.riskReportNone();

  const processNames = new Map(processesOf(document).map((p) => [p.slug, p.name]));
  const processesUsing = (key: string): string => {
    const slugs = new Set((index.uses[key] ?? []).flatMap((use) => ('slug' in use ? [use.slug] : [])));
    return list([...slugs].map((slug) => processNames.get(slug) ?? slug)) || C.riskReportNone();
  };
  const controlIdsOf = new Map(matrix.risks.map((risk) =>
    [risk.id, [...new Set(referencesOf(risks!.get(risk.id)!).filter((r) => r.field === 'controlRefs').map((r) => r.id))]]));
  const risksListing = new Map<string, string[]>();
  for (const [risk, ids] of controlIdsOf) {
    for (const id of ids) {
      let listing = risksListing.get(id);
      if (listing === undefined) risksListing.set(id, (listing = []));
      listing.push(named('risk', risk));
    }
  }
  const numberOf = new Map(matrix.controls.map((control, at) => [control.id, `C${at + 1}`]));

  const blocks: DocBlock[] = [
    { kind: 'title', text: C.riskReportTitle() },
    { kind: 'paragraph', label: C.riskReportRepository(), text: document.name },
    { kind: 'paragraph', text: C.docDate(options.date) },
    { kind: 'paragraph', text: C.docGeneratedBy(ENGINE_VERSION) },
    ...draftsLine(document.versions, options.locale ?? 'en'),
    ...(withoutPersons ? [{ kind: 'paragraph' as const, text: C.riskReportFreeText() }] : []),
    { kind: 'contents' },
  ];

  let landscape = false;
  const add = (block: DocBlock): void => {
    blocks.push(landscape ? { ...block, landscape } : block);
  };
  const heading = (level: 1 | 2, text: string): void => add({ kind: 'heading', level, text });
  const paragraph = (text: string): void => add({ kind: 'paragraph', text });
  /** A table, or "None": never a table without rows. */
  const table = (widths: readonly number[], headers: readonly string[], rows: readonly (readonly string[])[]): void => {
    if (rows.length === 0) paragraph(C.riskReportNone());
    else add({ kind: 'table', widths, headers, rows });
  };
  const incomplete = unreadable.length === 0 ? undefined : C.riskReportIncomplete(list(unreadable.map((p) => p.name)));
  const fromModels = (): void => {
    if (incomplete !== undefined) paragraph(incomplete);
  };
  /** The rows of a summary section; all of them are checked in a version 3 repository. */
  const rowsOf = <Row>(section: SummarySection<Row>): { rows: readonly Row[]; examined: number } => {
    if (!section.checked) throw new Error(C.riskReportNeedsCatalog());
    return section;
  };
  const uncontrolled = rowsOf(summary.elementsWithUncontrolledRisk);
  const unassessed = rowsOf(summary.risksWithoutAssessment);
  const uncovered = rowsOf(summary.risksWithoutControl);

  // On its own page, so that the cover stands apart.
  add({ kind: 'heading', level: 1, text: C.riskReportSection('summary'), pageBreakBefore: true });
  fromModels();
  const measure = (key: 'risks' | 'controls' | 'uncontrolled' | 'elements' | 'unassessed', value: string): string[] =>
    [C.riskReportMeasure(key), value, C.riskReportCounted(key)];
  table([30, 12, 58], [C.riskReportColumn('measure'), C.riskReportColumn('value'), C.riskReportColumn('counted')], [
    measure('risks', String(matrix.risks.length)),
    measure('controls', String(matrix.controls.length)),
    measure('uncontrolled', String(uncovered.rows.length)),
    measure('elements', C.riskReportOf(uncontrolled.rows.length, uncontrolled.examined)),
    measure('unassessed', C.riskReportOf(unassessed.rows.length, unassessed.examined)),
  ]);

  landscape = true;
  heading(1, C.riskReportSection('register'));
  fromModels();
  table(
    [18, 12, 11, 11, 11, 8, 18, 11],
    [T.riskName(), T.riskId(), T.riskOwner(), T.riskInherent(), T.riskResidual(), T.riskAssessedOn(), T.riskControls(), T.riskProcesses()],
    matrix.risks.map(({ id }) => {
      const risk = risks!.get(id)!;
      return [
        named('risk', id),
        id,
        owner(risk),
        assessmentText(catalog, id, 'inherent', T),
        assessmentText(catalog, id, 'residual', T),
        typeof risk.assessedOn === 'string' ? risk.assessedOn : T.riskUndated(),
        list(controlIdsOf.get(id)!.map((control) => named('control', control))) || C.riskReportNone(),
        processesUsing(`risk/${id}`),
      ];
    }),
  );
  await pause?.();

  heading(1, C.riskReportSection('matrix'));
  const size = matrix.risks.length * matrix.controls.length;
  if (size === 0) paragraph(C.riskReportNone());
  else if (size > MAX_MATRIX_CELLS) paragraph(C.riskReportMatrixTooLarge(matrix.risks.length, matrix.controls.length));
  else {
    paragraph(C.riskReportMatrixKey());
    for (let from = 0; from < matrix.controls.length; from += MATRIX_COLUMNS) {
      const columns = matrix.controls.slice(from, from + MATRIX_COLUMNS);
      paragraph(list(columns.map((control) => `${numberOf.get(control.id)!} = ${named('control', control.id)}`)));
      table(
        [28, ...columns.map(() => 9)],
        [T.riskName(), ...columns.map((control) => numberOf.get(control.id)!)],
        matrix.risks.map((risk, r) => [named('risk', risk.id), ...matrix.cells[r]!.slice(from, from + MATRIX_COLUMNS).map((on) => (on ? 'x' : ''))]),
      );
    }
  }

  heading(1, C.riskReportSection('controls'));
  fromModels();
  const set = (value: unknown, tokens: readonly string[], say: (token: string) => string): string =>
    storedValueText(value, tokens, say, locale) || C.riskReportNotSet();
  table(
    [5, 16, 13, 8, 11, 9, 5, 9, 16, 8],
    [
      C.riskReportColumn('number'), C.riskReportColumn('name'), C.riskReportColumn('id'), C.docRiskKind(), C.riskReportColumn('method'),
      C.docRiskFrequencyHeader(), C.docRiskKey(), T.riskOwner(), C.riskReportColumn('risks'), T.riskProcesses(),
    ],
    matrix.controls.map(({ id }) => {
      const control = controls!.get(id)!;
      return [
        numberOf.get(id)!,
        named('control', id),
        id,
        set(control.kind, CONTROL_TOKENS.kind, C.docRiskControlKind),
        set(control.method, CONTROL_TOKENS.method, C.riskReportMethod),
        set(control.frequency, CONTROL_TOKENS.frequency, C.docRiskFrequency),
        typeof control.key === 'boolean' ? (control.key ? T.raciViewYes() : T.raciViewNo()) : C.riskReportNotSet(),
        owner(control),
        list(risksListing.get(id) ?? []) || C.riskReportNone(),
        processesUsing(`control/${id}`),
      ];
    }),
  );
  await pause?.();

  landscape = false;
  heading(1, C.riskReportSection('gaps'));
  heading(2, C.riskReportGap('risks'));
  table([60, 40], [T.riskName(), T.riskId()], uncovered.rows.map(({ id }) => [named('risk', id), id]));

  heading(2, C.riskReportGap('elements'));
  fromModels();
  table(
    [25, 30, 45],
    [T.riskProcess(), C.riskReportColumn('element'), T.riskRisks()],
    uncontrolled.rows.map((row) => [
      row.processName,
      row.processLevel ? T.riskProcessLevel() : row.elementName || row.element,
      list(row.risks.map((risk) => named('risk', risk.id!))),
    ]),
  );

  heading(2, C.riskReportGap('controls'));
  table(
    [8, 57, 35],
    [C.riskReportColumn('number'), C.riskReportColumn('name'), C.riskReportColumn('id')],
    matrix.controlsWithoutRisks.map((id) => [numberOf.get(id)!, named('control', id), id]),
  );

  heading(2, C.riskReportGap('references'));
  fromModels();
  table(
    [12, 30, 33, 25],
    [C.docType(), C.riskReportColumn('missing'), C.riskReportColumn('writtenIn'), C.riskReportColumn('element')],
    rowsOf(summary.unresolvedReferences).rows.flatMap((row) => {
      if (row.type !== 'risk' && row.type !== 'control') return [];
      const omitted = named(row.type, row.id!) === C.docPersonOmitted();
      const target = [row.type === 'risk' ? C.docRisk() : C.docRiskControl(), omitted ? C.docPersonOmitted() : row.id!];
      return 'element' in row
        ? [[...target, row.processName, row.elementName || row.element]]
        // Only a risk lists another of the two.
        : [[...target, C.riskReportCatalog(named('risk', row.source.id!)), '—']];
    }),
  );

  heading(1, C.riskReportSection('unassessed'));
  table(
    [26, 22, 17, 18, 17],
    [T.riskName(), T.riskId(), T.riskInherent(), C.riskReportColumn('reason'), T.riskResidual()],
    unassessed.rows.map((row) => {
      // `not assessed` and a missing scale say why by themselves.
      const why = row.reason === undefined ? '—' : C.riskReportReason(row.reason);
      const residual = riskAssessment(catalog, row.id, 'residual');
      return [
        named('risk', row.id),
        row.id,
        stateName(T, row.state),
        why,
        residual.reason === undefined
          ? assessmentText(catalog, row.id, 'residual', T)
          : `${stateName(T, residual.state)}: ${C.riskReportReason(residual.reason)}`,
      ];
    }),
  );

  if (!withoutPersons) {
    heading(1, C.riskReportSection('holders'));
    table([35, 65], [C.riskReportColumn('role'), C.riskReportColumn('persons')], holderRows(catalog, matrix, named, C.riskReportNone()));
  }

  // The size guard of the risk exports: counted first, then a cell over the limit says so.
  const sheets = blocks.flatMap((block) => (block.kind === 'table' ? [{ name: '', headers: block.headers, rows: block.rows }] : []));
  checkSize(sheets, T);
  const report = { lossy: [], tooLong: [] };
  let sheet = 0;
  const written = blocks.map((block): DocBlock =>
    block.kind === 'table' ? { ...block, rows: guarded(sheets[sheet++]!, false, report, T).rows as string[][] } : block);

  return {
    doc: { locale, title: `${C.riskReportTitle()}: ${document.name}`, blocks: written },
    notes: unreadable.map((p) => C.riskReportUnreadable(p.name, p.slug, p.message)),
  };
}

/**
 * One row per role that owns a risk or a control: the persons in a position of that role, as
 * `roleHolders` finds them, built in one pass over the catalog instead of one per role.
 */
function holderRows(
  catalog: readonly CatalogObject[],
  matrix: ReturnType<typeof riskControlMatrix>,
  named: (type: 'role', id: string) => string,
  none: string,
): string[][] {
  const owned = new Set([...matrix.risks, ...matrix.controls].map((o) => o.id));
  const owners = new Set<string>();
  const roles = new Map<string, CatalogObject>();
  const rolesOfPosition = new Map<string, readonly string[]>();
  const persons: CatalogObject[] = [];
  const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  for (const object of catalog) {
    if ((object.type === 'risk' || object.type === 'control') && owned.has(object.id) && typeof object.ownerRef === 'string') owners.add(object.ownerRef);
    else if (object.type === 'role') roles.set(object.id, object);
    else if (object.type === 'position') rolesOfPosition.set(object.id, idsOf(object.roleRefs));
    else if (object.type === 'person') persons.push(object);
  }
  const holders = new Map<string, string[]>();
  for (const person of persons.sort(byName)) {
    const held = new Set(idsOf(person.positionRefs).flatMap((position) => rolesOfPosition.get(position) ?? []));
    for (const role of held) {
      let of = holders.get(role);
      if (of === undefined) holders.set(role, (of = []));
      of.push(person.name);
    }
  }
  return [...owners]
    .flatMap((id) => roles.get(id) ?? [])
    .sort(byName)
    .map((role) => [named('role', role.id), list(holders.get(role.id) ?? []) || none]);
}
