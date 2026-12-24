/**
 * *Export* of the list of quality records (#1309, RM-10 § 7.3): the workbook of `lila quality export`
 * for the project as it is now. The list of #1303 puts it in its toolbar. Nothing while off.
 */
import { useEffect, useRef, useState } from 'react';
import { qualityEnabled } from '@lila-modeler/engine/project';
import { nombreArchivo } from '../exportarDiagrama';
import { getLocale, useStrings } from '../i18n';
import { qualityTexts, reason } from './comun';
import { exportWorkbook } from './copy';
import type { QualityHost } from './host';
import './calidad.css';

export interface ExportWorkbookProps {
  readonly host: QualityHost;
  /**
   * Saves the `.xlsx`, `guardarArchivo(name, { tipo: 'xlsx', datos })` in both shells; `false` when the
   * person cancelled where to write it (on the desktop, a `null` of `guardarArchivo`).
   */
  readonly onFile: (data: Uint8Array, name: string) => unknown;
}

export function ExportWorkbook({ host, onFile }: ExportWorkbookProps): React.JSX.Element | null {
  const S = useStrings();
  const M = S.calidad.libro;
  const [on, setOn] = useState(false);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  useEffect(() => {
    let late = false;
    setNotes([]);
    setError(null);
    host.current().then((document) => { if (!late) setOn(qualityEnabled(document)); }, () => {});
    return () => { late = true; };
  }, [host.revision]);

  async function run(): Promise<void> {
    if (running.current) return;
    running.current = true;
    setNotes([]);
    setError(null);
    try {
      const locale = getLocale();
      const document = await host.current();
      const { data, leftOut, lossy, unreadable } = await exportWorkbook(document, host.read, host.today(), locale);
      if ((await onFile(data, M.fileName(nombreArchivo(document.name)))) === false) return;
      const T = qualityTexts(locale);
      // The warnings of the command, the first 100 of each (§ 7.5).
      const first = <E,>(all: readonly E[], line: (entry: E) => string): string[] =>
        [...all.slice(0, 100).map(line), ...(all.length > 100 ? [`(+${all.length - 100})`] : [])];
      setNotes([
        ...first(leftOut, ({ type, id, field }) => T.qualityRowLeftOut(`${type}/${id}`, field)),
        ...first(lossy, ({ type, id, column }) => T.tableReportLossy(`${type}/${id}`, column)),
        ...(unreadable > 0 ? [T.qualityUnreadableInSheet(unreadable)] : []),
      ]);
    } catch (e) {
      setError(M.failed(reason(e, getLocale())));
    } finally {
      running.current = false;
    }
  }

  if (!on) return null;
  return (
    <>
      <button type="button" className="boton" aria-label={M.label} title={M.label} onClick={() => void run()}>{M.button}</button>
      {error !== null && <p className="calidad-error" role="alert">{error}</p>}
      {notes.length > 0 && <ul className="calidad-avisos" role="status">{notes.map((note, at) => <li key={at}>{note}</li>)}</ul>}
    </>
  );
}
