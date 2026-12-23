/**
 * `lila catalog list|show|create|update|delete|usages|adopt` (#673): the CLI side of the MCP catalog
 * tools of #672 (`list_catalog`, `get_catalog_object`, `create_catalog_object`,
 * `update_catalog_object`, `delete_catalog_object`, `find_usages`, `adopt_reference`), over the same
 * `@lila-modeler/engine/project-fs` functions; `export|import` (#823) are `export_catalog_sheet` and
 * `import_catalog_sheet`; `attach|detach|extract|attachments` (RM-04 § 15) have no tool: the MCP
 * server takes no path to attach and returns no bytes. `--json` prints the object those tools return, and a
 * refusal exits `1` with the same message and code (`CATALOG_CODES`: in use, stale revision).
 * `--locale` is the tools' `locale`: the global `--lang`, for this command group only.
 */
import { parseArgs, type ParseArgsConfig } from 'node:util';

import { isLocale, LOCALE_LIST } from './locale.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  adoptLilaReference,
  assessLilaRisk,
  attachLilaFile,
  CATALOG_CODES,
  CATALOG_FIELDS,
  createLilaCatalogObject,
  deleteLilaCatalogObject,
  detachLilaFile,
  exportLilaCatalogSheet,
  extractLilaAttachment,
  importLilaCatalogSheet,
  isListKind,
  lilaAttachmentList,
  lilaCatalogList,
  lilaCatalogListJson,
  lilaCatalogObject,
  lilaCatalogObjectJson,
  lilaUsages,
  printableVersionText,
  pruneLilaAttachments,
  tableFormatOf,
  updateLilaCatalogObject,
  writeExportFile,
  type CatalogSheetImportResult,
  type LilaCatalogWrite,
} from './project-fs/index.js';
import { deleteQualityLines } from './project-fs/quality.js';
import { ENTRY_KEYS } from './project/catalog-cells.js';
import { textForm, TOO_DEEP } from './project/catalog-table.js';
import { CATALOG_TYPES, parseEntryLine, REFERENCE_FIELDS, type CatalogObject, type CatalogUse } from './project/index.js';

/** The subcommands of `lila catalog`, in the order the help lists them. */
export const CATALOG_SUBCOMMANDS = ['list', 'show', 'create', 'update', 'delete', 'usages', 'adopt', 'assess', 'export', 'import', 'attach', 'detach', 'extract', 'attachments'] as const;

type Options = NonNullable<ParseArgsConfig['options']>;

/** `--type`'s values where an object is made: every type of the catalog. */
const TYPE_OPTION = `--type ${CATALOG_TYPES.join('|')}`;

/** The options every subcommand takes. */
const COMMON: Options = { type: { type: 'string' }, json: { type: 'boolean' }, locale: { type: 'string' } };
/** The options of the subcommands that write. */
const WRITES: Options = { ...COMMON, 'dry-run': { type: 'boolean' } };
/** The fields `create` and `update` set, as options. */
const FIELDS: Options = {
  name: { type: 'string' },
  description: { type: 'string' },
  attribute: { type: 'string', multiple: true },
  ...Object.fromEntries(
    CATALOG_FIELDS.flatMap(({ kind, option }): [string, Options[string]][] => {
      if (kind === 'boolean') return [[option, { type: 'boolean' }], [`no-${option}`, { type: 'boolean' }]];
      return [[option, { type: 'string', multiple: isListKind(kind) }]];
    }),
  ),
};
/** `update` only: what removes a list. */
const CLEARS: Options = Object.fromEntries(
  CATALOG_FIELDS.filter(({ kind }) => isListKind(kind)).map(({ option }) => [`clear-${option}s`, { type: 'boolean' }]),
);

/** An option's value as `parseArgs` returns it. */
type Value = string | boolean | (string | boolean)[] | undefined;

interface Parsed {
  readonly values: Record<string, Value>;
  readonly positionals: string[];
  readonly locale: Locale;
}

/** @internal `argv` against `options`; `--locale` (normalized like `--lang`: `es_MX` is `es`) replaces `locale`. */
export function parse(argv: readonly string[], options: Options, locale: Locale): Parsed {
  const { values, positionals } = parseArgs({ args: [...argv], options, allowPositionals: true });
  const raw = values.locale;
  if (typeof raw !== 'string') return { values, positionals, locale };
  const tag = raw.toLowerCase().split(/[_.@-]/)[0] ?? '';
  if (!isLocale(tag)) throw new Error(agentToolMessages(locale).catalogBadLocale(raw, LOCALE_LIST));
  return { values, positionals, locale: tag };
}

function text(value: Value): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function usageError(command: string, body: string, locale: Locale): number {
  console.error(messages(locale).cli.commandError(`catalog ${command}`, body));
  return 1;
}

/** `--base-revision n`: an integer, or `undefined` when not given. */
function revisionOf(raw: string | undefined, locale: Locale): number | undefined {
  if (raw === undefined) return undefined;
  const C = messages(locale).cli;
  if (!/^-?\d+$/.test(raw)) throw new Error(C.integerRequired('base-revision', raw));
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new Error(C.safeIntegerRequired('base-revision', raw));
  return value;
}

/**
 * A repeatable `key=value` option, in order. The key is everything before the first `=`, kept as
 * written (MCP stores it as given), and must not be blank; the value may contain `=`.
 */
function pairsOf(values: Parsed['values'], option: string, locale: Locale): [string, string][] | undefined {
  const list = values[option];
  if (!Array.isArray(list)) return undefined;
  return list.map((raw) => {
    const value = String(raw);
    const equals = value.indexOf('=');
    if (equals < 0 || value.slice(0, equals).trim() === '') throw new Error(agentToolMessages(locale).badPairArgument(`--${option}`, value));
    return [value.slice(0, equals), value.slice(equals + 1)];
  });
}

/** `--attribute name=value` → the object's `attributes`. */
function attributesOf(values: Parsed['values'], locale: Locale): { name: string; value: string }[] | undefined {
  return pairsOf(values, 'attribute', locale)?.map(([name, value]) => ({ name, value }));
}

/** Two options that contradict each other, when both are given. */
function conflictOf(values: Parsed['values']): [string, string] | undefined {
  const pairs: [string, string][] = [['attribute', 'clear-attributes']];
  for (const { kind, option } of CATALOG_FIELDS) pairs.push(kind === 'boolean' ? [option, `no-${option}`] : [option, `clear-${option}s`]);
  const found = pairs.find(([a, b]) => values[a] !== undefined && values[b] !== undefined);
  return found && [`--${found[0]}`, `--${found[1]}`];
}

/**
 * The type fields of the options given, one row of `CATALOG_FIELDS` each. In an update, `""` removes
 * a single-valued field (MCP's `null`) and `--clear-<option>s` a list.
 */
function fieldsOf(values: Parsed['values'], update: boolean, locale: Locale): Record<string, unknown> {
  return Object.fromEntries(
    CATALOG_FIELDS.map(({ field, kind, option }): [string, unknown] => {
      if (kind === 'ref' || kind === 'url' || kind === 'text' || kind === 'token') return [field, update ? optional(values[option]) : text(values[option])];
      if (kind === 'number') {
        const raw = update ? optional(values[option]) : text(values[option]);
        // Text that is not a number stays text, for the engine to refuse.
        return [field, typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw];
      }
      if (kind === 'boolean') return [field, values[option] === true ? true : values[`no-${option}`] === true ? false : undefined];
      if (values[`clear-${option}s`] === true) return [field, null];
      if (kind === 'ids' || kind === 'labels') return [field, values[option]];
      // `--data-field "<name>: <description>"`, `--relation "<id>: <label>"`: one line of RM-08 § 4, never JSON.
      if (kind === 'entries') {
        const lines = values[option];
        return [field, Array.isArray(lines) ? lines.map((line) => {
          if (/[\r\n]/.test(String(line))) throw new Error(agentToolMessages(locale).catalogEntryLineBreak(`--${option}`));
          return parseEntryLine(String(line).trim(), ...ENTRY_KEYS[field]!);
        }) : undefined];
      }
      // `--band <from>=<name>`: a `from` that is not an integer stays text, for the engine to refuse.
      if (kind === 'bands') {
        return [field, pairsOf(values, option, locale)?.map(([from, name]) => ({ from: /^\d+$/.test(from) ? Number(from) : from, name }))];
      }
      return [field, pairsOf(values, option, locale)?.map(([process, pool]) => ({ process, pool }))];
    }),
  );
}

/** One use, as the in-use refusal lists it: `check-in Task_1 responsibility:R`, or `role/x unitRef`. */
function useText(use: CatalogUse, locale: Locale): string {
  const T = agentToolMessages(locale);
  return 'object' in use ? T.catalogUseInObject(use.object, use.field) : T.catalogUseInProcess(use.slug, use.element, use.relation);
}

/** The types `show` prints list fields of one entry per line (#772); the older types print as before. */
const LISTED: ReadonlySet<string> = new Set(['risk-scale', 'risk', 'control']);

/** A stored value as compact JSON, or what says that it is nested too deeply to be written (#1416). */
function compact(value: unknown, locale: Locale): string {
  try {
    return JSON.stringify(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return agentToolMessages(locale).valueTooDeep();
  }
}

/**
 * A list field of those types, one entry per line: an id with the name of its object, a level label,
 * or a band as `Name ≥ from`. `names` maps `<type>/<id>` to the object's name.
 */
function listLines(object: CatalogObject, field: string, value: readonly unknown[], names: ReadonlyMap<string, string>, locale: Locale): string[] {
  const expected = Object.hasOwn(REFERENCE_FIELDS, object.type) ? REFERENCE_FIELDS[object.type]![field]?.type : undefined;
  return value.map((entry) => {
    if (typeof entry === 'string' && expected !== undefined) {
      const name = names.get(`${expected}/${entry}`);
      return name === undefined ? messages(locale).cli.docNotInCatalog(entry) : `${entry}  ${name}`;
    }
    const band = entry as { name?: unknown; from?: unknown } | null;
    if (field === 'bands' && typeof band?.name === 'string') {
      const from = textForm(band.from);
      return `${band.name} ≥ ${from.includes(TOO_DEEP) ? agentToolMessages(locale).valueTooDeep() : from}`;
    }
    return typeof entry === 'string' ? entry : compact(entry, locale);
  });
}

/**
 * An object whole: its line, then each field it has (field names are the stored ones, not translated).
 * With `names` (`show`), the lists of a risk, control or scale are printed entry by entry.
 */
function printObject(object: CatalogObject, locale: Locale, names?: ReadonlyMap<string, string>): void {
  console.log(agentToolMessages(locale).catalogObjectLine(`${object.type}/${object.id}`, object.name, object.revision));
  for (const [field, value] of Object.entries(object)) {
    if (field === 'type' || field === 'id' || field === 'name' || field === 'revision') continue;
    if (field === 'attributes' && Array.isArray(value)) {
      console.log('  attributes:');
      for (const { name, value: attribute } of value as { name: string; value: string }[]) console.log(`    ${name}: ${attribute}`);
    } else if (names !== undefined && LISTED.has(object.type) && Array.isArray(value)) {
      console.log(`  ${field}:`);
      for (const line of listLines(object, field, value, names, locale)) console.log(`    ${line}`);
    } else {
      console.log(`  ${field}: ${typeof value === 'string' ? value : compact(value, locale)}`.trimEnd());
    }
  }
}

/**
 * What a write prints without `--json`: what happened, the object (not for a delete), the other
 * objects whose reference fields it changed, the models it rewrote, and the upgrade note.
 * `removed`: the references were removed (`--remove-references`), not rewritten. `rewritten`: what
 * a delete says of the maps in `result.maps`.
 */
function printWrite(
  kind: 'create' | 'update' | 'delete' | 'adopt' | 'attach' | 'detach',
  result: LilaCatalogWrite,
  locale: Locale,
  removed = false,
  rewritten?: { readonly nodes: ReadonlyMap<string, number>; readonly now: string | null },
): void {
  const T = agentToolMessages(locale);
  const state = !result.changed ? 'no-change' : result.dryRun ? 'dry-run' : 'written';
  const key = `${result.object.type}/${result.object.id}`;
  console.log(T.catalogWrite(kind, key, result.file, state));
  if (kind !== 'delete') printObject(result.object, locale);
  for (const entry of result.attachmentsWritten ?? []) console.log(T.attachmentEntry(entry, false, result.dryRun));
  for (const entry of result.attachmentsRemoved ?? []) console.log(T.attachmentEntry(entry, true, result.dryRun));
  if (result.deletedMeasurements !== undefined) console.log(T.kpiMeasurementsGone(result.deletedMeasurements, result.dryRun));
  for (const other of result.created) if (other !== key) console.log(T.catalogAlsoCreated(other));
  for (const other of result.updated) if (other !== key) console.log(T.catalogAlsoUpdated(other));
  for (const { slug, references } of result.processes) console.log(T.catalogRewritten(slug, references, removed));
  for (const map of result.maps ?? []) console.log(T.catalogMapRewritten(map, rewritten!.nodes.get(map)!, rewritten!.now));
  if (result.versionUses !== undefined) console.log(T.catalogUsedByVersions(result.versionUses));
  const unread = result.unreadableVersions;
  if (unread !== undefined) console.log(printableVersionText(T.catalogVersionsUnread(unread.length, unread.join(', '))));
  for (const line of deleteQualityLines(result, locale)) console.log(line);
  if (result.note !== undefined) console.log(`${messages(locale).cli.warningLabel()} ${result.note}`);
}

function output(json: boolean, result: unknown, print: () => void, toJson = (): string => JSON.stringify(result, null, 2)): number {
  if (json) console.log(toJson());
  else print();
  return 0;
}

async function listCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, COMMON, locale);
  if (positionals.length !== 1) return usageError('list', messages(lang).cli.expectedPositionals('<project.lila>'), lang);
  const list = await lilaCatalogList({ file: positionals[0]!, type: text(values.type), locale: lang });
  return output(values.json === true, list, () => {
    const T = agentToolMessages(lang);
    console.log(T.catalogListHeader(list.file, list.objects.length, list.formatVersion));
    for (const object of list.objects) console.log(`  ${T.catalogObjectLine(`${object.type}/${object.id}`, object.name, object.revision)}`);
  }, () => lilaCatalogListJson(list, lang));
}

async function showCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, COMMON, locale);
  if (positionals.length !== 2) return usageError('show', messages(lang).cli.expectedPositionals('<project.lila> <id>'), lang);
  const [file, id] = positionals as [string, string];
  const read = await lilaCatalogObject({ file, id, type: text(values.type), locale: lang });
  const json = values.json === true;
  const listed = !json && LISTED.has(read.object.type) ? (await lilaCatalogList({ file, locale: lang })).objects : [];
  const names = new Map(listed.map((object) => [`${object.type}/${object.id}`, object.name]));
  return output(json, read, () => {
    printObject(read.object, lang, names);
    if (read.attachmentState !== undefined) console.log(`  attachmentState: ${read.attachmentState}`);
  }, () => lilaCatalogObjectJson(read, lang));
}

async function createCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { ...WRITES, ...FIELDS }, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 1) return usageError('create', C.expectedPositionals('<project.lila>'), lang);
  const type = text(values.type);
  if (type === undefined) return usageError('create', C.processMissingOption(TYPE_OPTION), lang);
  const name = text(values.name);
  if (name === undefined) return usageError('create', C.processMissingOption('--name <name>'), lang);
  const conflict = conflictOf(values);
  if (conflict) return usageError('create', agentToolMessages(lang).catalogEitherOption(...conflict), lang);
  const result = await createLilaCatalogObject({
    file: positionals[0]!,
    type,
    name,
    description: text(values.description),
    attributes: attributesOf(values, lang),
    ...fieldsOf(values, false, lang),
    dryRun: values['dry-run'] === true,
    locale: lang,
  });
  return output(values.json === true, result, () => printWrite('create', result, lang));
}

/** In an update, `""` removes an optional field (MCP's `null`); left out, the field stays. */
function optional(value: Value): string | null | undefined {
  const given = text(value);
  return given === '' ? null : given;
}

async function updateCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options: Options = { ...WRITES, ...FIELDS, ...CLEARS, 'base-revision': { type: 'string' }, 'clear-attributes': { type: 'boolean' } };
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError('update', C.expectedPositionals('<project.lila> <id>'), lang);
  const baseRevision = revisionOf(text(values['base-revision']), lang);
  if (baseRevision === undefined) return usageError('update', C.processMissingOption('--base-revision <n>'), lang);
  const conflict = conflictOf(values);
  if (conflict) return usageError('update', agentToolMessages(lang).catalogEitherOption(...conflict), lang);
  const [file, id] = positionals as [string, string];
  const result = await updateLilaCatalogObject({
    file,
    id,
    type: text(values.type),
    baseRevision,
    name: text(values.name),
    description: optional(values.description),
    attributes: values['clear-attributes'] === true ? null : attributesOf(values, lang),
    ...fieldsOf(values, true, lang),
    dryRun: values['dry-run'] === true,
    locale: lang,
  });
  return output(values.json === true, result, () => printWrite('update', result, lang));
}

/** `--inherent L,I`: likelihood first. A level that is not one is the engine's to refuse. */
function pairOf(values: Parsed['values'], option: 'inherent' | 'residual', locale: Locale): { likelihood: number; impact: number } | null | undefined {
  if (values[`clear-${option}`] === true) return null;
  const raw = text(values[option]);
  if (raw === undefined) return undefined;
  const found = /^(-?\d+),(-?\d+)$/.exec(raw);
  if (!found) throw new Error(agentToolMessages(locale).catalogBadPair(`--${option}`, raw));
  return { likelihood: Number(found[1]), impact: Number(found[2]) };
}

/** `lila catalog assess` (#772): `assess_risk`, the assessment of one risk, through `assessRisk`. */
async function assessCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options: Options = {
    ...WRITES,
    'base-revision': { type: 'string' },
    scale: { type: 'string' },
    inherent: { type: 'string' },
    residual: { type: 'string' },
    'clear-inherent': { type: 'boolean' },
    'clear-residual': { type: 'boolean' },
    'assessed-on': { type: 'string' },
    'clear-assessed-on': { type: 'boolean' },
  };
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError('assess', C.expectedPositionals('<project.lila> <id>'), lang);
  const baseRevision = revisionOf(text(values['base-revision']), lang);
  if (baseRevision === undefined) return usageError('assess', C.processMissingOption('--base-revision <n>'), lang);
  for (const option of ['inherent', 'residual', 'assessed-on']) {
    if (values[option] !== undefined && values[`clear-${option}`] !== undefined) {
      return usageError('assess', agentToolMessages(lang).catalogEitherOption(`--${option}`, `--clear-${option}`), lang);
    }
  }
  const [file, id] = positionals as [string, string];
  const result = await assessLilaRisk({
    file,
    id,
    type: text(values.type),
    baseRevision,
    scaleRef: text(values.scale),
    inherent: pairOf(values, 'inherent', lang),
    residual: pairOf(values, 'residual', lang),
    assessedOn: values['clear-assessed-on'] === true ? null : text(values['assessed-on']),
    dryRun: values['dry-run'] === true,
    locale: lang,
  });
  return output(values.json === true, result, () => printWrite('update', result, lang));
}

async function deleteCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const options: Options = { ...WRITES, 'base-revision': { type: 'string' }, 'replace-with': { type: 'string' }, 'remove-references': { type: 'boolean' }, 'delete-measurements': { type: 'boolean' }, 'drop-evidence': { type: 'boolean' } };
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const T = agentToolMessages(lang);
  if (positionals.length !== 2) return usageError('delete', messages(lang).cli.expectedPositionals('<project.lila> <id>'), lang);
  const replaceWith = text(values['replace-with']);
  const removeReferences = values['remove-references'] === true;
  if (replaceWith !== undefined && removeReferences) return usageError('delete', T.catalogEitherOption('--replace-with', '--remove-references'), lang);
  const [file, id] = positionals as [string, string];
  let result: LilaCatalogWrite;
  let mapNodes: ReadonlyMap<string, number> = new Map();
  try {
    result = await deleteLilaCatalogObject({
      file,
      id,
      type: text(values.type),
      baseRevision: revisionOf(text(values['base-revision']), lang),
      replaceWith,
      removeReferences,
      deleteMeasurements: values['delete-measurements'] === true,
      dropEvidence: values['drop-evidence'] === true,
      dryRun: values['dry-run'] === true,
      locale: lang,
      onMapNodes: (nodes) => { mapNodes = nodes; },
    });
  } catch (error) {
    // The refusal names MCP's arguments; say what they are on the command line.
    if ((error as { code?: unknown }).code !== CATALOG_CODES['LILA-OBJECT-IN-USE']) throw error;
    usageError('delete', (error as Error).message, lang);
    console.error(T.catalogInUseHint());
    return 1;
  }
  const now = replaceWith === undefined ? null : `${result.object.type}/${replaceWith}`;
  return output(values.json === true, result, () => printWrite('delete', result, lang, removeReferences, { nodes: mapNodes, now }));
}

async function usagesCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { ...COMMON, versions: { type: 'boolean' } }, locale);
  if (positionals.length < 1 || positionals.length > 2) {
    return usageError('usages', messages(lang).cli.expectedPositionals('<project.lila> [<id>]'), lang);
  }
  const [file, id] = positionals as [string, string | undefined];
  if (values.versions === true && id === undefined) return usageError('usages', agentToolMessages(lang).catalogVersionsNeedId(), lang);
  const usages = await lilaUsages({ file, id, type: text(values.type), versions: values.versions === true, locale: lang });
  return output(values.json === true, usages, () => {
    const T = agentToolMessages(lang);
    if ('resolved' in usages) {
      const key = usages.type === undefined ? usages.id : `${usages.type}/${usages.id}`;
      console.log(usages.resolved ? T.catalogUses(key, usages.uses.length) : T.catalogUnresolvedUses(usages.id, usages.uses.length));
      for (const use of usages.uses) console.log(`  ${useText(use, lang)}`);
      if (usages.mapUses !== undefined) console.log(T.catalogShownOnMaps(usages.mapUses.length));
      for (const use of usages.mapUses ?? []) console.log(`  ${T.catalogUseInMap(use.map, use.node)}`);
      if (usages.versions === undefined) return;
      // Apart, under their own heading (RM-09 § 3.4). A card may hold control characters.
      const { uses, unreadable } = usages.versions;
      console.log(T.catalogUsesInVersions(uses.length));
      for (const use of uses) console.log(`  ${printableVersionText(`${use.version}  ${use.element} (${use.relation})`)}`);
      if (unreadable.length > 0) console.log(printableVersionText(T.catalogVersionsUnread(unreadable.length, unreadable.join(', '))));
      return;
    }
    for (const [key, uses] of Object.entries(usages.uses)) {
      console.log(T.catalogUses(key, uses.length));
      for (const use of uses) console.log(`  ${useText(use, lang)}`);
    }
    // Apart from the uses: a map is not a reason for an object to exist (RM-07 § 10.1).
    for (const [key, nodes] of Object.entries(usages.mapUses ?? {})) {
      console.log(`${key}: ${T.catalogShownOnMaps(nodes.length)}`);
      for (const use of nodes) console.log(`  ${T.catalogUseInMap(use.map, use.node)}`);
    }
    console.log(T.catalogIndexUnresolved(usages.unresolved.length));
    for (const reference of usages.unresolved) console.log(`  ${reference.type}/${reference.id}: ${useText(reference, lang)}`);
    for (const { id: processId, slugs } of usages.duplicateProcessIds) console.log(T.catalogDuplicateProcessId(processId, slugs.join(', ')));
  });
}

async function adoptCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { ...WRITES, name: { type: 'string' } }, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError('adopt', C.expectedPositionals('<project.lila> <ref>'), lang);
  const type = text(values.type);
  if (type === undefined) return usageError('adopt', C.processMissingOption(TYPE_OPTION), lang);
  const [file, ref] = positionals as [string, string];
  const result = await adoptLilaReference({ file, type, ref, name: text(values.name), dryRun: values['dry-run'] === true, locale: lang });
  return output(values.json === true, result, () => printWrite('adopt', result, lang));
}

/** `lila catalog export` (#823): the catalog as a workbook (all types, or `--type`) or one type as CSV. Writes only `--out`. */
async function exportCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { type: COMMON.type!, locale: COMMON.locale!, out: { type: 'string' }, force: { type: 'boolean' } }, locale);
  const C = messages(lang).cli;
  const T = agentToolMessages(lang);
  if (positionals.length !== 1) return usageError('export', C.expectedPositionals('<project.lila>'), lang);
  const out = text(values.out);
  if (out === undefined) return usageError('export', C.processMissingOption('--out <file.xlsx|file.csv>'), lang);
  const format = tableFormatOf(out, lang);
  const type = text(values.type);
  if (format === 'csv' && type === undefined) return usageError('export', `${T.catalogCsvType()} ${C.processMissingOption(TYPE_OPTION)}`, lang);
  const sheet = await exportLilaCatalogSheet({ file: positionals[0]!, format, type, locale: lang });
  const file = writeExportFile(out, sheet.data, { overwrite: values.force === true, source: sheet.file, locale: lang });
  console.log(T.catalogExported(file));
  console.log(T.catalogReportCounts(sheet.report.unknownTypes, sheet.report.excluded));
  for (const { id, column } of sheet.report.lossy) console.log(`${C.warningLabel()} ${T.tableReportLossy(id, column)}`);
  for (const { id, column, length } of sheet.report.tooLong) console.log(`${C.warningLabel()} ${T.tableReportTooLong(id, column, length)}`);
  return 0;
}

/** What `lila catalog import` prints without `--json`: each row, each refusal, what was ignored, then the summary. */
function printImport(result: CatalogSheetImportResult, locale: Locale): void {
  const T = agentToolMessages(locale);
  for (const row of result.rows) {
    const key = row.id === undefined ? T.catalogImportNewKey(row.type, row.sheet, row.row) : `${row.type}/${row.id}`;
    console.log(`${row.action} ${key}${row.fields.length === 0 ? '' : ` ${row.fields.join(', ')}`}`);
  }
  for (const r of result.refused) console.error(T.catalogImportRefused(r.sheet, r.row, r.column ?? null, r.reason, r.message));
  for (const { sheet, column } of result.ignoredColumns) console.log(T.catalogImportIgnoredColumn(sheet, column));
  for (const sheet of result.ignoredSheets) console.log(T.catalogImportIgnoredSheet(sheet));
  for (const { sheet, row, column } of result.companionEdits) console.log(T.catalogImportCompanionEdit(sheet, row, column));
  const count = (action: string): number => result.rows.filter((row) => row.action === action).length;
  const counts = { create: count('create'), update: count('update'), nothing: count('nothing'), applied: result.applied, refused: result.refused.length };
  console.log(T.catalogImportSummary(result.dryRun ? 'dry-run' : result.written ? 'written' : 'unwritten', counts, result.file));
  if (result.note !== undefined) console.log(`${messages(locale).cli.warningLabel()} ${result.note}`);
}

/**
 * `lila catalog import` (#823): plans the sheet and, unless `--dry-run`, applies it once and saves
 * the `.lila` once. Exits `1` when any row was refused, the other rows applied all the same.
 */
async function importCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { ...WRITES, 'create-with-ids': { type: 'boolean' } }, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError('import', C.expectedPositionals('<project.lila> <sheet.xlsx|sheet.csv>'), lang);
  const [file, sheet] = positionals as [string, string];
  const type = text(values.type);
  if (tableFormatOf(sheet, lang) === 'csv' && type === undefined) {
    return usageError('import', `${agentToolMessages(lang).catalogCsvType()} ${C.processMissingOption(TYPE_OPTION)}`, lang);
  }
  const result = await importLilaCatalogSheet({
    file,
    sheet,
    type,
    createWithIds: values['create-with-ids'] === true,
    dryRun: values['dry-run'] === true,
    locale: lang,
  });
  output(values.json === true, result, () => printImport(result, lang));
  return result.refused.length > 0 ? 1 : 0;
}

/** `lila catalog attach` and `detach` (RM-04 § 15): each changes the document's field and its entry. */
async function attachmentCommand(sub: 'attach' | 'detach', argv: readonly string[], locale: Locale): Promise<number> {
  const options: Options = {
    json: COMMON.json!,
    locale: COMMON.locale!,
    'dry-run': WRITES['dry-run']!,
    'base-revision': { type: 'string' },
    'drop-evidence': { type: 'boolean' },
    ...(sub === 'attach' ? { file: { type: 'string' } } : {}),
  };
  const { values, positionals, locale: lang } = parse(argv, options, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError(sub, C.expectedPositionals('<project.lila> <id>'), lang);
  const path = text(values.file);
  if (sub === 'attach' && path === undefined) return usageError(sub, C.processMissingOption('--file <path>'), lang);
  const baseRevision = revisionOf(text(values['base-revision']), lang);
  if (baseRevision === undefined) return usageError(sub, C.processMissingOption('--base-revision <n>'), lang);
  const [file, id] = positionals as [string, string];
  const request = { file, id, baseRevision, dryRun: values['dry-run'] === true, dropEvidence: values['drop-evidence'] === true, locale: lang };
  const result = sub === 'attach' ? await attachLilaFile({ ...request, path: path! }) : await detachLilaFile(request);
  return output(values.json === true, result, () => printWrite(sub, result, lang));
}

/** `lila catalog extract`: one attached file, verified, to `--out`; an existing file needs `--force`. */
async function extractCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { json: COMMON.json!, locale: COMMON.locale!, out: { type: 'string' }, force: { type: 'boolean' } }, locale);
  const C = messages(lang).cli;
  if (positionals.length !== 2) return usageError('extract', C.expectedPositionals('<project.lila> <id>'), lang);
  const out = text(values.out);
  if (out === undefined || out === '') return usageError('extract', C.processMissingOption('--out <path>'), lang);
  const [file, id] = positionals as [string, string];
  const result = await extractLilaAttachment({ file, id, out, overwrite: values.force === true, locale: lang });
  return output(values.json === true, result, () => console.log(agentToolMessages(lang).attachmentExtracted(result.file, result.bytes)));
}

/** `lila catalog attachments`: the documents with a file and the entries; `--verify` hashes, `--prune` cleans. */
async function attachmentsCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { json: COMMON.json!, locale: COMMON.locale!, verify: { type: 'boolean' }, prune: { type: 'boolean' } }, locale);
  if (positionals.length !== 1) return usageError('attachments', messages(lang).cli.expectedPositionals('<project.lila>'), lang);
  const file = positionals[0]!;
  const removed = values.prune === true ? await pruneLilaAttachments({ file, locale: lang }) : undefined;
  const list = await lilaAttachmentList({ file, verify: values.verify === true, locale: lang });
  const damaged = new Set(list.damaged);
  const documents = [...list.documents].map(([id, { ref, state }]) => ({
    id,
    state: damaged.has(id) ? 'damaged' : state,
    ...(ref === null ? {} : { entry: ref.file, name: ref.name, size: ref.size }),
  }));
  const result = {
    file: list.file,
    entries: list.uses.size,
    bytes: list.bytes,
    documents,
    missing: documents.filter(({ state }) => state === 'missing').map(({ id }) => id),
    damaged: list.damaged,
    unreferenced: list.unreferenced,
    foreign: list.foreign,
    ...(removed === undefined ? {} : { removed }),
  };
  return output(values.json === true, result, () => {
    const T = agentToolMessages(lang);
    console.log(T.attachmentListHeader(result.file, result.entries, result.bytes));
    for (const { id, state, entry } of documents) console.log(`  document/${id}  ${state}${entry === undefined ? '' : `  ${entry}`}`);
    for (const entry of result.unreferenced) console.log(T.attachmentUnreferenced(entry));
    // A name outside the grammar is anybody's text: quoted, so it cannot steer the terminal.
    for (const name of result.foreign) console.log(T.attachmentForeign(JSON.stringify(name)));
    for (const entry of removed ?? []) console.log(T.attachmentEntry(entry, true, false));
  });
}

/** `lila catalog list|show|create|update|delete|usages|adopt|assess|export|import|attach|detach|extract|attachments`. */
export async function dispatchCatalogTools(argv: readonly string[], locale: Locale): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    // The help in the `--locale` language too, when that is given and valid.
    const at = argv.findIndex((token) => token === '--locale' || token.startsWith('--locale='));
    const raw = at === -1 ? '' : argv[at] === '--locale' ? argv[at + 1] ?? '' : argv[at]!.slice('--locale='.length);
    const tag = raw.toLowerCase().split(/[_.@-]/)[0] ?? '';
    console.log(messages(isLocale(tag) ? tag : locale).cli.usage());
    return 0;
  }
  const [sub, ...rest] = argv;
  if (sub === 'list') return listCommand(rest, locale);
  if (sub === 'show') return showCommand(rest, locale);
  if (sub === 'create') return createCommand(rest, locale);
  if (sub === 'update') return updateCommand(rest, locale);
  if (sub === 'delete') return deleteCommand(rest, locale);
  if (sub === 'usages') return usagesCommand(rest, locale);
  if (sub === 'adopt') return adoptCommand(rest, locale);
  if (sub === 'assess') return assessCommand(rest, locale);
  if (sub === 'export') return exportCommand(rest, locale);
  if (sub === 'import') return importCommand(rest, locale);
  if (sub === 'attach' || sub === 'detach') return attachmentCommand(sub, rest, locale);
  if (sub === 'extract') return extractCommand(rest, locale);
  if (sub === 'attachments') return attachmentsCommand(rest, locale);
  console.error(messages(locale).cli.commandError('catalog', agentToolMessages(locale).processToolUnknown(sub ?? '', CATALOG_SUBCOMMANDS.join(', '))));
  return 1;
}
