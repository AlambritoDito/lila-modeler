/**
 * The demo page of the screens of versions (#918): any `.lila`, in memory, with one button per screen,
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
import { setLocale } from '../i18n';
import { temaDeLaDemo } from '../temaDemo';
import { memoryHost, type MemoryHost } from './fixture';
import type { VersionsHost } from './host';
import { Ventana } from './Ventana';
import { RecoverWindow } from './RecoverVersion';
import { VersionsWindow } from './VersionsView';
import { VersionWindow, type VersionExport } from './VersionViewer';
import { descargar, imprimirSvg } from '../exportarDiagrama';

const save = ({ name, type, data, mime }: VersionExport): void => {
  if (type === 'pdf') imprimirSvg(data as string, name);
  else descargar(new Blob([typeof data === 'string' ? data : data.slice()], { type: mime }), `${name}.${type}`);
};

const query = new URLSearchParams(location.search);
setLocale(query.get('lang') === 'es' ? 'es' : 'en');
document.documentElement.dataset.esquema = temaDeLaDemo();

/** The list with the screens it opens on top, as the app mounts them. */
function Stack({ host, slug, close }: { host: VersionsHost; slug: string; close: () => void }): ReactNode {
  const [viewed, setViewed] = useState<string | null>(null);
  const [recovering, setRecovering] = useState<string | null>(null);
  return <>
    <VersionsWindow host={host} process={slug} onClose={close} onView={setViewed} onRecover={setRecovering} />
    {viewed !== null && <VersionWindow host={host} version={viewed} onExport={save} onRecover={setRecovering} onClose={() => setViewed(null)} />}
    {recovering !== null && <RecoverWindow host={host} version={recovering} onClose={() => setRecovering(null)} />}
  </>;
}

/** One entry per screen, in the order of the issues. Each branch adds its own. */
const SCREENS: Readonly<Record<string, (host: VersionsHost, slug: string, close: () => void) => ReactNode>> = {
  Versions: (host, slug, close) => <Stack host={host} slug={slug} close={close} />,
  Window: (_host, slug, close) => <Ventana title={slug} onClose={close}><p>{slug}</p></Ventana>,
  // ?version=<id>; without it, the released version of the fixture.
  Version: (host, _slug, close) => <VersionWindow host={host} version={query.get('version') ?? 'version-4k9w2m7q1z8c'} onExport={save} onClose={close} />,
  // ?version=<id>, as above.
  Recover: (host, _slug, close) => <RecoverWindow host={host} version={query.get('version') ?? 'version-4k9w2m7q1z8c'} onClose={close} />,
};

declare global { interface Window { host?: MemoryHost } }

function Demo(): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [host, setHost] = useState<MemoryHost | null>(null);
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  async function load(file: File): Promise<void> {
    const { document: project, preserved } = decodeLilaArchive(new Uint8Array(await file.arrayBuffer()));
    const first = processesOf(project)[0]!.slug;
    const made = memoryHost(project, versionFileReader(preserved), {
      onCanvas: first, today: query.get('today') ?? '2027-01-01', showIds: query.has('ids'), onChange: redraw,
    });
    window.host = made;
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
