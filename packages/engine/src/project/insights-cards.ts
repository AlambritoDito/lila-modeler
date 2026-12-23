/**
 * The card of a process and the card of a catalog object (#925, epic #910), with their XLSX. Derived
 * from what the other views already compute (the usage index, the process tree, the risk assessment,
 * the role holders, the last saved run), so every surface shows the same numbers. Never stored;
 * pure: no `node:*`, no clock; same input, same bytes.
 */
import { annotatableElements, readCatalogReferences, type AnnotatableElement } from '../bpmn/annotate.js';
import type { Percentiles } from '../core/result.js';
import { RACI_KEYS, type UnreadableProcess } from '../element-table.js';
import { agentToolMessages, type AgentToolMessages, type Locale } from '../messages/index.js';
import { workbook, type CellValue } from '../xlsx.js';
import type { CatalogObject } from './catalog.js';
import { CatalogError } from './catalog-ops.js';
import type { TableExportReport } from './catalog-table.js';
import { repositoryElementTable } from './element-table.js';
import { objectCardWithoutPersons, processCardWithoutPersons, withPersonRule } from './insights-persons.js';
import { mapGeometry, mapOf, shownName } from './map-geometry.js';
import { byNameThenId, mapIndex } from './map-index.js';
import { roleHolders } from './org-chart.js';
import type { PoolLinkUse } from './pool-links.js';
import { callActivitiesOf, processTree } from './process-tree.js';
import { processesOf } from './repository.js';
import { checkSize, guarded, type Sheet } from './risk-exports.js';
import { byName, riskAssessment, type RiskAssessment } from './risk-views.js';
import { lastSavedRun } from './runs.js';
import type { ProcessDocument, ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';
import { catalogKey, expectedTypeOf, referencesOf, refOfEntry, usageOfReadable, type Pause } from './usage.js';

/** One element of a process that refers to an object. */
export interface CardElementUse {
  readonly element: string;
  readonly elementName: string;
  /** The `bpmn:process` itself, which a pool that refers to it counts as (#908). */
  readonly processLevel: boolean;
  /** Roles only: the RACI letters of the element. */
  readonly raci?: readonly string[];
}

/** An object a process refers to; `name` absent when it is not `resolved`. */
export interface CardEntry {
  readonly id: string;
  readonly name?: string;
  readonly resolved: boolean;
  readonly uses: readonly CardElementUse[];
}

/** Figures of `run.result.process`, as stored. Times in seconds; absent ones are undefined, never 0. */
export interface CardFigures {
  readonly started: number;
  readonly completed: number;
  readonly inFlight: number;
  /** Absent, as `waitTime` and `costPerCase`, when no case completed. */
  readonly cycleTime?: Pick<Percentiles, 'mean' | 'p50' | 'p90'>;
  readonly waitTime?: Pick<Percentiles, 'mean'>;
  readonly throughputPerHour: number;
  readonly costPerCase?: number;
  readonly totalCost: number;
  /** The scenario's. */
  readonly replications: number;
}

/** The last saved run of a process (`lastSavedRun`), without its model, scenario and result. */
export interface CardRun {
  readonly runId: string;
  readonly savedAt?: string;
  readonly modelChanged: boolean;
  readonly scenarioChanged: boolean;
  readonly undated: number;
  readonly scenarioName: string;
  readonly baseTimeUnit: string;
  readonly currency?: string;
  readonly cancelled: boolean;
  readonly figures: CardFigures;
}

type ListName = 'roles' | 'systems' | 'documents' | 'inputs' | 'outputs' | 'risks' | 'controls';

/** A product or data entity a process uses or makes (RM-08 § 10); `type` is the text found when unknown. */
export interface CardObjectEntry extends CardEntry {
  readonly type: string;
}

export interface ProcessCard extends Partial<Readonly<Record<ListName, readonly CardEntry[]>>> {
  /** The process id (RM-01 § 3.2); absent in a version 1 or 2 document. */
  readonly id?: string;
  readonly slug: string;
  readonly name: string;
  /** `false` without a catalog (version 1 or 2): the ids are as typed and nothing was looked up. */
  readonly checked: boolean;
  /** Why the model cannot be read; the reference lists are then absent. */
  readonly unreadable?: string;
  /** Each only when it has an entry. */
  readonly uses?: readonly CardObjectEntry[];
  readonly makes?: readonly CardObjectEntry[];
  readonly calls: readonly {
    readonly element: string;
    readonly elementName: string;
    readonly calledElement: string;
    /** Absent when the call resolves to no process. */
    readonly target?: { readonly slug: string; readonly name: string };
  }[];
  readonly calledBy: readonly { readonly slug: string; readonly processName: string; readonly element: string; readonly elementName: string }[];
  readonly lastRun: CardRun | null;
}

/** A reference field of an object. */
export interface CardReference {
  readonly field: string;
  readonly type: string;
  readonly id: string;
  readonly name?: string;
  readonly resolved: boolean;
  /** Last, on a `relatesTo` row whose entries have words: each once, in file order (RM-08 § 10). */
  readonly labels?: readonly string[];
}

/** A map node that shows the object; `group` is the name of the group it is in (RM-07 § 11.2). */
export interface CardMapUse {
  readonly map: string;
  readonly mapName: string;
  readonly node: string;
  readonly nodeName: string;
  readonly group?: string;
}

export interface ObjectCard {
  /** The object as stored. */
  readonly object: CatalogObject;
  readonly references: readonly CardReference[];
  /** By process, in project order; the uses in the usage index order. */
  readonly processUses: readonly {
    readonly process?: string;
    readonly slug: string;
    readonly name: string;
    readonly uses: readonly { readonly element: string; readonly elementName: string; readonly processLevel: boolean; readonly relation: string }[];
  }[];
  readonly objectUses: readonly { readonly type: string; readonly id: string; readonly name: string; readonly field: string; readonly labels?: readonly string[] }[];
  /** By map name, map id and node order; only when a map shows the object. */
  readonly mapUses?: readonly CardMapUse[];
  /** Processes that could not be read: the object may be used there. */
  readonly unreadable: readonly UnreadableProcess[];
  /** Roles only. */
  readonly holders?: { readonly positions: readonly CatalogObject[]; readonly persons: readonly CatalogObject[] };
  /** Roles only. */
  readonly poolLinks?: readonly PoolLinkUse[];
  /** Risks only, as the three below. */
  readonly inherent?: RiskAssessment;
  readonly residual?: RiskAssessment;
  readonly controls?: readonly CardReference[];
}

/** The types with an object card. */
export const OBJECT_CARD_TYPES: ReadonlySet<string> = new Set(['role', 'unit', 'system', 'document', 'risk', 'control', 'product', 'data-entity']);

/** The order of `risk-views.ts`: name, then id; an unresolved entry by its id among the names. */
const byEntry = (a: CardEntry, b: CardEntry): number =>
  byName({ type: '', revision: 0, id: a.id, name: a.name ?? a.id }, { type: '', revision: 0, id: b.id, name: b.name ?? b.id });

/** Where a reference of `element` counts: a pool is its `bpmn:process` (#908). */
function placeOf(elements: Readonly<Record<string, AnnotatableElement>>, element: string): { id: string; name: string; processLevel: boolean } {
  const at = Object.hasOwn(elements, element) ? elements[element] : undefined;
  const ref = at?.type === 'bpmn:Participant' ? at.processRef : undefined;
  if (ref !== undefined && Object.hasOwn(elements, ref) && elements[ref]!.type === 'bpmn:Process') {
    return { id: ref, name: elements[ref]!.name, processLevel: true };
  }
  return { id: element, name: at?.name ?? '', processLevel: at?.type === 'bpmn:Process' };
}

/** @internal `catalogKey` → object; the first one when a key repeats. */
export function byKey(catalog: readonly CatalogObject[]): Map<string, CatalogObject> {
  const objects = new Map<string, CatalogObject>();
  for (const object of catalog) if (!objects.has(catalogKey(object))) objects.set(catalogKey(object), object);
  return objects;
}

/** Where an entry of each type goes among those of one name (RM-08 § 10); any other goes after, by its text. */
const TYPE_ORDER: readonly string[] = ['product', 'data-entity'];
const typeRank = (type: string): number => (TYPE_ORDER.indexOf(type) + 1 || TYPE_ORDER.length + 1);
const byObjectEntry = (a: CardObjectEntry, b: CardObjectEntry): number =>
  byEntry(a, b) || typeRank(a.type) - typeRank(b.type) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0);

async function processLists(
  process: ProcessDocument,
  catalog: readonly CatalogObject[],
): Promise<Record<ListName, CardEntry[]> & Pick<ProcessCard, 'uses' | 'makes'>> {
  const objects = byKey(catalog);
  const elements = await annotatableElements(process.model.xml);
  type Uses = Map<string, { element: string; elementName: string; processLevel: boolean; raci?: Set<string> }>;
  /** Per list: id → element → its use. */
  const lists = new Map<ListName, Map<string, Uses>>();
  /** What is used or made: one entry per type and id. */
  const objectLists = { uses: new Map<string, { type: string; id: string; at: Uses }>(), makes: new Map<string, { type: string; id: string; at: Uses }>() };
  const add = (at: Uses, element: string): { raci?: Set<string> } => {
    const place = placeOf(elements, element);
    let use = at.get(place.id);
    if (use === undefined) at.set(place.id, (use = { element: place.id, elementName: place.name, processLevel: place.processLevel }));
    return use;
  };
  const LIST_OF = { responsibility: 'roles', systemRef: 'systems', documentRef: 'documents', input: 'inputs', output: 'outputs', riskRef: 'risks', controlRef: 'controls' } as const;
  for (const reference of await readCatalogReferences(process.model.xml)) {
    // A row added in the panel and not filled in yet holds an empty id: nothing to show.
    if (reference.ref === '') continue;
    if (reference.kind === 'uses' || reference.kind === 'makes') {
      const type = reference.type ?? '';
      const key = JSON.stringify([type, reference.ref]);
      let entry = objectLists[reference.kind].get(key);
      if (entry === undefined) objectLists[reference.kind].set(key, (entry = { type, id: reference.ref, at: new Map() }));
      add(entry.at, reference.elementId);
      continue;
    }
    // KPIs, suppliers and customers have no list.
    if (!(reference.kind in LIST_OF)) continue;
    const name = LIST_OF[reference.kind as keyof typeof LIST_OF];
    let ids = lists.get(name);
    if (ids === undefined) lists.set(name, (ids = new Map()));
    let uses = ids.get(reference.ref);
    if (uses === undefined) ids.set(reference.ref, (uses = new Map()));
    const use = add(uses, reference.elementId);
    if (reference.kind === 'responsibility') (use.raci ??= new Set()).add(reference.type ?? '');
  }
  const rank = (letter: string): number => {
    const at = (RACI_KEYS as readonly string[]).indexOf(letter);
    return at < 0 ? RACI_KEYS.length : at;
  };
  const listOf = (name: ListName, kind: keyof typeof LIST_OF): CardEntry[] =>
    [...(lists.get(name) ?? [])]
      .map(([id, uses]): CardEntry => {
        const object = objects.get(catalogKey({ type: expectedTypeOf({ kind })!, id }));
        return {
          id,
          ...(object === undefined ? {} : { name: object.name }),
          resolved: object !== undefined,
          uses: [...uses.values()].map(({ raci, ...use }) =>
            raci === undefined ? use : { ...use, raci: [...raci].sort((a, b) => rank(a) - rank(b)) }),
        };
      })
      .sort(byEntry);
  const objectListOf = (kind: 'uses' | 'makes'): CardObjectEntry[] =>
    [...objectLists[kind].values()]
      .map(({ type, id, at }): CardObjectEntry => {
        const expected = expectedTypeOf({ kind, type });
        const object = expected === undefined ? undefined : objects.get(catalogKey({ type: expected, id }));
        return { type, id, ...(object === undefined ? {} : { name: object.name }), resolved: object !== undefined, uses: [...at.values()].map(({ element, elementName, processLevel }) => ({ element, elementName, processLevel })) };
      })
      .sort(byObjectEntry);
  const [used, made] = [objectListOf('uses'), objectListOf('makes')];
  return {
    roles: listOf('roles', 'responsibility'),
    systems: listOf('systems', 'systemRef'),
    documents: listOf('documents', 'documentRef'),
    inputs: listOf('inputs', 'input'),
    outputs: listOf('outputs', 'output'),
    risks: listOf('risks', 'riskRef'),
    controls: listOf('controls', 'controlRef'),
    ...(used.length === 0 ? {} : { uses: used }),
    ...(made.length === 0 ? {} : { makes: made }),
  };
}

function cardRun(process: ProcessDocument): CardRun | null {
  const last = lastSavedRun(process);
  if (last === null) return null;
  const { run, ...dated } = last;
  const scenario = (run.inputs.scenario['run'] ?? {}) as { baseTimeUnit?: unknown; currency?: unknown; replications?: unknown };
  const at = run.result.process;
  // With no completed case the engine writes placeholder zeros (`core/metrics.ts`).
  const some = at.completed > 0;
  return {
    runId: run.id,
    ...dated,
    scenarioName: run.scenarioName,
    baseTimeUnit: typeof scenario.baseTimeUnit === 'string' ? scenario.baseTimeUnit : 's',
    ...(typeof scenario.currency === 'string' ? { currency: scenario.currency } : {}),
    cancelled: run.result.cancelled === true,
    figures: {
      started: at.started,
      completed: at.completed,
      inFlight: at.inFlight,
      ...(some ? { cycleTime: { mean: at.cycleTime.mean, p50: at.cycleTime.p50, p90: at.cycleTime.p90 }, waitTime: { mean: at.waitTime.mean } } : {}),
      throughputPerHour: at.throughputPerHour,
      ...(some ? { costPerCase: at.costPerCase } : {}),
      totalCost: at.totalCost,
      replications: typeof scenario.replications === 'number' ? scenario.replications : 1,
    },
  };
}

/**
 * The card of one process. `processId` is the process id, or the slug of a process that has none
 * (version 1 or 2); a `RangeError` when no process has it. Only this process's model is read for
 * references, so another broken model does not matter.
 */
export async function processCard(document: ProjectDocument, processId: string): Promise<ProcessCard> {
  const processes = processesOf(document);
  const process = processes.find((p) => (p.id ?? p.slug) === processId);
  if (process === undefined) throw new RangeError(`no process has the id "${processId}".`);
  const names = new Map(processes.map((p) => [p.slug, p.name]));
  const tree = processTree(document);
  const unreadable = (await repositoryElementTable(document, { processes: [process.slug] })).unreadable[0]?.message;
  /** Per caller, its call activities' names by element id. */
  const callNames = new Map<string, Map<string, string>>();
  const callName = (slug: string, element: string): string => {
    let ofCaller = callNames.get(slug);
    if (ofCaller === undefined) {
      const xml = processes.find((p) => p.slug === slug)!.model.xml;
      callNames.set(slug, (ofCaller = new Map(callActivitiesOf(xml).map((c) => [c.element, c.name ?? '']))));
    }
    return ofCaller.get(element) ?? '';
  };
  return withPersonRule<ProcessCard>({
    ...(process.id !== undefined ? { id: process.id } : {}),
    slug: process.slug,
    name: process.name,
    checked: formatVersionOf(document) === 3,
    ...(unreadable === undefined ? await processLists(process, document.catalog ?? []) : { unreadable }),
    calls: (Object.hasOwn(tree.calls, process.slug) ? tree.calls[process.slug]! : []).map((call) => ({
      element: call.element,
      elementName: call.name ?? '',
      calledElement: call.calledElement,
      ...(call.target === undefined ? {} : { target: { slug: call.target, name: names.get(call.target) ?? call.target } }),
    })),
    calledBy: (Object.hasOwn(tree.usedIn, process.slug) ? tree.usedIn[process.slug]!.callers : []).map(({ slug, element }) => ({
      slug,
      processName: names.get(slug) ?? slug,
      element,
      elementName: callName(slug, element),
    })),
    lastRun: cardRun(process),
  }, document);
}

/** The map nodes that show `object`, as `mapIndex` lists them, their maps by name then id. */
function cardMapUses(document: ProjectDocument, object: CatalogObject): CardMapUse[] {
  /** By map id: its drawn nodes and the parents that count. */
  const drawn = new Map<string, ReturnType<typeof mapGeometry>>();
  const uses = (mapIndex(document).objects.get(catalogKey(object)) ?? []).map(({ map, node }) => {
    const of = mapOf(document, map);
    let geometry = drawn.get(map);
    if (geometry === undefined) drawn.set(map, (geometry = mapGeometry(of)));
    const parent = geometry.parents.get(node);
    const group = parent === undefined ? '' : (geometry.nodes.get(parent)!.name ?? '');
    const use: CardMapUse = {
      map,
      mapName: of.name,
      node,
      nodeName: shownName(document, geometry.nodes.get(node)!).name,
      ...(group.trim() === '' ? {} : { group }),
    };
    return { of, use };
  });
  // Stable: the nodes of one map stay in node order.
  return uses.sort((a, b) => byNameThenId(a.of, b.of)).map(({ use }) => use);
}

/** `ref` → the words of the relations `object` has to it, each once, in file order. */
function relationLabels(object: CatalogObject): Map<unknown, Set<string>> {
  const out = new Map<unknown, Set<string>>();
  const entries: unknown = object.type === 'data-entity' && Object.hasOwn(object, 'relatesTo') ? object['relatesTo'] : undefined;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const ref = refOfEntry(entry);
    const label: unknown = typeof ref === 'string' && Object.hasOwn(entry as object, 'label') ? (entry as { label: unknown }).label : undefined;
    if (typeof label !== 'string' || label === '') continue;
    let labels = out.get(ref);
    if (labels === undefined) out.set(ref, (labels = new Set()));
    labels.add(label);
  }
  return out;
}

/**
 * The card of one object of `OBJECT_CARD_TYPES`: a `CatalogError`
 * (reason `no-reference`) for another type or an id no object of the type has. `pause` is awaited
 * between processes.
 */
export async function objectCard(
  document: ProjectDocument,
  type: string,
  id: string,
  options: { readonly pause?: Pause | undefined; readonly locale?: Locale | undefined } = {},
): Promise<ObjectCard> {
  const catalog = document.catalog ?? [];
  const objects = byKey(catalog);
  const object = OBJECT_CARD_TYPES.has(type) ? objects.get(catalogKey({ type, id })) : undefined;
  if (object === undefined) throw new CatalogError({ reason: 'no-reference', field: 'id', type, id });
  const { index, unreadable } = await usageOfReadable(document, options);
  const processes = new Map(processesOf(document).map((p) => [p.slug, p]));
  const uses = Object.hasOwn(index.uses, catalogKey(object)) ? index.uses[catalogKey(object)]! : [];

  /** By slug, then element and relation: a reference an element holds twice is one row, as on the process card. */
  const bySlug = new Map<string, Map<string, { element: string; relation: string }>>();
  const objectUses: ObjectCard['objectUses'][number][] = [];
  for (const use of uses) {
    if ('slug' in use) {
      let rows = bySlug.get(use.slug);
      if (rows === undefined) bySlug.set(use.slug, (rows = new Map()));
      rows.set(`${use.element}\n${use.relation}`, use);
    } else {
      const user = objects.get(use.object)!;
      const labels = use.field === 'relatesTo' ? relationLabels(user).get(object.id) : undefined;
      objectUses.push({ type: user.type, id: user.id, name: user.name, field: use.field, ...(labels === undefined ? {} : { labels: [...labels] }) });
    }
  }
  const processUses: ObjectCard['processUses'][number][] = [];
  for (const [slug, list] of bySlug) {
    const process = processes.get(slug)!;
    const elements = await annotatableElements(process.model.xml);
    processUses.push({
      ...(process.id !== undefined ? { process: process.id } : {}),
      slug,
      name: process.name,
      // Listed by the element that holds the reference, as "where used" does: a pool is not merged here.
      uses: [...list.values()].map(({ element, relation }) => ({
        element,
        elementName: Object.hasOwn(elements, element) ? elements[element]!.name : '',
        processLevel: placeOf(elements, element).processLevel,
        relation,
      })),
    });
    await options.pause?.();
  }

  const ownLabels = relationLabels(object);
  const references = referencesOf(object).map(({ field, type: target, id: ref }): CardReference => {
    const found = objects.get(catalogKey({ type: target, id: ref }));
    const labels = field === 'relatesTo' ? ownLabels.get(ref) : undefined;
    return { field, type: target, id: ref, ...(found === undefined ? {} : { name: found.name }), resolved: found !== undefined, ...(labels === undefined ? {} : { labels: [...labels] }) };
  });
  const mapUses = cardMapUses(document, object);
  return withPersonRule<ObjectCard>({
    object,
    references,
    processUses,
    objectUses,
    ...(mapUses.length === 0 ? {} : { mapUses }),
    unreadable,
    ...(type === 'role' ? { holders: roleHolders(catalog, id), poolLinks: index.poolLinks.filter((link) => link.role === id) } : {}),
    ...(type === 'risk'
      ? {
          inherent: riskAssessment(catalog, id, 'inherent'),
          residual: riskAssessment(catalog, id, 'residual'),
          controls: references.filter((r) => r.field === 'controlRefs'),
        }
      : {}),
  }, document);
}

/** @internal The workbook of the Insights reports (#925, #926), its size and cells bounded. */
export function bookOf(sheets: readonly Sheet[], T: AgentToolMessages): { bytes: Uint8Array; report: TableExportReport } {
  checkSize(sheets, T);
  const report = { lossy: [], tooLong: [] };
  return { bytes: workbook(sheets.map((sheet) => guarded(sheet, true, report, T))), report };
}

/** @internal A sheet whose column `id` names what each row is about, for the export report. */
export const sheetOf = (name: string, headers: string[], rows: CellValue[][], id = 0): Sheet => ({ name, headers, rows, idOf: (row) => String(rows[row]?.[id] ?? '') });

const yesNo = (T: AgentToolMessages, value: boolean): string => (value ? T.raciViewYes() : T.raciViewNo());

/**
 * One sheet per list of the card, one row per object and use. Without `includePersons`, a person's
 * id in the place of another object is not written (#993).
 */
export function processCardWorkbook(
  processCard: ProcessCard,
  locale: Locale = 'en',
  options: { readonly includePersons?: boolean | undefined } = {},
): { bytes: Uint8Array; report: TableExportReport } {
  const T = agentToolMessages(locale);
  const card = options.includePersons === true ? processCard : processCardWithoutPersons(processCard, locale);
  const list = (name: string, entries: readonly CardEntry[] | undefined, raci = false): Sheet => {
    const headers = [T.insightId(), T.insightName(), T.insightInCatalog(), T.insightElementId(), T.insightElementName(), ...(raci ? [T.insightRaci()] : [])];
    // No list is not an empty list: the model was not read.
    if (entries === undefined) return sheetOf(name, headers, [[`${T.insightNotChecked()}: ${card.unreadable ?? ''}`]]);
    return sheetOf(name, headers, entries.flatMap((entry) => entry.uses.map((use) => [
      entry.id,
      entry.name,
      card.checked ? yesNo(T, entry.resolved) : T.insightNotChecked(),
      use.element,
      use.processLevel ? T.riskProcessLevel() : use.elementName,
      ...(raci ? [(use.raci ?? []).join(', ')] : []),
    ])));
  };

  /** `Uses` and `Makes`, each only when the card has it (RM-08 § 10). */
  const objectList = (name: string, entries: readonly CardObjectEntry[] | undefined): Sheet[] =>
    entries === undefined ? [] : [sheetOf(
      name,
      [T.insightType(), T.insightId(), T.insightName(), T.insightInCatalog(), T.insightElementId(), T.insightElementName()],
      entries.flatMap((entry) => entry.uses.map((use) => [
        entry.type,
        entry.id,
        entry.name,
        card.checked ? yesNo(T, entry.resolved) : T.insightNotChecked(),
        use.element,
        use.processLevel ? T.riskProcessLevel() : use.elementName,
      ])),
      1,
    )];

  const run = card.lastRun;
  const currency = run?.currency ?? null;
  const f = run?.figures;
  const runSheet: Sheet = {
    name: T.insightLastRunSheet(),
    headers: [
      T.insightSource(), T.insightScenario(), T.insightSavedAt(), T.insightModelChanged(), T.insightScenarioChanged(), T.insightStopped(),
      T.insightReplications(), T.insightStarted(), T.insightCompleted(), T.insightInFlight(), T.insightCycleMean(), T.insightCycleP50(),
      T.insightCycleP90(), T.insightWaitMean(), T.insightThroughput(), T.insightCostPerCase(currency), T.insightTotalCost(currency),
    ],
    rows: run === null || f === undefined
      ? [[T.insightNotSimulated()]]
      : [[
          T.insightSimulated(), run.scenarioName, run.savedAt ?? T.insightDateUnknown(), yesNo(T, run.modelChanged), yesNo(T, run.scenarioChanged),
          yesNo(T, run.cancelled), f.replications, f.started, f.completed, f.inFlight, f.cycleTime?.mean, f.cycleTime?.p50, f.cycleTime?.p90,
          f.waitTime?.mean, f.throughputPerHour, f.costPerCase, f.totalCost,
        ]],
    // The counts are whole numbers; times, throughput and costs keep the two-or-three decimals of a report.
    formats: [...Array.from({ length: 10 }, () => undefined), ...Array.from({ length: 7 }, () => 'number' as const)],
    idOf: () => run?.runId ?? '',
  };

  return bookOf([
    sheetOf(
      T.insightProcessSheet(),
      [T.insightProcessId(), T.insightSlug(), T.insightName(), T.insightUnreadableMessage()],
      [[card.id, card.slug, card.name, card.unreadable]],
    ),
    list(T.insightRolesSheet(), card.roles, true),
    list(T.insightSystemsSheet(), card.systems),
    list(T.insightDocumentsSheet(), card.documents),
    list(T.insightInputsSheet(), card.inputs),
    list(T.insightOutputsSheet(), card.outputs),
    list(T.insightRisksSheet(), card.risks),
    list(T.insightControlsSheet(), card.controls),
    ...objectList(T.insightUsesSheet(), card.uses),
    ...objectList(T.insightMakesSheet(), card.makes),
    sheetOf(
      T.insightCallsSheet(),
      [T.insightElementId(), T.insightElementName(), T.insightCalledElement(), T.insightSlug(), T.insightProcessName()],
      card.calls.map((c) => [c.element, c.elementName, c.calledElement, c.target?.slug, c.target?.name]),
    ),
    sheetOf(
      T.insightCalledBySheet(),
      [T.insightSlug(), T.insightProcessName(), T.insightElementId(), T.insightElementName()],
      card.calledBy.map((c) => [c.slug, c.processName, c.element, c.elementName]),
    ),
    runSheet,
  ], T);
}

/**
 * One sheet per list of the card. A person's name and id are written only with `includePersons`
 * (#910): without it the holders are the positions and how many persons hold them.
 */
export function objectCardWorkbook(
  objectCard: ObjectCard,
  options: { readonly locale?: Locale | undefined; readonly includePersons?: boolean | undefined } = {},
): { bytes: Uint8Array; report: TableExportReport } {
  const T = agentToolMessages(options.locale ?? 'en');
  const card = options.includePersons === true ? objectCard : objectCardWithoutPersons(objectCard, options.locale);
  const { object } = card;
  /**
   * The column `Labels`, only in a sheet where some row has them (RM-08 § 10); there the export
   * report names a row by its column `id`, the object's.
   */
  const labelled = (name: string, headers: string[], rows: readonly { readonly labels?: readonly string[] }[], cells: CellValue[][], id: number): Sheet =>
    rows.some((row) => row.labels !== undefined)
      ? sheetOf(name, [...headers, T.insightLabels()], cells.map((row, i) => [...row, rows[i]!.labels?.join('; ')]), id)
      : sheetOf(name, headers, cells);
  const sheets: Sheet[] = [
    sheetOf(
      T.insightObjectSheet(),
      [T.insightField(), T.insightValue()],
      Object.entries(object).map(([field, value]) => [field, typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value)]),
    ),
    labelled(
      T.insightReferencesSheet(),
      [T.insightField(), T.insightType(), T.insightId(), T.insightName(), T.insightInCatalog()],
      card.references,
      card.references.map((r) => [r.field, r.type, r.id, r.name, yesNo(T, r.resolved)]),
      2,
    ),
    sheetOf(
      T.insightProcessUsesSheet(),
      [T.insightSlug(), T.insightProcessId(), T.insightProcessName(), T.insightElementId(), T.insightElementName(), T.insightRelation(), T.insightProcessLevel()],
      card.processUses.flatMap((p) => p.uses.map((u) => [p.slug, p.process, p.name, u.element, u.elementName, u.relation, yesNo(T, u.processLevel)])),
    ),
    labelled(
      T.insightObjectUsesSheet(),
      [T.insightType(), T.insightId(), T.insightName(), T.insightField()],
      card.objectUses,
      card.objectUses.map((u) => [u.type, u.id, u.name, u.field]),
      1,
    ),
    ...(card.mapUses === undefined ? [] : [sheetOf(
      T.insightMapsSheet(),
      [T.insightMapId(), T.insightMapName(), T.insightNodeId(), T.insightNodeName(), T.insightGroup()],
      card.mapUses.map((u) => [u.map, u.mapName, u.node, u.nodeName, u.group]),
    )]),
    sheetOf(
      T.insightUnreadableSheet(),
      [T.insightSlug(), T.insightProcessId(), T.insightProcessName(), T.insightUnreadableMessage()],
      card.unreadable.map((p) => [p.slug, p.id, p.name, p.message]),
    ),
  ];
  if (card.holders !== undefined) {
    const { positions, persons } = card.holders;
    const rows: CellValue[][] = positions.map((p) => [p.type, p.id, p.name]);
    if (options.includePersons === true) for (const p of persons) rows.push([p.type, p.id, p.name]);
    else if (persons.length > 0) rows.push(['person', null, T.insightPersonsOmitted(persons.length)]);
    sheets.push(sheetOf(T.insightHoldersSheet(), [T.insightKind(), T.insightId(), T.insightName()], rows, 1));
  }
  if (card.poolLinks !== undefined) {
    sheets.push(sheetOf(
      T.insightPoolLinksSheet(),
      [T.insightProcessId(), T.insightPool(), T.insightResolved()],
      card.poolLinks.map((l) => [l.process, l.pool, yesNo(T, l.resolved)]),
    ));
  }
  if (card.inherent !== undefined && card.residual !== undefined) {
    const assessed = [[T.riskInherent(), card.inherent], [T.riskResidual(), card.residual]] as const;
    sheets.push(sheetOf(
      T.insightAssessmentSheet(),
      [T.insightBasis(), T.insightState(), T.insightReason(), T.riskLikelihood(), T.riskImpact(), T.riskScore(), T.riskBand()],
      assessed.map(([basis, a]) => [basis, a.state, a.reason, a.likelihood, a.impact, a.score, a.band]),
    ));
  }
  return bookOf(sheets, T);
}
