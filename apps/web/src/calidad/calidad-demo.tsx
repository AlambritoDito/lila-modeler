/**
 * The demo page of the screens of quality records (#919): any `.lila`, in memory, with one button per screen,
 * so that each can be tried in a browser before `App.tsx` mounts it. Not part of the build.
 */
import { StrictMode, useReducer, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/600.css';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '../theme/tokens.css';
import '../app.css';
import { decodeLilaArchive, processesOf, versionFileReader, type LilaPreserved } from '@lila-modeler/engine/project';
import { guardarArchivo } from '../guardarArchivo';
import { setLocale, strings } from '../i18n';
import { temaDeLaDemo } from '../temaDemo';
import { memoryQualityHost, TODAY, type MemoryQualityHost } from './fixture';
import type { QualityHost } from './host';
import { Ventana } from '../versiones/Ventana';
import { CopyWithoutRecords } from './CopyWithoutRecords';
import { ExportWorkbook } from './ExportWorkbook';
import './calidad.css';

const query = new URLSearchParams(location.search);
setLocale(query.get('lang') === 'es' ? 'es' : 'en');
document.documentElement.dataset.esquema = temaDeLaDemo();

/** One entry per screen, in the order of the issues. Each branch adds its own. */
const SCREENS: Readonly<Record<string, (host: QualityHost, slug: string, close: () => void, kept: LilaPreserved) => ReactNode>> = {
  Window: (_host, slug, close) => <Ventana title={strings().calidad.ventana.titulo} onClose={close}><p>{slug}</p></Ventana>,
  'Copy without records': (host, _slug, close, kept) => <CopyWithoutRecords host={host} kept={() => kept} onClose={close} onSave={download} />,
  'Export workbook': (host, _slug, close) => (
    <Ventana title={strings().calidad.ventana.titulo} onClose={close}><ExportWorkbook host={host} onFile={(datos, name) => guardarArchivo(name, { tipo: 'xlsx', datos })} /></Ventana>
  ),
};

function download(data: Uint8Array<ArrayBuffer>, name: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.lila-modeler+zip' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

declare global { interface Window { quality?: MemoryQualityHost } }

function Demo(): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [host, setHost] = useState<MemoryQualityHost | null>(null);
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [kept, setKept] = useState<LilaPreserved | null>(null);

  async function load(file: File): Promise<void> {
    const { document: project, preserved } = decodeLilaArchive(new Uint8Array(await file.arrayBuffer()));
    const first = processesOf(project)[0]!.slug;
    const made = memoryQualityHost(project, versionFileReader(preserved), {
      today: query.get('today') ?? TODAY, showIds: query.has('ids'), onChange: redraw,
    });
    window.quality = made;
    setSlug(first);
    setKept(preserved);
    setHost(made);
  }

  return (
    <main style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 16 }}>
      <input type="file" accept=".lila" aria-label="File" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); }} />
      {host !== null && <>
        <select aria-label="Process" value={slug} onChange={(e) => setSlug(e.target.value)}>
          {processesOf(host.document).map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
        </select>
        {Object.keys(SCREENS).map((name) => <button type="button" className="boton" key={name} onClick={() => setOpen(name)}>{name}</button>)}
        {open !== null && SCREENS[open]!(host, slug, () => setOpen(null), kept!)}
      </>}
    </main>
  );
}

createRoot(document.getElementById('demo')!).render(<StrictMode><Demo /></StrictMode>);
