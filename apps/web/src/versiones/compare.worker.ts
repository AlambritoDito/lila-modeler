/**
 * The engine's `compareVersions` away from the main thread (#1239): with 2,000 changed items it takes
 * longer than the page may stop answering. The frozen files stay with the page, which is asked for
 * each one as the engine wants it.
 */
import { VersionError, type ProjectDocument, type VersionErrorReason } from '@lila-modeler/engine/project';
import { compareWithNames, resultsOfSides, type Comparison, type SideResults } from './compareWithNames';

export type CompareRequest =
  | { type: 'compare'; document: ProjectDocument; before: string | null; after: string | null }
  | { type: 'results'; document: ProjectDocument; before: string | null; after: string | null }
  | { type: 'file'; seq: number; bytes: Uint8Array | null };

export type CompareResponse =
  | { type: 'read'; seq: number; version: string; name: string }
  | { type: 'done'; answer: Comparison | SideResults }
  /** `reason` and `params`: a refusal of the engine, rebuilt by the page to be worded in its language. */
  | { type: 'error'; message: string; reason?: VersionErrorReason; params?: readonly unknown[] };

/** What the worker does with each message; apart from `self`, so that a test can run it. */
export function serve(post: (message: CompareResponse) => void): (message: CompareRequest) => Promise<void> {
  const waiting = new Map<number, (bytes: Uint8Array | null) => void>();
  let seq = 0;
  const read = (version: string, name: string): Promise<Uint8Array | null> =>
    new Promise((resolve) => {
      waiting.set(++seq, resolve);
      post({ type: 'read', seq, version, name });
    });
  return async (message) => {
    if (message.type === 'file') {
      waiting.get(message.seq)?.(message.bytes);
      waiting.delete(message.seq);
      return;
    }
    try {
      const ask = message.type === 'results' ? resultsOfSides : compareWithNames;
      post({ type: 'done', answer: await ask(message.document, read, message.before, message.after) });
    } catch (error) {
      post({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof VersionError ? { reason: error.reason, params: error.params } : {}),
      });
    }
  };
}

if (typeof self !== 'undefined' && typeof (self as unknown as Worker).postMessage === 'function') {
  const worker = self as unknown as Worker;
  const handle = serve((message) => worker.postMessage(message));
  worker.onmessage = (event: MessageEvent<CompareRequest>) => { void handle(event.data); };
}
