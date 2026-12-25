/** `compareVersions` in a worker of its own (`compare.worker.ts`); aborting ends the worker. */
import { VersionError, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import type { CompareRequest, CompareResponse } from './compare.worker';
import type { Comparison } from './compareWithNames';

export type Compare = (document: ProjectDocument, read: ReadVersionFile, before: string | null, after: string | null, signal?: AbortSignal) => Promise<Comparison>;

/** The runs are the bulk of a document and the comparison without results reads none: they are not copied. */
function withoutRuns(document: ProjectDocument): ProjectDocument {
  return {
    ...document,
    runs: [],
    ...(document.processes === undefined ? {} : { processes: document.processes.map((p) => ({ ...p, runs: [] })) }),
  };
}

export const compareInWorker: Compare = (document, read, before, after, signal) =>
  new Promise<Comparison>((resolve, reject) => {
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
        resolve(message.answer);
      } else {
        fail(message.reason === undefined ? new Error(message.message) : new VersionError(message.reason, ...(message.params as [never])));
      }
    };
    send({ type: 'compare', document: withoutRuns(document), before, after });
  });
