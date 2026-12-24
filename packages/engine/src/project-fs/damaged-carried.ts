/**
 * The damaged entries a write carried (#1367). A `.lila` entry that does not match its CRC-32 is
 * reported when the project opens (#951); a write that keeps it keeps its bytes under a new, valid
 * CRC-32, so nothing reports it after that. The two writers of a `.lila` (`writeLilaFile` and
 * `copyLilaProject`) note here what they carried, and the CLI and the MCP server, which run each
 * command or call inside `collectDamagedCarried`, say it once.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { printable } from '../format.js';
import { LISTED_IDS } from '../messages/agent-tools.js';
import { agentToolMessages, type Locale } from '../messages/index.js';

const calls = new AsyncLocalStorage<{ readonly entries: Set<string>; locale: Locale }>();

/** Runs `work`, a command or a tool call that speaks `locale`, collecting what its writes carry. */
export function collectDamagedCarried<T>(locale: Locale, work: () => Promise<T>): Promise<T> {
  return calls.run({ entries: new Set(), locale }, work);
}

/** Called by a writer once the file is in place; `locale`, when the writer was told one. */
export function noteDamagedCarried(entries: readonly string[], locale?: Locale): void {
  const call = calls.getStore();
  if (call === undefined || entries.length === 0) return;
  for (const entry of entries) call.entries.add(entry);
  call.locale = locale ?? call.locale;
}

/**
 * What the writes of this call carried so far; `undefined` when nothing. `entries` is every name, for
 * `--json`; `first` and the sentence hold the first ones, each cut, so that their size stays small
 * whatever the archive holds.
 */
export function damagedCarried(): { readonly entries: readonly string[]; readonly first: readonly string[]; readonly warning: string } | undefined {
  const call = calls.getStore();
  if (call === undefined || call.entries.size === 0) return undefined;
  const entries = [...call.entries].sort();
  return { entries, first: entries.slice(0, LISTED_IDS).map(printable), warning: agentToolMessages(call.locale).damagedCarried(entries) };
}
