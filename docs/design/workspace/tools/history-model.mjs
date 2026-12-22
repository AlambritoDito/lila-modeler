// A random model of the history of 4.8 (part 4): the rules, with nothing drawn. It is the seed of the pure
// module studio/historia/, and what B11 asks of it.
//   node docs/design/workspace/tools/history-model.mjs [sequences] [steps]
//
// World: diagrams (d:), maps (m:), scenarios (s:), catalog objects (c:) and the manifest are files with a content, a
// version and a revision. A canvas is a bpmn-js modeler or a map canvas: a content, a version and a commandStack.
// The text of a diagram is apart from its modeler, as in the app: it is behind until it is exported.
// The checker keeps its own copy of every file before and after each change, of every id and of every entry that was
// offered, and counts memory and losses by itself; the history never sees any of it.
// Every rule can be switched off. With all of them nothing fails; without any one, something must.
import assert from 'node:assert/strict';

const RULES = {
  named: 'a part names its canvas',
  inPlace: 'a catalog change on a live diagram is put back in place, not by undo()',
  setAside: 'text is never imported over a canvas that an entry names',
  newVersion: 'an undo of Classic under a later change takes a new version',
  dirty: '“Unsaved” is the computation of today, not the position in the history',
  revisions: 'an undo never brings an old revision back',
  runs: 'the runs of what is deleted travel with the entry',
  slot: 'undoing a catalog change in Studio empties “Undo last catalog change”',
  pinned: 'the canvases Classic had on screen wait while Studio is open',
  firstVisit: 'nothing is kept until the first visit to Studio',
  told: 'what no longer can be undone or redone is said',
  exported: 'a diagram is written to the text of its file before its modeler goes or is set aside',
  inherit: 'putting back a scenario raises those that inherit from it',
  ids: 'a process keeps the id it was given while the project is open',
  counts: '“Unsaved” also counts what only Studio can change',
  again: 'a name used again starts above any revision it had',
  onlyCurrent: 'a change in place never touches a modeler set aside',
  line: 'an entry that leaves takes with it those beyond it',
  typed: 'a value being typed is written before moving',
};
const copy = (x) => (x === null || x === undefined ? null : structuredClone(x));
const text = (x) => JSON.stringify(x);
const kind = (path) => path.split(':')[0];
const isCanvas = (path) => kind(path) === 'd' || kind(path) === 'm';

export class World {
  constructor(on, limits) {
    Object.assign(this, { on, limits, n: 0, k: 0, files: new Map(), high: new Map(), canvases: new Map(), current: new Map(), runs: [], back: [], fwd: [],
      studio: false, visited: false, visible: [], screen: { d: 'd:A', m: null }, pins: new Set(), slot: null, busy: null, said: [], dropped: 0, savedAt: 0, failing: false, checks: new Map(), truth: new Map(),
      xml: new Map(), v3: !limits.v2, ids: new Map(), typing: null, typed: null, idSeen: new Map(), known: new Map(), before: { back: new Set(), fwd: new Set(), offered: 0, said: 0 } });
    for (const slug of ['A', 'B', 'C']) { this.put(`d:${slug}`, { ed: [], rf: [] }); this.xml.set(`d:${slug}`, { ed: [], rf: [] }); if (this.v3) this.give(slug); this.put(`s:${slug}/as-is`, { x: 0 }); }
    this.put('m:1', { ed: [], name: 'map', gone: [] });
    if (this.v3) for (const role of ['1', '2']) this.put(`c:${role}`, { x: 0, link: role === '1' ? this.ids.get('B') : null });
    this.put('manifest', { title: 'P', order: ['A', 'B', 'C'], names: { A: 'A', B: 'B', C: 'C' } });
    this.open('d:A'); this.save();
  }

  // ---- project -----------------------------------------------------------------------------------------------------
  /** What a reader of the app gets: a diagram from its current modeler and, without one, from the text of its file. */
  content(path) {
    if (kind(path) !== 'd' || (this.files.get(path)?.c ?? null) === null) return this.files.get(path)?.c ?? null;
    const canvas = this.canvases.get(this.current.get(path)); return canvas ? canvas.c : this.xml.get(path) ?? null;
  }
  /** Written while the modeler is still at the version of the file: once a text took its place, the text is the file. */
  export_(path) { const c = this.canvases.get(this.current.get(path)); if (this.on.exported && kind(path) === 'd' && c && c.v === this.version(path)) this.xml.set(path, copy(c.c)); }
  give(slug) { if (!this.ids.has(slug)) this.ids.set(slug, `id${this.ids.size + 1}${slug}${(this.idn = (this.idn ?? 0) + 1)}`); return this.ids.get(slug); }
  /** The first catalog object turns a version 2 project into version 3: `conIds`. Never undone. */
  toV3() { this.v3 = true; for (const s of this.slugs()) this.give(s); }
  version(path) { return this.files.get(path)?.v ?? 0; }
  /** A change of the app: another version, and one more revision. */
  put(path, c) { const f = this.files.get(path); const rev = (f?.c ? f.rev : this.on.again ? this.high.get(path) ?? 0 : 0) + 1; this.set(path, c, (this.n += 1), rev); return this.n; }
  set(path, c, v, rev) {
    const is = text(c); const key = `${path}@${v}`; assert.equal(this.truth.get(key) ?? is, is, 'one version, two contents'); this.truth.set(key, is);
    this.files.set(path, { c: copy(c), v, rev }); this.high.set(path, Math.max(this.high.get(path) ?? 0, rev)); }
  paths(k) { return [...this.files].filter(([p, f]) => kind(p) === k && f.c !== null).map(([p]) => p); }
  slugs() { return this.content('manifest').order; }
  all() { return text([...this.files].filter(([, f]) => f.c !== null).sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, f]) => [p, f.c])); }
  runIds() { return text(this.runs.map((r) => r.id).sort()); }
  catalogText() { return text(this.paths('c').sort().map((p) => [p, this.content(p)])); }
  scenarios(slug) { return this.paths('s').filter((p) => p.startsWith(`s:${slug}/`)).sort(); }
  /** What a run used: the scenario with those it inherits from. */
  resolved(path) { const all = []; for (let p = path; p; ) { const c = this.content(p); all.push(c); p = c?.base ? `${path.split('/')[0]}/${c.base}` : null; } return all; }
  /** `nextScenarioRevisions`: those that inherit from it, near or far, are raised with it. */
  raise(path) {
    const [slug, name] = path.split('/'); const from = new Set([name]); const near = this.paths('s').filter((p) => p.startsWith(`${slug}/`));
    for (let more = true; more; ) { more = false; for (const p of near) { const n = p.split('/')[1]; if (!from.has(n) && from.has(this.content(p).base)) { from.add(n); more = true; const f = this.files.get(p); f.rev = Math.max(f.rev, this.high.get(p)) + 1; this.high.set(p, f.rev); } } }
  }
  /** `dirty` of App.tsx: revisions of diagrams and scenarios, runs; the text of catalog and maps. A scenario never
   *  edited has no revision, and a single process neither slug nor name; what Studio can change is added to that. */
  token() {
    const rev = (p) => this.files.get(p).rev; const m = this.content('manifest'); const one = m.order.length === 1;
    return text([this.slugs().map((s) => [...(one ? [] : [s, m.names[s]]), rev(`d:${s}`), this.scenarios(s).filter((p) => rev(p) > 1).map((p) => [p, rev(p)]), this.runs.filter((r) => r.slug === s).map((r) => r.id)]),
      this.on.counts ? [m, this.slugs().map((s) => this.scenarios(s))] : null,
      [...this.paths('c'), ...this.paths('m')].sort().map((p) => [p, rev(p), this.content(p)])]);
  }
  position() { return this.back.at(-1)?.id ?? 0; }
  get dirty() { return this.typing !== null || (this.on.dirty ? this.token() !== this.savedToken : this.position() !== this.savedAt); }
  save() {
    this.settle(); for (const p of this.current.keys()) this.export_(p);
    for (const p of this.paths('m')) if (this.saved !== undefined && text(this.content(p)) !== this.savedMaps[p]) { const f = this.files.get(p); this.set(p, f.c, f.v, f.rev + 1); }
    this.savedMaps = Object.fromEntries(this.paths('m').map((p) => [p, text(this.content(p))]));
    this.saved = this.all(); this.savedRuns = this.runIds(); this.savedToken = this.token(); this.savedAt = this.position();
    this.disk = structuredClone({ files: this.files, runs: this.runs, xml: this.xml, v3: this.v3, ids: this.ids });
  }
  /** Reload after a change on disk, or a recovered copy: another project, so nothing to undo. */
  reload() {
    const { files, runs, xml, v3, ids } = structuredClone(this.disk); Object.assign(this, { files, runs, xml, v3, ids, typing: null, typed: null, idSeen: new Map() });
    if (this.back.length + this.fwd.length) this.drop([...this.back, ...this.fwd], 'the project was read again'); this.high = new Map([...this.files].map(([p, f]) => [p, f.rev]));
    for (const f of this.files.values()) f.v = (this.n += 1);
    this.forget(); this.canvases.clear(); this.current.clear(); this.pins.clear(); this.slot = null;
    this.savedToken = this.token(); this.savedAt = 0; const d = `d:${this.slugs()[0]}`; this.screen = { d, m: null }; this.visible = this.studio ? [d] : []; this.open(d);
  }
  current_(run) { return this.files.get(`d:${run.slug}`)?.rev === run.mrev && this.files.get(`s:${run.slug}/${run.scen}`)?.rev === run.srev; }
  run(slug, k = 0) { this.settle(); const all = this.scenarios(slug); const s = all[k % all.length]; if (!s) return; this.runs.push({ id: (this.k += 1), slug, scen: s.split('/')[1], mrev: this.files.get(`d:${slug}`).rev, srev: this.files.get(s).rev, of: text([this.content(`d:${slug}`), this.resolved(s)]) }); }

  // ---- canvases ----------------------------------------------------------------------------------------------------
  names(id) { return [...this.back, ...this.fwd, ...(this.busy ? [this.busy] : [])].some((e) => e.parts.some((p) => p.canvas === id)); }
  seen(id) { const c = this.canvases.get(id); return this.current.get(c.path) === id && (this.studio ? this.visible.includes(c.path) : c.path === this.screen.d || c.path === this.screen.m); }
  /** Nobody needs it: not shown, not named, not waiting for Classic. */
  idle(id) { return !this.seen(id) && !this.pins.has(id) && !this.names(id); }
  leave(path) { this.export_(path); const id = this.current.get(path); this.current.delete(path); if (id !== undefined && this.idle(id)) this.canvases.delete(id); }
  import_(path) {
    this.room(); const id = (this.n += 1); this.canvases.set(id, { id, path, v: this.version(path), c: copy(this.content(path)), st: [], i: 0 }); this.current.set(path, id); return this.canvases.get(id);
  }
  /** The canvas of `path`: the one it has, one left aside at this version, or a new one. */
  open(path) {
    const id = this.current.get(path); if (id !== undefined) return this.canvases.get(id);
    const back = [...this.canvases.values()].find((c) => c.path === path && c.v === this.version(path)); if (back) { this.current.set(path, back.id); return back; }
    return this.import_(path);
  }
  /** Room for one more. In order: idle ones; the oldest entries, if that is enough; the furthest to redo, if that is enough; both. */
  room() {
    const full = () => this.canvases.size >= this.limits.canvases;
    const clear = () => { for (const id of [...this.canvases.keys()]) if (full() && this.idle(id)) this.close(id); };
    clear(); if (!full()) return;
    const free = (lost) => [...this.canvases.keys()].some((id) => !this.seen(id) && !this.pins.has(id) && ![...this.back, ...this.fwd, ...(this.busy ? [this.busy] : [])].some((e) => !lost.has(e) && e.parts.some((p) => p.canvas === id)));
    const need = (list, first = []) => { for (let k = 0; k <= list.length; k += 1) if (free(new Set([...first, ...list.slice(0, k)]))) return k; return -1; };
    let old = need(this.back); let far = 0; if (old < 0) { far = need(this.fwd); old = 0; } if (far < 0) { far = this.fwd.length; old = need(this.back, this.fwd); }
    if (old < 0) return; // Everything is on screen or in the change being undone: one more than the limit.
    if (far) this.drop(this.fwd.splice(0, far), 'redo: too many diagrams open'); if (old) this.drop(this.back.splice(0, old), 'undo: too many diagrams open');
    clear();
  }

  // ---- history -----------------------------------------------------------------------------------------------------
  drop(entries, why) { this.dropped += entries.length; if (this.on.told || !why.startsWith('redo')) this.said.push([entries.length, why]); }
  forget() { this.back = []; this.fwd = []; for (const id of [...this.canvases.keys()]) if (this.current.get(this.canvases.get(id).path) !== id && !this.pins.has(id)) this.canvases.delete(id); }
  bytes() { const held = new Set(); for (const e of [...this.back, ...this.fwd]) { for (const p of e.parts) { if (p.on === 'text') { held.add(text(p.before)); held.add(text(p.after)); } else if (p.on === 'in-place') held.add(p.token); } for (const r of e.runs.values()) held.add(text(r)); } return [...held].reduce((n, t) => n + t.length * 2, 0); }
  /** A change already made, with its parts. In Classic this is the listener: it comes after, and may fail. */
  push(parts, runs, check) {
    if (!this.visited && this.on.firstVisit) return;
    if (this.failing) { this.failing = false; this.drop([...this.back, ...this.fwd], 'the history failed'); this.forget(); return; }
    const e = { id: (this.n += 1), parts, runs }; this.checks.set(e.id, check); this.fwd = []; this.back.push(e);
    if (this.back.length > this.limits.entries) this.drop(this.back.splice(0, this.back.length - this.limits.entries), 'undo: entries');
    this.trim();
  }
  /** Memory: the oldest first and, with none left, the furthest to redo. One change alone always stays. Undoing can need it: runs start to wait. */
  trim() {
    let old = 0; let far = 0;
    while (this.back.length + this.fwd.length > 1 && this.bytes() > this.limits.bytes) if (this.back.length > 0) { this.back.shift(); old += 1; } else { this.fwd.shift(); far += 1; }
    if (old) this.drop({ length: old }, 'undo: memory'); if (far) this.drop({ length: far }, 'redo: memory');
    this.sweep();
  }
  sweep() { for (const id of [...this.canvases.keys()]) if (this.current.get(this.canvases.get(id).path) !== id && this.idle(id)) this.canvases.delete(id); }
  /** The rule of versions, seen from here towards both ends. The first that does not meet it leaves, and with it those
   *  beyond: their files may be right, but another file can point to what they would take away. */
  prune(why = 'undone in Classic') {
    for (const [list, need, goal] of [['back', 'to', 'from'], ['fwd', 'from', 'to']]) {
      const v = new Map(); const at = (k, real) => (v.has(k) ? v.get(k) : real); const keep = [];
      for (const e of [...this[list]].reverse()) {
        const parts = need === 'to' ? [...e.parts].reverse() : e.parts; const tried = new Map(v); const see = (k, real) => (tried.has(k) ? tried.get(k) : at(k, real));
        const ok = parts.every((p) => { const fine = see(p.path, this.version(p.path)) === p[need] && (p.canvas === undefined || see(p.canvas, this.canvases.get(p.canvas)?.v) === p[need]); if (fine) { tried.set(p.path, p[goal]); if (p.canvas !== undefined) tried.set(p.canvas, p[goal]); } return fine; });
        if (ok) { for (const [k, x] of tried) v.set(k, x); keep.unshift(e); } else if (this.on.line) break;
      }
      const gone = this[list].length - keep.length; if (gone) { this.dropped += gone; this.said.push([gone, why]); } this[list] = keep;
    }
    this.sweep();
  }
  step(p, dir, e) {
    const need = dir < 0 ? p.to : p.from; const goal = dir < 0 ? p.from : p.to; const f = this.files.get(p.path);
    assert.equal(f?.v ?? 0, need, `offered but not exact: ${p.on} ${p.path}`);
    if (p.on === 'text') {
      const c = dir < 0 ? p.before : p.after; const mine = (r) => kind(p.path) === 's' && `s:${r.slug}/${r.scen}` === p.path;
      if (c === null) { if (this.on.runs) e.runs.set(p.path, this.runs.filter(mine)); this.runs = this.runs.filter((r) => !mine(r)); }
      const rev = !this.on.revisions && dir < 0 && p.revBefore !== undefined ? p.revBefore : (this.high.get(p.path) ?? 0) + 1;
      this.set(p.path, c, goal, rev); if (kind(p.path) === 'd') this.xml.set(p.path, copy(c)); if (kind(p.path) === 's' && this.on.inherit) this.raise(p.path);
      if (p.path === 'manifest') { if (!this.on.ids) this.ids = new Map(p.ids[dir < 0 ? 0 : 1]); if (this.v3) this.toV3(); } // one deleted before version 3 gets its id when it returns
      if (!this.on.revisions && dir < 0 && p.manifest) for (const [q, r] of p.manifest) if (this.files.get(q).c !== null) this.files.get(q).rev = r;
      if (c !== null && e.runs.has(p.path)) { this.runs.push(...e.runs.get(p.path)); e.runs.delete(p.path); }
      if (isCanvas(p.path)) {
        const id = this.current.get(p.path);
        if (!this.on.setAside && id !== undefined && c !== null) { Object.assign(this.canvases.get(id), { v: goal, c: copy(c), st: [], i: 0 }); return; }
        this.leave(p.path); if (c === null) this.visible = this.visible.filter((x) => x !== p.path); else if (this.visible.includes(p.path)) this.open(p.path);
      }
      return;
    }
    const canvas = this.on.named ? this.canvases.get(p.canvas) : [this.canvases.get(this.current.get(p.path)), ...this.canvases.values()].find((c) => c?.path === p.path && c.v === need);
    assert.ok(canvas && canvas.v === need, `no canvas at the version: ${p.on} ${p.path}`);
    if (this.current.get(p.path) !== canvas.id) { this.export_(p.path); this.current.delete(p.path); this.current.set(p.path, canvas.id); }
    if (p.on === 'in-place' && this.on.inPlace) this.inPlace(canvas, p.token, dir > 0 ? p.after : p.before, (dir > 0) !== p.back);
    else if (dir < 0) { if (canvas.i > 0) canvas.c.ed = copy(canvas.st[(canvas.i -= 1)].before); } else if (canvas.i < canvas.st.length) canvas.c.ed = copy(canvas.st[canvas.i++].after);
    canvas.v = goal; this.set(p.path, canvas.c, goal, kind(p.path) === 'm' ? f.rev : (this.high.get(p.path) ?? 0) + 1);
  }
  inPlace(canvas, token, value, forward) { if (kind(canvas.path) === 'm') canvas.c.name = value; else if (forward) canvas.c.rf.push(token); else canvas.c.rf = canvas.c.rf.filter((x) => x !== token); }
  move(dir) {
    this.settle();
    const [from, to] = dir < 0 ? [this.back, this.fwd] : [this.fwd, this.back]; const e = from.pop(); if (!e) return null; this.busy = e;
    const around = new Map([...this.files].map(([p, f]) => [p, text(f.c)])); const revs = new Map([...this.files].map(([p, f]) => [p, f.rev]));
    for (const p of dir < 0 ? [...e.parts].reverse() : e.parts) this.step(p, dir, e);
    (dir < 0 ? this.fwd : this.back).push(e); this.busy = null; this.trim();
    if (this.on.slot && e.parts.some((p) => kind(p.path) === 'c' || p.path === 'manifest')) this.slot = null;
    // The checker: what the change touched is as it was recorded; the rest did not move; no revision went back.
    const check = this.checks.get(e.id); const touched = new Set(e.parts.map((p) => p.path));
    for (const [p, f] of this.files) assert.equal(text(f.c), touched.has(p) ? text((dir < 0 ? check.before : check.after).get(p) ?? null) : around.get(p), `${dir < 0 ? 'undo' : 'redo'} left ${p} wrong`);
    for (const [p, r] of revs) if (this.files.get(p).c !== null) assert.ok(this.files.get(p).rev >= r, `the revision of ${p} went back`);
    for (const p of touched) if (['d', 's'].includes(kind(p)) && this.files.get(p).c !== null) assert.ok(this.files.get(p).rev > (revs.get(p) ?? 0), `the revision of ${p} did not rise`);
    if (dir < 0) for (const r of check.runs) if (!this.runs.some((x) => x.id === r)) assert.fail('a run was lost');
    return e;
  }

  // ---- changes, in both interfaces ---------------------------------------------------------------------------------
  /** Runs `make`, which fills parts, and hands them to the history; the checker takes its copy around it. */
  change(make) {
    this.settle(); const idsBefore = [...this.ids];
    const before = new Map([...this.files].map(([p, f]) => [p, copy(f.c)])); const runsBefore = this.runs; const parts = []; const runs = new Map();
    const revs = [...this.files].filter(([p]) => ['d', 's'].includes(kind(p))).map(([p, f]) => [p, f.rev]);
    const write = (path, c) => {
      const old = this.files.get(path); const p = { on: 'text', path, from: old?.v ?? 0, before: copy(this.content(path)), after: copy(c), revBefore: ['m', 'c'].includes(kind(path)) && old?.c ? old.rev : undefined, manifest: path === 'manifest' ? revs : undefined };
      if (c === null && kind(path) === 's') { const mine = (r) => `s:${r.slug}/${r.scen}` === path; if (this.on.runs) runs.set(path, this.runs.filter(mine)); this.runs = this.runs.filter((r) => !mine(r)); }
      p.to = this.put(path, c); parts.push(p); if (kind(path) === 'd') this.xml.set(path, copy(c)); if (kind(path) === 's') this.raise(path);
      if (isCanvas(path)) { const seen = this.current.has(path) && this.seen(this.current.get(path)); if (c === null) this.visible = this.visible.filter((x) => x !== path); reopen.push([path, seen && c !== null]); }
    };
    const reopen = [];
    const live = (path) => { const id = this.current.get(path); return id !== undefined && (this.studio || this.seen(id) || path === this.screen.d) ? this.canvases.get(id) : undefined; };
    const inPlace = (path, token, value, back = false) => { const c = live(path); const p = { on: 'in-place', path, canvas: c.id, from: c.v, token, back, before: c.c.name, after: value }; this.inPlace(c, token, value, !back); if (!this.on.onlyCurrent) for (const x of this.canvases.values()) if (x.path === path && x !== c) this.inPlace(x, token, value, !back); c.v = p.to = this.put(path, c.c); parts.push(p); };
    make({ write, live, inPlace }); for (const p of parts) if (p.path === 'manifest') p.ids = [idsBefore, [...this.ids]];
    const same = runsBefore.filter((r) => !this.runs.includes(r)).map((r) => r.id);
    const after = new Map([...this.files].map(([p, f]) => [p, copy(f.c)]));
    this.busy = { parts }; for (const [path] of reopen) this.leave(path); this.busy = null;
    this.push(parts, runs, { before, after, runs: same });
    for (const [path, seen] of reopen) if (seen) this.open(path);
    this.sweep();
  }
  /** One gesture on a canvas; a paste may be several commands and is still one change. */
  edit(path, times = 1, value = undefined) {
    this.settle();
    const before = new Map([[path, copy(this.content(path))]]); const c = this.open(path); const parts = [];
    for (let k = 0; k < times; k += 1) { const cmd = { before: copy(c.c.ed), after: [...c.c.ed, value ?? (this.k += 1)] }; c.st.length = c.i; c.st.push(cmd); c.i += 1; c.c.ed = copy(cmd.after); const from = c.v; const f = this.files.get(path); this.set(path, c.c, (this.n += 1), kind(path) === 'm' ? f.rev : f.rev + 1); c.v = this.n; parts.push({ on: 'canvas', path, canvas: c.id, from, to: c.v }); }
    this.push(parts, new Map(), { before, after: new Map([[path, copy(c.c)]]), runs: [] });
  }
  /** A field with a value not yet in the project. Moving, in any way, writes it first; it is one more change. */
  type(path) { this.settle(); this.open(path); this.typing = { path, value: `t${(this.k += 1)}` }; this.typed = this.typing; }
  settle() { const t = this.typing; if (t === null) return; this.typing = null; if (this.on.typed) this.edit(t.path, 1, t.value); }
  /** A modeler fails in the middle of a command: its diagram is opened again, and what it held to undo has gone. */
  lose(path) {
    this.settle(); const id = this.current.get(path); if (id === undefined) return; this.export_(path); const seen = this.seen(id);
    this.current.delete(path); this.pins.delete(id); this.canvases.delete(id); this.prune('a diagram had to be opened again'); if (seen) this.open(path);
  }
  catalog(ids, slugs, to = undefined) {
    this.settle(); if (!this.v3) this.toV3();
    const token = `r${(this.k += 1)}`; const slot = { catalog: new Map(this.paths('c').map((p) => [p, copy(this.content(p))])), processes: new Map() };
    this.change(({ write, live, inPlace }) => {
      for (const [p, how] of ids) write(p, how === 'delete' ? null : { x: this.k, link: this.content(p) ? this.content(p).link : this.ids.get(to ?? this.slugs()[this.k % this.slugs().length]) });
      for (const s of slugs) { const path = `d:${s}`; const was = copy(this.content(path)); if (live(path)) inPlace(path, token); else write(path, { ...was, rf: [...was.rf, token] }); slot.processes.set(path, { was, token, rev: this.files.get(path).rev }); }
    });
    slot.after = this.catalogText(); slot.truth = structuredClone(slot.catalog); this.slot = slot;
  }
  /** “Undo last catalog change” of Classic, as today: one level, the whole catalog, refused when a closed process was edited since. */
  undoLastCatalog() {
    const slot = this.slot; if (slot === null) return false; const onScreen = this.screen.d;
    assert.equal(this.catalogText(), slot.after, '“Undo last catalog change” would undo something else');
    for (const [p, x] of slot.processes) if (p !== onScreen && this.content(p) !== null && this.files.get(p).rev !== x.rev) return false;
    this.change(({ write, live, inPlace }) => {
      for (const p of new Set([...slot.catalog.keys(), ...this.paths('c')])) if (text(slot.catalog.get(p) ?? null) !== text(this.content(p))) write(p, slot.catalog.get(p) ?? null);
      for (const [p, x] of slot.processes) if (this.content(p) !== null) { if (p === onScreen && live(p)) inPlace(p, x.token, undefined, true); else write(p, x.was); }
    });
    // The checker: the catalog of before, less the links to processes that are gone.
    const live = this.slugs().map((s) => this.ids.get(s));
    for (const [p, c] of slot.truth) assert.equal(text(this.content(p)), text({ ...c, link: live.includes(c.link) ? c.link : null }), '“Undo last catalog change” put back something else');
    this.slot = null; return true;
  }
  deleteProcess(slug) {
    if (this.slugs().length < 2) return; this.settle(); const was = this.screen.d; const id = this.ids.get(slug) ?? 'none';
    this.change(({ write }) => {
      const m = copy(this.content('manifest')); m.order = m.order.filter((s) => s !== slug); delete m.names[slug]; write('manifest', m); write(`d:${slug}`, null);
      for (const p of this.paths('s')) if (p.startsWith(`s:${slug}/`)) write(p, null);
      for (const p of this.paths('m')) write(p, { ...this.content(p), gone: [...this.content(p).gone, slug] });
      for (const p of this.paths('c')) if (this.content(p).link === id) write(p, { ...this.content(p), link: null });
      if (this.screen.d === `d:${slug}`) this.screen.d = `d:${m.order[0]}`;
    });
    if (this.slot) { for (const c of this.slot.catalog.values()) if (c?.link === id) c.link = null; this.slot.after = this.catalogText(); }
    if (!this.studio && this.screen.d !== was) { this.leave(this.screen.d); this.import_(this.screen.d); this.sweep(); } // as opening it
  }
  createProcess() { const slug = `P${(this.k += 1)}`; this.change(({ write }) => { const m = copy(this.content('manifest')); m.order.push(slug); m.names[slug] = slug; if (this.v3) this.give(slug); write('manifest', m); write(`d:${slug}`, { ed: [this.k], rf: [] }); write(`s:${slug}/as-is`, { x: 0 }); }); }
  /** Only Studio has it. */
  renameProject() { this.change(({ write }) => write('manifest', { ...this.content('manifest'), title: `N${(this.k += 1)}` })); }
  renameProcess(slug) { this.change(({ write }) => { const m = copy(this.content('manifest')); m.names[slug] = `N${(this.k += 1)}`; m.order.reverse(); write('manifest', m); }); }
  renameMap(path) { this.change(({ write, live, inPlace }) => { const name = `N${(this.k += 1)}`; if (live(path)) inPlace(path, name, name); else write(path, { ...this.content(path), name }); }); }
  toggleMap() { const p = 'm:2'; if (this.content(p) === null) this.change(({ write }) => write(p, { ed: [], name: 'two', gone: [] })); else { this.change(({ write }) => write(p, null)); if (this.screen.m === p) this.screen.m = null; } }
  /** as-is ← to-be ← best: each inherits from the one before. */
  scenario(slug, how) {
    const [name, base] = { edit: ['as-is'], base: ['as-is'], child: ['to-be', 'as-is'], 'to-be': ['to-be', 'as-is'], best: ['best', 'to-be'] }[how]; const p = `s:${slug}/${name}`; const gone = !['edit', 'child'].includes(how) && this.content(p) !== null;
    this.change(({ write }) => write(p, gone ? null : { x: (this.k += 1), ...(base ? { base } : {}) }));
  }

  // ---- windows -----------------------------------------------------------------------------------------------------
  toStudio() {
    if (this.studio) return; this.settle(); this.studio = true; this.visited = true; this.visible = [this.screen.m ?? this.screen.d];
    if (this.on.pinned) this.pins = new Set([this.current.get(this.screen.d), this.current.get(this.screen.m)].filter((x) => x !== undefined));
  }
  /** Classic shows what Studio had in front; leaving and coming back to the same place is not leaving it. */
  toClassic(front) {
    if (!this.studio) return; this.settle(); this.studio = false;
    if (this.content(this.screen.d) === null) this.screen.d = `d:${this.slugs()[0]}`; if (this.screen.m && this.content(this.screen.m) === null) this.screen.m = null;
    const place = front ?? this.visible[0] ?? this.screen.m ?? this.screen.d;
    if (kind(place) === 'm') this.screen.m = place; else this.screen = { d: place, m: null };
    this.visible = []; this.pins.clear(); this.open(this.screen.d); if (this.screen.m) this.open(this.screen.m); this.sweep(); for (const id of [...this.canvases.keys()]) if (this.idle(id)) this.close(id);
  }
  close(id) { const c = this.canvases.get(id); if (this.current.get(c.path) === id) this.export_(c.path); if (this.current.get(c.path) === id) this.current.delete(c.path); this.canvases.delete(id); }
  show(path) { this.settle(); this.visible = [path, ...this.visible.filter((x) => x !== path)].slice(0, 2); this.open(path); }
  hide(path) { this.settle(); this.visible = this.visible.filter((x) => x !== path); const id = this.current.get(path); if (id !== undefined && this.idle(id)) this.close(id); }
  /** Another diagram or map in Classic: a new canvas with an empty ⌘Z, as today. */
  classicOpen(path) {
    this.settle();
    const old = kind(path) === 'm' ? this.screen.m : this.screen.d;
    if (kind(path) === 'd') { const m = this.screen.m; this.screen.m = null; if (m) this.leave(m); if (old === path) return; }
    if (old === path) return; if (kind(path) === 'm') this.screen.m = path; else this.screen.d = path; if (old) this.leave(old); this.leave(path); this.import_(path); this.sweep();
  }
  classicUndo() {
    this.settle();
    const path = this.screen.m ?? this.screen.d; const c = this.open(path); if (c.i === 0) return; const last = this.back.at(-1);
    c.c.ed = copy(c.st[(c.i -= 1)].before); const f = this.files.get(path); const rev = kind(path) === 'm' ? f.rev : f.rev + 1;
    const p = last?.parts.length === 1 ? last.parts[0] : undefined;
    if (p?.on === 'canvas' && p.canvas === c.id && p.to === c.v) { c.v = p.from; this.set(path, c.c, p.from, rev); this.back.pop(); this.fwd.push(last); return; }
    const own = this.on.newVersion ? undefined : [...this.back].reverse().find((e) => e.parts.some((q) => q.on === 'canvas' && q.canvas === c.id));
    if (own) { this.back = this.back.filter((e) => e !== own); this.dropped += 1; this.said.push([1, 'undone in Classic']); const q = own.parts.find((x) => x.canvas === c.id); c.v = q.from; this.set(path, c.c, q.from, rev); } else { c.v = this.n += 1; this.set(path, c.c, c.v, rev); }
    this.prune();
  }
  classicRedo() {
    this.settle();
    const path = this.screen.m ?? this.screen.d; const c = this.open(path); if (c.i >= c.st.length) return; const before = new Map([[path, copy(c.c)]]); const from = c.v; c.c.ed = copy(c.st[c.i++].after);
    const f = this.files.get(path); c.v = this.n += 1; this.set(path, c.c, c.v, kind(path) === 'm' ? f.rev : f.rev + 1); this.push([{ on: 'canvas', path, canvas: c.id, from, to: c.v }], new Map(), { before, after: new Map([[path, copy(c.c)]]), runs: [] });
  }

  /** The memory of what is kept, counted without the history: every text and every waiting run, equal ones once. */
  weight() {
    const once = new Set(); const add = (x) => { if (x !== undefined) once.add(JSON.stringify(x)); };
    [this.back, this.fwd].flat().forEach((e) => { e.parts.filter((p) => p.on === 'text').forEach((p) => { add(p.before); add(p.after); }); [...e.runs.values()].forEach(add); });
    let n = 0; once.forEach((t) => { n += 2 * t.length; }); return n;
  }

  // ---- always true -------------------------------------------------------------------------------------------------
  check() {
    for (const p of this.paths('d')) assert.equal(text(this.content(p)), text(this.files.get(p).c), `${p}: the text of the file is behind`);
    for (const [path, id] of this.current) { const c = this.canvases.get(id); assert.ok(c, `no canvas for ${path}`); assert.equal(c.v, this.version(path), `${path}: the canvas is at another version`); assert.equal(text(c.c), text(this.content(path)), `${path}: the canvas shows something else`); }
    if (!this.dirty) { assert.equal(this.all(), this.saved, 'shown as saved, and it is not'); assert.equal(this.runIds(), this.savedRuns, 'shown as saved, with runs that are not'); }
    for (const r of this.runs) if (this.current_(r)) assert.equal(r.of, text([this.content(`d:${r.slug}`), this.resolved(`s:${r.slug}/${r.scen}`)]), 'a run shown as up to date for another content');
    const entries = this.back.length + this.fwd.length; assert.ok(entries <= this.limits.entries, 'too many entries'); assert.ok(entries <= 1 || this.weight() <= this.limits.bytes, 'too many bytes');
    assert.ok(this.canvases.size <= this.limits.canvases + 4, `too many canvases: ${this.canvases.size}`);
    if (!this.visited) { assert.equal(entries, 0, 'a history before the first visit'); assert.ok(this.canvases.size <= 2, 'more canvases than today'); }
    // Ids: every process has one from version 3 on, it is the first it had, and every link finds its process.
    if (this.v3) for (const s of this.slugs()) { const id = this.ids.get(s); assert.ok(id, `${s} has no id`); if (!this.idSeen.has(s)) this.idSeen.set(s, id); assert.equal(id, this.idSeen.get(s), 'a process has another id'); }
    for (const p of this.paths('c')) { const to = this.content(p).link; assert.ok(to === null || this.slugs().some((s) => this.ids.get(s) === to), 'a link to a process that is not there'); }
    // A value typed is in the field or was written.
    if (this.typed && this.typing === null) { const { path, value } = this.typed; this.typed = null; assert.ok([...this.truth].some(([k, c]) => k.startsWith(`${path}@`) && c.includes(`"${value}"`)), 'a typed value was dropped'); }
    // In Studio, the one that waited at this version is shown, not another one imported.
    if (this.studio) for (const [path, id] of this.current) if (!this.known.has(id)) assert.ok(![...this.canvases.values()].some((c) => c.path === path && c.id !== id && this.known.has(c.id) && c.v === this.version(path)), `${path}: imported again with one waiting`);
    this.known = new Set(this.canvases.keys());
    // Entries that went, counted from outside. Only what could be redone goes without a word, and only for a new change.
    const now = new Set([...this.back, ...this.fwd].map((e) => e.id)); const fresh = this.checks.size > this.before.offered; const said = this.said.reduce((n, [k]) => n + k, 0);
    const lost = [...this.checks.keys()].filter((id) => !now.has(id) && !this.before.lost?.has(id)); const quiet = fresh ? lost.filter((id) => this.before.fwd.has(id)).length : 0;
    assert.ok(said - this.before.said >= lost.length - quiet && said - this.before.said <= lost.length, 'something left without a word');
    this.before = { fwd: new Set(this.fwd.map((e) => e.id)), offered: this.checks.size, said, lost: new Set([...(this.before.lost ?? []), ...lost]) };
  }
}

// ---- random sequences ------------------------------------------------------------------------------------------------
const dice = (seed) => { let x = seed * 7919 + 1; return (k) => (x = (x * 48271) % 2147483647) % k; };
const seenOps = new Map(); const note = (name) => seenOps.set(name, (seenOps.get(name) ?? 0) + 1);
const pick = (d, list) => list[d(list.length)];
/** A change both interfaces can make. */
function project(w, d, k) {
  const slug = pick(d, w.slugs()); const some = () => w.slugs().filter(() => d(2));
  switch (k) {
    case 0: return w.catalog([[`c:${1 + d(3)}`, pick(d, ['put', 'put', 'delete'])]], some());
    case 1: return w.catalog([['c:1', 'put'], ['c:2', 'put']], w.slugs());
    case 2: return w.scenario(slug, pick(d, ['edit', 'edit', 'child', 'to-be', 'to-be', 'best', 'base']));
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
function play(on, seed, steps) {
  const d = dice(seed); const w = new World(on, { entries: pick(d, [3, 8, 100]), bytes: pick(d, [900, 4000, 1e9]), canvases: pick(d, [2, 3, 4, 12]), v2: d(3) === 0 }); const log = [];
  const act = (name, run) => { log.push(name); if (on === ALL) note(name); run(); w.check(); };
  try {
    for (let i = 0; i < steps; i += 1) {
      if (d(12) === 0) { act(w.studio ? 'to Classic' : 'to Studio', () => (w.studio ? w.toClassic(d(2) ? undefined : pick(d, [...w.paths('d'), ...w.paths('m')])) : w.toStudio())); continue; }
      if (d(60) === 0) { act('reload', () => w.reload()); continue; }
      if (d(3) === 0) { const k = d(PROJECT.length); act(PROJECT[k], () => project(w, d, k)); continue; }
      if (d(25) === 0) { act('a value half typed', () => w.type(w.studio ? w.visible.find((p) => kind(p) === 'd') ?? pick(d, w.paths('d')) : w.screen.d)); continue; }
      if (d(60) === 0) { act('a modeler fails', () => w.lose(pick(d, [...w.current.keys()]))); continue; }
      if (d(60) === 0) { // The catalog of before has a link that the catalog of now does not, and its process goes and returns.
        const slug = pick(d, w.slugs()); if (!w.studio && w.slugs().length > 1) { act('catalog', () => w.catalog([['c:4', 'delete']], [])); act('catalog', () => w.catalog([['c:4', 'put']], [])); act('catalog', () => w.catalog([['c:4', 'delete']], []));
          const to = w.slot.catalog.get('c:4').link; act('delete process', () => w.deleteProcess(w.slugs().find((s) => w.ids.get(s) === to) ?? slug)); act('to Studio', () => w.toStudio()); act('undo', () => w.move(-1)); act('to Classic', () => w.toClassic()); act('Classic: undo last catalog change', () => w.undoLastCatalog()); }
        continue; }
      if (d(60) === 0) { // A role points to a new process; Classic takes back something older, and the entry of the role leaves.
        const x = pick(d, w.slugs()); act('to Studio', () => w.toStudio()); act('edit', () => w.edit(`d:${x}`)); act('create process', () => w.createProcess()); act('catalog', () => w.catalog([[`c:n${w.k}`, 'put']], [x], w.slugs().at(-1)));
        act('to Classic', () => w.toClassic(`d:${x}`)); act('Classic: ⌘Z', () => w.classicUndo()); act('to Studio', () => w.toStudio()); if (w.back.length) act('undo', () => w.move(-1));
        continue; }
      if (d(60) === 0) { // Classic takes back one command of a paste of three.
        const x = `d:${pick(d, w.slugs())}`; act('to Studio', () => w.toStudio()); act('edit', () => w.edit(x)); act('edit', () => w.edit(x, 3)); act('to Classic', () => w.toClassic(x)); act('Classic: ⌘Z', () => w.classicUndo());
        act('to Studio', () => w.toStudio()); if (w.back.length) act('undo', () => w.move(-1)); if (w.fwd.length) act('redo', () => w.move(1));
        continue; }
      if (d(60) === 0) { // Classic takes back something older than what waits to be redone.
        const x = `d:${pick(d, w.slugs())}`; act('to Studio', () => w.toStudio()); act('edit', () => w.edit(x)); act('scenario', () => w.scenario(x.slice(2), 'edit')); act('edit', () => w.edit(x)); act('undo', () => w.move(-1));
        act('to Classic', () => w.toClassic(x)); act('Classic: ⌘Z', () => w.classicUndo()); act('to Studio', () => w.toStudio()); if (w.fwd.length) act('redo', () => w.move(1));
        continue; }
      if (d(60) === 0 && w.slugs().length > 1) { // Left and opened again in Classic: one modeler is set aside at the version of the new one, and then a role changes in place.
        const [x, y] = w.slugs().map((slug) => `d:${slug}`); act('to Studio', () => w.toStudio()); act('edit', () => w.edit(x)); act('to Classic', () => w.toClassic(x)); act('Classic: open', () => w.classicOpen(y)); act('Classic: open', () => w.classicOpen(x));
        act('catalog', () => w.catalog([['c:1', 'put']], [x.slice(2)])); act('to Studio', () => w.toStudio()); for (let k = 0; k < 2 && w.back.length; k += 1) act('undo', () => w.move(-1));
        continue; }
      if (!w.v3 && d(6) === 0) { // From before version 3 and back.
        act('to Studio', () => w.toStudio()); act('rename process', () => w.renameProcess(pick(d, w.slugs()))); act('catalog', () => w.catalog([['c:1', 'put']], []));
        for (let k = 0; k < 2 && w.back.length; k += 1) act('undo', () => w.move(-1)); for (let k = 0; k < 2 && w.fwd.length; k += 1) act('redo', () => w.move(1));
        continue; }
      if (d(60) === 0) { // Two short sequences that chance alone seldom makes.
        const slug = pick(d, w.slugs()); if (w.content(`s:${slug}/to-be`) === null) act('scenario', () => w.scenario(slug, 'child'));
        if (d(2)) { act('scenario', () => w.scenario(slug, 'edit')); act('run', () => w.run(slug, w.scenarios(slug).indexOf(`s:${slug}/to-be`))); act('to Studio', () => w.toStudio()); if (w.back.length) act('undo', () => w.move(-1)); } // the run of the child, its base undone
        else { act('scenario', () => w.scenario(slug, 'to-be')); act('scenario', () => w.scenario(slug, 'child')); act('save', () => w.save()); act('scenario', () => w.scenario(slug, 'to-be')); act('scenario', () => w.scenario(slug, 'child')); } // the same name, another content
        continue; }
      if (w.studio && d(40) === 0) { act('rename project', () => w.renameProject()); continue; }
      if (w.studio) {
        const path = pick(d, [...w.paths('d'), ...w.paths('m')]); const k = d(8);
        if (k < 2) act('edit', () => w.edit(path, 1 + (d(5) === 0 ? 2 : 0)));
        else if (k < 5) { const e = w.back.at(-1); if (on === ALL && e?.parts.some((p) => p.canvas && [...w.canvases.values()].filter((c) => c.path === p.path && c.v === p.to).length > 1)) note('undo with two canvases at that version'); act('undo', () => w.move(-1)); } else if (k < 7) act('redo', () => w.move(1)); else act('show or hide', () => (d(3) ? w.show(path) : w.hide(path)));
      } else {
        const k = d(9);
        if (k < 2) act('Classic: edit', () => w.edit(w.screen.m ?? w.screen.d)); else if (k < 4) act('Classic: ⌘Z', () => w.classicUndo()); else if (k < 5) act('Classic: ⇧⌘Z', () => w.classicRedo());
        else if (k < 7) act('Classic: open', () => w.classicOpen(pick(d, [...w.paths('d'), ...w.paths('m')]))); else if (k < 8) act('Classic: undo last catalog change', () => w.undoLastCatalog());
        else act('listener fails', () => { w.failing = true; w.catalog([['c:1', 'put']], []); w.failing = false; });
      }
    }
    // To the end and back: everything still offered is exact.
    if (!w.studio) act('to Studio', () => w.toStudio());
    while (w.back.length) act('undo', () => w.move(-1)); while (w.fwd.length) act('redo', () => w.move(1));
    if (on === ALL) for (const [, why] of w.said) note(`left: ${why}`);
    return null;
  } catch (error) { if (error.name !== 'AssertionError') throw error; return { seed, why: error.message.split('\n')[0], log }; }
}
/** R1: the same steps in Classic, in a session that never opens Studio and in one that visits it in between and changes nothing. */
function twins(on, seed, steps) {
  const d = dice(seed); const limits = { entries: pick(d, [3, 100]), bytes: pick(d, [900, 1e9]), canvases: pick(d, [2, 3, 12]), v2: d(3) === 0 }; const plain = new World(on, limits); const visits = new World(on, limits);
  const state = (w) => text([w.all(), w.runIds(), w.dirty, w.token(), w.slot === null, w.screen, ...[w.screen.d, w.screen.m].map((p) => { const c = p && w.canvases.get(w.current.get(p)); return c ? [c.i, c.st.length] : null; })]);
  try {
    for (let i = 0; i < steps; i += 1) {
      if (d(6) === 0) { const at = visits.screen.m ?? visits.screen.d; visits.toStudio(); for (let j = d(5); j > 0; j -= 1) visits.show(pick(d, [...visits.paths('d'), ...visits.paths('m')])); visits.toClassic(at); if (on === ALL) note('visit that changes nothing'); }
      const k = d(18); const seed2 = d(1e9) + 1; visits.failing = d(20) === 0;
      for (const w of [plain, visits]) { const own = dice(seed2); if (k < 10) project(w, own, k); else if (k < 12) w.edit(w.screen.m ?? w.screen.d); else if (k < 14) w.classicUndo(); else if (k < 15) w.classicRedo(); else if (k < 17) w.classicOpen(pick(own, [...w.paths('d'), ...w.paths('m')])); else w.undoLastCatalog(); }
      visits.failing = false; if (process.env.SEED) { const [a, b] = [state(plain), state(visits)]; if (a !== b) console.log(k, visits.canvases.size, limits, '\n', a, '\n', b); } assert.equal(state(visits), state(plain), 'Classic behaves differently after a visit'); visits.check(); plain.check();
    }
    return null;
  } catch (error) { if (error.name !== 'AssertionError') throw error; return { seed, why: error.message.split('\n')[0], log: [] }; }
}
const ALL = Object.fromEntries(Object.keys(RULES).map((k) => [k, true]));
function trial(on, count, steps) { let wrong = 0; let first = null; for (let seed = 1; seed <= count; seed += 1) for (const f of [play(on, seed, steps), twins(on, seed, steps)]) if (f) { wrong += 1; if (!first || (f.log.length && f.log.length < first.log.length)) first = f; } return { wrong, first }; }

if (process.env.SEED) { console.log(play(ALL, Number(process.env.SEED), 40), twins(ALL, Number(process.env.SEED), 40)); process.exit(); }
const count = Number(process.argv[2] ?? 2000); const steps = Number(process.argv[3] ?? 40);
const good = trial(ALL, count, steps);
console.log(`all the rules: ${count} sequences of ${steps} steps and ${count} pairs with and without a visit, ${good.wrong} wrong`);
if (good.first) console.log(good.first.seed, good.first.why, good.first.log.slice(-14).join(' > '));
console.log([...seenOps].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `  ${k}: ${n}`).join('\n'));
let silent = 0;
for (const [rule, says] of Object.entries(RULES)) { const { wrong, first } = trial({ ...ALL, [rule]: false }, Math.min(count, 600), steps); if (!wrong) silent += 1; console.log(`without “${says}”: ${wrong} wrong${first ? `, e.g. ${first.why}` : ''}`); }
const old = Object.fromEntries(Object.keys(RULES).map((k) => [k, k === 'setAside']));
console.log(`the rules of 7aacc95c: ${trial(old, Math.min(count, 600), steps).wrong} wrong`);
assert.equal(good.wrong, 0); assert.equal(silent, 0, 'a rule that nothing needs');
