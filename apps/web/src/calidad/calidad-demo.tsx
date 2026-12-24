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
import { decodeLilaArchive, processesOf, versionFileReader } from '@lila-modeler/engine/project';
import { setLocale, strings } from '../i18n';
import { temaDeLaDemo } from '../temaDemo';
import { browserFiles } from './adjuntos';
import { memoryQualityHost, TODAY, type MemoryQualityHost } from './fixture';
import type { QualityHost } from './host';
import { Ventana } from '../versiones/Ventana';
import { PreguntaEvidencia } from './PreguntaEvidencia';
import { QualityRecordsWindow } from './QualityRecords';
import './calidad.css';

const query = new URLSearchParams(location.search);
setLocale(query.get('lang') === 'es' ? 'es' : 'en');
document.documentElement.dataset.esquema = temaDeLaDemo();

/** One entry per screen, in the order of the issues. Each branch adds its own. */
const SCREENS: Readonly<Record<string, (host: QualityHost, slug: string, close: () => void) => ReactNode>> = {
  // What the app would open or go to is only written to the console.
  Records: (host, _slug, close) => <QualityRecordsWindow host={host} onClose={close} onOpenVersion={(target) => console.log('open version', target)} onGoTo={(target) => console.log('go to', target)} />,
  // What Replace and Remove of a file (#941) are refused with, over a made-up document.
  'Evidence question': (_host, _slug, close) => <PreguntaEvidencia problem={{ reason: 'is-evidence', id: 'document-h0ph0t000001', records: 2, files: [], attachment: true, off: true }} onConfirm={close} onCancel={close} />,
  Window: (_host, slug, close) => <Ventana title={strings().calidad.ventana.titulo} onClose={close}><p>{slug}</p></Ventana>,
};

declare global { interface Window { quality?: MemoryQualityHost } }

function Demo(): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [host, setHost] = useState<MemoryQualityHost | null>(null);
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  async function load(file: File): Promise<void> {
    const { document: project, preserved } = decodeLilaArchive(new Uint8Array(await file.arrayBuffer()));
    const first = processesOf(project)[0]!.slug;
    // The staged bytes go to a map and are lost with the page.
    const staged = new Map<string, Uint8Array>();
    const made: MemoryQualityHost = memoryQualityHost(project, versionFileReader(preserved), {
      files: browserFiles({
        // Nothing is saved here: the page stands for a store that would.
        savesStaged: true,
        limits: () => made.document,
        open: () => (entry, bytes) => { staged.set(entry, bytes); },
        entries: () => [...Object.entries(preserved.entries), ...staged].flatMap(([file, bytes]) => (file.startsWith('attachments/') ? [{ file, size: bytes.length }] : [])),
      }),
      today: query.get('today') ?? TODAY, showIds: query.has('ids'), onChange: redraw,
    });
    window.quality = made;
    setSlug(first);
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
        {open !== null && SCREENS[open]!(host, slug, () => setOpen(null))}
      </>}
    </main>
  );
}

createRoot(document.getElementById('demo')!).render(<StrictMode><Demo /></StrictMode>);
