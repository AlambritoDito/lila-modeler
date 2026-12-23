// One history for the project (#1086; design 4.8 "Undo"): entries, versions, shared texts, limits,
// what leaves and why, and the runs that wait. No React, no bpmn-js and no words; the outside is
// behind `Port`.
//
// The rule that makes it exact: every file has a version, one version is always one content, and a
// part is undone only when its file, and the modeler it names, are at the version the part left
// them at; redone only when they are at the one it started from. What no longer meets it leaves,
// and with it every entry beyond it.
//
// `record` is synchronous: a gesture on a canvas cannot wait. Everything that may import or export
// waits in one line, in the order it was asked for.
//
// Classic never waits for that line, so `record`, `classicUndid` and `reread` can arrive during any
// wait on the port. They act on the books at once, whatever job is under way, and two rules hold the rest:
// - What was read before an `await` holds only if `watch` says so after it: the version of the file,
//   and which is its modeler, are the same. Otherwise it is read again, or nothing is done. What a
//   caller listed is looked up again when its job runs.
// - Every job ends in `ended`, however it went: what could not be trusted is given up and said, the
//   modelers that threw are recovered, and the limits hold.
//
// A port that throws: a command of a modeler means that the modeler failed; a call that only draws
// or tells is passed over; any other, before anything was written, leaves the history as it was.
// After a write, the rest of the entry is still put back, so that the project is not left halfway,
// and then the history is emptied and says so.
import { HISTORY_LIMITS, type Change, type HistoryEntry, type InPlace, type ProjectFile, type Ref, type Version } from '../contracts';
import type { Moved, Notice, Part, Port, Reason } from './port';

export type Limits = { readonly [K in keyof typeof HISTORY_LIMITS]: number };
type Way = 'undo' | 'redo';
interface Modeler { readonly file: ProjectFile; version: Version; lossy?: Version }

/** Something was half put back, or changed under a command: there is no putting back what was done. */
class Broken extends Error {}

const MANIFEST = 'lila-project.json';
/** What “Undo last catalog change” of Classic holds: moving any of it in Studio empties that command. */
const inCatalog = (file: ProjectFile): boolean => file === MANIFEST || file.startsWith('catalog/') || file.startsWith('records/');
/** A change in place as text, to count it; `ReferenceChanges` is a Map. */
const inPlaceText = (c: InPlace): string => JSON.stringify(c instanceof Map ? [...c] : c);

/** Equal texts are held once and counted once, at 2 bytes per character. */
class Texts {
  private readonly held = new Map<string, { readonly text: string; uses: number }>();
  bytes = 0;
  hold(text: string): string {
    const has = this.held.get(text);
    if (has) { has.uses += 1; return has.text; }
    this.held.set(text, { text, uses: 1 });
    this.bytes += text.length * 2;
    return text;
  }
  clear(): void { this.held.clear(); this.bytes = 0; }
  release(text: string): void {
    const has = this.held.get(text);
    if (has && --has.uses === 0) { this.held.delete(text); this.bytes -= text.length * 2; }
  }
}

export class History {
  /** Oldest first: the last one is what Undo takes back. */
  private past: HistoryEntry[] = [];
  /** Furthest first: the last one is what Redo does again. */
  private future: HistoryEntry[] = [];
  /** The entry being undone or redone, in neither list. Whoever empties the history takes it too. */
  private moving: HistoryEntry | null = null;
  private way: Way = 'undo';
  private readonly waiting = new Map<number, Map<ProjectFile, readonly string[]>>();
  private readonly texts = new Texts();
  private readonly versions = new Map<ProjectFile, Version>();
  private base: Version = 0; // of every file not in `versions`: a new one each time everything goes
  private readonly modelers = new Map<number, Modeler>();
  private readonly currents = new Map<ProjectFile, number>();
  /** What Classic had on screen: it waits while Studio is open. */
  private pins = new Set<number>();
  private readonly revisions = new Map<ProjectFile, number>();
  private readonly ids = new Map<string, string>();
  private readonly gone = new Map<Reason, number>();
  private readonly ends: Record<Way, Reason | null> = { undo: null, redo: null };
  private line: Promise<unknown> = Promise.resolve();
  private last = 0;
  // What a job leaves for its end.
  private broken = false; // nothing offered can be trusted
  private readonly threw = new Set<number>(); // modelers that threw in a command
  private visited = false;

  constructor(private readonly port: Port, private readonly limits: Limits = HISTORY_LIMITS) {}

  // ---- what is offered ---------------------------------------------------------------------------
  get back(): readonly HistoryEntry[] { return this.past; }
  get forward(): readonly HistoryEntry[] { return this.future; }
  /** Why there is nothing further that way; `null` when nothing was forgotten there. */
  end(way: Way): Reason | null { return this.ends[way]; }
  /** Entries that left in this session, by reason. */
  lost(): ReadonlyMap<Reason, number> { return new Map(this.gone); }
  /** Every file an entry names, to undo or to redo: none of its attachments is purged (#913). */
  namedFiles(): ReadonlySet<ProjectFile> {
    return new Set(this.entries().flatMap((e) => e.parts.map((p) => p.file)));
  }
  version(file: ProjectFile): Version { return this.versions.get(file) ?? this.base; }
  modelerVersion(modeler: number): Version | undefined { return this.modelers.get(modeler)?.version; }
  /** The modeler of `file` now: where a change in place goes, never one set aside. */
  current(file: ProjectFile): number | undefined { return this.currents.get(file); }
  /** Saving, crossing and opening another file wait here, so no change is found half done. */
  settled(): Promise<void> { return this.line.then(() => undefined); }

  // ---- crossing ----------------------------------------------------------------------------------
  /**
   * Studio is being opened; `screen` is what Classic shows, and waits whole until it is back. The
   * first visit starts the history, before which nothing is kept, and takes in the modelers the app
   * made; from then on they come from `open`, and only the files listed count. False: a value being
   * typed is not valid, and the move does not happen.
   */
  visit(screen: Iterable<readonly [number, ProjectFile]>): Promise<boolean> {
    const listed = [...screen].map(([modeler, file]) => ({ modeler, file, still: this.watch(file) }));
    return this.inLine(async () => {
      if (!(await this.port.settle())) return false;
      if (!this.visited) {
        this.visited = true;
        for (const { modeler, file, still } of listed) {
          if (!still()) continue; // a text took its place since it was listed: that one is opened
          this.modelers.set(modeler, { file, version: this.version(file) });
          this.currents.set(file, modeler);
        }
      }
      this.pins.clear();
      // One that cannot be opened does not stop the crossing: the app says it when it shows it.
      for (const { file } of listed) { const id = await this.openNow(file).catch(() => null); if (id !== null) this.pins.add(id); }
      return true;
    });
  }

  /**
   * Back in Classic, which shows `files`: what nobody needs goes. A diagram keeps the modeler
   * Studio had, its ⌘Z included; for one that Classic did not have on screen before, which to
   * Classic is changing diagram, the caller asks for `open(file, { fresh: true })` afterwards.
   */
  classic(files: Iterable<ProjectFile>): Promise<boolean> {
    return this.inLine(async () => {
      if (!(await this.port.settle())) return false;
      const shown = new Set<number>();
      for (const file of files) { const id = await this.openNow(file); if (id !== null) shown.add(id); }
      this.pins.clear(); // only now: if one could not be opened, the crossing did not happen
      this.sweep();
      for (const id of [...this.modelers.keys()]) if (!shown.has(id) && this.idle(id)) await this.closeNow(id);
      return true;
    });
  }

  // ---- modelers ----------------------------------------------------------------------------------
  /**
   * The modeler of `file`, to show it: the one it has, one set aside at this version or, with room
   * made, a new one. `fresh`: a new one with an empty ⌘Z, as Classic opens a diagram.
   */
  open(file: ProjectFile, how: { readonly fresh?: boolean } = {}): Promise<number | null> {
    return this.inLine(() => this.openNow(file, how.fresh));
  }

  /** `file` is left: its diagram goes to its text, and its modeler goes unless something needs it. */
  close(file: ProjectFile): Promise<void> {
    return this.inLine(async () => {
      const id = this.currents.get(file);
      if (id !== undefined) await this.closeNow(id);
    });
  }

  /**
   * The person accepted the loss of an export on leaving: the text takes the place of the modeler,
   * so it is a change. On Save, an export or the recovery copy this is not called. False: nothing
   * was done, because the modeler is not the current one or something changed while it was being
   * exported; the question is asked again.
   */
  leaveWithLoss(modeler: number): Promise<boolean> {
    return this.inLine(async () => {
      const m = this.modelers.get(modeler);
      if (!m || this.currents.get(m.file) !== modeler) return false;
      const still = this.watch(m.file);
      const { text } = await this.port.export(modeler);
      if (!still()) return false;
      const shown = this.shown(modeler);
      this.port.write(m.file, text);
      this.destroy(modeler);
      this.newVersion(m.file);
      this.attempt(() => this.raise(m.file));
      this.prune('export-loss');
      if (shown) await this.openNow(m.file).catch(() => null);
      return true;
    });
  }

  /** A modeler threw in the middle of a command. */
  failed(modeler: number): Promise<void> {
    return this.inLine(() => this.failedNow(modeler));
  }

  // ---- changes -----------------------------------------------------------------------------------
  /**
   * A change already made, in either interface: a new entry, and what could be redone is discarded.
   * It comes after the change and never throws: if it fails, the history is emptied and says so.
   */
  record(label: string, at: Ref | null, parts: readonly Part[]): void {
    if (!this.visited) {
      // Nothing is kept, but a modeler already listed for the first visit is not that of its file any more.
      for (const part of parts) if (part.on === 'text') this.newVersion(part.file);
      return;
    }
    if (parts.length === 0) return;
    try {
      this.learnIds();
      const runs = new Map<ProjectFile, readonly string[]>();
      const changes = parts.map((part) => this.take(part, runs));
      this.discardRedo();
      const entry: HistoryEntry = { id: (this.last += 1), label, at, parts: changes };
      this.past.push(entry);
      if (runs.size) this.waiting.set(entry.id, runs);
      // Only now that the entry is in: it may name a modeler that its own text set aside.
      this.sweep();
      this.limit();
    } catch {
      // The texts did take the place of their modelers, recorded or not.
      for (const part of parts) if (part.on === 'text') this.currents.delete(part.file);
      this.empty('history-failed');
    }
  }

  /**
   * ⌘Z of Classic took back the last command of that modeler. If it is the whole last entry the
   * position moves back; in any other case the diagram takes a new version, never the earlier one.
   * A redo of Classic is recorded as a new change. During an undo or a redo of Studio the order of
   * what is offered is not taken apart again: that move is finished, and then everything goes.
   */
  classicUndid(modeler: number): void {
    const m = this.modelers.get(modeler);
    if (!this.visited || !m) return;
    try {
      this.note(m.file);
      const entry = this.past[this.past.length - 1];
      const part = entry?.parts.length === 1 ? entry.parts[0] : undefined;
      if (this.moving) this.broken = true;
      if (!this.moving && entry && part?.on === 'canvas' && part.modeler === modeler && part.to === m.version) {
        this.setVersion(m.file, part.from, modeler);
        this.past.pop();
        this.future.push(entry);
      } else {
        this.newVersion(m.file, modeler);
        this.prune('classic-undo');
      }
    } catch {
      this.empty('history-failed');
    }
  }

  /**
   * The project was read again, or another file was opened (`say` false): nothing to undo. It is
   * called right after the new texts are in the project, and takes effect at once: a job under way
   * finds its modelers gone and writes nothing over what was read. Resolves when that job is over.
   */
  reread(say = true): Promise<void> {
    this.empty(say ? 'reread' : null);
    this.ends.redo = null;
    for (const id of [...this.modelers.keys()]) this.destroy(id);
    this.pins.clear();
    this.revisions.clear();
    this.ids.clear();
    return this.settled();
  }

  undo(): Promise<Moved> { return this.inLine(() => this.move('undo')); }
  redo(): Promise<Moved> { return this.inLine(() => this.move('redo')); }

  // ---- inside ------------------------------------------------------------------------------------
  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const run = this.line.then(async () => { try { return await job(); } finally { await this.ended(); } });
    this.line = run.catch(() => undefined);
    return run;
  }

  /** The one way out of every job, whether it was done, refused or threw. */
  private async ended(): Promise<void> {
    for (;;) {
      // First, so that nothing waits with versions that stand for nothing. An entry still under way
      // could be neither finished nor put back.
      if (this.broken || this.moving) this.empty('history-failed');
      const [id] = this.threw;
      if (id === undefined) break;
      this.threw.delete(id);
      await this.failedNow(id);
    }
    this.limit(); // undoing can need memory: runs start to wait
    this.sweep();
  }

  private entries(): HistoryEntry[] {
    return [...this.past, ...this.future, ...(this.moving ? [this.moving] : [])];
  }

  /** Answers, after a wait, whether `file` is as it was: one version is always one content. */
  private watch(file: ProjectFile): () => boolean {
    const version = this.version(file);
    const current = this.currents.get(file);
    return () => this.version(file) === version && this.currents.get(file) === current;
  }

  private setVersion(file: ProjectFile, version: Version, modeler?: number): void {
    this.versions.set(file, version);
    const m = modeler === undefined ? undefined : this.modelers.get(modeler);
    if (m) m.version = version;
  }

  private newVersion(file: ProjectFile, modeler?: number): Version {
    const version = (this.last += 1);
    this.setVersion(file, version, modeler);
    return version;
  }

  /** The highest revision each file has had, as far as it was seen. */
  private note(file: ProjectFile, revision = this.port.revision(file)): number {
    const high = Math.max(this.revisions.get(file) ?? 0, revision ?? 0);
    this.revisions.set(file, high);
    return high;
  }

  /** The scenarios that inherit from `file`, near or far. */
  private heirs(file: ProjectFile): ProjectFile[] {
    const seen = new Set([file]);
    for (const f of seen) for (const heir of this.port.heirs(f)) seen.add(heir);
    seen.delete(file);
    return [...seen];
  }

  /** An undo or a redo raises the revision, as any change does: none ever goes back. */
  private raise(file: ProjectFile): void {
    for (const f of [file, ...this.heirs(file)]) {
      if (this.port.revision(f) === null) continue;
      const next = this.note(f) + 1;
      this.port.setRevision(f, next);
      this.revisions.set(f, next);
    }
  }

  private learnIds(): void {
    for (const [slug, id] of this.port.ids()) if (!this.ids.has(slug)) this.ids.set(slug, id);
  }

  /** One part of a change that was made: its versions, its texts, and what it leaves without a modeler. */
  private take(part: Part, runs: Map<ProjectFile, readonly string[]>): Change {
    if (part.on !== 'text') {
      const { modeler } = part;
      const m = this.modelers.get(modeler);
      if (!m) throw new Error('unknown modeler');
      const from = m.version;
      this.note(m.file);
      const to = this.newVersion(m.file, modeler);
      if (part.on === 'canvas') return { on: 'canvas', file: m.file, from, to, modeler };
      this.texts.hold(inPlaceText(part.changes));
      this.texts.hold(inPlaceText(part.revert));
      return { on: 'in-place', file: m.file, from, to, modeler, changes: part.changes, revert: part.revert };
    }
    const { file, before, after, was } = part;
    const from = this.version(file);
    this.note(file, was ?? null); // the revision of what was there, kept for when it returns
    this.note(file);
    for (const heir of this.heirs(file)) this.note(heir);
    const to = this.newVersion(file);
    // The text took the place of the modeler: it stays at its version, aside, while an entry names it.
    this.currents.delete(file);
    if (after === null) { const taken = this.port.takeRuns(file); if (taken.length) runs.set(file, taken.map((r) => this.texts.hold(r))); }
    return {
      on: 'text', file, from, to,
      before: before === null ? null : this.texts.hold(before),
      after: after === null ? null : this.texts.hold(after),
    };
  }

  private release(entry: HistoryEntry): void {
    for (const p of entry.parts) {
      if (p.on === 'text') { if (p.before !== null) this.texts.release(p.before); if (p.after !== null) this.texts.release(p.after); }
      if (p.on === 'in-place') { this.texts.release(inPlaceText(p.changes)); this.texts.release(inPlaceText(p.revert)); }
    }
    for (const runs of this.waiting.get(entry.id)?.values() ?? []) runs.forEach((r) => this.texts.release(r));
    this.waiting.delete(entry.id);
  }

  /** A new change: what could be redone goes, and no one is told, as in every program. */
  private discardRedo(): void {
    this.future.forEach((e) => this.release(e));
    this.future = [];
    this.ends.redo = null;
  }

  /** The oldest `undo` entries and the furthest `redo` ones leave, and it is said. */
  private drop(undo: number, redo: number, reason: Reason): void {
    const past = this.past.splice(0, Math.max(0, undo));
    const future = this.future.splice(0, Math.max(0, redo));
    for (const e of [...past, ...future]) this.release(e);
    this.tell(past, future, reason);
  }

  private tell(past: readonly HistoryEntry[], future: readonly HistoryEntry[], reason: Reason): void {
    const count = past.length + future.length;
    if (count === 0) return;
    this.gone.set(reason, (this.gone.get(reason) ?? 0) + count);
    if (past.length) this.ends.undo = reason;
    if (future.length) this.ends.redo = reason;
    const label = (past[past.length - 1] ?? future[future.length - 1])!.label;
    this.say({ reason, undo: past.length, redo: future.length, label });
    this.sweep();
  }

  private limit(): void {
    this.drop(this.past.length - this.limits.entries, 0, 'entries');
    this.trim();
  }

  /** Memory: the oldest first and, with none left, the furthest to redo. One change alone stays. */
  private trim(): void {
    const past: HistoryEntry[] = [];
    const future: HistoryEntry[] = [];
    // One at a time: a shared text is freed only with the last entry that holds it.
    while (this.past.length + this.future.length > 1 && this.texts.bytes > this.limits.bytes) {
      const list = this.past.length ? past : future;
      const entry = (this.past.length ? this.past : this.future).shift()!;
      list.push(entry);
      this.release(entry);
    }
    this.tell(past, future, 'memory');
  }

  /** Whether an entry can be done that way from the versions in `seen`, which it then moves. */
  private fits(entry: HistoryEntry, way: Way, seen: Map<ProjectFile | number, Version | undefined>): boolean {
    const tried = new Map(seen);
    const parts = way === 'undo' ? [...entry.parts].reverse() : entry.parts;
    for (const p of parts) {
      const need = way === 'undo' ? p.to : p.from;
      const goal = way === 'undo' ? p.from : p.to;
      if ((tried.has(p.file) ? tried.get(p.file) : this.version(p.file)) !== need) return false;
      if (p.on !== 'text') {
        if ((tried.has(p.modeler) ? tried.get(p.modeler) : this.modelers.get(p.modeler)?.version) !== need) return false;
        tried.set(p.modeler, goal);
      }
      tried.set(p.file, goal);
    }
    for (const [key, version] of tried) seen.set(key, version);
    return true;
  }

  /** The first entry that cannot be exact, counted from here, leaves, and with it those beyond. */
  private prune(reason: Reason): void {
    const beyond = (list: readonly HistoryEntry[], way: Way): number => {
      const seen = new Map<ProjectFile | number, Version | undefined>();
      let k = list.length;
      while (k > 0 && this.fits(list[k - 1]!, way, seen)) k -= 1;
      return k;
    };
    this.drop(beyond(this.past, 'undo'), beyond(this.future, 'redo'), reason);
    this.sweep();
  }

  /**
   * Everything goes, the entry under way too: listening or putting back failed, so nothing offered
   * can be trusted, or the project is another. A move under way stops where it is: with no versions
   * to check, neither its other parts nor what it did can be put back. `null`: nobody is told.
   */
  private empty(reason: Reason | null): void {
    if (this.moving) (this.way === 'undo' ? this.past : this.future).push(this.moving);
    this.moving = null;
    this.broken = false;
    if (reason !== 'history-failed') this.ends.undo = this.ends.redo = null;
    if (reason) this.drop(this.past.length, this.future.length, reason);
    else { this.past = []; this.future = []; this.waiting.clear(); }
    this.texts.clear(); // and what a change that did not finish entering was holding
    // Something changed that may not have been taken in: no version of before stands for it.
    this.versions.clear();
    this.base = this.last += 1;
    for (const [id, m] of this.modelers) if (this.currents.get(m.file) === id) m.version = this.version(m.file);
    this.sweep();
  }

  private named(id: number, but?: ReadonlySet<HistoryEntry>): boolean {
    return this.entries().some((e) => !but?.has(e) && e.parts.some((p) => p.on !== 'text' && p.modeler === id));
  }

  private onScreen(id: number): boolean {
    const m = this.modelers.get(id);
    return m !== undefined && this.currents.get(m.file) === id && this.shown(id);
  }

  // Calls that only draw or tell: the books are right whether or not they work.
  private shown(id: number): boolean { try { return this.port.shown(id); } catch { return true; } } // kept, to be safe
  private show(file: ProjectFile, id: number): void { try { this.port.show(file, id); } catch { /* the app says it */ } }
  private say(notice: Notice): void { try { this.port.say(notice); } catch { /* nobody left to tell */ } }

  /** Nobody needs it: not on screen, not waiting for Classic, not named by an entry. */
  private idle(id: number): boolean {
    return !this.onScreen(id) && !this.pins.has(id) && !this.named(id);
  }

  private destroy(id: number): void {
    const m = this.modelers.get(id);
    if (!m) return;
    if (this.currents.get(m.file) === id) this.currents.delete(m.file);
    this.modelers.delete(id);
    this.pins.delete(id);
    this.discard(id);
  }

  private discard(id: number): void { try { this.port.discard(id); } catch { /* it is out of the books */ } }

  /** Those set aside that nobody needs: the file already holds its text, so there is nothing to export. */
  private sweep(): void {
    for (const [id, m] of this.modelers) if (this.currents.get(m.file) !== id && this.idle(id)) this.destroy(id);
  }

  /**
   * Writes what the modeler holds to the text of its file. False when it could not: the export
   * would lose something, it failed or something changed meanwhile. The modeler then stays.
   */
  private async toText(id: number): Promise<boolean> {
    const m = this.modelers.get(id);
    if (!m) return false;
    // Set aside, or a text took its place: the file is right and the modeler is not read.
    if (this.currents.get(m.file) !== id || m.version !== this.version(m.file)) return true;
    const still = this.watch(m.file);
    try {
      const out = await this.port.export(id);
      if (!still()) return false;
      if (out.loses) { m.lossy = m.version; return false; }
      if (this.port.read(m.file) !== out.text) this.port.write(m.file, out.text);
      return true;
    } catch { return false; }
  }

  private async closeNow(id: number): Promise<void> {
    const m = this.modelers.get(id);
    if (!m) return;
    const still = this.watch(m.file);
    // Still on screen or still named: it stays the modeler of its file.
    if ((await this.toText(id)) && still() && this.idle(id)) this.destroy(id);
  }

  /**
   * Room for one more. In this order: an idle one; the oldest entries, if that frees one; the
   * furthest to redo, if that frees one; all the redo and then the oldest. What is on screen, what
   * Classic left waiting and the change being done are never touched, even over the limit.
   * `leaving` is about to go and does not count.
   */
  private async room(leaving?: number): Promise<void> {
    const full = (): boolean => this.modelers.size - (leaving !== undefined && this.modelers.has(leaving) ? 1 : 0) >= this.limits.modelers;
    const clear = async (): Promise<void> => {
      for (const id of [...this.modelers.keys()]) if (id !== leaving && full() && this.idle(id)) await this.closeNow(id);
    };
    await clear();
    // Read after the wait: whatever changed during it is in these lists and versions.
    if (!full()) return;
    const frees = (lost: ReadonlySet<HistoryEntry>): boolean => [...this.modelers].some(([id, m]) =>
      id !== leaving && !this.onScreen(id) && !this.pins.has(id) && m.lossy !== m.version && !this.named(id, lost));
    const need = (list: readonly HistoryEntry[], first: readonly HistoryEntry[] = []): number => {
      const lost = new Set(first);
      for (let k = 0; k <= list.length; k += 1) {
        if (k > 0) lost.add(list[k - 1]!);
        if (frees(lost)) return k;
      }
      return -1;
    };
    let undo = need(this.past);
    let redo = 0;
    if (undo < 0) { redo = need(this.future); undo = 0; }
    if (redo < 0) { redo = this.future.length; undo = need(this.past, this.future); }
    if (undo < 0) return;
    this.drop(undo, redo, 'modelers');
    await clear();
  }

  /**
   * The modeler there was stays the current one until another is ready: what is done on it while
   * waiting is then found by starting over, from its export.
   */
  private async openNow(file: ProjectFile, fresh = false): Promise<number | null> {
    for (;;) {
      const has = this.currents.get(file);
      if (has !== undefined && !fresh) return has;
      const still = this.watch(file);
      if (has !== undefined && !(await this.toText(has))) {
        if (still()) return has; // it would lose something: it stays
        continue;
      }
      if (!fresh) {
        const version = this.version(file);
        for (const [id, m] of this.modelers) {
          if (m.file === file && m.version === version) {
            this.currents.set(file, id);
            this.show(file, id);
            return id;
          }
        }
      }
      await this.room(has !== undefined && this.idle(has) ? has : undefined);
      const text = this.port.read(file);
      if (text === null) return null;
      const id = await this.port.import(file, text);
      if (!still()) { this.discard(id); continue; } // changed in any of the waits above
      this.currents.delete(file);
      if (has !== undefined && this.idle(has)) this.destroy(has);
      this.modelers.set(id, { file, version: this.version(file) });
      this.currents.set(file, id);
      this.show(file, id);
      return id;
    }
  }

  private async failedNow(id: number): Promise<void> {
    const m = this.modelers.get(id);
    if (!m) return;
    let still: () => boolean;
    let out: { readonly text: string; readonly loses: boolean } | null = null;
    try {
      // Changed while it recovered: what it gave is old, and it holds the change. Ask it again.
      do {
        still = this.watch(m.file);
        out = await this.port.recover(id);
      } while (!still() && this.currents.get(m.file) === id);
    } catch { out = null; /* the last text exported is what there is */ }
    // Read now: a text recorded meanwhile has taken its place, and that one wins.
    const current = this.currents.get(m.file) === id;
    const shown = this.onScreen(id);
    this.destroy(id);
    if (current && out) {
      try { this.port.write(m.file, out.text); } catch { out = null; }
    }
    if (current && (!out || out.loses)) {
      // What the file holds is not what its version was: a new one.
      this.newVersion(m.file);
      this.attempt(() => this.raise(m.file));
      this.say({ reason: 'work-lost', file: m.file });
    }
    this.prune('modeler-failed');
    // Opening it again is what the message is about; if the import fails too, the app says it.
    if (shown) await this.openNow(m.file).catch(() => null);
  }

  private exact(p: Change, version: Version): boolean {
    return this.version(p.file) === version && (p.on === 'text' || this.modelers.get(p.modeler)?.version === version);
  }

  /** One part, one way. What is offered must be exact, and is checked again here and after a wait. */
  private async step(entry: HistoryEntry, p: Change, way: Way): Promise<void> {
    const need = way === 'undo' ? p.to : p.from;
    const goal = way === 'undo' ? p.from : p.to;
    if (!this.exact(p, need)) throw new Error('not exact');
    if (p.on === 'text') return this.putText(entry, p.file, way === 'undo' ? p.before : p.after, goal);
    if (this.currents.get(p.file) !== p.modeler) {
      // Two modelers can be at one version: only the one that has the command is asked.
      const has = this.currents.get(p.file);
      if (has !== undefined) await this.toText(has);
      if (!this.exact(p, need)) throw new Error('not exact');
      this.currents.set(p.file, p.modeler);
      this.show(p.file, p.modeler);
      this.sweep();
    }
    const still = this.watch(p.file);
    try {
      if (p.on === 'in-place') await this.port.apply(p.modeler, way === 'undo' ? p.revert : p.changes);
      else if (way === 'undo') await this.port.undo(p.modeler);
      else await this.port.redo(p.modeler);
    } catch (error) { this.threw.add(p.modeler); throw error; }
    // Something was done on top of the command being run: no version stands for what that modeler
    // holds, also when everything went meanwhile and changes were recorded after that.
    if (!still()) { this.broken = this.modelers.has(p.modeler); throw new Broken(); }
    this.setVersion(p.file, goal, p.modeler);
    this.attempt(() => this.raise(p.file));
  }

  /** What follows a write: it is tried, and if it throws the job goes on and the history is given up at its end. */
  private attempt(call: () => void): void { try { call(); } catch { this.broken = true; } }

  private async putText(entry: HistoryEntry, file: ProjectFile, text: string | null, goal: Version): Promise<void> {
    const has = this.currents.get(file);
    const shown = has !== undefined && this.shown(has);
    const heirs = this.heirs(file);
    // What it has now, saved or raised since the history last saw it: none ever goes back.
    for (const f of [file, ...heirs]) this.note(f);
    const taken = text === null ? this.port.takeRuns(file) : [];
    // A run is in the project or with the entry, never in both: held only once the write is done.
    try { this.port.write(file, text); }
    catch (error) {
      try { if (taken.length) this.port.putRuns(file, taken); } catch { this.broken = true; throw new Broken(); }
      throw error;
    }
    if (taken.length) {
      const runs = this.waiting.get(entry.id) ?? new Map<ProjectFile, readonly string[]>();
      this.waiting.set(entry.id, runs.set(file, taken.map((r) => this.texts.hold(r))));
    }
    this.setVersion(file, goal);
    // Now and not at the end: Classic can ask for that command during the waits that are left.
    if (inCatalog(file)) { try { this.port.emptyCatalogUndo(); } catch { /* Classic's own command; nothing of the history's */ } }
    // A modeler an entry names is never imported into: it stays aside at its version.
    this.currents.delete(file);
    this.sweep();
    if (file === MANIFEST) this.attempt(() => this.port.giveIds(this.ids));
    for (const f of [file, ...(text === null ? heirs : [])]) this.attempt(() => this.raise(f));
    const runs = text === null ? undefined : this.waiting.get(entry.id)?.get(file);
    if (runs) {
      this.attempt(() => this.port.putRuns(file, runs));
      runs.forEach((r) => this.texts.release(r));
      this.waiting.get(entry.id)!.delete(file);
    }
    // The file is right whether or not it can be drawn; the app says it if it cannot.
    if (text !== null && shown) await this.openNow(file).catch(() => null);
  }

  private async move(way: Way): Promise<Moved> {
    if (!(await this.port.settle())) return { entry: null, why: 'value' };
    this.learnIds();
    const from = way === 'undo' ? this.past : this.future;
    const entry = from.pop();
    if (!entry) return { entry: null, why: 'end' };
    this.moving = entry;
    this.way = way;
    const mark = this.last;
    const done: Change[] = [];
    let failure: unknown = null;
    try {
      for (const part of way === 'undo' ? [...entry.parts].reverse() : entry.parts) { await this.step(entry, part, way); done.push(part); }
    } catch (error) {
      failure = error;
      // Put back what was done, so that the change is whole again.
      if (this.moving && !(error instanceof Broken)) {
        try { for (const part of done.reverse()) await this.step(entry, part, way === 'undo' ? 'redo' : 'undo'); } catch { this.broken ||= this.moving !== null; }
      }
    }
    // Everything went meanwhile, or goes in `ended`, and this entry with it.
    if (!this.moving || this.broken) return { entry: null, why: 'failed' };
    this.moving = null;
    // Canvases take no gestures meanwhile; a change recorded all the same discards the redo, and
    // what is done keeps its place before it.
    const added = this.past.findIndex((e) => e.id > mark);
    if ((way === 'undo') === (failure !== null)) this.past.splice(added < 0 ? this.past.length : added, 0, entry);
    else if (added < 0) this.future.push(entry);
    else this.release(entry);
    if (added >= 0) this.prune('history-failed');
    return failure === null ? { entry } : { entry: null, why: 'failed' };
  }
}
