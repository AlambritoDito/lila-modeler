/**
 * `lila map list|show` and `lila export map` (#1161, RM-07 § 14): the CLI side of the MCP tools
 * `list_maps`, `get_map` and `export_map`, over the same `@lila-modeler/engine/project-fs`
 * functions; `--json` prints the whole answer, the tools page it. Read only: the only file written
 * is the `--out` of the picture.
 */
import { parse } from './cli-catalog.js';
import { alreadyWarned } from './cli-shared.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import { lilaMapList, lilaMapShow, lilaMapSvg, writeExportFile, type LilaMapHeader, type LilaMapShow } from './project-fs/index.js';
import { MAP_OBJECT_TYPES, MAP_RELATIONS } from './project/index.js';

const SUBCOMMANDS = ['list', 'show'] as const;

const title = (map: LilaMapHeader, locale: Locale): string =>
  `${map.name} (${map.id})${map.kind === undefined ? '' : ` · ${map.kind}`} · ${agentToolMessages(locale).mapRevision(map.revision)}`;

/** The text of one map: what `--json` holds, with the names of the boxes at both ends of each line. */
function mapText(answer: LilaMapShow, locale: Locale): string[] {
  const T = agentToolMessages(locale);
  const C = messages(locale).cli;
  const lines = [title(answer.map, locale)];
  if (answer.map.description !== undefined) lines.push(answer.map.description);
  const names = new Map(answer.nodes.map((node) => [node.id, node.name]));
  const block = (heading: string, rows: readonly string[]): void => {
    lines.push(`${heading} (${rows.length}):`);
    for (const row of rows) lines.push(`  ${row}`);
  };
  block(T.mapNodes(), answer.nodes.map((node) => {
    const { target } = node;
    // The word of the object's type, as on the box; else the kind of the node.
    const kind = target !== undefined && node.kind === 'object' && Object.hasOwn(MAP_OBJECT_TYPES, target.type)
      ? MAP_OBJECT_TYPES[target.type]!.names[locale]
      : T.mapNodeKind(node.kind);
    const parts = [`${node.id}  [${kind}] ${node.name}`];
    if (node.parent !== undefined) parts.push(`${T.insightGroup()}: ${names.get(node.parent)!}`);
    if (target !== undefined) {
      parts.push(`→ ${target.type} ${target.id}${target.slug === undefined ? '' : ` (${target.slug})`}${target.resolved ? '' : ` (${T.insightNotFound()})`}`);
    }
    if (node.madeBy !== undefined) parts.push(C.mapMadeBy(node.madeBy, answer.unreadable.length > 0));
    if (node.usedBy !== undefined) parts.push(C.mapUsedBy(node.usedBy, answer.unreadable.length > 0));
    return parts.join(' · ');
  }));
  block(T.mapLinks(), answer.links.map((link) =>
    `${names.get(link.from)!} → ${names.get(link.to)!}${link.name === undefined ? '' : ` (${link.name})`}`));
  block(T.mapRelationsHeading(), answer.relations.map((r) => {
    const labels = r.labels === undefined ? '' : ` (${r.labels.join(', ')}${r.moreLabels === undefined ? '' : ` +${r.moreLabels}`})`;
    return `${names.get(r.from)!} ${MAP_RELATIONS[r.relation]!.names.forward[locale]} ${names.get(r.to)!}${labels}${r.drawn ? '' : ` · ${T.mapNoLine()}`}`;
  }));
  if (answer.notListed > 0) lines.push(C.mapRelationsLeftOut(answer.notListed));
  block(T.mapWarnings(), answer.warnings.map((w) => `${w.code}  ${w.message}`));
  if (answer.unreadable.length > 0) {
    lines.push(T.mapUnreadable(answer.unreadable.length, answer.unreadable.map((p) => `${p.name} (${p.slug})`).join(', ')));
  }
  return lines;
}

function usageError(command: string, expected: string, locale: Locale): number {
  const C = messages(locale).cli;
  console.error(C.commandError(command, C.expectedPositionals(expected)));
  return 1;
}

export async function dispatchMapTools(argv: readonly string[], locale: Locale): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(messages(locale).cli.usage());
    return 0;
  }
  const [sub, ...rest] = argv;
  if (sub !== 'list' && sub !== 'show') {
    console.error(messages(locale).cli.commandError('map', agentToolMessages(locale).processToolUnknown(sub ?? '', SUBCOMMANDS.join(', '))));
    return 1;
  }
  const { values, positionals, locale: lang } = parse(rest, { json: { type: 'boolean' }, locale: { type: 'string' } }, locale);
  if (positionals.length !== (sub === 'list' ? 1 : 2)) {
    return usageError(`map ${sub}`, sub === 'list' ? '<project.lila>' : '<project.lila> <map id>', lang);
  }
  const [file, map] = positionals as [string, string];
  if (sub === 'show') {
    const answer = await lilaMapShow({ file, map, locale: lang });
    console.log(values.json === true ? JSON.stringify(answer, null, 2) : mapText(answer, lang).join('\n'));
    return 0;
  }
  const answer = await lilaMapList({ file, locale: lang });
  if (values.json === true) {
    console.log(JSON.stringify(answer, null, 2));
    return 0;
  }
  const T = agentToolMessages(lang);
  for (const problem of answer.problems) {
    const text = `${problem.file}: ${problem.message}`;
    if (!alreadyWarned(text)) console.error(`${messages(lang).cli.warningLabel()} ${text}`);
  }
  console.log(answer.maps.length === 0 ? T.mapNone() : answer.maps.map((m) => `${title(m, lang)} · ${T.mapCounts(m.nodes, m.links, m.warnings)}`).join('\n'));
  return 0;
}

/** `lila export map`: the SVG on stdout, byte for byte what `export_map` returns, or in `--out`. */
export async function dispatchMapExport(argv: readonly string[], locale: Locale): Promise<number> {
  const { values, positionals, locale: lang } = parse(argv, { out: { type: 'string' }, force: { type: 'boolean' }, locale: { type: 'string' } }, locale);
  if (positionals.length !== 3) return usageError('export map', '<project.lila> <map id>', lang);
  const [, file, map] = positionals as [string, string, string];
  const picture = await lilaMapSvg({ file, map, locale: lang });
  const out = values.out as string | undefined;
  if (out === undefined) process.stdout.write(picture.svg);
  else console.log(`SVG: ${writeExportFile(out, picture.svg, { overwrite: values.force === true, source: picture.file, locale: lang })}`);
  return 0;
}
