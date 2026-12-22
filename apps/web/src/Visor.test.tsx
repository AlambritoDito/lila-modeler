// @vitest-environment jsdom
/**
 * The viewer (#653): the gesture math and the mount rule are pure; the component is mounted with a
 * stub `NavigatedViewer`, since jsdom cannot draw bpmn-js (`BottleneckOverlay.ts`).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { processesOf } from '@lila-modeler/engine/project';
import { abrirVisor, AVISO_VISTO, pasoGesto, Visor } from './Visor';
import { EJEMPLOS, proyectoDeEjemplo } from './ejemplos';
import { en as T } from './strings.en';
import { encodeLila } from '@lila-modeler/engine/project';
import { urlReporteActual } from './reportarProblema';
import { sincronizarOverlay } from './BottleneckOverlay';
import { IndexedDbKeptStore, MemoryKeptStore } from './store/keptStore';
import { conservadasDe } from './project';
import { keptSix } from '../../../packages/engine/test/project/fixtures/kept-six';

vi.mock('bpmn-js/lib/NavigatedViewer', () => ({
  default: class {
    importXML = vi.fn(async () => ({ warnings: [] }));
    on = vi.fn();
    destroy = vi.fn();
    get = (): unknown => ({ zoom: vi.fn(() => 1), scroll: vi.fn(), select: vi.fn(), get: vi.fn() });
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver.
vi.mock('./BottleneckOverlay', async (original) => ({ ...(await original<typeof import('./BottleneckOverlay')>()), sincronizarOverlay: vi.fn() }));

globalThis.ResizeObserver ??= class { observe(): void {} disconnect(): void {} unobserve(): void {} };

let root: Root;
let container: HTMLDivElement;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it('one finger pans, a pinch zooms around the fingers', () => {
  expect(pasoGesto([{ x: 10, y: 10 }], [{ x: 25, y: 5 }])).toEqual({ dx: 15, dy: -5, factor: 1, centro: { x: 25, y: 5 } });
  // Spread from 100 to 200 around the same centre.
  expect(pasoGesto([{ x: 50, y: 0 }, { x: 150, y: 0 }], [{ x: 0, y: 0 }, { x: 200, y: 0 }])).toEqual({ dx: 0, dy: 0, factor: 2, centro: { x: 100, y: 0 } });
  // One finger of two moves: the centre moves half as far.
  expect(pasoGesto([{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ x: 0, y: 0 }, { x: 100, y: 40 }]).dy).toBe(20);
  // Two fingers on one spot never divide by zero.
  expect(pasoGesto([{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 9, y: 5 }, { x: 5, y: 5 }]).factor).toBe(1);
});

it('a phone opens the viewer, a tablet or a desktop the editor, unless the URL says', () => {
  expect(abrirVisor('?visor', 1080)).toBe(true);
  expect(abrirVisor('', 390)).toBe(true);
  expect(abrirVisor('?editor', 390)).toBe(false);
  expect(abrirVisor('', 768)).toBe(false);
});

it('lists the examples and, for a repository, its processes', async () => {
  const pedido = proyectoDeEjemplo('pedido');
  const [mm3] = processesOf(proyectoDeEjemplo('mm3'));
  const doc = { ...pedido, process: { slug: 'pedido', name: 'Pedido' }, processes: [{ ...mm3!, slug: 'mm3', name: 'Cola' }] };
  await act(async () => root.render(<Visor inicial={doc} />));
  const procesos = container.querySelector<HTMLSelectElement>('.visor-procesos')!;
  expect([...procesos.options].map((o) => o.text)).toEqual(['Pedido', 'Cola']);
  expect(container.querySelector<HTMLSelectElement>('.visor-ejemplos')!.options).toHaveLength(EJEMPLOS.length + 1);
  // The mobile notice is there on every visit.
  expect(container.querySelector('.visor-aviso h2')!.textContent).toBe(T.visor.avisoTitulo);
  // Nothing in the gallery carries a run, so there is no heat map to show.
  expect(container.querySelector<HTMLInputElement>('.visor-calor input')!.disabled).toBe(true);
});

it('the mobile notice opens on the first visit only', async () => {
  const showModal = vi.fn();
  HTMLDialogElement.prototype.showModal = showModal;
  localStorage.removeItem(AVISO_VISTO);
  await act(async () => root.render(<Visor inicial={null} />));
  expect(showModal).toHaveBeenCalled();
  await act(async () => { container.querySelector('dialog')!.dispatchEvent(new Event('close')); });
  expect(localStorage.getItem(AVISO_VISTO)).toBe('1');
  await act(async () => root.unmount());
  showModal.mockClear();
  root = createRoot(container);
  await act(async () => root.render(<Visor inicial={null} />));
  expect(showModal).not.toHaveBeenCalled();
});

it('offers Report a problem with the same prefilled form as the editor (#645)', async () => {
  await act(async () => root.render(<Visor inicial={null} />));
  const enlace = [...container.querySelectorAll<HTMLAnchorElement>('.visor-barra a')].find((a) => a.textContent === T.app.reportarProblema)!;
  expect(enlace.href).toBe(urlReporteActual());
  expect(enlace.href).toContain('/issues/new?template=bug_report.yml&version=');
  expect(enlace.target).toBe('_blank');
  expect(enlace.rel).toBe('noopener noreferrer');
});

it('#814: a picked file of 2 GiB is refused from its size, before any byte is read; a small .lila opens', async () => {
  await act(async () => root.render(<Visor inicial={proyectoDeEjemplo('pedido')} />));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const elegir = async (file: File): Promise<void> => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
  await elegir({ name: 'big.lila', size: 2_147_483_648, arrayBuffer } as unknown as File);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(T.proyecto.errorLimiteArchivo);
  expect(arrayBuffer).not.toHaveBeenCalled();
  const pedido = proyectoDeEjemplo('pedido');
  await elegir(new File([encodeLila({ ...pedido, name: 'Small one' })], 'small.lila'));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it('#818: the viewer opening a .lila with kept entries writes nothing to the byte store and no kept.v1', async () => {
  const guardar = [vi.spyOn(MemoryKeptStore.prototype, 'save'), vi.spyOn(IndexedDbKeptStore.prototype, 'save')];
  localStorage.clear();
  await act(async () => root.render(<Visor inicial={proyectoDeEjemplo('pedido')} />));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File([keptSix() as BlobPart], 'hotel.lila')], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  // Read by the viewer: what it kept is in memory, and nothing went anywhere else.
  await vi.waitFor(() => expect(conservadasDe('qa-project')).toBeDefined());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  for (const spy of guardar) expect(spy).not.toHaveBeenCalled();
  expect(localStorage.getItem('lila.kept.v1')).toBeNull();
  vi.restoreAllMocks();
});

it('#924: the viewer paints the last saved run; without dates, the last by id as before', async () => {
  const pedido = proyectoDeEjemplo('pedido');
  const [uno, dos] = Object.keys(pedido.scenarios) as [string, string];
  const run = (id: string, scenarioName: string, savedAt?: string) => ({
    id, scenarioName, ...(savedAt === undefined ? {} : { savedAt }), result: { id } as never,
    inputs: { modelRevision: pedido.model.revision, scenarioRevision: pedido.scenarioRevisions[scenarioName] ?? 0, xml: pedido.model.xml, scenario: {} },
  });
  const painted = async (runs: ReturnType<typeof run>[]): Promise<unknown> => {
    vi.mocked(sincronizarOverlay).mockClear();
    await act(async () => root.render(<Visor key={runs.map((r) => r.savedAt).join()} inicial={{ ...pedido, runs }} />));
    await vi.waitFor(() => expect(sincronizarOverlay).toHaveBeenCalled());
    return vi.mocked(sincronizarOverlay).mock.lastCall![1]?.result;
  };
  expect(await painted([run('a', uno), run('b', dos)])).toEqual({ id: 'b' });
  expect(await painted([run('a', uno, '2026-12-02T09:30:00.000Z'), run('b', dos, '2026-12-01T10:00:00.000Z')])).toEqual({ id: 'a' });
});
