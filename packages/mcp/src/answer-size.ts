/**
 * The one bound on what a tool answers (#1049): over about 10 MB the SDK client closes the
 * connection and every later call fails (#908). Every tool is registered through here, so an answer
 * that is too large becomes a refusal that says how to ask for less (when an argument still can)
 * and, for a tool that writes, whether it wrote. Refused, never truncated; an answer under the bound is passed on untouched.
 *
 * The same pass says which of the `.lila` processes the call opened are not UTF-8 (#1311), the first
 * ones and how many more (#1445), and which damaged entries its writes carried (#1367).
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { lilaEncodingWarnings, onLilaProcessOpened, onUnreadableJsonRead } from '@lila-modeler/engine/cli-shared';
import { agentToolMessages, LISTED_IDS, messages, type Locale } from '@lila-modeler/engine/messages';
import { collectDamagedCarried, damagedCarried } from '@lila-modeler/engine/project-fs';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';

/** Under the client's 10 MB read buffer, with room for the JSON-RPC envelope. */
export const MAX_ANSWER_BYTES = 9_000_000;

type Args = Readonly<Record<string, unknown>>;

const unless = (name: string): ((args: Args) => string | null) => (args) => (args[name] === undefined ? `\`${name}\`` : null);
const SUMMARY = '`detail: "summary"`';

/** What makes a tool's answer smaller than the one this call asked for; null when nothing is left. */
const NARROWER: ReadonlyMap<string, (args: Args) => string | null> = new Map([
  ['list_catalog', unless('type')],
  ['find_usages', unless('id')],
  ['get_process_risks', unless('process')],
  ['get_kpi_status', unless('process')],
  // A smaller one than the caller's, too.
  ['list_kpi_measurements', (args: Args) => (args['limit'] === 1 ? null : '`limit`')],
  ['get_repository_summary', unless('section')],
  ['get_impact_report', unless('section')],
  // `detail` defaults to the summary, and `saveTo` only adds a file.
  ['run_simulation', (args: Args) => (args['detail'] === 'full' ? SUMMARY : null)],
  // `all` is "full" by another name, and is refused with the summary.
  [
    'compare_scenarios',
    (args: Args) => {
      if (args['all'] !== true) return args['detail'] === 'full' ? SUMMARY : null;
      return args['detail'] === 'full' ? `${SUMMARY} + \`all: false\`` : '`all: false`';
    },
  ],
  ['export_diagram', unless('saveTo')],
  ['get_map', unless('section')],
  ['export_map', unless('saveTo')],
  ['list_process_versions', (args: Args) => (args['limit'] === 1 ? null : '`limit`')],
  ['compare_process_versions', (args: Args) => (args['limit'] === 1 ? null : '`limit`')],
  ['list_quality_records', (args: Args) => (args['limit'] === 1 ? null : '`limit`')],
]);

/** These write only when told where. */
const WRITES_ON_REQUEST: ReadonlySet<string> = new Set(['run_simulation', 'compare_scenarios', 'export_diagram', 'export_map']);

/**
 * What a warning is said about: the entry of the project, and the line a report's `notes` give the
 * reader's problem with it. Neither for a file read straight from disk.
 */
interface Said {
  readonly entry?: string;
  readonly line?: string;
}

/** The encoding warnings of one call, in its language; calls that run at the same time have one each. */
const calls = new AsyncLocalStorage<{ readonly locale: Locale; readonly warnings: Map<string, Said> }>();

/** Longer than a path on disk makes a warning; only a name inside an archive does that. */
const LONGEST_WARNING = 5000;

/** `warning`, or its beginning and its end, which name the file and say what is wrong with it. */
function shortened(warning: string): string {
  if (warning.length <= LONGEST_WARNING) return warning;
  // Never half of a surrogate pair.
  return `${warning.slice(0, LONGEST_WARNING - 500).replace(/[\uD800-\uDBFF]$/, '')}…${warning.slice(-500).replace(/^[\uDC00-\uDFFF]/, '')}`;
}

/** Whether `result`, as it leaves with the warnings of the call, is within the bound. */
export function fits(result: CallToolResult): boolean {
  const call = calls.getStore();
  try {
    return Buffer.byteLength(JSON.stringify(call === undefined ? result : warned(result, call.warnings, call.locale))) <= MAX_ANSWER_BYTES;
  } catch {
    // Longer than a JavaScript string can be.
    return false;
  }
}

const textOf = (result: CallToolResult): string => (result.content[0]?.type === 'text' ? result.content[0].text : '');

/** The JSON object in `text`; undefined when it is not one. */
function objectIn(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `block` without what a warning says already: the reader's encoding problems in the `problems` an
 * insight view adds after its answer, as `lila` leaves them off (`alreadyWarned`). Told by their
 * file and kind, never by what they say. `undefined` when none is left.
 */
function unsaid(block: CallToolResult['content'][number], entries: ReadonlySet<string>): CallToolResult['content'][number] | undefined {
  const data = block.type === 'text' ? objectIn(block.text) : undefined;
  const problems = data?.['problems'];
  if (data === undefined || !Array.isArray(problems) || Object.keys(data).length !== 1) return block;
  const left = (problems as { file: string; encoding?: unknown }[]).filter(({ file, encoding }) => encoding === undefined || !entries.has(file));
  if (left.length === problems.length) return block;
  return left.length === 0 ? undefined : { type: 'text', text: JSON.stringify({ problems: left }) };
}

/**
 * `result` with the warnings it does not say yet: in the `encodingWarning` of its JSON object, as
 * `validate_bpmn` answers, or in one more text block when it is an error or has structured content.
 * At most `LISTED_IDS` of them, counting those it says already, then how many more. The reader's lines
 * for the same files, listed or not, go from its `notes` and from the blocks after the first.
 */
function warned(result: CallToolResult, warnings: ReadonlyMap<string, Said>, locale: Locale): CallToolResult {
  if (warnings.size === 0) return result;
  const about = [...warnings.values()];
  const entries = new Set(about.flatMap(({ entry }) => entry ?? []));
  const lines = new Set(about.flatMap(({ line }) => line ?? []));
  let data = objectIn(textOf(result));
  const first = result.content.slice(0, 1);
  const rest = result.content.slice(1).flatMap((block) => unsaid(block, entries) ?? []);
  const notes = data?.['notes'];
  if (data !== undefined && Array.isArray(notes) && notes.some((note) => lines.has(note as string))) {
    data = { ...data, notes: notes.filter((note) => !lines.has(note as string)) };
    first[0] = { type: 'text', text: JSON.stringify(data, null, 2) };
  }
  const content = [...first, ...rest];
  const said = new Set<unknown>([
    ...content.map((block) => (block.type === 'text' ? block.text : undefined)),
    data?.['encodingWarning'],
    ...(Array.isArray(data?.['notes']) ? data['notes'] : []),
  ]);
  const unsaidWarnings = [...warnings.keys()].filter((warning) => !said.has(warning));
  if (unsaidWarnings.length === 0) return { ...result, content };
  const listed = unsaidWarnings.slice(0, Math.max(0, LISTED_IDS - (warnings.size - unsaidWarnings.length)));
  const more = unsaidWarnings.length - listed.length;
  const missing = [...listed.map(shortened), ...(more === 0 ? [] : [agentToolMessages(locale).moreNotUtf8(more)])];
  if (data === undefined || result.isError === true || result.structuredContent !== undefined) {
    return { ...result, content: [...content, { type: 'text', text: missing.join('\n') }] };
  }
  const before = data['encodingWarning'];
  data['encodingWarning'] = [...(typeof before === 'string' ? [before] : []), ...missing].join('\n');
  return { ...result, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }, ...rest] };
}

/** Whether the call that succeeded with `result` wrote anything. */
function wrote(tool: string, args: Args, result: CallToolResult): boolean {
  try {
    const { written } = JSON.parse(textOf(result)) as { written?: unknown };
    if (typeof written === 'boolean') return written;
  } catch {
    // Not one JSON object: the arguments decide.
  }
  if (args['dryRun'] === true) return false;
  return !WRITES_ON_REQUEST.has(tool) || args['saveTo'] !== undefined || args['logTo'] !== undefined || args['saveRun'] === true;
}

function refusal(tool: string, args: Args, result: CallToolResult, readOnly: boolean, locale: Locale): CallToolResult {
  const M = messages(locale).mcp;
  // An error that quotes too much keeps its beginning, which says what failed.
  const text =
    result.isError === true
      ? M.errorTooLarge(textOf(result).slice(0, 2000).replace(/[\uD800-\uDBFF]$/, ''))
      : `${tool}: ${M.answerTooLarge(NARROWER.get(tool)?.(args) ?? null, readOnly ? null : wrote(tool, args, result))}`;
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * #1367: the answer of a call whose writes carried damaged entries, with their names and what that
 * means. In the JSON of the answer; in a second block beside a `structuredContent`, whose schema is
 * the tool's own, and beside a text that is not a JSON object.
 */
function withDamagedCarried(answer: CallToolResult): CallToolResult {
  const carried = damagedCarried();
  if (carried === undefined) return answer;
  // Bounded: it goes on top of an answer, or of a refusal, that may already be at the limit.
  const said = { damagedCarried: carried.first, damagedCarriedCount: carried.entries.length, damagedCarriedWarning: carried.warning };
  const [first, ...rest] = answer.content;
  if (answer.isError !== true && answer.structuredContent === undefined && first?.type === 'text' && first.text.startsWith('{')) {
    return { ...answer, content: [{ ...first, text: JSON.stringify({ ...(JSON.parse(first.text) as object), ...said }, null, 2) }, ...rest] };
  }
  return { ...answer, content: [...answer.content, { type: 'text', text: JSON.stringify(said, null, 2) }] };
}

/**
 * Makes every tool registered on `server` from now on answer within the bound, and name the models
 * and scenarios that are not UTF-8 of the processes it opened.
 */
export function boundAnswers(server: McpServer, localeOf: (locale: Locale | undefined) => Locale): void {
  onLilaProcessOpened((lila) => {
    const call = calls.getStore();
    if (call === undefined) return;
    for (const { entry, warning, said } of lilaEncodingWarnings(lila, call.locale)) call.warnings.set(warning, { entry, line: said });
  });
  onUnreadableJsonRead((warning) => calls.getStore()?.warnings.set(warning, {}), () => calls.getStore()?.locale);
  type Handler = (args: Record<string, unknown>, context: unknown) => Promise<CallToolResult> | CallToolResult;
  type Register = (name: string, config: { annotations?: { readOnlyHint?: boolean } }, handler: Handler) => unknown;
  const register = server.registerTool.bind(server) as unknown as Register;
  const bounded: Register = (name, config, handler) =>
    register(name, config, (args, context) => {
      const locale = localeOf(args['locale'] as Locale | undefined);
      const call = { locale, warnings: new Map<string, Said>() };
      return calls.run(call, () =>
        collectDamagedCarried(locale, async () => {
          const result = withDamagedCarried(await handler(args, context));
          // A refusal of a write that was done still says what it carried: nothing else will.
          const answer = fits(result) ? result : withDamagedCarried(refusal(name, args, result, config.annotations?.readOnlyHint === true, locale));
          return warned(answer, call.warnings, locale);
        }),
      );
    });
  server.registerTool = bounded as unknown as McpServer['registerTool'];
}
