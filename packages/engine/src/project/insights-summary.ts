/**
 * The gaps of a repository (#926, epic #910), with their XLSX: what the usage index, the process
 * tree, the map index, the catalog lint and the risk views each report as missing, in one place. Each
 * section says how much it examined, so "no gaps" and "not checked" never look alike. Derived, never
 * stored; pure: no `node:*`, no clock; same input, same bytes. No scores and no thresholds.
 */
import { annotatableElements } from '../bpmn/annotate.js';
import type { UnreadableProcess } from '../element-table.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import type { CellValue } from '../xlsx.js';
import type { CatalogObject } from './catalog.js';
import { activityWalk, brokenPoolLinks, responsibleElements, type BrokenPoolLink } from './catalog-lint.js';
import type { TableExportReport } from './catalog-table.js';
import { bookOf, sheetOf } from './insights-cards.js';
import { summaryWithoutPersons, typedNodeName, withPersonRule } from './insights-persons.js';
import { mapGeometry, mapOf, shownName } from './map-geometry.js';
import { mapIndex } from './map-index.js';
import type { MapNode } from './maps.js';
import { processTree, type UnresolvedCall } from './process-tree.js';
import { processesOf } from './repository.js';
import { list, type Sheet } from './risk-exports.js';
import { byName, riskAssessment, riskControlMatrix, riskPlaces, type RiskAssessment, type RiskViewRef } from './risk-views.js';
import type { ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';
import { catalogKey, usageOfReadable, type CatalogUse, type Pause, type UnresolvedReference } from './usage.js';

export type SummarySection<Row> =
  /** `partial`: read from the models, and some process could not be read. */
  | { readonly checked: true; readonly examined: number; readonly rows: readonly Row[]; readonly partial?: true }
  | { readonly checked: false; readonly reason: 'no-catalog' | 'unreadable-process' };

/** An element of a process: where a row points. */
export interface SummaryActivity {
  readonly process?: string;
  readonly slug: string;
  readonly processName: string;
  readonly element: string;
  readonly elementName: string;
}

/**
 * A reference to nothing: `type` and `id` are the missing target, the rest is where it is written (an
 * element, or another object). `person`: the target or the source is a person (`summaryWithoutPersons`).
 */
export type SummaryReference = {
  readonly type: string;
  readonly id?: string;
  readonly person?: true;
} & (
  | (SummaryActivity & { readonly relation: string })
  | {
      readonly source: { readonly type: string; readonly id?: string; readonly name?: string };
      readonly field: string;
      readonly found?: string;
    }
);

export interface SummaryCall extends SummaryActivity {
  readonly calledElement: string;
  readonly reason: UnresolvedCall['reason'];
}

/** A case of `W-ENLACE-POOL`: `type` and `id` are the role that holds the link. */
export interface SummaryPoolLink {
  readonly type: 'role';
  readonly id: string;
  readonly name: string;
  readonly reason: BrokenPoolLink['reason'];
  /** The process id and pool key of the link; absent for a `malformed` value. */
  readonly process?: string;
  readonly pool?: string;
}

/** A map node whose target is nothing: `process`, `missingMap` or `missingObject` is what it names. */
export interface SummaryMapTarget {
  readonly map: string;
  readonly mapName: string;
  readonly node: string;
  readonly nodeName: string;
  readonly process?: string;
  readonly missingMap?: string;
  readonly missingObject?: { readonly type: string; readonly id: string };
}

export interface SummaryObject {
  readonly type: string;
  readonly id: string;
  readonly name: string;
  /** Unused objects only: the number of maps that show it (RM-07 § 11.1); absent when none does. */
  readonly onMaps?: number;
}

export type SummaryRisk = SummaryObject;

export interface SummaryUncontrolled extends SummaryActivity {
  readonly processLevel: boolean;
  /** `person`: the reference holds the id of a person, which no risk has. */
  readonly risks: readonly (Partial<RiskViewRef> & { readonly resolved: boolean; readonly person?: true })[];
}

export interface SummaryUnassessedRisk extends SummaryRisk {
  readonly state: RiskAssessment['state'];
  readonly reason?: RiskAssessment['reason'];
  readonly residual: RiskAssessment['state'];
  readonly residualReason?: RiskAssessment['reason'];
}

export interface RepositorySummary {
  /** Processes that could not be read. */
  readonly unreadable: readonly UnreadableProcess[];
  readonly activitiesWithoutResponsible: SummarySection<SummaryActivity>;
  readonly unresolvedReferences: SummarySection<SummaryReference>;
  readonly unresolvedCalls: SummarySection<SummaryCall>;
  readonly unresolvedPoolLinks: SummarySection<SummaryPoolLink>;
  readonly unresolvedMapTargets: SummarySection<SummaryMapTarget>;
  readonly unusedObjects: SummarySection<SummaryObject>;
  readonly risksWithoutControl: SummarySection<SummaryRisk>;
  readonly elementsWithUncontrolledRisk: SummarySection<SummaryUncontrolled>;
  readonly risksWithoutAssessment: SummarySection<SummaryUnassessedRisk>;
}

/** The types with an object card, in the order unused objects are listed. */
const CARD_TYPES: readonly string[] = ['role', 'unit', 'system', 'document', 'risk', 'control', 'product', 'data-entity'];

const NO_CATALOG = { checked: false, reason: 'no-catalog' } as const;

/**
 * The references read and, of them, those to nothing. A reference an element holds twice is one, as
 * on the cards. The fields of objects are already read once per id (`referencesOf`).
 */
function readReferences(
  uses: Readonly<Record<string, readonly CatalogUse[]>>,
  unresolved: readonly UnresolvedReference[],
): { examined: number; dangling: UnresolvedReference[] } {
  const seen = new Set<string>();
  const first = (key: string, use: CatalogUse): boolean => {
    if (!('element' in use)) return true;
    const at = JSON.stringify([key, use.slug, use.element, use.relation]);
    if (seen.has(at)) return false;
    seen.add(at);
    return true;
  };
  let examined = 0;
  for (const [key, ofKey] of Object.entries(uses)) for (const use of ofKey) if (first(key, use)) examined += 1;
  const dangling = unresolved.filter((use) => first(catalogKey(use), use));
  return { examined: examined + dangling.length, dangling };
}

/**
 * The summary of `document`. `pause` is awaited between processes and between the sections that
 * look at the whole repository. A model that cannot be read is listed in `unreadable`, never thrown.
 */
export async function repositorySummary(
  document: ProjectDocument,
  options: { readonly locale?: Locale | undefined; readonly pause?: Pause | undefined } = {},
): Promise<RepositorySummary> {
  const { pause } = options;
  const { index, unreadable } = await usageOfReadable(document, options);
  await pause?.();
  const catalog = document.catalog ?? [];
  /** `catalogKey` → object; the first one when a key repeats. */
  const objects = new Map<string, CatalogObject>();
  const persons = new Set<string>();
  for (const object of catalog) {
    if (!objects.has(catalogKey(object))) objects.set(catalogKey(object), object);
    if (object.type === 'person') persons.add(object.id);
  }
  const processes = processesOf(document);
  const bySlug = new Map(processes.map((p) => [p.slug, p]));
  const partial = unreadable.length > 0 ? ({ partial: true } as const) : {};
  const section = <Row>(examined: number, rows: readonly Row[], fromModels = false): SummarySection<Row> => ({
    checked: true,
    examined,
    rows,
    ...(fromModels ? partial : {}),
  });
  const source = (slug: string, element: string, elementName: string): SummaryActivity => {
    const { id, name } = bySlug.get(slug)!;
    return { ...(id !== undefined ? { process: id } : {}), slug, processName: name, element, elementName };
  };

  const references = readReferences(index.uses, index.unresolved);
  /** By slug, the elements a row of an unresolved reference is about. */
  const wanted = new Map<string, Set<string>>();
  for (const use of references.dangling) {
    if (!('element' in use)) continue;
    let elements = wanted.get(use.slug);
    if (elements === undefined) wanted.set(use.slug, (elements = new Set()));
    elements.add(use.element);
  }

  const tree = processTree(document);
  await pause?.();

  const responsible = responsibleElements(index);
  const skipped = new Set(unreadable.map((p) => p.slug));
  let activities = 0;
  const idle: SummaryActivity[] = [];
  /** `slug\nelement` → name. */
  const names = new Map<string, string>();
  for (const process of processes) {
    if (skipped.has(process.slug)) continue;
    const elements = await annotatableElements(process.model.xml);
    const nameOf = (element: string): string => (Object.hasOwn(elements, element) ? elements[element]!.name : '');
    const walk = activityWalk(elements, process.slug, responsible);
    activities += walk.activities;
    for (const element of walk.without) idle.push(source(process.slug, element, nameOf(element)));
    for (const element of wanted.get(process.slug) ?? []) names.set(`${process.slug}\n${element}`, nameOf(element));
    await pause?.();
  }

  let calls = 0;
  for (const ofCaller of Object.values(tree.calls)) calls += ofCaller.length;
  const lostCalls = tree.unresolved.map((call): SummaryCall => ({
    ...source(call.process, call.element, call.name ?? ''),
    calledElement: call.calledElement,
    reason: call.reason,
  }));

  const maps = mapIndex(document);
  let targets = maps.unresolved.length;
  for (const uses of [...maps.processes.values(), ...maps.maps.values(), ...maps.objects.values()]) targets += uses.length;
  /** The drawn nodes of each map with a lost target. */
  const drawn = new Map<string, ReadonlyMap<string, MapNode>>();
  const lostTargets = maps.unresolved.map((use): SummaryMapTarget => {
    const map = mapOf(document, use.map)!;
    let nodes = drawn.get(use.map);
    if (nodes === undefined) drawn.set(use.map, (nodes = mapGeometry(map).nodes));
    const node = nodes.get(use.node)!;
    const row: SummaryMapTarget = {
      map: use.map,
      node: use.node,
      ...('object' in use ? { missingObject: use.object } : 'process' in use ? { process: use.process } : { missingMap: use.missingMap }),
      mapName: map.name,
      nodeName: shownName(document, node).name,
    };
    // A name the user typed in the box prints as typed, even when it is the id (RM-07 § 19).
    if ((node.name ?? '').trim() !== '') typedNodeName(row);
    return row;
  });
  await pause?.();

  const found = {
    unreadable,
    activitiesWithoutResponsible: section(activities, idle, true),
    unresolvedCalls: section(calls, lostCalls, true),
    unresolvedMapTargets: section(targets, lostTargets),
  };
  if (formatVersionOf(document) !== 3) {
    return withPersonRule<RepositorySummary>({
      ...found,
      unresolvedReferences: NO_CATALOG,
      unresolvedPoolLinks: NO_CATALOG,
      unusedObjects: NO_CATALOG,
      risksWithoutControl: NO_CATALOG,
      elementsWithUncontrolledRisk: NO_CATALOG,
      risksWithoutAssessment: NO_CATALOG,
    }, document);
  }

  const unresolved = references.dangling.map((use): SummaryReference => {
    const target = { type: use.type, id: use.id };
    if ('element' in use) {
      return {
        ...target,
        ...(persons.has(use.id) ? { person: true as const } : {}),
        ...source(use.slug, use.element, names.get(`${use.slug}\n${use.element}`) ?? ''),
        relation: use.relation,
      };
    }
    const holder = objects.get(use.object)!;
    return {
      ...target,
      ...(holder.type === 'person' || persons.has(use.id) ? { person: true as const } : {}),
      source: { type: holder.type, id: holder.id, name: holder.name },
      field: use.field,
      ...(use.found === undefined ? {} : { found: use.found }),
    };
  });

  const broken = brokenPoolLinks(document, index.poolLinks);
  const lostLinks = broken.map(({ role, link, reason }): SummaryPoolLink => ({
    type: 'role',
    id: role.id,
    name: role.name,
    reason,
    ...(link === undefined ? {} : { process: link.process, pool: link.pool }),
  }));
  // A malformed value holds no link that can be counted: it is one thing examined.
  const links = index.poolLinks.length + broken.filter((b) => b.link === undefined).length;

  let unused: SummarySection<SummaryObject> = { checked: false, reason: 'unreadable-process' };
  if (unreadable.length === 0) {
    const linked = new Set(index.poolLinks.filter((link) => link.resolved).map((link) => catalogKey({ type: 'role', id: link.role })));
    const candidates = [...objects].filter(([, object]) => CARD_TYPES.includes(object.type));
    const rows = candidates
      .filter(([key]) => index.uses[key]!.length === 0 && !linked.has(key))
      .map(([, object]) => object)
      .sort((a, b) => CARD_TYPES.indexOf(a.type) - CARD_TYPES.indexOf(b.type) || byName(a, b))
      .map(({ type, id, name }): SummaryObject => {
        const onMaps = new Set(maps.objects.get(catalogKey({ type, id }))?.map((use) => use.map)).size;
        return { type, id, name, ...(onMaps === 0 ? {} : { onMaps }) };
      });
    unused = section(candidates.length, rows);
  }
  await pause?.();

  const matrix = riskControlMatrix(catalog);
  const riskName = new Map(matrix.risks.map((risk) => [risk.id, risk.name]));
  const riskRow = (id: string): SummaryRisk => ({ type: 'risk', id, name: riskName.get(id)! });
  const unassessed = matrix.risks.flatMap(({ id }): SummaryUnassessedRisk[] => {
    const inherent = riskAssessment(catalog, id, 'inherent');
    if (inherent.state === 'placed') return [];
    const residual = riskAssessment(catalog, id, 'residual');
    return [{
      ...riskRow(id),
      state: inherent.state,
      ...(inherent.reason === undefined ? {} : { reason: inherent.reason }),
      residual: residual.state,
      ...(residual.reason === undefined ? {} : { residualReason: residual.reason }),
    }];
  });
  await pause?.();

  const places = await riskPlaces(document, index, pause);
  const uncontrolled = places.processes.flatMap(({ slug, elementsWithoutControl }) =>
    elementsWithoutControl.map(({ element, name, processLevel, risks }): SummaryUncontrolled => ({
      ...source(slug, element, name),
      processLevel,
      risks: risks.map((risk) => (persons.has(risk.id) ? { ...risk, person: true as const } : risk)),
    })));

  return withPersonRule<RepositorySummary>({
    ...found,
    unresolvedReferences: section(references.examined, unresolved, true),
    unresolvedPoolLinks: section(links, lostLinks),
    unusedObjects: unused,
    risksWithoutControl: section(matrix.risks.length, matrix.risksWithoutControls.map(riskRow)),
    elementsWithUncontrolledRisk: section(places.examined, uncontrolled, true),
    risksWithoutAssessment: section(matrix.risks.length, unassessed),
  }, document);
}

/**
 * A first sheet with what each section examined, or why it did not, then one sheet per section, a
 * row per row, and the processes that could not be read. A person's name and id are written only
 * with `includePersons` (#910). A `RangeError` past the size guard of the exports.
 */
export function repositorySummaryWorkbook(
  summary: RepositorySummary,
  options: { readonly locale?: Locale | undefined; readonly includePersons?: boolean | undefined } = {},
): { bytes: Uint8Array; report: TableExportReport } {
  const T = agentToolMessages(options.locale ?? 'en');
  const s = options.includePersons === true ? summary : summaryWithoutPersons(summary, options.locale);
  const overview: CellValue[][] = [];
  const sheets: Sheet[] = [];
  /** `id` is the column of `headers` that names the row in the export report. */
  const add = <Row>(name: string, of: SummarySection<Row>, headers: string[], cells: (row: Row) => CellValue[], id: number): void => {
    const why = of.checked ? undefined : of.reason === 'no-catalog' ? T.insightNoCatalog() : T.insightUnreadableReason();
    overview.push(of.checked
      ? [name, of.rows.length, of.examined, T.insightChecked(), of.partial === true ? T.raciViewYes() : T.raciViewNo()]
      : [name, null, null, why, null]);
    sheets.push(sheetOf(name, headers, of.checked ? of.rows.map(cells) : [[why]], id));
  };
  const element = [T.insightSlug(), T.insightProcessName(), T.insightElementId(), T.insightElementName()];
  const at = (row: SummaryActivity): CellValue[] => [row.slug, row.processName, row.element, row.elementName];

  add(T.insightNoResponsibleSheet(), s.activitiesWithoutResponsible, element, at, 2);
  add(
    T.insightUnresolvedReferencesSheet(),
    s.unresolvedReferences,
    [T.insightMissingType(), T.insightMissingId(), ...element, T.insightRelation(), T.insightSourceType(), T.insightSourceId(), T.insightSourceName(), T.insightField()],
    (row) => {
      const target = [row.type, row.id ?? T.insightNameOmitted()];
      if ('element' in row) return [...target, ...at(row), row.relation];
      // Only a person's source loses its name.
      return [...target, null, null, null, null, null, row.source.type, row.source.id, row.source.name ?? T.insightNameOmitted(), row.field];
    },
    1,
  );
  add(T.insightUnresolvedCallsSheet(), s.unresolvedCalls, [...element, T.insightCalledElement(), T.insightReason()], (row) => [...at(row), row.calledElement, row.reason], 2);
  add(
    T.insightUnresolvedPoolSheet(),
    s.unresolvedPoolLinks,
    [T.insightId(), T.insightName(), T.insightProcessId(), T.insightPool(), T.insightReason()],
    (row) => [row.id, row.name, row.process, row.pool, row.reason],
    0,
  );
  add(
    T.insightUnresolvedMapSheet(),
    s.unresolvedMapTargets,
    [T.insightMapId(), T.insightMapName(), T.insightNodeId(), T.insightNodeName(), T.insightMissingType(), T.insightMissingId()],
    (row) => [
      row.map,
      row.mapName,
      row.node,
      row.nodeName,
      row.missingObject?.type ?? (row.process === undefined ? 'map' : 'process'),
      row.missingObject?.id ?? row.process ?? row.missingMap,
    ],
    2,
  );
  const onMaps = s.unusedObjects.checked && s.unusedObjects.rows.some((row) => row.onMaps !== undefined);
  add(
    T.insightUnusedSheet(),
    s.unusedObjects,
    [T.insightType(), T.insightId(), T.insightName(), ...(onMaps ? [T.insightOnMaps()] : [])],
    (row) => [row.type, row.id, row.name, ...(onMaps ? [row.onMaps] : [])],
    1,
  );
  add(T.insightNoControlSheet(), s.risksWithoutControl, [T.insightId(), T.insightName()], (row) => [row.id, row.name], 0);
  add(
    T.insightUncontrolledSheet(),
    s.elementsWithUncontrolledRisk,
    [...element, T.insightProcessLevel(), T.riskRisks()],
    (row) => [
      ...at(row),
      row.processLevel ? T.raciViewYes() : T.raciViewNo(),
      list(row.risks.map((r) => r.name ?? (r.id === undefined ? T.insightNameOmitted() : `[${r.id}]`))),
    ],
    2,
  );
  add(
    T.insightUnassessedSheet(),
    s.risksWithoutAssessment,
    [T.insightId(), T.insightName(), T.insightState(), T.insightReason(), T.insightResidualState(), T.insightResidualReason()],
    (row) => [row.id, row.name, row.state, row.reason, row.residual, row.residualReason],
    0,
  );

  return bookOf([
    sheetOf(T.insightSummarySheet(), [T.insightSection(), T.insightGaps(), T.insightExamined(), T.insightStatus(), T.insightPartial()], overview),
    ...sheets,
    sheetOf(
      T.insightUnreadableSheet(),
      [T.insightSlug(), T.insightProcessId(), T.insightProcessName(), T.insightUnreadableMessage()],
      s.unreadable.map((p) => [p.slug, p.id, p.name, p.message]),
    ),
  ], T);
}
