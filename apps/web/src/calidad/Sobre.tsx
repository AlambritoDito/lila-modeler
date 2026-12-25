/**
 * What a record is about (#1304, RM-10 § 5.1): the entries of `about`, each a process (its working
 * draft or a saved version, whole or one element) or a risk or control, and the pickers that add one.
 * An entry is changed by replacing only what was picked, so members this build does not know survive.
 */
import { annotatableElements } from '@lila-modeler/engine/bpmn';
import {
  isExpired, processesOf, versionModelReader, versionsOf,
  type ProjectDocument, type QualityRecord, type QualityTarget, type RecordTarget, type RecordType,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { pickerOptions } from '../catalogPicker';
import { useLocale, useStrings } from '../i18n';
import { Buscador, type Choice } from './Buscador';
import type { QualityHost } from './host';

/** The id and name of each element of a model, those that can be named; `null`: the model cannot be read. */
type Elements = ReadonlyMap<string, string> | null;

interface Entry {
  readonly process?: string;
  readonly version?: string;
  readonly element?: string;
  readonly object?: { readonly type: string; readonly id: string };
}

/** Equal for two entries that name the same target (§ 5.1). */
export function targetKey(target: RecordTarget): string {
  const { process, version, element, object } = target as Entry;
  return JSON.stringify(object === undefined ? [process, version ?? null, element ?? null] : [object.type, object.id]);
}

/** Not offered as an element: the containers, and what is only a line unless somebody named it. */
const NOT_ELEMENTS = new Set(['bpmn:Definitions', 'bpmn:Process', 'bpmn:Collaboration', 'bpmn:LaneSet']);
const LINES = new Set(['bpmn:SequenceFlow', 'bpmn:MessageFlow', 'bpmn:Association', 'bpmn:DataInputAssociation', 'bpmn:DataOutputAssociation']);

async function elementsOf(xml: string): Promise<Elements> {
  return new Map(Object.entries(await annotatableElements(xml)).flatMap(([id, e]) =>
    NOT_ELEMENTS.has(e.type) || (LINES.has(e.type) && e.name === '') ? [] : [[id, e.name] as const]));
}

/**
 * The version a form proposes for `process` (§ 5.1): for a new audit, its only released one; for a
 * finding, the one its audit names.
 */
export function proposedVersion(document: ProjectDocument, type: RecordType, process: string, audit: QualityRecord | undefined): string | undefined {
  if (type === 'quality-audit') {
    const released = versionsOf(document, process).filter((card) => card.state === 'released');
    return released.length === 1 ? released[0]!.id : undefined;
  }
  return (audit?.about as readonly Entry[] | undefined)?.find((e) => e.process === process && e.version !== undefined)?.version;
}

interface Props {
  readonly host: QualityHost;
  readonly document: ProjectDocument;
  readonly type: RecordType;
  readonly value: readonly RecordTarget[];
  /** The audit of the finding, for the version it proposes. */
  readonly audit: QualityRecord | undefined;
  readonly described?: string | undefined;
  readonly onChange: (value: readonly RecordTarget[]) => void;
  /** Goes to the process, element, version, risk or control of an entry. Offered only for what resolves. */
  readonly onOpen: (target: QualityTarget) => void;
  /** Whether an entry with a version can be opened (#1236). Never the working draft in its place. */
  readonly opensVersions?: boolean | undefined;
}

export function Sobre({ host, document: project, type, value, audit, described, onChange, onOpen, opensVersions }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.calidad.formulario;
  const L = S.calidad.lista;
  const locale = useLocale();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const entries = value as readonly Entry[];
  const processes = useMemo(() => new Map(processesOf(project).flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const]))), [project]);
  const cards = useMemo(() => new Map((project.versions ?? []).map((card) => [card.id, card])), [project]);
  const objects = useMemo(() => {
    const found = new Map<string, { readonly label: string }>();
    for (const kind of ['risk', 'control'] as const) {
      for (const o of pickerOptions(project.catalog ?? [], kind)) found.set(`${kind}/${o.object.id}`, { label: o.label });
    }
    return found;
  }, [project]);

  /** The elements of each model an entry names, by `[process, version]`. */
  const [models, setModels] = useState<ReadonlyMap<string, Elements>>(new Map());
  const read = useRef({ document: project, keys: new Set<string>() });
  const wanted = entries.flatMap((e) => (e.process === undefined ? [] : [JSON.stringify([e.process, e.version ?? null])]));
  useEffect(() => {
    // Another project, or the same one changed: its models are read again.
    if (read.current.document !== project) { read.current = { document: project, keys: new Set() }; setModels(new Map()); }
    const asked = read.current;
    for (const key of wanted) {
      if (asked.keys.has(key)) continue;
      asked.keys.add(key);
      const [process, version] = JSON.parse(key) as [string, string | null];
      const xml = version === null
        ? Promise.resolve(processes.get(process)?.model.xml ?? null)
        : cards.get(version)?.process === process ? versionModelReader(project, host.read)(version) : Promise.resolve(null);
      void xml.then((model) => (model === null ? null : elementsOf(model))).catch(() => null)
        .then((elements) => { if (read.current === asked) setModels((all) => new Map(all).set(key, elements)); });
    }
  }, [project, wanted.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps

  const processChoices: readonly Choice[] = useMemo(() => [...processes].map(([value, p]) => ({ value, label: p.name || p.slug }))
    .sort((a, b) => a.label.localeCompare(b.label, locale)), [processes, locale]);
  const objectChoices: readonly Choice[] = useMemo(() => (['risk', 'control'] as const).flatMap((kind) =>
    pickerOptions(project.catalog ?? [], kind).map((o) => ({ value: `${kind}/${o.object.id}`, label: `${o.label} · ${kind === 'risk' ? F.riesgo : F.control}` }))), [project, F]);
  const taken = new Set(value.map(targetKey));

  const set = (i: number, entry: Entry): void => onChange(value.map((old, j) => (j === i ? entry as RecordTarget : old)));
  const remove = (i: number): void => {
    onChange(value.filter((_, j) => j !== i));
    // The button goes with its row: the first picker takes the focus.
    box.current?.querySelector<HTMLInputElement>('.calidad-agregar input')?.focus();
  };
  const addProcess = (process: string): void => {
    const version = proposedVersion(project, type, process, audit);
    const entry = { process, ...(version === undefined ? {} : { version }) };
    if (!taken.has(targetKey(entry))) onChange([...value, entry]);
  };
  const addObject = (key: string): void => {
    const at = key.indexOf('/');
    const entry = { object: { type: key.slice(0, at), id: key.slice(at + 1) } };
    if (!taken.has(targetKey(entry))) onChange([...value, entry]);
  };

  function row(entry: Entry, i: number): React.JSX.Element {
    const gone = (text: string): string => `${text} — ${L.noEsta}`;
    if (entry.object !== undefined) {
      const { type: kind, id: objectId } = entry.object;
      const found = objects.get(`${kind}/${objectId}`);
      const name = found?.label ?? gone(objectId);
      const word = kind === 'risk' ? F.riesgo : kind === 'control' ? F.control : F.otroObjeto(kind);
      return (
        <li key={i}>
          <span className="calidad-sobre-que"><span className="calidad-tipo">{word}</span><span className={found === undefined ? 'no-resuelto' : 'calidad-nombre'}>{name}</span></span>
          <span className="calidad-sobre-botones">
            {found !== undefined && <button type="button" className="boton" aria-label={F.abrirDe(name)} onClick={() => onOpen({ object: { type: kind, id: objectId, name: found.label, resolved: true } })}>{F.abrir}</button>}
            <button type="button" className="boton" aria-label={F.quitar(name)} onClick={() => remove(i)}><span aria-hidden="true">✕</span></button>
          </span>
        </li>
      );
    }
    const process = entry.process!;
    const found = processes.get(process);
    const card = entry.version === undefined ? undefined : cards.get(entry.version);
    const resolved = entry.version === undefined ? found !== undefined : card?.process === process;
    const name = found?.name || card?.processName || gone(process);
    const versions = versionsOf(project, process);
    const key = JSON.stringify([process, entry.version ?? null]);
    const elements = models.get(key);
    const element = entry.element === undefined ? undefined : elements?.get(entry.element);
    const missing = entry.element !== undefined && elements !== undefined && elements !== null && !elements.has(entry.element);
    const versionName = card?.process === process ? L.numeroDeVersion(card.name) : undefined;
    const target: QualityTarget = {
      process: { id: process, name: found?.name ?? null, resolved: found !== undefined, ...(found === undefined ? {} : { slug: found.slug }) },
      ...(entry.version === undefined ? {} : { version: { id: entry.version, name: card?.name ?? null, resolved } }),
      ...(entry.element === undefined ? {} : { element: { id: entry.element, name: element || null, resolved: missing ? false : elements === null ? null : true } }),
    };
    const elementChoices: Choice[] = elements === undefined || elements === null ? []
      : [...elements].map(([value, label]) => ({ value, label: label === '' ? value : label })).sort((a, b) => a.label.localeCompare(b.label, locale));
    return (
      <li key={i}>
        <span className="calidad-sobre-que">
          <span className="calidad-tipo">{F.proceso}</span>
          <span className={resolved ? 'calidad-nombre' : 'no-resuelto'}>{name}</span>
        </span>
        <span className="calidad-sobre-botones">
          {resolved && !missing && (entry.version === undefined || opensVersions === true) && <button type="button" className="boton" aria-label={F.abrirDe([name, versionName, element].filter(Boolean).join(' · '))} onClick={() => onOpen(target)}>{F.abrir}</button>}
          <button type="button" className="boton" aria-label={F.quitar(name)} onClick={() => remove(i)}><span aria-hidden="true">✕</span></button>
        </span>
        <span className="calidad-sobre-donde">
          {(versions.length > 0 || entry.version !== undefined) && (
            <select
              aria-label={F.version(name)} value={entry.version ?? ''}
              onChange={(e) => {
                const { version: _old, ...rest } = entry;
                set(i, e.target.value === '' ? rest : { ...rest, version: e.target.value });
              }}
            >
              <option value="">{F.borradorActual}</option>
              {versions.map((v) => <option key={v.id} value={v.id}>{`${L.numeroDeVersion(v.name)} (${isExpired(v, host.today()) ? F.caducada : F.estadosDeVersion[v.state]})`}</option>)}
              {entry.version !== undefined && !versions.some((v) => v.id === entry.version) && <option value={entry.version}>{`${entry.version} — ${L.versionNoEsta}`}</option>}
            </select>
          )}
          <Buscador
            label={F.elemento(name)} value={entry.element ?? ''} placeholder={F.todoElProceso} choices={elementChoices}
            missing={(v) => (elements === undefined || elements === null ? v : gone(v))}
            onChoose={(next) => {
              const { element: _old, ...rest } = entry;
              set(i, next === '' ? rest : { ...rest, element: next });
            }}
          />
        </span>
      </li>
    );
  }

  return (
    <div className="calidad-sobre" role="group" aria-labelledby={id} aria-describedby={described} ref={box}>
      <span className="calidad-rotulo" id={id}>{F.sobre}</span>
      {entries.length > 0 && <ul>{entries.map(row)}</ul>}
      <div className="calidad-agregar">
        <Buscador label={F.agregarProceso} placeholder={F.agregarProceso} choices={processChoices} onChoose={addProcess} />
        <Buscador label={F.agregarObjeto} placeholder={F.agregarObjeto} choices={objectChoices} onChoose={addObject} />
      </div>
    </div>
  );
}
