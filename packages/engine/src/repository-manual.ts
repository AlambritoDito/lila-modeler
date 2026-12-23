/**
 * The repository manual (#985, epic #914): one document for several processes — cover, contents and
 * a chapter per process with its diagram, its calls and what the process document says about it,
 * and at the end one annex per catalog type with the objects the chosen processes reach (#986) and
 * every KPI with a value, with what each KPI is worth on the manual's date (#989).
 * The result is a `ProcessDocument`, so `toDocx` and `toHtml` write it.
 *
 * Browser-safe and pure like `process-document.ts`: the diagrams are drawn here (`renderSvg`), the
 * PNG a Word file needs comes from the host (`rasterize`), and the date from the caller.
 */

import { readAnnotations, readElementLabels, readTextNotes, type ElementLabel } from './bpmn/annotate.js';
import { NO_PROCESS, parseBpmn, type ParseResult } from './bpmn/parse.js';
import { renderSvg } from './bpmn/render-svg.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import { build, catalogName, draftOriginLines, draftsLine, indexCatalog, pictureScale, storedValueText, WIDE, type CellLink, type DocBlock, type DocumentChartImage, type ProcessDocument } from './process-document.js';
import { readableField, type CatalogObject, type KnownCatalogType } from './project/catalog.js';
import { CONTROL_TOKENS, KPI_TOKENS, TIME_UNITS } from './project/catalog-values.js';
import { externalUnits } from './project/external-units.js';
import { personRule, withoutPersonValues } from './project/insights-persons.js';
import { kpiReadings, type KpiReading } from './project/kpi-readings.js';
import { processTree, type ProcessTree } from './project/process-tree.js';
import { processesOf } from './project/repository.js';
import { byName, riskAssessment, type RiskBasis } from './project/risk-views.js';
import type { ProcessDocument as RepositoryProcess, ProjectDocument } from './project/types.js';
import { formatVersionOf } from './project/upgrade.js';
import { catalogKey, referencesOf, usageOfReadable, type UsageIndex } from './project/usage.js';
import { version as ENGINE_VERSION } from './version.js';

/** The PNG diagrams of a Word manual, together: the file stays under what the desktop app saves. */
const MAX_PICTURE_BYTES = 48 * 1024 * 1024;
/** What `rasterize` is asked for at most: canvases have limits. */
const MAX_SIDE_PX = 8192;
const MAX_PIXELS = 16_000_000;
/** The portrait text width in pixels: only a wider diagram may go on a landscape page. */
const PORTRAIT_PX = 601;
/** Under this scale the chapter says at what size the diagram is printed. */
const SMALL_SCALE = 0.4;

export interface RepositoryManualOptions {
  /** Slugs of the processes to include; all of them without it. The order is the project's. */
  readonly processes?: readonly string[] | undefined;
  /** `YYYY-MM-DD`, from the caller: the engine has no clock. */
  readonly date: string;
  readonly locale: Locale;
  /** Print the names of persons kept in the catalog. Off by default. */
  readonly persons?: boolean | undefined;
  readonly format: 'docx' | 'html';
  /** The PNG of `svg` at `width` × `height` pixels, for Word; without it a Word manual has no diagrams. */
  readonly rasterize?: ((svg: string, width: number, height: number) => Promise<Uint8Array>) | undefined;
  /** Awaited between processes; if it rejects, the build rejects with that reason (cancel). */
  readonly pause?: (() => void | Promise<void>) | undefined;
  readonly onProgress?: ((done: number, total: number) => void) | undefined;
}

export interface RepositoryManual {
  readonly doc: ProcessDocument;
  /** What the manual leaves out or could not do, in `locale`. */
  readonly notes: string[];
}

const isPng = (bytes: Uint8Array): boolean =>
  bytes.length >= 24 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, at) => bytes[at] === byte);

/** Pixels to ask `rasterize` for: 2×, or what fits the limits. */
function rasterSize(width: number, height: number): readonly [number, number] {
  const factor = Math.min(2, MAX_SIDE_PX / width, MAX_SIDE_PX / height, Math.sqrt(MAX_PIXELS / (width * height)));
  return [Math.max(1, Math.floor(width * factor)), Math.max(1, Math.floor(height * factor))];
}

/** The diagram of `xml`, or why there is none. An empty plane is no diagram either. */
async function draw(xml: string): Promise<{ svg: string; size: readonly [number, number] } | { why: 'none' | 'failed'; message?: string }> {
  try {
    const svg = await renderSvg(xml);
    const root = /^<svg [^>]*? width="([\d.]+)" height="([\d.]+)"/.exec(svg);
    if (root === null || !svg.includes('data-element-id=')) return { why: 'none' };
    // The drawing marks every shape with its element's id; nothing in a manual reads it.
    return { svg: svg.replace(/ data-element-id="[^"]*"/g, ''), size: [Number(root[1]), Number(root[2])] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.startsWith('The BPMN file has no diagram') ? { why: 'none' } : { why: 'failed', message };
  }
}

/** What the process document says about one process, as a chapter; `left` is what it cannot say. */
async function describe(
  document: ProjectDocument,
  process: RepositoryProcess,
  { date, locale, persons }: RepositoryManualOptions,
  measured: ReadonlySet<string> | undefined,
): Promise<{ blocks: readonly DocBlock[]; left: readonly string[]; elements: ReadonlyMap<string, ElementLabel>; places: ReadonlyMap<string, string> }> {
  const C = messages(locale).cli;
  const xml = process.model.xml;
  // The process the scenarios target, the one the app simulates (#546).
  const parsed: ParseResult = await parseBpmn(xml, { scenarios: Object.values(process.scenarios) });
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = parsed;
  const left: string[] = [];
  // A model bpmn-moddle cannot rewrite still gets its chapter, without the descriptions.
  let lost = false;
  const none = (): Record<string, never> => {
    lost = true;
    return {};
  };
  const annotations = await readAnnotations(xml).catch(none);
  const textNotes = await readTextNotes(xml).catch(none);
  if (lost) left.push(C.manualNoDescriptions());
  if (parsed.unsupported.length > 0) left.push(C.manualNotSimulated(parsed.unsupported.length));
  if (Object.keys(parsed.elsewhere ?? {}).length > 0) left.push(C.manualOtherProcesses());
  const elements = await readElementLabels(xml);
  const places = new Map<string, string>();
  const { blocks } = build(
    {
      ir, annotations, textNotes, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
      title: process.name, date, locale,
      // #733: catalog names, for a version 3 repository only.
      ...(formatVersionOf(document) === 3 ? { catalog: document.catalog ?? [] } : {}),
      withoutPersons: persons !== true,
    },
    undefined,
    { chapter: elements, measured, places },
  );
  return { blocks, left, elements, places };
}

/** «Calls» and «Called by» of `slug`, one process per row, linked to its chapter when it has one. */
function callsTable(
  tree: ProcessTree,
  slug: string,
  labels: ReadonlyMap<string, string>,
  anchors: ReadonlyMap<string, string>,
  locale: Locale,
): DocBlock | undefined {
  const C = messages(locale).cli;
  const rows: string[][] = [];
  const links: (readonly (readonly CellLink[] | undefined)[])[] = [];
  const add = (relation: string, text: string, anchor?: string): void => {
    rows.push([relation, text]);
    links.push([undefined, [{ text, anchor }]]);
  };
  const calls = tree.calls[slug]!;
  for (const target of new Set(calls.flatMap((c) => (c.target === undefined ? [] : [c.target])))) {
    add(C.manualCalls(), labels.get(target)!, anchors.get(target));
  }
  // By the activity, never by its `calledElement`: that is an id, and may be a person's.
  for (const call of calls) if (call.target === undefined) add(C.manualCalls(), C.manualOutside(call.name || C.manualElementType('CallActivity')));
  for (const caller of new Set(tree.usedIn[slug]!.callers.map((c) => c.slug))) {
    add(C.manualCalledBy(), labels.get(caller)!, anchors.get(caller));
  }
  return rows.length === 0 ? undefined : { kind: 'table', headers: [C.manualRelation(), C.manualProcess()], widths: [1, 4], rows, links };
}

/** A label per slug: the name, with the slug when another of `processes` has the same name or none has one. */
function labelsOf(processes: readonly RepositoryProcess[], unnamed: string): Map<string, string> {
  const called = processes.map(({ slug, name }) => [slug, name.trim() === '' ? unnamed : name] as const);
  const names = new Map<string, number>();
  for (const [, name] of called) names.set(name, (names.get(name) ?? 0) + 1);
  return new Map(called.map(([slug, name]) => [slug, names.get(name)! > 1 ? `${name} (${slug})` : name]));
}

/** The twips «Calls» and its table take, a row wrapped by the longer of its two cells. */
function tableRoom(table: DocBlock | undefined, landscape: boolean): number {
  if (table?.kind !== 'table') return 0;
  const chars = landscape ? 75 : 45;
  return table.rows.reduce((sum, row) => sum + 260 * Math.ceil(Math.max(...row.map((cell) => cell.length)) / chars), 1200);
}

/** The text height a picture keeps however long what is above it: under it, it goes on the next page. */
const MIN_PICTURE_TWIPS = 2880;
/** A4 less its margins: the text height of a portrait and of a landscape page. */
const TEXT_HEIGHT_TWIPS = { portrait: 13958, landscape: 9026 } as const;

/**
 * The twips a picture leaves free for its chapter's heading and the lines between them. Estimated
 * on characters per line, rounded up: too little would leave the heading alone on its page.
 */
function room(heading: string, lines: readonly string[], landscape: boolean, calls: DocBlock | undefined): number {
  const extra = Math.floor(heading.length / (landscape ? 65 : 42));
  const rows = lines.reduce((sum, line) => sum + Math.ceil(line.length / (landscape ? 100 : 65)), 0);
  const free = 1440 + extra * 480 + rows * 600 + tableRoom(calls, landscape);
  return Math.min(free, TEXT_HEIGHT_TWIPS[landscape ? 'landscape' : 'portrait'] - MIN_PICTURE_TWIPS);
}

/**
 * The diagram of a chapter on a portrait or landscape page: the room it leaves, its scale and, under
 * `SMALL_SCALE`, the line that says so. The figure said is the writer's own, with that line's room.
 */
function place(
  size: readonly [number, number],
  heading: string,
  lines: readonly string[],
  C: ReturnType<typeof messages>['cli'],
  landscape: boolean,
  calls: DocBlock | undefined,
): { room: number; scale: number; line?: string } {
  const said = room(heading, [...lines, C.manualScale(100)], landscape, calls);
  const scale = pictureScale(size, landscape, said);
  if (scale < SMALL_SCALE) return { room: said, scale, line: C.manualScale(Math.max(1, Math.floor(scale * 100))) };
  const free = room(heading, lines, landscape, calls);
  return { room: free, scale: pictureScale(size, landscape, free) };
}

/** The annexes, in their order; `person` only when persons are asked for. A risk scale has none. */
const ANNEXES = ['role', 'unit', 'position', 'system', 'document', 'risk', 'control', 'kpi', 'person'] as const;
type AnnexType = (typeof ANNEXES)[number];
/** Above this many columns an annex is printed on landscape pages. */
const PORTRAIT_COLUMNS = 5;
/** The printed lines a cell may hold before its row continues: Word cuts a row taller than its page. */
const CELL_LINES = 30;

/** One cell: its text, or the texts it links. */
type Cell = string | readonly CellLink[];
/** A column: its header, its relative width and the cell of a row's item. */
type Column<T = CatalogObject> = readonly [header: string, width: number, cell: (item: T) => Cell];

/** A line break, a flag, or a character with what combines with it: a row is not cut inside one. */
const CLUSTER = /\r?\n|\p{RI}{2}|[^\n](?:\u200D[^\n]|[\p{M}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]){0,30}/gu;

/** Drawn with the emoji font, symbols and dingbats too: wider than two Latin letters. */
const EMOJI = /[\u2600-\u27BF\u{1F000}-\u{1FAFF}\p{Emoji_Presentation}\uFE0F\u20E3]/u;

/**
 * The width of a cluster in Latin letters of 8 pt, as measured in LibreOffice with room to spare: an
 * emoji 10 pt (each of those a joiner holds, for a font that lacks the whole), a flag 20 pt.
 */
function size(cluster: string): number {
  if (!EMOJI.test(cluster)) return WIDE.test(cluster) ? 2 : 1;
  if (/^\p{RI}{2}/u.test(cluster)) return 5;
  if (cluster.includes('\u{E007F}')) return 3.5;
  return 2.5 * cluster.split('\u200D').length;
}

/** The width of `text` in Latin letters. */
const units = (text: string): number => (text.match(CLUSTER) ?? []).reduce((sum, cluster) => sum + size(cluster), 0);

/** Whether `text` holds characters wider than Latin ones. */
const isWide = (text: string): boolean => WIDE.test(text) || EMOJI.test(text);

/** `text` in printed lines of at most `width` units, cut after a space where there is one. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  let used = 0;
  // The length of `line` up to its last space, and the units up to there.
  let cut = 0;
  let cutUsed = 0;
  for (const cluster of text.match(CLUSTER) ?? []) {
    const end = cluster.endsWith('\n');
    const wide = end ? 0 : size(cluster);
    const space = !end && /^\s/.test(cluster);
    if (used + wide > width && !space && line !== '') {
      lines.push(cut > 0 ? line.slice(0, cut) : line);
      line = cut > 0 ? line.slice(cut) : '';
      used = cut > 0 ? used - cutUsed : 0;
      cut = 0;
      // What was carried over may still leave no room.
      if (used + wide > width && line !== '') {
        lines.push(line);
        line = '';
        used = 0;
      }
    }
    line += cluster;
    used += wide;
    // A space past the width closes its line, as a line break does.
    if (end || used > width) {
      lines.push(line);
      line = '';
      used = 0;
      cut = 0;
    } else if (space) {
      cut = line.length;
      cutUsed = used;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * `cell` in pieces of at most `CELL_LINES` lines of `width` characters. `room` is what the column
 * really takes, the limit where there are wide characters.
 */
function pieces(cell: Cell, width: number, room: number): Cell[] {
  const wide = typeof cell === 'string' ? isWide(cell) : cell.some((link) => isWide(link.text));
  if (wide) width = Math.min(width, room);
  if (typeof cell === 'string') {
    const lines = wrap(cell, width);
    if (lines.length <= CELL_LINES) return [cell];
    const out: string[] = [];
    for (let at = 0; at < lines.length; at += CELL_LINES) out.push(lines.slice(at, at + CELL_LINES).join('').trimEnd());
    return out;
  }
  const out: CellLink[][] = [[]];
  let used = 0;
  for (const link of cell) {
    // A text too long for one row goes on the next ones, each part a link of its own.
    for (const [at, text] of (pieces(link.text, width, room) as string[]).entries()) {
      used += units(text) + 2;
      // Never two parts of one text in a row: they would be joined by a comma.
      if ((at > 0 || used > CELL_LINES * width) && out.at(-1)!.length > 0) {
        out.push([]);
        used = units(text);
      }
      out.at(-1)!.push({ ...link, text });
    }
  }
  return out;
}

/** The table of one annex: a row per object (more when a cell is very long), without empty columns. */
function annexTable<T>(
  objects: readonly T[],
  columns: readonly Column<T>[],
  anchors: ReadonlyMap<T, string>,
): { table: DocBlock; landscape: boolean } {
  const cells = objects.map((object) => columns.map(([, , cell]) => cell(object)));
  const kept = columns.flatMap((_, at) => (at === 0 || cells.some((row) => row[at]!.length > 0) ? [at] : []));
  const landscape = kept.length > PORTRAIT_COLUMNS;
  const total = kept.reduce((sum, at) => sum + columns[at]![1], 0);
  // About what a line of 8 pt holds in each column.
  const chars = kept.map((at) => Math.max(8, Math.floor((columns[at]![1] / total) * (landscape ? 170 : 110))));
  // A letter of 8 pt is about 80 twips; the cell margins take 216.
  const room = kept.map((at) => Math.max(2, Math.floor(((columns[at]![1] / total) * (landscape ? 13958 : 9026) - 216) / 80)));
  const rows: string[][] = [];
  const links: (readonly (readonly CellLink[] | undefined)[])[] = [];
  const rowAnchors: (string | undefined)[] = [];
  objects.forEach((object, at) => {
    const split = kept.map((column, i) => pieces(cells[at]![column]!, chars[i]!, room[i]!));
    const height = Math.max(...split.map((parts) => parts.length));
    for (let line = 0; line < height; line++) {
      const row = split.map((parts) => parts[line] ?? '');
      rows.push(row.map((cell) => (typeof cell === 'string' ? cell : cell.map((link) => link.text).join(', '))));
      links.push(row.map((cell) => (typeof cell === 'string' ? undefined : cell)));
      rowAnchors.push(line === 0 ? anchors.get(object) : undefined);
    }
  });
  const table: DocBlock = {
    kind: 'table',
    headers: kept.map((at) => columns[at]![0]),
    widths: kept.map((at) => columns[at]![1]),
    rows,
    links,
    rowAnchors,
  };
  return { table, landscape };
}

/** One row of a table of KPI values: a reading of `kpiReadings`, told in words. */
interface KpiRow {
  readonly kpi: Cell;
  readonly where: string;
  readonly value: string;
  readonly status: string;
  readonly source: string;
  readonly date: string;
}

/** By process slug: what each model's elements are called, and the ones a table must number (#1128). */
interface Named {
  readonly elements: Map<string, ReadonlyMap<string, ElementLabel>>;
  readonly places: Map<string, ReadonlyMap<string, string>>;
}

/** The tables of KPI values (#989): the one of the KPIs annex, and per chapter the one of its KPIs. */
interface KpiTables {
  readonly annex: readonly DocBlock[];
  /** By process slug. */
  readonly chapters: ReadonlyMap<string, readonly DocBlock[]>;
}

/** A text as stored, unless it is the id of a person and they were not asked for. */
function personHider(document: ProjectDocument, persons: boolean | undefined, C: ReturnType<typeof messages>['cli']): (text: string) => string {
  const hidden = personRule(document);
  return (text) => (persons !== true && hidden(undefined, text) ? C.docPersonOmitted() : text);
}

/** A KPI's unit under `shown`; a unit of time is one, whoever has it as an id. */
const unitText = (unit: string, shown: (text: string) => string): string => (TIME_UNITS.has(unit.trim()) ? unit : shown(unit));

/**
 * What the listed KPIs are worth on the manual's date. Every value, status, reason and date is that
 * of `kpiReadings` (`readings`: those of the whole catalog), in the words of `lila kpi status`; nothing is computed here. The annex lists the
 * KPI as a whole and the places of the chosen processes; a chapter, the places of its process.
 */
async function kpiTables(
  document: ProjectDocument,
  index: UsageIndex,
  chosen: readonly RepositoryProcess[],
  labels: ReadonlyMap<string, string>,
  { elements, places }: Named,
  listed: readonly CatalogObject[],
  readings: readonly KpiReading[],
  referenced: ReadonlyMap<string, readonly CatalogObject[]>,
  linked: (kpi: CatalogObject) => Cell,
  { date: today, locale, persons, pause }: RepositoryManualOptions,
): Promise<KpiTables> {
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  const chapters = new Map<string, readonly DocBlock[]>();
  if (listed.length === 0) return { annex: [], chapters };
  const kpis = new Map(listed.map((kpi) => [kpi.id, kpi]));
  const reasons = T.kpiReasons();
  const shown = personHider(document, persons, C);
  // As `lila kpi status`: a run that could not be read may have been the newest.
  const unread = (document.problems ?? []).filter((p) => /(^|\/)runs\//.test(p.file));
  const bySlug = new Map(chosen.map((process) => [process.slug, process]));
  const slugById = new Map(chosen.flatMap((p) => (p.id === undefined ? [] : [[p.id, p.slug] as const])));

  /** A process of the manual, or one of its elements, by name (and number, as its chapter heads it): never by an id. */
  const placeName = (slug: string, element: string | undefined): string => {
    if (element === undefined) return labels.get(slug)!;
    const told = places.get(slug)?.get(element);
    if (told !== undefined) return told;
    const found = elements.get(slug)?.get(element);
    // Without the elements of the model, whether it is there is not known: only that it is an element.
    if (found === undefined) return elements.has(slug) ? C.manualKpiNoElement() : C.manualElementType('');
    return found.name.trim() !== '' ? found.name : C.manualElementType(found.type.slice(found.type.indexOf(':') + 1));
  };
  /** The scenario's own name and the replications of the stored run a simulated value was read from. */
  const runText = (slug: string, { id, scenario }: { readonly id: string; readonly scenario: string }): string => {
    const run = bySlug.get(slug)!.runs.find((r) => r.id === id && r.scenarioName === scenario)!;
    const name: unknown = (run.inputs.scenario as { readonly name?: unknown }).name;
    const said = typeof name === 'string' && name.trim() !== '' ? name : scenario.replace(/\.scenario\.json$/, '');
    return C.manualKpiRun(shown(said), run.result.replications?.count ?? 1);
  };

  const row = (reading: KpiReading, slug: string | undefined, where: string): KpiRow => {
    const { value } = reading;
    const why = (): string => (Object.hasOwn(reasons, reading.reason!) ? reasons[reading.reason!]! : reading.reason!);
    const status = value === null ? [] : [reading.status === null ? T.kpiNoStatus(why()) : T.kpiStatusWord(reading.status)];
    if (reading.old !== null) status.push(T.kpiOld(reading.old));
    const source: string[] = [];
    if (value !== null) {
      source.push(C.manualKpiSource(value.source));
      if (value.origin !== undefined) source.push(shown(value.origin));
      if (value.run !== undefined) source.push(runText(slug!, value.run));
    }
    const simulated = readableField(kpis.get(reading.kpi)!, 'source') === 'simulated';
    const broken = slug !== undefined && unread.some((p) => p.file.startsWith(`processes/${slug}/runs/`) || p.file.startsWith('runs/'));
    if (simulated && broken) source.push(T.kpiUnreadRun());
    return {
      kpi: linked(kpis.get(reading.kpi)!),
      where,
      // 12 significant digits, those the status is judged on.
      value:
        value === null
          ? T.kpiNoValue(why())
          : `${Number(value.value.toPrecision(12))}${value.unit === undefined ? '' : ` ${unitText(value.unit, shown)}`}`,
      status: status.join('; '),
      source: source.join(', '),
      date: value === null ? '' : (value.date ?? C.manualKpiUndated()),
    };
  };
  const columns: readonly Column<KpiRow>[] = [
    [C.manualObjectType('kpi'), 3, (r) => r.kpi],
    [C.manualColumn('where'), 2.5, (r) => r.where],
    [C.manualColumn('value'), 2, (r) => r.value],
    [C.manualColumn('status'), 2, (r) => r.status],
    [C.manualColumn('source'), 3, (r) => r.source],
    [C.manualColumn('date'), 2.5, (r) => r.date],
  ];
  const table = (rows: readonly KpiRow[]): DocBlock => annexTable(rows, columns, new Map()).table;

  /** Per KPI, in the order of the readings: a KPI without a row of its own still gets one. */
  const byKpi = new Map<string, KpiRow[]>();
  let elsewhere = 0;
  for (const reading of readings) {
    if (!kpis.has(reading.kpi)) continue;
    const { place } = reading;
    const slug = place === null ? undefined : slugById.get(place.process);
    let rows = byKpi.get(reading.kpi);
    if (rows === undefined) byKpi.set(reading.kpi, (rows = []));
    if (place !== null && slug === undefined) elsewhere++;
    else rows.push(row(reading, slug, place === null ? T.kpiWhole() : place.element === undefined ? labels.get(slug!)! : `${labels.get(slug!)!} › ${placeName(slug!, place.element)}`));
  }
  const annexRows = [...byKpi].flatMap(([id, rows]) =>
    rows.length > 0 ? rows : [{ kpi: linked(kpis.get(id)!), where: '', value: C.manualKpiOnlyElsewhere(), status: '', source: '', date: '' }]);
  const annex: DocBlock[] = [{ kind: 'heading', level: 2, text: C.manualKpiValues(today) }];
  if (elsewhere > 0) annex.push({ kind: 'paragraph', text: C.manualKpiElsewhere(elsewhere) });
  if (annexRows.length > 0) annex.push(table(annexRows));

  for (const [slug, objects] of referenced) {
    const mine = objects.filter((object) => object.type === 'kpi');
    if (mine.length === 0) continue;
    await pause?.();
    const { id, name, model, scenarios, scenarioRevisions, runs } = bySlug.get(slug)!;
    const ids = new Set(mine.map((object) => object.id));
    // Only this process and what its chapter can show: `kpiReadings` sorts and reads all it is given.
    const own: ProjectDocument = {
      ...document,
      catalog: mine,
      measurements: (document.measurements ?? []).flatMap((file) =>
        ids.has(file.id) ? [{ ...file, measurements: file.measurements.filter((m) => m.process === undefined || m.process === id) }] : []),
      process: { ...(id === undefined ? {} : { id }), slug, name },
      model,
      scenarios,
      scenarioRevisions,
      runs,
      processes: [],
    };
    // A process without an id has no place a value could name.
    const readings = await kpiReadings(own, index, { today, process: id ?? '' });
    if (readings.length === 0) continue;
    const rows = readings.map((reading) => {
      const at = reading.at!;
      const where = placeName(slug, at.element);
      return row(reading, slug, reading.place === null ? T.kpiShownFor(where) : where);
    });
    chapters.set(slug, [{ kind: 'heading', level: 2, text: C.manualKpiHeading() }, table(rows)]);
  }
  return { annex, chapters };
}

/** What the annexes add: the closing blocks, and per chapter the table of its objects. */
interface Catalog {
  readonly annexes: readonly DocBlock[];
  /** By process slug. */
  readonly chapters: ReadonlyMap<string, readonly DocBlock[]>;
  /** The opening sentences when there is no annex to hold them. */
  readonly cover: readonly DocBlock[];
}

/**
 * The catalog objects the chosen processes reach: those their models reference and every KPI with a
 * value (#989), then, repeatedly, what the fields of those refer to and the positions that hold a
 * reached role.
 */
async function catalogParts(
  document: ProjectDocument,
  index: UsageIndex,
  chosen: readonly RepositoryProcess[],
  labels: ReadonlyMap<string, string>,
  chapterAnchors: ReadonlyMap<string, string>,
  incomplete: readonly DocBlock[],
  /** Said only over the annexes, where the counts are. */
  uncounted: readonly DocBlock[],
  names: Named,
  options: RepositoryManualOptions,
): Promise<Catalog> {
  const { locale, persons } = options;
  const C = messages(locale).cli;
  const T = agentToolMessages(locale);
  const catalog = formatVersionOf(document) === 3 ? (document.catalog ?? []) : [];
  if (catalog.length === 0) return { annexes: [], chapters: new Map(), cover: [{ kind: 'paragraph', text: C.manualNoCatalog() }] };
  const types = indexCatalog(catalog);
  const of = (type: AnnexType): CatalogObject[] => [...(types.get(type)?.objects.values() ?? [])];
  const shown = persons === true ? ANNEXES : ANNEXES.filter((type) => type !== 'person');
  // Suppliers and customers are not in the process document, so they reach no annex (RM-06 § 11).
  const slugsOf = (object: CatalogObject): string[] =>
    [...new Set((index.uses[catalogKey(object)] ?? []).flatMap((use) => ('slug' in use && !/^(supplier|customer):/.test(use.relation) ? [use.slug] : [])))];

  const reached = new Set<CatalogObject>();
  const queue: CatalogObject[] = [];
  const reach = (object: CatalogObject | undefined): void => {
    if (object === undefined || reached.has(object)) return;
    reached.add(object);
    queue.push(object);
  };
  const positionsOf = new Map<string, CatalogObject[]>();
  for (const position of of('position')) {
    for (const { field, id } of referencesOf(position)) {
      if (field !== 'roleRefs') continue;
      let holding = positionsOf.get(id);
      if (holding === undefined) positionsOf.set(id, (holding = []));
      holding.push(position);
    }
  }
  /** By slug: the objects the process itself references. */
  const referenced = new Map<string, CatalogObject[]>(chosen.map((process) => [process.slug, []]));
  for (const type of shown) {
    for (const object of of(type).sort(byName)) {
      for (const slug of slugsOf(object)) {
        const list = referenced.get(slug);
        if (list === undefined) continue;
        list.push(object);
        reach(object);
      }
    }
  }
  // A KPI with a value is listed whether or not anything refers to it (#989). Entries in conflict
  // are values too, and an unreadable measurement file may hold some: both are listed, and say so.
  const kpis = of('kpi');
  const readings = kpis.length === 0 ? [] : await kpiReadings({ ...document, catalog: kpis }, index, { today: options.date });
  const valued = new Set(readings.flatMap((r) => (r.value !== null || r.reason === 'conflict' || r.reason === 'unreadable' ? [r.kpi] : [])));
  for (const kpi of kpis) if (valued.has(kpi.id)) reach(kpi);
  // Iterative, and each object once: a cycle of units ends.
  for (let at = 0; at < queue.length; at++) {
    const object = queue[at]!;
    for (const { type, id } of referencesOf(object)) if (type !== 'risk-scale') reach(types.get(type)?.objects.get(id));
    if (object.type === 'role') for (const position of positionsOf.get(object.id) ?? []) reach(position);
  }

  const withoutPersons = persons !== true;
  const external = externalUnits(catalog);
  const plain = (type: KnownCatalogType, id: string): string => catalogName(types, type, id, locale, withoutPersons, true);
  /** The name of the object; an external unit carries its mark wherever it is named (#1145). */
  const named = (type: KnownCatalogType, id: string): string => {
    const from = type === 'unit' ? external.get(id) : undefined;
    return from === undefined ? plain(type, id) : `${plain(type, id)}, ${C.docExternal(from === id ? undefined : plain('unit', from))}`;
  };
  /** The objects the field `field` of `object` names, read as the process document reads them. */
  const refs = (object: CatalogObject, field: string): string =>
    referencesOf(object).flatMap((r) => (r.field === field && r.id !== '' ? [named(r.type as KnownCatalogType, r.id)] : [])).join(', ');
  const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  const shownText = personHider(document, persons, C);
  const token = (object: CatalogObject, field: string, tokens: readonly string[], say: (value: string) => string): string =>
    storedValueText(object[field], tokens, say, locale);
  const yes = (value: unknown): string => (value === true ? T.raciViewYes() : value === false ? T.raciViewNo() : '');
  const assessment = (risk: CatalogObject, basis: RiskBasis): string => {
    const at = riskAssessment(catalog, risk.id, basis);
    if (at.state === 'not-assessed') return C.docRiskNotAssessed();
    if (at.state === 'placed') {
      const scale = types.get('risk-scale')!.objects.get(risk.scaleRef as string)!;
      const label = (levels: unknown, level: number): string => String((levels as readonly string[])[level - 1]);
      const band = at.band === null || at.band === undefined ? '' : ` (${at.band})`;
      return `${at.likelihood} ${label(scale.likelihoodLevels, at.likelihood!)} × ${at.impact} ${label(scale.impactLevels, at.impact!)} = ${at.score}${band}`;
    }
    const state = at.state === 'not-placeable' ? C.docRiskNotPlaceable() : C.docRiskScaleNotInCatalog();
    return at.likelihood === undefined || at.impact === undefined ? state : `${state} (${at.likelihood}, ${at.impact})`;
  };
  // Never the file's name, which can name a person, nor its bytes.
  const attached = ({ attachment }: CatalogObject): string => {
    if (typeof attachment !== 'object' || attachment === null) return '';
    const { mediaType, size } = attachment as { mediaType?: unknown; size?: unknown };
    // Nothing checks this metadata: a half of the line, or a file name for a size, is not printed.
    if (typeof mediaType !== 'string' || mediaType === '' || typeof size !== 'number' || !Number.isFinite(size)) return '';
    return C.manualAttached(mediaType, C.manualBytes(String(size)));
  };

  const listed = new Map<AnnexType, CatalogObject[]>(
    shown.map((type) => [type, of(type).filter((object) => reached.has(object)).sort(byName)]),
  );
  /** Who holds each listed position, and the persons who hold one. */
  const holders = new Map<string, string[]>();
  if (persons === true) {
    const positions = new Set(listed.get('position')!.map((position) => position.id));
    const people = of('person').sort(byName).filter((person) => {
      let holds = false;
      for (const { id } of referencesOf(person)) {
        if (!positions.has(id)) continue;
        holds = true;
        let held = holders.get(id);
        if (held === undefined) holders.set(id, (held = []));
        held.push(person.name);
      }
      return holds;
    });
    listed.set('person', people);
  }

  const anchors = new Map<CatalogObject, string>();
  for (const objects of listed.values()) for (const object of objects) anchors.set(object, `annex:${anchors.size}`);
  const usedIn = (object: CatalogObject): Cell => {
    const slugs = slugsOf(object);
    const links: CellLink[] = slugs.flatMap((slug) =>
      referenced.has(slug) ? [{ text: labels.get(slug)!, anchor: chapterAnchors.get(slug) }] : []);
    const others = slugs.length - links.length;
    if (others > 0) links.push({ text: C.manualOtherUses(others) });
    return links;
  };

  const name: Column = [C.manualColumn('name'), 3, (o) => named(o.type as KnownCatalogType, o.id)];
  const field = (header: string, key: string, width = 2.5): Column => [header, width, (o) => refs(o, key)];
  const owner = field(C.docRiskOwner(), 'ownerRef');
  const url: Column = [C.manualColumn('url'), 3, (o) => text(o.url)];
  const frequency: Column = [C.docRiskFrequencyHeader(), 2, (o) => token(o, 'frequency', CONTROL_TOKENS.frequency, C.docRiskFrequency)];
  const own: Readonly<Record<Exclude<AnnexType, 'person'>, readonly Column[]>> = {
    role: [field(C.docUnit(), 'unitRef')],
    unit: [field(C.manualColumn('parent'), 'parentRef')],
    position: [
      field(C.docUnit(), 'unitRef'),
      field(C.manualColumn('roles'), 'roleRefs'),
      [C.manualColumn('head'), 1.5, (o) => yes(o.head === true)],
      ...(persons === true ? [[C.manualColumn('heldBy'), 2.5, (o: CatalogObject) => (holders.get(o.id) ?? []).join(', ')] as const] : []),
    ],
    system: [owner, url],
    document: [owner, url, [C.manualColumn('file'), 3, attached]],
    risk: [
      owner,
      [C.docRiskInherent(), 2.5, (o) => assessment(o, 'inherent')],
      [C.docRiskResidual(), 2.5, (o) => assessment(o, 'residual')],
      [C.manualColumn('assessedOn'), 2, (o) => text(readableField(o, 'assessedOn'))],
      field(C.docRiskControls(), 'controlRefs'),
    ],
    control: [
      owner,
      [C.docRiskKind(), 2, (o) => token(o, 'kind', CONTROL_TOKENS.kind, C.docRiskControlKind)],
      [C.riskReportColumn('method'), 2, (o) => token(o, 'method', CONTROL_TOKENS.method, C.riskReportMethod)],
      frequency,
      [C.docRiskKey(), 1.2, (o) => yes(readableField(o, 'key'))],
      field(C.manualColumn('evidence'), 'evidenceRefs'),
    ],
    kpi: [
      owner,
      [C.manualColumn('measuredIn'), 1.5, (o) =>
        // A unit is free text: every readable one is known.
        storedValueText(o['unit'], [readableField(o, 'unit')], (unit) => unitText(unit, shownText), locale)],
      [C.manualColumn('target'), 1.5, (o) => text(readableField(o, 'target'))],
      [C.manualColumn('direction'), 2, (o) => token(o, 'direction', KPI_TOKENS.direction, C.manualKpiDirection)],
      frequency,
      [C.manualColumn('source'), 2, (o) => token(o, 'source', KPI_TOKENS.source, C.manualKpiSource)],
    ],
  };
  const columnsOf = (type: AnnexType): readonly Column[] =>
    type === 'person'
      ? [name, [C.docId(), 3, (o) => o.id], field(C.manualColumn('positions'), 'positionRefs', 4)]
      : [
          name,
          [C.manualColumn('description'), 5, (o) => o.description ?? ''],
          ...own[type],
          [C.manualColumn('attributes'), 3, (o) =>
            (o.attributes ?? []).map((a) => `${a.name === '' ? C.manualUnnamedAttribute() : a.name}: ${a.value}`).join('\n')],
          [C.manualColumn('usedIn'), 3, usedIn],
        ];

  const omitted = shown.flatMap((type) => {
    const count = of(type).length - listed.get(type)!.length;
    return count === 0 ? [] : [C.manualCount(type, count)];
  });
  const opening: DocBlock[] = [
    { kind: 'paragraph', text: omitted.length === 0 ? C.manualNothingOmitted() : C.manualOmitted(omitted.join(', ')) },
    ...incomplete,
  ];
  const values = await kpiTables(
    document, index, chosen, labels, names, listed.get('kpi')!, readings, referenced,
    (kpi) => [{ text: name[2](kpi) as string, anchor: anchors.get(kpi) }],
    options,
  );
  const annexes: DocBlock[] = [];
  for (const [type, objects] of listed) {
    if (objects.length === 0) continue;
    const { table, landscape } = annexTable(objects, columnsOf(type), anchors);
    const run = landscape ? { landscape } : {};
    const first = annexes.length === 0;
    annexes.push({ kind: 'heading', level: 1, text: C.manualAnnex(type), pageBreakBefore: true, ...run });
    if (first) for (const block of [...opening, ...uncounted]) annexes.push({ ...block, ...run });
    annexes.push({ ...table, ...run });
    if (type === 'kpi') for (const block of values.annex) annexes.push({ ...block, ...run });
  }

  const chapters = new Map<string, readonly DocBlock[]>();
  for (const [slug, objects] of referenced) {
    if (objects.length === 0) continue;
    chapters.set(slug, [
      { kind: 'heading', level: 2, text: C.manualObjectsHeading() },
      // As an annex, so that a name too long for a row goes on the next ones (#1083).
      annexTable(objects, [
        [C.docType(), 1, (o) => C.manualObjectType(o.type as AnnexType)],
        [C.manualColumn('name'), 4, (o) => [{ text: name[2](o) as string, anchor: anchors.get(o) }]],
      ], new Map()).table,
      ...(values.chapters.get(slug) ?? []),
    ]);
  }
  return { annexes, chapters, cover: annexes.length === 0 ? opening : [] };
}

/**
 * The manual of `document`. Write it with `toDocx` or `toHtml`, as `options.format` says. Rejects
 * when no process is chosen, when a chosen slug is not of the repository, and when `pause` does.
 */
export async function buildRepositoryManual(given: ProjectDocument, options: RepositoryManualOptions): Promise<RepositoryManual> {
  const { locale, format, rasterize, pause, onProgress } = options;
  const document = options.persons === true ? given : withoutPersonValues(given, locale);
  const C = messages(locale).cli;
  const all = processesOf(document);
  const slugs = new Set(all.map((p) => p.slug));
  const wanted = options.processes === undefined ? slugs : new Set(options.processes);
  for (const slug of wanted) if (!slugs.has(slug)) throw new Error(C.manualUnknownProcess(slug));
  const chosen = all.filter((p) => wanted.has(p.slug));
  if (chosen.length === 0) throw new Error(C.manualNoProcess());

  // Chosen processes are told apart among themselves; the others, among all.
  const labels = new Map([...labelsOf(all, C.manualUnnamedProcess()), ...labelsOf(chosen, C.manualUnnamedProcess())]);
  const anchors = new Map(chosen.map((p, at) => [p.slug, `chapter:${at}`]));
  const tree = processTree(document);
  const title = document.name.trim() === '' ? C.manualTitle() : document.name;
  const notes: string[] = [];
  const charts: DocumentChartImage[] = [];
  let pictureBytes = 0;

  const blocks: DocBlock[] = [
    { kind: 'title', text: title },
    { kind: 'paragraph', text: C.docDate(options.date) },
    { kind: 'paragraph', text: C.docGeneratedBy(ENGINE_VERSION) },
    ...draftsLine(document.versions, locale),
    { kind: 'paragraph', text: C.manualProcessCount(chosen.length, all.length) },
  ];
  if (options.persons !== true) blocks.push({ kind: 'paragraph', text: C.manualPersonsLeftOut() });
  if (format === 'docx' && rasterize === undefined) {
    blocks.push({ kind: 'paragraph', text: C.manualNoRasterizer() });
    notes.push(C.manualNoRasterizer());
  }
  const contentsAt = blocks.length;
  blocks.push({ kind: 'contents', title: C.docContents() });
  /** Where each chapter's catalog table goes: the index is built after the chapters, then they are filled in. */
  const tables: (readonly [number, string])[] = [];
  const named: Named = { elements: new Map(), places: new Map() };
  /** By process id: the elements with a measured value of a KPI of the catalog. */
  const measured = new Map<string, Set<string>>();
  const kpis = new Set((document.catalog ?? []).flatMap((object) => (object.type === 'kpi' ? [object.id] : [])));
  for (const file of document.measurements ?? []) {
    if (!kpis.has(file.id)) continue;
    for (const { process, element } of file.measurements) {
      if (process === undefined || element === undefined) continue;
      let ids = measured.get(process);
      if (ids === undefined) measured.set(process, (ids = new Set()));
      ids.add(element);
    }
  }

  for (const [at, process] of chosen.entries()) {
    await pause?.();
    const label = labels.get(process.slug)!;
    /** Lines of the chapter that say what is missing; each is a note too. */
    // The origin lines come first (RM-09 § 8), and take their room above the diagram.
    const lines: string[] = draftOriginLines(document.versions, process.id, options.date, locale);
    const origin = lines.length;
    const missing = (line: string, detail?: string): void => {
      lines.push(line);
      notes.push(C.manualNote(label, detail === undefined ? line : `${line} ${detail}`));
    };

    const drawing = await draw(process.model.xml);
    let content: readonly DocBlock[] = [];
    try {
      const read = await describe(document, process, options, process.id === undefined ? undefined : measured.get(process.id));
      content = read.blocks;
      named.elements.set(process.slug, read.elements);
      named.places.set(process.slug, read.places);
      for (const line of read.left) missing(line);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Only black-box pools: there is no process to describe, and the diagram says it all.
      // The parser's message quotes ids: it goes to the notes, never into the file.
      if (!(message === NO_PROCESS && 'svg' in drawing)) missing(C.manualUnreadable(), message);
    }

    let picture: DocumentChartImage | undefined;
    if ('why' in drawing) {
      missing(drawing.why === 'none' ? C.manualNoDiagram() : C.manualNotDrawable(), drawing.message);
    } else if (format === 'html') {
      picture = { svg: drawing.svg, size: drawing.size };
    } else if (rasterize !== undefined) {
      let png: Uint8Array | undefined;
      let reason: string | undefined;
      try {
        png = await rasterize(drawing.svg, ...rasterSize(...drawing.size));
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      if (png === undefined || !isPng(png)) missing(C.manualRasterFailed(), reason);
      else if (pictureBytes + png.length > MAX_PICTURE_BYTES) missing(C.manualTooLarge());
      else {
        pictureBytes += png.length;
        picture = { png, size: drawing.size };
      }
    }

    const calls = callsTable(tree, process.slug, labels, anchors, locale);
    // Landscape only when the diagram is wider than the portrait text and is shown larger there:
    // a wide and tall one is limited by the height, which portrait has more of.
    const placed = picture === undefined ? undefined : place(picture.size!, label, lines, C, false, calls);
    const wide = placed !== undefined && picture!.size![0] > PORTRAIT_PX ? place(picture!.size!, label, lines, C, true, calls) : undefined;
    const landscape = wide !== undefined && wide.scale > placed!.scale;
    const chosenPlace = landscape ? wide : placed;
    if (chosenPlace?.line !== undefined) lines.push(chosenPlace.line);
    const run = landscape ? { landscape } : {};
    blocks.push({ kind: 'heading', level: 1, text: label, anchor: anchors.get(process.slug)!, pageBreakBefore: true, ...run });
    for (const [line, text] of lines.entries()) blocks.push({ kind: 'paragraph', text, ...(line < origin ? { wrap: true } : {}), ...run });
    // Above the diagram, so that the table never starts a page on its own.
    if (calls !== undefined) blocks.push({ kind: 'heading', level: 2, text: C.manualCallsHeading(), ...run }, { ...calls, ...run });
    if (picture !== undefined) {
      blocks.push({ kind: 'image', alt: C.manualDiagramAlt(label), chart: charts.length, room: chosenPlace!.room, ...run });
      charts.push(picture);
    }
    tables.push([blocks.length, process.slug]);
    // Not spread into `push`: a long process has more blocks than a call takes arguments.
    for (const block of content) blocks.push(block);
    onProgress?.(at + 1, chosen.length);
  }
  await pause?.();

  const { index, unreadable } = await usageOfReadable(document, { pause, locale });
  const lost = unreadable.filter((process) => wanted.has(process.slug));
  const incomplete: DocBlock[] = [];
  if (lost.length > 0) {
    const line = C.manualIncomplete(lost.map((process) => labels.get(process.slug)!).join(', '));
    incomplete.push({ kind: 'paragraph', text: line });
    for (const process of lost) notes.push(C.manualNote(labels.get(process.slug)!, `${line} ${process.message}`));
  }
  // A process left out of the manual and unreadable is missing from «and N other processes».
  const others = unreadable.filter((process) => !wanted.has(process.slug));
  const uncounted: DocBlock[] = [];
  if (others.length > 0) {
    const line = C.manualUncounted(others.map((process) => labels.get(process.slug)!).join(', '));
    uncounted.push({ kind: 'paragraph', text: line });
    for (const process of others) notes.push(C.manualNote(labels.get(process.slug)!, `${line} ${process.message}`));
  }
  const { annexes, chapters, cover } = await catalogParts(document, index, chosen, labels, anchors, incomplete, uncounted, named, options);
  // From the last, so the earlier places hold.
  for (const [at, slug] of tables.reverse()) blocks.splice(at, 0, ...(chapters.get(slug) ?? []));
  blocks.splice(contentsAt, 0, ...cover);
  for (const block of annexes) blocks.push(block);

  return {
    doc: { locale, title, paged: true, blocks, ...(charts.length === 0 ? {} : { charts }) },
    notes,
  };
}
