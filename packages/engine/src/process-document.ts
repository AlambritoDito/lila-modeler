/**
 * Process document (#454): the classroom deliverable, laid out the way Bizagi's «Publish to Word»
 * does it — cover, diagram, process description, one section per element in flow order grouped by
 * lane, then the scenario and the results — written as a Word file (`toDocx`) or a single
 * self-contained HTML page (`toHtml`) from **one** document model, so both carry the same text.
 *
 * Pure, like `xlsx-report.ts`: no DOM, no `node:*`, no clock (the date comes from the caller), so
 * the same inputs always give the same bytes. The diagram arrives as PNG bytes the host already
 * rasterised (the web's paper export of #451) and/or as SVG text (`renderSvg` of
 * `bpmn/render-svg.ts`, #538, for hosts with no browser). The HTML prefers the SVG; Word only
 * takes the PNG, so a document built from the SVG alone has no diagram in its `.docx`.
 *
 * ponytail: no rasteriser in the engine. `@resvg/resvg-wasm` renders no text without a TTF/OTF
 * font handed to it (it cannot read system fonts, and the woff/woff2 files of `@fontsource` are
 * not accepted), so it would mean shipping a 2.5 MB wasm plus a font. Upgrade path: a node-only
 * `svgToPng` with resvg and a bundled OFL font, when a Word diagram without the app is needed.
 *
 * The `.docx` is hand-written WordprocessingML zipped with `fflate`, the same approach as
 * `xlsx.ts`:
 *
 * ```
 * [Content_Types].xml           rels, xml and png defaults; document and styles overrides
 * _rels/.rels                   package -> word/document.xml
 * word/_rels/document.xml.rels  rId1 -> styles.xml, rId2 -> media/diagram.png (only with a diagram),
 *                               rId3… -> media/chart-1.png… (only with a run and its charts, #460)
 * word/styles.xml               Normal, Title, heading 1/2 (outline levels 0/1), the two tables
 * word/document.xml             the blocks, A4 with 1-inch margins
 * word/media/diagram.png        the diagram, when there is one
 * word/media/chart-N.png        the charts of the run that come as PNG, rasterised by the host like
 *                               the diagram; a chart given only as SVG (`chartsSvg`, #636) is in
 *                               the HTML alone
 * ```
 *
 * Reports (#984) add, all optional: heading level 3, a `contents` block, anchors on headings and
 * table rows with links per cell, page breaks and landscape runs, and names of persons left out.
 * A document that uses none of them is written as before them, byte for byte; one that does is
 * recognised by `isReport` and also gets a TOC style, `w:cantSplit` rows, stored (uncompressed)
 * PNG media and, in HTML, `<main>` and `th scope`.
 *
 * ponytail: a `contents` block is a `TOC` field with a cached result and no page numbers, and no
 * `w:updateFields`, which makes Word ask on every open; Word adds the numbers when the reader
 * updates the field. The process document has none: Word's navigation pane already lists its
 * headings.
 */

import { CELL_LINES, pieces, WIDE, type Cell } from './cell-lines.js';
import { own } from './core/own.js';
import { strFromU8, strToU8, zipSync } from 'fflate';

import type { Annotations, CatalogReference, ElementLabel, RefKind, Refs } from './bpmn/annotate.js';
import { categoryOf, effectiveAttributes, type ElementCategory } from './bpmn/attributes.js';
import type { SubprocessInfo } from './bpmn/parse.js';
import type { ProcessIR } from './core/ir.js';
import type { RunResult } from './core/result.js';
import { messages, type Locale } from './messages/index.js';
import { externalUnits } from './project/external-units.js';
import { isSilentWhenAbsent, type CatalogObject, type KnownCatalogType } from './project/catalog.js';
import { CONTROL_TOKENS } from './project/catalog-values.js';
import { byName, riskAssessment, type RiskBasis } from './project/risk-views.js';
import { isExpired, type VersionCard, type VersionIntegrity } from './project/versions.js';
// Type only: `raci-view.ts` imports this module.
import type { RoleAssignments } from './project/raci-view.js';
import { expectedTypeOf, referencesOf } from './project/usage.js';
import type { ResolvedScenario } from './scenario.js';
import { version as ENGINE_VERSION } from './version.js';
import { parametersSheet, resourceNamesOf, scenarioSheets } from './xlsx-report.js';
import { escapeMarkup, xmlSafe } from './format.js';
import { escapeXml, FIXED_MTIME, type CellFormat, type CellValue, type SheetSpec } from './xlsx.js';

/** One block of the document, in reading order. Table cells are already text. */
export type DocBlock = (
  | { readonly kind: 'title'; readonly text: string }
  | {
      readonly kind: 'heading';
      readonly level: 1 | 2 | 3;
      readonly text: string;
      /** What a cell's link names to reach this heading. Never written: the file gets `_Toc1`, `_Toc2`… */
      readonly anchor?: string;
      readonly pageBreakBefore?: boolean;
    }
  /** `wrap`: the HTML breaks a word too long for the line, as Word does (the name of a version). */
  | { readonly kind: 'paragraph'; readonly text: string; readonly label?: string; readonly wrap?: boolean }
  /** The diagram, or with `chart` the chart at that index of `ProcessDocument.charts`. */
  | {
      readonly kind: 'image';
      readonly alt: string;
      readonly chart?: number;
      /** Twips of the page's text height the picture leaves free, for what sits above it (`pictureScale`). */
      readonly room?: number;
    }
  | {
      readonly kind: 'table';
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      /**
       * Relative column widths, one per header (#987). With them the columns keep their share of the
       * page and a long unbroken text wraps inside its cell; without them they are equal in Word
       * and sized by their content in HTML.
       */
      readonly widths?: readonly number[];
      /** In Word, without `widths`: a column whose word would make a row as tall as a page is widened (#1083). */
      readonly fit?: boolean;
      /** Its long cells already go on more rows: the Word writer continues those of the other tables. */
      readonly continued?: boolean;
      /** An `anchor` per row, by row index; `undefined` for a row nothing links to. */
      readonly rowAnchors?: readonly (string | undefined)[];
      /**
       * `links[row][column]`: the `anchor` that cell links to, or several texts, each with its own,
       * written joined by `, ` in place of the cell's. An anchor no block has is plain text.
       */
      readonly links?: readonly (readonly (string | readonly CellLink[] | undefined)[] | undefined)[];
    }
  /** The level 1 headings of the whole document, each a link to it. With `title`, on a new page under it. */
  | { readonly kind: 'contents'; readonly title?: string }
) & {
  /** Consecutive blocks with this mark are printed on landscape pages of their own. */
  readonly landscape?: boolean;
};

/** One of the links of a cell that holds several. */
export interface CellLink {
  readonly text: string;
  readonly anchor?: string | undefined;
}

export interface ProcessDocument {
  /**
   * HTML only: printed with the page and picture sizes of the Word file, so that a picture is at
   * the same scale in both.
   */
  readonly paged?: boolean;
  readonly locale: Locale;
  readonly title: string;
  /** The diagram; only present when the bytes are a PNG (its size is read from the header). */
  readonly png?: Uint8Array;
  /** The diagram as an `<svg>` element (#538): used by `toHtml` before `png`, ignored by `toDocx`. */
  readonly svg?: string;
  /**
   * The charts of the run (#460), each a PNG and/or SVG text (#636); `image` blocks point into it
   * with `chart`. `toHtml` prefers the SVG; `toDocx` takes only the PNG and skips SVG-only charts.
   */
  readonly charts?: readonly DocumentChartImage[];
  readonly blocks: readonly DocBlock[];
}

/** A chart of the document: at least one of the two. */
export interface DocumentChartImage {
  readonly png?: Uint8Array;
  /** A standalone `<svg>` element, e.g. from `chartsSvg` (#636). */
  readonly svg?: string;
  /** Its size at 100 %, in pixels, when the PNG is not at 1×; without it, the PNG's own. */
  readonly size?: readonly [number, number];
}

/**
 * A chart of the run (#460), with the text a reader gets instead: a PNG the host already
 * rasterised, or SVG text (`chartsSvg` of `charts.ts`, #636), or both.
 */
export interface DocumentChart extends DocumentChartImage {
  readonly alt: string;
}

export interface ProcessDocumentInput {
  /** The origin lines, after «Generated by …» (`versionOriginLines`, `draftOriginLines`). */
  readonly origin?: readonly string[] | undefined;
  readonly ir: ProcessIR;
  /** `readAnnotations(xml)`, keyed by the ids of the `.bpmn` file. */
  readonly annotations: Readonly<Record<string, Annotations>>;
  /**
   * `readTextNotes(xml)` (#645): the text annotations, keyed like `annotations`. Each element
   * lists its own; the ones on an element without a section, or on nothing, go under the
   * process description.
   */
  readonly textNotes?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly title: string;
  /** `YYYY-MM-DD`, from the caller: the engine has no clock. */
  readonly date: string;
  readonly locale?: Locale;
  readonly png?: Uint8Array;
  /** The diagram as SVG text, e.g. `renderSvg(xml)`; only the HTML shows it (Word needs `png`). */
  readonly svg?: string;
  /** `parseBpmn(xml).subprocesses`: names and lanes of the flattened sub-processes. */
  readonly subprocesses?: Readonly<Record<string, SubprocessInfo>> | undefined;
  /** `parseBpmn(xml).lanes` and `.pool`: where the lanes' and the pool's extended attributes are (#509). */
  readonly lanes?: Readonly<Record<string, string>> | undefined;
  readonly pool?: string | undefined;
  /**
   * `parseBpmn(xml).nodeLanes`, `.laneParents` and `.poolName` (#516): lanes grouped by id, not by
   * name, with their hierarchy, and the pool under a heading of its own. Without `nodeLanes` the
   * lanes group by `Node.lane`, their label, as hand-built inputs carry nothing else.
   */
  readonly nodeLanes?: Readonly<Record<string, string>> | undefined;
  readonly laneParents?: Readonly<Record<string, string>> | undefined;
  readonly poolName?: string | undefined;
  /** `parseBpmn(xml).types`: the BPMN type of each node, which the IR flattens (#509). */
  readonly types?: Readonly<Record<string, string>> | undefined;
  readonly scenario?: ResolvedScenario;
  /** A run of `scenario`; ignored without it. */
  readonly result?: RunResult;
  /**
   * Charts of that run (#460), placed at the top of the results section in this order. Ignored
   * without a `result`: no run, no charts. Bytes that are not a PNG are dropped, and a chart with
   * neither a PNG nor an SVG is left out.
   */
  readonly charts?: readonly DocumentChart[];
  /**
   * The catalog of a version 3 repository (#733): with it the responsibilities and the `lila:*Ref`
   * lines read names instead of ids (see `catalogName`). Without it they read the ids as written,
   * which is what a version 1 or 2 project gets: its hand-typed ids are not marked.
   */
  readonly catalog?: readonly CatalogObject[] | undefined;
  /**
   * For reports (#984): a reference that holds a person's id where another type is expected reads
   * as "a person (name left out)", never the id. Text written by users is printed as written.
   */
  readonly withoutPersons?: boolean;
}

/** The objects of one type: by id, and how many share each name. */
export interface TypeIndex {
  readonly objects: Map<string, CatalogObject>;
  readonly names: Map<string, number>;
}

/** Built once per document, so that a reference never scans the catalog. */
export function indexCatalog(catalog: readonly CatalogObject[]): ReadonlyMap<string, TypeIndex> {
  const types = new Map<string, TypeIndex>();
  for (const object of catalog) {
    let index = types.get(object.type);
    if (index === undefined) types.set(object.type, (index = { objects: new Map(), names: new Map() }));
    if (!index.objects.has(object.id)) index.objects.set(object.id, object);
    index.names.set(object.name, (index.names.get(object.name) ?? 0) + 1);
  }
  return types;
}

/**
 * How a reference of `kind` to `id` reads against the catalog (#733, RM-01 § 3.1): the name of the
 * object of the type the reference expects; `Name (id)` when two objects of that type share the
 * name; the id marked as not in the catalog when no object of that type has it. A `riskRef`,
 * `controlRef` or `kpiRef` stays the bare id while the catalog holds no object of its type: those
 * ids were typed before this build knew the type, so their absence says nothing (`isSilentWhenAbsent`).
 *
 * `kind` is a BPMN reference kind or, for a catalog field (`unitRef`, `roleRefs`…), the type itself.
 * With `withoutPersons` (#984) an id no object of that type has, but a `person` object has or that
 * starts with `person-`, is not printed. The report builders write every catalog reference here.
 * With `explicit` (#985) no id is ever bare: what is not in the catalog always says so.
 */
export function catalogName(
  catalog: ReadonlyMap<string, TypeIndex>,
  kind: CatalogReference['kind'] | KnownCatalogType,
  id: string,
  locale: Locale,
  withoutPersons = false,
  explicit = false,
): string {
  // `expectedTypeOf` has nothing for a type name, which is then the type.
  const type = expectedTypeOf({ kind: kind as CatalogReference['kind'] }) ?? kind;
  const ofType = catalog.get(type);
  const found = ofType?.objects.get(id);
  if (found === undefined && withoutPersons && (id.startsWith('person-') || catalog.get('person')?.objects.has(id) === true)) {
    return messages(locale).cli.docPersonOmitted();
  }
  if (ofType === undefined && !explicit && isSilentWhenAbsent(type)) return id;
  if (found === undefined) return messages(locale).cli.docNotInCatalog(id);
  return ofType!.names.get(found.name)! > 1 ? `${found.name} (${id})` : found.name;
}

/**
 * A catalog value Lila has words for, as the process document, the manual and the risk report say it
 * (#1082, #1209): `say` of one of `tokens`. Anything else is never printed, as it may name a person: it reads as left out when
 * `withoutPersonValues` put its label there, else as a value Lila does not know. '' when nothing is
 * stored.
 */
export function storedValueText(value: unknown, tokens: readonly unknown[], say: (token: string) => string, locale: Locale): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' && tokens.includes(value)) return say(value);
  const C = messages(locale).cli;
  // The label of `withoutPersonValues` reads the same as `docPersonOmitted`.
  return value === C.docPersonOmitted() ? value : C.docUnknownValue();
}

/** The process or one element, with its `lila:*Ref` ids. */
interface RiskScope {
  /** The element's id; absent for the process. */
  readonly id?: string;
  readonly heading: string;
  readonly refs: Refs;
}

/** Characters one Controls cell may hold, and all the cells of the section: a risk with many controls, referenced by many elements, must not multiply without a bound. */
const RISK_CELL_CHARS = 4_000;
const RISK_SECTION_CHARS = 2_000_000;

/**
 * The "Risks and controls" section (#779, RM-03 § 5.2, § 6.3–6.4): per scope, a table of its risks
 * and one of its controls. The assessment states are `riskAssessment`'s, so the document and the
 * heatmap cannot disagree. Empty while the catalog holds no risk and no control.
 */
function riskSection(
  catalog: readonly CatalogObject[],
  index: ReadonlyMap<string, TypeIndex>,
  scopes: readonly RiskScope[],
  locale: Locale,
  withoutPersons: boolean,
  chapter: boolean,
): DocBlock[] {
  const risks = index.get('risk')?.objects;
  const controls = index.get('control')?.objects;
  if (risks === undefined && controls === undefined) return [];
  const C = messages(locale).cli;
  const named = (kind: CatalogReference['kind'], id: string): string => catalogName(index, kind, id, locale, withoutPersons);
  // In the section an id with no object always says so: its empty cells would read as "not judged".
  const listed = (kind: 'riskRef' | 'controlRef', id: string): string =>
    (kind === 'riskRef' ? risks : controls)?.has(id) === true || (withoutPersons && named(kind, id) === C.docPersonOmitted())
      ? named(kind, id)
      : C.docNotInCatalog(id);
  const owner = (object: CatalogObject): string =>
    typeof object.ownerRef === 'string' && object.ownerRef !== '' ? named('responsibility', object.ownerRef) : '';
  const sorted = (ids: readonly string[], objects: ReadonlyMap<string, CatalogObject> | undefined): string[] =>
    [...new Set(ids)]
      .filter((id) => id !== '')
      .map((id) => ({ type: '', id, name: objects?.get(id)?.name ?? id, revision: 0 }))
      .sort(byName)
      .map((o) => o.id);

  const assessment = (risk: CatalogObject, basis: RiskBasis): string => {
    const at = riskAssessment(catalog, risk.id, basis);
    if (at.state === 'not-assessed') return C.docRiskNotAssessed();
    if (at.state === 'placed') {
      const scale = index.get('risk-scale')!.objects.get(risk.scaleRef as string)!;
      const label = (levels: unknown, level: number): string => String((levels as readonly string[])[level - 1]);
      const band = at.band === null || at.band === undefined ? '' : ` (${at.band})`;
      return `${at.likelihood} ${label(scale.likelihoodLevels, at.likelihood!)} × ${at.impact} ${label(scale.impactLevels, at.impact!)} = ${at.score}${band}`;
    }
    const state = at.state === 'not-placeable' ? C.docRiskNotPlaceable() : C.docRiskScaleNotInCatalog();
    return at.likelihood === undefined || at.impact === undefined ? state : `${state} (${at.likelihood}, ${at.impact})`;
  };

  const controlNames = (risk: CatalogObject): string => {
    const ids = sorted(referencesOf(risk).filter((r) => r.field === 'controlRefs').map((r) => r.id), controls);
    let text = '';
    for (const [at, id] of ids.entries()) {
      const next = at === 0 ? listed('controlRef', id) : `${text}, ${listed('controlRef', id)}`;
      if (at > 0 && next.length > RISK_CELL_CHARS) return `${text}, ${C.docRiskMore(ids.length - at)}`;
      text = next;
    }
    return text;
  };

  const riskRows = new Map<string, readonly string[]>();
  const riskRow = (id: string): readonly string[] => {
    let row = riskRows.get(id);
    if (row === undefined) {
      const risk = risks?.get(id);
      row = risk === undefined
        ? [listed('riskRef', id), '', '', '', '']
        : [listed('riskRef', id), owner(risk), assessment(risk, 'inherent'), assessment(risk, 'residual'), controlNames(risk)];
      riskRows.set(id, row);
    }
    return row;
  };
  const controlRow = (id: string): readonly string[] => {
    const control = controls?.get(id);
    if (control === undefined) return [listed('controlRef', id), '', '', '', ''];
    return [
      listed('controlRef', id),
      owner(control),
      storedValueText(control.kind, CONTROL_TOKENS.kind, C.docRiskControlKind, locale),
      storedValueText(control.frequency, CONTROL_TOKENS.frequency, C.docRiskFrequency, locale),
      control.key === true ? C.docRiskKey() : '',
    ];
  };

  const blocks: DocBlock[] = [];
  let left = RISK_SECTION_CHARS;
  let omitted = 0;
  const headings = new Map<string, number>();
  for (const { heading } of scopes) headings.set(heading, (headings.get(heading) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const { id, heading, refs } of scopes) {
    seen.set(heading, (seen.get(heading) ?? 0) + 1);
    const tables: DocBlock[] = [];
    const table = (headers: readonly string[], ids: readonly string[], rowOf: (id: string) => readonly string[]): void => {
      const rows: (readonly string[])[] = [];
      for (const id of ids) {
        // Once one row does not fit, no later one is written: the count below says how many.
        const row = omitted > 0 ? undefined : rowOf(id);
        const cost = row === undefined ? Infinity : row.reduce((sum, cell) => sum + cell.length + 20, 0);
        if (row === undefined || cost > left) omitted += 1;
        else {
          left -= cost;
          rows.push(row);
        }
      }
      if (rows.length > 0) tables.push({ kind: 'table', headers, rows });
    };
    table([C.docRisk(), C.docRiskOwner(), C.docRiskInherent(), C.docRiskResidual(), C.docRiskControls()], sorted(refs.riskRef ?? [], risks), riskRow);
    table([C.docRiskControl(), C.docRiskOwner(), C.docRiskKind(), C.docRiskFrequencyHeader(), C.docRiskKey()], sorted(refs.controlRef ?? [], controls), controlRow);
    if (tables.length === 0) continue;
    // Elements that share a name, or are named like the process's heading, get their id; in a
    // chapter of the manual (#985), their number.
    const mark = chapter ? seen.get(heading)! : id;
    blocks.push({ kind: 'heading', level: 2, text: id !== undefined && headings.get(heading)! > 1 ? `${heading} (${mark})` : heading });
    for (const block of tables) blocks.push(block);
  }
  if (omitted > 0) blocks.push({ kind: 'paragraph', text: C.docRiskTruncated(omitted) });
  return blocks.length === 0 ? [] : [{ kind: 'heading', level: 1, text: C.docRisks() }, ...blocks];
}

/**
 * Node ids in flow order: breadth-first from the nodes with no incoming flow (and not attached to
 * a task), in key order; a visited node queues its boundary events first, then the targets of its
 * outgoing flows. Nodes the walk never reaches go last, in key order.
 */
export function flowOrder(ir: ProcessIR): string[] {
  const ids = Object.keys(ir.nodes);
  const boundaries = new Map<string, string[]>();
  for (const id of ids) {
    const host = ir.nodes[id]!.attachedTo;
    if (host !== undefined) boundaries.set(host, [...(boundaries.get(host) ?? []), id]);
  }
  const queue = ids.filter((id) => ir.nodes[id]!.incoming.length === 0 && ir.nodes[id]!.attachedTo === undefined);
  const seen = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!;
    const node = ir.nodes[id];
    if (seen.has(id) || node === undefined) continue;
    seen.add(id);
    queue.push(...(boundaries.get(id) ?? []));
    // ADR-033 § 6: a boundary on a sub-process comes with the nodes inside it.
    const chain = new Set<string>();
    for (let s = node.subprocessId; s !== undefined && ir.subprocesses !== undefined && !chain.has(s); s = ir.subprocesses[s]?.parent) {
      chain.add(s);
      queue.push(...(boundaries.get(s) ?? []));
    }
    for (const flow of node.outgoing) {
      const to = ir.flows[flow]?.to;
      if (to !== undefined) queue.push(to);
    }
  }
  return [...seen, ...ids.filter((id) => !seen.has(id))];
}

/** The extended-attribute element type of each IR node type, when the BPMN type is not known (#509). */
const NODE_CATEGORY: Record<ProcessIR['nodes'][string]['type'], ElementCategory> = {
  start: 'event', end: 'event', terminate: 'event', timer: 'event', throw: 'event', errorBoundary: 'event',
  task: 'task',
  xor: 'gateway', or: 'gateway', and: 'gateway', eventGateway: 'gateway',
};

/** A cell as the reader sees it in the spreadsheet: `0.###` numbers and `0.00%` fractions. */
function cellText(value: CellValue, format?: CellFormat): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  if (format === 'percent') return `${(value * 100).toFixed(2)}%`;
  return String(Math.round(value * 1000) / 1000);
}

function tableOf(sheet: SheetSpec): DocBlock {
  return {
    kind: 'table',
    fit: true,
    headers: sheet.headers,
    rows: sheet.rows.map((row, index) => {
      const formats = sheet.rowFormats?.[index] ?? sheet.formats ?? [];
      return row.map((value, column) => cellText(value, formats[column]));
    }),
  };
}

/** `[width, height]` of a PNG from its IHDR chunk, or `null` if the bytes are not a PNG. */
function pngSize(png: Uint8Array | undefined): readonly [number, number] | null {
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
  if (png === undefined || png.length < 24 || SIGNATURE.some((byte, index) => png[index] !== byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

/**
 * The document model. Only the simulated process is documented (the IR is one pool).
 *
 * ponytail: the other participants of a collaboration (a context pool such as the customer of
 * `examples/pedido`) are left out, as they are out of the simulation. Upgrade path: parse each
 * `bpmn:process` of the file and emit one chapter per pool.
 */
export function buildProcessDocument(input: ProcessDocumentInput): ProcessDocument {
  return build(input);
}

/** One row of `raciMatrix`: an element of the document that has responsibilities. */
export interface RaciRow {
  /** The element's id as written in the `.bpmn` file. */
  readonly id: string;
  /** Its heading in the document: the name, or the id when it has none. */
  readonly name: string;
  /** Its lane as the document titles it, when it has one. */
  readonly lane?: string;
  /** Its `lila:responsibility` entries in file order, exactly what the document lists. */
  readonly responsibilities: readonly { readonly type: string; readonly roleRef: string }[];
  /** Role → its types on this element, joined with `, ` in file order (`R`, or `A, C`). */
  readonly cells: Readonly<Record<string, string>>;
}

/** The RACI matrix of a process (#99): roles as columns, elements as rows. */
export interface RaciMatrix {
  /** Every `roleRef`, in order of first appearance along the rows. */
  readonly roles: readonly string[];
  readonly rows: readonly RaciRow[];
}

/**
 * The RACI matrix the process document carries (#99): the elements the document has a section for
 * (nodes and flattened sub-processes), in the document's own order, that have at least one
 * `lila:responsibility`. Built by the same walk as `buildProcessDocument`, so the two cannot
 * disagree on which elements, in which order, with which responsibilities.
 */
export function raciMatrix(input: ProcessDocumentInput): RaciMatrix {
  const rows: RaciRow[] = [];
  const roles: string[] = [];
  build(input, (row) => {
    if (row.responsibilities.length === 0) return;
    const cells: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const { type, roleRef } of row.responsibilities) {
      if (!roles.includes(roleRef)) roles.push(roleRef);
      cells[roleRef] = Object.hasOwn(cells, roleRef) ? `${cells[roleRef]}, ${type}` : type;
    }
    rows.push({ ...row, cells: { ...cells } });
  });
  return { roles, rows };
}

/** What a section of the document says about its element beyond its RACI row (#821, `elementTable`). */
export interface SectionDetails {
  /** The BPMN local name, first letter lower-cased (`callActivity`); the IR category without `types`. */
  readonly type: string;
  /** The name of the flattened sub-process the element is in. */
  readonly subprocess?: string;
  /** The name of the element a boundary event is attached to, as the document reads it. */
  readonly attachedTo?: string;
  readonly documentation?: string;
  /** The element's `lila:*Ref` ids, raw (`Annotations.refs`). */
  readonly refs: Refs;
  /** What it uses and makes (RM-08 § 5), as `Annotations` has them; no section of the document says it. */
  readonly uses?: Annotations['uses'];
  readonly makes?: Annotations['makes'];
  /** Its extended attributes, as the document lists them. */
  readonly attributes: readonly { readonly name: string; readonly value: string }[];
}

/**
 * Called once per section, in the document's order. The details come as a second argument so the
 * rows of `raciMatrix`, which spreads the first, stay as they are.
 */
export type SectionVisitor = (row: Omit<RaciRow, 'cells'>, details: SectionDetails) => void;

/** How `build` writes a process as a chapter of the manual (#985). */
export interface ChapterOptions {
  /** `readElementLabels` of the model. */
  readonly chapter?: ReadonlyMap<string, ElementLabel> | undefined;
  /** Elements that a KPI value names, linked to it or not. */
  readonly measured?: ReadonlySet<string> | undefined;
  /** Filled by `build`: by id, what a table calls an element whose name or type alone would not tell it apart (#1128). */
  readonly places?: Map<string, string> | undefined;
  /** `build`'s own: the numbers of equal headings, for its second pass. */
  readonly numbers?: ReadonlyMap<string, number> | undefined;
}

/**
 * The document model, with `visit` called for every element section (#99, #821). With `chapter`
 * (#984), the process as a chapter of a longer document: no title, date or generated-by lines,
 * and every heading one level down. A chapter reads for a person (#985): `chapter` is
 * `readElementLabels` of the model, and every element is written through `called`, every
 * catalog reference through `named` and every attribute through `attributeLines`, which never
 * give an id, except one that is not in the catalog (which says so) or that tells two catalog
 * objects of the same name apart.
 */
export function build(
  input: ProcessDocumentInput,
  visit?: SectionVisitor,
  options: ChapterOptions = {},
): ProcessDocument {
  const { ir, annotations, locale = 'en' } = input;
  const { chapter } = options;
  const M = messages(locale);
  const C = M.cli;
  const original = (id: string): string => own(ir.source.originalIds, id) ?? id;
  /** By the written id: the number of a heading that reads like another one of the chapter. */
  const numbers = new Map(options.numbers);
  const numbered = (id: string, text: string): string => {
    const at = numbers.get(original(id));
    return at === undefined ? text : `${text} (${at})`;
  };
  const one = (at: ElementLabel | undefined, mention: boolean): string => {
    if (at !== undefined && at.name.trim() !== '') return at.name;
    const words = C.manualElementType(at?.type.slice(at.type.indexOf(':') + 1) ?? '');
    return mention ? C.manualUnnamed(words) : words;
  };
  /** A flow's end; with its number, it reads as its heading does. */
  const end = (id: string): string => numbered(id, one(chapter!.get(id), !numbers.has(original(id))));
  const unnumbered = (id: string, inText: boolean): string => {
    const element = chapter?.get(id);
    if (element?.from === undefined || element.to === undefined) return one(element, inText);
    const ends = `${end(element.from)} → ${end(element.to)}`;
    return element.name.trim() === '' ? ends : `${element.name} (${ends})`;
  };
  /**
   * What an element is called in a chapter (#985): its name, or its type in words; a flow, by its
   * two ends as well. `inText`, where it is mentioned and not headed: «an unnamed element (Task)».
   * One that shares its heading gets its number, the same everywhere (#1128).
   */
  const called = (id: string, inText = false): string => numbered(id, unnumbered(id, inText && !numbers.has(original(id))));
  const notesOf = (id: string): Annotations => own(annotations, original(id)) ?? {};
  const png = pngSize(input.png) === null ? undefined : input.png;
  // In a chapter every reference is held against a catalog, an empty one if the project has none.
  const objects = input.catalog ?? (chapter === undefined ? undefined : []);
  const catalog = objects === undefined ? undefined : indexCatalog(objects);
  const withoutPersons = input.withoutPersons === true;
  const named = (kind: CatalogReference['kind'], id: string): string => {
    if (catalog !== undefined) return catalogName(catalog, kind, id, locale, withoutPersons, chapter !== undefined);
    return withoutPersons && id.startsWith('person-') ? C.docPersonOmitted() : id;
  };

  const blocks: DocBlock[] = chapter !== undefined ? [] : [{ kind: 'title', text: input.title }];
  const process = notesOf(ir.id);
  if (process.versionTag) blocks.push({ kind: 'paragraph', text: C.docVersion(process.versionTag) });
  if (chapter === undefined) {
    blocks.push({ kind: 'paragraph', text: C.docDate(input.date) });
    blocks.push({ kind: 'paragraph', text: C.docGeneratedBy(ENGINE_VERSION) });
    for (const text of input.origin ?? []) blocks.push({ kind: 'paragraph', text, wrap: true });
  }
  const svg = input.svg?.trim() || undefined;
  if (png !== undefined || svg !== undefined) blocks.push({ kind: 'image', alt: C.docDiagramAlt() });
  blocks.push({ kind: 'heading', level: 1, text: C.docDescription() });
  blocks.push({ kind: 'paragraph', text: process.documentation ?? C.docNoDescription() });
  // Text annotations (#645) on what has no section of its own (a flow, a lane, the pool, nothing).
  const textNotes = input.textNotes ?? {};
  const sectioned = new Set([...Object.keys(ir.nodes), ...Object.keys(input.subprocesses ?? {})].map(original));
  for (const [id, texts] of Object.entries(textNotes)) {
    if (sectioned.has(id)) continue;
    // In a chapter, one on the process itself needs no place: it is in its description.
    const place = chapter === undefined ? id : id === original(ir.id) ? '' : id && called(id, true);
    for (const text of texts) blocks.push({ kind: 'paragraph', label: C.docNote(), text: place === '' ? text : `${text} (${place})` });
  }

  // Extended attributes (#509): one labelled line per filled-in attribute, under the element.
  const definitions = Object.values(annotations).flatMap((a) => a.attributeDefinitions ?? []);
  const attributesOf = (id: string, category: ElementCategory | undefined) => {
    const attributes = effectiveAttributes(definitions, category, own(annotations, id)?.attributes ?? []);
    // In the manual without persons (#988), a value that is exactly a person's id. `export doc` prints it as stored.
    if (chapter === undefined || !withoutPersons) return attributes;
    return attributes.map((a) => (catalog?.get('person')?.objects.has(a.value) === true ? { ...a, value: C.docPersonOmitted() } : a));
  };
  // An attribute without a name, or whose definition is gone, comes under its id.
  const attributeNames = new Set(definitions.map((d) => d.name).filter((name) => name.trim() !== ''));
  const attributeLines = (id: string, category: ElementCategory | undefined): void => {
    for (const { name, value } of attributesOf(id, category)) {
      const label = chapter !== undefined && !attributeNames.has(name) ? C.manualUnnamedAttribute() : name;
      blocks.push({ kind: 'paragraph', label: label === '' ? C.docAttributeNoRef() : label, text: value });
    }
  };
  attributeLines(original(ir.id), 'process');
  // The pool's lines under its own heading (#516), or they read as the process's.
  if (input.pool !== undefined && attributesOf(input.pool, 'lane').length > 0) {
    blocks.push({ kind: 'heading', level: 2, text: chapter === undefined ? input.poolName || input.pool : called(input.pool) });
    attributeLines(input.pool, 'lane');
  }

  // Flattened sub-processes (R-PLAN-1): their children inherit the lane of the sub-process, which
  // is the only shape the lane lists, and the sub-process gets its own section before them.
  const subs = input.subprocesses ?? {};
  const subLane = (sub: string | undefined): string | undefined =>
    sub === undefined ? undefined : (own(subs, sub)?.lane ?? subLane(own(subs, sub)?.parent));
  const subName = (sub: string): string => own(subs, sub)?.name || original(sub);
  const laneOf = (id: string): string | undefined => ir.nodes[id]!.lane ?? subLane(ir.nodes[id]!.subprocessId);

  // Lanes are keyed by id when the parse gave them (#516): same-named lanes stay apart, and a
  // nested lane hangs from its parent. Without ids the key is the label, as before.
  const nodeLanes = input.nodeLanes;
  const parents = input.laneParents ?? {};
  const subLaneKey = (sub: string | undefined): string | undefined =>
    sub === undefined ? undefined : (own(nodeLanes, sub) ?? subLaneKey(own(subs, sub)?.parent));
  const laneKeyOf = (id: string): string | undefined =>
    nodeLanes === undefined ? laneOf(id) : (own(nodeLanes, id) ?? subLaneKey(ir.nodes[id]!.subprocessId));
  const names = new Map<string, string>(Object.entries(input.lanes ?? {}));
  for (const id of Object.keys(ir.nodes)) {
    const key = laneKeyOf(id);
    const label = laneOf(id);
    if (key !== undefined && label !== undefined && !names.has(key)) names.set(key, label);
  }
  const ancestry = (key: string): string[] => {
    const chain = [key];
    for (let at = own(parents, key); at !== undefined && !chain.includes(at); at = own(parents, at)) chain.unshift(at);
    return chain;
  };
  // A nested lane reads `Parent / Child`; a heading two lanes still share gets the lane's id.
  const path = (key: string): string => ancestry(key).map((k) => (chapter === undefined ? names.get(k) ?? k : unnumbered(k, false))).join(' / ');
  const laneKeys = new Set(Object.keys(ir.nodes).flatMap((id) => {
    const key = laneKeyOf(id);
    return key === undefined ? [] : ancestry(key);
  }));
  const pathCount = new Map<string, number>();
  for (const key of laneKeys) pathCount.set(path(key), (pathCount.get(path(key)) ?? 0) + 1);
  const laneTitle = (key: string): string => {
    if (nodeLanes === undefined) return key;
    // A chapter numbers lanes that share a name; the process document gives their ids.
    if (chapter !== undefined) return numbered(key, path(key));
    return pathCount.get(path(key))! === 1 ? path(key) : `${path(key)} (${key})`;
  };
  const laneTitleOf = (key: string | undefined): string | undefined => (key === undefined ? undefined : laneTitle(key));

  const line = (label: string, text: string | undefined): void => {
    if (text !== undefined && text !== '') blocks.push({ kind: 'paragraph', label, text });
  };
  // #779: what the "Risks and controls" section reads, the process first, then the sections in order.
  // A pooled process's own references are on its pool (the panel, `annotate_elements`), on the
  // `bpmn:process`, or both: all of them are process-level.
  const pool = input.pool === undefined ? undefined : own(annotations, input.pool)?.refs;
  const processRefs: Refs = {
    riskRef: [...(process.refs?.riskRef ?? []), ...(pool?.riskRef ?? [])],
    controlRef: [...(process.refs?.controlRef ?? []), ...(pool?.controlRef ?? [])],
  };
  const riskScopes: RiskScope[] = [{ heading: C.docRiskProcess(), refs: processRefs }];
  /** Elements of a chapter with no name and nothing to say: counted, not listed. */
  let unlisted = 0;
  const scoped = new Set([original(ir.id), input.pool]);
  /** What a chapter heads, in the document's order: its lanes and its sections. */
  const headed: string[] = [];
  const section = (id: string, heading: string, type: string, lane: string | undefined, sub: string | undefined): void => {
    const notes = notesOf(id);
    scoped.add(original(id));
    const node = own(ir.nodes, id);
    const host = node?.attachedTo;
    const title = chapter === undefined ? heading || original(id) : called(id);
    const unnamed = chapter !== undefined && (chapter.get(id)?.name ?? '').trim() === '';
    if (notes.refs !== undefined) riskScopes.push({ id: original(id), heading: title, refs: notes.refs });
    const start = blocks.length;
    blocks.push({ kind: 'heading', level: 2, text: title });
    if (chapter === undefined) {
      line(C.docType(), type);
      line(C.docId(), original(id));
      line(C.docLane(), laneTitleOf(lane));
      line(C.docSubprocess(), sub === undefined ? undefined : subName(sub));
    } else {
      // No id, and no lane: the sections are already under their lane's heading.
      const bpmn = chapter.get(id)?.type ?? '';
      if (!unnamed) line(C.docType(), C.manualElementType(bpmn.slice(bpmn.indexOf(':') + 1)));
      line(C.docSubprocess(), sub === undefined ? undefined : called(sub, true));
    }
    const said = blocks.length;
    // ADR-033 § 6: the host can be a flattened sub-process, which is no node.
    const hostName = host === undefined
      ? undefined
      : chapter !== undefined
        ? called(host, true)
        : (own(ir.nodes, host) === undefined ? own(subs, host)?.name : own(ir.nodes, host)!.name) || original(host);
    line(C.docAttachedTo(), hostName);
    line(C.docDocumentation(), notes.documentation);
    for (const text of own(textNotes, original(id)) ?? []) line(C.docNote(), text);
    line(C.docResponsibilities(), notes.responsibilities?.map((r) => `${r.type}: ${named('responsibility', r.roleRef)}`).join(', '));
    for (const [kind, refs] of Object.entries(notes.refs ?? {})) {
      line(C.manualRefKind(kind as RefKind), refs.map((ref) => named(kind as RefKind, ref)).join(', '));
    }
    const bpmnType = own(input.types, id);
    const fallback = node === undefined ? 'subProcess' : NODE_CATEGORY[node.type];
    attributeLines(original(id), bpmnType === undefined ? fallback : categoryOf(bpmnType));
    if (unnamed && blocks.length === said) {
      blocks.length = start;
      unlisted += 1;
    } else headed.push(original(id));
    const local = bpmnType?.slice(bpmnType.indexOf(':') + 1);
    visit?.({
      id: original(id),
      name: heading || original(id),
      ...(laneTitleOf(lane) === undefined ? {} : { lane: laneTitleOf(lane)! }),
      responsibilities: (notes.responsibilities ?? []).map(({ type, roleRef }) => ({ type, roleRef })),
    }, {
      type: local === undefined ? fallback : local.charAt(0).toLowerCase() + local.slice(1),
      ...(sub === undefined ? {} : { subprocess: subName(sub) }),
      ...(hostName === undefined ? {} : { attachedTo: hostName }),
      ...(notes.documentation === undefined ? {} : { documentation: notes.documentation }),
      refs: notes.refs ?? {},
      ...(notes.uses === undefined ? {} : { uses: notes.uses }),
      ...(notes.makes === undefined ? {} : { makes: notes.makes }),
      attributes: attributesOf(original(id), bpmnType === undefined ? fallback : categoryOf(bpmnType)),
    });
  };
  const opened = new Set<string>();
  const openSub = (sub: string | undefined): void => {
    if (sub === undefined || opened.has(sub)) return;
    opened.add(sub);
    openSub(own(subs, sub)?.parent);
    section(sub, subName(sub), C.docSubprocess(), nodeLanes === undefined ? subLane(sub) : subLaneKey(sub), own(subs, sub)?.parent);
  };

  // Lanes in order of first appearance along the flow, a parent lane before its children and a
  // lane's own elements before its children's; `null` gathers the nodes outside every lane.
  const order = flowOrder(ir);
  const lanes = new Map<string | null, string[]>();
  for (const id of order) {
    // Every lane of the chain gets its entry at the first node below it, so the order holds.
    for (const key of ancestry(laneKeyOf(id) ?? '')) if (key !== '' && !lanes.has(key)) lanes.set(key, []);
    const lane = laneKeyOf(id) ?? null;
    lanes.set(lane, [...(lanes.get(lane) ?? []), id]);
  }
  const withLanes = order.some((id) => laneKeyOf(id) !== undefined);
  const emit = (lane: string | null, ids: readonly string[]): void => {
    blocks.push({ kind: 'heading', level: 1, text: !withLanes ? C.docElements() : lane === null ? C.docNoLane() : laneTitle(lane) });
    if (lane !== null) {
      headed.push(original(lane));
      // By id (#516); a hand-built input without ids still finds its lanes by their label.
      for (const [laneId, label] of Object.entries(input.lanes ?? {})) {
        if (nodeLanes === undefined ? label === lane : laneId === lane) attributeLines(laneId, 'lane');
      }
    }
    for (const id of ids) {
      const node = ir.nodes[id]!;
      openSub(node.subprocessId);
      section(id, node.name, M.mcp.nodeType(node.type), laneKeyOf(id), node.subprocessId);
    }
    for (const [child, childIds] of lanes) if (child !== null && lane !== null && own(parents, child) === lane) emit(child, childIds);
  };
  const firstElement = blocks.length;
  if (!withLanes) emit(null, order);
  else for (const [lane, ids] of lanes) if (lane === null || own(parents, lane) === undefined || !lanes.has(own(parents, lane)!)) emit(lane, ids);
  // #1128: what reads alike is numbered, and then the chapter is written again with the numbers.
  if (chapter !== undefined && options.numbers === undefined) {
    // What a table can name: an element with risks, controls or KPIs, or with a measured value.
    const tabled = new Set(options.measured);
    for (const [id, { refs }] of Object.entries(annotations)) {
      if (refs?.riskRef !== undefined || refs?.controlRef !== undefined || refs?.kpiRef !== undefined) tabled.add(id);
    }
    const lanesById = new Map([...laneKeys].map((key) => [original(key), key]));
    /** The name a table would write: the element's own, or its type in words. */
    const plain = (id: string): string => one(chapter.get(id), false);
    const laneNames = new Map<string, number>();
    for (const id of lanesById.keys()) laneNames.set(plain(id), (laneNames.get(plain(id)) ?? 0) + 1);
    // Every section; a lane or an element without one, only where a table may set it beside another.
    const members = new Set<string>();
    for (const id of headed) if (!lanesById.has(id) || tabled.has(id) || laneNames.get(plain(id))! > 1) members.add(id);
    for (const key of chapter.keys()) {
      const id = original(key);
      const type = chapter.get(key)!.type;
      if (type !== 'bpmn:Process' && (tabled.has(id) || (lanesById.has(id) && laneNames.get(plain(id))! > 1))) members.add(id);
    }
    const heading = (id: string): string => (lanesById.has(id) ? path(lanesById.get(id)!) : unnumbered(id, false));
    // A name may already look numbered, «Check (2)»: that number is not given again.
    // A table may write the name alone: a flow or a nested lane, whose heading says more than that.
    const taken = new Set([...members].flatMap((id) => [heading(id), plain(id)]));
    // Flows last: their ends read with their numbers.
    for (const flows of [false, true]) {
      const alike = new Map<string, string[]>();
      for (const id of members) {
        if ((chapter.get(id)?.from !== undefined) !== flows) continue;
        const group = alike.get(heading(id));
        if (group === undefined) alike.set(heading(id), [id]);
        else group.push(id);
      }
      for (const [text, group] of alike) {
        if (group.length === 1) continue;
        let at = 0;
        for (const id of group) {
          do at += 1;
          while (taken.has(`${text} (${at})`));
          numbers.set(id, at);
        }
      }
    }
    const written = new Map<string, number>();
    for (const id of members) written.set(plain(id), (written.get(plain(id)) ?? 0) + 1);
    for (const id of members) {
      if (numbers.has(id) || written.get(plain(id))! > 1) options.places?.set(id, numbered(id, heading(id)));
    }
    if (numbers.size > 0) return build(input, visit, { ...options, numbers });
  }
  if (chapter !== undefined) {
    // A chapter has no heading with nothing under it (#985), and says how many elements it left out.
    const isGroup = (block: DocBlock | undefined): boolean => block === undefined || (block.kind === 'heading' && block.level === 1);
    const kept = blocks.splice(firstElement).filter((block, at, all) => !(block.kind === 'heading' && block.level === 1 && isGroup(all[at + 1])));
    for (const block of kept) blocks.push(block);
    if (unlisted > 0) {
      if (!kept.some((block) => block.kind === 'heading' && block.level === 1)) blocks.push({ kind: 'heading', level: 1, text: C.docElements() });
      blocks.push({ kind: 'paragraph', text: C.manualUnlisted(unlisted) });
    }
  }
  // A visitor (`raciMatrix`, `elementTable`) reads the sections, not the blocks.
  if (catalog !== undefined && visit === undefined) {
    // Then every other element of the file with references (a lane, a flow, a data store, an empty
    // sub-process, another pool…), which has no section: by its name where the input has it.
    for (const [id, { refs }] of Object.entries(annotations)) {
      if (refs === undefined || scoped.has(id)) continue;
      const heading = chapter === undefined
        ? own(input.lanes, id) || own(subs, id)?.name || id
        : laneKeys.has(id) ? laneTitle(id) : called(id);
      riskScopes.push({ id, heading, refs });
    }
    // A chapter has numbered what it shows: what has no table here must not take a number (#1128).
    const scopes = chapter === undefined ? riskScopes : riskScopes.filter(({ id, refs }) => id === undefined || refs.riskRef !== undefined || refs.controlRef !== undefined);
    for (const block of riskSection(objects!, catalog, scopes, locale, withoutPersons, chapter !== undefined)) blocks.push(block);
  }

  const { scenario, result } = input;
  const charts: DocumentChartImage[] = [];
  if (scenario !== undefined) {
    blocks.push({ kind: 'heading', level: 1, text: C.docScenario(scenario.name) });
    blocks.push(tableOf(parametersSheet(ir, scenario, locale)));
    if (result !== undefined) {
      blocks.push({ kind: 'heading', level: 1, text: C.docResults() });
      for (const chart of input.charts ?? []) {
        const png = pngSize(chart.png) === null ? undefined : chart.png;
        const svg = chart.svg;
        if (png === undefined && svg === undefined) continue;
        blocks.push({ kind: 'image', alt: chart.alt, chart: charts.length });
        charts.push({ ...(png === undefined ? {} : { png }), ...(svg === undefined ? {} : { svg }) });
      }
      // Summary, Elements, Flows and Resources: the XLSX's own sheets (Parameters is above).
      for (const sheet of scenarioSheets(ir, scenario, result, resourceNamesOf(scenario), locale).slice(0, 4)) {
        blocks.push({ kind: 'heading', level: 2, text: sheet.name }, tableOf(sheet));
      }
    }
  }

  return {
    locale,
    title: input.title,
    blocks: chapter !== undefined
      ? blocks.map((block) => (block.kind === 'heading' ? { ...block, level: Math.min(3, block.level + 1) as 2 | 3 } : block))
      : blocks,
    ...(png === undefined ? {} : { png }),
    ...(svg === undefined ? {} : { svg }),
    ...(charts.length === 0 ? {} : { charts }),
  };
}

/** The line of `validUntil` of a released version, on the document's own date. */
function validityLine(card: VersionCard, date: string, locale: Locale): string[] {
  if (card.validUntil === undefined) return [];
  const V = messages(locale).versions;
  return [isExpired(card, date) ? V.expired(card.validUntil) : V.validUntil(card.validUntil)];
}

/** The origin lines (RM-09 § 8) of the document of a version, dated `date`, with the integrity `readVersion` found. */
export function versionOriginLines(card: VersionCard, integrity: VersionIntegrity, date: string, locale: Locale = 'en'): string[] {
  const V = messages(locale).versions;
  const released = card.state === 'released';
  return [
    V.savedVersion(card.name.trim(), card.state, card.createdAt.slice(0, 10)),
    // § 4.2 prints no date for a draft or one in review, whatever its card holds.
    ...((released || card.state === 'archived') && card.releasedOn !== undefined ? [V.releasedOn(card.releasedOn)] : []),
    ...(released ? validityLine(card, date, locale) : []),
    ...(integrity === 'changed' ? [V.changed()] : []),
    V.namesToday(),
    V.stateNote(),
  ];
}

/** The origin lines (RM-09 § 8) of the working draft of the process with id `process`: none while it has no version. */
export function draftOriginLines(versions: readonly VersionCard[] | undefined, process: string | undefined, date: string, locale: Locale = 'en'): string[] {
  const own = (versions ?? []).filter((card) => card.process === process);
  if (own.length === 0) return [];
  const V = messages(locale).versions;
  const released = own.filter((card) => card.state === 'released');
  // With two (a merge) no output picks one.
  const one = released.length === 1 ? released[0] : undefined;
  return [V.workingDraft(), ...(one === undefined ? [] : [V.releasedVersion(one.name.trim()), ...validityLine(one, date, locale)])];
}

/** The line of a report of the whole repository (RM-09 § 8), when it has a version. */
export function draftsLine(versions: readonly VersionCard[] | undefined, locale: Locale): DocBlock[] {
  return (versions?.length ?? 0) === 0 ? [] : [{ kind: 'paragraph', text: messages(locale).versions.fromDrafts() }];
}

/** The input of `buildRoleReport`: plain data, so the report cannot disagree with the RACI view. */
export interface RoleReportInput {
  /** The role, as the catalog holds it. */
  readonly role: CatalogObject;
  /** `roleAssignments(view, role.id)` of `project/raci-view.ts` (#731): the role's column of the RACI view. */
  readonly assignments: readonly RoleAssignments[];
  /** `YYYY-MM-DD`, from the caller: the engine has no clock. */
  readonly date: string;
  readonly locale?: Locale;
  /** Names the role's unit; without it the unit reads as its id. */
  readonly catalog?: readonly CatalogObject[] | undefined;
  /** The repository's saved versions: with any, the report says that it is made from the working drafts. */
  readonly versions?: readonly VersionCard[] | undefined;
}

/**
 * The report of one role (#733): its header, the totals by RACI letter and, per process in the
 * order of `assignments`, a table Element / Lane / RACI. Rendered by `toDocx`/`toHtml`.
 */
export function buildRoleReport(input: RoleReportInput): ProcessDocument {
  const { role, assignments, locale = 'en' } = input;
  const C = messages(locale).cli;
  const blocks: DocBlock[] = [
    { kind: 'title', text: role.name },
    { kind: 'paragraph', text: C.docDate(input.date) },
    { kind: 'paragraph', text: C.docGeneratedBy(ENGINE_VERSION) },
    ...draftsLine(input.versions, locale),
    { kind: 'paragraph', label: C.docId(), text: role.id },
  ];
  if (role.description) blocks.push({ kind: 'paragraph', label: C.docDocumentation(), text: role.description });
  if (typeof role.unitRef === 'string' && role.unitRef !== '') {
    const unit = input.catalog?.find((o) => o.type === 'unit' && o.id === role.unitRef);
    let text = input.catalog === undefined ? role.unitRef : (unit?.name ?? C.docNotInCatalog(role.unitRef));
    // #1014 (RM-06 § 3.3): an external role says which unit makes it one.
    const from = unit === undefined ? undefined : externalUnits(input.catalog!).get(unit.id);
    if (from !== undefined) text += `, ${C.docExternal(input.catalog!.find((o) => o.type === 'unit' && o.id === from)!.name)}`;
    blocks.push({ kind: 'paragraph', label: C.docUnit(), text });
  }
  if (assignments.length === 0) {
    blocks.push({ kind: 'paragraph', text: C.docRoleNoResponsibilities() });
    return { locale, title: role.name, blocks };
  }
  // R, A, C, I always; any other type a model carries is counted after them.
  const totals = new Map<string, number>(['R', 'A', 'C', 'I'].map((letter) => [letter, 0]));
  for (const { rows } of assignments) {
    for (const { letters } of rows) for (const letter of letters.split(', ')) totals.set(letter, (totals.get(letter) ?? 0) + 1);
  }
  blocks.push({ kind: 'paragraph', label: C.docRoleTotals(), text: [...totals].map(([letter, count]) => `${letter}: ${count}`).join(', ') });
  for (const process of assignments) {
    blocks.push(
      { kind: 'heading', level: 1, text: process.name },
      { kind: 'table', headers: [C.docElement(), C.docLane(), 'RACI'], rows: process.rows.map((row) => [row.name, row.lane ?? '', row.letters]) },
    );
  }
  return { locale, title: role.name, blocks };
}

/* ------------------------------------------------------------------ *
 * Word
 * ------------------------------------------------------------------ */

export const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** A4 in twips, 1-inch margins: the text is 9026 twips wide and 13958 tall. */
const PAGE = { width: 11906, height: 16838, margin: 1440 } as const;
const TEXT_WIDTH_TWIPS = PAGE.width - 2 * PAGE.margin;
/** 635 EMU per twip: the text area is 5 731 510 × 8 863 330 EMU. */
/** 9525 EMU per pixel at 96 dpi. */
const EMU_PER_PX = 9525;

const BRAND = '7028F0';

const LANDSCAPE_TEXT_WIDTH_TWIPS = PAGE.height - 2 * PAGE.margin;
/** In a report, what a picture leaves free on its page so that its heading fits above it. */
const HEADING_RESERVE_TWIPS = 1440;

/**
 * The scale Word shows a picture of `[width, height]` pixels at (1 is 100 %): as large as the page
 * takes, never larger than it is. `room` is the text height left free above it, in twips.
 */
export function pictureScale([width, height]: readonly [number, number], landscape: boolean, room = 0): number {
  const [maxWidth, maxHeight] = pictureBox(landscape, room);
  return Math.min(1, maxWidth / (width * EMU_PER_PX), maxHeight / (height * EMU_PER_PX));
}

/** `[width, height]` in EMU of the box a picture has on its page. */
function pictureBox(landscape: boolean, room: number): readonly [number, number] {
  return [
    (landscape ? LANDSCAPE_TEXT_WIDTH_TWIPS : TEXT_WIDTH_TWIPS) * 635,
    ((landscape ? TEXT_WIDTH_TWIPS : PAGE.height - 2 * PAGE.margin) - room) * 635,
  ];
}

/** Whether the document uses anything #984 added. One that does not is written as before it. */
function isReport(doc: ProcessDocument): boolean {
  return doc.blocks.some(
    (block) =>
      block.landscape === true ||
      block.kind === 'contents' ||
      (block.kind === 'heading' && (block.level === 3 || block.anchor !== undefined || block.pageBreakBefore === true)) ||
      (block.kind === 'table' && (block.rowAnchors !== undefined || block.links !== undefined)),
  );
}

/**
 * The bookmarks of a document, numbered in reading order: a heading's or a row's number becomes
 * `_Toc<n>`, so no id of the user's ends up in a name. An anchor used twice marks its first place.
 */
function bookmarks(doc: ProcessDocument) {
  const listed = doc.blocks.some((block) => block.kind === 'contents');
  const targets = new Map<string, number>();
  const headings = new Map<number, number>();
  const rows = new Map<number, (number | undefined)[]>();
  const entries: { readonly mark: number; readonly text: string }[] = [];
  let count = 0;
  const claim = (anchor: string | undefined): number | undefined => {
    if (anchor === undefined || targets.has(anchor)) return undefined;
    targets.set(anchor, ++count);
    return count;
  };
  doc.blocks.forEach((block, index) => {
    if (block.kind === 'heading') {
      const entry = listed && block.level === 1;
      const mark = claim(block.anchor) ?? (entry ? ++count : undefined);
      if (mark !== undefined) headings.set(index, mark);
      if (entry) entries.push({ mark: mark!, text: block.text });
    } else if (block.kind === 'table' && block.rowAnchors !== undefined) {
      rows.set(index, block.rows.map((_, row) => claim(block.rowAnchors![row])));
    }
  });
  return { headings, rows, entries, target: (anchor: string | undefined) => (anchor === undefined ? undefined : targets.get(anchor)) };
}

type Bookmarks = ReturnType<typeof bookmarks>;


/** One run; `\n` becomes `<w:br/>` and `\t` `<w:tab/>`, so a description keeps its layout. */
function run(text: string, bold = false): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const body = lines
    .map((line) => line.split('\t').map((part) => `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`).join('<w:tab/>'))
    .join('<w:br/>');
  return `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${body}</w:r>`;
}

/** `after` are the `w:pPr` children that follow `w:pStyle`, already in schema order. */
function paragraph(content: string, style?: string, after = ''): string {
  const properties = `${style === undefined ? '' : `<w:pStyle w:val="${style}"/>`}${after}`;
  return `<w:p>${properties === '' ? '' : `<w:pPr>${properties}</w:pPr>`}${content}</w:p>`;
}

function bookmarked(mark: number | undefined, content: string): string {
  return mark === undefined
    ? content
    : `<w:bookmarkStart w:id="${mark}" w:name="_Toc${mark}"/>${content}<w:bookmarkEnd w:id="${mark}"/>`;
}

/** The relationship id of chart `index`: rId1 is the styles and rId2 the diagram. */
const chartRid = (index: number): string => `rId${index + 3}`;

function imageXml(
  alt: string,
  [width, height]: readonly [number, number],
  { id, name, rid, file }: { readonly id: number; readonly name: string; readonly rid: string; readonly file: string },
  scale: number,
  after = '',
): string {
  const cx = Math.round(width * EMU_PER_PX * scale);
  const cy = Math.round(height * EMU_PER_PX * scale);
  return paragraph(
    '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
      `<wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${id}" name="${name}" descr="${escapeXml(alt)}"/>` +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>',
    undefined,
    after,
  );
}

/**
 * The printed lines that take a row towards the end of a portrait page: a word that takes more in an
 * equal column widens it, and a cell that takes more goes on more rows (on a landscape page, which
 * is shorter, above `CELL_LINES`).
 */
const PAGE_LINES = 45;
/** The side margin of a cell of a fitted table; `TableGrid` has 108 twips. */
const FITTED_MARGIN = 28;

/**
 * The column widths in twips of a `fit` table where a word would make a row about as tall as a page.
 * The other columns keep the text width they have among equal ones, so their values wrap as before:
 * what the columns of those words gain comes from the margins. `undefined` when there is no such word.
 */
function fitted(rows: readonly (readonly string[])[], columns: number, textWidth: number): number[] | undefined {
  const equal = Math.floor(textWidth / columns);
  // A Latin letter of 8 pt is about 80 twips.
  const most = PAGE_LINES * Math.max(1, Math.floor((equal - 216) / 80));
  const units = (word: string): number => [...word].reduce((sum, c) => sum + (WIDE.test(c) ? 2 : 1), 0);
  const long = Array.from({ length: columns }, (_, index) =>
    rows.some((row) => (row[index] ?? '').split(/\s+/).some((word) => word.length * 2 > most && units(word) > most)));
  const count = long.filter(Boolean).length;
  if (count === 0 || count === columns) return undefined;
  const other = equal - 216 + 2 * FITTED_MARGIN;
  const share = Math.floor((textWidth - other * (columns - count)) / count);
  return long.map((wide) => (wide ? share : other));
}

/**
 * A `TableGrid` table with a repeating bold header row. Every cell holds exactly one paragraph,
 * which is what Word requires of a `w:tc`.
 */
function tableXml(
  block: Extract<DocBlock, { kind: 'table' }>,
  textWidth: number,
  report: boolean,
  marks: readonly (number | undefined)[] | undefined,
  target: Bookmarks['target'],
  sectPr: string,
): string {
  const { headers, rows } = block;
  const columns = Math.max(1, headers.length, ...rows.map((row) => row.length));
  const total = block.widths?.reduce((sum, weight) => sum + weight, 0);
  const fit = block.fit === true && total === undefined ? fitted(rows, columns, textWidth) : undefined;
  const grid = fit ?? Array.from({ length: columns }, (_, index) =>
    Math.floor(total === undefined ? textWidth / columns : (textWidth * block.widths![index]!) / total));
  let width = grid[0]!;
  const part = (text: string, bold: boolean, link: number | undefined): string => {
    const content = text === '' ? '' : run(text, bold);
    if (link === undefined || content === '') return content;
    const linked = content.replace('<w:r>', '<w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>');
    return `<w:hyperlink w:anchor="_Toc${link}" w:history="1">${linked}</w:hyperlink>`;
  };
  const cell = (value: Cell, bold: boolean, anchor?: string, mark?: number): string => {
    const content = typeof value === 'string'
      ? part(value, bold, target(anchor))
      : value.map((one) => part(one.text, bold, target(one.anchor))).join(run(', ', bold));
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(bookmarked(mark, content))}</w:tc>`;
  };
  const row = (cells: readonly Cell[], header: boolean, at = -1, mark?: number): string => {
    const properties = `${report ? '<w:cantSplit/>' : ''}${header ? '<w:tblHeader/>' : ''}`;
    const written = Array.from({ length: columns }, (_, index) => {
      width = grid[index]!;
      const link = block.links?.[at]?.[index];
      return cell(cells[index] ?? '', header, typeof link === 'string' ? link : undefined, index === 0 ? mark : undefined);
    });
    return `<w:tr>${properties === '' ? '' : `<w:trPr>${properties}</w:trPr>`}${written.join('')}</w:tr>`;
  };
  // About the Latin letters of 8 pt, 80 twips each, that a line of each column holds.
  const rooms = grid.map((twips) => Math.max(2, Math.floor((twips - 2 * (fit ? FITTED_MARGIN : 108)) / 80)));
  const most = textWidth > TEXT_WIDTH_TWIPS ? CELL_LINES : PAGE_LINES;
  /** A row of the model: more than one where a cell would be taller than its page (#1214). */
  const rowsOf = (texts: readonly string[], at: number): string => {
    const parts = Array.from({ length: columns }, (_, index): Cell[] => {
      const link = block.links?.[at]?.[index];
      const value = typeof link === 'object' ? link : (texts[index] ?? '');
      // No more lines than characters: most cells need no measuring.
      const short = typeof value === 'string' && value.length <= most;
      return short || block.continued === true ? [value] : pieces(value, rooms[index]!, rooms[index]!, most);
    });
    let written = '';
    const height = Math.max(...parts.map((of) => of.length));
    for (let line = 0; line < height; line++) {
      written += row(parts.map((of) => of[line] ?? ''), false, at, line === 0 ? marks?.[at] : undefined);
    }
    return written;
  };
  return (
    // Fixed where the widths were fitted: Word's autofit would size the columns again.
    `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/>${fit ? `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${FITTED_MARGIN}" w:type="dxa"/><w:right w:w="${FITTED_MARGIN}" w:type="dxa"/></w:tblCellMar>` : ''}</w:tblPr>` +
    `<w:tblGrid>${grid.map((twips) => `<w:gridCol w:w="${twips}"/>`).join('')}</w:tblGrid>` +
    `${headers.length > 0 ? row(headers, true) : ''}${rows.map(rowsOf).join('')}</w:tbl>` +
    // A table cannot be the last thing before `w:sectPr`, nor sit flush against the next table.
    (sectPr === '' ? '<w:p/>' : paragraph('', undefined, sectPr))
  );
}

/** The paper of one section: A4, portrait or landscape. */
function sectionXml(landscape: boolean): string {
  const m = PAGE.margin;
  const size = landscape
    ? `w:w="${PAGE.height}" w:h="${PAGE.width}" w:orient="landscape"`
    : `w:w="${PAGE.width}" w:h="${PAGE.height}"`;
  return (
    `<w:sectPr><w:pgSz ${size}/>` +
    `<w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="708" w:footer="708" w:gutter="0"/>` +
    '</w:sectPr>'
  );
}

function documentXml(doc: ProcessDocument): string {
  const size = pngSize(doc.png);
  const report = isReport(doc);
  const marks = bookmarks(doc);
  const picture = (block: Extract<DocBlock, { kind: 'image' }>) => {
    const chart = block.chart === undefined ? undefined : doc.charts?.[block.chart];
    const own = block.chart === undefined ? size : pngSize(chart?.png);
    return own === null ? null : (chart?.size ?? own);
  };
  // `wp:docPr` ids are unique in the file: a picture used again takes one above all the others.
  const used = new Set<number>();
  let free = (doc.charts?.length ?? 0) + 2;
  // What Word writes at all: a section must end on a block that is there.
  const drawn = doc.blocks
    .map((block, index) => ({ block, index }))
    .filter(({ block }) => (block.kind === 'image' ? picture(block) !== null : block.kind !== 'contents' || marks.entries.length > 0));
  const body = drawn
    .map(({ block, index }, at) => {
      const landscape = block.landscape === true;
      const previous = drawn[at - 1]?.block;
      const next = drawn[at + 1]?.block;
      // All but the last section close in the properties of their last paragraph.
      const sectPr = next !== undefined && (next.landscape === true) !== landscape ? sectionXml(landscape) : '';
      switch (block.kind) {
        case 'title':
          return paragraph(run(block.text), 'Title', sectPr);
        case 'heading': {
          // The first block of a section or of the document is already on a new page.
          const breaks = block.pageBreakBefore === true && previous !== undefined && (previous.landscape === true) === landscape;
          return paragraph(
            bookmarked(marks.headings.get(index), run(block.text)),
            `Heading${block.level}`,
            `${breaks ? '<w:pageBreakBefore/>' : ''}${sectPr}`,
          );
        }
        case 'paragraph': {
          // In the manual the labelled lines of an element sit together (#985).
          const close = doc.paged === true && block.label !== undefined ? '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>' : '';
          return paragraph(`${block.label === undefined ? '' : run(`${block.label}: `, true)}${run(block.text)}`, undefined, `${close}${sectPr}`);
        }
        case 'contents':
          return (block.title === undefined ? '' : paragraph(run(block.title, true), undefined, '<w:pageBreakBefore/>')) + marks.entries
            .map(({ mark, text }, entry) => {
              const begin =
                entry === 0
                  ? '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-1" \\h </w:instrText></w:r>' +
                    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
                  : '';
              const last = entry === marks.entries.length - 1;
              return paragraph(
                `${begin}<w:hyperlink w:anchor="_Toc${mark}" w:history="1">${run(text)}</w:hyperlink>` +
                  (last ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : ''),
                'TOC1',
                last ? sectPr : '',
              );
            })
            .join('');
        case 'image': {
          const chart = block.chart;
          const own = chart === undefined ? 1 : chart + 2;
          const id = used.has(own) ? free++ : own;
          used.add(id);
          const media = chart === undefined
            ? { rid: 'rId2', file: 'diagram.png' }
            : { rid: chartRid(chart), file: `chart-${chart + 1}.png` };
          return imageXml(
            block.alt,
            picture(block)!,
            { id, name: id === 1 ? 'Diagram' : `Chart ${id - 1}`, ...media },
            pictureScale(picture(block)!, landscape, block.room ?? (report ? HEADING_RESERVE_TWIPS : 0)),
            // Single line spacing in a report: Word would scale the picture's line by 1.1.
            `${report ? '<w:spacing w:line="240" w:lineRule="auto"/>' : ''}${sectPr}`,
          );
        }
        case 'table':
          return tableXml(block, landscape ? LANDSCAPE_TEXT_WIDTH_TWIPS : TEXT_WIDTH_TWIPS, report, marks.rows.get(index), marks.target, sectPr);
      }
    })
    .join('');
  return (
    `${XML_HEADER}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"` +
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
    ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<w:body>${body}${sectionXml(drawn.at(-1)?.block.landscape === true)}</w:body></w:document>`
  );
}

/**
 * Children in the order the schema requires (name, basedOn, next, uiPriority, qFormat, pPr, rPr,
 * tblPr). The heading names are lower-case `heading 1`/`heading 2`: that is how Word recognises
 * its built-in headings and lists them in the navigation pane.
 */
function stylesXml(doc: ProcessDocument): string {
  const locale = doc.locale;
  const heading = (level: 1 | 2 | 3, size: number, before: number, after = 120): string =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>` +
    '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>' +
    `<w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:color w:val="${BRAND}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const border = (side: string): string => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`;
  return (
    `${XML_HEADER}<w:styles xmlns:w="${W_NS}">` +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>' +
    `<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${locale === 'es' ? 'es-ES' : 'en-US'}"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>' +
    '<w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr>' +
    `<w:rPr><w:b/><w:color w:val="${BRAND}"/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>` +
    heading(1, 32, 360) +
    heading(2, 26, 240) +
    (doc.blocks.some((block) => block.kind === 'heading' && block.level === 3) ? heading(3, 22, doc.paged === true ? 160 : 200, doc.paged === true ? 40 : 120) : '') +
    (doc.blocks.some((block) => block.kind === 'contents')
      ? '<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/>' +
        '<w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:pPr><w:spacing w:after="100"/></w:pPr></w:style>'
      : '') +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/>' +
    '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/>' +
    '<w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/>' +
    '<w:uiPriority w:val="39"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
    '<w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr>' +
    `<w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders></w:tblPr>` +
    '</w:style></w:styles>'
  );
}

/** The `.docx` bytes. Deterministic: fixed zip timestamps, like the XLSX writer. */
export function toDocx(doc: ProcessDocument): Uint8Array {
  const png = pngSize(doc.png) === null ? undefined : doc.png;
  // A report holds many pictures, already compressed: they are stored, not deflated again.
  const report = isReport(doc);
  const media = (bytes: Uint8Array): Uint8Array | [Uint8Array, { level: 0 }] => (report ? [bytes, { level: 0 }] : bytes);
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    '[Content_Types].xml': strToU8(
      `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      `${XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
        `<Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      `${XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
        `<Relationship Id="rId1" Type="${R_NS}/styles" Target="styles.xml"/>` +
        (png === undefined ? '' : `<Relationship Id="rId2" Type="${R_NS}/image" Target="media/diagram.png"/>`) +
        (doc.charts ?? [])
          .map((chart, index) =>
            pngSize(chart.png) === null ? '' : `<Relationship Id="${chartRid(index)}" Type="${R_NS}/image" Target="media/chart-${index + 1}.png"/>`)
          .join('') +
        '</Relationships>',
    ),
    'word/styles.xml': strToU8(stylesXml(doc)),
    'word/document.xml': strToU8(documentXml(doc)),
  };
  if (png !== undefined) files['word/media/diagram.png'] = media(png);
  (doc.charts ?? []).forEach((chart, index) => {
    if (chart.png === undefined || pngSize(chart.png) === null) return;
    files[`word/media/chart-${index + 1}.png`] = media(chart.png);
  });
  return zipSync(files, { mtime: FIXED_MTIME });
}

/* ------------------------------------------------------------------ *
 * HTML
 * ------------------------------------------------------------------ */

function htmlText(text: string): string {
  return escapeMarkup(text.replace(/\r\n?/g, '\n')).replaceAll('\n', '<br>');
}

/**
 * Always white paper, whatever the app's theme (`color-scheme: light`): the page is meant to be
 * printed or saved as PDF from the browser. Everything is inline — styles and the diagram as a
 * `data:` URI (an SVG one too: inside an `<img>` its scripts never run and its ids cannot clash
 * with the page's) — so the single file opens anywhere, offline, with no external request.
 */
const HTML_STYLE =
  ':root{color-scheme:light}' +
  'body{margin:0 auto;max-width:960px;padding:32px 24px;background:#fff;color:#280838;' +
  'font:15px/1.5 Archivo,Inter,system-ui,-apple-system,"Segoe UI",sans-serif}' +
  'h1,h2,h3{color:#7028f0;line-height:1.2}h1{font-size:2em}h2{margin-top:1.6em}' +
  'img{display:block;max-width:100%;height:auto;margin:16px 0}' +
  'table{border-collapse:collapse;width:100%;margin:8px 0 16px;font-size:12px}' +
  'th,td{border:1px solid #c8c0d0;padding:3px 6px;text-align:left;vertical-align:top}' +
  'th{background:#f3eefb}' +
  '.scroll{overflow-x:auto}' +
  // ponytail: 8 px is what fits the 15 columns of Elements on a portrait A4 (measured); a very long
  // unbroken id (Bizagi's `sid-<UUID>`) can still push a table past the page. Upgrade path: a
  // landscape `@page` for the results.
  // The screen's scrolling wrapper would clip the table on paper, hence `overflow:visible` there.
  '@media print{body{padding:0;max-width:none}table{font-size:8px}th,td{padding:2px 3px}.scroll{overflow:visible}' +
  'h2,h3{break-after:avoid}tr,img{break-inside:avoid}}';

/**
 * Added for a report. A wide run is on a named landscape page, and a picture there or on a
 * portrait page leaves room for its heading.
 */
const REPORT_STYLE =
  'h4{color:#7028f0;line-height:1.2}nav a,td a{color:#7028f0}' +
  '@page{size:A4}@page wide{size:A4 landscape}' +
  '@media print{h4{break-after:avoid}.pb{break-before:page}img{max-height:240mm}.wide{page:wide}.wide img{max-height:150mm}}';

/**
 * Added for a `paged` document: the margins of the Word file, so that a picture is printed at the
 * scale `pictureScale` says. `--h` is the height one picture has left on its page.
 */
const PAGED_STYLE =
  '@page{margin:25.4mm}@page wide{margin:25.4mm}nav p{font-weight:bold}h1,h2,h3,h4,p,th,td,nav a{overflow-wrap:anywhere}' +
  // The labelled lines of an element sit together, closer than the elements do.
  'body{line-height:1.35}p{margin:4px 0}p.l{margin:0}h3{margin:14px 0 4px}h4{margin:9px 0 1px}' +
  '@media print{nav{break-before:page}h2.pb{margin-top:0}img{margin:8px 0;max-height:var(--h,220mm)}.wide img{max-height:var(--h,133mm)}}';

/** The single-page HTML, with the same text as `toDocx`. Title → `h1`, levels 1–3 → `h2`–`h4`. */
export function toHtml(doc: ProcessDocument): string {
  const png = pngSize(doc.png) === null ? undefined : doc.png;
  const report = isReport(doc);
  const marks = bookmarks(doc);
  const id = (mark: number | undefined): string => (mark === undefined ? '' : ` id="_Toc${mark}"`);
  const render = (block: DocBlock, index: number): string => {
    switch (block.kind) {
      case 'title':
        return `<h1>${htmlText(block.text)}</h1>`;
      case 'heading': {
        const breaks = block.pageBreakBefore === true ? ' class="pb"' : '';
        return `<h${block.level + 1}${id(marks.headings.get(index))}${breaks}>${htmlText(block.text)}</h${block.level + 1}>`;
      }
      case 'paragraph':
        return `<p${doc.paged === true && block.label !== undefined ? ' class="l"' : ''}${block.wrap === true ? ' style="overflow-wrap:anywhere"' : ''}>${block.label === undefined ? '' : `<strong>${htmlText(block.label)}:</strong> `}${htmlText(block.text)}</p>`;
      case 'contents': {
        const items = marks.entries.map(({ mark, text }) => `<li><a href="#_Toc${mark}">${htmlText(text)}</a></li>`).join('');
        const title = block.title === undefined ? '' : `<p>${htmlText(block.title)}</p>`;
        return items === '' ? '' : `<nav aria-label="${escapeMarkup(messages(doc.locale).cli.docContents())}">${title}<ol>${items}</ol></nav>`;
      }
      case 'image': {
        // Twips to millimetres: the height `pictureScale` leaves the picture on its page.
        const room = block.room === undefined
          ? ''
          : ` style="--h:${(((pictureBox(block.landscape === true, block.room)[1] / 635) * 25.4) / 1440).toFixed(1)}mm"`;
        const svg = block.chart === undefined ? doc.svg : doc.charts?.[block.chart]?.svg;
        if (svg !== undefined) {
          return `<img src="data:image/svg+xml;base64,${btoa(strFromU8(strToU8(xmlSafe(svg)), true))}" alt="${escapeMarkup(block.alt)}"${room}>`;
        }
        const bytes = block.chart === undefined ? png : doc.charts?.[block.chart]?.png;
        return bytes === undefined
          ? ''
          : `<img src="data:image/png;base64,${btoa(strFromU8(bytes, true))}" alt="${escapeMarkup(block.alt)}"${room}>`;
      }
      case 'table': {
        const header = block.headers.map((text) => `<th${report ? ' scope="col"' : ''}>${htmlText(text)}</th>`).join('');
        const row = (cells: readonly string[], at: number): string => {
          const part = (text: string, anchor: string | undefined): string => {
            const link = marks.target(anchor);
            return link === undefined || text === '' ? htmlText(text) : `<a href="#_Toc${link}">${htmlText(text)}</a>`;
          };
          const written = cells.map((text, column) => {
            const link = block.links?.[at]?.[column];
            return `<td>${typeof link === 'object' ? link.map((one) => part(one.text, one.anchor)).join(', ') : part(text, link)}</td>`;
          });
          return `<tr${id(marks.rows.get(index)?.[at])}>${written.join('')}</tr>`;
        };
        const total = block.widths?.reduce((sum, weight) => sum + weight, 0);
        const columns = total === undefined
          ? ''
          : `<colgroup>${block.widths!.map((weight) => `<col style="width:${((weight * 100) / total).toFixed(2)}%">`).join('')}</colgroup>`;
        return (
          `<div class="scroll"><table${total === undefined ? '' : ' style="table-layout:fixed"'}>${columns}<thead><tr>${header}</tr></thead>` +
          `<tbody>${block.rows.map(row).join('')}</tbody></table></div>`
        );
      }
    }
  };
  // Each landscape run goes in one wrapper.
  const parts: string[] = [];
  let wide = false;
  doc.blocks.forEach((block, index) => {
    const html = render(block, index);
    // A block that writes nothing neither opens nor closes a run (as in Word).
    if (report && html === '') return;
    if ((block.landscape === true) !== wide) {
      wide = !wide;
      parts.push(wide ? '<div class="wide">' : '</div>');
    }
    parts.push(html);
  });
  if (wide) parts.push('</div>');
  const body = parts.join('\n');
  // Where the columns are fixed, long unbroken text wraps, in the paragraphs around them too.
  const wraps = doc.blocks.some((block) => block.kind === 'table' && block.widths !== undefined);
  return (
    `<!doctype html>\n<html lang="${doc.locale}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta name="generator" content="Lila Modeler ${ENGINE_VERSION}">` +
    `<title>${escapeMarkup(doc.title)}</title><style>${HTML_STYLE}${report ? REPORT_STYLE : ''}${doc.paged === true ? PAGED_STYLE : ''}</style></head>\n` +
    `<body>\n${report ? `<main${wraps ? ' style="overflow-wrap:anywhere"' : ''}>\n${body}\n</main>` : body}\n</body></html>\n`
  );
}
