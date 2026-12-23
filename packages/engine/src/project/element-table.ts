/**
 * The element table of a whole repository (#821): `elementTable` of every process, concatenated in
 * repository order, with the processes whose model cannot be read listed apart instead of thrown.
 * Pure: no `node:*`, no clock.
 */
import { AnnotationContentLossError, describeContentLoss, readAnnotations } from '../bpmn/annotate.js';
import { parseBpmn } from '../bpmn/parse.js';
import { elementTable, elementTableColumns, type ElementCall, type ElementRow, type ElementTable, type UnreadableProcess } from '../element-table.js';
import { agentToolMessages, messages } from '../messages/index.js';
import { processTree } from './process-tree.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { formatVersionOf } from './upgrade.js';

export interface RepositoryElementTable extends ElementTable {
  /** The processes whose model could not be read, with `raciView`'s message. */
  readonly unreadable: readonly UnreadableProcess[];
}

/**
 * The element table of `document`: the rows of each process (only `options.processes`, slugs, when
 * given) in repository order. A process whose model cannot be read, or not written back without
 * losing content (the check `raciView` makes), is in `unreadable` with the message `raciView` gives.
 * Never throws for one bad model. Call activities are not expanded: `calls` names the process.
 */
export async function repositoryElementTable(
  document: ProjectDocument,
  options: { readonly processes?: readonly string[] | undefined } = {},
): Promise<RepositoryElementTable> {
  const all = processesOf(document);
  const names = new Map(all.map((p) => [p.slug, p.name]));
  const tree = processTree(document);
  // As the process document (#733): catalog names for a version 3 repository only.
  const catalog = formatVersionOf(document) === 3 ? (document.catalog ?? []) : undefined;
  const rows: ElementRow[] = [];
  const unreadable: UnreadableProcess[] = [];
  for (const process of all) {
    if (options.processes !== undefined && !options.processes.includes(process.slug)) continue;
    const head = { slug: process.slug, ...(process.id !== undefined ? { id: process.id } : {}), name: process.name };
    const calls = new Map<string, ElementCall>();
    for (const call of Object.hasOwn(tree.calls, process.slug) ? tree.calls[process.slug]! : []) {
      if (calls.has(call.element)) continue;
      calls.set(call.element, call.target === undefined
        ? { calledElement: call.calledElement }
        : { slug: call.target, name: names.get(call.target) ?? call.target });
    }
    try {
      const xml = process.model.xml;
      const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml, {
        scenarios: Object.values(process.scenarios),
      });
      const annotations = await readAnnotations(xml);
      const table = elementTable(
        { ir, annotations, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: process.name, date: '' },
        { process: head, catalog, calls: (id) => calls.get(id) ?? null, xml },
      );
      rows.push(...table.rows);
    } catch (error) {
      // The same message as `raciView`.
      const message =
        error instanceof AnnotationContentLossError
          ? agentToolMessages('en').contentLoss(describeContentLoss(error.issues, messages('en').cli))
          : error instanceof Error ? error.message : String(error);
      unreadable.push({ ...head, message });
    }
  }
  return { columns: elementTableColumns(rows), rows, unreadable };
}
