// @vitest-environment node
// One test for each rule of the history (#1086; the 19 of the design's model and the five that a
// review found unnoticed), then the limits, the failed modeler and the other criteria. The app is
// the fake of `world.testkit.ts`, whose oracle also checks what each step leaves. “(app)”: the rule
// is the app's to keep (#1108) and is broken in that fake; the history has nothing of it.
import { describe, expect, it } from 'vitest';
import { HISTORY_LIMITS } from '../contracts';
import { History } from './historia';
import type { Port } from './port';
import { MANIFEST, World, diagram, role, scenarioFile, type Options } from './world.testkit';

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
