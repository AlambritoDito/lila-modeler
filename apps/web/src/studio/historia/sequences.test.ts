// @vitest-environment node
// Random sequences on the history itself, with the oracle of `world.testkit.ts` after every step
// (#1086, B11). 2,000 of 40 steps here; on demand:
//   HISTORY_SEQUENCES=20000 npx vitest run apps/web/src/studio/historia/sequences
// A failure prints its seed; `HISTORY_SEED=<n>` runs that one alone, with its steps.
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { World, diagram, mapFile, role, scenarioFile, type Options } from './world.testkit';

const { HISTORY_SEQUENCES, HISTORY_SEED } = process.env;
const count = Number(HISTORY_SEQUENCES ?? 2000);
const STEPS = 40;

const dice = (seed: number) => { let x = seed * 7919 + 1; return (k: number): number => (x = (x * 48271) % 2147483647) % k; };
type Dice = ReturnType<typeof dice>;
const pick = <T>(d: Dice, list: readonly T[]): T => list[d(list.length)]!;
const slugOf = (path: string): string => path.split('/')[1]!;
const canvasFiles = (w: World): string[] => [...w.paths('d'), ...w.paths('m')];

/** A change both interfaces can make. */
function project(w: World, d: Dice, k: number): Promise<void> {
  const slug = pick(d, w.slugs());
  const some = (): string[] => w.slugs().filter(() => d(2));
  switch (k) {
    case 0: return w.catalog([[role(1 + d(3)), pick(d, ['put', 'put', 'delete'] as const)]], some());
    case 1: return w.catalog([[role(1), 'put'], [role(2), 'put']], w.slugs());
    case 2: return w.scenario(slug, pick(d, ['edit', 'edit', 'child', 'to-be', 'to-be', 'best', 'base'] as const));
    case 3: return w.createProcess();
    case 4: return w.deleteProcess(slug);
    case 5: return w.renameProcess(slug);
    case 6: return w.renameMap(pick(d, w.paths('m')));
    case 7: return w.toggleMap();
    case 8: return w.run(slug, d(3));
    default: return w.save();
  }
}
const PROJECT = ['catalog', 'catalog everywhere', 'scenario', 'create process', 'delete process', 'rename process', 'rename map', 'create or delete map', 'run', 'save'];

const seen = new Map<string, number>();
const note = (name: string): void => { seen.set(name, (seen.get(name) ?? 0) + 1); };

export interface Failure { seed: number; why: string; log: string[] }
/** Options of a world changed on purpose, to see that the sequences notice. */
export type Broken = Partial<Options>;

async function play(seed: number, broken: Broken = {}): Promise<Failure | null> {
  const d = dice(seed);
  const w = new World({ entries: pick(d, [3, 8, 100]), bytes: pick(d, [900, 4000, 1e9]), modelers: pick(d, [2, 3, 4, 12]), v2: d(3) === 0, ...broken });
  const log: string[] = [];
  const act = async (name: string, run: () => unknown): Promise<void> => {
    log.push(name);
    note(name);
    const redo = [...w.history.forward];
    await run();
    w.check(redo);
  };
  try {
    for (let i = 0; i < STEPS; i += 1) {
      if (d(12) === 0) { await act(w.studio ? 'to Classic' : 'to Studio', () => (w.studio ? w.toClassic(d(2) ? undefined : pick(d, canvasFiles(w))) : w.toStudio())); continue; }
      if (d(60) === 0) { await act('reload', () => w.reload()); continue; }
      if (d(3) === 0) { const k = d(PROJECT.length); await act(PROJECT[k]!, () => project(w, d, k)); continue; }
      if (d(25) === 0) { await act('a value half typed', () => w.type(w.studio ? w.visible.find((p) => p.endsWith('.bpmn') && w.content(p) !== null) ?? pick(d, w.paths('d')) : w.screen.d)); continue; }
      if (d(60) === 0) {
        await act('a value that is not valid', () => w.type(w.studio ? pick(d, w.paths('d')) : w.screen.d, true));
        if (w.studio) { await act('undo', () => w.undo()); await act('redo', () => w.redo()); await act('to Classic', () => w.toClassic()); }
        else await act('to Studio', () => w.toStudio());
        w.typing = null; // Esc
        continue;
      }
      if (d(60) === 0) { await act('a modeler fails', () => w.lose(pick(d, canvasFiles(w)), d(2) === 0)); continue; }
      if (d(50) === 0) { await act('a loss accepted on leaving', () => w.leaveWithLoss(pick(d, canvasFiles(w)))); continue; }
      if (d(50) === 0) {
        const lossy = [...w.canvases.values()].filter(() => d(2));
        for (const c of lossy) c.lossy = true;
        await act('a loss on Save', () => w.save());
        if (d(2)) await act('close with a loss', () => w.hide(pick(d, canvasFiles(w))));
        for (const c of lossy) c.lossy = false;
        continue;
      }
      if (w.studio && d(30) === 0) {
        const what = pick(d, ['command', 'write'] as const);
        const way = w.history.back.length && (d(3) || !w.history.forward.length) ? 'undo' : 'redo';
        w.fail = { [what]: true, recover: what === 'command' && d(3) === 0 };
        await act(`${way} with a ${what} that throws`, () => w[way]());
        w.fail = {};
        continue;
      }
      if (d(60) === 0) { // The catalog of before has a link that the catalog of now does not, and its process goes and returns.
        const slug = pick(d, w.slugs());
        if (!w.studio && w.slugs().length > 1) {
          for (const how of ['delete', 'put', 'delete'] as const) await act('catalog', () => w.catalog([[role(4), how]], []));
          const before = w.slot?.catalog.get(role(4));
          const to = before ? (JSON.parse(before) as { link: string | null }).link : null;
          await act('delete process', () => w.deleteProcess(w.slugs().find((s) => w.ids.get(s) === to) ?? slug));
          await act('to Studio', () => w.toStudio()); await act('undo', () => w.undo()); await act('to Classic', () => w.toClassic());
          await act('Classic: undo last catalog change', () => w.undoLastCatalog());
        }
        continue;
      }
      if (d(60) === 0) { // A role points to a new process; Classic takes back something older, and the entry of the role leaves.
        const x = pick(d, w.slugs());
        await act('to Studio', () => w.toStudio()); await act('edit', () => w.edit(diagram(x))); await act('create process', () => w.createProcess());
        await act('catalog', () => w.catalog([[role(`n${i}`), 'put']], [x], w.slugs().at(-1)));
        await act('to Classic', () => w.toClassic(diagram(x))); await act('Classic: ⌘Z', () => w.classicUndo()); await act('to Studio', () => w.toStudio()); await act('undo', () => w.undo());
        continue;
      }
      if (d(60) === 0) { // Classic takes back one command of a paste of three.
        const x = diagram(pick(d, w.slugs()));
        await act('to Studio', () => w.toStudio()); await act('edit', () => w.edit(x)); await act('edit', () => w.edit(x, 3)); await act('to Classic', () => w.toClassic(x)); await act('Classic: ⌘Z', () => w.classicUndo());
        await act('to Studio', () => w.toStudio()); await act('undo', () => w.undo()); await act('redo', () => w.redo());
        continue;
      }
      if (d(60) === 0) { // Classic takes back something older than what waits to be redone.
        const x = diagram(pick(d, w.slugs()));
        await act('to Studio', () => w.toStudio()); await act('edit', () => w.edit(x)); await act('scenario', () => w.scenario(slugOf(x), 'edit')); await act('edit', () => w.edit(x)); await act('undo', () => w.undo());
        await act('to Classic', () => w.toClassic(x)); await act('Classic: ⌘Z', () => w.classicUndo()); await act('to Studio', () => w.toStudio()); await act('redo', () => w.redo());
        continue;
      }
      if (d(60) === 0 && w.slugs().length > 1) { // Left and opened again in Classic: one modeler is set aside at the version of the new one, and then a role changes in place.
        const [x, y] = w.slugs().map(diagram) as [string, string];
        await act('to Studio', () => w.toStudio()); await act('edit', () => w.edit(x)); await act('to Classic', () => w.toClassic(x)); await act('Classic: open', () => w.classicOpen(y)); await act('Classic: open', () => w.classicOpen(x));
        await act('catalog', () => w.catalog([[role(1), 'put']], [slugOf(x)])); await act('to Studio', () => w.toStudio()); await act('undo', () => w.undo()); await act('undo', () => w.undo());
        continue;
      }
      if (!w.v3 && d(6) === 0) { // From before version 3 and back.
        await act('to Studio', () => w.toStudio()); await act('rename process', () => w.renameProcess(pick(d, w.slugs()))); await act('catalog', () => w.catalog([[role(1), 'put']], []));
        for (let k = 0; k < 2; k += 1) await act('undo', () => w.undo());
        for (let k = 0; k < 2; k += 1) await act('redo', () => w.redo());
        continue;
      }
      if (d(60) === 0) { // Two short sequences that chance alone seldom makes.
        const slug = pick(d, w.slugs());
        if (w.content(scenarioFile(slug, 'to-be')) === null) await act('scenario', () => w.scenario(slug, 'child'));
        if (d(2)) { // the run of the child, its base undone
          await act('scenario', () => w.scenario(slug, 'edit'));
          await act('run', () => w.run(slug, w.scenarios(slug).indexOf(scenarioFile(slug, 'to-be'))));
          await act('to Studio', () => w.toStudio()); await act('undo', () => w.undo());
        } else { // the same name, another content
          for (const how of ['to-be', 'child'] as const) await act('scenario', () => w.scenario(slug, how));
          await act('save', () => w.save());
          for (const how of ['to-be', 'child'] as const) await act('scenario', () => w.scenario(slug, how));
        }
        continue;
      }
      if (w.studio && d(40) === 0) { await act('rename project', () => w.renameProject()); continue; }
      if (w.studio) {
        const path = pick(d, canvasFiles(w));
        const k = d(8);
        if (k < 2) await act('edit', () => w.edit(path, d(5) === 0 ? 3 : 1));
        else if (k < 5) await act('undo', () => w.undo());
        else if (k < 7) await act('redo', () => w.redo());
        else await act('show or hide', () => (d(3) ? w.show(path) : w.hide(path)));
      } else {
        const k = d(9);
        if (k < 2) await act('Classic: edit', () => w.edit(w.screen.m ?? w.screen.d));
        else if (k < 4) await act('Classic: ⌘Z', () => w.classicUndo());
        else if (k < 5) await act('Classic: ⇧⌘Z', () => w.classicRedo());
        else if (k < 7) await act('Classic: open', () => w.classicOpen(pick(d, canvasFiles(w))));
        else if (k < 8) await act('Classic: undo last catalog change', () => w.undoLastCatalog());
        else await act('listener fails', async () => { w.fail = { listening: true }; await w.catalog([[role(1), 'put']], []); w.fail = {}; });
      }
    }
    // To the end and back: everything still offered is exact.
    if (!w.studio) await act('to Studio', () => w.toStudio());
    for (let n = 0; w.history.back.length && n < 200; n += 1) await act('undo', () => w.undo());
    for (let n = 0; w.history.forward.length && n < 200; n += 1) await act('redo', () => w.redo());
    for (const notice of w.said) note(`left: ${notice.reason}`);
    return null;
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw new Error(`seed ${seed}: ${log.slice(-10).join(' > ')}`, { cause: error });
    return { seed, why: error.message.split('\n')[0]!, log };
  }
}

/** R1: the same steps in Classic, in a session that never opens Studio and in one that visits it in between and changes nothing. */
async function twins(seed: number, broken: Broken = {}): Promise<Failure | null> {
  const d = dice(seed);
  const options: Options = { entries: pick(d, [3, 100]), bytes: pick(d, [900, 1e9]), modelers: pick(d, [2, 3, 12]), v2: d(3) === 0, ...broken };
  const plain = new World(options);
  const visits = new World(options);
  const state = (w: World): string => JSON.stringify([[...w.paths('d'), ...w.paths('s'), ...w.paths('c'), ...w.paths('m')].map((p) => [p, w.content(p), w.files.get(p)!.rev]), w.content('lila-project.json'), w.runs.map((r) => r.id).sort(), w.dirty, w.slot === null, w.screen,
    [w.screen.d, w.screen.m].map((p) => { const c = p ? [...w.canvases.values()].find((x) => x.id === w.history.current(p)) ?? w.canvases.get(w['today'].get(p) ?? -1) : undefined; return c ? [c.i, c.st.length] : null; })]);
  const log: string[] = [];
  try {
    for (let i = 0; i < STEPS; i += 1) {
      if (d(6) === 0) {
        const at = visits.screen.m ?? visits.screen.d;
        await visits.toStudio();
        for (let j = d(5); j > 0; j -= 1) await visits.show(pick(d, canvasFiles(visits)));
        await visits.toClassic(at);
        log.push('visit');
      }
      const k = d(18);
      const second = d(1e9) + 1;
      const failing = d(20) === 0;
      for (const w of [plain, visits]) {
        const own = dice(second);
        w.fail = { listening: failing && w === visits };
        const redo = [...w.history.forward];
        if (k < 10) await project(w, own, k);
        else if (k < 12) await w.edit(w.screen.m ?? w.screen.d);
        else if (k < 14) await w.classicUndo();
        else if (k < 15) await w.classicRedo();
        else if (k < 17) await w.classicOpen(pick(own, canvasFiles(w)));
        else await w.undoLastCatalog();
        w.fail = {};
        w.check(redo);
      }
      log.push(String(k));
      assert.equal(state(visits), state(plain), 'Classic behaves differently after a visit');
    }
    return null;
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw new Error(`seed ${seed} (twins): ${log.slice(-10).join(' > ')}`, { cause: error });
    return { seed, why: error.message.split('\n')[0]!, log };
  }
}

/** The first failure among the seeds, or null. */
export async function trial(n: number, broken: Broken = {}): Promise<Failure | null> {
  for (let seed = 1; seed <= n; seed += 1) {
    const failure = (await play(seed, broken)) ?? (await twins(seed, broken));
    if (failure) return failure;
  }
  return null;
}

if (HISTORY_SEED) {
  it(`seed ${HISTORY_SEED}`, async () => {
    const seed = Number(HISTORY_SEED);
    expect([await play(seed), await twins(seed)]).toEqual([null, null]);
  });
} else {
  it(`${count} sequences of ${STEPS} steps, and as many pairs with and without a visit, none wrong`, async () => {
    const wrong: Failure[] = [];
    for (let seed = 1; seed <= count && wrong.length < 5; seed += 1) {
      for (const failure of [await play(seed), await twins(seed)]) if (failure) wrong.push({ ...failure, log: failure.log.slice(-14) });
    }
    expect(wrong).toEqual([]);
    // Each way an entry can leave, and each failure, did happen.
    for (const reason of ['entries', 'memory', 'modelers', 'reread', 'modeler-failed', 'classic-undo', 'export-loss', 'history-failed', 'work-lost']) expect(seen.get(`left: ${reason}`) ?? 0, reason).toBeGreaterThan(0);
  }, 30 * 60_000);
}
