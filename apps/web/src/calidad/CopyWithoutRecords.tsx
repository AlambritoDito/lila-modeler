/**
 * The dialog of *Save a copy without quality records…* (#1309, RM-10 § 8.2): what stays, what the
 * person should know about evidence and attached files, and the copy. It only writes through
 * `onSave`; the open project is not touched.
 */
import { useEffect, useRef, useState } from 'react';
import type { LilaPreserved } from '@lila-modeler/engine/project';
import { nombreArchivo } from '../exportarDiagrama';
import { getLocale, useStrings } from '../i18n';
import { dibujarMas, FILAS_POR_TANDA } from '../RiskRegister';
import { Ventana } from '../versiones/Ventana';
import { qualityTexts, reason } from './comun';
import { copyWithoutRecords, type CopyWithoutRecordsResult } from './copy';
import type { QualityHost } from './host';
import './calidad.css';

export interface CopyWithoutRecordsProps {
  readonly host: QualityHost;
  /** What the file of the open project keeps beside the document, or `null`: what a save writes back. */
  readonly kept: () => LilaPreserved | null | Promise<LilaPreserved | null>;
  /**
   * Writes the copy: a download in the browser, never a save picker. Rejecting shows why and keeps
   * the dialog; `false` (the person cancelled where to write it) only keeps it.
   */
  readonly onSave: (bytes: Uint8Array<ArrayBuffer>, name: string) => unknown;
  readonly onClose: () => void;
}

export function CopyWithoutRecords({ host, kept, onSave, onClose }: CopyWithoutRecordsProps): React.JSX.Element {
  const S = useStrings();
  const M = S.calidad.copia;
  const [found, setFound] = useState<CopyWithoutRecordsResult | null>(null);
  const [withoutEvidence, setWithoutEvidence] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const open = useRef(true);

  const failed = (e: unknown): void => { if (open.current) setError(M.failed(reason(e, getLocale()))); };
  const make = async (without: boolean): Promise<{ readonly name: string; readonly copy: CopyWithoutRecordsResult }> => {
    const document = await host.current();
    const copy = await copyWithoutRecords(document, await kept(), { withoutEvidence: without });
    return { name: M.fileName(nombreArchivo(document.name)), copy };
  };

  useEffect(() => {
    open.current = true;
    let late = false;
    make(false).then(({ copy }) => { if (!late) setFound(copy); }, failed);
    return () => { late = true; open.current = false; };
  }, [host.revision]);

  async function save(): Promise<void> {
    if (running.current || found === null) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const { name, copy } = await make(withoutEvidence);
      if (!open.current) return;
      // What would be left out is what the person was shown.
      if (withoutEvidence && JSON.stringify(copy.evidence) !== JSON.stringify(found.evidence)) {
        setFound(copy);
        setWithoutEvidence(false);
        setError(M.changed);
      } else if ((await onSave(copy.bytes, name)) !== false && open.current) onClose();
    } catch (e) {
      failed(e);
    } finally {
      running.current = false;
      if (open.current) setBusy(false);
    }
  }

  const evidence = found?.evidence;
  const called = (id: string): React.JSX.Element => (
    <>
      <span>{found!.names.get(id) ?? id}</span>
      {host.showIds && found!.names.has(id) && <span className="calidad-id">{id}</span>}
    </>
  );

  return (
    <Ventana title={M.title} size="estrecha" onClose={onClose}>
      <div className="calidad-copia">
        <p>{M.intro}</p>
        <p>{M.stays}</p>
        {found === null && error === null && <p role="status">{M.reading}</p>}
        {evidence !== undefined && evidence.only.length > 0 && (
          <section>
            <h3>{M.onlyEvidence}</h3>
            <List items={evidence.only} render={called} />
            <label className="calidad-copia-casilla">
              <input type="checkbox" checked={withoutEvidence} disabled={busy} onChange={(e) => setWithoutEvidence(e.target.checked)} />
              {M.leaveOut}
            </label>
          </section>
        )}
        {evidence !== undefined && evidence.kept.length > 0 && (
          <section>
            <h3>{M.evidenceStays}</h3>
            <List items={evidence.kept} render={({ id, reason: why }) => <>{called(id)}<span className="calidad-detalle">{M.why[why]}</span></>} />
          </section>
        )}
        {evidence !== undefined && evidence.unreadable.length > 0 && (
          <section>
            <h3>{M.unreadable}</h3>
            <List items={evidence.unreadable} render={(file) => file} />
          </section>
        )}
        {found !== null && found.unreferencedAttachments > 0 && (
          <section>
            <h3>{M.unreferenced}</h3>
            <p>{qualityTexts(getLocale()).projectCopyUnreferenced(found.unreferencedAttachments)}</p>
          </section>
        )}
        {error !== null && <p className="calidad-error" role="alert">{error}</p>}
        <div className="calidad-acciones">
          <button type="button" className="boton primario" aria-disabled={found === null || busy} onClick={() => void save()}>{M.save}</button>
        </div>
      </div>
    </Ventana>
  );
}

/** The first rows of a list, and a button for the next ones. */
function List<T>({ items, render }: { readonly items: readonly T[]; readonly render: (item: T) => React.ReactNode }): React.JSX.Element {
  const S = useStrings();
  const [shown, setShown] = useState(FILAS_POR_TANDA);
  return (
    <>
      <ul>{items.slice(0, shown).map((item, at) => <li key={at}>{render(item)}</li>)}</ul>
      {items.length > shown && (
        <button type="button" className="boton" onClick={(e) => dibujarMas(() => setShown(shown + FILAS_POR_TANDA), e.currentTarget.parentElement!, 'li', shown)}>
          {S.calidad.copia.more(shown, items.length)}
        </button>
      )}
    </>
  );
}
