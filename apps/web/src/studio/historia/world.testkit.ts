// The app around the history, for its tests: files, modelers, both interfaces and the port, with
// random sequences and an oracle. The oracle keeps its own copy of every file, id, revision and
// entry, and counts memory and losses by itself: it reads what the history offers and what it says,
// never its counters (it only compares `lost()` with what it counted).
// From the model of the design (`docs/design/workspace/tools/history-model.mjs`), with the history
// itself in the place of the model's rules. Not part of the app.
import assert from 'node:assert/strict';
import type { HistoryEntry, InPlace } from '../contracts';
import { History, type Limits } from './historia';
import type { Notice, Part, Port } from './port';

export const MANIFEST = 'lila-project.json';
export const diagram = (slug: string): string => `processes/${slug}/model.bpmn`;
export const scenarioFile = (slug: string, name: string): string => `processes/${slug}/scenarios/${name}.json`;
export const mapFile = (n: number): string => `maps/${n}.json`;
export const role = (id: string | number): string => `catalog/role/${id}.json`;
type Kind = 'd' | 's' | 'm' | 'c' | 'manifest';
// A declaration, not an arrow: `strings.test.ts` reads every source as TSX, where `<T>(…) =>` is a tag.
function memo<T>(make: (key: string) => T): (key: string) => T {
  const made = new Map<string, T>();
  return (key) => { let v = made.get(key); if (v === undefined) made.set(key, (v = make(key))); return v; };
}
/** By the first letter of the path: it is asked very often. */
const kind = (f: string): Kind => (f[0] === 'p' ? (f.endsWith('.bpmn') ? 'd' : 's') : f[0] === 'm' ? 'm' : f[0] === 'c' ? 'c' : 'manifest');
const isCanvas = (f: string): boolean => kind(f) === 'd' || kind(f) === 'm';
const slugOf = (f: string): string => f.slice(10, f.indexOf('/', 10)); // processes/<slug>/…
const nameOf = (f: string): string => f.split('/')[3]!.slice(0, -5);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the contents of the fake files are free JSON
type Json = any;
const read = (t: string | null): Json => (t === null ? null : JSON.parse(t));
const str = JSON.stringify;
/** A content only looked at: parsed once. */
const peek = memo((t): Json => JSON.parse(t));
const withoutIds = memo((t) => str({ ...JSON.parse(t), ids: 0 }));

/** The calls of the port, each of which can be made to throw once. */
export const CALLS = ['read', 'write', 'revision', 'setRevision', 'heirs', 'ids', 'giveIds', 'takeRuns', 'putRuns', 'emptyCatalogUndo', 'settle',
  'undo', 'redo', 'apply', 'export', 'recover', 'import', 'show', 'shown', 'discard', 'say'] as const;
export type Call = (typeof CALLS)[number];
/** The calls the history waits on. */
export type Pending = 'settle' | 'undo' | 'redo' | 'apply' | 'export' | 'recover' | 'import';
export class Injected extends Error {}

export interface Canvas { readonly id: number; readonly file: string; c: string; st: { before: number[]; after: number[] }[]; i: number; lossy?: boolean }
interface Run { id: number; slug: string; scen: string; mrev: number; srev: number; of: string }
interface Check { before: Map<string, string | null>; after: Map<string, string | null>; gone: number[] }
export interface Options extends Limits { readonly v2: boolean; readonly visits?: boolean; readonly dirtyByPosition?: boolean; readonly dirtyWithoutStudio?: boolean; readonly restartsNames?: boolean }

export class World {
  readonly files = new Map<string, { c: string | null; rev: number }>();
  readonly canvases = new Map<number, Canvas>();
  readonly history: History;
  readonly said: Notice[] = [];
  runs: Run[] = [];
  ids = new Map<string, string>();
  v3: boolean;
  studio = false;
  visited = false;
  visible: string[] = [];
  screen: { d: string; m: string | null } = { d: diagram('A'), m: null };
  typing: { path: string; value: number; invalid: boolean } | null = null;
  slot: null | { catalog: Map<string, string | null>; processes: Map<string, { was: string; token: number; rev: number }>; after: string } = null;
  /** Injected once: the listener, a command of a modeler, a write of a file, or any call by name. */
  fail: { listening?: boolean; command?: boolean; write?: boolean; recover?: boolean; call?: Call | undefined } = {};
  /** Run while the history waits on a call: the test does there what Classic does without waiting. */
  during: ((call: Pending) => void | Promise<void>) | null = null;
  /** A command of a modeler takes effect when its wait is over, and not before it. */
  late = false;
  /** Public calls made while the history waited; the step is not over until they are. */
  readonly calls: Promise<unknown>[] = [];
  /** What the oracle saw wrong inside a call of the port, where the history would take it for a failure of the port. */
  private readonly wrong: string[] = [];
  /** How many times the contents of each file changed, and the last text its modeler exported, with that count then. */
  private readonly stamps = new Map<string, number>();
  private readonly exported = new Map<string, { texts: Set<string>; stamp: number }>();
  private rereads = 0;
  private readonly threw = new Set<number>(); // modelers a command of which threw
  /** A new modeler was asked for even if one waited. */
  private fresh = false;
  /** Something was done while the history was waiting, in the step being checked. */
  interrupted = false;
  /** What was done meanwhile and has to be there afterwards. */
  private kept: { path: string; token: number | null }[] = [];
  /** The step being checked undid or redid: Classic cannot act then, and the history may give up if it does. */
  private walked = false;
  /** The ids could not be given back: which one a process has is no longer the history's to say. */
  private idsLost = false;
  /** Revisions could not be raised: which run is up to date is no longer told by them. */
  private revisionsLost = false;
  /** Redo entries a change may have discarded without a word. */
  private mayBeQuiet = new Set<number>();
  private handing = false; // a change is being recorded
  private n = 0;
  private k = 0;
  private idn = 0;
  private today = new Map<string, number>(); // before the first visit: the app's own modelers
  private savedToken = '';
  private savedAt = 0;
  private saved = '';
  private savedRuns = '';
  private savedMaps = new Map<string, string>();
  private disk!: { files: Map<string, { c: string | null; rev: number }>; runs: Run[]; v3: boolean; ids: Map<string, string> };

  // ---- the oracle's own memory -------------------------------------------------------------------
  private truth = new Map<string, string>();
  private lastSeen = new Map<string, { v: number; c: string | null }>();
  private high = new Map<string, number>();
  private deleted = new Set<string>();
  private idSeen = new Map<string, string>();
  private checks = new Map<number, Check>();
  private offered = new Set<number>();
  private grew = false;
  private counted = 0;
  private heard = 0;
  private waiting = new Map<string, number>(); // run text → entry that holds it
  private known = new Set<number>();
  /** Injected faults whose notices are expected. */
  private expectFailed = false;

  constructor(readonly o: Options) {
    this.v3 = !o.v2;
    this.history = new History(this.port(), o);
    for (const slug of ['A', 'B', 'C']) {
      this.put(diagram(slug), str({ ed: [], rf: [] }));
      if (this.v3) this.give(slug);
      this.put(scenarioFile(slug, 'as-is'), str({ x: 0 }));
    }
    this.put(mapFile(1), str({ ed: [], name: 'map', gone: [] }));
    if (this.v3) for (const r of [1, 2]) this.put(role(r), str({ x: 0, link: r === 1 ? this.ids.get('B') : null }));
    this.put(MANIFEST, str({ title: 'P', order: ['A', 'B', 'C'], names: { A: 'A', B: 'B', C: 'C' }, ids: [...this.ids] }));
    this.today.set(this.screen.d, this.newCanvas(this.screen.d, this.files.get(this.screen.d)!.c!));
    this.writeDisk();
  }

  // ---- files -------------------------------------------------------------------------------------
  private currentId(path: string): number | undefined { return this.visited ? this.history.current(path) : this.today.get(path); }
  /** What a reader of the app gets: a diagram or map from its current modeler and, without one, from its file. */
  content(path: string): string | null {
    const file = this.files.get(path);
    if (!file || file.c === null) return null;
    const id = isCanvas(path) ? this.currentId(path) : undefined;
    return id === undefined ? file.c : this.canvases.get(id)!.c;
  }
  private rev(path: string): number { return this.files.get(path)!.rev; }
  /** A change of the app: one more revision, also for a new file with a name used before (its rule, not the history's). */
  private put(path: string, c: string | null): void {
    const f = this.files.get(path);
    const again = f && (f.c !== null || !this.o.restartsNames) ? f.rev : 0;
    this.files.set(path, { c, rev: c === null ? f!.rev : again + 1 });
  }
  paths(k: Kind): string[] {
    const found: string[] = [];
    for (const [p, f] of this.files) if (f.c !== null && kind(p) === k) found.push(p);
    return found;
  }
  slugs(): string[] { return [...peek(this.content(MANIFEST)!).order]; }
  scenarios(slug: string): string[] { return this.paths('s').filter((p) => slugOf(p) === slug).sort(); }
  private give(slug: string): void { if (!this.ids.has(slug)) this.ids.set(slug, `id-${slug}-${(this.idn += 1)}`); }
  private toV3(): void { this.v3 = true; for (const s of this.slugs()) this.give(s); }
  private heirsOf(path: string): string[] {
    if (kind(path) !== 's') return [];
    return this.paths('s').filter((p) => slugOf(p) === slugOf(path) && peek(this.files.get(p)!.c!).base === nameOf(path));
  }
  /** `nextScenarioRevisions`: what the app does when it writes a scenario. */
  private raiseHeirs(path: string): void {
    const todo = this.heirsOf(path);
    const seen = new Set<string>();
    for (const p of todo) if (!seen.has(p)) { seen.add(p); this.files.get(p)!.rev += 1; todo.push(...this.heirsOf(p)); }
  }

  // ---- modelers, and the port --------------------------------------------------------------------
  private newCanvas(file: string, c: string): number {
    const id = (this.n += 1);
    this.canvases.set(id, { id, file, c, st: [], i: 0 });
    return id;
  }
  private seenPath(path: string): boolean { return this.studio ? this.visible.includes(path) : path === this.screen.d || path === this.screen.m; }
  private stamp(path: string): number { return this.rereads * 1e6 + (this.stamps.get(path) ?? 0); }
  private changed(path: string): void { this.stamps.set(path, (this.stamps.get(path) ?? 0) + 1); }
  /** The history's entry under way, which is in neither list. */
  private underWay(): HistoryEntry | null { return (this.history as unknown as { moving: HistoryEntry | null }).moving; }
  private expect(ok: boolean, message: string): void { if (!ok) { this.wrong.push(message); throw new Error(message); } }
  /** The history writes only what the entry under way puts back, or what was exported from the file as it is now. */
  private mayWrite(path: string, text: string | null): void {
    const same = (a: string | null, b: string | null): boolean => a === b || (path === MANIFEST && a !== null && b !== null && withoutIds(a) === withoutIds(b));
    const now = this.content(path);
    const moves = this.underWay()?.parts.some((p) => p.on === 'text' && p.file === path
      && ((same(p.before, text) && same(p.after, now)) || (same(p.after, text) && same(p.before, now))));
    const out = this.exported.get(path);
    if (!moves && (text === null || out?.stamp !== this.stamp(path) || !out.texts.has(text))) this.wrong.push(`an old text was written over ${path}`);
    if (moves) this.changed(path);
  }
  private exports(canvas: Canvas): { text: string; loses: boolean } {
    const out = { text: canvas.lossy ? this.lossyText(canvas) : canvas.c, loses: canvas.lossy === true };
    const stamp = this.stamp(canvas.file);
    const has = this.exported.get(canvas.file);
    if (has?.stamp === stamp) has.texts.add(out.text); else this.exported.set(canvas.file, { stamp, texts: new Set([out.text]) });
    return out;
  }
  private mapToFile(canvas: Canvas): void { this.changed(canvas.file); if (kind(canvas.file) === 'm' && this.currentId(canvas.file) === canvas.id) this.files.get(canvas.file)!.c = canvas.c; }
  private applyTo(canvas: Canvas, changes: InPlace): void {
    const c = read(canvas.c);
    if (changes instanceof Map) c.rf = changes.get('rf')!.map((r: { id: string }) => Number(r.id));
    else Object.assign(c, changes);
    canvas.c = str(c);
    this.mapToFile(canvas);
  }
  private stackStep(id: number, way: 'undo' | 'redo'): void {
    if (this.fail.command) { this.fail.command = false; this.expectFailed = true; throw new Error('the command threw'); }
    const canvas = this.canvases.get(id);
    const possible = canvas !== undefined && (way === 'undo' ? canvas.i > 0 : canvas.i < canvas.st.length);
    if (!this.late) this.expect(possible, `${way}() on a modeler with nothing to ${way}`);
    if (!possible) throw new Error('nothing there any more'); // it went while the command waited
    const c = read(canvas.c);
    c.ed = way === 'undo' ? canvas.st[(canvas.i -= 1)]!.before : canvas.st[canvas.i++]!.after;
    canvas.c = str(c);
    this.mapToFile(canvas);
  }
  private lossyText(canvas: Canvas): string { return str({ ...read(canvas.c), ed: read(canvas.c).ed.slice(0, -1) }); }
  private boom(call: Call): void {
    if (this.fail.call !== call) return;
    this.fail.call = undefined;
    this.expectFailed = true;
    // What the call did not do is no longer held against the history, which has to say what it could not do.
    if (call === 'giveIds') this.idsLost = true;
    if (call === 'setRevision' || call === 'revision' || call === 'heirs') { this.high.clear(); this.revisionsLost = true; }
    throw new Injected(call);
  }
  private async pause(call: Pending): Promise<void> { await this.during?.(call); }
  /** The wait comes before or after the command takes effect. */
  private async command(call: Pending, run: () => void): Promise<void> {
    if (this.late) { await this.pause(call); run(); } else { run(); await this.pause(call); }
  }
  /** Any command that throws leaves a modeler that cannot stay. */
  private async tried(id: number, call: 'undo' | 'redo' | 'apply', run: () => void): Promise<void> {
    try { this.boom(call); await this.command(call, run); } catch (error) { this.threw.add(id); throw error; }
  }
  private port(): Port {
    return {
      read: (p) => { this.boom('read'); return this.files.get(p)?.c ?? null; },
      write: (p, text) => {
        if (this.fail.write) { this.fail.write = false; this.expectFailed = true; throw new Injected('the write threw'); }
        this.boom('write');
        this.mayWrite(p, text);
        const f = this.files.get(p);
        // A file that was removed and returns is new to the app: without the history it starts at 1.
        this.files.set(p, { c: text, rev: f && f.c !== null ? f.rev : text === null ? f!.rev : 1 });
        if (p === MANIFEST) { this.ids = new Map(read(text).ids); if (this.v3) this.toV3(); }
      },
      revision: (p) => { this.listen(); this.boom('revision'); const f = this.files.get(p); return f && f.c !== null ? f.rev : null; },
      setRevision: (p, revision) => { this.boom('setRevision'); this.files.get(p)!.rev = revision; },
      heirs: (p) => { this.boom('heirs'); return this.heirsOf(p); },
      ids: () => { this.listen(); this.boom('ids'); return this.ids; },
      giveIds: (ids) => { this.boom('giveIds'); if (this.v3) for (const s of this.slugs()) { const id = ids.get(s); if (id !== undefined) this.ids.set(s, id); } },
      takeRuns: (p) => {
        this.boom('takeRuns');
        if (kind(p) !== 's') return [];
        const mine = (r: Run): boolean => r.slug === slugOf(p) && r.scen === nameOf(p);
        const taken = this.runs.filter(mine).map((r) => str(r));
        this.runs = this.runs.filter((r) => !mine(r));
        for (const run of taken) this.waiting.set(run, this.handing ? 0 : this.underWay()?.id ?? 0);
        return taken;
      },
      putRuns: (_, runs) => { this.boom('putRuns'); for (const run of runs) { this.waiting.delete(run); this.runs = [...this.runs, read(run)]; } },
      emptyCatalogUndo: () => { this.slot = null; this.boom('emptyCatalogUndo'); },
      settle: async () => { this.boom('settle'); await this.pause('settle'); return this.settle(); },
      undo: (id) => this.tried(id, 'undo', () => this.stackStep(id, 'undo')),
      redo: (id) => this.tried(id, 'redo', () => this.stackStep(id, 'redo')),
      apply: (id, changes) => this.tried(id, 'apply', () => {
        if (this.fail.command) { this.fail.command = false; this.expectFailed = true; throw new Error('the change in place threw'); }
        const canvas = this.canvases.get(id);
        if (!canvas) throw new Error('nothing there any more');
        this.applyTo(canvas, changes);
      }),
      // What is exported is what was there when it was asked for, however long it takes.
      export: async (id) => {
        this.boom('export');
        const out = this.exports(this.canvases.get(id)!);
        await this.pause('export');
        return out;
      },
      recover: async (id) => {
        this.boom('recover');
        const out = this.exports(this.canvases.get(id)!);
        await this.pause('recover');
        if (this.fail.recover) { this.fail.recover = false; throw new Error('cannot export'); }
        return out;
      },
      import: async (file, text) => { this.boom('import'); await this.pause('import'); return this.newCanvas(file, text); },
      show: () => { this.boom('show'); },
      shown: (id) => { this.boom('shown'); return this.seenPath(this.canvases.get(id)!.file); },
      discard: (id) => { this.canvases.delete(id); this.boom('discard'); },
      say: (notice) => {
        this.said.push(notice);
        // What a version stood for before the history gave up is not held to any more.
        if (notice.reason === 'history-failed') { this.truth.clear(); this.lastSeen.clear(); }
        if (notice.reason === 'work-lost') this.kept = this.kept.filter((x) => x.path !== notice.file);
        this.boom('say');
      },
    };
  }

  // ---- what Classic does while the history waits ---------------------------------------------------
  /** A gesture on a modeler that is the current one of its file. */
  gesture(canvas: Canvas): void {
    this.interrupted = true;
    const token = 100_000 + (this.k += 1);
    this.commands(canvas, 1, token);
    this.kept.push({ path: canvas.file, token });
  }
  /** ⌘Z of Classic on that modeler. */
  classicUndoNow(canvas: Canvas): void {
    if (canvas.i === 0) return;
    this.interrupted = true;
    this.kept = this.kept.filter((x) => x.path !== canvas.file);
    canvas.c = str({ ...read(canvas.c), ed: canvas.st[(canvas.i -= 1)]!.before });
    this.mapToFile(canvas);
    if (kind(canvas.file) === 'd') this.files.get(canvas.file)!.rev += 1;
    this.history.classicUndid(canvas.id);
  }
  /** A text written over a file, or the file removed, by the app. */
  writeNow(path: string, value: Json): void {
    if (value === null && this.content(path) === null) return;
    this.interrupted = true;
    const before = this.snapshot();
    const old = this.files.get(path);
    const token = 100_000 + (this.k += 1);
    const next = value === null ? null : str(path === MANIFEST ? value : { ...value, t: token });
    const part: Part = { on: 'text', file: path, before: this.content(path), after: next, ...(old && old.c !== null ? { was: old.rev } : {}) };
    this.put(path, next);
    this.changed(path);
    if (kind(path) === 's') this.raiseHeirs(path);
    if (next === null) { this.visible = this.visible.filter((x) => x !== path); if (this.screen.m === path) this.screen.m = null; }
    const doomed = next === null && kind(path) === 's' ? this.runs.filter((r) => scenarioFile(r.slug, r.scen) === path) : [];
    this.hand('write', [part], before, doomed.map((r) => r.id));
    this.runs = this.runs.filter((r) => !doomed.includes(r));
    this.kept = this.kept.filter((x) => x.path !== path);
    this.kept.push({ path, token: next === null ? null : token });
    this.slot = null;
  }
  /** A public call of the history made now, whatever it is doing. */
  private call(answer: Promise<unknown>): void {
    this.interrupted = true;
    this.calls.push(answer.catch((error) => { if (!(error instanceof Injected)) throw error; }));
  }
  visitNow(): void { this.call(this.history.visit(this.screenCanvases())); }
  classicNow(path: string): void { this.call(this.history.classic([path])); }
  openNow(path: string, fresh: boolean): void { this.fresh ||= fresh; this.call(this.history.open(path, { fresh })); }
  closeNow(path: string): void { this.call(this.history.close(path)); }
  moveNow(way: 'undo' | 'redo'): void { this.walked = true; this.call(this.history[way]()); }
  failNow(canvas: Canvas): void {
    this.call(this.history.failed(canvas.id).then(() => assert.ok(!this.canvases.has(canvas.id), 'a modeler that failed is still there')));
  }
  leaveNow(canvas: Canvas): void {
    canvas.lossy = true;
    this.call(this.history.leaveWithLoss(canvas.id).then((left) => {
      if (left) this.kept = this.kept.filter((x) => x.path !== canvas.file);
    }).finally(() => { canvas.lossy = false; }));
  }
  /** The project is read again without waiting for anything. */
  rereadNow(): void {
    this.interrupted = true;
    this.kept = [];
    this.call(this.readDisk());
  }
  /** Until everything asked for is done. The screen shows nothing that is not there. */
  async quiet(): Promise<void> {
    while (this.calls.length) await Promise.all(this.calls.splice(0));
    if (!this.interrupted) return;
    if (this.content(this.screen.d) === null) this.screen.d = diagram(this.slugs()[0]!);
    if (this.screen.m && this.content(this.screen.m) === null) this.screen.m = null;
    this.visible = this.visible.filter((p) => this.content(p) !== null);
    if (this.typing && this.content(this.typing.path) === null) this.typing = null;
  }
  /** The files of the entry being undone or redone. */
  underWayFiles(): string[] { return this.underWay()?.parts.map((p) => p.file) ?? []; }
  /** The modelers a gesture can land on. */
  live(): Canvas[] { return [...this.canvases.values()].filter((c) => this.currentId(c.file) === c.id && this.files.get(c.file)!.c !== null); }

  private listen(): void {
    if (!this.fail.listening) return;
    this.fail.listening = false;
    this.expectFailed = true;
    this.lastSeen.clear();
    this.truth.clear(); // nothing is kept after it: what a version was before is not held to any more
    throw new Error('the listener threw');
  }

  /** The canvas of `path`, as the app gets it in either interface. */
  async open(path: string): Promise<Canvas> {
    // None when the file was removed while it was being opened.
    if (this.visited) return this.canvases.get((await this.history.open(path)) ?? -1)!;
    // In today's interface only what is on screen has a modeler.
    if (path !== this.screen.d && path !== this.screen.m) return undefined!;
    let id = this.today.get(path);
    if (id === undefined) this.today.set(path, (id = this.newCanvas(path, this.files.get(path)!.c!)));
    return this.canvases.get(id)!;
  }
  /** A text can take its place between the answer of the history and its use. */
  private isCurrent(canvas: Canvas | undefined): boolean { return canvas !== undefined && this.currentId(canvas.file) === canvas.id; }
  /** Before the first visit there is one modeler, and one for the map on screen. */
  private todayLeaves(path: string): void {
    const id = this.today.get(path);
    if (id === undefined) return;
    const canvas = this.canvases.get(id)!;
    if (this.files.get(path)!.c !== null) this.files.get(path)!.c = canvas.c;
    this.today.delete(path);
    this.canvases.delete(id);
  }

  // ---- a value being typed -----------------------------------------------------------------------
  async type(path: string, invalid = false): Promise<void> {
    if (!(await this.move())) return;
    if (!(await this.open(path))) return;
    this.typing = { path, value: 1000 + (this.k += 1), invalid };
  }
  settle(): boolean {
    const t = this.typing;
    if (t === null) return true;
    if (t.invalid) return false;
    this.typing = null;
    const canvas = this.canvases.get(this.currentId(t.path) ?? -1);
    if (canvas) this.commands(canvas, 1, t.value); // else its field went with the diagram
    return true;
  }
  /** What every move of the app does first. */
  private async move(): Promise<boolean> { return this.settle(); }

  // ---- changes, in both interfaces ---------------------------------------------------------------
  private snapshot(): Map<string, string | null> { return new Map([...this.files.keys()].map((p) => [p, this.content(p)])); }
  private hand(label: string, parts: Part[], before: Map<string, string | null>, gone: number[]): void {
    const last = this.history.back.at(-1)?.id ?? 0;
    for (const e of this.history.forward) this.mayBeQuiet.add(e.id);
    const under = this.underWay();
    if (under) this.mayBeQuiet.add(under.id); // done, it would be redone: a new change discards that
    this.handing = true;
    try { this.history.record(label, null, parts); } finally { this.handing = false; }
    const entry = this.history.back.at(-1);
    if (entry && entry.id > last) {
      this.checks.set(entry.id, { before, after: this.snapshot(), gone });
      this.hold(entry.id);
      this.offered.add(entry.id);
      if (this.walked) this.mayBeQuiet.add(entry.id); // recorded during the move, and taken back by it
      this.grew = true;
    }
  }
  /** Runs that just started to wait belong to this entry. */
  private hold(entry: number): void { for (const [run, id] of this.waiting) if (id === 0) this.waiting.set(run, entry); }
  private commands(canvas: Canvas, times: number, value?: number): void {
    const before = this.snapshot();
    const parts: Part[] = [];
    for (let k = 0; k < times; k += 1) {
      const c = read(canvas.c);
      const command = { before: c.ed, after: [...c.ed, value ?? (this.k += 1)] };
      canvas.st.length = canvas.i;
      canvas.st.push(command);
      canvas.i += 1;
      canvas.c = str({ ...c, ed: command.after });
      this.mapToFile(canvas);
      if (kind(canvas.file) === 'd') this.files.get(canvas.file)!.rev += 1;
      parts.push({ on: 'canvas', modeler: canvas.id });
    }
    this.hand('edit', parts, before, []);
  }
  /** One gesture; a paste may be several commands and is still one change. */
  async edit(path: string, times = 1): Promise<void> {
    if (!(await this.move())) return;
    const canvas = await this.open(path);
    if (this.isCurrent(canvas)) this.commands(canvas, times);
  }
  private async change(label: string, make: (tools: {
    write: (path: string, c: Json) => void; live: (path: string) => Canvas | undefined; inPlace: (path: string, changes: (c: Json) => [InPlace, InPlace]) => void;
  }) => void): Promise<boolean> {
    if (!(await this.move())) return false;
    const before = this.snapshot();
    const runsBefore = this.runs;
    const parts: Part[] = [];
    const reopen: string[] = [];
    const live = (path: string): Canvas | undefined => {
      const id = this.currentId(path);
      return id !== undefined && (this.studio || this.seenPath(path) || path === this.screen.d) ? this.canvases.get(id) : undefined;
    };
    const write = (path: string, value: Json): void => {
      const old = this.files.get(path);
      const next = value === null ? null : str(value);
      const part: Part = { on: 'text', file: path, before: this.content(path), after: next, ...(old && old.c !== null ? { was: old.rev } : {}) };
      const seen = isCanvas(path) && this.currentId(path) !== undefined && this.seenPath(path);
      if (next === null) this.visible = this.visible.filter((x) => x !== path);
      if (seen && next !== null) reopen.push(path);
      if (!this.visited) this.todayLeaves(path); // as today: the text takes the place of the modeler
      this.put(path, next);
      this.changed(path);
      if (kind(path) === 's') this.raiseHeirs(path);
      parts.push(part);
    };
    const inPlace = (path: string, changes: (c: Json) => [InPlace, InPlace]): void => {
      const canvas = live(path)!;
      const [forward, revert] = changes(read(canvas.c));
      this.applyTo(canvas, forward);
      this.files.get(path)!.rev += 1;
      parts.push({ on: 'in-place', modeler: canvas.id, changes: forward, revert });
    };
    make({ write, live, inPlace });
    const gone = runsBefore.filter((r) => !this.runs.includes(r)).map((r) => r.id);
    // The app drops the runs of a scenario that goes; with a history they wait with the entry.
    const doomed = parts.flatMap((p) => (p.on === 'text' && p.after === null && kind(p.file) === 's' ? [p.file] : []));
    const doomedRuns = this.runs.filter((r) => doomed.includes(scenarioFile(r.slug, r.scen)));
    gone.push(...doomedRuns.map((r) => r.id));
    this.hand(label, parts, before, gone);
    this.runs = this.runs.filter((r) => !doomedRuns.includes(r));
    if (this.ids.size) this.put(MANIFEST, str({ ...read(this.content(MANIFEST)), ids: [...this.ids] }));
    // The change is done whether or not it can be drawn.
    for (const path of reopen) { try { await this.open(path); } catch (error) { if (!(error instanceof Injected)) throw error; } }
    return true;
  }

  private references(token: number, back: boolean): (c: Json) => [InPlace, InPlace] {
    const list = (rf: number[]): InPlace => new Map([['rf', rf.map((id) => ({ relation: 'responsibility:R', id: String(id) }))]]);
    return (c) => [list(back ? c.rf.filter((x: number) => x !== token) : [...c.rf, token]), list(c.rf)];
  }
  private catalogText(): string { return str(this.paths('c').sort().map((p) => [p, this.content(p)])); }
  async catalog(ids: [string, 'put' | 'delete'][], slugs: string[], to?: string): Promise<void> {
    if (!(await this.move())) return;
    if (!this.v3) this.toV3();
    const token = (this.k += 1);
    const slot = { catalog: new Map(this.paths('c').map((p) => [p, this.content(p)])), processes: new Map<string, { was: string; token: number; rev: number }>(), after: '' };
    await this.change('catalog', ({ write, live, inPlace }) => {
      for (const [p, how] of ids) {
        const has = read(this.content(p));
        if (how === 'delete' && !has) continue;
        write(p, how === 'delete' ? null : { x: token, link: has ? has.link : this.ids.get(to ?? this.slugs()[token % this.slugs().length]!) });
      }
      for (const s of slugs) {
        if (!this.slugs().includes(s)) continue; // it went while the history waited
        const path = diagram(s);
        const was = this.content(path)!;
        if (live(path)) inPlace(path, this.references(token, false)); else write(path, { ...read(was), rf: [...read(was).rf, token] });
        slot.processes.set(path, { was, token, rev: this.rev(path) });
      }
    });
    slot.after = this.catalogText();
    this.slot = slot;
  }
  /** “Undo last catalog change” of Classic, as today: one level, refused when a closed process was edited since. */
  async undoLastCatalog(): Promise<void> {
    if (!this.slot || !(await this.move())) return;
    const slot = this.slot;
    const onScreen = this.screen.d;
    assert.equal(this.catalogText(), slot.after, '“Undo last catalog change” would undo something else');
    for (const [p, x] of slot.processes) if (p !== onScreen && this.content(p) !== null && this.rev(p) !== x.rev) return;
    await this.change('undo catalog', ({ write, live, inPlace }) => {
      for (const p of new Set([...slot.catalog.keys(), ...this.paths('c')])) {
        const was = slot.catalog.get(p) ?? null;
        if (was !== this.content(p)) write(p, read(was));
      }
      for (const [p, x] of slot.processes) {
        if (this.content(p) === null) continue;
        if (p === onScreen && live(p)) inPlace(p, this.references(x.token, true)); else write(p, read(x.was));
      }
    });
    this.slot = null;
  }
  async deleteProcess(slug: string): Promise<void> {
    if (this.slugs().length < 2 || !this.slugs().includes(slug)) return;
    const was = this.screen.d;
    const id = this.ids.get(slug) ?? 'none';
    const done = await this.change('delete process', ({ write }) => {
      const m = read(this.content(MANIFEST));
      m.order = m.order.filter((s: string) => s !== slug);
      delete m.names[slug];
      m.ids = [...this.ids];
      write(MANIFEST, m);
      write(diagram(slug), null);
      for (const p of this.scenarios(slug)) write(p, null);
      for (const p of this.paths('m')) write(p, { ...read(this.content(p)), gone: [...read(this.content(p)).gone, slug] });
      for (const p of this.paths('c')) if (read(this.content(p)).link === id) write(p, { ...read(this.content(p)), link: null });
      if (this.screen.d === diagram(slug)) this.screen.d = diagram(m.order[0]);
    });
    if (!done) return;
    if (this.slot) {
      for (const [p, c] of this.slot.catalog) if (c !== null && read(c).link === id) this.slot.catalog.set(p, str({ ...read(c), link: null }));
      this.slot.after = this.catalogText();
    }
    if (!this.studio && this.screen.d !== was) await this.openFresh(this.screen.d);
  }
  async createProcess(): Promise<void> {
    const slug = `P${(this.k += 1)}`;
    await this.change('create process', ({ write }) => {
      const m = read(this.content(MANIFEST));
      m.order.push(slug);
      m.names[slug] = slug;
      if (this.v3) this.give(slug);
      m.ids = [...this.ids];
      write(MANIFEST, m);
      write(diagram(slug), { ed: [this.k], rf: [] });
      write(scenarioFile(slug, 'as-is'), { x: 0 });
    });
  }
  /** Only Studio has it. */
  async renameProject(): Promise<void> {
    await this.change('rename project', ({ write }) => write(MANIFEST, { ...read(this.content(MANIFEST)), ids: [...this.ids], title: `N${(this.k += 1)}` }));
  }
  async renameProcess(slug: string): Promise<void> {
    await this.change('rename process', ({ write }) => {
      const m = read(this.content(MANIFEST));
      m.names[slug] = `N${(this.k += 1)}`;
      m.order.reverse();
      m.ids = [...this.ids];
      write(MANIFEST, m);
    });
  }
  async renameMap(path: string): Promise<void> {
    await this.change('rename map', ({ write, live, inPlace }) => {
      const name = `N${(this.k += 1)}`;
      if (live(path)) inPlace(path, (c) => [{ name }, { name: c.name }]); else write(path, { ...read(this.content(path)), name });
    });
  }
  async toggleMap(): Promise<void> {
    const p = mapFile(2);
    if (this.content(p) === null) await this.change('create map', ({ write }) => write(p, { ed: [], name: 'two', gone: [] }));
    else if (await this.change('delete map', ({ write }) => write(p, null))) { if (this.screen.m === p) this.screen.m = null; }
  }
  /** as-is ← to-be ← best: each inherits from the one before. */
  async scenario(slug: string, how: 'edit' | 'base' | 'child' | 'to-be' | 'best'): Promise<void> {
    const [name, base] = ({ edit: ['as-is'], base: ['as-is'], child: ['to-be', 'as-is'], 'to-be': ['to-be', 'as-is'], best: ['best', 'to-be'] } as const)[how];
    const p = scenarioFile(slug, name);
    if (!this.slugs().includes(slug)) return;
    const gone = how !== 'edit' && how !== 'child' && this.content(p) !== null;
    await this.change(`scenario ${name}`, ({ write }) => write(p, gone ? null : { x: (this.k += 1), ...(base ? { base } : {}) }));
  }
  /** What a run used: the scenario with those it inherits from. */
  private resolved(path: string): (string | null)[] {
    const all: (string | null)[] = [];
    for (let p: string | null = path; p; ) { const c: string | null = this.content(p); all.push(c); const base: string | undefined = c ? read(c).base : undefined; p = base ? scenarioFile(slugOf(path), base) : null; }
    return all;
  }
  async run(slug: string, k = 0): Promise<void> {
    if (!(await this.move())) return;
    const all = this.scenarios(slug);
    const s = all[k % all.length];
    if (!s) return;
    this.runs = [...this.runs, { id: (this.k += 1), slug, scen: nameOf(s), mrev: this.rev(diagram(slug)), srev: this.rev(s), of: str([this.content(diagram(slug)), this.resolved(s)]) }];
  }

  // ---- windows, saving, failures -----------------------------------------------------------------
  private screenCanvases(): [number, string][] {
    return [this.screen.d, this.screen.m].flatMap((p): [number, string][] => { const id = p === null ? undefined : this.currentId(p); return id === undefined ? [] : [[id, p!]]; });
  }
  async toStudio(): Promise<void> {
    if (this.studio) return;
    for (const p of [this.screen.d, this.screen.m]) if (p) await this.open(p);
    const screen = this.screenCanvases();
    if (this.o.visits !== false && !(await this.history.visit(screen))) return;
    assert.equal(this.typing, null, 'crossed with a value still being typed');
    this.visited ||= this.o.visits !== false;
    this.today.clear();
    this.studio = true;
    this.visible = [this.screen.m ?? this.screen.d];
  }
  /** Classic shows what Studio had in front; leaving and coming back to the same place is not leaving it. */
  async toClassic(front?: string): Promise<void> {
    if (!this.studio) return;
    const was = { screen: { ...this.screen }, visible: this.visible };
    this.studio = false;
    if (this.content(this.screen.d) === null) this.screen.d = diagram(this.slugs()[0]!);
    if (this.screen.m && this.content(this.screen.m) === null) this.screen.m = null;
    // A tab of what is not there any more is closed.
    const place = [front, ...this.visible, this.screen.m, this.screen.d].find((p): p is string => typeof p === 'string' && this.content(p) !== null)!;
    if (kind(place) === 'm') this.screen.m = place; else this.screen = { d: place, m: null };
    this.visible = [];
    let crossed: boolean;
    try { crossed = await this.history.classic([this.screen.d, ...(this.screen.m ? [this.screen.m] : [])]); }
    catch (error) { Object.assign(this, was, { studio: true }); throw error; }
    if (crossed) assert.equal(this.typing, null, 'crossed with a value still being typed');
    else Object.assign(this, was, { studio: true });
  }
  async show(path: string): Promise<void> {
    if (!(await this.move()) || this.content(path) === null) return;
    this.visible = [path, ...this.visible.filter((x) => x !== path)].slice(0, 2);
    await this.open(path);
  }
  async hide(path: string): Promise<void> {
    if (!(await this.move())) return;
    this.visible = this.visible.filter((x) => x !== path);
    await this.history.close(path);
  }
  private async openFresh(path: string): Promise<void> {
    if (this.visited) await this.history.open(path, { fresh: true });
    else { this.todayLeaves(path); await this.open(path); }
  }
  /** Another diagram or map in Classic: a new canvas with an empty ⌘Z, as today. */
  async classicOpen(path: string): Promise<void> {
    if (this.studio) return; // the crossing did not happen
    if (!(await this.move()) || this.content(path) === null) return;
    const old: string[] = [];
    if (kind(path) === 'd') {
      if (this.screen.m) old.push(this.screen.m);
      this.screen.m = null;
      if (this.screen.d !== path) { old.push(this.screen.d); this.screen.d = path; }
      else path = '';
    } else {
      if (this.screen.m === path) return;
      if (this.screen.m) old.push(this.screen.m);
      this.screen.m = path;
    }
    for (const p of old) if (this.visited) await this.history.close(p); else this.todayLeaves(p);
    if (path) await this.openFresh(path);
  }
  async classicUndo(): Promise<void> {
    if (!(await this.move())) return;
    const path = this.screen.m ?? this.screen.d;
    const canvas = await this.open(path);
    if (!this.isCurrent(canvas) || canvas.i === 0) return;
    canvas.c = str({ ...read(canvas.c), ed: canvas.st[(canvas.i -= 1)]!.before });
    this.mapToFile(canvas);
    if (kind(path) === 'd') this.files.get(path)!.rev += 1;
    this.history.classicUndid(canvas.id);
  }
  async classicRedo(): Promise<void> {
    if (!(await this.move())) return;
    const path = this.screen.m ?? this.screen.d;
    const canvas = await this.open(path);
    if (!this.isCurrent(canvas) || canvas.i >= canvas.st.length) return;
    const before = this.snapshot();
    canvas.c = str({ ...read(canvas.c), ed: canvas.st[canvas.i++]!.after });
    this.mapToFile(canvas);
    if (kind(path) === 'd') this.files.get(path)!.rev += 1;
    this.hand('redo', [{ on: 'canvas', modeler: canvas.id }], before, []);
  }
  /** The project as saved. The ids version 3 gives are not content. */
  private allText(): string { return str([...this.snapshot()].filter(([, c]) => c !== null).map(([p, c]) => [p, p === MANIFEST ? withoutIds(c!) : c]).sort(([a], [b]) => (a! < b! ? -1 : 1))); }
  private runIds(): string { return str(this.runs.map((r) => r.id).sort()); }
  /** `dirty` of App.tsx: revisions of diagrams and scenarios, runs; the text of catalog and maps; and what only
   *  Studio can change. It is the app's, not the history's. */
  private token(): string {
    const m = peek(this.content(MANIFEST)!);
    const one = m.order.length === 1;
    const bySlug = new Map<string, string[]>(m.order.map((s: string) => [s, []]));
    for (const p of this.paths('s')) bySlug.get(slugOf(p))?.push(p);
    for (const list of bySlug.values()) list.sort();
    return str([m.order.map((s: string) => [...(one ? [] : [s, m.names[s]]), this.rev(diagram(s)), bySlug.get(s)!.filter((p) => this.rev(p) > 1).map((p) => [p, this.rev(p)]), this.runs.filter((r) => r.slug === s).map((r) => r.id)]),
      this.o.dirtyWithoutStudio ? null : [m.title, m.order, m.names, [...bySlug.values()]],
      [...this.paths('c'), ...this.paths('m')].sort().map((p) => [p, this.rev(p), this.content(p)])]);
  }
  private position(): number { return this.history.back.at(-1)?.id ?? 0; }
  get dirty(): boolean { return this.typing !== null || (this.o.dirtyByPosition ? this.position() !== this.savedAt : this.token() !== this.savedToken); }
  private writeDisk(): void {
    for (const p of this.paths('m')) {
      const c = this.content(p)!;
      if (this.savedMaps.size && this.savedMaps.get(p) !== c) this.files.get(p)!.rev += 1;
    }
    this.savedMaps = new Map(this.paths('m').map((p) => [p, this.content(p)!]));
    this.saved = this.allText();
    this.savedRuns = this.runIds();
    this.savedToken = this.token();
    this.savedAt = this.position();
    const files = new Map([...this.files].map(([p, f]) => [p, { c: this.content(p), rev: f.rev }]));
    this.disk = { files, runs: [...this.runs], v3: this.v3, ids: new Map(this.ids) };
  }
  /** Save: every modeler is exported. One that would lose something stays, with its version. */
  async save(): Promise<void> {
    if (!(await this.move())) return;
    for (const canvas of this.canvases.values()) {
      if (kind(canvas.file) === 'd' && this.currentId(canvas.file) === canvas.id && this.content(canvas.file) !== null && !canvas.lossy) this.files.get(canvas.file)!.c = canvas.c;
    }
    const entries = str([...this.history.back, ...this.history.forward].map((e) => e.id));
    this.writeDisk();
    assert.equal(str([...this.history.back, ...this.history.forward].map((e) => e.id)), entries, 'Save touched the history');
  }
  /** Reload after a change on disk, or a recovered copy: another project, so nothing to undo. */
  async reload(): Promise<void> {
    await this.readDisk();
    await this.open(this.screen.d);
  }
  /** What was read takes the place of everything, and the history is told, all at once. */
  private readDisk(): Promise<void> {
    this.typing = null;
    this.files.clear();
    for (const [p, f] of this.disk.files) this.files.set(p, { ...f });
    this.rereads += 1; // nothing exported before is right
    Object.assign(this, { runs: [...this.disk.runs], v3: this.disk.v3, ids: new Map(this.disk.ids), slot: null });
    this.waiting.clear();
    const done = this.history.reread();
    if (!this.visited) { this.today.clear(); this.canvases.clear(); }
    assert.equal(this.canvases.size, 0, 'a modeler of the project of before is still there');
    this.truth.clear(); this.lastSeen.clear(); this.high.clear(); this.deleted.clear(); this.idSeen.clear(); this.known.clear();
    this.savedToken = this.token();
    this.savedAt = 0;
    this.screen = { d: diagram(this.slugs()[0]!), m: null };
    this.visible = this.studio ? [this.screen.d] : [];
    return done;
  }
  /** A modeler fails in the middle of a command; with `lost` it cannot export either. */
  async lose(path: string, lost = false): Promise<void> {
    if (!this.visited || !(await this.move())) return;
    const id = this.currentId(path);
    if (id === undefined) return;
    this.fail.recover = lost;
    await this.history.failed(id);
    this.fail.recover = false;
    assert.ok(!this.canvases.has(id), 'the failed modeler is still there');
    if (lost && !this.interrupted) assert.ok(this.said.some((n) => n.reason === 'work-lost' && n.file === path), 'lost work was not said');
  }
  /** An export that would lose something is accepted: on leaving it is a change. */
  async leaveWithLoss(path: string): Promise<void> {
    if (!this.visited || !(await this.move())) return;
    const id = this.currentId(path);
    if (id === undefined) return;
    this.canvases.get(id)!.lossy = true;
    const version = this.history.version(path);
    if (!(await this.history.leaveWithLoss(id))) {
      assert.ok(this.interrupted, 'an accepted loss was not taken, with nothing done meanwhile');
      const canvas = this.canvases.get(id);
      if (canvas) canvas.lossy = false;
      return;
    }
    assert.ok(this.history.version(path) > version, 'an accepted loss kept the version');
    assert.ok(!this.canvases.has(id), 'the modeler with the loss is still there');
  }

  // ---- Studio's Undo and Redo --------------------------------------------------------------------
  async undo(): Promise<void> { await this.walk('undo'); }
  async redo(): Promise<void> { await this.walk('redo'); }
  private async walk(way: 'undo' | 'redo'): Promise<void> {
    this.walked = true;
    const around = this.snapshot();
    const revs = new Map([...this.files].map(([p, f]) => [p, f.rev]));
    const invalid = this.typing?.invalid === true;
    const written = this.typing !== null; // a typed value is written first: `around` is of before it
    const entries = str([...this.history.back, ...this.history.forward].map((e) => e.id));
    const injected = { ...this.fail };
    const moved = await this.history[way]();
    if (invalid && this.typing) { // unless the project was read again, and its field went
      assert.deepEqual(moved, { entry: null, why: 'value' }, 'a value that is not valid did not stop the move');
      if (this.interrupted) return;
      assert.equal(str([...this.history.back, ...this.history.forward].map((e) => e.id)), entries, 'a move that did not happen changed the history');
      assert.deepEqual(this.snapshot(), around, 'a move that did not happen changed the project');
      return;
    }
    assert.equal(this.typing, null, 'moved with a value still being typed');
    if (!moved.entry) {
      if (moved.why === 'failed') assert.ok(injected.command || injected.write || injected.call || this.interrupted, `${way} failed by itself`);
      // Put back as it was, but for a diagram whose work was lost with its modeler.
      if (!injected.recover && !injected.call && !written && !this.interrupted) for (const [p, c] of around) if (moved.why === 'failed' && p !== MANIFEST && !this.said.slice(this.heard).some((n) => n.reason === 'work-lost' && n.file === p)) assert.equal(this.content(p), c, `a failed ${way} left ${p} changed`);
      return;
    }
    if (this.interrupted) return; // what was done meanwhile moved files too
    const entry = moved.entry;
    const check = this.checks.get(entry.id)!;
    const touched = new Set(entry.parts.map((p) => p.file));
    const sides = way === 'undo' ? check.before : check.after;
    for (const [p] of this.files) {
      const want = touched.has(p) ? sides.get(p) ?? null : around.get(p) ?? null;
      if (p === MANIFEST && want !== null) assert.equal(str({ ...read(this.content(p)), ids: 0 }), str({ ...read(want), ids: 0 }), `${way} left ${p} wrong`);
      else assert.equal(this.content(p), want, `${way} left ${p} wrong`);
    }
    for (const p of touched) if (['d', 's'].includes(kind(p)) && this.files.get(p)!.c !== null) assert.ok(this.files.get(p)!.rev > (revs.get(p) ?? 0), `the revision of ${p} did not rise`);
    if (way === 'undo') for (const r of check.gone) if (!this.runs.some((x) => x.id === r)) assert.fail('a run was lost');
    if (entry.parts.some((p) => p.file === MANIFEST || kind(p.file) === 'c')) assert.equal(this.slot, null, '“Undo last catalog change” was not emptied');
  }

  // ---- always true -------------------------------------------------------------------------------
  /** What the oracle weighs: every text that is kept and every run that waits, equal ones once. */
  weight(): number {
    const once = new Set<string>();
    for (const e of [...this.history.back, ...this.history.forward]) {
      for (const p of e.parts) {
        if (p.on === 'text') { if (p.before !== null) once.add(p.before); if (p.after !== null) once.add(p.after); }
        if (p.on === 'in-place') for (const c of [p.changes, p.revert]) once.add(str(c instanceof Map ? [...c] : c));
      }
    }
    const held = new Set([...this.history.back, ...this.history.forward].map((e) => e.id));
    for (const [run, id] of this.waiting) if (held.has(id)) once.add(run);
    let n = 0;
    for (const t of once) n += 2 * t.length;
    return n;
  }
  /** `before`: what was offered and could be redone before the step. */
  check(forwardBefore: readonly HistoryEntry[] = [], moves = false): void {
    assert.deepEqual(this.wrong, []);
    assert.equal(this.underWay(), null, 'an entry was left under way');
    for (const id of this.threw) assert.ok(!this.canvases.has(id), 'a modeler that threw in a command is still there');
    this.threw.clear();
    moves ||= this.walked;
    // Nothing done while the history waited is lost, unless the step itself takes changes back.
    if (!moves) {
      for (const { path, token } of this.kept) {
        const c = this.content(path);
        if (token === null) assert.equal(c, null, `${path} was removed while the history waited, and is back`);
        else assert.ok(c !== null && c.includes(String(token)), `what was done to ${path} while the history waited is gone`);
      }
    }
    this.kept = [];
    const history = this.history;
    const entries = [...history.back, ...history.forward];
    // Runs taken by a scenario that went and then dropped with its entry.
    if (this.visited) {
      for (const [path] of this.files) {
        const c = this.content(path);
        const version = history.version(path);
        const last = this.lastSeen.get(path);
        if (last && last.v === version && last.c === c) continue;
        this.lastSeen.set(path, { v: version, c });
        const key = `${path}@${version}`;
        const value = c === null ? 'null' : path === MANIFEST ? withoutIds(c) : c;
        const has = this.truth.get(key);
        if (has === undefined) this.truth.set(key, value); else assert.equal(value, has, `one version, two contents: ${path}`);
        const id = isCanvas(path) ? history.current(path) : undefined;
        if (id !== undefined && c !== null) assert.equal(history.modelerVersion(id), history.version(path), `${path}: the current modeler is at another version`);
      }
      for (const canvas of this.canvases.values()) {
        const v = history.modelerVersion(canvas.id);
        assert.ok(v !== undefined, 'a modeler the history forgot');
        const has = this.truth.get(`${canvas.file}@${v}`);
        if (has === undefined) this.truth.set(`${canvas.file}@${v}`, canvas.c); else assert.equal(canvas.c, has, `one version, two contents in a modeler of ${canvas.file}`);
      }
    }
    if (!this.dirty && !this.revisionsLost) {
      assert.equal(this.allText(), this.saved, 'shown as saved, and it is not');
      assert.equal(this.runIds(), this.savedRuns, 'shown as saved, with runs that are not');
    }
    for (const r of this.revisionsLost ? [] : this.runs) {
      const d = this.files.get(diagram(r.slug));
      const s = this.files.get(scenarioFile(r.slug, r.scen));
      if (d?.rev === r.mrev && s?.rev === r.srev && d.c !== null && s.c !== null) assert.equal(str([this.content(diagram(r.slug)), this.resolved(scenarioFile(r.slug, r.scen))]), r.of, 'a run shown as up to date for another content');
    }
    assert.ok(entries.length <= this.o.entries, 'too many entries');
    assert.ok(entries.length <= 1 || this.weight() <= this.o.bytes, 'too many bytes');
    assert.ok(this.canvases.size <= this.o.modelers + 4, `too many modelers: ${this.canvases.size}`);
    if (!this.visited) {
      assert.equal(entries.length, 0, 'a history before the first visit');
      assert.ok(this.canvases.size <= 2, 'more modelers than today');
    } else {
      // No revision ever goes back, and a new file with a name used before is above any it had.
      for (const [p, f] of this.files) {
        const high = this.high.get(p);
        if (f.c === null) continue;
        if (high !== undefined) assert.ok(f.rev >= high + (this.deleted.has(p) ? 1 : 0), `the revision of ${p} went back`);
        this.high.set(p, f.rev);
        this.deleted.delete(p);
      }
      for (const p of this.high.keys()) if (this.files.get(p)!.c === null) this.deleted.add(p);
    }
    // Every process keeps the first id it had, and every link finds its process.
    if (this.v3) {
      for (const s of this.slugs()) {
        const id = this.ids.get(s);
        assert.ok(id, `${s} has no id`);
        if (!this.idSeen.has(s)) this.idSeen.set(s, id);
        if (!this.idsLost) assert.equal(id, this.idSeen.get(s), 'a process has another id');
      }
    }
    const processes = new Set(this.slugs().map((s) => this.ids.get(s)));
    
    if (!this.idsLost) for (const p of this.paths('c')) { const to = peek(this.content(p)!).link; assert.ok(to === null || processes.has(to), 'a link to a process that is not there'); }
    // In Studio the one that waited at this version is shown, not another one imported.
    if (this.studio && !this.fresh) {
      for (const [path] of this.files) {
        const id = isCanvas(path) ? history.current(path) : undefined;
        if (id === undefined || this.known.has(id)) continue;
        assert.ok(![...this.canvases.values()].some((c) => c.file === path && c.id !== id && this.known.has(c.id) && history.modelerVersion(c.id) === history.version(path)), `${path}: imported again with one waiting`);
      }
    }
    this.fresh = false;
    this.known = new Set(this.canvases.keys());
    this.countLosses(entries, forwardBefore);
  }
  /** Entries that went, counted from outside. Only what could be redone goes without a word, and only for a new change. */
  private countLosses(entries: readonly HistoryEntry[], forwardBefore: readonly HistoryEntry[]): void {
    const now = new Set(entries.map((e) => e.id));
    const lost = [...this.offered].filter((id) => !now.has(id));
    // Entry ids are never used again, so what was offered and is not now has left for good.
    for (const e of entries) this.offered.add(e.id);
    const said = this.said.slice(this.heard).reduce((n, x) => n + (x.reason === 'work-lost' ? 0 : x.undo + x.redo), 0);
    const wasRedo = new Set([...forwardBefore.map((e) => e.id), ...this.mayBeQuiet]);
    this.mayBeQuiet.clear();
    const quiet = this.grew ? lost.filter((id) => wasRedo.has(id)).length : 0;
    assert.ok(said >= lost.length - quiet && said <= lost.length, `${lost.length} entries left (${quiet} of them may be quiet) and ${said} were said`);
    for (const id of lost) this.offered.delete(id);
    this.counted += said;
    assert.equal([...this.history.lost().values()].reduce((a, b) => a + b, 0), this.counted, 'lost() is not what left');
    for (const notice of this.said.slice(this.heard)) {
      if (notice.reason === 'history-failed') assert.ok(this.expectFailed || (this.walked && this.interrupted), 'the history failed by itself');
    }
    this.heard = this.said.length;
    this.grew = false;
    this.expectFailed = false;
    this.interrupted = false;
    this.walked = false;
  }
}
