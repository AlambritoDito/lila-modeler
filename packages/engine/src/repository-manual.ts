/**
 * The repository manual (#985, epic #914): one document for several processes — cover, contents and
 * a chapter per process with its diagram, its calls and what the process document says about it.
 * The result is a `ProcessDocument`, so `toDocx` and `toHtml` write it.
 *
 * Browser-safe and pure like `process-document.ts`: the diagrams are drawn here (`renderSvg`), the
 * PNG a Word file needs comes from the host (`rasterize`), and the date from the caller.
 */

import { readAnnotations, readElementLabels, readTextNotes } from './bpmn/annotate.js';
import { NO_PROCESS, parseBpmn, type ParseResult } from './bpmn/parse.js';
import { renderSvg } from './bpmn/render-svg.js';
import { messages, type Locale } from './messages/index.js';
import { build, pictureScale, type CellLink, type DocBlock, type DocumentChartImage, type ProcessDocument } from './process-document.js';
import { processTree, type ProcessTree } from './project/process-tree.js';
import { processesOf } from './project/repository.js';
import type { ProcessDocument as RepositoryProcess, ProjectDocument } from './project/types.js';
import { formatVersionOf } from './project/upgrade.js';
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
): Promise<{ blocks: readonly DocBlock[]; left: readonly string[] }> {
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
  const { blocks } = build(
    {
      ir, annotations, textNotes, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
      title: process.name, date, locale,
      // #733: catalog names, for a version 3 repository only.
      ...(formatVersionOf(document) === 3 ? { catalog: document.catalog ?? [] } : {}),
      withoutPersons: persons !== true,
    },
    undefined,
    { chapter: await readElementLabels(xml) },
  );
  return { blocks, left };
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

/**
 * The manual of `document`. Write it with `toDocx` or `toHtml`, as `options.format` says. Rejects
 * when no process is chosen, when a chosen slug is not of the repository, and when `pause` does.
 */
export async function buildRepositoryManual(document: ProjectDocument, options: RepositoryManualOptions): Promise<RepositoryManual> {
  const { locale, format, rasterize, pause, onProgress } = options;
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
    { kind: 'paragraph', text: C.manualProcessCount(chosen.length, all.length) },
  ];
  if (options.persons !== true) blocks.push({ kind: 'paragraph', text: C.manualPersonsLeftOut() });
  if (format === 'docx' && rasterize === undefined) {
    blocks.push({ kind: 'paragraph', text: C.manualNoRasterizer() });
    notes.push(C.manualNoRasterizer());
  }
  blocks.push({ kind: 'contents', title: C.docContents() });

  for (const [at, process] of chosen.entries()) {
    await pause?.();
    const label = labels.get(process.slug)!;
    /** Lines of the chapter that say what is missing; each is a note too. */
    const lines: string[] = [];
    const missing = (line: string, detail?: string): void => {
      lines.push(line);
      notes.push(C.manualNote(label, detail === undefined ? line : `${line} ${detail}`));
    };

    const drawing = await draw(process.model.xml);
    let content: readonly DocBlock[] = [];
    try {
      const read = await describe(document, process, options);
      content = read.blocks;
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
    for (const text of lines) blocks.push({ kind: 'paragraph', text, ...run });
    // Above the diagram, so that the table never starts a page on its own.
    if (calls !== undefined) blocks.push({ kind: 'heading', level: 2, text: C.manualCallsHeading(), ...run }, { ...calls, ...run });
    if (picture !== undefined) {
      blocks.push({ kind: 'image', alt: C.manualDiagramAlt(label), chart: charts.length, room: chosenPlace!.room, ...run });
      charts.push(picture);
    }
    // Not spread into `push`: a long process has more blocks than a call takes arguments.
    for (const block of content) blocks.push(block);
    onProgress?.(at + 1, chosen.length);
  }
  await pause?.();

  return {
    doc: { locale, title, paged: true, blocks, ...(charts.length === 0 ? {} : { charts }) },
    notes,
  };
}
