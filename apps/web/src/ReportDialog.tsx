/**
 * The export of the two reports of epic #914, Word or HTML, with or without the names of persons:
 * the repository manual (#990), of the processes chosen, with progress, and the risk and control
 * report (#991), of the whole repository. Both can be cancelled and show the builder's notes.
 *
 * A modal `<dialog>` as `RaciView`. It holds no app state, so any interface can mount it: `leer`
 * gives the repository (the canvas process read live, the others as stored), `rasterizar` draws the
 * PNGs of a manual's Word file and `guardar` saves the file. The repository is read when the dialog
 * opens and again when Export is pressed: the file is of that second read, whatever happens to the
 * app meanwhile. Closing the dialog, or unmounting it, cancels.
 *
 * A report's builder is loaded when an export asks for it, not with the app; the writers are the
 * ones «Export document» already brings.
 */
import { messages } from '@lila-modeler/engine/messages';
import { toDocx, toHtml } from '@lila-modeler/engine/process-document';
import { formatVersionOf, processesOf, type ProjectDocument } from '@lila-modeler/engine/project';
import type { RepositoryManualOptions } from '@lila-modeler/engine/repository-manual';
import { useEffect, useId, useRef, useState } from 'react';
import { nombreArchivo } from './exportarDiagrama';
import { useStrings } from './i18n';
import { devolverFoco, useFocoDentro } from './ProcessCard';

export type FormatoInforme = RepositoryManualOptions['format'];

/** HTML has no picture budget: past this much BPMN XML the file may not fit what the desktop saves. */
const XML_GRANDE_PARA_HTML = 20 * 1024 * 1024;

interface Props {
  /** Which report: the repository manual, or the risk and control report. */
  kind: 'manual' | 'risks';
  /** The repository as it is now. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** The language the file is written in. */
  locale: RepositoryManualOptions['locale'];
  /** The PNG of a diagram for a Word file (`rasterizarConAPng`). */
  rasterizar: NonNullable<RepositoryManualOptions['rasterize']>;
  /**
   * Saves the file, `nombre` without its extension. Rejects when it cannot, and resolves to `null`
   * when the person dismissed a save dialog, as the desktop's `exportar` does.
   */
  guardar: (tipo: FormatoInforme, datos: Uint8Array | string, nombre: string) => unknown;
  /** The desktop app, which refuses to save a file over 64 MB. */
  escritorio?: boolean;
  onCerrar: () => void;
}

interface Proceso { readonly slug: string; readonly etiqueta: string; readonly bytes: number }

type Fase =
  | { readonly tipo: 'quieto' | 'leyendo' | 'escribiendo' | 'guardando' | 'cancelado' }
  | { readonly tipo: 'capitulos'; readonly hechos: number; readonly total: number }
  | { readonly tipo: 'hecho'; readonly guardado: boolean; readonly notas: readonly string[] };

/**
 * A turn for input and painting. A message, not a timeout: a hidden tab runs one timeout a second.
 */
const ceder = (): Promise<void> => new Promise((ok) => {
  const canal = new MessageChannel();
  canal.port1.onmessage = () => { canal.port1.close(); ok(); };
  canal.port2.postMessage(null);
});

/** Long enough for what was just set to be painted before the thread is held. */
const pintar = (): Promise<void> => new Promise((ok) => setTimeout(ok, 50));

const hoy = (): string => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

const mensaje = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function ReportDialog({ kind, leer, locale, rasterizar, guardar, escritorio = false, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const T = S.informe;
  const riesgos = kind === 'risks';
  /** The texts that name the report. */
  const propios = riesgos ? T.riesgos : T;
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLButtonElement & HTMLInputElement>(null);
  const principal = useRef<HTMLButtonElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  /** The export under way; a new object each time, so a cancelled one cannot come back. */
  const corrida = useRef<{ cancelada: boolean } | null>(null);
  const base = useId();
  const [procesos, setProcesos] = useState<readonly Proceso[] | null>(null);
  const [fuera, setFuera] = useState<ReadonlySet<string>>(new Set());
  const [formato, setFormato] = useState<FormatoInforme>('docx');
  const [personas, setPersonas] = useState(false);
  const [fase, setFase] = useState<Fase>({ tipo: 'quieto' });
  const [error, setError] = useState<string | null>(null);
  /** Why this repository has no such report; Export stays off. */
  const [sinInforme, setSinInforme] = useState<string | null>(null);

  const ocupado = fase.tipo === 'leyendo' || fase.tipo === 'capitulos' || fase.tipo === 'escribiendo' || fase.tipo === 'guardando';
  const elegidos = procesos?.filter((p) => !fuera.has(p.slug)) ?? [];
  const grande = !riesgos && escritorio && formato === 'html' && elegidos.reduce((n, p) => n + p.bytes, 0) > XML_GRANDE_PARA_HTML;
  const sinElegir = !riesgos && procesos !== null && elegidos.length === 0;
  const apagado = ocupado || procesos === null || sinElegir || sinInforme !== null;

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
    let vigente = true;
    leer().then(({ documento }) => {
      if (!vigente) return;
      // The engine's own refusal, said before anyone presses Export.
      if (riesgos && formatVersionOf(documento) !== 3) setSinInforme(messages(locale).cli.riskReportNeedsCatalog());
      const utf8 = new TextEncoder();
      const lista = processesOf(documento);
      const veces = new Map<string, number>();
      for (const p of lista) veces.set(p.name, (veces.get(p.name) ?? 0) + 1);
      setProcesos(lista.map((p) => ({
        slug: p.slug,
        // Two processes of one name are told apart by their files.
        etiqueta: p.name.trim() === '' ? p.slug : veces.get(p.name)! > 1 ? `${p.name} (${p.slug})` : p.name,
        bytes: utf8.encode(p.model.xml).length,
      })));
    }, (e: unknown) => { if (vigente) setError(propios.error(mensaje(e))); });
    return () => {
      vigente = false;
      if (corrida.current !== null) corrida.current.cancelada = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A click that does not focus its button (Safari) leaves the focus on a control now disabled.
  useFocoDentro(dialogo, principal, [fase.tipo]);

  /** However the dialog closed: Cancel, Esc, or the browser closing it on its own. */
  function terminar(): void {
    if (corrida.current !== null) corrida.current.cancelada = true;
    devolverFoco(previo.current);
    onCerrar();
  }

  function cerrar(): void {
    // The file is being saved: the dialog stays to say how it went.
    if (fase.tipo === 'guardando') return;
    dialogo.current?.close();
    terminar();
  }

  function cancelar(): void {
    if (!ocupado || fase.tipo === 'guardando') { cerrar(); return; }
    if (corrida.current !== null) corrida.current.cancelada = true;
    setFase({ tipo: 'cancelado' });
  }

  async function exportar(): Promise<void> {
    // The buttons stay focusable when off (`aria-disabled`), so this is what keeps them off.
    if (apagado) return;
    const mia = { cancelada: false };
    corrida.current = mia;
    const seguir = (): void => { if (mia.cancelada) throw new Error('cancelled'); };
    setError(null);
    setFase({ tipo: 'leyendo' });
    try {
      // The microtask first: React has asked for its turn by then, so each step is drawn.
      const opciones = { date: hoy(), locale, persons: personas, pause: async (): Promise<void> => { await Promise.resolve(); await ceder(); seguir(); } };
      let documento: ProjectDocument;
      let faltan: string[] = [];
      let informe: { readonly doc: Parameters<typeof toDocx>[0]; readonly notes: readonly string[] };
      if (riesgos) {
        const [leido, { buildRiskReport }] = await Promise.all([leer(), import('@lila-modeler/engine/risk-report')]);
        documento = leido.documento;
        seguir();
        informe = await buildRiskReport(documento, opciones);
      } else {
        const [leido, { buildRepositoryManual }] = await Promise.all([leer(), import('@lila-modeler/engine/repository-manual')]);
        documento = leido.documento;
        seguir();
        const hay = new Set(processesOf(documento).map((p) => p.slug));
        const quedan = elegidos.filter((p) => hay.has(p.slug)).map((p) => p.slug);
        faltan = elegidos.filter((p) => !hay.has(p.slug)).map((p) => T.procesoAusente(p.etiqueta));
        if (quedan.length === 0) throw new Error(faltan.join(' '));
        informe = await buildRepositoryManual(documento, {
          ...opciones,
          processes: quedan,
          format: formato,
          rasterize: rasterizar,
          onProgress: (hechos, total) => { if (!mia.cancelada) setFase({ tipo: 'capitulos', hechos, total }); },
        });
      }
      const { doc, notes } = informe;
      seguir();
      setFase({ tipo: 'escribiendo' });
      await pintar();
      seguir();
      const datos = formato === 'docx' ? toDocx(doc) : toHtml(doc);
      // A Cancel pressed while the file was being written is heard before anything is saved.
      await pintar();
      seguir();
      setFase({ tipo: 'guardando' });
      const guardado = await guardar(formato, datos, nombreArchivo(`${documento.name} ${riesgos ? 'risks and controls' : 'manual'}`));
      if (!mia.cancelada) setFase({ tipo: 'hecho', guardado: guardado !== null, notas: [...faltan, ...notes] });
    } catch (e) {
      if (mia.cancelada) return;
      setFase({ tipo: 'quieto' });
      setError(propios.error(mensaje(e)));
    }
  }

  const estado = fase.tipo === 'capitulos' ? T.progreso(fase.hechos, fase.total)
    : fase.tipo === 'leyendo' ? T.leyendo
    : fase.tipo === 'escribiendo' ? T.escribiendo
    : fase.tipo === 'guardando' ? T.guardando
    : fase.tipo === 'cancelado' ? T.cancelado
    : fase.tipo === 'hecho' ? (fase.guardado ? propios.guardado : T.noGuardado)
    : procesos === null && error === null ? T.leyendo : '';

  return (
    <dialog
      ref={dialogo}
      className="catalogo manual"
      aria-labelledby={`${base}-titulo`}
      // A click on its text focuses the dialog itself, not the page behind.
      tabIndex={-1}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onClose={terminar}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
        // A held Enter is one press: it must not export again, nor close what it just cancelled.
        else if (e.key === 'Enter' && e.repeat) e.preventDefault();
      }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{propios.titulo}</h2>
      </header>
      <div className="manual-cuerpo">
        {!riesgos && <fieldset disabled={ocupado}>
          <legend>{T.procesos}</legend>
          <div className="manual-botones">
            <button ref={primero} type="button" className="boton" onClick={() => setFuera(new Set())}>{T.todos}</button>
            <button type="button" className="boton" onClick={() => setFuera(new Set(procesos?.map((p) => p.slug)))}>{T.ninguno}</button>
          </div>
          <ul className="manual-lista">
            {procesos?.map((p) => <li key={p.slug}>
              <label>
                <input type="checkbox" checked={!fuera.has(p.slug)} onChange={(e) => {
                  const otros = new Set(fuera);
                  if (e.target.checked) otros.delete(p.slug); else otros.add(p.slug);
                  setFuera(otros);
                }} />
                {p.etiqueta}
              </label>
            </li>)}
          </ul>
        </fieldset>}
        <fieldset className="manual-formato" disabled={ocupado}>
          <legend>{T.formato}</legend>
          {(['docx', 'html'] as const).map((tipo) => <label key={tipo}>
            <input ref={riesgos && tipo === 'docx' ? primero : undefined} type="radio" name={`${base}-formato`} checked={formato === tipo} onChange={() => setFormato(tipo)} />{S.raci.formatos[tipo]}
          </label>)}
        </fieldset>
        <label><input type="checkbox" disabled={ocupado} checked={personas} onChange={(e) => setPersonas(e.target.checked)} />{T.personas}</label>
        <p className="catalogo-nota">{T.textoLibre}</p>
      </div>
      {/* Outside the scrolling body: what is going on stays in view however long the list is. */}
      <div className="manual-resultado">
        {grande && <p className="manual-aviso" role="status">{T.htmlGrande}</p>}
        {sinElegir && <p id={`${base}-motivo`} className="manual-aviso" role="status">{T.sinProcesos}</p>}
        {sinInforme !== null && <p id={`${base}-motivo`} className="manual-aviso" role="status">{sinInforme}</p>}
        {error !== null && <p className="manual-aviso" role="alert">{error}</p>}
        <p className="manual-estado" aria-live="polite">{estado}</p>
        {fase.tipo === 'hecho' && fase.notas.length > 0 && <section aria-labelledby={`${base}-notas`}>
          <h3 id={`${base}-notas`}>{T.notas(fase.notas.length)}</h3>
          <ul className="manual-notas">{fase.notas.map((nota, i) => <li key={i}>{nota}</li>)}</ul>
        </section>}
      </div>
      <footer className="manual-botones manual-pie">
        <button ref={principal} type="button" className="boton primario" aria-disabled={apagado}
          aria-describedby={sinElegir || sinInforme !== null ? `${base}-motivo` : undefined} onClick={() => void exportar()}>{T.exportar}</button>
        <button type="button" className="boton" aria-disabled={fase.tipo === 'guardando'} onClick={cancelar}>
          {fase.tipo === 'hecho' || fase.tipo === 'cancelado' ? T.cerrar : T.cancelar}
        </button>
      </footer>
    </dialog>
  );
}
