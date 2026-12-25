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
import { CompareVersionsWindow } from './CompareVersions';
import { RecoverWindow } from './RecoverVersion';
import { DeleteWindow } from './DeleteVersion';
import { DeleteProcessVersions, processVersionIds } from './DeleteProcessVersions';
import { CatalogPanel } from '../CatalogPanel';
import { anyVersion } from './ObjectVersions';
import { attemptDelete } from '../catalogDelete';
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
  const [deleting, setDeleting] = useState<string | null>(null);
  return <>
    <VersionsWindow host={host} process={slug} onClose={close} onView={setViewed} onRecover={setRecovering} onDelete={setDeleting} />
    {viewed !== null && <VersionWindow host={host} version={viewed} onExport={save} onRecover={setRecovering} onDelete={setDeleting} onClose={() => setViewed(null)} />}
    {recovering !== null && <RecoverWindow host={host} version={recovering} onClose={() => setRecovering(null)} />}
    {deleting !== null && <DeleteWindow host={host} version={deleting} onClose={() => setDeleting(null)} />}
  </>;
}

/** The catalog panel deleting as the app does, with the versions to read. */
function Objects({ host, close }: { host: MemoryHost; close: () => void }): ReactNode {
  return <CatalogPanel
    catalogo={{ objetos: host.document.catalog ?? [], conCatalogo: true, crear: async () => null, adoptar: async () => null }}
    indice="unavailable" procesos={[]} actualizar={async () => null}
    eliminar={async (object, choice, seen) => {
      const made = await attemptDelete(host.document, object, choice, seen);
      if (made.state !== 'deleted') return made;
      await host.change(async () => ({ document: made.result.document }));
      return 'deleted';
    }}
    versiones={{ current: () => host.current(), read: (id, name) => host.read(id, name), any: () => anyVersion(host.document), opening: () => 0 }} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={close}
  />;
}

/** The part of the process confirmation about its versions; the dialog is the app's. */
function ProcessChoice({ host, slug, close }: { host: MemoryHost; slug: string; close: () => void }): ReactNode {
  const [checked, setChecked] = useState(false);
  const process = processesOf(host.document).find((p) => p.slug === slug)!;
  return <Ventana title={process.name} size="estrecha" onClose={close}>
    <DeleteProcessVersions count={processVersionIds(host.document, process.id).length} checked={checked} onChange={setChecked} />
  </Ventana>;
}

/** One entry per screen, in the order of the issues. Each branch adds its own. */
const SCREENS: Readonly<Record<string, (host: MemoryHost, slug: string, close: () => void) => ReactNode>> = {
  Versions: (host, slug, close) => <Stack host={host} slug={slug} close={close} />,
  Catalog: (host, _slug, close) => <Objects host={host} close={close} />,
  Process: (host, slug, close) => <ProcessChoice host={host} slug={slug} close={close} />,
  Window: (_host, slug, close) => <Ventana title={slug} onClose={close}><p>{slug}</p></Ventana>,
  Compare: (host, _slug, close) => <CompareVersionsWindow host={host} before={null} after={null} onClose={close} />,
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
