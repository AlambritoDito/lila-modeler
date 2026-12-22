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
// Classic never waits for that line, so `record` and `classicUndid` can arrive during any wait on
// the port. One rule for every `await` here: what was read before it holds only if nothing was
// taken in for that file meanwhile (`watch`); otherwise it is read again, or nothing is done.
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

/** A command of a modeler threw. */
class ModelerFailed extends Error { constructor(readonly modeler: number) { super(); } }
/** Something was half put back, or changed under a command: nothing offered can be trusted. */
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
  private moving: HistoryEntry | null = null;
  private readonly waiting = new Map<number, Map<ProjectFile, readonly string[]>>();
  private readonly texts = new Texts();
  private readonly versions = new Map<ProjectFile, Version>();
  private readonly modelers = new Map<number, Modeler>();
  private readonly currents = new Map<ProjectFile, number>();
  /** What Classic had on screen: it waits while Studio is open. */
  private pins = new Set<number>();
  private readonly revisions = new Map<ProjectFile, number>();
  private readonly ids = new Map<string, string>();
  private readonly gone = new Map<Reason, number>();
  private readonly ends: Record<Way, Reason | null> = { undo: null, redo: null };
  private readonly taken = new Map<ProjectFile, number>(); // changes taken in, by file
  private line: Promise<unknown> = Promise.resolve();
  private last = 0;
  private recorded = 0;
  private undone = 0; // by Classic
  private broken = false; // the move under way cannot be offered back
  // What a modeler does not hold any more: files a text was recorded for, and everything on a reread.
  private readonly rewritten = new Set<ProjectFile>();
  private rereads = 0;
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
  version(file: ProjectFile): Version { return this.versions.get(file) ?? 0; }
  modelerVersion(modeler: number): Version | undefined { return this.modelers.get(modeler)?.version; }
  /** The modeler of `file` now: where a change in place goes, never one set aside. */
  current(file: ProjectFile): number | undefined { return this.currents.get(file); }
  /** Saving, crossing and opening another file wait here, so no change is found half done. */
  settled(): Promise<void> { return this.line.then(() => undefined); }

  // ---- crossing ----------------------------------------------------------------------------------
  /**
   * Studio is being opened; `screen` is what Classic shows, and waits whole until it is back. The
   * first visit starts the history: before it nothing is kept. False: a value being typed is not
   * valid, and the move does not happen.
   */
  visit(screen: Iterable<readonly [number, ProjectFile]>): Promise<boolean> {
    return this.inLine(async () => {
      this.rewritten.clear();
      const rereads = this.rereads;
      if (!(await this.port.settle())) return false;
      this.visited = true;
      this.pins = new Set();
      const stale: ProjectFile[] = [];
      for (const [modeler, file] of screen) {
        if (this.rewritten.has(file) || this.rereads !== rereads) {
          // The screen was listed before the wait: that modeler is not taken in, the text is opened.
          stale.push(file);
          continue;
        }
        if (!this.modelers.has(modeler)) {
          this.modelers.set(modeler, { file, version: this.version(file) });
          this.currents.set(file, modeler);
        }
        this.pins.add(modeler);
      }
      for (const file of stale) { const id = await this.openNow(file); if (id !== null) this.pins.add(id); }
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
      this.pins.clear();
      const shown = new Set<number>();
      for (const file of files) { const id = await this.openNow(file); if (id !== null) shown.add(id); }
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
      if (id === undefined || !(await this.toText(id))) return;
      // Still on screen or still named: it stays the modeler of its file.
      if (this.idle(id)) this.destroy(id);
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
      if (!still() || this.currents.get(m.file) !== modeler) return false;
      const shown = this.shown(modeler);
      this.port.write(m.file, text);
      this.destroy(modeler);
      this.newVersion(m.file);
      try { this.raise(m.file); } catch { this.empty(); }
      this.prune('export-loss');
      if (shown) await this.openNow(m.file);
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
    for (const part of parts) if (part.on === 'text') this.rewritten.add(part.file);
    if (!this.visited || parts.length === 0) return;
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
      this.recorded += 1;
      this.drop(this.past.length - this.limits.entries, 0, 'entries');
      this.trim();
    } catch {
      // The texts did take the place of their modelers, recorded or not.
      for (const part of parts) {
        if (part.on !== 'text') continue;
        this.currents.delete(part.file);
        this.newVersion(part.file);
      }
      this.empty();
    }
  }

  /**
   * ⌘Z of Classic took back the last command of that modeler. If it is the whole last entry the
   * position moves back; in any other case the diagram takes a new version, never the earlier one.
   * A redo of Classic is recorded as a new change.
   */
  classicUndid(modeler: number): void {
    const m = this.modelers.get(modeler);
    if (!this.visited || !m) return;
    this.undone += 1;
    try {
      this.note(m.file);
      const entry = this.past[this.past.length - 1];
      const part = entry?.parts.length === 1 ? entry.parts[0] : undefined;
      if (entry && part?.on === 'canvas' && part.modeler === modeler && part.to === m.version) {
        this.setVersion(m.file, part.from, modeler);
        this.past.pop();
        this.future.push(entry);
      } else {
        this.newVersion(m.file, modeler);
        this.prune('classic-undo');
      }
    } catch {
      this.empty();
    }
  }

  /** The project was read again, or another file was opened (`say` false): nothing to undo. */
  reread(say = true): Promise<void> {
    this.rereads += 1;
    return this.inLine(async () => {
      this.ends.undo = null;
      this.ends.redo = null;
      if (say) this.drop(this.past.length, this.future.length, 'reread');
      else { [...this.past, ...this.future].forEach((e) => this.release(e)); this.past = []; this.future = []; }
      this.ends.redo = null;
      for (const id of [...this.modelers.keys()]) this.destroy(id);
      this.pins.clear();
      // A version is never used again: what is read is new.
      for (const file of this.versions.keys()) this.newVersion(file);
      this.revisions.clear();
      this.ids.clear();
    });
  }

  undo(): Promise<Moved> { return this.inLine(() => this.move('undo')); }
  redo(): Promise<Moved> { return this.inLine(() => this.move('redo')); }

  // ---- inside ------------------------------------------------------------------------------------
  private inLine<T>(job: () => Promise<T>): Promise<T> {
    const run = this.line.then(job);
    this.line = run.catch(() => undefined);
    return run;
  }

  private entries(): HistoryEntry[] {
    return [...this.past, ...this.future, ...(this.moving ? [this.moving] : [])];
  }

  /** Answers, after a wait, whether nothing was taken in for `file` during it. */
  private watch(file: ProjectFile): () => boolean {
    const was = this.taken.get(file);
    return () => this.taken.get(file) === was;
  }

  private setVersion(file: ProjectFile, version: Version, modeler?: number): void {
    this.taken.set(file, (this.taken.get(file) ?? 0) + 1);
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

  /** Listening or putting back failed: nothing offered can be trusted. */
  private empty(): void {
    this.drop(this.past.length, this.future.length, 'history-failed');
    this.texts.clear(); // and what a change that did not finish entering was holding
    // Something changed that may not have been taken in: no version of before stands for it.
    for (const file of new Set([...this.versions.keys(), ...[...this.modelers.values()].map((m) => m.file)])) this.newVersion(file);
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
      if (!still() || this.currents.get(m.file) !== id) return false;
      if (out.loses) { m.lossy = m.version; return false; }
      if (this.port.read(m.file) !== out.text) this.port.write(m.file, out.text);
      return true;
    } catch { return false; }
  }

  private async closeNow(id: number): Promise<void> {
    if ((await this.toText(id)) && this.idle(id)) this.destroy(id);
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
      if (!still()) continue;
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
      if (!still()) continue;
      const text = this.port.read(file);
      if (text === null) return null;
      const id = await this.port.import(file, text);
      if (!still()) { this.discard(id); continue; }
      const before = this.currents.get(file);
      this.currents.delete(file);
      if (before !== undefined && this.idle(before)) this.destroy(before);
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
    let text: string | null = null;
    try {
      // Changed while it recovered: what it gave is old, and it holds the change. Ask it again.
      do {
        still = this.watch(m.file);
        text = await this.port.recover(id);
      } while (!still() && this.currents.get(m.file) === id);
    } catch { text = null; /* the last text exported is what there is */ }
    // Read now: a text recorded meanwhile has taken its place, and that one wins.
    const current = this.currents.get(m.file) === id;
    const shown = this.onScreen(id);
    this.destroy(id);
    if (current && text !== null) {
      try { this.port.write(m.file, text); } catch { text = null; }
    }
    if (current && text === null) {
      // What the file holds is not what its version was: a new one.
      this.newVersion(m.file);
      try { this.raise(m.file); } catch { this.empty(); }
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
    } catch { throw new ModelerFailed(p.modeler); }
    // Something was done on top of the command being run: no version stands for what there is.
    if (!still()) throw new Broken();
    this.setVersion(p.file, goal, p.modeler);
    this.attempt(() => this.raise(p.file));
  }

  /** What follows a write: it is tried, and if it throws the move goes on. */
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
      try { if (taken.length) this.port.putRuns(file, taken); } catch { throw new Broken(); }
      throw error;
    }
    if (taken.length) {
      const runs = this.waiting.get(entry.id) ?? new Map<ProjectFile, readonly string[]>();
      this.waiting.set(entry.id, runs.set(file, taken.map((r) => this.texts.hold(r))));
    }
    this.setVersion(file, goal);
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
    this.broken = false;
    const recorded = this.recorded;
    const undone = this.undone;
    const done: Change[] = [];
    let failure: unknown = null;
    for (const part of way === 'undo' ? [...entry.parts].reverse() : entry.parts) {
      try { await this.step(entry, part, way); done.push(part); } catch (error) { failure = error; break; }
    }
    if (failure !== null && !(failure instanceof Broken)) {
      // Put back what was done, so that the change is whole again.
      const other: Way = way === 'undo' ? 'redo' : 'undo';
      try { for (const part of done.reverse()) await this.step(entry, part, other); }
      catch { failure = new Broken(); }
    }
    this.moving = null;
    // The catalog moved, whatever comes of the rest: Classic's one-level undo no longer matches it.
    if (done.length && entry.parts.some((p) => inCatalog(p.file))) {
      try { this.port.emptyCatalogUndo(); } catch { /* Classic's own command; nothing of the history's */ }
    }
    // A ⌘Z of Classic during the move reorders what is offered: that is not taken apart again.
    if (failure instanceof Broken || this.broken || this.undone !== undone) {
      from.push(entry);
      this.empty();
      return { entry: null, why: 'failed' };
    }
    // Canvases take no gestures meanwhile; a change recorded all the same discards the redo, and
    // what is done keeps its place before it.
    const added = this.recorded - recorded;
    const isDone = (way === 'undo') === (failure !== null);
    if (isDone) this.past.splice(Math.max(0, this.past.length - added), 0, entry);
    else if (added) this.release(entry);
    else this.future.push(entry);
    if (failure instanceof ModelerFailed) await this.failedNow(failure.modeler);
    if (added) {
      this.prune('history-failed');
      this.drop(this.past.length - this.limits.entries, 0, 'entries');
    }
    // Undoing can need memory: runs start to wait.
    this.trim();
    this.sweep();
    return failure === null ? { entry } : { entry: null, why: 'failed' };
  }
}
