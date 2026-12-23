/**
 * The versions of a process (#1231, #1232, RM-09 § 11): seven thin layers over `@lila-modeler/engine/project-fs`,
 * like `lila process version …`; registered by `createServer` (`server.ts`). The schemas stay loose
 * (a state, `as`) where a tighter one would make the SDK answer in English only.
 */
import type { Locale } from '@lila-modeler/engine/messages';
import {
  lilaVersionCompare,
  lilaVersionCreate,
  lilaVersionDelete,
  lilaVersionList,
  lilaVersionRecover,
  lilaVersionSet,
  lilaVersionShow,
} from '@lila-modeler/engine/project-fs';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

/** Versions of one `list_process_versions` answer without `limit`. */
const PAGE = 100;

/** Items of one `compare_process_versions` answer without `limit`. */
const ITEMS = 200;
/** The longest JSON text of a `before` or an `after` given whole. */
const VALUE_CHARS = 2000;

type Comparison = Awaited<ReturnType<typeof lilaVersionCompare>>;

/** `found` with every long `before` and `after` as the start of its JSON text, and `truncated` on its difference. */
function cut(found: Comparison): unknown {
  if (!('items' in found)) return found;
  const difference = (d: (typeof found.file)[number]) => {
    let truncated = false;
    const sides = (['before', 'after'] as const).flatMap((side) => {
      if (d[side] === undefined) return [];
      const json = JSON.stringify(d[side]);
      if (json.length <= VALUE_CHARS) return [];
      truncated = true;
      // Half a surrogate pair is not a character.
      return [[side, json.slice(0, VALUE_CHARS).replace(/[\uD800-\uDBFF]$/, '')]];
    });
    return truncated ? { ...d, ...Object.fromEntries(sides), truncated } : d;
  };
  return { ...found, file: found.file.map(difference), items: found.items.map((item) => ({ ...item, fields: item.fields.map(difference) })) };
}

/** What every description says (§ 11, § 4.4). */
const PROVIDER = 'Version names, notes and frozen texts in the answers reach your model provider. ';
const STATE = 'A state (draft, in-review, released, archived) is a label anyone with the file can change; it does not prove an approval. ';

async function answer(tool: string, work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(await work(), null, 2) }], isError: false };
  } catch (error) {
    return { content: [{ type: 'text', text: `${tool}: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
  }
}

export function registerVersionTools(server: McpServer, localeOf: (locale: Locale | undefined) => Locale): void {
  const project = z.string().describe('Path to the .lila, relative to the cwd of the server process.');
  const id = z.string().describe('Id of the version, as `list_process_versions` gives it.');
  const slug = z.string().optional().describe('Slug of the process when the .lila holds several.');
  const today = z.string().optional().describe('YYYY-MM-DD; default the local date of the server.');
  const dryRun = z.boolean().optional().describe('Report what would change and write nothing.');
  const locale = z.enum(['en', 'es']).optional().describe('Language of the texts this call returns. Defaults to the server locale (LILA_LANG).');

  server.registerTool(
    'list_process_versions',
    {
      title: 'List process versions',
      description:
        'The saved versions of the processes of a .lila, newest first: each card with `expired` (on `today`), ' +
        `\`bytes\` and \`integrity\` (\`unchecked\` unless \`check\`). ${PAGE} unless \`limit\`; \`total\` counts all. ` +
        `Read-only. ${STATE}${PROVIDER}Like \`lila process version list\`.`,
      inputSchema: z.object({
        project,
        process: slug,
        today,
        check: z.boolean().optional().describe('Read every frozen file and give the integrity.'),
        limit: z.number().optional().describe(`How many versions to return; default ${PAGE}.`),
        locale,
      }),
      annotations: { readOnlyHint: true },
    },
    ({ project: file, limit, ...args }) =>
      answer('list_process_versions', () => lilaVersionList({ ...args, file, limit: limit ?? PAGE, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'get_process_version',
    {
      title: 'Get process version',
      description:
        'One saved version of a process of a .lila: its card with `expired`, `bytes`, its `integrity` and ' +
        `its frozen \`files\`, each with its own. Read-only. ${STATE}${PROVIDER}Like \`lila process version show\`.`,
      inputSchema: z.object({ project, id, today, locale }),
      annotations: { readOnlyHint: true },
    },
    ({ project: file, ...args }) => answer('get_process_version', () => lilaVersionShow({ ...args, file, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'create_process_version',
    {
      title: 'Create process version',
      description:
        'Saves the current model and scenarios of one process of a .lila as a new version, a draft; do it ' +
        'before editing to be able to go back. Returns `id`, `bytes`, `packed` (what the .lila grows) and ' +
        '`leftOut` (scenarios that could not be read, not in the version). Refused when nothing changed. ' +
        'With `dryRun`, the size before, and no id. The first version of a version 1 or 2 project makes it ' +
        `version 3 (\`wouldUpgrade\`, \`note\`). Atomic and locked like every write. ${PROVIDER}Leave the names ` +
        'of people out of `name` and `note`: they travel with every copy of the file. Like `lila process version create`.',
      inputSchema: z.object({
        project,
        name: z.string().describe('Name of the version. Required.'),
        process: slug,
        note: z.string().optional(),
        dryRun,
        locale,
      }),
      annotations: { destructiveHint: false },
    },
    ({ project: file, ...args }) => answer('create_process_version', () => lilaVersionCreate({ ...args, file, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'update_process_version',
    {
      title: 'Update process version',
      description:
        'Changes the name, note, state or dates of a saved version. Transitions: draft to in-review, released or ' +
        'archived; in-review to draft, released or archived; released to archived; archived to draft. One released ' +
        'version per process: `archivePrevious` archives the other in the same write, listed in `archived`. ' +
        `The answer says in \`notice\` what a state is. ${STATE}${PROVIDER}Atomic and locked; \`dryRun\` writes ` +
        'nothing. Like `lila process version set`.',
      inputSchema: z.object({
        project,
        id,
        name: z.string().optional(),
        note: z.string().optional().describe('"" removes it.'),
        state: z.string().optional().describe('draft, in-review, released or archived.'),
        releasedOn: z.string().optional().describe('YYYY-MM-DD, never after today. Released versions only.'),
        validUntil: z.string().optional().describe('YYYY-MM-DD. Released versions only.'),
        clearValidUntil: z.boolean().optional().describe('Remove `validUntil`; not with `validUntil`.'),
        archivePrevious: z.boolean().optional(),
        today,
        dryRun,
        locale,
      }),
      annotations: { destructiveHint: false },
    },
    ({ project: file, ...args }) => answer('update_process_version', () => lilaVersionSet({ ...args, file, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'delete_process_version',
    {
      title: 'Delete process version',
      description:
        'Deletes one saved version with its frozen files. It cannot be undone. A released one is refused: ' +
        'archive it first. Quality records never refuse it and none changes: `qualityUses` is how many name it and ' +
        '`unreadableRecords` how many record files could not be read, each only when not 0. ' +
        `${PROVIDER}Atomic and locked; \`dryRun\` writes nothing. Like \`lila process version delete\`.`,
      inputSchema: z.object({ project, id, dryRun, locale }),
      annotations: { destructiveHint: true },
    },
    ({ project: file, ...args }) => answer('delete_process_version', () => lilaVersionDelete({ ...args, file, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'recover_process_version',
    {
      title: 'Recover process version',
      description:
        'Copies the frozen model and scenarios of a version to a working draft; the version does not change. ' +
        '`as: "draft"` replaces the working draft of its process: when no version holds that draft, give ' +
        '`saveDraftAs` (a name, saved first) or `discardDraft`, or it is refused. `as: "process"` creates a ' +
        'new process, also for a deleted one, and overwrites nothing. `leftOut` lists scenarios of the version ' +
        'that could not be read, `draftLeftOut` those the saved draft lacks. ' +
        `${PROVIDER}Atomic and locked; \`dryRun\` writes nothing. Like \`lila process version recover\`.`,
      inputSchema: z.object({
        project,
        id,
        as: z.string().describe('draft or process.'),
        saveDraftAs: z.string().optional().describe('Name of a version that saves the current draft first.'),
        discardDraft: z.boolean().optional().describe('Recover over a draft that no version holds.'),
        dryRun,
        locale,
      }),
      annotations: { destructiveHint: true },
    },
    ({ project: file, ...args }) => answer('recover_process_version', () => lilaVersionRecover({ ...args, file, locale: localeOf(args.locale) })),
  );

  server.registerTool(
    'compare_process_versions',
    {
      title: 'Compare process versions',
      description:
        'What changed between two saved versions of one process of a .lila, or between a version and the ' +
        'working draft (`draft`): the JSON of `lila process version compare`. `totals` counts the items ' +
        `added, removed, changed and only moved or redrawn (\`visual\`); \`items\` gives ${ITEMS} unless \`limit\`, ` +
        'and leaves the `visual` ones out unless `visual`. A `before` or `after` whose JSON text is over ' +
        `${VALUE_CHARS} characters is a string with its first ${VALUE_CHARS} and \`truncated: true\`. \`scenarios\` ` +
        'compares the scenarios; with `results`, one row per scenario on both sides with the saved run of ' +
        'each side, `null` when it has none, and the comparison when both have one. A saved run counts for ' +
        'a version only when it ran exactly that diagram and that scenario, names included. A side that ' +
        'cannot be read is in `unreadable` and there are no lists. Names and ids of persons kept in the ' +
        'catalog are left out of references unless `persons: true`; names, notes and documentation are ' +
        `as written. Read-only. ${STATE}${PROVIDER}`,
      inputSchema: z.object({
        project,
        before: z.string().describe('Id of a version, or `draft` for the working draft; a version with the id draft is `version:draft`.'),
        after: z.string().describe('As `before`.'),
        visual: z.boolean().optional().describe('Also list the items only moved or redrawn.'),
        results: z.boolean().optional().describe('Also compare the saved results.'),
        persons: z.boolean().optional().describe('Print the ids of persons. Default false: they are personal data.'),
        limit: z.number().optional().describe(`How many items to return; default ${ITEMS}.`),
        locale,
      }),
      annotations: { readOnlyHint: true },
    },
    ({ project: file, limit, ...args }) =>
      answer('compare_process_versions', async () =>
        cut(await lilaVersionCompare({ ...args, file, limit: limit ?? ITEMS, locale: localeOf(args.locale) })),
      ),
  );
}
