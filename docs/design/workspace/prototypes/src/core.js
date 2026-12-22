/* State, diagram, shared views. A shell (shell-*.js) decides where each view goes. */
const Q = new URLSearchParams(location.search);
const S = { lang: Q.get('lang') ?? 'en', theme: Q.get('theme') ?? 'lila-light', density: Q.get('density') ?? 'normal', data: Q.get('data') ?? 'hotel', long: Q.has('long'), marks: Q.get('marks') !== '0', state: Q.get('state') ?? 'ready',
  sel: null, multi: [], heat: true, tokens: true, rtab: 'tasks', scen: 'AS-IS', ran: false, cmp: null, edits: 0, scope: 'all', basis: 'i', filter: {}, closed: {}, fold: {}, sort: {}, miss: null };
/* ---- helpers ---- */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const key = (mac, other) => (MAC ? mac : other);
const P = { process: 'M3 5h6v5H3zM15 14h6v5h-6zM9 7.500h6a3 3 0 0 1 3 3V14', role: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M4 21c0-4 3.500-6.500 8-6.500s8 2.500 8 6.500', unit: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4', system: 'M3 4h18v12H3zM8 21h8M12 16v5', note: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', document: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', risk: 'M12 3l10 18H2zM12 10v5M12 17.500v1', control: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM8.500 12l2.500 2.500 4.500-5', position: 'M4 8h16v12H4zM9 8V4h6v4M4 13h16', person: 'M12 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6M6 20c0-3.500 2.500-5.500 6-5.500s6 2 6 5.500M3 3h18v18H3z', scale: 'M4 20V4M4 20h16M8 16v-3M12 16V9M16 16V6', mid: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10', flow: 'M3 12h16M14 7l5 5-5 5', lane: 'M3 5h18v14H3zM8 5v14', register: 'M4 5h16v14H4zM4 10h16M4 14.500h16M8.500 10v9', heat: 'M3 3h5.500v5.500H3zM9.500 3H15v5.500H9.500zM16 3h5v5.500h-5zM3 9.500h5.500V15H3zM9.500 9.500H15V15H9.500zM16 9.500h5V15h-5zM3 16h5.500v5H3zM9.500 16H15v5H9.500z', raci: 'M4 4h16v16H4zM4 9h16M4 14.500h16M10 4v16M15 4v16', tree: 'M4 4h7v4H4zM13 10h7v4h-7zM13 16h7v4h-7zM7 8v10h6M7 12h6', matrix: 'M4 4h16v16H4zM12 4v16M4 12h16M14.500 16l1.500 1.500 2.500-3', undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h4', pause: 'M8 5v14M16 5v14', reset: 'M6 5v14M19 5l-9 7 9 7z', swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4', bar: 'M4 20h16M7 20v-7M12 20V6M17 20v-10', del: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  start: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14', end: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14', timer: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14M12 8v4l3 2', task: 'M3 6h18v12H3z', user: 'M3 6h18v12H3zM7 10h4M7 13h7', service: 'M3 6h18v12H3zM8 9l3 3-3 3M13 15h4', call: 'M3 6h18v12H3zM12 9v6M9 12h6', xor: 'M12 3l9 9-9 9-9-9zM9 9l6 6M15 9l-6 6', and: 'M12 3l9 9-9 9-9-9zM12 8v8M8 12h8', table: 'M3 5h18v14H3zM3 10h18M9 5v14', close: 'M6 6l12 12M18 6L6 18', back: 'M14 5l-7 7 7 7', fwd: 'M10 5l7 7-7 7', down: 'M6 9l6 6 6-6', play: 'M7 5l12 7-12 7z', find: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', more: 'M5 12h.1M12 12h.1M19 12h.1', check: 'M5 12l5 5 9-10' };
const ico = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] ?? P.table}"/></svg>`;
const oIco = (o) => ico(o.t === 'el' ? o.kind : o.t);
/** Honest labels: nothing planned or new is shown as if it existed. */
const mark = (kind, n = '') => (S.marks ? `<span class="mark ${kind}">${kind === 'planned' ? T('planned', 'previsto') + (n ? ' ' + n : '') : T('new', 'nuevo')}</span>` : '');
const btn = (a, label, cls = '', extra = '') => `<button type="button" class="b ${cls}" data-a="${esc(a)}" ${extra}>${label}</button>`;
/** A reference is always a link: click selects it, double click or ⌘-click opens its page. */
const link = (k, cls = '') => { const o = get(k); return o ? `<button type="button" class="lnk ${cls}" data-go="${k}" title="${esc(nm(o))}">${esc(nm(o))}</button>` : `<span class="missing">${esc(k.split(':')[1])}</span>`; };
const bandChip = (v) => (v ? `<span class="band b${band(v)}">${v} ${bandName(v)}</span>` : `<span class="muted">${T('Not assessed', 'Sin evaluar')}</span>`);
const sec = (id, title, body, extra = '') => `<section class="sec${S.closed[id] ? ' closed' : ''}"><h3><button type="button" class="sec-h" data-a="sec:${id}" aria-expanded="${!S.closed[id]}">${ico('down')}${title}</button>${extra}</h3>${S.closed[id] ? '' : `<div class="sec-b">${body}</div>`}</section>`;
const row = (label, field) => `<div class="fr"><span class="fl">${label}</span><div class="fv">${field}</div></div>`;
const where = (o) => (['el', 'flow', 'lane'].includes(o.t) ? nm(get(o.proc)) : typeName(o));

/* ---- diagram ---- */
const CW = 130; const LH = 128; const VIEW = {};
function geo(p) {
  if (p.large) return { w: 10560, h: 570, large: true };
  const cols = Math.max(...p.els.map((e) => e.col)) + 1; const box = new Map();
  for (const e of p.els) {
    const act = isAct(e); const w = act ? Math.min(CW - 8, Number(e.w) || 100) : e.kind === 'xor' || e.kind === 'and' ? 48 : 34; const h = act ? 72 : e.kind === 'xor' || e.kind === 'and' ? 48 : 34;
    const cx = 40 + 30 + e.col * CW + 58; const cy = e.lane * LH + LH / 2; box.set(e.id, { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy });
  }
  return { w: 40 + 26 + cols * CW, h: p.lanes.length * LH, box };
}
function route(a, b, from) {
  if (Math.abs(a.cx - b.cx) < 2) return a.cy < b.cy ? [[a.cx, a.y + a.h], [b.cx, b.y]] : [[a.cx, a.y], [b.cx, b.y + b.h]];
  if (Math.abs(a.cy - b.cy) < 2) return [[a.x + a.w, a.cy], [b.x, b.cy]];
  if (from.kind === 'xor' || from.kind === 'and') return [[a.cx, b.cy < a.cy ? a.y : a.y + a.h], [a.cx, b.cy], [b.x, b.cy]];
  const mx = b.x - 14; return [[a.x + a.w, a.cy], [mx, a.cy], [mx, b.cy], [b.x, b.cy]];
}
function wrap(name, max = 15, lines = 3) {
  const out = ['']; for (const w of name.split(' ')) { if ((out.at(-1) + ' ' + w).trim().length > max && out.at(-1)) out.push(w); else out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); }
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].slice(0, max - 1) + '…'; } return out;
}
const text = (x, y, lines, cls = '', anchor = 'middle') => `<text class="${cls}" x="${x}" y="${y - (lines.length - 1) * 7}" text-anchor="${anchor}">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? 14 : 0}">${esc(l)}</tspan>`).join('')}</text>`;
function drawLarge(p) {
  const shape = ([id, k, n, x, y, w, h]) => {
    const kk = `el:${p.id}/${id}`; const sel = S.sel === kk;
    if (k === 'p') return `<rect class="pool" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    if (k === 'l') return `<rect class="lane" x="${x}" y="${y}" width="${w}" height="${h}"/><text class="lane-t" transform="translate(${x + 18} ${y + h / 2}) rotate(-90)" text-anchor="middle">${esc(n)}</text>`;
    const body = k === 't' ? `<rect class="nd" x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/>${text(x + w / 2, y + h / 2 + 4, wrap(n))}` : k === 'x' ? `<path class="nd" d="M${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}L${x} ${y + h / 2}z"/>` : `<circle class="nd${k === 'e' ? ' thick' : ''}" cx="${x + w / 2}" cy="${y + h / 2}" r="${w / 2}"/>${text(x + w / 2, y + h + 14, [n])}`;
    return `<g class="el${sel ? ' sel' : ''}" data-go="${kk}">${body.replace('class="nd"', get(kk)?.kind === 'call' ? 'class="nd thick"' : 'class="nd"')}${sel ? `<rect class="ring" x="${x - 5}" y="${y - 5}" width="${w + 10}" height="${h + 10}" rx="${k === 't' ? 11 : 3}"/>` : ''}</g>`;
  };
  return `${DATA_LARGE.s.map(shape).join('')}${DATA_LARGE.e.map((e) => { const d = []; for (let i = 0; i < e.length; i += 2) d.push(`${e[i]} ${e[i + 1]}`); return `<path class="fl-line" marker-end="url(#arrow)" d="M${d.join('L')}"/>`; }).join('')}`;
}
/** mode: '' | 'time' (Simulate labels) | 'heat' (Results) | 'delta' (Compare). */
function drawProcess(p, mode, scen = S.scen) {
  if (p.large) return drawLarge(p);
  const g = geo(p); const byId = new Map(p.els.map((e) => [e.id, e])); const out = [];
  out.push(`<rect class="pool" x="40" y="0" width="${g.w - 40}" height="${g.h}"/>`);
  p.lanes.forEach((l, i) => out.push(`<rect class="lane" x="40" y="${i * LH}" width="${g.w - 40}" height="${LH}"/><g class="lnh${S.sel === `lane:${p.id}/${i}` ? ' sel' : ''}" data-go="lane:${p.id}/${i}"><rect class="lane-h" x="40" y="${i * LH}" width="26" height="${LH}"/><text class="lane-t" transform="translate(57 ${i * LH + LH / 2}) rotate(-90)" text-anchor="middle">${esc(l)}</text></g>`));
  for (const [f, to, label] of p.edges) {
    const pts = route(g.box.get(f), g.box.get(to), byId.get(f)); const fk = `flow:${p.id}/${f}>${to}`; const d = `M${pts.map((q) => q.join(' ')).join('L')}`; out.push(`<g class="flw${S.sel === fk ? ' sel' : ''}" data-go="${fk}"><path class="fl-hit" d="${d}"/><path class="fl-line" marker-end="url(#arrow)" d="${d}"/></g>`);
    if (label) { const [a, b] = pts; out.push(a[0] === b[0] ? text(a[0] + 8, (a[1] + b[1]) / 2 + 4, [label === 'Yes' ? T('Yes', 'Sí') : 'No'], 'el-t', 'start') : text(a[0] + 14, a[1] - 7, [label === 'Yes' ? T('Yes', 'Sí') : 'No'], 'el-t')); }
  }
  const run = RUN[scen].el; const waits = Object.values(run).map((r) => r[0]); const top = Math.max(...waits); const base = RUN[S.scen].el;
  /** A label goes on the side no flow uses. */
  const up = (e) => p.edges.some((x) => x[0] === e.id && byId.get(x[1]).lane < e.lane);
  for (const e of p.els) {
    const b = g.box.get(e.id); const sel = S.sel === e.k || S.multi.includes(e.k); const w = mode === 'heat' || mode === 'delta' ? run[e.id]?.[0] : undefined;
    const heat = w === undefined || p.id !== 'checkin' ? '' : w > run[e.id][2] ? ' h3' : w > run[e.id][2] * 0.4 ? ' h2' : ' h1';
    const prob = mode === '' && problems().some((q) => q.on === e.k);
    let s = '';
    if (isAct(e)) {
      s = `<rect class="nd${e.kind === 'call' ? ' thick' : ''}${heat}" ${e.colour && !heat ? `style="fill:color-mix(in srgb,${e.colour} 45%,var(--diagram-fill))"` : ''} x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8"/>${e.kind === 'user' || e.kind === 'service' ? `<g transform="translate(${b.x + 4} ${b.y + 3}) scale(.62)" class="nd-i">${`<path d="${e.kind === 'user' ? 'M12 5a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7M5 20c0-3.500 3-5.500 7-5.500s7 2 7 5.500' : 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 3v4M12 17v4M3 12h4M17 12h4'}"/>`}</g>` : ''}${e.kind === 'call' ? `<path class="nd-i" d="M${b.cx - 6} ${b.y + b.h - 15}h12v12h-12zM${b.cx} ${b.y + b.h - 12}v6M${b.cx - 3} ${b.y + b.h - 9}h6"/>` : ''}${text(b.cx, b.cy + (e.kind === 'call' ? 0 : 5), S.typing === e.k ? [''] : wrap(nm(e)), heat ? 'on-heat' : '')}`;
      if (mode === 'time' && e.dur) s += `<g class="tagv"><rect x="${b.cx - 28}" y="${b.y + b.h + 4}" width="56" height="17"/>${text(b.cx, b.y + b.h + 16.500, [`${e.dur} min`], 'mono')}</g>`;
      if (w !== undefined && p.id === 'checkin') s += `<g class="tagv"><rect x="${b.cx - 48}" y="${b.y + b.h + 4}" width="96" height="17"/>${text(b.cx, b.y + b.h + 16.500, [mode === 'delta' ? (w === base[e.id][0] ? '=' : `${w > base[e.id][0] ? '+' : '−'}${Math.abs(w - base[e.id][0]).toFixed(1)} min`) : `${T('wait', 'espera')} ${w} min`], 'mono')}</g>`;
    } else if (e.kind === 'xor') s = `<path class="nd" d="M${b.cx} ${b.y}L${b.x + b.w} ${b.cy}L${b.cx} ${b.y + b.h}L${b.x} ${b.cy}z"/><path class="nd-i bold" d="M${b.cx - 7} ${b.cy - 7}l14 14M${b.cx + 7} ${b.cy - 7}l-14 14"/>${text(b.cx, up(e) ? b.y + b.h + 19 : b.y - 8, [nm(e)], 'el-t')}`;
    else s = `<circle class="nd${e.kind === 'end' ? ' thick' : ''}" cx="${b.cx}" cy="${b.cy}" r="17"/>${e.kind === 'timer' ? `<path class="nd-i" d="M${b.cx} ${b.cy - 8}v8l5 4"/>` : ''}${text(b.cx, p.edges.some((x) => x[1] === e.id && byId.get(x[0]).lane > e.lane) ? b.y - 8 : b.y + b.h + 15, wrap(nm(e), 16, 2), 'el-t')}`;
    if (mode === 'heat' && w === top && w > 0 && p.id === 'checkin') s += `<g class="btl"><rect x="${b.cx - 42}" y="${b.y - (S.tokens ? 28 : 21)}" width="84" height="17"/>${text(b.cx, b.y - (S.tokens ? 15.5 : 8.5), [T('Bottleneck', 'Cuello de botella')], 'btl-t')}</g>`;
    if (prob) s += `<g class="flag"><circle cx="${b.x + b.w - 3}" cy="${b.y + 3}" r="8"/><path d="M${b.x + b.w - 3} ${b.y - 1.500}v5M${b.x + b.w - 3} ${b.y + 6}v1"/></g>`;
    if (sel) s += `<rect class="ring" x="${b.x - 5}" y="${b.y - 5}" width="${b.w + 10}" height="${b.h + 10}" rx="${isAct(e) ? 11 : 3}"/>`;
    out.push(`<g class="el${sel ? ' sel' : ''}" data-go="${e.k}" role="img" aria-label="${esc(`${typeName(e)}: ${nm(e)}`)}">${s}</g>`);
    if (S.sel === e.k && !S.multi.length && S.pad !== false && mode === '' && !S.readonly && isAct(e)) out.push(pad(b));
  }
  return out.join('');
}
/** The context pad stands above the shape, in the gap between lanes, so it never covers the next one. */
const pad = (b) => { const x = b.cx - 58; const y = b.y - 37; const it = [['append:task', T('Append a task', 'Añadir una tarea'), 'M6 9h16v10H6zM14 11.500v5M11.500 14h5'], ['append:xor', T('Append a gateway', 'Añadir una compuerta'), 'M14 6.500l7.500 7.500-7.500 7.500-7.500-7.500zM14 11v6M11 14h6'], ['append:end', T('Append an end', 'Añadir un fin'), 'M14 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14z'], ['remove', T('Delete', 'Eliminar'), 'M8 9.500h12M12 9.500V7h4v2.500M9.500 9.500l.8 11h7.400l.8-11']]; return `<g class="pad">${it.map(([a, n, d], i) => `<g data-a="${a}" role="button" aria-label="${n}"><title>${n}</title><rect x="${x + i * 29}" y="${y}" width="28" height="28"/><path transform="translate(${x + i * 29} ${y})" d="${d}"/></g>`).join('')}</g>`; };
/** The mark bpmn-js draws on every diagram. Its licence asks for it to stay visible, so nothing may be placed over it. */
const poweredBy = () => `<a class="bjs" href="https://bpmn.io" target="_blank" rel="noopener" tabindex="-1" title="Powered by bpmn.io" aria-label="Powered by bpmn.io">${BPMNIO}</a>`;
const diagram = (k, mode = '', scen, id = k) => `<div class="dia" data-f="dia-${id}-${scen ?? ''}" data-dia="${id}" data-proc="${k}" tabindex="0" role="application" aria-label="${T('Diagram of', 'Diagrama de')} ${esc(nm(get(k)))}. ${T('N and P move along the flow.', 'N y P recorren el flujo.')}"><svg><defs><marker id="arrow" viewBox="0 0 8 8" refX="7.500" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path class="arr" d="M0 0l8 4-8 4z"/></marker></defs><g class="vp">${drawProcess(get(k), mode, scen)}</g><g class="vp tok"></g></svg>${S.typing && get(S.typing)?.proc === k ? `<textarea class="direct" data-edit="name" data-f="direct" aria-label="${T('Name', 'Nombre')}">${esc(nm(get(S.typing)))}</textarea>` : ''}<div class="mini" hidden></div>${poweredBy()}<div class="zoom" role="group" aria-label="Zoom">${btn('zoom:out', '−', 'sq', `aria-label="${T('Zoom out', 'Alejar')}"`)}<output>100 %</output>${btn('zoom:in', '+', 'sq', `aria-label="${T('Zoom in', 'Acercar')}"`)}${btn('zoom:fit', T('Fit', 'Ajustar'), 'sm')}</div></div>`;
/** Under this zoom a 12 px label is under 8 px: the diagram opens at its start instead, with an overview. */
const READABLE = 0.65;
function mountDiagrams() {
  document.querySelectorAll('.dia').forEach((d) => {
    const r = d.getBoundingClientRect(); if (!r.width) return; const g = geo(get(d.dataset.proc)); const id = d.dataset.dia; let v = VIEW[id];
    if (!v || v.auto) { let z = Math.min((r.width - 40) / g.w, (r.height - 70) / g.h, S.maxz ?? 1.15); v = z < (S.readable ?? READABLE) && !v?.whole ? { z: 0.85, x: 16, y: Math.max(20, (r.height - Math.min(g.h * 0.85, r.height)) / 2) } : { z, x: (r.width - g.w * z) / 2 - 12 * z, y: Math.max(16, (r.height - g.h * z) / 2 - 8), whole: v?.whole }; v.auto = true; VIEW[id] = v; }
    applyView(d, v);
  });
}
/** Two diagrams with one id (a comparison) move together. */
const applyView = (d, v) => document.querySelectorAll(`.dia[data-dia="${CSS.escape(d.dataset.dia)}"]`).forEach((x) => applyOne(x, v));
function applyOne(d, v) {
  d.querySelectorAll('.vp').forEach((x) => x.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.z})`)); const ed = d.querySelector('.direct'); if (ed) { const b = geo(get(d.dataset.proc)).box.get(get(S.typing).id); const ew = Math.max(92, b.w * v.z); ed.style.cssText = `left:${v.x + b.cx * v.z - ew / 2}px;top:${v.y + b.y * v.z}px;width:${ew}px;height:${b.h * v.z}px`; } const o = d.querySelector('output'); if (o) o.textContent = `${Math.round(v.z * 100)} %`;
  const g = geo(get(d.dataset.proc)); const r = d.getBoundingClientRect(); const mini = d.querySelector('.mini'); const out = g.w * v.z > r.width + 4 || g.h * v.z > r.height + 4;
  mini.hidden = !out; if (!out) return; const mw = Math.min(200, r.width * 0.4); const k = mw / g.w; const mh = Math.max(12, g.h * k);
  mini.style.cssText = `width:${mw}px;height:${mh}px`; const c = (n, a, b) => Math.min(b, Math.max(a, n));
  const x0 = c(-v.x / v.z * k, 0, mw - 6); const w = Math.max(6, Math.min(mw - x0, r.width / v.z * k)); const y0 = c(-v.y / v.z * k, 0, mh - 4); mini.innerHTML = `<svg viewBox="0 0 ${g.w} ${g.h}" width="100%" height="100%" preserveAspectRatio="none">${(g.large ? DATA_LARGE.s.filter((q) => 'tx'.includes(q[1])).map((q) => ({ x: q[3], y: q[4], w: q[5], h: q[6] })) : [...g.box.values()]).map((q) => `<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}"/>`).join('')}</svg><i style="left:${x0}px;width:${w}px;top:${y0}px;height:${Math.min(mh - y0, r.height / v.z * k)}px"></i>`;
}
const diaAt = (el) => el?.closest?.('.dia');
function zoomDia(d, how, cx, cy) {
  const v = VIEW[d.dataset.dia]; const r = d.getBoundingClientRect(); cx ??= r.width / 2; cy ??= r.height / 2;
  if (how === 'fit') { VIEW[d.dataset.dia] = { auto: true, whole: true }; mountDiagrams(); return; }
  const z = Math.min(3, Math.max(0.08, v.z * (how === 'in' ? 1.2 : how === 'out' ? 1 / 1.2 : how))); v.x = cx - (cx - v.x) * (z / v.z); v.y = cy - (cy - v.y) * (z / v.z); v.z = z; v.auto = false; applyView(d, v);
}
/** The box of an element; the large diagrams keep theirs in the drawing's own data. */
const boxOf = (e) => { const p = get(e.proc); if (!p.large) return geo(p).box.get(e.id); const q = DATA_LARGE.s.find((x) => x[0] === e.id); return q && { x: q[3], y: q[4], w: q[5], h: q[6], cx: q[3] + q[5] / 2, cy: q[4] + q[6] / 2 }; };
/** Brings an element to the middle when it is out of sight. Never moves a diagram that already shows it. */
function reveal(k) {
  const e = get(k); if (e?.t !== 'el') return; const d = [...document.querySelectorAll('.dia')].find((x) => x.dataset.proc === e.proc); if (!d) return;
  const v = VIEW[d.dataset.dia]; const b = boxOf(e); const r = d.getBoundingClientRect(); if (!v || !b) return; const x = b.x * v.z + v.x; const y = b.y * v.z + v.y;
  if (x < 10 || y < 10 || x + b.w * v.z > r.width - 10 || y + b.h * v.z > r.height - 10) { v.x = r.width / 2 - b.cx * v.z; v.y = r.height / 2 - b.cy * v.z; v.auto = false; applyView(d, v); }
}

/* ---- tables ---- */
/** Says that a table goes on to the right, how many columns, and takes you there. Shown by `clipped()`. */
const more = '<button type="button" class="more" data-a="more" tabindex="-1" hidden></button>';
function clipped() { document.querySelectorAll('.tf').forEach((f) => { const w = f.querySelector('.tw'); const b = f.querySelector('.more'); const r = w.getBoundingClientRect(); const n = [...f.querySelectorAll('thead tr:first-child th')].filter((h) => h.getBoundingClientRect().right > r.right + 6).length; b.hidden = !n || !r.width; f.classList.toggle('cut', !!n); f.classList.toggle('moved', w.scrollLeft > 0); b.innerHTML = `${n} ${n === 1 ? T('more column', 'columna más') : T('more columns', 'columnas más')} ${ico('fwd')}`; }); }
document.addEventListener('scroll', (e) => { if (e.target.classList?.contains('tw')) clipped(); }, true);
/** cols: [key, header, value(row) => html, sort(row), class]; every row is one selectable object. */
function table(id, cols, rows, { empty = T('Nothing here yet.', 'Aún no hay nada.'), group, planned } = {}) {
  const q = (S.filter[id] ?? '').toLowerCase(); let list = q ? rows.filter((r) => cols.some((c) => String(c[3] ? c[3](r) : '').toLowerCase().includes(q))) : [...rows];
  const so = S.sort[id]; if (so) { const c = cols.find((x) => x[0] === so[0]); list.sort((a, b) => { const x = c[3](a); const y = c[3](b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), S.lang)) * so[1]; }); }
  const shown = list.slice(0, 200);
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  let g = null;
  return `<div class="tf"><div class="tw" data-scroll="t-${id}"><table class="grid" data-table="${id}"><thead><tr>${cols.map((c) => `<th scope="col" class="${c[4] ?? ''}" ${so?.[0] === c[0] ? `aria-sort="${so[1] > 0 ? 'ascending' : 'descending'}"` : ''}>${c[3] ? `<button type="button" data-a="sort:${id}/${c[0]}">${c[1]}${so?.[0] === c[0] ? `<i>${so[1] > 0 ? '▲' : '▼'}</i>` : ''}</button>` : c[1]}</th>`).join('')}</tr></thead><tbody>${shown.map((r) => { const gr = group?.(r); const head = gr !== undefined && gr !== g ? `<tr class="gr"><th colspan="${cols.length}" scope="colgroup">${esc(g = gr)}</th></tr>` : ''; const k = r.k ?? r.on; return `${head}<tr data-go="${k}" data-f="${id}/${k}" tabindex="-1" aria-selected="${S.sel === k}">${cols.map((c) => `<td class="${c[4] ?? ''}">${c[2](r)}</td>`).join('')}</tr>`; }).join('')}</tbody></table>${shown.length < list.length ? `<p class="note">${T(`First 200 of ${list.length}. Filter to see others.`, `Primeras 200 de ${list.length}. Filtra para ver otras.`)}</p>` : ''}${list.length ? '' : `<p class="empty">${T('No row matches the filter.', 'Ninguna fila coincide con el filtro.')} ${btn(`clear:${id}`, T('Clear the filter', 'Quitar el filtro'), 'sm')}</p>`}</div>${more}</div>`;
}
const filterBox = (id, ph) => `<label class="find">${ico('find')}<input type="search" data-filter="${id}" data-f="f-${id}" placeholder="${ph}" aria-label="${ph}" value="${esc(S.filter[id] ?? '')}"></label>`;
/* ---- search ---- */
let pal = null;
function searchRows(q) {
  const n = q.trim().toLowerCase(); const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); const rank = (s) => (plain(s).startsWith(plain(n)) ? 0 : plain(s).includes(plain(n)) ? 1 : 9);
  const objs = [...OBJ.values()].filter(mine).map((o) => ({ g: o.t === 'process' ? T('Processes', 'Procesos') : o.t === 'el' ? T('Elements', 'Elementos') : T('Catalog', 'Catálogo'), gi: o.t === 'process' ? 0 : o.t === 'el' ? 2 : 1, n: nm(o), d: where(o), i: o.t === 'el' ? o.kind : o.t, k: o.k }));
  const cmds = [...VIEWS().map(([v, name, i]) => ({ g: T('Views', 'Vistas'), gi: 3, n: name, d: '', i, a: `view:${v}` })), ...COMMANDS().map(([a, name, sc]) => ({ g: T('Commands', 'Comandos'), gi: 4, n: name, d: sc ?? '', i: 'fwd', a }))];
  if (!n) return [...(S.recent ?? []).slice(0, 5).map((k) => ({ g: T('Recent', 'Recientes'), gi: -1, n: nm(get(k)), d: where(get(k)), i: get(k).t === 'el' ? get(k).kind : get(k).t, k })), ...cmds];
  return [...objs, ...cmds].map((r) => ({ ...r, r: rank(r.n) })).filter((r) => r.r < 9).sort((a, b) => a.r - b.r || a.gi - b.gi).slice(0, 24).sort((a, b) => a.gi - b.gi);
}
const COMMANDS = () => [['run', T('Run simulation', 'Simular'), key('⌘↩', 'Ctrl+Enter')], ['compare:TO-BE', T('Compare with TO-BE', 'Comparar con TO-BE')], ['undo', T('Undo', 'Deshacer'), key('⌘Z', 'Ctrl+Z')], ['redo', T('Redo', 'Rehacer'), key('⇧⌘Z', 'Ctrl+Y')], ['problems', T('Show problems', 'Ver problemas')], ...(shell.commands?.() ?? []), ['todo', T('Export process document (Word)', 'Exportar documento del proceso (Word)')], ['todo', T('Export diagram as SVG', 'Exportar diagrama como SVG')], ['todo', T('Settings', 'Ajustes'), key('⌘,', 'Ctrl+,')]];
function openSearch() { S.back = document.activeElement?.dataset?.f; pal = { q: '', i: 0 }; const d = document.createElement('dialog'); d.className = 'pal'; d.setAttribute('aria-label', T('Search and commands', 'Buscar y comandos')); d.innerHTML = `<label class="find">${ico('find')}<input role="combobox" aria-expanded="true" aria-controls="pal-l" aria-label="${T('Search and commands', 'Buscar y comandos')}" placeholder="${T('A process, a role, a risk, an element or a command', 'Un proceso, un rol, un riesgo, un elemento o un comando')}"></label><div id="pal-l" role="listbox"></div><footer>${T('Enter goes to it', 'Enter va ahí')} · ${key('⌘', 'Ctrl+')}${key('↩', 'Enter')} ${T('opens its page', 'abre su página')} · Esc</footer>`; document.body.append(d); d.showModal(); const inp = d.querySelector('input');
  const draw = () => { pal.rows = searchRows(pal.q); let g = null; d.querySelector('#pal-l').innerHTML = pal.rows.map((r, i) => `${r.g !== g ? `<h3 role="presentation">${g = r.g}</h3>` : ''}<div role="option" id="po-${i}" aria-selected="${i === pal.i}" data-i="${i}">${ico(r.i)}<span class="nt">${esc(r.n)}</span><small>${esc(r.d)}</small></div>`).join('') || `<p class="empty">${T('Nothing with that name.', 'Nada con ese nombre.')}</p>`; inp.setAttribute('aria-activedescendant', `po-${pal.i}`); d.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); };
  const pick = (i, page) => { const r = pal.rows[i]; if (!r) return; d.close(); if (r.k) shell.go(r.k, { open: true, page }); else act(r.a); };
  inp.oninput = () => { pal.q = inp.value; pal.i = 0; draw(); };
  d.onkeydown = (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pal.i = Math.max(0, Math.min(pal.rows.length - 1, pal.i + (e.key === 'ArrowDown' ? 1 : -1))); draw(); } if (e.key === 'Enter') { e.preventDefault(); pick(pal.i, e.metaKey || e.ctrlKey); } };
  d.onclick = (e) => { const o = e.target.closest('[data-i]'); if (o) pick(+o.dataset.i); else if (e.target === d) d.close(); }; d.onclose = () => { d.remove(); pal = null; }; draw(); inp.focus(); }

/* ---- actions ---- */
function select(k, { trail = true } = {}) { S.multi = []; if (k !== S.typing) S.typing = null; if (k === S.sel) return; const from = S.sel; S.sel = k; if (trail && from && get(from)?.t && get(k) && get(k).t !== 'el' && S.viaInspector) S.trail = [...(S.trail ?? []).filter((x) => x !== k), from].slice(-4); else if (!S.viaInspector) S.trail = []; if (get(k)) S.recent = [k, ...(S.recent ?? ['process:checkin']).filter((x) => x !== k)].slice(0, 8); }
function say(m) { const l = document.getElementById('live'); l.textContent = ''; setTimeout(() => { l.textContent = m; }, 30); }
function toast(m, undo) { document.querySelector('.toast')?.remove(); const d = document.createElement('div'); d.className = 'toast'; d.innerHTML = `${esc(m)} ${undo ? btn('undo', T('Undo', 'Deshacer'), 'sm') : ''}`; document.body.append(d); say(m); setTimeout(() => d.remove(), 6000); }
/* One order of undo for everything: an entry holds the objects it changed, as they were and as they are. */
const LOG = { back: [], fwd: [], saved: 0 }; const LIMIT = 100;
const copy = (o) => Object.fromEntries(Object.entries(o).map(([a, v]) => [a, Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? [...x] : x)) : v]));
const putBack = (k, ref, was) => { if (!was) { OBJ.delete(k); return; } for (const a of Object.keys(ref)) delete ref[a]; Object.assign(ref, copy(was)); OBJ.set(k, ref); };
/** `keys`: every object `fn` may touch; a new one is named too. */
function change(msg, keys, fn) {
  const was = keys.map((k) => { const o = OBJ.get(k); return o ? copy(o) : null; }); fn(); MEMO = {};
  LOG.back.push({ msg, at: S.sel, on: keys[0], parts: keys.map((k, i) => { const o = OBJ.get(k); return { k, ref: o ?? null, was: was[i], is: o ? copy(o) : null }; }) }); if (LOG.back.length > LIMIT) LOG.back.shift(); LOG.fwd = []; S.miss = null;
}
function travel(from, to, side) {
  const e = from.pop(); if (!e) return; const refs = e.parts.map((p) => OBJ.get(p.k) ?? p.ref); e.parts.forEach((p, i) => { p.ref = refs[i] ?? p.ref; if (p.ref) putBack(p.k, p.ref, p[side]); }); to.push(e); MEMO = {}; S.typing = null;
  const o = get(e.on); for (const k of Object.keys(VIEW)) if (VIEW[k].auto) delete VIEW[k];
  if (o) shell.go(o.k, { back: true }); else { S.sel = null; render(); } toast(`${side === 'was' ? T('Undone', 'Deshecho') : T('Redone', 'Rehecho')}: ${e.msg}`);
}
const undo = () => travel(LOG.back, LOG.fwd, 'was'); const redo = () => travel(LOG.fwd, LOG.back, 'is');
const unsaved = () => LOG.back.length !== LOG.saved;
const undoButtons = () => { const u = LOG.back.at(-1); const r = LOG.fwd.at(-1); return `<button type="button" class="b x" data-a="undo" data-f="undo" ${u ? '' : 'disabled'} aria-label="${T('Undo', 'Deshacer')}${u ? `: ${esc(u.msg)}` : ''}" title="${T('Undo', 'Deshacer')}${u ? `: ${esc(u.msg)}` : ''} (${key('⌘Z', 'Ctrl+Z')})">${ico('undo')}</button><button type="button" class="b x" data-a="redo" data-f="redo" ${r ? '' : 'disabled'} aria-label="${T('Redo', 'Rehacer')}${r ? `: ${esc(r.msg)}` : ''}" title="${T('Redo', 'Rehacer')}${r ? `: ${esc(r.msg)}` : ''} (${key('⇧⌘Z', 'Ctrl+Y')})">${ico('redo')}</button>`; };
function edit(o, f, v, msg) { change(msg, [o.k], () => { o[f] = v; }); render(); toast(msg, true); }
/** A name that is not in the catalog says so in the row where it was typed, and offers to create it. */
function addRef(o, f, t, name, field) {
  const q = name.trim(); if (!q) return false; const low = q.toLowerCase(); const hit = all(t).find((x) => nm(x).toLowerCase() === low) ?? all(t).find((x) => nm(x).toLowerCase().startsWith(low));
  if (!hit) { S.miss = { field, name: q, f, t, on: o.k }; render(); say(missText(S.miss)); return false; }
  if ((o[f] ?? []).includes?.(hit.k)) { S.miss = { field, name: nm(hit), f, t, on: o.k, twice: true }; render(); say(missText(S.miss)); return false; }
  const one = ['owner', 'unit', 'parent', 'reports', 'role', 'scale'].includes(f); edit(o, f, one ? hit.k : [...(o[f] ?? []), hit.k], `${hit.n} → ${nm(o)}`); return true;
}
const missText = (m) => (m.twice ? T(`${m.name} is already there`, `${m.name} ya está`) : T(`No ${typeWord(m.t, 0)} is called “${m.name}”`, `Ningún objeto de tipo ${typeWord(m.t, 1)} se llama «${m.name}»`));
const missed = (field) => (S.miss?.field === field ? `<p class="miss" role="alert">${esc(missText(S.miss))} ${S.miss.twice ? '' : btn('make', T('Create it', 'Crearlo'), 'sm')}</p>` : '');
const missVal = (field) => (S.miss?.field === field ? esc(S.miss.name) : '');
const slug = (n) => n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
function act(a, el) {
  const i = a.indexOf(':'); const [c, v] = i < 0 ? [a, ''] : [a.slice(0, i), a.slice(i + 1)];
  if (shell.act?.(c, v, el)) return;
  if (c === 'sec') S.closed[v] = !S.closed[v]; else if (c === 'nav') { const [id, open] = v.split('/'); S.closed[id] = open === '1'; } else if (c === 'sort') { const [t, col] = v.split('/'); const s = S.sort[t]; S.sort[t] = [col, s?.[0] === col ? -s[1] : 1]; } else if (c === 'clear') S.filter[v] = ''; else if (c === 'basis') S.basis = v; else if (c === 'step') S.step = v;
  else if (c === 'zoom') { zoomDia(diaAt(el), v); return; } else if (c === 'run') { run(); return; } else if (c === 'cancel') { cancelRun(); return; } else if (c === 'undo') { document.querySelector('.toast')?.remove(); undo(); return; } else if (c === 'redo') { redo(); return; } else if (c === 'save') { LOG.saved = LOG.back.length; say(T('Saved', 'Guardado')); }
  else if (c === 'more') { const w = el.closest('.tf').querySelector('.tw'); w.scrollLeft += w.clientWidth * 0.7; clipped(); return; } else if (c === 'fold') { S.fold[v] = !(S.fold[v] ?? el?.getAttribute('aria-expanded') !== 'true'); }
  else if (c === 'make') { const m = S.miss; const o = get(m.on); const k = `${m.t}:${slug(m.name)}`; const one = ['owner', 'unit', 'parent', 'reports', 'role', 'scale'].includes(m.f); change(`${T('Create', 'Crear')} ${m.name}`, [o.k, k], () => { add(m.t, slug(m.name), m.name, { ...(m.t === 'control' ? { evid: [] } : m.t === 'risk' ? { ctl: [] } : {}), ...(S.data === 'large' ? { large: true } : {}) }); o[m.f] = one ? k : [...(o[m.f] ?? []), k]; }); render(); toast(T(`Created and linked: ${m.name}`, `Creado y enlazado: ${m.name}`), true); return; }
  else if (c === 'cover') S.cover = !!v; else if (c === 'terse') S.terse = !S.terse; else if (c === 'unset') { edit(get(S.sel), v, undefined, T('Removed', 'Quitado')); return; } else if (['heat', 'tokens'].includes(c)) { S[c] = !S[c]; if (c === 'tokens' && !S.tokens) stopPlay(); } else if (c === 'rtab') S.rtab = v; else if (c === 'swap') { [S.scen, S.cmp] = [S.cmp, S.scen]; } else if (c === 'play') { togglePlay(); return; } else if (c === 'rewind') { PLAY.t = 0; stopPlay(); render(); return; } else if (c === 'side') { PLAY.side = v; }
  else if (c === 'colour') { const ks = S.multi.length ? S.multi : [S.sel]; change(T('Colour', 'Color'), ks, () => ks.forEach((k) => { get(k).colour = v || undefined; })); }
  else if (c === 'del') { const j = v.indexOf('/'); const o = get(S.sel); edit(o, v.slice(0, j), o[v.slice(0, j)].filter((x) => x !== v.slice(j + 1)), T('Removed', 'Quitado')); return; }
  else if (c === 'adopt') { const o = get('el:billing/inv'); const m = T('Role created: rol-legacy', 'Rol creado: rol-legacy'); change(m, [o.k, 'role:rol-legacy'], () => { add('role', 'rol-legacy', 'rol-legacy', {}); o.missing = []; o.c = ['role:rol-legacy']; }); render(); toast(m, true); return; } else if (c === 'trail') { const t = S.trail.slice(0, S.trail.indexOf(v)); S.sel = v; S.trail = t; } else if (c === 'fill') { S.data = 'hotel'; shell.reset?.(); }
  else if (c === 'append') { append(v || 'task'); return; } else if (c === 'remove') { removeSel(); return; }
  else if (c === 'search') { openSearch(); return; } else if (c === 'todo') { toast(T('Not part of this prototype.', 'No es parte de este prototipo.')); return; } else if (c === 'pref') { const [k, x] = v.split('='); S[k] = k === 'long' || k === 'marks' ? !S[k] : x; if (k === 'data') { if (x === 'large') fillLarge(); S.sel = null; S.trail = []; shell.reset?.(); } if (k === 'theme') applyTheme(); } else if (c === 'retry') S.state = 'ready';
  render();
}
/** A new shape is named where it stands: the text field opens on the shape, as bpmn-js does. */
function append(kind) {
  const o = get(S.sel); if (o?.t !== 'el' || o.large) { toast(T('Select a shape first: the new one goes after it.', 'Selecciona antes una figura: la nueva va detrás.')); return; } const p = get(o.proc); let n = p.els.length; while (OBJ.has(`el:${p.id}/n${n}`)) n += 1; const id = `n${n}`; const k = `el:${p.id}/${id}`;
  change(`${T('Add', 'Añadir')} ${T(...KIND[kind]).toLowerCase()}`, [k, p.k, ...p.els.map((x) => x.k)], () => {
    const e = { t: 'el', k, id, proc: p.k, kind, n: kind === 'end' ? T('End', 'Fin') : kind === 'xor' ? T('Question?', '¿Pregunta?') : T('New task', 'Tarea nueva'), lane: o.lane, col: o.col + 1 };
    p.els.forEach((x) => { if (x.col > o.col) x.col += 1; }); p.els.push(e); OBJ.set(k, e); if (kind !== 'end') p.edges.filter((x) => x[0] === o.id).forEach((x) => { x[0] = id; }); p.edges.push([o.id, id]);
  });
  S.sel = k; S.multi = []; S.typing = k; if (VIEW[p.k]) VIEW[p.k].auto = false; render(); reveal(k); const f = document.querySelector('.direct'); f?.focus(); f?.select();
}
function removeSel() {
  const o = get(S.sel); if (o?.t !== 'el' || o.large) return; const p = get(o.proc);
  change(`${T('Delete', 'Eliminar')} ${nm(o)}`, [o.k, p.k], () => { const i = p.edges.filter((x) => x[1] === o.id); const out = p.edges.filter((x) => x[0] === o.id); p.edges = [...p.edges.filter((x) => x[0] !== o.id && x[1] !== o.id), ...(i[0] && out[0] ? i.map((x) => [x[0], out[0][1], x[2]]) : [])]; p.els = p.els.filter((x) => x !== o); OBJ.delete(o.k); });
  S.sel = p.k; S.multi = []; render(); toast(`${T('Deleted', 'Eliminado')}: ${nm(o)}`, true);
}
/* ---- one Tab stop per tree and list: the arrows move inside ---- */
const ROVE = {};
function rove() {
  document.querySelectorAll('[data-rove]').forEach((b) => { const l = [...b.querySelectorAll('[data-rv]')]; const at = l.find((x) => x.dataset.f === ROVE[b.dataset.rove]) ?? l.find((x) => ['true', 'page', 'step'].includes(x.getAttribute('aria-current')) || x.getAttribute('aria-selected') === 'true' || x.getAttribute('aria-pressed') === 'true') ?? l[0]; l.forEach((x) => { x.tabIndex = x === at ? 0 : -1; }); });
  document.querySelectorAll('.grid').forEach((g) => { const rows = [...g.querySelectorAll('tbody tr[data-go]')]; const at = rows.find((r) => r.dataset.f === ROVE[g.dataset.table]) ?? rows.find((r) => r.getAttribute('aria-selected') === 'true') ?? rows[0]; if (at) at.tabIndex = 0; g.querySelectorAll('button,input,a').forEach((x) => { x.tabIndex = -1; }); });
}
document.addEventListener('focusin', (e) => { const i = e.target.closest?.('[data-rv]'); const b = i?.closest('[data-rove]'); if (b) { ROVE[b.dataset.rove] = i.dataset.f; b.querySelectorAll('[data-rv]').forEach((x) => { x.tabIndex = x === i ? 0 : -1; }); } if (e.target.tagName === 'TR') { const g = e.target.closest('table'); ROVE[g.dataset.table] = e.target.dataset.f; g.querySelectorAll('tbody tr').forEach((x) => { x.tabIndex = x === e.target ? 0 : -1; }); } });
let typed = ''; let typedAt = 0;
function roveKey(e) {
  const i = e.target.closest('[data-rv]'); const b = i?.closest('[data-rove]'); if (!b || e.metaKey || e.ctrlKey || e.altKey) return false; const l = [...b.querySelectorAll('[data-rv]')]; const at = l.indexOf(i); const h = b.dataset.dir === 'h'; let to = null;
  if (e.key === (h ? 'ArrowRight' : 'ArrowDown')) to = l[at + 1]; else if (e.key === (h ? 'ArrowLeft' : 'ArrowUp')) to = l[at - 1]; else if (e.key === 'Home') to = l[0]; else if (e.key === 'End') to = l.at(-1);
  else if (!h && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { const x = i.getAttribute('aria-expanded'); if (x !== null && (x === 'true') === (e.key === 'ArrowLeft')) act(i.dataset.fold ?? i.dataset.a, i); else if (e.key === 'ArrowLeft') to = l.slice(0, at).reverse().find((y) => y.getAttribute('aria-expanded') === 'true' && +(y.getAttribute('aria-level') ?? 1) < +(i.getAttribute('aria-level') ?? 2)); else if (x === 'true') to = l[at + 1]; else return false; }
  else if (e.key.length === 1 && /\S/.test(e.key)) { typed = e.timeStamp - typedAt < 700 ? typed + e.key.toLowerCase() : e.key.toLowerCase(); typedAt = e.timeStamp; to = [...l.slice(at + (typed.length > 1 ? 0 : 1)), ...l.slice(0, at)].find((x) => x.textContent.trim().toLowerCase().startsWith(typed)); if (!to) return false; } else return false;
  e.preventDefault(); if (to) { to.focus(); to.scrollIntoView({ block: 'nearest' }); } return true;
}
/* ---- render: keeps focus and scroll ---- */
function render() {
  MEMO = {};
  const f = document.activeElement?.dataset?.f; const sc = {}; document.querySelectorAll('[data-scroll]').forEach((e) => { sc[e.dataset.scroll] = [e.scrollTop, e.scrollLeft]; }); const caret = document.activeElement?.selectionStart;
  document.documentElement.lang = S.lang; document.body.className = `d-${S.density}`; const root = document.getElementById('app'); const open = [...document.querySelectorAll('details[open][id]')].map((d) => d.id);
  root.innerHTML = shell.html() + datalists(); open.forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; });
  document.querySelectorAll('[data-scroll]').forEach((e) => { const s = sc[e.dataset.scroll]; if (s) [e.scrollTop, e.scrollLeft] = s; }); mountDiagrams(); rove(); clipped(); drawTokens(); shell.after?.();
  if (f) { const e = document.querySelector(`[data-f="${CSS.escape(f)}"]`); if (e && e !== document.activeElement) { e.focus({ preventScroll: true }); try { if (caret != null) e.setSelectionRange(caret, caret); } catch { /* not a text field */ } } }
}
/** Themes, the user's own included, only promise readable text. What the interface needs beyond that
    is derived when a theme is applied: a colour that falls short moves towards the text colour. */
function applyTheme() {
  const t = THEMES[S.theme].tokens; const r = document.documentElement.style; for (const [k, v] of Object.entries(t)) r.setProperty(`--${k.replaceAll('.', '-')}`, v);
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); const rgb = (v) => { for (const f of [t['bg.surface'], v]) { c.fillStyle = f; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const L = (v) => { const [x, y, z] = v.map((n) => { n /= 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; }; const ratio = (a, b) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
  const fg = rgb(t['fg.primary']); const until = (from, need, ...on) => { const a = rgb(from); for (let i = 0; i <= 20; i += 1) { const m = a.map((n, j) => Math.round(n + (fg[j] - n) * i / 20)); if (on.every((b) => ratio(m, rgb(b)) >= need)) return `rgb(${m})`; } return t['fg.primary']; };
  const pick = (on) => ['fg.primary', 'bg.base'].map((k) => t[k]).concat('#000', '#fff').reduce((a, b) => (ratio(rgb(a), rgb(on)) >= 4.6 ? a : ratio(rgb(b), rgb(on)) > ratio(rgb(a), rgb(on)) ? b : a));
  const sf = t['bg.surface']; const D = { '--ok': until(t['status.success'], 4.6, sf, t['bg.hover']), '--warn': until(t['status.warning'], 4.6, sf, t['bg.hover']), '--err': until(t['status.error'], 4.6, sf, t['bg.hover']), '--edge': until(t['accent.primary'], 3.1, sf, t['bg.base']), '--dia-sel': until(t['diagram.selected'], 3.1, t['diagram.fill'], t['canvas.bg']), '--dia-flow': until(t['diagram.connection'], 3.1, t['diagram.fill']), '--field-line': until(`color-mix(in srgb, ${t['fg.muted']} 72%, ${sf})`, 3.1, sf, t['bg.base']) };
  r.colorScheme = L(rgb(sf)) < 0.2 ? 'dark' : 'light'; for (const n of [1, 2, 3, 4, 5]) D[`--on-band-${n}`] = pick(t[`risk.band.${n}`]); for (const [k, v] of Object.entries(D)) r.setProperty(k, v);
}
/** The reviewer's menu: it is not part of the proposal. */
const protoMenu = () => { const o = (k, list) => list.map(([v, n]) => `<button type="button" data-a="pref:${k}=${v}" aria-pressed="${String(S[k]) === v}">${n}</button>`).join(''); return `<details class="proto" id="proto"><summary>${T('Prototype', 'Prototipo')}</summary><div><p>${T('Not part of the proposal: switches for the reviewer.', 'No es parte de la propuesta: controles para quien revisa.')}</p><h4>${T('Content', 'Contenido')}</h4>${o('data', [['hotel', 'Hotel (8)'], ['large', '200'], ['empty', T('Empty', 'Vacío')]])}<h4>${T('Language', 'Idioma')}</h4>${o('lang', [['en', 'English'], ['es', 'Español']])}<h4>${T('Theme', 'Tema')}</h4>${o('theme', Object.entries(THEMES).map(([k, t]) => [k, t.name]))}<h4>${T('Density', 'Densidad')}</h4>${o('density', [['compacta', T('Compact', 'Compacta')], ['normal', 'Normal'], ['comoda', T('Comfortable', 'Cómoda')]])}<h4>${T('Other', 'Otros')}</h4>${o('state', [['ready', T('Ready', 'Listo')], ['loading', T('Loading', 'Cargando')], ['error', 'Error']])}<button type="button" data-a="pref:long" aria-pressed="${S.long}">${T('Long names', 'Nombres largos')}</button><button type="button" data-a="pref:marks" aria-pressed="${S.marks}">${T('Planned/new marks', 'Marcas previsto/nuevo')}</button></div></details>`; };
const stateView = () => (S.state === 'loading' ? `<div class="stv" role="status"><h2>${T('Opening the repository', 'Abriendo el repositorio')}</h2><p>${T('Read', 'Leídos')} <b class="mono">137</b> ${T('of', 'de')} <b class="mono">200</b> ${T('processes', 'procesos')}</p><progress max="200" value="137" aria-label="${T('Processes read', 'Procesos leídos')}"></progress><p class="muted">${T('The ones already read can be opened from the repository.', 'Los que ya se leyeron se pueden abrir desde el repositorio.')}</p></div>` : `<div class="stv" role="alert"><h2>${T('Billing could not be read', 'No se pudo leer Billing')}</h2><p>${T('Its BPMN is not well formed at line 214. The other 7 processes are open, and the file was not changed.', 'Su BPMN está mal formado en la línea 214. Los otros 7 procesos están abiertos y el archivo no cambió.')}</p><p>${btn('retry', T('Read it again', 'Leerlo de nuevo'), 'prim')} ${btn('todo', T('Show the text of the file', 'Ver el texto del archivo'))}</p></div>`);
/** What a document cannot show and why: the whole repository while it opens, or the one process that failed. */
const blocked = (k) => S.state === 'loading' || (S.state === 'error' && (!k || k === 'process:billing'));

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-a]'); const g = e.target.closest('[data-go]'); document.querySelectorAll('details[open].menu, details[open].proto').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
  if (a && (!g || g.contains(a) || !a.contains(g))) { if (a.closest('details.menu')) a.closest('details').open = false; act(a.dataset.a, a); return; }
  if (g && e.shiftKey && get(g.dataset.go)?.t === 'el' && g.closest('.dia')) { const k = g.dataset.go; const m = S.multi.length ? S.multi : S.sel?.startsWith('el:') ? [S.sel] : []; S.multi = m.includes(k) ? m.filter((x) => x !== k) : [...m, k]; if (S.multi.length < 2) { S.sel = S.multi[0] ?? S.sel; S.multi = []; } else S.sel = k; render(); return; }
  if (g && !e.target.closest('input,select,textarea')) { S.viaInspector = !!g.closest('.insp'); shell.go(g.dataset.go, { open: g.dataset.open === '1', page: e.metaKey || e.ctrlKey, from: g }); S.viaInspector = false; }
});
document.addEventListener('dblclick', (e) => { const d = e.target.closest('.dia .el'); if (d && shell.modelling?.() && !get(d.dataset.go)?.large) { S.typing = d.dataset.go; render(); const f = document.querySelector('.direct'); f?.focus(); f?.select(); return; } const g = e.target.closest('tr[data-go]'); if (g && !e.target.closest('input,select,button')) shell.go(g.dataset.go, { open: true, from: g }); });
document.addEventListener('input', (e) => { const f = e.target.dataset?.filter; if (f) { S.filter[f] = e.target.value; render(); } });
document.addEventListener('change', (e) => {
  const d = e.target.dataset ?? {}; const o = get(S.sel); const v = e.target.value; const num = Number(String(v).replace(',', '.')); if (!d.edit) return;
  if (d.edit === 'scen') { S.scen = v; if (S.cmp === v) S.cmp = null; render(); } else if (d.edit === 'speed') { PLAY.speed = v; if (v === 'now') { PLAY.t = PLAY.end; stopPlay(); } } else if (d.edit === 'share') { const p = get(o.t === 'flow' ? o.proc : o.proc); change(T('Route split', 'Reparto de rutas'), [p.k], () => { const x = p.edges.find((y) => `${y[0]}>${y[1]}` === d.flow); x[3] = Math.min(100, Math.max(0, num || 0)); const sib = p.edges.filter((y) => y[0] === x[0] && y !== x); if (sib.length === 1) sib[0][3] = 100 - x[3]; }); render(); }
  else if (d.edit === 'dur') edit(o, 'dur', num || undefined, `${nm(o)}: ${v} min`); else if (d.edit === 'name') { S.typing = null; if (o.t === 'lane') { change(T('Rename', 'Renombrar'), [o.proc], () => { get(o.proc).lanes[o.i] = v; }); render(); } else if (o.t !== 'flow') edit(o, 'n', v.replace(/\n/g, ' '), T(`Rename to ${v}`, `Renombrar a ${v}`)); }
  else if (/^[ir][li]$/.test(d.edit)) edit(o, d.edit, Number(v) || undefined, `${nm(o)}: ${e.target.selectedOptions[0].text}`); else if (d.edit === 'attr') change(d.name, [o.k], () => { o.attr = { ...o.attr, [d.name]: v }; }), render(); else if (d.edit.startsWith('f-')) edit(o, d.edit.slice(2), v || undefined, `${nm(o)}: ${e.target.selectedOptions?.[0].text ?? v}`);
});
document.addEventListener('keydown', (e) => {
  const t = e.target; const typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName); const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!pal) openSearch(); return; } if (pal) return;
  if (mod && e.key === 'Enter' && t.tagName !== 'TR') { e.preventDefault(); if (t.dataset?.edit) t.blur(); run(); return; }
  if (e.key === 'Escape' && t.classList?.contains('direct')) { e.preventDefault(); S.typing = null; render(); document.querySelector('.dia')?.focus(); return; }
  if (e.key === 'Escape' && S.running) { e.preventDefault(); cancelRun(); return; }
  if (e.key === 'Enter' && t.dataset?.add) { e.preventDefault(); const [f, ty] = t.dataset.add.split(':'); if (ty) addRef(get(S.sel), f, ty, t.value, t.dataset.f); else if (t.value.trim()) edit(get(S.sel), f, [...(get(S.sel)[f] ?? []), t.value.trim()], t.value.trim()); return; }
  if (e.key === 'Enter' && t.dataset?.fix) { e.preventDefault(); const [f, ty, ...k] = t.dataset.fix.split(':'); addRef(get(k.join(':')), f, ty, t.value, t.dataset.f); return; }
  if (e.key === 'Enter' && t.dataset?.edit === 'name') { e.preventDefault(); t.blur(); return; }
  if (e.key === 'Escape' && document.querySelector('details[open].menu,details[open].proto')) { const d = document.querySelector('details[open].menu,details[open].proto'); d.open = false; d.querySelector('summary').focus(); return; }
  if (mod && !typing && (e.key.toLowerCase() === 'z' || (e.key.toLowerCase() === 'y' && !MAC))) { e.preventDefault(); act(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo'); return; } if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); act('save'); return; }
  if (!typing && roveKey(e)) return;
  const inRow = t.closest?.('.grid tbody tr[data-go]'); if (inRow && ['ArrowLeft', 'ArrowRight'].includes(e.key) && t.tagName !== 'INPUT' && t.tagName !== 'SELECT') { e.preventDefault(); const l = [inRow, ...inRow.querySelectorAll('button,input')]; const to = l[l.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1)]; if (to) { to.focus(); to.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else inRow.closest('.tw').scrollLeft += e.key === 'ArrowRight' ? 140 : -140; return; }
  if (t.tagName === 'TR') { const rows = [...t.closest('tbody').querySelectorAll('tr[data-go]')]; const i = rows.indexOf(t); const to = e.key === 'ArrowDown' ? rows[i + 1] : e.key === 'ArrowUp' ? rows[i - 1] : e.key === 'Home' ? rows[0] : e.key === 'End' ? rows.at(-1) : null; if (to) { e.preventDefault(); to.focus(); shell.go(to.dataset.go, { from: to }); return; } if (e.key === 'Enter') { e.preventDefault(); shell.go(t.dataset.go, { open: true, page: mod, from: t }); return; } }
  if (t.classList?.contains('dia')) { if (e.key === ' ' && S.ran && S.tokens && document.querySelector('.transport')) { e.preventDefault(); togglePlay(); return; } if ((e.key === 'Delete' || e.key === 'Backspace') && shell.modelling?.()) { e.preventDefault(); removeSel(); return; } if (e.key === 'F2' && get(S.sel)?.t === 'el') { e.preventDefault(); S.typing = S.sel; render(); const f = document.querySelector('.direct'); f?.focus(); f?.select(); return; } const p = get(t.dataset.proc); const cur = get(S.sel); /* bpmn-js moves the selected shape with the arrows, so while modelling N and P walk the flow. */ const dir = { n: 'ArrowRight', p: 'ArrowLeft' }[e.key] ?? (shell.modelling?.() ? '' : e.key); if (!p.large && !mod && dir.startsWith('Arrow')) { e.preventDefault(); const at = cur?.proc === p.k ? cur : null; let next = at ? null : p.els[0]; if (at) { if (dir === 'ArrowRight') next = p.edges.find((x) => x[0] === at.id)?.[1]; else if (dir === 'ArrowLeft') next = p.edges.find((x) => x[1] === at.id)?.[0]; else { const sib = p.edges.filter((x) => p.edges.some((y) => y[1] === at.id && y[0] === x[0])).map((x) => x[1]); next = sib[(sib.indexOf(at.id) + (dir === 'ArrowDown' ? 1 : sib.length - 1)) % sib.length]; } if (next) next = get(`el:${p.id}/${next}`); } if (next) { shell.go(next.k, {}); say(`${typeName(next)}: ${nm(next)}`); } return; } if (mod && ['+', '=', '-', '0'].includes(e.key)) { e.preventDefault(); zoomDia(t, e.key === '-' ? 'out' : e.key === '0' ? 'fit' : 'in'); return; } }
  shell.key?.(e, { typing, mod });
});
let drag = null;
document.addEventListener('pointerdown', (e) => { const d = diaAt(e.target); if (d && !e.target.closest('.zoom,.pad,.bjs,.direct,.flw,.lnh') && e.pointerType === 'mouse' && !e.target.closest('.el')) drag = { d, x: e.clientX, y: e.clientY }; });
document.addEventListener('pointermove', (e) => { if (!drag) return; const v = VIEW[drag.d.dataset.dia]; v.x += e.clientX - drag.x; v.y += e.clientY - drag.y; v.auto = false; drag.x = e.clientX; drag.y = e.clientY; applyView(drag.d, v); });
document.addEventListener('pointerup', () => { drag = null; });
document.addEventListener('wheel', (e) => { const d = diaAt(e.target); if (!d) return; e.preventDefault(); const r = d.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoomDia(d, Math.exp(-e.deltaY / 200), e.clientX - r.left, e.clientY - r.top); else { const v = VIEW[d.dataset.dia]; v.x -= e.deltaX; v.y -= e.deltaY; v.auto = false; applyView(d, v); } }, { passive: false });
addEventListener('resize', () => { shell.resized?.(); mountDiagrams(); });
