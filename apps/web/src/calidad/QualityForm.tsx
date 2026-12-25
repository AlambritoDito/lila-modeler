/**
 * The form of one audit, finding or action (#1304, RM-10 §§ 2.2, 4, 5.1): a new one or a stored one.
 * No window of its own: Classic shows it over the list (`QualityRecords`), Studio in a panel. Every
 * write is one operation of the engine given to `host.change`; a refusal is shown by its field. An
 * edit sends only the fields that changed, so what somebody else wrote meanwhile survives.
 *
 * Whoever mounts it keys it by what it shows, and asks `handle.mayLeave` before showing another one.
 */
import {
  AttachmentError, createQualityRecord, newCatalogId, QUALITY_KINDS, QUALITY_STATES, qualityList, RecordError, updateQualityRecord,
  type ProjectDocument, type QualityFields, type QualityRecord, type QualityTarget, type RecordKey, type RecordModels, type RecordTarget, type RecordType,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { pickerOptions } from '../catalogPicker';
import { useFormularioPendiente } from '../edicionEnCurso';
import { addDocuments, shownName, type StagedFile } from './adjuntos';
import { Evidencias, sizeText } from './Evidencias';
import { useLocale, useStrings } from '../i18n';
import { BotonMas } from '../ProcessCard';
import { FILAS_POR_TANDA } from '../RiskRegister';
import { Buscador, type Choice } from './Buscador';
import { qualityTexts, reason } from './comun';
import type { PickedFile, QualityHost } from './host';
import { ignoreHeldKey, ignoreSecondClick } from './clics';
import { answered, Borrar, Estado, type Asked } from './QualityState';
import { FIELDS, LISTS, PAIRS, REQUIRED, STATE_FIELDS, type Values } from './registro';
import { proposedVersion, Sobre, targetKey } from './Sobre';
import './calidad.css';

/** A record to be written: its type and what it starts with (the audit or the finding it is added from). */
export interface NewRecord {
  readonly type: RecordType;
  readonly values?: QualityFields | undefined;
  /** The action that did not work, when this one is added after it. */
  readonly after?: string | undefined;
}
export type FormTarget = RecordKey | NewRecord;

export interface QualityFormHandle {
  /** Escape, wherever the focus is: it answers the question asked, or leaves the form. */
  readonly escape: () => void;
  /**
   * Whether the form can be left now. With something typed it says `false` and asks; `then` runs if
   * the person discards it. While a write is running it says `false` and nothing happens.
   */
  readonly mayLeave: (then: () => void) => boolean;
}

export interface QualityFormProps {
  readonly host: QualityHost;
  readonly target: FormTarget;
  /** The form is done with: saved or deleted (with the record it wrote), left, or (`unchanged`) saved with nothing to write. */
  readonly onClose: (written?: { readonly key: RecordKey; readonly name: string; readonly deleted?: boolean; readonly unchanged?: boolean }) => void;
  /** Another record, or a new one linked to this one; the form has already asked about what was typed. */
  readonly onOpen: (target: FormTarget) => void;
  /** Goes to what an entry of `about` names; a target with a `version` is that version, read-only. */
  readonly onGoTo: (target: QualityTarget) => void;
  /** Whether an entry with a version can be opened (#1236). Without it those entries offer no button. */
  readonly opensVersions?: boolean | undefined;
  /** What the way out says; "Back to the list" without it. */
  readonly backLabel?: string | undefined;
  /** What was just written in a form opened over this one. */
  readonly notice?: string | null | undefined;
  /** For an action that did not work: the one already added after it. */
  readonly followedBy?: string | undefined;
  readonly handle?: Ref<QualityFormHandle> | undefined;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** `undefined`, an empty text and an empty list are one: the field is not there (§ 2.2). */
const absent = (value: unknown): boolean => value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

const entryKey = (entry: unknown): string => (typeof entry === 'string' ? entry : targetKey(entry as RecordTarget));

/** A list somebody else changed too: theirs, without what was removed here, with what was added or changed here. */
function mergeList(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(theirs, base)) return mine;
  const held = (list: unknown): Map<string, unknown> => new Map(((list ?? []) as readonly unknown[]).map((e) => [entryKey(e), e]));
  const [was, is, merged] = [held(base), held(mine), held(theirs)];
  for (const [key, entry] of was) {
    if (!is.has(key)) merged.delete(key);
    else if (!same(is.get(key), entry)) merged.set(key, is.get(key));
  }
  for (const [key, entry] of is) if (!was.has(key)) merged.set(key, entry);
  return [...merged.values()];
}

/** What a write of a stored record sends over `record`, the one it finds: its lists keep what others added. */
function mergedLists(sent: Readonly<Record<string, unknown>>, base: Values, record: QualityRecord | undefined): Record<string, unknown> {
  const next: Record<string, unknown> = { ...sent };
  for (const f of LISTS) {
    if (!Object.hasOwn(sent, f) || record === undefined) continue;
    const merged = mergeList(base[f], sent[f] ?? undefined, record[f]);
    next[f] = absent(merged) ? null : merged;
  }
  return next;
}

/** The values of the form over a stored record. */
function valuesOf(record: QualityRecord): Values {
  return Object.fromEntries(FIELDS[record.type].flatMap((f) => (record[f] === undefined ? [] : [[f, record[f]] as const])));
}

/** The values a new record starts with: pending, today as `foundOn`, and the version its audit names. */
function startOf(document: ProjectDocument, target: NewRecord, today: string): Values {
  const { type } = target;
  const given = (target.values ?? {}) as Values;
  const values: Record<string, unknown> = {
    name: '', state: QUALITY_STATES[type][0],
    ...(type === 'quality-audit' ? {} : { kind: QUALITY_KINDS[type][0] }),
    ...(type === 'quality-finding' ? { foundOn: today } : {}),
    ...given,
  };
  const about = type === 'quality-finding' && values['about'] === undefined ? aboutOfAudit(document, values['auditRef']) : [];
  if (about.length > 0) values['about'] = about;
  return values;
}

const recordOf = (document: ProjectDocument, type: RecordType, id: unknown): QualityRecord | undefined =>
  document.qualityRecords?.find((r) => r.type === type && r.id === id);

/** The process and version an audit names, for a new finding of it: only when it names one process. */
function aboutOfAudit(document: ProjectDocument, auditRef: unknown): readonly RecordTarget[] {
  const audit = recordOf(document, 'quality-audit', auditRef);
  const processes = new Set((audit?.about ?? []).flatMap((e) => ('process' in e ? [e.process as string] : [])));
  if (processes.size !== 1) return [];
  const [process] = processes as Set<string> & { [0]: string };
  const version = proposedVersion(document, 'quality-finding', process, audit);
  return version === undefined ? [] : [{ process, version }];
}

/** What a field that only the diff names sends: its value, or `null` to remove it. */
function changes(base: Values, values: Values, type: RecordType): Record<string, unknown> {
  const sent: Record<string, unknown> = {};
  for (const f of FIELDS[type]) {
    const [was, is] = [absent(base[f]) ? undefined : base[f], absent(values[f]) ? undefined : values[f]];
    if (!same(was, is)) sent[f] = is ?? null;
  }
  return sent;
}

interface Loaded {
  readonly document: ProjectDocument;
  /** The values the form was opened with, or last wrote; what is typed is compared with them. */
  readonly base: Values;
  readonly values: Values;
  /** A new record: the state fields the person typed, which a change of state does not forget. */
  readonly typed: Values;
  /** A new record: `about` is the person's, and no audit proposes one again. */
  readonly ownAbout: boolean;
}

export function QualityForm({ host, target, onClose, onOpen, onGoTo, opensVersions, backLabel, notice, followedBy, handle }: QualityFormProps): React.JSX.Element {
  const S = useStrings();
  const F = S.calidad.formulario;
  const L = S.calidad.lista;
  const locale = useLocale();
  const texts = qualityTexts(locale);
  const states = texts.qualityStateLabels() as Readonly<Record<RecordType, Readonly<Record<string, string>>>>;
  const id = useId();
  const type = target.type;
  const key = 'id' in target ? target : null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [gone, setGone] = useState(false);
  /** How many times the record changed elsewhere while this form was open. */
  const [elsewhere, setElsewhere] = useState(0);
  /** `finding`: the one an `open-actions` names, for the way to it. */
  const [refused, setRefused] = useState<{ readonly field?: string | undefined; readonly text: string; readonly hint?: string | undefined; readonly finding?: string | undefined } | null>(null);
  /** The refusal of a change of state or of a delete, shown by the panel that asked for it. */
  const [changeRefused, setChangeRefused] = useState<{ readonly field?: string | undefined; readonly text: string; readonly hint?: string | undefined } | null>(null);
  /** The question before leaving: the form, or only the answers of the panel of a transition. */
  const [asking, setAsking] = useState<{ readonly then: () => void; readonly only?: 'panel' } | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A half date in the form while a panel hides its dates: they stay in sight until the panel goes. */
  const [halfShown, setHalfShown] = useState(false);
  const [more, setMore] = useState(key !== null);
  const [rows, setRows] = useState(FILAS_POR_TANDA);
  /** Bumped after a write that did not happen: the project may have changed while it ran. */
  const [missed, setMissed] = useState(0);
  /** Files picked and staged, to become documents on Save (#1306). */
  const [pending, setPending] = useState<readonly StagedFile[]>([]);
  const [notes, setNotes] = useState<readonly string[]>([]);
  /** The name of the file the last pick added, to say so. */
  const [added, setAdded] = useState('');
  const [reading, setReading] = useState(false);
  const pendingNow = useRef(pending);
  pendingNow.current = pending;
  const running = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Deleted from outside: said at the top of a form that may be scrolled to its end.
  const goneNote = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!gone) return;
    goneNote.current?.scrollIntoView?.({ block: 'nearest' });
    // What held the focus may have gone with the record: the notice takes it.
    if (globalThis.document.activeElement === globalThis.document.body) goneNote.current?.focus();
  }, [gone]);
  const alive = useRef(true);
  /** The project this form was opened on: a write never lands on another one. */
  const project = useRef<string | null>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let live = true;
    host.current().then((document) => {
      if (!live || running.current) return;
      const record = key === null ? undefined : recordOf(document, key.type, key.id);
      project.current ??= document.id;
      // Another project: what is stored there is not this record.
      const here = document.id === project.current;
      setGone(key !== null && (record === undefined || !here));
      setLoaded((now) => {
        if (now === null) {
          const base = key === null ? startOf(document, target as NewRecord, host.today()) : record === undefined ? {} : valuesOf(record);
          return { document, base, values: base, typed: {}, ownAbout: (target as Partial<NewRecord>).values?.about !== undefined };
        }
        if (key === null || record === undefined || !here) return { ...now, document };
        const stored = valuesOf(record);
        if (same(stored, now.base)) return { ...now, document };
        setElsewhere((n) => n + 1);
        // What was not typed over follows the file; what was typed stays.
        const values: Record<string, unknown> = { ...stored };
        for (const f of FIELDS[type]) {
          if (!same(now.values[f], now.base[f])) values[f] = LISTS.includes(f) ? mergeList(now.base[f], now.values[f], stored[f]) : now.values[f];
          if (absent(values[f])) delete values[f];
        }
        return { ...now, document, base: stored, values };
      });
    }, (e: unknown) => { if (live) setRefused({ text: reason(e, locale) }); });
    return () => { live = false; };
  }, [host.revision, missed]); // eslint-disable-line react-hooks/exhaustive-deps

  const values = loaded?.values ?? {};
  /** What a late answer finds, not what was there when it was asked for. */
  const valuesNow = useRef(values);
  valuesNow.current = values;
  const baseNow = useRef<Values>({});
  baseNow.current = loaded?.base ?? {};
  const edited = loaded !== null && Object.keys(changes(loaded.base, values, type)).length > 0;
  // What a panel was answered is as much the person's as what a field was typed.
  // A file picked, or still being read, is something the person did too.
  const dirty = edited || answered(asked) || pending.length > 0 || reading;
  useEffect(() => { if (gone) { setAsked(null); setDeleting(false); } }, [gone]);
  // What the person typed and no value holds: half a date, or a name in a picker that was not chosen.
  const halfInput = (): HTMLInputElement | null => [...(form.current?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? [])].find((i) => i.validity.badInput) ?? null;
  const unchosen = (): HTMLInputElement | null => form.current?.querySelector<HTMLInputElement>('input[data-typed]') ?? null;
  /** The one meaning of "has typed text", for leaving the form, the window and the project. */
  const hasTyped = (): boolean => dirty || unchosen() !== null || halfInput() !== null;
  // Part of it is only in the fields, so it is read again once they are drawn; a half date changes no
  // value and no event but the key that typed it.
  const [typedNow, setTypedNow] = useState(false);
  const [, setLooked] = useState(0);
  const look = (): void => setLooked((n) => n + 1);
  useLayoutEffect(() => { if (hasTyped() !== typedNow) setTypedNow(!typedNow); });
  // Counts as unsaved for the whole app: closing the tab or opening another project asks (#970).
  useFormularioPendiente(typedNow, () => setUnsaved(true));

  // A new record starts at its name, a stored one at its title.
  useEffect(() => { if (asked === null) setHalfShown(false); }, [asked]);
  const ready = loaded !== null;
  useEffect(() => {
    if (!ready) return;
    (key === null ? form.current?.querySelector<HTMLElement>('input[name="name"]') : heading.current)?.focus();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Where the focus was when the question was asked: "Keep editing" goes back there. */
  const wasAt = useRef<HTMLElement | null>(null);
  const mayLeave = (then: () => void): boolean => {
    if (running.current) return false;
    if (!hasTyped()) return true;
    if (asking === null) wasAt.current = globalThis.document.activeElement as HTMLElement | null;
    setAsking({ then });
    return false;
  };
  // A write made while the question was up may have saved all it asks about.
  useLayoutEffect(() => {
    if (asking === null || (asking.only === undefined ? hasTyped() : answered(asked))) return;
    setAsking(null);
    // Once the question is gone: the focus it held does not stay on the page.
    setTimeout(() => { if (globalThis.document.activeElement === globalThis.document.body) heading.current?.focus(); });
  });
  const leave = (then: () => void): void => { if (mayLeave(then)) then(); };
  const keep = (): void => {
    setAsking(null);
    const at = wasAt.current;
    // Once the footer is back.
    setTimeout(() => (at !== null && form.current?.contains(at) === true ? at : heading.current)?.focus());
  };
  /** "Keep as it is": the panel of a transition goes, after asking about what was answered in it. */
  const drop = (): void => {
    const close = (): void => { setAsked(null); setChangeRefused(null); };
    if (!answered(asked)) { close(); return; }
    wasAt.current = globalThis.document.activeElement as HTMLElement | null;
    setAsking({ then: close, only: 'panel' });
  };
  const escape = (): void => {
    if (asking !== null) keep();
    else if (deleting) { setDeleting(false); setChangeRefused(null); }
    else if (asked !== null) drop();
    else leave(() => onClose());
  };
  useImperativeHandle(handle, () => ({ mayLeave, escape }));

  const document = loaded?.document;
  /** The findings of an audit, or the actions of a finding, as the engine lists them. */
  const linked = useMemo(() => {
    if (document === undefined || key === null || key.type === 'quality-action') return null;
    const models: RecordModels = { drafts: new Map(), versions: new Map() };
    const filter = key.type === 'quality-audit' ? { audit: key.id, type: 'quality-finding' as const } : { finding: key.id, type: 'quality-action' as const };
    if (recordOf(document, key.type, key.id) === undefined) return null;
    return qualityList(document, models, { today: host.today(), locale, persons: true, ...filter });
  }, [document, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Records of one type to choose from, by name; a repeated name carries its id, a finished one its state. */
  const recordChoices = useMemo(() => {
    const of = (wanted: RecordType): Choice[] => {
      const found = (document?.qualityRecords ?? []).filter((r) => r.type === wanted);
      const count = new Map<string, number>();
      for (const r of found) count.set(r.name, (count.get(r.name) ?? 0) + 1);
      return found.map((r) => ({
        value: r.id,
        label: [r.name, ...(count.get(r.name)! > 1 ? [`(${r.id})`] : []), ...(r.state === QUALITY_STATES[wanted][0] ? [] : [`· ${states[wanted][r.state] ?? r.state}`])].join(' '),
      })).sort((a, b) => a.label.localeCompare(b.label, locale));
    };
    return { audits: of('quality-audit'), findings: of('quality-finding') };
  }, [document, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const catalogChoices = useMemo(() => {
    const of = (kind: 'role' | 'document'): Choice[] => pickerOptions(document?.catalog ?? [], kind).map((o) => ({ value: o.object.id, label: o.label }));
    return { roles: of('role'), documents: of('document') };
  }, [document]);

  if (loaded === null) {
    return (
      <div className="calidad-formulario">
        {refused === null ? <p className="calidad-nota" role="status">{S.calidad.vista.leyendo}</p> : <p className="catalogo-error" role="alert">{refused.text}</p>}
      </div>
    );
  }

  function set(field: string, value: unknown): void {
    if (running.current) return;
    setLoaded((now) => {
      const next: Record<string, unknown> = { ...now!.values, [field]: value };
      if (absent(value)) delete next[field];
      const typed: Record<string, unknown> = { ...now!.typed };
      if (STATE_FIELDS.includes(field)) {
        if (absent(value)) delete typed[field];
        else typed[field] = value;
      }
      // A new record in another state has the dates that state needs: what was typed, else today.
      if (field === 'state') {
        for (const f of STATE_FIELDS) delete next[f];
        for (const f of REQUIRED[type][value as string] ?? []) {
          const given = typed[f] ?? (f === 'effective' ? undefined : host.today());
          if (given !== undefined) next[f] = given;
        }
      }
      // The proposal follows the audit until the person touches `about`.
      if (field === 'auditRef' && key === null && !now!.ownAbout) {
        const about = aboutOfAudit(now!.document, value);
        if (about.length > 0) next['about'] = about;
        else delete next['about'];
      }
      return { ...now!, values: next, typed, ownAbout: now!.ownAbout || field === 'about' };
    });
    setUnsaved(false);
    if (refused?.field === field) setRefused(null);
  }

  const label = (field: string): string =>
    field === 'dueOn' ? F.dueOn[type]
      : ({
        name: F.nombre, kind: F.clase, state: F.estado, description: F.descripcion, cause: F.causa, about: F.sobre, auditRef: F.auditoria,
        findingRefs: F.hallazgos, ownerRef: F.responsable, evidenceRefs: F.evidencia, foundOn: F.foundOn, doneOn: F.doneOn, closedOn: F.closedOn,
        verifiedOn: F.verifiedOn, effective: F.effective,
      } as Record<string, string>)[field] ?? field;

  /** What a refused field needs, beside the engine's text; `given` is what the refused write named. */
  function hint(field: string, given: Values): string | undefined {
    if (field === 'name') return F.pistaNombre;
    if (field === 'description' || field === 'cause') return F.pistaTexto;
    if (field === 'about' || field === 'findingRefs' || field === 'evidenceRefs') return F.pistaLista;
    if (field === 'effective') return F.pistaRespuesta;
    if (!field.endsWith('On')) return undefined;
    const next: Values = { ...values, ...given };
    const date = (f: string): string => (typeof next[f] === 'string' ? next[f] as string : '');
    const [value, today, to] = [date(field), host.today(), String(next['state'] ?? '')];
    if (value === '') return (REQUIRED[type][to] ?? []).includes(field) ? F.pistaNecesaria(states[type][to] ?? to, label(field)) : F.pistaFechaReal;
    if (field !== 'dueOn' && value > today) return F.pistaFecha(today);
    const pair = PAIRS.find((p) => (p as readonly string[]).includes(field));
    if (pair !== undefined && date(pair[0]) !== '' && date(pair[1]) !== '' && date(pair[0]) > date(pair[1])) return F.pistaOrden(label(pair[0]), label(pair[1]));
    return F.pistaFechaReal;
  }

  /** Why a file was refused (RM-04 § 2.6), with its name and the limit it passed. */
  function refusedFile(name: string, { reason: why, limit }: AttachmentError['problem']): string {
    const engine = texts.attachmentRefused(why, undefined);
    const words = engine.slice(engine.indexOf(': ') + 2, engine.indexOf('. '));
    return S.calidad.evidencias.rechazado(shownName(name).replace(/^(.{100}).+(.{12})$/su, '$1…$2'), limit === undefined ? words : `${words} (${S.calidad.evidencias.limite(sizeText(limit, locale))})`);
  }

  /** Asks for files and keeps those the engine accepts; nothing is written until Save. */
  async function addFiles(): Promise<void> {
    const files = host.files;
    if (files === undefined || running.current || reading || gone) return;
    const E = S.calidad.evidencias;
    setNotes([]);
    setAdded('');
    setUnsaved(false);
    const busyReading = (): void => { if (alive.current) setReading(true); };
    try {
      const picked = await files.pick(() => newCatalogId('document'), busyReading);
      if (picked === null) return;
      busyReading();
      const now = await host.current();
      // A late answer never lands on another record (another form) or another project.
      if (!alive.current) return;
      if (now.id !== project.current) { setNotes([E.otroProyecto]); setMissed((n) => n + 1); return; }
      accept(now, picked);
    } catch (e) {
      if (alive.current) setNotes([reason(e, locale)]);
    } finally {
      if (alive.current) setReading(false);
    }
  }
  /** Keeps `file` if it can be added, and says what there is to say when it is not. */
  function accept(now: ProjectDocument, file: PickedFile): void {
    const E = S.calidad.evidencias;
    if ('refused' in file) { setNotes([refusedFile(file.refused.name ?? '', file.refused)]); return; }
    const { attachment } = file;
    const listed = (from: Values): readonly string[] => (from['evidenceRefs'] as readonly string[] | undefined) ?? [];
    const [chosen, stored] = [listed(valuesNow.current), listed(baseNow.current)];
    const documents = new Map((now.catalog ?? []).flatMap((o) => (o.type === 'document' ? [[o.id, o] as const] : [])));
    const same = (other: unknown): boolean => {
      const held = other as Partial<StagedFile['attachment']> | undefined;
      return held?.sha256 === attachment.sha256 && held.name === attachment.name;
    };
    const holds = (id: string): boolean => same(documents.get(id)?.['attachment']);
    const name = shownName(attachment.name);
    if (pendingNow.current.some((p) => same(p.attachment))) { setNotes([E.repetido(name)]); return; }
    // A document of this record already, also one taken off it here: it comes back, not a second one.
    const inForm = chosen.find(holds);
    const own = inForm ?? stored.find(holds);
    if (own !== undefined) {
      if (inForm === undefined) {
        // In the order the record holds them, so that putting one back is no change.
        const next = [...chosen, own];
        set('evidenceRefs', [...stored.filter((id) => next.includes(id)), ...next.filter((id) => !stored.includes(id))]);
      }
      // A save writes bytes with a change of their document, and this would be none: nothing is staged.
      if (!host.files!.entries().some((e) => e.file === attachment.file)) setNotes([E.sinReponer(name)]);
      else if (inForm !== undefined) setNotes([E.repetido(name)]);
      else setAdded(name);
      return;
    }
    try {
      // Tried on a copy, so that what Save would refuse is refused now.
      addDocuments(now, [...pendingNow.current, file], host.files!.entries());
    } catch (e) {
      setNotes([e instanceof AttachmentError ? refusedFile(attachment.name, e.problem) : E.rechazado(name, reason(e, locale))]);
      return;
    }
    file.keep();
    const accepted = [...pendingNow.current, file];
    pendingNow.current = accepted;
    setPending(accepted);
    setAdded(name);
  }

  /** A refusal as it is shown: the engine's text, its field and what that field needs. */
  function said(error: unknown, given: Values = {}): { readonly field: string | undefined; readonly text: string; readonly hint: string | undefined; readonly finding: string | undefined } {
    const problem = error instanceof RecordError ? error.problem : undefined;
    const field = problem?.reason === 'invalid' || problem?.reason === 'no-reference' ? problem.field : undefined;
    const finding = problem?.reason === 'open-actions' && type === 'quality-action' ? problem.id : undefined;
    // What a panel refuses is said in the words of the screen, not with ids.
    const words = problem?.reason === 'in-use' ? S.calidad.cambios.masNombran(problem.uses.length)
      : problem?.reason === 'open-actions' && type === 'quality-finding' ? S.calidad.cambios.elige
      : error instanceof AttachmentError ? refusedFile('', error.problem) : reason(error, locale);
    return { field, finding, text: words, hint: field === undefined || problem?.reason !== 'invalid' ? undefined : hint(field, given) };
  }
  function refuse(error: unknown): void {
    const shown = said(error);
    setRefused(shown);
    if (shown.field !== undefined) {
      setMore(true);
      // Once the field is drawn.
      setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-field="${shown.field}"] :is(input, select, textarea)`)?.focus());
    }
  }

  /** Half a date reads as no date: whatever writes asks this first, so that it never removes a stored one. */
  function halfDate(): { readonly field: string; readonly text: string; readonly input: HTMLInputElement } | null {
    const half = halfInput();
    if (half === null) return null;
    flushSync(() => setMore(true));
    half.focus();
    return { field: half.name, text: F.pistaFechaReal, input: half };
  }

  async function save(): Promise<void> {
    if (running.current || reading || gone) return;
    // A panel is open: it is confirmed or left first, and Save writes nothing over it.
    if (asked !== null || deleting) { form.current!.querySelector<HTMLElement>('.calidad-panel[aria-labelledby]')?.focus(); return; }
    setRefused(null);
    setUnsaved(false);
    setAdded('');
    // The field is shown before it takes the focus: a closed "More details" would not give it.
    const show = (input: HTMLInputElement, field: string, message: string): void => {
      flushSync(() => { setRefused({ field, text: message }); setMore(true); });
      input.focus();
    };
    const half = halfDate();
    if (half !== null) { show(half.input, half.field, half.text); return; }
    const typed = unchosen();
    if (typed !== null) { show(typed, typed.closest<HTMLElement>('[data-field]')!.dataset['field']!, F.pistaElegir); return; }
    const today = host.today();
    const sent = key === null
      ? Object.fromEntries(Object.entries(values).filter(([, v]) => !absent(v)))
      : changes(loaded!.base, values, type);
    // An empty name is refused by the engine, by its field.
    if (key === null) sent['name'] = values['name'] ?? '';
    // Nothing to write: nothing is said to be saved.
    if (key !== null && Object.keys(sent).length === 0 && pending.length === 0) { onClose({ key: { type, id: key.id }, name: String(values['name']), unchanged: true }); return; }
    running.current = true;
    setBusy(true);
    try {
      // May be run twice: it reads the document it is given and writes nothing else.
      const result = await host.change((now) => {
        if (now.id !== project.current) throw new RecordError({ reason: 'no-record', id: key?.id ?? '' });
        // One change: the documents, their files and the record that names them.
        const base = pending.length === 0 ? now : addDocuments(now, pending, host.files!.entries());
        const added = pending.map((p) => p.id);
        if (key !== null) {
          const record = recordOf(base, type, key.id);
          const change = mergedLists(sent, loaded!.base, record);
          if (added.length > 0) change['evidenceRefs'] = [...((Object.hasOwn(change, 'evidenceRefs') ? change['evidenceRefs'] : record?.evidenceRefs) as string[] | null | undefined ?? []), ...added];
          return { ...updateQualityRecord(base, key, change as QualityFields, { today }), id: key.id };
        }
        const fields = added.length === 0 ? sent : { ...sent, evidenceRefs: [...((sent['evidenceRefs'] ?? []) as string[]), ...added] };
        return createQualityRecord(base, type, fields as QualityFields, { today });
      });
      running.current = false;
      if (!alive.current) return;
      setBusy(false);
      // `null`: the person did not accept the change; the form stays as it is.
      if (result === null) setMissed((n) => n + 1);
      else onClose({ key: { type, id: result.id }, name: String(values['name'] ?? '').trim() });
    } catch (e) {
      running.current = false;
      if (!alive.current) return;
      setBusy(false);
      setMissed((n) => n + 1);
      refuse(e);
    }
  }

  /** A change of the state, or of a record linked to this one: the form stays, read from what was written. */
  async function write(operation: (now: ProjectDocument, merged: Values) => ProjectDocument, sent: Values = {}): Promise<boolean> {
    if (running.current || gone) return false;
    setRefused(null);
    setChangeRefused(null);
    // A delete writes no date, so half of one does not stop it.
    const half = deleting ? null : halfDate();
    if (half !== null) {
      // Said in the panel, which may be far from the field: with its name. The panel may have a
      // field of the same name, so one of the form is not told by that field.
      if (half.input.closest('.calidad-panel') !== null) setChangeRefused({ field: half.field, text: `${label(half.field)}: ${half.text}` });
      else {
        setHalfShown(true);
        setChangeRefused({ text: F.fechaDelFormulario(label(half.field), half.text) });
        setTimeout(() => half.input.focus());
      }
      return false;
    }
    running.current = true;
    setBusy(true);
    try {
      const result = await host.change((now) => {
        if (now.id !== project.current) throw new RecordError({ reason: 'no-record', id: key!.id });
        return { document: operation(now, mergedLists(sent, loaded!.base, recordOf(now, type, key!.id))) };
      });
      running.current = false;
      if (!alive.current) return false;
      setBusy(false);
      if (result === null) { setMissed((n) => n + 1); return false; }
      const record = recordOf(result.document, type, key!.id);
      setLoaded((now) => {
        if (record === undefined) return { ...now!, document: result.document };
        const stored = valuesOf(record);
        // Another record was written: what is typed here stays.
        if (same(stored, now!.base)) return { ...now!, document: result.document };
        return { ...now!, document: result.document, base: stored, values: stored };
      });
      setElsewhere(0);
      setUnsaved(false);
      return true;
    } catch (e) {
      running.current = false;
      if (!alive.current) return false;
      setBusy(false);
      setMissed((n) => n + 1);
      setChangeRefused(said(e, sent));
      return false;
    }
  }

  const err = (field: string): React.ReactNode => refused?.field === field && (
    <span className="calidad-error" id={`${id}-${field}-error`} role="alert">{[refused.text, refused.hint].filter(Boolean).join(' ')}</span>
  );
  const described = (field: string, note = false): string | undefined =>
    [refused?.field === field ? `${id}-${field}-error` : '', note ? `${id}-${field}-note` : ''].join(' ').trim() || undefined;
  const freeNote = (field: string): React.JSX.Element => <span className="calidad-pista" id={`${id}-${field}-note`}>{texts.qualityFreeText()}</span>;
  const invalid = (field: string): true | undefined => (refused?.field === field ? true : undefined);
  const text = (field: string): string => (typeof values[field] === 'string' ? values[field] as string : '');
  const list = (field: string): readonly string[] => (Array.isArray(values[field]) ? values[field] as string[] : []);

  const date = (field: string): React.JSX.Element => (
    <div className="calidad-dato fecha" data-field={field}>
      <label>
        <span className="calidad-rotulo">{label(field)}</span>
        <input type="date" name={field} value={text(field)} aria-invalid={invalid(field)} aria-describedby={described(field)} onChange={(e) => set(field, e.target.value)} />
      </label>
      {err(field)}
    </div>
  );
  const area = (field: 'description' | 'cause'): React.JSX.Element => (
    <div className="calidad-dato" data-field={field}>
      <label>
        <span className="calidad-rotulo">{label(field)}</span>
        <textarea rows={3} value={text(field)} aria-invalid={invalid(field)} aria-describedby={described(field, true)} onChange={(e) => set(field, e.target.value)} />
      </label>
      {freeNote(field)}
      {err(field)}
    </div>
  );
  const one = (field: 'auditRef' | 'ownerRef', choices: readonly Choice[], none: string): React.JSX.Element => (
    <div className="calidad-dato" data-field={field}>
      <span className="calidad-rotulo" aria-hidden="true">{label(field)}</span>
      <Buscador label={label(field)} placeholder={none} value={text(field)} choices={choices} missing={(v) => `${v} — ${L.noEsta}`}
        invalid={invalid(field)} described={described(field)} onChoose={(v) => set(field, v)} />
      {err(field)}
    </div>
  );
  function several(field: 'findingRefs', choices: readonly Choice[], add: string): React.JSX.Element {
    const chosen = list(field);
    const names = new Map(choices.map((c) => [c.value, c.label]));
    const offered = choices.filter((c) => !chosen.includes(c.value));
    return (
      <div className="calidad-dato" data-field={field}>
        <span className="calidad-rotulo" aria-hidden="true">{label(field)}</span>
        {chosen.length > 0 && (
          <ul className="calidad-elegidos">
            {chosen.map((v) => {
              const name = names.get(v) ?? `${v} — ${L.noEsta}`;
              return (
                <li key={v}>
                  <span className={names.has(v) ? undefined : 'no-resuelto'}>{name}</span>
                  {names.has(v) && <button type="button" className="boton" aria-label={F.abrirDe(name)} onClick={() => leave(() => onOpen({ type: 'quality-finding', id: v }))}>{F.abrir}</button>}
                  <button type="button" className="boton" aria-label={F.quitar(name)} onClick={(e) => {
                    // The row goes with its button: the picker below takes the focus.
                    e.currentTarget.closest('[data-field]')!.querySelector('input')!.focus();
                    set(field, chosen.filter((other) => other !== v));
                  }}><span aria-hidden="true">✕</span></button>
                </li>
              );
            })}
          </ul>
        )}
        <Buscador label={add} placeholder={add} choices={offered} invalid={invalid(field)} described={described(field)} onChoose={(v) => set(field, [...chosen, v])} />
        {err(field)}
      </div>
    );
  }

  const state = text('state');
  const stateDates = STATE_FIELDS.filter((f) => FIELDS[type].includes(f) && ((REQUIRED[type][state] ?? []).includes(f) || values[f] !== undefined));
  const stateFields = stateDates.length > 0 && (
    <div className={halfShown ? 'calidad-fila del-estado a-la-vista' : 'calidad-fila del-estado'}>
      {stateDates.map((f) => (f !== 'effective' ? <div key={f} className="calidad-dato-caja">{date(f)}</div> : (
        <fieldset key={f} className="calidad-dato calidad-opciones" data-field={f} aria-describedby={described(f)}>
          <legend>{label(f)}</legend>
          {[true, false].map((v) => (
            <label key={String(v)}><input type="radio" name={`${id}-effective`} checked={values[f] === v} onChange={() => set(f, v)} />{v ? F.si : F.no}</label>
          ))}
          {err(f)}
        </fieldset>
      )))}
    </div>
  );

  const nameField = (
    <div className="calidad-dato" data-field="name">
      <label>
        <span className="calidad-rotulo">{F.nombre}</span>
        <input type="text" name="name" autoComplete="off" value={text('name')} aria-required="true" aria-invalid={invalid('name')} aria-describedby={described('name', true)} onChange={(e) => set('name', e.target.value)} />
      </label>
      {freeNote('name')}
      {err('name')}
    </div>
  );
  const kindField = type !== 'quality-audit' && (
    <fieldset className="calidad-dato calidad-opciones" data-field="kind">
      <legend>{F.clase}</legend>
      {QUALITY_KINDS[type].map((k) => (
        <label key={k}><input type="radio" name={`${id}-kind`} checked={values['kind'] === k} onChange={() => set('kind', k)} />{L.clases[k]}</label>
      ))}
      {err('kind')}
    </fieldset>
  );
  const aboutField = (
    <div className="calidad-dato" data-field="about">
      <Sobre
        host={host} document={loaded.document} type={type} value={(values['about'] as readonly RecordTarget[] | undefined) ?? []}
        audit={recordOf(loaded.document, 'quality-audit', values['auditRef'])} described={described('about')}
        onChange={(v) => set('about', v)}
        // A card and a saved version open over the form, which stays: only the draft of a process takes its place.
        onOpen={(t) => { if ('object' in t || t.version !== undefined) onGoTo(t); else leave(() => onGoTo(t)); }} opensVersions={opensVersions}
      />
      {err('about')}
    </div>
  );
  const owner = one('ownerRef', catalogChoices.roles, F.elegirResponsable);
  const evidence = (
    <Evidencias
      document={loaded.document} chosen={list('evidenceRefs')} choices={catalogChoices.documents} onChange={(v) => set('evidenceRefs', v)}
      present={host.files?.entries()}
      pending={pending} onDrop={(dropped) => { setAdded(''); setPending((now) => now.filter((p) => p.id !== dropped)); }}
      onAdd={host.files === undefined ? undefined : () => { void addFiles(); }} reading={reading} added={added} notes={notes}
      invalid={invalid('evidenceRefs')} described={described('evidenceRefs')}
    >
      {err('evidenceRefs')}
    </Evidencias>
  );
  const stateChoice = key === null && (
    <div className="calidad-dato corto" data-field="state">
      <label>
        <span className="calidad-rotulo">{F.estado}</span>
        <select value={state} onChange={(e) => set('state', e.target.value)}>
          {QUALITY_STATES[type].map((s) => <option key={s} value={s}>{states[type][s]}</option>)}
        </select>
      </label>
      {err('state')}
    </div>
  );

  // The few fields that note a record come first; the rest are close at hand.
  const first = type === 'quality-finding' ? <>{kindField}{aboutField}<div className="calidad-fila">{date('foundOn')}</div>{area('description')}</>
    : type === 'quality-action' ? <>{kindField}{several('findingRefs', recordChoices.findings, F.agregarHallazgo)}<div className="calidad-fila">{owner}{date('dueOn')}</div></>
      : <>{aboutField}<div className="calidad-fila">{date('dueOn')}{owner}</div></>;
  const rest = type === 'quality-finding' ? <>{area('cause')}{one('auditRef', recordChoices.audits, F.elegirAuditoria)}<div className="calidad-fila">{owner}{date('dueOn')}</div>{evidence}</>
    : type === 'quality-action' ? <>{area('description')}{aboutField}{evidence}</>
      : <>{area('description')}{evidence}</>;

  const stored = key === null ? undefined : recordOf(loaded.document, type, key.id);
  const name = key === null ? F.nuevos[type] : stored?.name ?? text('name');
  const linkedType: RecordType = type === 'quality-audit' ? 'quality-finding' : 'quality-action';

  return (
    <form
      ref={form} className="calidad-formulario" noValidate aria-labelledby={`${id}-titulo`} onClickCapture={ignoreSecondClick} onKeyDownCapture={ignoreHeldKey}
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      onInput={look} onKeyUp={look} onBlur={look}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        // Esc leaves the form, not the window around it.
        e.preventDefault();
        e.stopPropagation();
        escape();
      }}
    >
      <button type="button" className="calidad-enlace calidad-volver" aria-disabled={busy} onClick={() => leave(() => onClose())}>
        <span aria-hidden="true">← </span>{backLabel ?? F.volverLista}
      </button>
      <header className="calidad-titulo">
        <span className="calidad-tipo">{key === null ? '' : L.tipos[type]}</span>
        <h3 ref={heading} tabIndex={-1} id={`${id}-titulo`}>{name}</h3>
        {key !== null && host.showIds && <span className="registro-id">{key.id}</span>}
      </header>
      {notice != null && <p className="calidad-nota calidad-guardado">{notice}</p>}
      {gone && <p ref={goneNote} tabIndex={-1} className="calidad-atencion" role="alert">{F.borrado}</p>}
      {elsewhere > 0 && !gone && <p className="calidad-atencion" role="status">{F.cambiado}</p>}
      {stored !== undefined && !gone && (
        <Estado
          type={type} id={stored.id} document={loaded.document} record={stored} values={values} changed={changes(loaded.base, values, type)}
          today={() => host.today()} busy={busy || reading} refused={deleting ? null : changeRefused} write={write} onRefuse={setChangeRefused}
          asked={deleting ? null : asked} onAsk={(next) => { setDeleting(false); setAsked(next); }} onDrop={drop}
          followedBy={followedBy} onOpen={(t) => leave(() => onOpen(t))} elsewhere={elsewhere}
        />
      )}
      {stateFields !== false && key !== null && stateFields}
      {nameField}
      {first}
      <details className="calidad-detalles" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
        <summary>{F.mas}</summary>
        <div>{rest}{stateChoice}{key === null && stateFields}</div>
      </details>
      {linked !== null && (
        <section className="calidad-vinculados" aria-labelledby={`${id}-vinculados`}>
          <div>
            <h4 id={`${id}-vinculados`}>{type === 'quality-audit' ? F.listaHallazgos(linked.total) : F.listaAcciones(linked.total)}</h4>
            {!gone && (
              <button type="button" className="boton" onClick={() => leave(() => onOpen({ type: linkedType, values: type === 'quality-audit' ? { auditRef: key!.id } : { findingRefs: [key!.id] } }))}>
                {type === 'quality-audit' ? F.agregarUnHallazgo : F.agregarUnaAccion}
              </button>
            )}
          </div>
          {linked.total === 0 ? <p className="calidad-nota">{F.ninguno}</p> : (
            <ul>
              {linked.records.slice(0, rows).map((r) => (
                <li key={r.id}>
                  <button type="button" className="calidad-enlace calidad-nombre" onClick={() => leave(() => onOpen({ type: r.type, id: r.id }))}>{r.name}</button>
                  <span className="calidad-de">{states[r.type][r.state] ?? r.state}{r.effective === false ? ` · ${L.noEficaz}` : ''}{r.overdue ? ` · ${L.vencido(r.dueOn!)}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
          <BotonMas vistos={rows} total={linked.total} paso={FILAS_POR_TANDA} texto={F.mostrarMas} onMas={setRows} />
        </section>
      )}
      {stored !== undefined && !gone && (
        <Borrar
          type={type} id={stored.id} document={loaded.document} record={stored} dirty={dirty} busy={busy || reading} elsewhere={elsewhere}
          refused={deleting ? changeRefused?.text ?? null : null} write={write}
          asking={deleting} onAsking={(next) => { setDeleting(next); setChangeRefused(null); }}
          onDeleted={() => { setLoaded((now) => ({ ...now!, values: now!.base })); onClose({ key: { type, id: stored.id }, name: stored.name, deleted: true }); }}
        />
      )}
      <div className="calidad-acciones">
        {asking !== null ? (
          <div className="calidad-confirmar" role="group" aria-labelledby={`${id}-pregunta`}>
            <p id={`${id}-pregunta`}>{asking.only === undefined ? F.pregunta : S.calidad.cambios.preguntaRespuestas}</p>
            <button type="button" className="boton primario" onClick={() => {
              const { then, only } = asking;
              setAsking(null);
              if (only === undefined) { setLoaded({ ...loaded, values: loaded.base }); setAsked(null); setPending([]); setNotes([]); setAdded(''); }
              then();
            }}>{asking.only === undefined ? F.descartar : S.calidad.cambios.descartarRespuestas}</button>
            <button type="button" className="boton" autoFocus onClick={keep}>{F.seguir}</button>
          </div>
        ) : null}
        {/* Hidden under the question, not gone: the focus can go back to them. */}
        <div className="calidad-botones" hidden={asking !== null}>
          {refused !== null && refused.field === undefined && <p className="catalogo-error" role="alert">{refused.text}</p>}
          {refused?.finding !== undefined && recordOf(loaded.document, 'quality-finding', refused.finding) !== undefined && (
            <button type="button" className="boton" onClick={() => leave(() => onOpen({ type: 'quality-finding', id: refused.finding! }))}>
              {S.calidad.cambios.abrirHallazgo(recordOf(loaded.document, 'quality-finding', refused.finding)!.name)}
            </button>
          )}
          {unsaved && typedNow && <p className="calidad-atencion" role="status">{F.sinGuardar}</p>}
          {/* One primary button at a time: with a panel open it is the panel's. */}
          {asked === null && !deleting && <button type="submit" className="boton primario" aria-disabled={busy || reading || gone}>{busy ? F.guardando : key === null ? F.crear : F.guardar}</button>}
          <button type="button" className="boton" aria-disabled={busy} onClick={() => leave(() => onClose())}>{F.cancelar}</button>
        </div>
      </div>
    </form>
  );
}
