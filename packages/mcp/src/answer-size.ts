/**
 * The one bound on what a tool answers (#1049): over about 10 MB the SDK client closes the
 * connection and every later call fails (#908). Every tool is registered through here, so an answer
 * that is too large becomes a refusal that says how to ask for less and, for a tool that writes,
 * whether it wrote. Refused, never truncated; an answer under the bound is passed on untouched.
 */
import { messages, type Locale } from '@lila-modeler/engine/messages';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';

/** Under the client's 10 MB read buffer, with room for the JSON-RPC envelope. */
export const MAX_ANSWER_BYTES = 9_000_000;

/** The arguments of a tool that make its answer smaller. */
const NARROWER: ReadonlyMap<string, string> = new Map([
  ['list_catalog', '`type`'],
  ['find_usages', '`id`'],
  ['get_process_risks', '`process`'],
  ['get_kpi_status', '`process`'],
  ['list_kpi_measurements', '`limit`'],
  ['get_repository_summary', '`section`'],
  ['run_simulation', '`detail: "summary"` / `saveTo`'],
  ['compare_scenarios', '`detail: "summary"` / `saveTo`'],
  ['export_diagram', '`saveTo`'],
]);

/** These write only when told where. */
const WRITES_ON_REQUEST: ReadonlySet<string> = new Set(['run_simulation', 'compare_scenarios', 'export_diagram']);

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
function wrote(tool: string, args: Readonly<Record<string, unknown>>, result: CallToolResult): boolean {
  try {
    const { written } = JSON.parse(textOf(result)) as { written?: unknown };
    if (typeof written === 'boolean') return written;
  } catch {
    // Not one JSON object: the arguments decide.
  }
  if (args['dryRun'] === true) return false;
  return !WRITES_ON_REQUEST.has(tool) || args['saveTo'] !== undefined || args['logTo'] !== undefined || args['saveRun'] === true;
}

function refusal(tool: string, args: Readonly<Record<string, unknown>>, result: CallToolResult, readOnly: boolean, locale: Locale): CallToolResult {
  const M = messages(locale).mcp;
  // An error that quotes too much keeps its beginning, which says what failed.
  const text =
    result.isError === true
      ? M.errorTooLarge(textOf(result).slice(0, 2000))
      : `${tool}: ${M.answerTooLarge(NARROWER.get(tool) ?? null, readOnly ? null : wrote(tool, args, result))}`;
  return { content: [{ type: 'text', text }], isError: true };
}

/** Makes every tool registered on `server` from now on answer within the bound. */
export function boundAnswers(server: McpServer, localeOf: (locale: Locale | undefined) => Locale): void {
  type Handler = (args: Record<string, unknown>, context: unknown) => Promise<CallToolResult> | CallToolResult;
  type Register = (name: string, config: { annotations?: { readOnlyHint?: boolean } }, handler: Handler) => unknown;
  const register = server.registerTool.bind(server) as unknown as Register;
  const bounded: Register = (name, config, handler) =>
    register(name, config, async (args, context) => {
      const result = await handler(args, context);
      if (fits(result)) return result;
      return refusal(name, args, result, config.annotations?.readOnlyHint === true, localeOf(args['locale'] as Locale | undefined));
    });
  server.registerTool = bounded as unknown as McpServer['registerTool'];
}
