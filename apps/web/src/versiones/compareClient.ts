/** `compareVersions` in a worker of its own (`compare.worker.ts`), one per question; aborting ends it. */
import { VersionError, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import type { CompareRequest, CompareResponse } from './compare.worker';
import type { Comparison, SideResults } from './compareWithNames';

type Ask<A> = (document: ProjectDocument, read: ReadVersionFile, before: string | null, after: string | null, signal?: AbortSignal) => Promise<A>;
export type Compare = Ask<Comparison>;
export type LoadResults = Ask<SideResults>;

/** The runs are the bulk of a document and the comparison without results reads none: they are not copied. */
function withoutRuns(document: ProjectDocument): ProjectDocument {
  return {
    ...document,
    runs: [],
    ...(document.processes === undefined ? {} : { processes: document.processes.map((p) => ({ ...p, runs: [] })) }),
  };
}

/** The runs of the compared process only: those of the others are never of these sides. */
function withRunsOf(document: ProjectDocument, sides: readonly (string | null)[]): ProjectDocument {
  const process = document.versions?.find((card) => sides.includes(card.id))?.process;
  return {
    ...document,
    // The first process of a repository keeps its runs at the top of the document.
    runs: document.process?.id === process ? document.runs : [],
    ...(document.processes === undefined ? {} : { processes: document.processes.map((p) => (p.id === process ? p : { ...p, runs: [] })) }),
  };
}

function inWorker<A>(type: 'compare' | 'results', document: ProjectDocument, read: ReadVersionFile, before: string | null, after: string | null, signal?: AbortSignal): Promise<A> {
  return new Promise<A>((resolve, reject) => {
    const aborted = (): DOMException => new DOMException('aborted', 'AbortError');
    if (signal?.aborted === true) {
      reject(aborted());
      return;
    }
    const worker = new Worker(new URL('./compare.worker.ts', import.meta.url), { type: 'module' });
    const send = (message: CompareRequest): void => worker.postMessage(message);
    const end = (): void => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const fail = (error: unknown): void => {
      end();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    function onAbort(): void {
      fail(aborted());
    }
    signal?.addEventListener('abort', onAbort);
    // A worker that could not be loaded says nothing about why.
    worker.onerror = (event: ErrorEvent) => fail(new Error(event.message ?? ''));
    worker.onmessage = (event: MessageEvent<CompareResponse>) => {
      const message = event.data;
      if (message.type === 'read') {
        read(message.version, message.name).then((bytes) => {
          if (signal?.aborted !== true) send({ type: 'file', seq: message.seq, bytes });
        }, fail);
      } else if (message.type === 'done') {
        end();
        resolve(message.answer as A);
      } else {
        fail(message.reason === undefined ? new Error(message.message) : new VersionError(message.reason, ...(message.params as [never])));
      }
    };
    send({ type, document: type === 'compare' ? withoutRuns(document) : withRunsOf(document, [before, after]), before, after });
  });
}

export const compareInWorker: Compare = (document, read, before, after, signal) => inWorker('compare', document, read, before, after, signal);

export const resultsInWorker: LoadResults = (document, read, before, after, signal) => inWorker('results', document, read, before, after, signal);
