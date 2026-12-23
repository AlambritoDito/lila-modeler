// @vitest-environment node
// One test for each rule of the history (#1086; the 19 of the design's model and the five that a
// review found unnoticed), then the limits, the failed modeler and the other criteria. The app is
// the fake of `world.testkit.ts`, whose oracle also checks what each step leaves. “(app)”: the rule
// is the app's to keep (#1108) and is broken in that fake; the history has nothing of it.
import { describe, expect, it } from 'vitest';
import { HISTORY_LIMITS } from '../contracts';
import { History } from './historia';
import type { Part, Port } from './port';
import { MANIFEST, World, diagram, role, scenarioFile, type Options, type Pending } from './world.testkit';

const A = diagram('A');
const B = diagram('B');
const make = (o: Partial<Options> = {}): World => new World({ entries: 100, bytes: 1e9, modelers: 12, v2: false, ...o });
const studio = async (o: Partial<Options> = {}): Promise<World> => { const w = make(o); await w.toStudio(); return w; };
/** One step of the app, and the oracle after it. */
const run = async (w: World, ...steps: (() => unknown)[]): Promise<void> => {
  for (const step of steps) { const redo = [...w.history.forward]; await step(); w.check(redo); }
};
const undo = async (w: World): Promise<void> => { const before = w.history.back.length; await run(w, () => w.undo()); expect(w.history.back.length).toBe(before - 1); };
const redo = async (w: World): Promise<void> => { const before = w.history.forward.length; await run(w, () => w.redo()); expect(w.history.forward.length).toBe(before - 1); };
const reasons = (w: World): string[] => w.said.map((n) => n.reason);
const str = JSON.stringify;

/** Left and opened again in Classic: the modeler the entry names is set aside, and a new one is at its version. */
async function twoAtOneVersion(): Promise<{ w: World; named: number; fresh: number }> {
  const w = await studio();
  await run(w, () => w.edit(A));
  const named = w.history.current(A)!;
  await run(w, () => w.toClassic(A), () => w.classicOpen(B), () => w.classicOpen(A));
  const fresh = w.history.current(A)!;
  expect(fresh).not.toBe(named);
  expect(w.history.modelerVersion(fresh)).toBe(w.history.modelerVersion(named));
  return { w, named, fresh };
}
/** A catalog change rewrites B, closed, as text; B is opened and edited. */
async function textThenEdit(): Promise<{ w: World; edited: number }> {
  const w = await studio();
  await run(w, () => w.catalog([[role(1), 'put']], ['B']), () => w.show(B), () => w.edit(B));
  return { w, edited: w.history.current(B)! };
}

describe('the rules of the history', () => {
  it('a part names its canvas', async () => {
    const { w, named } = await twoAtOneVersion();
    await run(w, () => w.toStudio());
    await undo(w);
    expect(w.history.current(A)).toBe(named);
  });

  it('a catalog change on a live diagram is put back in place, not by undo()', async () => {
    const w = await studio();
    const before = w.content(A);
    await run(w, () => w.edit(A), () => w.catalog([[role(1), 'put']], ['A']));
    const stack = w.canvases.get(w.history.current(A)!)!.i;
    await undo(w);
    expect(w.canvases.get(w.history.current(A)!)!.i).toBe(stack);
    await undo(w);
    expect(w.content(A)).toBe(before);
  });

  it('text is never imported over a canvas that an entry names', async () => {
    const { w, edited } = await textThenEdit();
    const last = w.content(B);
    await undo(w);
    await undo(w);
    expect(w.canvases.has(edited)).toBe(true);
    await redo(w);
    await redo(w);
    expect(w.content(B)).toBe(last);
  });

  it('an undo of Classic under a later change takes a new version', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.edit(B), () => w.toClassic(A));
    const version = w.history.version(A);
    await run(w, () => w.classicUndo());
    expect(w.history.version(A)).toBeGreaterThan(version);
    expect(w.history.back).toHaveLength(1);
  });

  it('“Unsaved” is the computation of today, not the position in the history (app)', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.save(), () => w.edit(A), () => w.undo());
    expect(w.dirty).toBe(true);
  });

  it('an undo never brings an old revision back', async () => {
    const w = await studio();
    const as = scenarioFile('A', 'to-be');
    await run(w, () => w.scenario('A', 'child'), () => w.scenario('A', 'child'), () => w.scenario('A', 'child'), () => w.scenario('A', 'to-be'));
    const removed = w.files.get(as)!.rev;
    await undo(w);
    expect(w.files.get(as)!.rev).toBeGreaterThan(removed);
    await run(w, () => w.edit(A));
    const edited = w.files.get(A)!.rev;
    await undo(w);
    expect(w.files.get(A)!.rev).toBeGreaterThan(edited);
  });

  it('the runs of what is deleted travel with the entry', async () => {
    const w = await studio();
    await run(w, () => w.run('A'), () => w.deleteProcess('A'));
    expect(w.runs).toHaveLength(0);
    await undo(w);
    expect(w.runs).toHaveLength(1);
    await redo(w);
    expect(w.runs).toHaveLength(0);
    await undo(w);
    expect(w.runs).toHaveLength(1);
  });

  it('undoing a catalog change in Studio empties “Undo last catalog change”', async () => {
    const w = await studio();
    await run(w, () => w.catalog([[role(1), 'put']], []));
    expect(w.slot).not.toBeNull();
    await undo(w);
    expect(w.slot).toBeNull();
  });

  it('the canvases Classic had on screen wait while Studio is open', async () => {
    const w = make({ modelers: 2 });
    const waiting = (await w.open(A)).id;
    await run(w, () => w.toStudio(), () => w.show(B), () => w.show(diagram('C')), () => w.show(B), () => w.toClassic(A));
    expect(w.history.current(A)).toBe(waiting);
  });

  it('nothing is kept until the first visit to Studio', async () => {
    const w = make();
    await run(w, () => w.edit(A), () => w.scenario('A', 'edit'), () => w.catalog([[role(1), 'put']], ['A', 'B']));
    expect(w.history.back).toHaveLength(0);
    expect(w.said).toEqual([]);
    expect(w.history.namedFiles().size).toBe(0);
  });

  it('what no longer can be undone or redone is said', async () => {
    const w = await studio({ entries: 1 });
    await run(w, () => w.edit(A), () => w.edit(B));
    expect(w.said).toEqual([{ reason: 'entries', undo: 1, redo: 0, label: 'edit' }]);
    expect(w.history.end('undo')).toBe('entries');
  });

  it('a diagram is written to the text of its file before its modeler goes or is set aside', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.toClassic(A), () => w.classicOpen(B));
    expect(w.files.get(A)!.c).toBe(w.canvases.get(w.history.current(A)!)?.c ?? w.content(A));
    expect(w.files.get(A)!.c).toContain('"ed":[1]');
  });

  it('putting back a scenario raises those that inherit from it', async () => {
    const w = await studio();
    await run(w, () => w.scenario('A', 'child'), () => w.scenario('A', 'edit'), () => w.run('A', 1));
    const child = w.files.get(scenarioFile('A', 'to-be'))!.rev;
    await undo(w);
    expect(w.files.get(scenarioFile('A', 'to-be'))!.rev).toBeGreaterThan(child);
  });

  it('a process keeps the id it was given while the project is open', async () => {
    const w = await studio({ v2: true });
    await run(w, () => w.renameProcess('A'), () => w.catalog([[role(1), 'put']], []));
    const given = [...w.ids];
    await undo(w);
    await undo(w);
    expect([...w.ids].sort()).toEqual(given.sort());
  });

  it('“Unsaved” also counts what only Studio can change (app)', async () => {
    const w = await studio();
    await run(w, () => w.save(), () => w.renameProject());
    expect(w.dirty).toBe(true);
  });

  it('a name used again starts above any revision it had (app; the history, for what returns)', async () => {
    const w = await studio();
    await run(w, () => w.scenario('A', 'child'), () => w.save(), () => w.scenario('A', 'to-be'), () => w.scenario('A', 'child'));
    expect(w.dirty).toBe(true);
    // Deleted before the history saw it written, and put back by it: above what it had.
    const v = make();
    await run(v, () => v.scenario('A', 'child'), () => v.scenario('A', 'child'), () => v.toStudio(), () => v.scenario('A', 'to-be'), () => v.undo());
    expect(v.files.get(scenarioFile('A', 'to-be'))!.rev).toBeGreaterThan(2);
  });

  it('a change in place never touches a modeler set aside', async () => {
    const { w, named } = await twoAtOneVersion();
    const aside = w.canvases.get(named)!.c;
    await run(w, () => w.catalog([[role(1), 'put']], ['A']));
    expect(w.canvases.get(named)!.c).toBe(aside);
  });

  it('an entry that leaves takes with it those beyond it', async () => {
    const w = await studio();
    await run(w, () => w.scenario('C', 'edit'), () => w.edit(A), () => w.edit(B), () => w.toClassic(A), () => w.classicUndo());
    expect(w.history.back).toHaveLength(1);
    expect(w.said.at(-1)).toMatchObject({ reason: 'classic-undo', undo: 2 });
  });

  it('a value being typed is written before moving', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.type(A), () => w.undo());
    expect(w.typing).toBeNull();
    // The value became one more change, and that is the one that was taken back.
    expect(w.history.back).toHaveLength(1);
    expect(w.history.forward).toHaveLength(1);
    await redo(w);
    expect(w.content(A)).toContain('1002');
  });

  it('the version of the canvas is checked when pruning', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.lose(A));
    expect(w.history.back).toHaveLength(0);
    expect(w.said.at(-1)).toMatchObject({ reason: 'modeler-failed', undo: 1 });
  });

  it('the bytes of waiting runs are counted', async () => {
    const steps = async (bytes: number): Promise<World> => {
      const w = await studio({ bytes });
      await run(w, () => w.renameProject());
      for (let k = 0; k < 20; k += 1) await run(w, () => w.run('A'));
      await run(w, () => w.deleteProcess('A'));
      return w;
    };
    const all = (await steps(1e9)).weight();
    const w = await steps(all - 1);
    expect(w.said.at(-1)).toMatchObject({ reason: 'memory', undo: 1 });
  });

  it('“Undo last catalog change” is emptied when the list of processes moves', async () => {
    const w = await studio();
    await run(w, () => w.renameProcess('A'), () => w.catalog([[role(1), 'put']], []), () => w.undo(), () => w.redo(), () => w.undo());
    const v = await studio();
    await run(v, () => v.renameProcess('A'));
    v.slot = { catalog: new Map(), processes: new Map(), after: '' };
    await undo(v);
    expect(v.slot).toBeNull();
  });

  it('a canvas set aside is found again', async () => {
    const { w, edited } = await textThenEdit();
    await undo(w);
    await undo(w);
    expect(w.history.current(B)).not.toBe(edited);
    await redo(w);
    expect(w.history.current(B)).toBe(edited);
  });

  it('an entry is never dropped without being said', async () => {
    const w = await studio({ bytes: 600 });
    await run(w, () => w.renameProject(), () => w.renameProject(), () => w.renameProject());
    expect(w.history.back).toHaveLength(1);
    expect(reasons(w)).toEqual(['memory', 'memory']);
  });
});

describe('limits', () => {
  it('keeps 100 entries and says that limit', async () => {
    const w = await studio(HISTORY_LIMITS);
    for (let k = 0; k < 101; k += 1) await run(w, () => w.edit(A));
    expect(w.history.back).toHaveLength(100);
    expect(w.said).toEqual([{ reason: 'entries', undo: 1, redo: 0, label: 'edit' }]);
  });

  it('keeps 268,435,456 bytes at 2 per character, equal texts once, and says that limit', async () => {
    const w = make(HISTORY_LIMITS);
    await w.history.visit([]);
    const chars = 2 ** 25; // a quarter of the limit, at 2 bytes per character
    const text = (k: number): string => `${k}`.padEnd(chars, 'x');
    const change = (k: number): void => w.history.record(`${k}`, null, [{ on: 'text', file: role('big'), before: text(k - 1), after: text(k) }]);
    for (const k of [1, 2, 3]) change(k);
    expect(w.history.back).toHaveLength(3); // four texts, each held once: exactly the limit
    expect(w.said).toEqual([]);
    change(4);
    expect(w.history.back.map((e) => e.label)).toEqual(['2', '3', '4']);
    expect(w.said).toEqual([{ reason: 'memory', undo: 1, redo: 0, label: '1' }]);
    expect(w.history.end('undo')).toBe('memory');
    // One change alone over the limit stays, by itself.
    w.history.record('huge', null, [{ on: 'text', file: role('big'), before: text(4), after: 'y'.repeat(2 ** 27) }]);
    expect(w.history.back.map((e) => e.label)).toEqual(['huge']);
  });

  it('keeps 12 modelers, forgets the oldest entries to make room and says that limit', async () => {
    const w = await studio(HISTORY_LIMITS);
    for (let k = 0; k < 13; k += 1) await run(w, () => w.createProcess());
    for (const slug of w.slugs()) await run(w, () => w.show(diagram(slug)), () => w.edit(diagram(slug)));
    expect(w.canvases.size).toBeLessThanOrEqual(12);
    expect(reasons(w)).toContain('modelers');
    expect(w.history.end('undo')).toBe('modelers');
    while (w.history.back.length) await undo(w);
  });
});

describe('a modeler that fails', () => {
  it('with no possible export: a new version with the last text, and every entry that touches the file goes', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.edit(B), () => w.edit(A), () => w.scenario('C', 'edit'), () => w.edit(diagram('C')));
    // The export 5 s after a change writes the text; what comes after it is what is lost.
    w.files.get(A)!.c = w.content(A);
    const exported = w.content(A);
    await run(w, () => w.edit(A), () => w.scenario('B', 'edit'));
    const version = w.history.version(A);
    await run(w, () => w.lose(A, true));
    expect(w.content(A)).toBe(exported);
    expect(w.history.version(A)).toBeGreaterThan(version);
    expect(w.history.back.map((e) => e.label)).toEqual(['scenario as-is']);
    expect(w.said).toEqual([{ reason: 'work-lost', file: A }, { reason: 'modeler-failed', undo: 6, redo: 0, label: 'edit' }]);
    await undo(w);
    await redo(w);
  });

  it('with a possible export: it opens again with everything, and the entries that name it go', async () => {
    const w = await studio();
    await run(w, () => w.edit(B), () => w.edit(A), () => w.edit(diagram('C')), () => w.undo());
    await run(w, () => w.show(A));
    const last = w.content(A);
    await run(w, () => w.lose(A));
    expect(w.content(A)).toBe(last);
    expect(w.files.get(A)!.c).toBe(last);
    expect(w.said).toEqual([{ reason: 'modeler-failed', undo: 2, redo: 0, label: 'edit' }]);
    await redo(w);
    await undo(w);
  });

  it('while an entry is being undone: what was undone of it is put back, and nothing is left half done', async () => {
    const w = await studio();
    await run(w, () => w.edit(B), () => w.catalog([[role(1), 'put']], ['A', 'B']));
    const before = [w.content(A), w.content(B), w.content(role(1))];
    w.fail = { command: true };
    await run(w, () => w.undo());
    expect([w.content(A), w.content(B), w.content(role(1))]).toEqual(before);
    w.fail = { write: true };
    await run(w, () => w.undo());
    expect([w.content(A), w.content(B), w.content(role(1))]).toEqual(before);
  });
});

describe('other criteria', () => {
  it('forty edits in B, one in A, one in a scenario, one undo of A in Classic: 1 stays and 41 are counted', async () => {
    const w = await studio();
    for (let k = 0; k < 40; k += 1) await run(w, () => w.edit(B));
    await run(w, () => w.edit(A), () => w.scenario('A', 'edit'), () => w.toClassic(A), () => w.classicUndo());
    expect(w.history.back.map((e) => e.label)).toEqual(['scenario as-is']);
    expect(w.said).toEqual([{ reason: 'classic-undo', undo: 41, redo: 0, label: 'edit' }]);
    expect([...w.history.lost()]).toEqual([['classic-undo', 41]]);
  });

  it('an export with a loss accepted on leaving is a change; on Save the history stays whole', async () => {
    const w = await studio();
    await run(w, () => w.edit(B), () => w.edit(A), () => w.edit(A));
    w.canvases.get(w.history.current(A)!)!.lossy = true;
    const version = w.history.version(A);
    await run(w, () => w.save());
    expect(w.history.back).toHaveLength(3);
    expect(w.history.version(A)).toBe(version);
    await run(w, () => w.leaveWithLoss(A));
    expect(w.history.back).toHaveLength(0); // the newest entry is one of those that cannot be exact
    expect(w.said.at(-1)).toMatchObject({ reason: 'export-loss', undo: 3 });
    expect(w.content(A)).toContain('"ed":[2]');
  });

  it('a value that is not valid stops the move and changes nothing', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.type(A, true));
    await run(w, () => w.undo(), () => w.redo(), () => w.toClassic());
    expect(w.studio).toBe(true);
    expect(w.history.back).toHaveLength(1);
  });

  it('a listener that fails empties the history, says so, and the change is done', async () => {
    const w = await studio();
    await run(w, () => w.edit(A));
    w.fail = { listening: true };
    await run(w, () => w.edit(B));
    expect(w.content(B)).toContain('"ed":[2]');
    expect(w.history.back).toHaveLength(0);
    expect(w.said.at(-1)).toMatchObject({ reason: 'history-failed', undo: 1 });
  });

  it('a deleted object `constructor` and an element `__proto__` are undone and redone (#762)', async () => {
    const w = await studio();
    await run(w, () => w.catalog([[role('constructor'), 'put']], []), () => w.catalog([[role('constructor'), 'delete']], []));
    await undo(w);
    expect(w.content(role('constructor'))).not.toBeNull();
    await redo(w);
    expect(w.content(role('constructor'))).toBeNull();

    const applied: unknown[] = [];
    const file = diagram('constructor');
    const port = { revision: () => 1, setRevision: () => {}, heirs: () => [], ids: () => [['__proto__', 'id']], settle: () => true,
      shown: () => true, discard: () => {}, show: () => {}, emptyCatalogUndo: () => {}, say: () => {}, apply: (_: number, c: unknown) => { applied.push(c); } } as unknown as Port;
    const history = new History(port);
    await history.visit([[1, file]]);
    const changes = new Map([['__proto__', [{ relation: 'responsibility:R', id: 'constructor' }]]]);
    const revert = new Map([['__proto__', []]]);
    history.record('give __proto__ a role', { kind: 'element', process: 'constructor', id: '__proto__' }, [{ on: 'in-place', modeler: 1, changes, revert }]);
    expect((await history.undo()).entry?.at).toMatchObject({ id: '__proto__' });
    expect((await history.redo()).entry).not.toBeNull();
    expect(applied).toEqual([revert, changes]);
  });

  it('namedFiles() holds the file of a deleted document until its entry leaves', async () => {
    const w = await studio({ entries: 2 });
    await run(w, () => w.catalog([[role(2), 'delete']], []));
    expect(w.history.namedFiles().has(role(2))).toBe(true);
    await run(w, () => w.undo());
    expect(w.history.namedFiles().has(role(2))).toBe(true);
    await run(w, () => w.redo(), () => w.edit(A), () => w.edit(A));
    expect(w.history.namedFiles().has(role(2))).toBe(false);
    expect(w.history.namedFiles().has(MANIFEST)).toBe(false);
  });

  it('a change that edits a modeler and then puts a text in its place keeps that modeler for the undo', async () => {
    const w = await studio();
    await run(w, () => w.edit(A));
    const canvas = w.history.current(A)!;
    const before = w.content(A)!;
    w.files.get(A)!.c = before;
    w.history.record('edit and replace', null, [{ on: 'canvas', modeler: canvas }, { on: 'text', file: A, before, after: before }]);
    expect(w.canvases.has(canvas)).toBe(true);
  });

  it('reading the project again forgets everything, says it once and never reuses a version', async () => {
    const w = await studio();
    await run(w, () => w.save(), () => w.edit(A), () => w.edit(B), () => w.undo());
    const version = w.history.version(A);
    await run(w, () => w.reload());
    expect(w.history.back).toHaveLength(0);
    expect(w.said).toEqual([{ reason: 'reread', undo: 1, redo: 1, label: 'edit' }]);
    expect(w.history.version(A)).toBeGreaterThan(version);
  });
});

/** What Classic does, which waits for nothing, during the first wait on that call. */
function meanwhile(w: World, call: Pending, action: () => void): void {
  w.during = (pending) => { if (pending === call) { w.during = null; action(); } };
}
const canvasOf = (w: World, file: string) => w.canvases.get(w.history.current(file)!)!;
/** B, open and not on screen, so that no entry and no pin keeps its modeler. */
async function idleB(): Promise<World> {
  const w = await studio();
  await w.open(B);
  return w;
}
const rewrite = (w: World, file: string): string => { w.writeNow(file, JSON.parse(w.content(file)!) as object); return w.content(file)!; };

describe('a change that lands while the history waits', () => {
  it('a process deleted while its modeler is being closed stays deleted', async () => {
    const w = await idleB();
    meanwhile(w, 'export', () => w.writeNow(B, null));
    await w.history.close(B);
    expect(w.content(B)).toBeNull();
  });

  it('a file rewritten while its modeler is being closed is not written over', async () => {
    const w = await idleB();
    let text = '';
    meanwhile(w, 'export', () => { text = rewrite(w, B); });
    await w.history.close(B);
    expect(w.content(B)).toBe(text);
  });

  it('a ⌘Z of Classic between the end of an export and the modeler going is not lost', async () => {
    for (let gap = 0; gap < 12; gap += 1) {
      const w = await idleB();
      await run(w, () => w.edit(B));
      w.history.record('text', null, [{ on: 'text', file: A, before: 'a', after: 'b' }]);
      meanwhile(w, 'export', () => {
        let later = Promise.resolve();
        for (let k = 0; k < gap; k += 1) later = later.then(() => {});
        void later.then(() => { const id = w.history.current(B); if (id !== undefined && w.canvases.has(id)) w.classicUndoNow(w.canvases.get(id)!); });
      });
      const undone = w.said.length;
      await w.history.close(B);
      for (let k = 0; k < 20; k += 1) await Promise.resolve();
      expect(w.said.length, `gap ${gap}`).toBeGreaterThan(undone); // it was in time
      expect(JSON.parse(w.content(B)!).ed, `gap ${gap}`).toEqual([]);
    }
  });

  it('a file rewritten while it is being opened again is what is opened', async () => {
    const w = await idleB();
    let text = '';
    meanwhile(w, 'export', () => { text = rewrite(w, B); });
    await w.history.open(B, { fresh: true });
    expect([w.content(B), w.files.get(B)!.c]).toEqual([text, text]);
  });

  it.each(['canvas', 'text'] as const)('a loss is not taken over a %s change made while exporting', async (kind) => {
    const w = await idleB();
    canvasOf(w, B).lossy = true;
    let text = '';
    meanwhile(w, 'export', () => { if (kind === 'canvas') w.gesture(canvasOf(w, B)); else rewrite(w, B); text = w.content(B)!; });
    expect(await w.history.leaveWithLoss(w.history.current(B)!)).toBe(false);
    expect(w.content(B)).toBe(text);
  });

  it('a file rewritten while its failed modeler is being recovered is not written over', async () => {
    const w = await idleB();
    let text = '';
    meanwhile(w, 'recover', () => { text = rewrite(w, B); });
    await w.history.failed(w.history.current(B)!);
    expect(w.content(B)).toBe(text);
  });

  it('a gesture on a modeler that is being recovered is recovered too', async () => {
    const w = await idleB();
    let text = '';
    meanwhile(w, 'recover', () => { w.gesture(canvasOf(w, B)); text = w.content(B)!; });
    await w.history.failed(w.history.current(B)!);
    expect(w.content(B)).toBe(text);
  });

  it('a gesture made while the new modeler is being imported is in it', async () => {
    const w = await idleB();
    let text = '';
    meanwhile(w, 'import', () => { w.gesture(canvasOf(w, B)); text = w.content(B)!; });
    await w.history.open(B, { fresh: true });
    expect(w.content(B)).toBe(text);
    expect(w.history.modelerVersion(w.history.current(B)!)).toBe(w.history.version(B));
  });

  it('a ⌘Z of Classic made while the new modeler is being imported is in it', async () => {
    const w = await idleB();
    const before = w.content(B);
    await run(w, () => w.edit(B));
    await run(w, () => w.toClassic(B));
    meanwhile(w, 'import', () => w.classicUndoNow(canvasOf(w, B)));
    await w.history.open(B, { fresh: true });
    expect(JSON.parse(w.content(B)!).ed).toEqual(JSON.parse(before!).ed);
  });

  it('a change on the file being undone leaves nothing to undo, and is said', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.edit(A));
    meanwhile(w, 'undo', () => w.gesture(canvasOf(w, A)));
    expect((await w.history.undo()).entry).toBeNull();
    expect([w.history.back, w.history.forward]).toEqual([[], []]);
    expect(reasons(w)).toEqual(['history-failed']);
  });

  it('a runs write that throws keeps them in the project and nowhere else', async () => {
    const w = await studio();
    const file = scenarioFile('A', 'to-be');
    await run(w, () => w.scenario('A', 'to-be'), () => w.run('A', 1));
    const inside = w.history as unknown as { texts: { bytes: number }; waiting: Map<number, Map<string, string[]>> };
    const bytes = inside.texts.bytes;
    w.fail = { write: true };
    await run(w, () => w.undo());
    expect([w.fail.write, w.content(file) === null]).toEqual([false, false]); // it threw
    expect(w.runs).toHaveLength(1);
    expect(inside.texts.bytes).toBe(bytes);
    expect([...inside.waiting.values()].flatMap((m) => [...m.keys()])).toEqual([]);
  });
});

describe('a public call that comes while the history waits', () => {
  /** What is on the disk is a text that no modeler and no entry has. */
  const disk = async (): Promise<World> => {
    const w = await idleB();
    await run(w, () => w.edit(B), () => w.save(), () => w.edit(B));
    return w;
  };
  it.each([
    ['close', 'export', (w: World) => w.history.close(B)],
    ['a failed modeler', 'recover', (w: World) => w.history.failed(w.history.current(B)!)],
    ['an accepted loss', 'export', (w: World) => w.history.leaveWithLoss(w.history.current(B)!)],
    ['an undo', 'undo', (w: World) => w.history.undo()],
  ] as const)('the project read again: %s writes nothing over it', async (_, call, job) => {
    const w = await disk();
    meanwhile(w, call, () => w.rereadNow());
    await job(w);
    await w.quiet();
    expect(w.content(B)).toContain('"ed":[1]');
    expect(w.history.back).toEqual([]);
    w.check();
  });

  it('the project read again: an entry under way goes with the rest, and what it had left is not put back', async () => {
    const w = await studio();
    const before = w.content(A)!;
    await run(w, () => w.edit(B));
    const text = str({ ed: [], rf: [7] });
    w.files.set(A, { c: text, rev: 2 });
    w.history.record('both', null, [{ on: 'text', file: A, before, after: text }, { on: 'canvas', modeler: w.history.current(B)! }]);
    const other = str({ ed: [9], rf: [] });
    meanwhile(w, 'undo', () => { w.files.set(A, { c: other, rev: 1 }); void w.history.reread(); });
    expect(await w.history.undo()).toEqual({ entry: null, why: 'failed' });
    expect(w.files.get(A)!.c).toBe(other);
    expect(w.said).toEqual([{ reason: 'reread', undo: 2, redo: 0, label: 'both' }]);
  });

  it.each(['rewritten', 'opened again'] as const)('a crossing asked for before its diagram was %s takes the modeler of now', async (how) => {
    const w = await idleB();
    const old = w.history.current(B)!;
    meanwhile(w, 'import', () => { w.calls.push(w.history.visit([[old, B]])); if (how === 'rewritten') rewrite(w, B); });
    await w.history.open(how === 'rewritten' ? diagram('C') : B, { fresh: true });
    await w.quiet();
    const now = w.history.current(B)!;
    expect(now).not.toBe(old);
    await w.history.visit([[old, B]]); // nor one gone long ago
    expect(w.history.current(B)).toBe(now);
    expect([w.canvases.has(now), w.canvases.has(old)]).toEqual([true, false]);
  });

  it('a change that cannot be taken in during the import of a redo: the entry under way goes too, and is said', async () => {
    const w = await studio();
    rewrite(w, A);
    await w.open(A);
    await w.history.undo();
    w.said.length = 0;
    meanwhile(w, 'import', () => { w.fail.call = 'ids'; rewrite(w, B); });
    expect(await w.history.redo()).toEqual({ entry: null, why: 'failed' });
    expect(w.said).toMatchObject([{ reason: 'history-failed', undo: 0, redo: 1 }]);
    expect([w.history.back, w.history.forward, w.weight()]).toEqual([[], [], 0]);
    expect(await w.history.undo()).toEqual({ entry: null, why: 'end' });
  });

  it('a command that threw is recovered also when everything has to go', async () => {
    const w = await studio();
    await run(w, () => w.edit(B), () => w.edit(A));
    const failed = w.history.current(A)!;
    const text = w.content(A);
    w.late = true;
    meanwhile(w, 'undo', () => { w.classicUndoNow(canvasOf(w, B)); w.fail.command = true; });
    expect((await w.history.undo()).entry).toBeNull();
    expect([w.canvases.has(failed), w.content(A), w.history.back, w.history.forward]).toEqual([false, text, [], []]);
  });

  it('a ⌘Z of Classic elsewhere during an undo: the undo is finished, and then everything goes', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.edit(B), () => w.edit(A));
    meanwhile(w, 'undo', () => w.classicUndoNow(canvasOf(w, B)));
    expect(await w.history.undo()).toEqual({ entry: null, why: 'failed' });
    expect([w.content(A), w.content(B)]).toEqual([str({ ed: [1], rf: [] }), str({ ed: [], rf: [] })]);
    expect([w.history.back, w.history.forward, reasons(w).at(-1)]).toEqual([[], [], 'history-failed']);
  });

  /** A text of B and a command on A, in one change; the command is undone first. */
  const both = async (): Promise<{ w: World; before: (string | null)[]; after: (string | null)[]; now: () => (string | null)[] }> => {
    const w = await studio();
    const now = () => [w.content(A), w.content(B)];
    const before = now();
    const canvas = canvasOf(w, A);
    canvas.st.push({ before: [], after: [5] });
    canvas.i = 1;
    canvas.c = str({ ed: [5], rf: [] });
    const text = str({ ed: [6], rf: [] });
    w.files.set(B, { c: text, rev: 2 });
    w.history.record('both', null, [{ on: 'text', file: B, before: before[1]!, after: text }, { on: 'canvas', modeler: canvas.id }]);
    return { w, before, after: now(), now };
  };

  it('a write that throws: the command undone before it is done again', async () => {
    const { w, before, after, now } = await both();
    w.fail = { write: true };
    expect(await w.history.undo()).toEqual({ entry: null, why: 'failed' });
    expect(now()).toEqual(after);
    expect((await w.history.undo()).entry).not.toBeNull();
    expect(now()).toEqual(before);
  });

  it('a change that cannot be put back either: everything goes, and the modeler that threw too', async () => {
    const { w } = await both();
    const failed = w.history.current(A)!;
    w.fail = { write: true, call: 'redo' };
    expect(await w.history.undo()).toEqual({ entry: null, why: 'failed' });
    expect([w.history.back, w.history.forward, w.canvases.has(failed)]).toEqual([[], [], false]);
    expect(w.said).toMatchObject([{ reason: 'history-failed', undo: 1 }]);
  });

  it('a file rewritten while the part before it is undone is not written over', async () => {
    const { w } = await both();
    let text = '';
    meanwhile(w, 'undo', () => { text = rewrite(w, B); });
    expect(await w.history.undo()).toEqual({ entry: null, why: 'failed' });
    expect([w.content(A), w.content(B)]).toEqual([str({ ed: [5], rf: [] }), text]);
    expect(w.history.back.map((e) => e.label)).toEqual(['both', 'write']); // made whole again, under the later one
    await w.history.undo();
    await w.history.undo();
    expect([w.content(A), w.content(B)]).toEqual([str({ ed: [], rf: [] }), str({ ed: [], rf: [] })]);
  });

  it('a change recorded during a redo comes after it', async () => {
    const w = await studio();
    await run(w, () => w.edit(A), () => w.undo());
    meanwhile(w, 'redo', () => { rewrite(w, B); });
    expect((await w.history.redo()).entry).not.toBeNull();
    expect(w.history.back.map((e) => e.label)).toEqual(['edit', 'write']);
  });

  it('a command that takes effect after everything went leaves no version that stands for something else', async () => {
    const w = await studio();
    await run(w, () => w.edit(A));
    w.late = true;
    let text: string | null = null;
    meanwhile(w, 'undo', () => {
      w.fail.call = 'ids';
      rewrite(w, B); // cannot be taken in: everything goes
      text = w.content(A);
      w.writeNow(A, null); // and this is taken in after it, over what the command has not done yet
    });
    await w.history.undo();
    expect(w.history.back).toEqual([]);
    expect([text, w.content(A)]).toEqual([str({ ed: [1], rf: [] }), null]);
  });
});

it('a recovery that loses something is a new version, and is said', async () => {
  const w = await idleB();
  await run(w, () => w.edit(B), () => w.edit(B));
  const version = w.history.version(B);
  canvasOf(w, B).lossy = true;
  await run(w, () => w.lose(B));
  expect(w.content(B)).toBe(str({ ed: [1], rf: [] }));
  expect(w.history.version(B)).toBeGreaterThan(version);
  expect(reasons(w)).toEqual(['work-lost', 'modeler-failed']);
});

/** A port over a few texts, for what needs exact sizes and counts. */
function small(limits: { entries?: number; bytes?: number; modelers?: number } = {}) {
  const log = { discarded: [] as number[], imported: [] as string[], emptied: 0, undone: 0 };
  const hooks: { settle?: () => void; import?: () => void; undo?: (() => Promise<void>) | undefined } = {};
  const lossy = new Set<string>();
  const files = new Map<number, string>();
  let next = 100;
  const port: Port = {
    read: (f) => `text of ${f}`, write: () => {}, revision: () => 1, setRevision: () => {}, heirs: () => [], ids: () => new Map(), giveIds: () => {},
    takeRuns: (f) => (f.startsWith('s/') ? ['r'.repeat(200)] : []), putRuns: () => {}, emptyCatalogUndo: () => { log.emptied += 1; },
    settle: async () => { hooks.settle?.(); return true; },
    undo: async () => { log.undone += 1; await hooks.undo?.(); }, redo: async () => {}, apply: async () => {},
    export: async (id) => ({ text: `text of ${files.get(id)!}`, loses: lossy.has(files.get(id)!) }),
    recover: async () => ({ text: '', loses: false }),
    import: async (f) => { hooks.import?.(); log.imported.push(f); files.set((next += 1), f); return next; },
    show: () => {}, shown: () => false, discard: (id) => { log.discarded.push(id); }, say: () => {},
  };
  const history = new History(port, { entries: 100, bytes: 1e9, modelers: 12, ...limits });
  const edit = (file: string): void => history.record(file, null, [{ on: 'canvas', modeler: history.current(file)! }]);
  const text = (label: string, file: string, before: string | null, after: string | null): void => {
    const part: Part = { on: 'text', file, before, after };
    history.record(label, null, [part]);
  };
  const labels = () => [history.back.map((e) => e.label), history.forward.map((e) => e.label)];
  return { history, log, hooks, lossy, files, edit, text, labels };
}

describe('the rules a review could break unnoticed', () => {
  it('moves wait in one line', async () => {
    const s = small();
    await s.history.visit([]);
    await s.history.open('a');
    s.edit('a');
    s.edit('a');
    let release = (): void => {};
    s.hooks.undo = () => new Promise<void>((done) => { release = done; });
    const both = [s.history.undo(), s.history.undo()];
    for (let k = 0; k < 20; k += 1) await Promise.resolve();
    expect(s.log.undone).toBe(1);
    s.hooks.undo = undefined;
    release();
    expect((await Promise.all(both)).map((m) => m.entry?.label)).toEqual(['a', 'a']);
  });

  it('memory: the oldest entries go before the furthest to redo', async () => {
    const s = small({ bytes: 100 });
    await s.history.visit([]);
    s.text('old', 'a', 'x', 'y');
    s.text('new', 's/1', null, 'z');
    await s.history.undo(); // its runs start to wait
    expect(s.labels()).toEqual([[], ['new']]);
  });

  it('room: the oldest entries are forgotten before anything to redo', async () => {
    const s = small({ modelers: 2 });
    await s.history.visit([]);
    for (const f of ['a', 'b']) { await s.history.open(f); s.edit(f); }
    await s.history.undo();
    await s.history.open('c');
    expect(s.labels()).toEqual([[], ['b']]);
  });

  it('room: an idle modeler that turns out to lose something is known before choosing what to forget', async () => {
    const s = small({ modelers: 2 });
    await s.history.visit([]);
    await s.history.open('idle');
    s.lossy.add('idle');
    await s.history.open('b');
    s.edit('b');
    await s.history.open('c');
    expect(s.labels()).toEqual([[], []]);
  });

  it('room: the modeler that a fresh one replaces does not count', async () => {
    const s = small({ modelers: 2 });
    await s.history.visit([]);
    for (const f of ['a', 'b']) await s.history.open(f);
    s.edit('a');
    await s.history.open('b', { fresh: true });
    expect(s.labels()).toEqual([['a'], []]);
  });

  it('back in Classic, what Studio opened from no longer pins', async () => {
    const s = small();
    s.files.set(1, 'a');
    await s.history.visit([[1, 'a']]);
    await s.history.classic(['b']);
    expect(s.log.discarded).toContain(1);
  });

  it('a crossing to Classic that could not open its diagram leaves waiting what waited', async () => {
    const s = small();
    s.files.set(1, 'a');
    await s.history.visit([[1, 'a']]);
    s.hooks.import = () => { throw new Error('unreadable'); };
    await expect(s.history.classic(['b'])).rejects.toThrow('unreadable');
    await s.history.close('a');
    expect(s.log.discarded).toEqual([]);
  });

  it('a ⌘Z of Classic on the whole last entry moves the position back', async () => {
    const s = small();
    await s.history.visit([]);
    await s.history.open('a');
    s.edit('a');
    s.history.classicUndid(s.history.current('a')!);
    expect(s.labels()).toEqual([[], ['a']]);
  });

  it('undoing a change of records empties “Undo last catalog change” too', async () => {
    const s = small();
    await s.history.visit([]);
    s.text('record', 'records/r.json', 'x', 'y');
    await s.history.undo();
    expect(s.log.emptied).toBe(1);
  });

  it('a modeler listed before a text took its place is not taken in', async () => {
    const s = small();
    s.files.set(1, 'a');
    s.hooks.settle = () => s.text('typed', 'a', 'x', 'y');
    await s.history.visit([[1, 'a']]);
    expect(s.history.current('a')).not.toBe(1);
    expect(s.log.imported).toEqual(['a']);
  });
});
