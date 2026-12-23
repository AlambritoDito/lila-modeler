/**
 * The one bound on what a tool answers (#1049): over about 10 MB the SDK client closes the
 * connection and every later call fails (#908). Every tool is registered through here, so an answer
 * that is too large becomes a refusal that says how to ask for less (when an argument still can)
 * and, for a tool that writes, whether it wrote. Refused, never truncated; an answer under the bound is passed on untouched,
 * but for the damaged entries its writes carried (#1367), which are added here for every tool.
 */
import { messages, type Locale } from '@lila-modeler/engine/messages';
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

export function fits(result: CallToolResult): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(result)) <= MAX_ANSWER_BYTES;
  } catch {
    // Longer than a JavaScript string can be.
    return false;
  }
}

const textOf = (result: CallToolResult): string => (result.content[0]?.type === 'text' ? result.content[0].text : '');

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
  const said = { damagedCarried: carried.entries, damagedCarriedWarning: carried.warning };
  const [first, ...rest] = answer.content;
  if (answer.isError !== true && answer.structuredContent === undefined && first?.type === 'text' && first.text.startsWith('{')) {
    return { ...answer, content: [{ ...first, text: JSON.stringify({ ...(JSON.parse(first.text) as object), ...said }, null, 2) }, ...rest] };
  }
  return { ...answer, content: [...answer.content, { type: 'text', text: JSON.stringify(said, null, 2) }] };
}

/** Makes every tool registered on `server` from now on answer within the bound. */
export function boundAnswers(server: McpServer, localeOf: (locale: Locale | undefined) => Locale): void {
  type Handler = (args: Record<string, unknown>, context: unknown) => Promise<CallToolResult> | CallToolResult;
  type Register = (name: string, config: { annotations?: { readOnlyHint?: boolean } }, handler: Handler) => unknown;
  const register = server.registerTool.bind(server) as unknown as Register;
  const bounded: Register = (name, config, handler) =>
    register(name, config, async (args, context) => {
      const locale = localeOf(args['locale'] as Locale | undefined);
      const result = await collectDamagedCarried(locale, async () => withDamagedCarried(await handler(args, context)));
      if (fits(result)) return result;
      return refusal(name, args, result, config.annotations?.readOnlyHint === true, locale);
    });
  server.registerTool = bounded as unknown as McpServer['registerTool'];
}
