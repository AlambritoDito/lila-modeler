/* Synthetic content: an invented hotel, extended from the "Risk Hotel" fixture of the web tests.
   Figures of simulated runs are samples typed here, not the output of a run. */
const T = (en, es) => (S.lang === 'es' ? es : en);

const OBJ = new Map();
const add = (t, id, n, x = {}) => OBJ.set(`${t}:${id}`, { t, id, n, k: `${t}:${id}`, ...x });

add('unit', 'ops', 'Operations'); add('unit', 'front', 'Front office', { parent: 'unit:ops' }); add('unit', 'desk', 'Reception desk', { parent: 'unit:front' });
add('unit', 'house', 'Housekeeping', { parent: 'unit:ops' }); add('unit', 'maint', 'Maintenance', { parent: 'unit:ops' }); add('unit', 'fin', 'Finance'); add('unit', 'audit', 'Internal audit', { parent: 'unit:fin' });

add('role', 'recep', 'Receptionist', { unit: 'unit:desk', d: 'Receives guests, verifies bookings and closes stays.', pool: 'Receptionist (2)' });
add('role', 'super', 'Shift supervisor', { unit: 'unit:front', d: 'Answers for the desk during a shift.' });
add('role', 'clerk', 'Billing clerk', { unit: 'unit:fin', d: 'Issues invoices and takes card payments.', pool: 'Billing clerk (1)' });
add('role', 'auditor', 'Auditor', { unit: 'unit:audit' }); add('role', 'house', 'Room attendant', { unit: 'unit:house' });
add('role', 'tech', 'Technician', { unit: 'unit:maint' }); add('role', 'buyer', 'Buyer', { unit: 'unit:fin' });

add('system', 'pms', 'Property management system', { owner: 'role:super', url: 'https://pms.example.test/' });
add('system', 'pos', 'Card terminal', { owner: 'role:clerk' }); add('system', 'erp', 'Accounting', { owner: 'role:clerk' });
add('system', 'keys', 'Key encoder', { owner: 'role:super' }); add('system', 'channel', 'Booking channel', { owner: 'role:super' });

add('document', 'card', 'Registration card', { owner: 'role:super' }); add('document', 'policy', 'Deposit policy', { owner: 'role:clerk' });
add('document', 'invoice', 'Invoice', { owner: 'role:clerk' }); add('document', 'audit', 'Night audit report', { owner: 'role:auditor' });
add('document', 'clean', 'Room checklist', { owner: 'role:house' }); add('document', 'order', 'Purchase order', { owner: 'role:buyer' });

add('control', 'recon', 'Daily booking reconciliation', { owner: 'role:auditor', kind: 'Detective', freq: 'Daily', key: true, evid: ['document:audit'] });
add('control', 'deposit', 'Deposit check at booking', { owner: 'role:recep', kind: 'Preventive', freq: 'Per event', evid: ['document:policy'] });
add('control', 'token', 'Card tokenisation', { owner: 'role:clerk', kind: 'Preventive', freq: 'Continuous', key: true, evid: [] });
add('control', 'keyaudit', 'Key card audit', { kind: 'Corrective', freq: 'Weekly', evid: [] });

const LIKE = ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain']; const IMPACT = ['Insignificant', 'Minor', 'Moderate', 'Major', 'Severe'];
add('risk', 'overbook', 'Overbooking', { owner: 'role:super', ctl: ['control:recon'], il: 4, ii: 3, rl: 2, ri: 3, on: '2026-11-30' });
add('risk', 'fraud', 'Card fraud at the desk', { owner: 'role:clerk', ctl: ['control:token'], il: 3, ii: 5, on: '2026-11-12' });
add('risk', 'noshow', 'No-show without deposit', { owner: 'role:recep', ctl: ['control:deposit'] });
add('risk', 'keys', 'Lost key cards', { ctl: [], il: 4, ii: 2, rl: 2, ri: 2, on: '2026-10-15' });
add('risk', 'leak', 'Guest data leak', { owner: 'role:auditor', ctl: ['control:token'], il: 2, ii: 5, rl: 1, ri: 5, on: '2026-11-30' });
add('risk', 'papers', 'Archived records lost', { owner: 'role:auditor', ctl: [], il: 2, ii: 4, on: '2026-09-02' });
const band = (v) => (v >= 20 ? 5 : v >= 12 ? 4 : v >= 5 ? 2 : 1); /* the step `pasoDeBanda` gives a scale of four bands */
const bandName = (v) => (v >= 20 ? T('Critical', 'Crítico') : v >= 12 ? T('High', 'Alto') : v >= 5 ? T('Medium', 'Medio') : T('Low', 'Bajo'));
const lvl = (a, b) => (a && b ? a * b : null);

/* node: [id, kind, name, lane, column, details]. kinds: start end task user service call xor and timer */
function proc(id, n, group, owner, lanes, nodes, edges, x = {}) {
  const els = nodes.map(([nid, kind, name, lane, col, d = {}]) => ({ t: 'el', k: `el:${id}/${nid}`, id: nid, proc: `process:${id}`, kind, n: name, lane, col, ...d }));
  const p = { t: 'process', id, k: `process:${id}`, n, group, owner, lanes, els, edges, ...x };
  OBJ.set(p.k, p); els.forEach((e) => OBJ.set(e.k, e));
}
proc('booking', 'Booking', 'Core', 'role:super', ['Reception', 'Finance'], [
  ['s', 'start', 'Request received', 0, 0], ['avail', 'user', 'Check availability', 0, 1, { r: ['role:recep'], sys: ['system:pms', 'system:channel'], risk: ['risk:overbook'], dur: 3 }],
  ['x', 'xor', 'Room free?', 0, 2], ['hold', 'user', 'Take deposit', 1, 3, { r: ['role:clerk'], doc: ['document:policy'], sys: ['system:pos'], risk: ['risk:noshow'], ctl: ['control:deposit'], dur: 4 }],
  ['conf', 'service', 'Confirm booking', 0, 4, { r: ['role:recep'], sys: ['system:channel'], dur: 1 }], ['e', 'end', 'Booked', 0, 5], ['e2', 'end', 'Declined', 1, 2]],
[['s', 'avail'], ['avail', 'x'], ['x', 'hold', 'Yes'], ['x', 'e2', 'No'], ['hold', 'conf'], ['conf', 'e']]);
proc('checkin', 'Check-in', 'Core', 'role:super', ['Guest', 'Reception', 'Finance'], [
  ['s', 'start', 'Guest arrives', 0, 0], ['greet', 'task', 'Greet guest', 1, 1, { r: ['role:recep'], dur: 1 }],
  ['verify', 'user', 'Verify booking', 1, 2, { r: ['role:recep'], a: ['role:super'], sys: ['system:pms'], doc: ['document:card'], risk: ['risk:overbook'], ctl: ['control:deposit'], dur: 5, d: 'Find the booking by name or number and check the arrival date.' }],
  ['x', 'xor', 'Booking found?', 1, 3], ['new', 'call', 'Booking', 1, 4, { call: 'process:booking', row: 1 }],
  ['sign', 'task', 'Sign registration card', 0, 4, { doc: ['document:card'], dur: 2 }],
  ['pay', 'user', 'Take payment', 2, 5, { r: ['role:clerk'], i: ['role:auditor'], sys: ['system:pos'], risk: ['risk:fraud'], ctl: ['control:token'], dur: 4, d: 'Charge the first night and store the card as a token.' }],
  ['key', 'service', 'Encode key card', 1, 6, { r: ['role:recep'], sys: ['system:keys'], risk: ['risk:keys'], ctl: ['control:keyaudit'], dur: 1 }],
  ['bill', 'call', 'Billing', 2, 7, { call: 'process:billing' }], ['e', 'end', 'Guest in room', 1, 8]],
[['s', 'greet'], ['greet', 'verify'], ['verify', 'x'], ['x', 'sign', 'Yes'], ['x', 'new', 'No'], ['sign', 'pay'], ['new', 'pay'], ['pay', 'key'], ['key', 'bill'], ['bill', 'e']], { card: true });
proc('billing', 'Billing', 'Core', 'role:clerk', ['Finance'], [
  ['s', 'start', 'Stay to bill', 0, 0], ['inv', 'user', 'Issue invoice', 0, 1, { r: ['role:clerk'], sys: ['system:erp'], doc: ['document:invoice'], missing: ['role:rol-legacy'], dur: 6 }],
  ['send', 'service', 'Send invoice', 0, 2, { r: ['role:clerk'], sys: ['system:erp'], risk: ['risk:leak'], dur: 1 }], ['arch', 'call', 'Archive', 0, 3, { call: 'process:archive' }], ['e', 'end', 'Billed', 0, 4]],
[['s', 'inv'], ['inv', 'send'], ['send', 'arch'], ['arch', 'e']]);
proc('checkout', 'Check-out', 'Core', 'role:super', ['Reception', 'Housekeeping'], [
  ['s', 'start', 'Guest leaves', 0, 0], ['close', 'user', 'Close the stay', 0, 1, { r: ['role:recep'], c: ['role:super'], sys: ['system:pms'], risk: ['risk:keys'], dur: 4 }],
  ['bill', 'call', 'Billing', 0, 2, { call: 'process:billing' }], ['room', 'call', 'Room cleaning', 1, 3, { call: 'process:cleaning' }], ['e', 'end', 'Stay closed', 0, 4]],
[['s', 'close'], ['close', 'bill'], ['bill', 'room'], ['room', 'e']]);
proc('cleaning', 'Room cleaning', 'Support', 'role:house', ['Housekeeping', 'Maintenance'], [
  ['s', 'start', 'Room empty', 0, 0], ['clean', 'task', 'Clean the room', 0, 1, { r: ['role:house'], doc: ['document:clean'], dur: 25 }],
  ['x', 'xor', 'Damage?', 0, 2], ['fix', 'task', 'Repair', 1, 3, { r: ['role:tech'], dur: 40 }], ['rel', 'user', 'Release the room', 0, 4, { r: ['role:house'], sys: ['system:pms'], dur: 2 }], ['e', 'end', 'Room ready', 0, 5]],
[['s', 'clean'], ['clean', 'x'], ['x', 'fix', 'Yes'], ['x', 'rel', 'No'], ['fix', 'rel'], ['rel', 'e']]);
proc('nightaudit', 'Night audit', 'Management', 'role:auditor', ['Internal audit'], [
  ['s', 'timer', 'Every night', 0, 0], ['rec', 'user', 'Reconcile bookings', 0, 1, { r: ['role:auditor'], sys: ['system:pms', 'system:erp'], ctl: ['control:recon'], risk: ['risk:overbook'], doc: ['document:audit'], dur: 20 }],
  ['rep', 'task', 'Write the report', 0, 2, { r: ['role:auditor'], doc: ['document:audit'], dur: 10 }], ['e', 'end', 'Day closed', 0, 3]],
[['s', 'rec'], ['rec', 'rep'], ['rep', 'e']]);
proc('archive', 'Archive', 'Support', 'role:auditor', ['Internal audit'], [
  ['s', 'start', 'Papers received', 0, 0], ['file', 'task', 'File documents', 0, 1, { risk: ['risk:papers'], doc: ['document:invoice'], dur: 3 }], ['e', 'end', 'Filed', 0, 2]],
[['s', 'file'], ['file', 'e']]);
proc('purchase', 'Purchasing', 'Support', 'role:buyer', ['Finance'], [
  ['s', 'start', 'Stock low', 0, 0], ['order', 'user', 'Place the order', 0, 1, { r: ['role:buyer'], sys: ['system:erp'], doc: ['document:order'], dur: 12 }], ['e', 'end', 'Ordered', 0, 2]],
[['s', 'order'], ['order', 'e']]);

/* The 200-process repository: invented names over ten areas; every one shows the 70-element diagram
   of `npm run synthetic`. */
const AREAS = ['Reservations', 'Front desk', 'Housekeeping', 'Kitchen', 'Events', 'Maintenance', 'Finance', 'People', 'Purchasing', 'Security'];
const VERBS = ['Plan', 'Request', 'Approve', 'Register', 'Schedule', 'Inspect', 'Deliver', 'Invoice', 'Reconcile', 'Close'];
const THINGS = ['weekly', 'exceptional'];
const NAMES = { Reservations: 'group bookings', 'Front desk': 'arrivals', Housekeeping: 'room inspections', Kitchen: 'supplies', Events: 'banquets', Maintenance: 'repairs', Finance: 'supplier payments', People: 'shifts', Purchasing: 'contracts', Security: 'access cards' };
const LARGE = AREAS.flatMap((a, i) => THINGS.flatMap((w, j) => VERBS.map((v, k) => ({ t: 'process', k: `process:L${i}-${j}-${k}`, id: `L${i}-${j}-${k}`, n: `${v} ${w} ${NAMES[a]}`, group: a, owner: 'role:super', large: true, els: [], edges: [], lanes: [] }))));
LARGE.forEach((p) => OBJ.set(p.k, p));

const RUN = { /* sample figures */
  'AS-IS': { cycle: 31.4, wait: 13.2, done: 412, cost: 6.8, util: 91, el: { greet: [0.4, 412], verify: [6.1, 412], sign: [0, 331], pay: [5.9, 412], key: [0.8, 412] } },
  'TO-BE': { cycle: 22.7, wait: 4.5, done: 436, cost: 7.6, util: 74, el: { greet: [0.1, 436], verify: [1.2, 436], sign: [0, 350], pay: [2.9, 436], key: [0.3, 436] } },
};
const RACI = [['r', 'R', 'Responsible', 'Responsable'], ['a', 'A', 'Accountable', 'Rinde cuentas'], ['c', 'C', 'Consulted', 'Consultado'], ['i', 'I', 'Informed', 'Informado']];
const REFS = [['sys', 'system', 'Systems', 'Sistemas'], ['doc', 'document', 'Documents', 'Documentos'], ['risk', 'risk', 'Risks', 'Riesgos'], ['ctl', 'control', 'Controls', 'Controles']];
const TYPES = [['process', 'Processes', 'Procesos', 'Process', 'Proceso'], ['role', 'Roles', 'Roles', 'Role', 'Rol'], ['unit', 'Units', 'Unidades', 'Unit', 'Unidad'], ['system', 'Systems', 'Sistemas', 'System', 'Sistema'], ['document', 'Documents', 'Documentos', 'Document', 'Documento'], ['risk', 'Risks', 'Riesgos', 'Risk', 'Riesgo'], ['control', 'Controls', 'Controles', 'Control', 'Control']];
const KIND = { start: ['Start event', 'Evento de inicio'], end: ['End event', 'Evento de fin'], timer: ['Timer start', 'Inicio por temporizador'], task: ['Task', 'Tarea'], user: ['User task', 'Tarea de usuario'], service: ['Service task', 'Tarea de servicio'], call: ['Call activity', 'Actividad de llamada'], xor: ['Exclusive gateway', 'Compuerta exclusiva'], and: ['Parallel gateway', 'Compuerta paralela'] };

const isAct = (e) => ['task', 'user', 'service', 'call'].includes(e.kind);
const get = (k) => OBJ.get(k);
const all = (t) => [...OBJ.values()].filter((o) => o.t === t && !(t === 'process' && (S.data === 'large' ? !o.large : o.large)));
const elements = () => [...OBJ.values()].filter((o) => o.t === 'el');
const typeName = (o) => (o.t === 'el' ? T(...KIND[o.kind]) : ((x) => T(x[3], x[4]))(TYPES.find((x) => x[0] === o.t)));
const LONG = 'Verification of the booking, the identity document and the payment guarantee before assigning a room (group arrivals)';
const nm = (o) => (S.long && (o.k === 'el:checkin/verify' || o.k === 'process:checkin' || o.k === 'role:recep') ? LONG : o.n);

/** Everything that points at `k`: [{ from, rel }]. */
function uses(k) {
  const out = [];
  for (const o of OBJ.values()) {
    if (o.t === 'el') {
      for (const [f, , en, es] of [...RACI, ...REFS.map(([f0, t]) => [f0, t, ...TYPES.find((y) => y[0] === t).slice(3)])]) if ((o[f] ?? []).includes(k)) out.push({ from: o.k, rel: T(en, es) });
      if (o.call === k) out.push({ from: o.k, rel: T('Calls it', 'La llama') });
    } else {
      if (o.owner === k) out.push({ from: o.k, rel: T('Owner', 'Responsable del objeto') });
      if (o.unit === k || o.parent === k) out.push({ from: o.k, rel: o.t === 'role' ? T('Role of the unit', 'Rol de la unidad') : T('Sub-unit', 'Subunidad') });
      if ((o.ctl ?? []).includes(k)) out.push({ from: o.k, rel: T('Mitigated by', 'Mitigado por') });
      if ((o.evid ?? []).includes(k)) out.push({ from: o.k, rel: T('Evidence', 'Evidencia') });
    }
  }
  return (S.data === 'large' ? out : out.filter((u) => !get(u.from).large)).sort((a, b) => (get(b.from).t === 'el') - (get(a.from).t === 'el'));
}

/** One list of problems, each with where it is and how it is fixed. */
function problems() {
  if (S.data !== 'hotel') return S.data === 'large' ? [{ sev: 'warn', kind: 'large', on: LARGE[0].k, msg: T('51 activities take their default duration', '51 actividades usan la duración por defecto') }] : [];
  const out = [];
  for (const e of elements()) {
    if (isAct(e) && e.kind !== 'call' && !(e.r ?? []).length) out.push({ sev: 'warn', kind: 'noR', on: e.k, msg: T('Nobody is responsible', 'Nadie es responsable') });
    for (const m of e.missing ?? []) out.push({ sev: 'error', kind: 'missing', on: e.k, ref: m, msg: T('Refers to a role that is not in the catalog: rol-legacy', 'Apunta a un rol que no está en el catálogo: rol-legacy') });
  }
  for (const r of all('risk')) {
    if (!r.ctl.length) out.push({ sev: 'warn', kind: 'noCtl', on: r.k, msg: T('Risk without a control', 'Riesgo sin control') });
    if (!lvl(r.il, r.ii)) out.push({ sev: 'warn', kind: 'noAssess', on: r.k, msg: T('Risk not assessed', 'Riesgo sin evaluar') });
    else if (!lvl(r.rl, r.ri)) out.push({ sev: 'warn', kind: 'noRes', on: r.k, msg: T('No residual level', 'Sin nivel residual') });
  }
  if (!uses('system:channel').length) out.push({ sev: 'info', kind: 'unused', on: 'system:channel', msg: T('Not used', 'Sin uso') });
  return out;
}
