/**
 * Person ids in the Insights outputs (#993): a person's id written in a field of another type (a
 * risk owned by a person) is not printed without `includePersons`, as their name is not. The row
 * stays, so the problem is still reported and counted. Pure.
 */
import type { ImpactReport } from './impact.js';
import type { CatalogReference } from '../bpmn/annotate.js';
import type { Difference, Json } from '../bpmn/compare-models.js';
import type { VersionComparison } from './version-compare.js';
import type { CompareRow } from '../core/compare.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import { readableField } from './catalog.js';
import { localizedReason } from './json-bounds.js';
import type { CardEntry, CardObjectEntry, CardReference, ObjectCard, ProcessCard } from './insights-cards.js';
import type { RepositorySummary, SummaryMapTarget, SummaryReference, SummarySection } from './insights-summary.js';
import { shownName } from './map-geometry.js';
import type { MapNode } from './maps.js';
import { processesOf } from './repository.js';
import type { ProcessSipoc, SipocDocument, SipocParty, SipocTask } from './sipoc.js';
import type { ProjectDocument } from './types.js';
import { catalogKey, expectedTypeOf, isUnknownTyped, REFERENCE_FIELDS } from './usage.js';

/**
 * Whether `id`, written where a `type` is expected, must not be printed. Without a `type` (a value
 * of a field that is no reference), only the id of a person object is.
 */
type Hidden = (type: string | undefined, id: string) => boolean;

/**
 * `Hidden`, and for what RM-08 adds (§ 17) the same with a person anywhere in the value: `inside`
 * for a type that is text of the file, `within` for the id of a `uses` or `makes` and of the
 * references of a product or data entity.
 */
type Rule = Hidden & { readonly inside: (text: string) => boolean; readonly within: (type: string, id: string) => boolean };

/** Whether `person-`, or one of `persons` (ids and names), is anywhere in a text, in any letter case. */
function personInside(persons: Iterable<string>): (text: string) => boolean {
  // What holds `person-` is already found by it.
  const needles = ['person-', ...[...persons].filter((text) => text.trim() !== '').map((text) => text.toLowerCase()).filter((text) => !text.includes('person-'))];
  /** Each text is asked once, however many rows have it. */
  const found = new Map<string, boolean>();
  return (text) => {
    let answer = found.get(text);
    if (answer === undefined) {
      const lower = text.toLowerCase();
      found.set(text, (answer = needles.some((needle) => lower.includes(needle))));
    }
    return answer;
  };
}

/** The one rule: nothing of the expected type has the id, and it is a person's or reads as one. */
function ruleFor(persons: ReadonlySet<string>, keys: ReadonlySet<string>, ids: ReadonlySet<string>, names: readonly string[] = []): Rule {
  const inside = personInside([...persons, ...names]);
  const hidden: Hidden = (type, id) =>
    type === undefined
      ? persons.has(id) && !ids.has(id)
      : !keys.has(catalogKey({ type, id })) && (persons.has(id) || id.startsWith('person-'));
  return Object.assign(hidden, { inside, within: (type: string, id: string) => !keys.has(catalogKey({ type, id })) && inside(id) });
}

/** Without a document nothing is known to exist: for a card or summary that is a copy. */
const BY_PREFIX = ruleFor(new Set(), new Set(), new Set());

/**
 * The rule of the document each card or summary came from. Kept beside the object, not in it: what
 * the app draws and what `--persons` prints stay as they were, and an export of the same object (the
 * app's) follows the rule with nothing to pass.
 */
const RULES = new WeakMap<object, Rule>();

/** The document itself, for a result that quotes a reason of the reader (`scrubber`). */
const SOURCES = new WeakMap<object, ProjectDocument>();

/** @internal The rule of `document`, for an output that is not a card or a summary (KPIs, #965). */
export function personRule(document: ProjectDocument): Rule {
  const persons = new Set<string>();
  const names: string[] = [];
  const keys = new Set<string>();
  /** Ids of objects that are not persons. */
  const ids = new Set<string>();
  for (const object of document.catalog ?? []) {
    keys.add(catalogKey(object));
    if (object.type === 'person') {
      persons.add(object.id);
      names.push(object.name);
    } else ids.add(object.id);
  }
  for (const { id } of processesOf(document)) if (id !== undefined) keys.add(catalogKey({ type: 'process', id }));
  return ruleFor(persons, keys, ids, names);
}

/**
 * @internal RM-07 § 19, the one rule for the id of a map target, wherever it is printed (a box, a
 * list, a warning): an unresolved one (a type without a row never resolves) that is a person's, starts
 * with `person-` or is the target of type `person` reads as left out. The rule of the document is
 * built only when one is met.
 */
export function mapTargetIdPrinter(document: ProjectDocument, locale: Locale = 'en'): TargetPrinter {
  let hidden: Hidden | undefined;
  return targetPrinter(() => (hidden ??= personRule(document)), locale);
}

type TargetPrinter = (target: { readonly type?: string; readonly id: string; readonly resolved: boolean }) => string;

function targetPrinter(rule: () => Hidden, locale: Locale): TargetPrinter {
  // A `person` target is a person's id whatever can be read. Else no object has the type '': the id decides.
  return ({ type, id, resolved }) =>
    !resolved && (type === 'person' || rule()('', id)) ? agentToolMessages(locale).insightPersonHidden() : id;
}

/** The rows of map targets whose `nodeName` the user typed in the box. */
const TYPED_NAMES = new WeakSet<SummaryMapTarget>();

/** @internal Says that the `nodeName` of `row` is what the user typed, not the id of its target. */
export function typedNodeName(row: SummaryMapTarget): void {
  TYPED_NAMES.add(row);
}

/**
 * `shownName` for a picture, its text alternative and the canvas: an object node says no person's id
 * (§ 19). The name the user typed in the box stays; a process node is shown as always.
 */
export function printedName(document: ProjectDocument, locale: Locale = 'en'): (node: MapNode) => ReturnType<typeof shownName> {
  const print = mapTargetIdPrinter(document, locale);
  return (node) => {
    const shown = shownName(document, node);
    const { target } = shown;
    if (node.kind !== 'object' || target === undefined) return shown;
    const id = print(target);
    if (id === target.id) return shown;
    // Without a name of its own the box shows the id.
    return { ...shown, name: (node.name ?? '').trim() === '' ? id : shown.name, target: { ...target, id } };
  };
}

/** The fields of § 6.3 whose values are text of the file; the others are types, names, texts or element ids. */
const VALUE_FIELDS: ReadonlySet<string> = new Set(['attributes', 'properties', 'extensions']);

/** `value` with `hide` over every string in it. Iterative: a content value is nested as the file has it. */
function overStrings(value: Json, hide: (text: string) => string): Json {
  const root: Json[] = [value];
  const pending: [Record<string, Json>, string][] = [[root as unknown as Record<string, Json>, '0']];
  while (pending.length > 0) {
    const [holder, key] = pending.pop()!;
    const held = holder[key]!;
    if (typeof held === 'string') holder[key] = hide(held);
    else if (typeof held === 'object' && held !== null) {
      // `fromEntries` defines own properties: an attribute may be called `__proto__`.
      const copy = (Array.isArray(held) ? [...held] : Object.fromEntries(Object.entries(held))) as Record<string, Json>;
      holder[key] = copy;
      for (const inner of Object.keys(copy)) pending.push([copy, inner]);
    }
  }
  return root[0]!;
}

/**
 * @internal The comparison of two versions without persons (#993, VERSIONS § 11): in `references`, an
 * id that does not resolve to the type expected and is a person's or reads as one is left out; so is
 * a content value that is such an id, or a list of them. Names, notes and documentation stay as written.
 */
export function comparisonWithoutPersons(comparison: VersionComparison, document: ProjectDocument, locale: Locale): VersionComparison {
  if (!('items' in comparison)) return comparison;
  const rule = personRule(document);
  const label = agentToolMessages(locale).insightPersonHidden();
  const taken = new Set((document.catalog ?? []).map((object) => object.id));
  // A person of the catalog, or an id with the shape the program gives one that nothing has:
  // `person-to-person` is text.
  const hidden = (id: string): boolean => rule(undefined, id) || (/^person-[0-9a-z]{12}$/.test(id) && !taken.has(id));
  const value = (text: string): string =>
    text.split(/([,;])/).map((part) => (hidden(part.trim()) ? part.replace(part.trim(), label) : part)).join('');
  const reference = (text: string): string => {
    const [, kind, type, id] = /^([^: ]*)(?::([^ ]*))? (.*)$/s.exec(text) ?? [];
    if (id === undefined) return text;
    const expected = expectedTypeOf({ kind: kind!, type } as Pick<CatalogReference, 'kind' | 'type'>);
    // An unknown type, or a space where no id has one: a person anywhere in it is enough.
    const left = expected === undefined || id.includes(' ') ? rule.within(expected ?? '', text.slice(kind!.length + 1)) : rule(expected, id);
    return left ? `${expected === undefined ? kind : text.slice(0, text.length - id.length - 1)} ${label}` : text;
  };
  const difference = (found: Difference): Difference => {
    const hide = found.field === 'references' ? reference : VALUE_FIELDS.has(found.field) ? value : undefined;
    if (hide === undefined) return found;
    return {
      ...found,
      ...(found.before === undefined ? {} : { before: overStrings(found.before, hide) }),
      ...(found.after === undefined ? {} : { after: overStrings(found.after, hide) }),
    };
  };
  const scrub = personScrubber(document, locale);
  /** `/resources/<key>/…`: a scenario may key a resource by a person's id. */
  const pointer = (path: string): string => {
    const [root, at, key, ...rest] = path.split('/');
    return at === 'resources' && key !== undefined && hidden(key.replaceAll('~1', '/').replaceAll('~0', '~'))
      ? [root, at, label, ...rest].join('/')
      : path;
  };
  const row = (found: CompareRow): CompareRow =>
    found.scope === 'resources' && found.id !== null && hidden(found.id)
      ? { ...found, id: label, kpi: `resources.${label}.${found.metric}` }
      : found;
  return {
    ...comparison,
    ...(comparison.incomplete === undefined ? {} : { incomplete: comparison.incomplete.map((side) => ({ ...side, lost: side.lost.map(scrub) })) }),
    file: comparison.file.map(difference),
    items: comparison.items.map((item) => ({ ...item, fields: item.fields.map(difference) })),
    scenarios: comparison.scenarios.map((s) => (s.paths === undefined ? s : { ...s, paths: s.paths.map(pointer) })),
    ...(comparison.results === undefined
      ? {}
      : {
          results: comparison.results.map((r) =>
            r.comparison === undefined ? r : { ...r, comparison: { ...r.comparison, rows: r.comparison.rows.map(row) } },
          ),
        }),
  };
}

/**
 * @internal For messages that are not part of a file (the reports' `notes`), which quote whatever a
 * parser found: every person's id and name in them, and any `person-` id nothing else has, replaced.
 */
export function personScrubber(document: ProjectDocument, locale: Locale): (text: string) => string {
  const catalog = document.catalog ?? [];
  const processes = processesOf(document);
  const others = new Set([
    ...catalog.flatMap((o) => (o.type === 'person' ? [] : [o.id])),
    ...processes.flatMap((p) => [p.slug, p.id ?? p.slug]),
  ]);
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const known = catalog
    .flatMap((o) => (o.type === 'person' ? [o.id, o.name] : []))
    .filter((text) => text.trim() !== '' && !others.has(text))
    .sort((a, b) => b.length - a.length);
  // Whole words only, so that a short id does not eat the middle of another word.
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...known.map(escape), 'person-[\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}_]'].join('|')})(?![\\p{L}\\p{N}_-])`, 'gu');
  const label = agentToolMessages(locale).insightPersonHidden();
  return (text) => text.replace(pattern, (found) => (others.has(found) ? found : label));
}

/** The catalog fields the manual and the risk report print as stored; a KPI's unit is read there. */
const PRINTED = new Set([
  'name', 'description', 'attributes', 'url', 'attachment', 'likelihoodLevels', 'impactLevels', 'bands', 'assessedOn', 'kind', 'method', 'frequency', 'direction', 'source',
]);
/** Those of `PRINTED` with a closed set of values: a valid one says what it means, whoever has it as an id. */
const TOKENS = new Set(['assessedOn', 'kind', 'method', 'frequency', 'direction', 'source']);

/**
 * @internal The document the manual and the risk report are written from without persons (#988): a
 * printed catalog value that is exactly a person's id reads as left out; free text that only
 * contains an id stays as written. Only the printed fields are read, as deep as the builders do (a
 * list and the fields of its items): what an unknown field holds may be nested without limit.
 */
export function withoutPersonValues(document: ProjectDocument, locale: Locale): ProjectDocument {
  if (document.catalog === undefined) return document;
  const hidden = personRule(document);
  const label = agentToolMessages(locale).insightPersonHidden();
  const text = (value: unknown): unknown => (typeof value === 'string' && hidden(undefined, value) ? label : value);
  const item = (value: unknown): unknown =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).map(([key, field]) => [key, text(field)]))
      : text(value);
  const catalog = document.catalog.map((object) =>
    object.type === 'person' ? object : (Object.fromEntries(Object.entries(object).map(([key, value]) =>
      [key, !PRINTED.has(key) || (TOKENS.has(key) && readableField(object, key) !== undefined) ? value
        : Array.isArray(value) ? value.map(item) : item(value)])) as unknown as typeof object));
  return { ...document, catalog };
}

/** @internal Remembers the rule of `document` for `derived`, which it returns. */
export function withPersonRule<T extends object>(derived: T, document: ProjectDocument): T {
  RULES.set(derived, personRule(document));
  SOURCES.set(derived, document);
  return derived;
}

/**
 * The one rule for a text of the engine or of a parser, which may quote a piece of a file (a reason
 * in `problems` or `unreadable`): without `persons`, every person id in it, and anything that reads
 * as one, is replaced (#965, #1061).
 */
export function scrubber(document: ProjectDocument, persons: boolean | undefined, locale: Locale = 'en'): (text: string) => string {
  if (persons === true) return (text) => localizedReason(text, locale);
  const label = agentToolMessages(locale).insightPersonHidden();
  const ids = new Set((document.catalog ?? []).filter((o) => o.type === 'person').map((o) => o.id));
  // `JSON.parse` quotes a window of the file, which may hold only the tail of an id: the quote goes whole.
  return (text) => withoutJsonQuote(localizedReason(text, locale)).replace(/[a-z0-9][a-z0-9-]*/g, (word) => (ids.has(word) || word.startsWith('person-') ? label : word));
}

/**
 * `text` with what `JSON.parse` quotes, from the first `"` to the one before ` is not valid JSON`,
 * cut to `…`. Any other reason, however many quotes it has, stays. Linear: a regex that restarts at
 * every quote takes half a minute on a long reason of a model (#1061).
 */
function withoutJsonQuote(text: string): string {
  const after = text.lastIndexOf(' is not valid JSON');
  if (after < 0) return text;
  const quoted = text.slice(0, after);
  let from = quoted.indexOf('"');
  const to = quoted.endsWith('...') ? after - 4 : after - 1;
  if (from < 0 || to <= from || text[to] !== '"') return text;
  if (quoted.slice(0, from).endsWith('...')) from -= 3;
  return `${text.slice(0, from)}…${text.slice(after)}`;
}

/** `list` with each reason under `scrubber`; `file` and the rest, which say what to fix, stay. */
export function scrubbedMessages<T extends { readonly message: string }>(
  list: readonly T[],
  document: ProjectDocument,
  persons: boolean | undefined,
  locale: Locale = 'en',
): T[] {
  const scrub = scrubber(document, persons, locale);
  return list.map((item) => ({ ...item, message: scrub(item.message) }));
}

const LIST_TYPES = { roles: 'role', systems: 'system', documents: 'document', inputs: 'document', outputs: 'document', risks: 'risk', controls: 'control' } as const;

export function processCardWithoutPersons(card: ProcessCard, locale: Locale = 'en'): ProcessCard {
  const hidden = RULES.get(card) ?? BY_PREFIX;
  const label = agentToolMessages(locale).insightPersonHidden();
  const lists: Partial<Record<keyof typeof LIST_TYPES, readonly CardEntry[]>> = {};
  for (const [name, type] of Object.entries(LIST_TYPES) as [keyof typeof LIST_TYPES, string][]) {
    const entries = card[name];
    if (entries !== undefined) lists[name] = entries.map((e) => (!e.resolved && hidden(type, e.id) ? { ...e, id: label } : e));
  }
  /** `uses` and `makes`: only when the card has them; the type found may be a person's too (RM-08 § 17). */
  const objects: { uses?: readonly CardObjectEntry[]; makes?: readonly CardObjectEntry[] } = {};
  for (const kind of ['uses', 'makes'] as const) {
    const entries = card[kind];
    if (entries === undefined) continue;
    objects[kind] = entries.map((e) => {
      const known = expectedTypeOf({ kind, type: e.type }) !== undefined;
      const type = !known && hidden.inside(e.type) ? label : e.type;
      return { ...e, type, ...(!e.resolved && hidden.within(known ? e.type : '', e.id) ? { id: label } : {}) };
    });
  }
  return {
    ...card,
    ...lists,
    ...objects,
    calls: card.calls.map((c) => (c.target === undefined && hidden('process', c.calledElement) ? { ...c, calledElement: label } : c)),
  };
}

/**
 * The SIPOC table without the person ids of the rule (RM-06 § 8); a row that had one says `person`.
 * A supplier or customer of an unknown type never resolves: no object has the type ''.
 */
export function processSipocWithoutPersons(sipoc: ProcessSipoc, locale: Locale = 'en'): ProcessSipoc {
  // A copy has no document: what reads as a person's id still goes.
  if (!('tables' in sipoc)) return { ...sipoc, unreadable: scrubber(SOURCES.get(sipoc) ?? ({} as ProjectDocument), false, locale)(sipoc.unreadable) };
  const hidden = RULES.get(sipoc) ?? BY_PREFIX;
  const label = agentToolMessages(locale).insightPersonHidden();
  const party = (p: SipocParty): SipocParty => {
    const known = expectedTypeOf({ kind: 'supplier', type: p.type }) !== undefined;
    const type = !known && hidden('', p.type) ? label : p.type;
    return !p.resolved && hidden(known ? p.type : '', p.id) ? { ...p, type, id: label, person: true } : { ...p, type };
  };
  /** A document, or a product or data entity (RM-08 § 17), whose unknown type is text of the file. */
  const document = (d: SipocDocument): SipocDocument => {
    const expected = d.type === undefined ? 'document' : expectedTypeOf({ kind: 'uses', type: d.type });
    const typed = expected === undefined && hidden.inside(d.type!) ? { ...d, type: label } : d;
    return !d.resolved && hidden(expected ?? '', d.id) ? { ...typed, id: label, person: true } : typed;
  };
  // Element ids are written as they are, as the cards do; only what a call names is a reference.
  const task = (t: SipocTask): SipocTask =>
    t.calls !== undefined && 'calledElement' in t.calls && hidden('process', t.calls.calledElement)
      ? { ...t, calls: { calledElement: label, person: true } }
      : t;
  return {
    ...sipoc,
    tables: sipoc.tables.map((table) => ({
      ...table,
      suppliers: table.suppliers.map(party),
      inputs: table.inputs.map(document),
      tasks: table.tasks.map(task),
      outputs: table.outputs.map(document),
      customers: table.customers.map(party),
    })),
  };
}

/** `value` with every string, however deep, that is the id of a person replaced. */
function scrubbed(value: unknown, hidden: Hidden, label: string): unknown {
  if (typeof value === 'string') return hidden(undefined, value) ? label : value;
  if (Array.isArray(value)) return value.map((item) => scrubbed(item, hidden, label));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrubbed(item, hidden, label)]));
}

/** The object card without the person ids of the rule; its `holders` are the caller's to reduce. */
export function objectCardWithoutPersons(card: ObjectCard, locale: Locale = 'en'): ObjectCard {
  const hidden = RULES.get(card) ?? BY_PREFIX;
  const label = agentToolMessages(locale).insightPersonHidden();
  const { object } = card;
  const fields = Object.hasOwn(REFERENCE_FIELDS, object.type) ? REFERENCE_FIELDS[object.type]! : {};
  /** The references of a product or data entity: a person anywhere in one hides it (RM-08 § 17). */
  const anywhere = object.type === 'product' || object.type === 'data-entity';
  const lost = (type: string, id: string): boolean => hidden(type, id) || (anywhere && hidden.within(type, id));
  /** A pool link's process or pool, kept when the link resolves. */
  const linked = new Set((card.poolLinks ?? []).filter((l) => l.resolved).map((l) => JSON.stringify([l.process, l.pool])));
  const part = (type: string, value: unknown): unknown => (typeof value === 'string' && lost(type, value) ? label : value);
  const poolLink = <T extends { process?: unknown; pool?: unknown }>(link: T): T =>
    linked.has(JSON.stringify([link.process, link.pool])) ? link : { ...link, process: part('process', link.process), pool: part('pool', link.pool) };
  /** A reference field holding something else (RM-07 § 5): every text in it, however deep, names what it references. */
  const referenced = (type: string, value: unknown): unknown =>
    Array.isArray(value) ? value.map((item) => referenced(type, item))
      : typeof value !== 'object' || value === null ? part(type, value)
        : Object.fromEntries(Object.entries(value).map(([key, item]) => [part(type, key), referenced(type, item)]));
  /** An entry of `relatesTo`: its label is the author's text and no reference, and the names of its two members are Lila's. */
  const relation = (type: string, entry: unknown): unknown =>
    typeof entry !== 'object' || entry === null || Array.isArray(entry) ? referenced(type, entry)
      : Object.fromEntries(Object.entries(entry).map(([key, item]) =>
          key === 'label' ? [key, scrubbed(item, hidden, label)] : [key === 'ref' ? key : part(type, key), referenced(type, item)]));
  const field = (name: string, value: unknown): unknown => {
    if (name === 'type' || name === 'id' || name === 'name') return value;
    if (Object.hasOwn(fields, name)) {
      const { type, many } = fields[name]!;
      return many === 'entries' && Array.isArray(value) ? value.map((entry) => relation(type, entry)) : referenced(type, value);
    }
    if (name === 'poolLinks' && Array.isArray(value)) {
      return value.map((item: unknown) =>
        typeof item === 'object' && item !== null && 'process' in item && 'pool' in item ? poolLink(item) : scrubbed(item, hidden, label));
    }
    return scrubbed(value, hidden, label);
  };
  /** The words of a relation are the author's: left out only when one is exactly a person's id. */
  const labelled = <Row extends { readonly labels?: readonly string[] }>(row: Row): Row =>
    row.labels === undefined ? row : { ...row, labels: scrubbed(row.labels, hidden, label) as string[] };
  const reference = (r: CardReference): CardReference => labelled(!r.resolved && lost(r.type, r.id) ? { ...r, id: label } : r);
  return {
    ...card,
    object: Object.fromEntries(Object.entries(object).map(([name, value]) => [name, field(name, value)])) as ObjectCard['object'],
    references: card.references.map(reference),
    ...(card.objectUses === undefined ? {} : { objectUses: card.objectUses.map(labelled) }),
    ...(card.controls === undefined ? {} : { controls: card.controls.map(reference) }),
    ...(card.poolLinks === undefined ? {} : { poolLinks: card.poolLinks.map(poolLink) }),
  };
}

/**
 * The summary with no person's name or id (#910, #993): a reference whose source is a person keeps
 * only the type, the field and the missing target; a person's id in the place of something else is
 * replaced.
 */
export function summaryWithoutPersons(summary: RepositorySummary, locale: Locale = 'en'): RepositorySummary {
  const hidden = RULES.get(summary) ?? BY_PREFIX;
  const label = agentToolMessages(locale).insightPersonHidden();
  const part = (type: string, value: string): string => (hidden(type, value) ? label : value);
  const print = targetPrinter(() => hidden, locale);
  /** A box without a name of its own says the id of its target, which goes as the id does. */
  const mapTarget = (row: SummaryMapTarget): SummaryMapTarget => {
    const id = row.missingObject?.id ?? row.process ?? row.missingMap!;
    const shown = print({ ...(row.missingObject === undefined ? {} : { type: row.missingObject.type }), id, resolved: false });
    if (shown === id) return row;
    return {
      ...row,
      ...(row.process === undefined ? {} : { process: shown }),
      ...(row.missingMap === undefined ? {} : { missingMap: shown }),
      ...(row.missingObject === undefined ? {} : { missingObject: { type: row.missingObject.type, id: shown } }),
      // A copy of a row does not say who wrote its name: the id goes.
      nodeName: row.nodeName === id && !TYPED_NAMES.has(row) ? shown : row.nodeName,
    };
  };
  const rows = <Row>(section: SummarySection<Row>, row: (row: Row) => Row): SummarySection<Row> =>
    section.checked ? { ...section, rows: section.rows.map(row) } : section;
  return {
    ...summary,
    unresolvedReferences: rows(summary.unresolvedReferences, (row: SummaryReference): SummaryReference => {
      // A flagged row of an element is about a person target; of an object, when `found` says so.
      const person = row.person === true && ('element' in row || row.found === 'person');
      // One of an unknown type never resolves (RM-06 § 8, RM-08 § 17): no object has the type ''.
      const unknown = 'element' in row && isUnknownTyped(row.relation);
      // What RM-08 adds is hidden with a person anywhere in it (§ 17).
      const object = 'element' in row ? /^(uses|makes):/.test(row.relation) : row.source.type === 'product' || row.source.type === 'data-entity';
      const hide = row.id !== undefined && (person || hidden(unknown ? '' : row.type, row.id) || (object && hidden.within(unknown ? '' : row.type, row.id)));
      // The type found is text of the file: it may be the id of a person too.
      const typed = unknown && (hidden('', row.type) || (object && hidden.inside(row.type))) ? { type: label, relation: `${row.relation.slice(0, row.relation.indexOf(':'))}:${label}` } : {};
      if (!('source' in row) || row.source.type !== 'person') return hide || unknown ? { ...row, ...typed, ...(hide ? { id: label } : {}) } : row;
      // `id` goes after `source`, where `--json` has always had it for these rows.
      const { id, ...rest } = row;
      return { ...rest, source: { type: 'person' }, ...(id === undefined ? {} : { id: hide ? label : id }) };
    }),
    unresolvedCalls: rows(summary.unresolvedCalls, (row) =>
      row.reason === 'missing' ? { ...row, calledElement: part('process', row.calledElement) } : row),
    unresolvedPoolLinks: rows(summary.unresolvedPoolLinks, (row) => ({
      ...row,
      ...(row.process === undefined ? {} : { process: part('process', row.process) }),
      ...(row.pool === undefined ? {} : { pool: part('pool', row.pool) }),
    })),
    unresolvedMapTargets: rows(summary.unresolvedMapTargets, mapTarget),
    elementsWithUncontrolledRisk: rows(summary.elementsWithUncontrolledRisk, (row) => ({
      ...row,
      risks: row.risks.map((r) =>
        r.person === true || (!r.resolved && r.id !== undefined && hidden('risk', r.id)) ? { id: label, resolved: false, person: true as const } : r),
    })),
  };
}

/**
 * The impact report without persons (RM-06 § 8). Every id it prints resolved, but for what a file
 * can still carry: the type of a `responsibility:<type>` relation, hidden whole when a person's id
 * or name, or `person-`, is anywhere in it, and the reason of an unreadable process. There is no
 * option to keep them.
 */
export function impactWithoutPersons(report: ImpactReport, document: ProjectDocument, locale: Locale = 'en'): ImpactReport {
  const label = agentToolMessages(locale).insightPersonHidden();
  const inside = personInside((document.catalog ?? []).flatMap((o) => (o.type === 'person' ? [o.id, o.name] : [])));
  const relation = (text: string): string => {
    if (!text.startsWith('responsibility:')) return text;
    const type = text.slice('responsibility:'.length);
    return `responsibility:${!/^[RACI]$/.test(type) && inside(type) ? label : type}`;
  };
  const clean = personScrubber(document, locale);
  return {
    ...report,
    // Two hidden types read the same: each relation once (§ 6.4).
    elements: report.elements.map((e) => ({ ...e, through: e.through.map((from) => ({ ...from, relations: [...new Set(from.relations.map(relation))] })) })),
    // A reason is free text: ids go as everywhere, and here names written as whole words too.
    unreadable: scrubbedMessages(report.unreadable, document, false, locale).map((p) => ({ ...p, message: clean(p.message) })),
  };
}
