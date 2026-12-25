// @vitest-environment jsdom
/**
 * #1233: the `VersionsHost` of the app, over the real engine, the real `BrowserStore` and the
 * versions Hotel. The canvas is a stand-in that keeps the XML it was given.
 */
import { createHash } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asVersion3, createQualityRecord, createVersion, deleteVersion, processesOf, readVersion, recoverVersion, setQualityEnabled, updateVersion,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { MemoryKeptStore } from './store/keptStore';
import { en as T } from './strings.en';
import type { Modelador } from './Modeler';
import type { VersionsHost } from './versiones/host';
import type { QualityHost } from './calidad/host';
import { setLocale } from './i18n';

/** The part of the fixture this suite reads: importing its types would break the type check. */
interface VersionsHotel { readonly files: Readonly<Record<string, string>> }
const [fixture] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<VersionsHotel>; versionsHotelLila: () => Promise<Uint8Array> }>(
  '../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));

const mocks = vi.hoisted(() => ({
  host: null as VersionsHost | null,
  quality: null as QualityHost | null,
  lienzo: { xml: '', abierto: [] as string[], falla: false, ilegible: false, cambio: () => {}, estado: (_estado: unknown) => {} },
}));
vi.mock('./useVersiones', async (real) => {
  const modulo = await real<typeof import('./useVersiones')>();
  const { useVersiones } = modulo;
  return { ...modulo, useVersiones: (de: Parameters<typeof useVersiones>[0]) => (mocks.host = useVersiones(de)) };
});
vi.mock('./calidad/appHost', async (real) => {
  const { useQualityHost } = await real<typeof import('./calidad/appHost')>();
  return { useQualityHost: (app: Parameters<typeof useQualityHost>[0]) => (mocks.quality = useQualityHost(app)) };
});
vi.mock('./theme/applyTheme', async (real) => ({ ...(await real<object>()), applyTheme: vi.fn() }));
vi.mock('./PropertiesPanel', async (real) => ({ ...(await real<object>()), PanelPropiedades: () => null }));
vi.mock('./ScenarioPanel', async (real) => ({ ...(await real<object>()), ScenarioPanel: () => null }));
vi.mock('./Modeler', () => ({ Lienzo: ({ xmlInicial, onListo, onEstado }: { xmlInicial: string; onListo: (m: Modelador) => void; onEstado: (estado: unknown) => void }) => {
  mocks.lienzo.estado = onEstado;
  const inicial = useRef(xmlInicial);
  useEffect(() => {
    mocks.lienzo.xml = inicial.current;
    const nada = () => {};
    onListo({
      exportar: async () => mocks.lienzo.xml,
      abrir: async (xml: string) => { if (mocks.lienzo.falla) return false; mocks.lienzo.xml = xml; mocks.lienzo.abierto.push(xml); return true; },
      comprobar: async () => { if (mocks.lienzo.ilegible) throw new Error('no diagram to display'); },
      suscribir: (eventos: string[], cambio: () => void) => { if (eventos.join() === 'commandStack.changed') mocks.lienzo.cambio = cambio; return nada; },
      cuellos: nada, ajustar: nada, zoom: nada, repintar: nada, validacion: nada, seleccionar: nada, enfocar: nada, porcentajes: nada,
      etiquetasPaso: nada, referencias: nada, redimensionar: nada, teclado: nada, deshacer: nada, alinear: nada, alineable: () => 0,
      datosPerdidos: () => false, descartarDatosPerdidos: nada, simulacionTokens: nada,
      servicios: { selection: { get: () => [], select: nada }, canvas: { viewbox: () => ({ x: 0, y: 0, width: 1, height: 1 }), getRootElement: () => null }, elementRegistry: { filter: () => [] }, directEditing: { isActive: () => false } },
    } as unknown as Modelador);
  }, [onListo]);
  return <div>canvas</div>;
} }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let hotel: VersionsHotel;
let kept: MemoryKeptStore;
let descargas: Blob[];
/** Holds or fails the next saves. */
let antesDeGuardar: () => Promise<void>;

const host = (): VersionsHost => mocks.host!;
const sha = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const pausa = (ms = 60) => act(async () => { await new Promise((listo) => { setTimeout(listo, ms); }); });

/** A new page over the same `localStorage` and byte store. */
async function montar(): Promise<void> {
  vi.resetModules();
  const [{ App }, { BrowserStore }] = await Promise.all([import('./App'), import('./store/BrowserStore')]);
  const store = new BrowserStore(undefined, kept);
  const guardar = store.saveProject.bind(store);
  store.saveProject = async (...args: Parameters<typeof guardar>) => { await antesDeGuardar(); return guardar(...args); };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<App store={store} />));
  await pausa(250);
}
async function recargar(): Promise<void> {
  await act(async () => root.unmount());
  container.remove();
  await montar();
}
async function click(label: string): Promise<void> {
  await act(async () => {
    const button = [...container.querySelectorAll('button')].filter((b) => b.textContent === label).at(-1);
    expect(button, label).toBeDefined();
    button!.click();
  });
}
/** Opens `bytes` with the app's own «Open». */
async function abrir(bytes: Uint8Array): Promise<void> {
  await click(T.app.abrir);
  if (container.querySelector<HTMLDialogElement>('dialog.confirmar-reemplazo')?.open === true) await click(T.app.descartar);
  const input = [...document.body.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((i) => i.accept.includes('.lila'))!;
  expect(input, [...document.body.querySelectorAll('input[type="file"]')].map((i) => (i as HTMLInputElement).accept).join('|')).toBeDefined();
  Object.defineProperty(input, 'files', { value: [new File([bytes as BlobPart], 'Hotel.lila')], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change')); });
  await vi.waitFor(async () => { await pausa(); expect(processesOf((await host().current()).document).length).toBeGreaterThan(1); }, { timeout: 5000 });
  await pausa(250);
}
async function guardar(): Promise<Record<string, Uint8Array>> {
  const antes = descargas.length;
  await click(T.app.guardar);
  await vi.waitFor(async () => { await pausa(); expect(descargas.length).toBe(antes + 1); });
  await pausa();
  return unzipSync(new Uint8Array(await descargas.at(-1)!.arrayBuffer()));
}
/** The change as a screen runs it, inside `act`. */
async function cambiar<R extends { readonly document: ProjectDocument }>(operation: (document: ProjectDocument, read: VersionsHost['read']) => Promise<R>): Promise<R | null> {
  let hecho: Promise<R | null>;
  await act(async () => { hecho = host().change(operation); await hecho.catch(() => {}); });
  await pausa();
  return await hecho!;
}
const sinGuardar = (): boolean => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** An edit of the canvas, as bpmn-js reports it. */
async function editar(de: string, a: string): Promise<void> {
  expect(mocks.lienzo.xml).toContain(de);
  await act(async () => { mocks.lienzo.xml = mocks.lienzo.xml.replace(de, a); mocks.lienzo.cambio(); });
  await pausa(250);
}
const crear = (name: string) => async (document: ProjectDocument, read: VersionsHost['read']) =>
  createVersion(document, read, processesOf(document)[0]!.id!, { name, createdAt: '2026-12-10T10:00:00.000Z' });
const borrar = (id: string) => async (document: ProjectDocument) => ({ document: deleteVersion(document, id) });
/** The card files and frozen files of a saved archive against `files`, byte for byte. */
function iguales(guardado: Record<string, Uint8Array>, files: Readonly<Record<string, string>>): void {
  const nombres = Object.keys(guardado).filter((n) => n.startsWith('records/process-version/'));
  expect(nombres.sort()).toEqual(Object.keys(files).sort());
  for (const nombre of nombres) expect(sha(guardado[nombre]!), nombre).toBe(sha(files[nombre]!));
}
async function integridad(id: string): Promise<string> {
  const { document } = await host().current();
  return (await readVersion(document, host().read, id)).integrity;
}

beforeEach(async () => {
  setLocale('en');
  localStorage.clear();
  descargas = [];
  antesDeGuardar = async () => {};
  kept = new MemoryKeptStore();
  mocks.host = null;
  mocks.lienzo = { xml: '', abierto: [], falla: false, ilegible: false, cambio: () => {}, estado: () => {} };
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'test', tokens: {} }) }));
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (blob: Blob) => { descargas.push(blob); return 'blob:mock'; }, revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  hotel = await (await fixture!()).versionsHotel();
  await montar();
  await abrir(await (await fixture!()).versionsHotelLila());
}, 30000);
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the files of saved versions (#1233)', () => {
  it('opening is saved; an edit, a save, a reload and a save keep the 4 cards and 7 frozen files', async () => {
    expect(sinGuardar()).toBe(false);
    await editar('name="Verify booking"', 'name="Verify it"');
    iguales(await guardar(), hotel.files);
    await recargar();
    expect(await integridad('constructor')).toBe('ok');
    await editar('name="Verify it"', 'name="Verify twice"');
    iguales(await guardar(), hotel.files);
  });

  it('a created version is unsaved until a save writes its card and files; a reload reads it', async () => {
    const hecho = await cambiar(crear('1.1'));
    const { id } = hecho!;
    expect(sinGuardar()).toBe(true);
    // Not written yet: the texts are in the document, and creating it did not reload the canvas.
    expect((await host().current()).document.versionContents).toHaveProperty([id]);
    const guardado = await guardar();
    expect(guardado).toHaveProperty([`records/process-version/${id}.json`]);
    expect(guardado).toHaveProperty([`records/process-version/${id}/model.bpmn`]);
    expect(sinGuardar()).toBe(false);
    expect((await host().current()).document.versionContents).toBeUndefined();
    const mirror = localStorage.getItem('lila.project.v1')!;
    expect(mirror).toContain(id);
    expect(mirror).not.toContain('versionContents');
    await recargar();
    expect(await integridad(id)).toBe('ok');
    expect(await guardar()).toHaveProperty([`records/process-version/${id}/model.bpmn`]);
  });

  it('a creation that was not saved asks before unload and is not there after a reload', async () => {
    await guardar();
    const { id } = (await cambiar(crear('1.1')))!;
    expect(sinGuardar()).toBe(true);
    await recargar();
    const { document } = await host().current();
    expect(document.versions!.map((v) => v.id)).not.toContain(id);
    expect(document.versions).toHaveLength(4);
    expect(await integridad('constructor')).toBe('ok');
    iguales(await guardar(), hotel.files);
  });

  it('a deletion reaches the byte store only with the save', async () => {
    await guardar();
    await cambiar(borrar('constructor'));
    expect(sinGuardar()).toBe(true);
    await recargar();
    expect(await integridad('constructor')).toBe('ok');
    await cambiar(borrar('constructor'));
    const sin = Object.fromEntries(Object.entries(hotel.files).filter(([n]) => !n.includes('/constructor')));
    iguales(await guardar(), sin);
    expect(sinGuardar()).toBe(false);
    await vi.waitFor(() => expect(kept.keys().some((k) => k[2].includes('/constructor'))).toBe(false));
    await recargar();
    expect((await host().current()).document.versions).toHaveLength(3);
    iguales(await guardar(), sin);
  });

  it('a rename marks unsaved; saving clears it', async () => {
    await cambiar((document, read) => updateVersion(document, read, 'constructor', { name: 'Renamed', today: '2026-12-10' }));
    expect(sinGuardar()).toBe(true);
    await guardar();
    expect(sinGuardar()).toBe(false);
  });

  it('without a byte store a reload keeps the cards, reads them missing and a save asks first', async () => {
    kept = new MemoryKeptStore(false);
    await guardar();
    await recargar();
    expect((await host().current()).document.versions).toHaveLength(4);
    expect(await integridad('constructor')).toBe('missing');
    await click(T.app.guardar);
    await vi.waitFor(async () => { await pausa(); expect(container.querySelector('dialog.confirmar-faltantes')).not.toBeNull(); });
  });
});

describe('the host (#1233)', () => {
  it('current() holds the unsaved edits and names the process on the canvas', async () => {
    const antes = host().revision;
    await editar('name="Verify booking"', 'name="Verify it"');
    expect(host().revision).not.toBe(antes);
    const { document, onCanvas } = await host().current();
    expect(processesOf(document)[0]!.slug).toBe(onCanvas);
    expect(processesOf(document)[0]!.model.xml).toContain('Verify it');
  });

  it('a change waits for a save that is running, and its version stays unsaved', async () => {
    let soltar!: () => void;
    antesDeGuardar = () => new Promise<void>((resolve) => { soltar = resolve; });
    await click(T.app.guardar);
    let hecho!: Promise<{ id: string } | null>;
    const operacion = vi.fn(crear('1.1'));
    await act(async () => { hecho = host().change(operacion); });
    await pausa(120);
    expect(operacion).not.toHaveBeenCalled();
    antesDeGuardar = async () => {};
    await act(async () => { soltar(); });
    let id = '';
    await act(async () => { id = (await hecho)!.id; });
    await pausa();
    expect((await host().current()).document.versionContents).toHaveProperty([id]);
    expect(sinGuardar()).toBe(true);
  });

  it('a failed save drops nothing', async () => {
    const { id } = (await cambiar(crear('1.1')))!;
    antesDeGuardar = async () => { throw new Error('disk full'); };
    await click(T.app.guardar);
    await pausa();
    expect((await host().current()).document.versionContents).toHaveProperty([id]);
    expect(sinGuardar()).toBe(true);
    antesDeGuardar = async () => {};
    expect(await guardar()).toHaveProperty([`records/process-version/${id}/model.bpmn`]);
  });

  it('rejects with the reason, and nothing changes, when the operation throws or the project changed', async () => {
    await expect(cambiar(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(cambiar(async (document, read) => {
      const hecho = await crear('1.1')(document, read);
      mocks.lienzo.xml = mocks.lienzo.xml.replace('name="Verify booking"', 'name="Under it"');
      mocks.lienzo.cambio();
      return hecho;
    })).rejects.toThrow(T.app.versionesProyectoCambio);
    expect((await host().current()).document.versions).toHaveLength(4);
    // The lock was given back: the next one runs.
    expect(await cambiar(crear('1.2'))).not.toBeNull();
  });
});

describe('a project that has no versions yet (#1233)', () => {
  /** The sample the app starts with: one process, version 1, on a fresh page. */
  beforeEach(async () => {
    localStorage.clear();
    await recargar();
  });
  /** As a screen does it: the upgrade first, then the engine over it. */
  const primera = async (document: ProjectDocument, read: VersionsHost['read']) => {
    const v3 = asVersion3(document);
    return createVersion(v3, read, processesOf(v3)[0]!.id!, { name: '1.0', createdAt: '2026-12-10T10:00:00.000Z' });
  };
  const responder = async (label: string): Promise<{ hecho: Promise<{ id: string } | null> }> => {
    let hecho!: Promise<{ id: string } | null>;
    await act(async () => { hecho = host().change(primera); });
    await vi.waitFor(async () => { await pausa(); expect(container.querySelector('dialog.confirmar-mejora')).not.toBeNull(); });
    await click(label);
    await pausa();
    return { hecho };
  };

  it('asks the version 3 question; No changes nothing', async () => {
    const { hecho } = await responder(T.app.cancelar);
    expect(await hecho).toBeNull();
    const { document } = await host().current();
    expect(document.versions).toBeUndefined();
    expect(document.formatVersion).toBeUndefined();
    expect(sinGuardar()).toBe(false);
  });

  it('Yes applies it, the process keeps the id the version names, and a save writes it', async () => {
    const { hecho } = await responder(T.catalogo.mejoraConfirmar);
    const { id } = (await hecho)!;
    const { document } = await host().current();
    expect(document.formatVersion).toBe(3);
    expect(processesOf(document)[0]!.id).toBe(document.versions![0]!.process);
    expect(sinGuardar()).toBe(true);
    const guardado = await guardar();
    expect(guardado).toHaveProperty([`records/process-version/${id}/model.bpmn`]);
    expect((await host().current()).document.versions![0]!.process).toBe(processesOf((await host().current()).document)[0]!.id);
  });
});

describe('results with processes (#1233, #1237)', () => {
  const recuperar = (id: string, as: 'draft' | 'process') => (document: ProjectDocument, read: VersionsHost['read']) =>
    recoverVersion(document, read, id, { as, createdAt: '2026-12-10T10:00:00.000Z', discardDraft: true });
  const RELEASED = 'version-4k9w2m7q1z8c';
  const BILLING = 'version-9p3x5t1r7b2d';
  const slugDe = (hecho: { document: ProjectDocument; process: string }): string => processesOf(hecho.document).find((p) => p.id === hecho.process)!.slug;
  const texto = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  it('recovery replaces the draft on the canvas, scenarios replaced, unsaved', async () => {
    await editar('name="Verify booking"', 'name="Verify it"');
    await cambiar(recuperar(RELEASED, 'draft'));
    expect(mocks.lienzo.xml).toBe(hotel.files[`records/process-version/${RELEASED}/model.bpmn`]);
    const { document } = await host().current();
    expect(JSON.stringify(document.scenarios)).not.toContain('Task_Key');
    expect(sinGuardar()).toBe(true);
    expect(texto((await guardar())['model.bpmn'] ?? new Uint8Array())).not.toContain('Verify it');
  });

  it('a canvas that cannot open the recovered model leaves everything as it was', async () => {
    const antes = mocks.lienzo.xml;
    mocks.lienzo.falla = true;
    await expect(cambiar(recuperar(RELEASED, 'draft'))).rejects.toThrow(/Could not open the diagram/);
    expect(mocks.lienzo.xml).toBe(antes);
    expect(sinGuardar()).toBe(false);
  });

  it('asks what an export loses before replacing a canvas that lost content; Cancel changes nothing', async () => {
    const antes = mocks.lienzo.xml;
    await act(async () => mocks.lienzo.estado({ zoom: 1, elementos: 3, avisos: 1, perdidas: ['unresolved reference <Flow_x>'], refsRotas: [], error: null }));
    let hecho!: Promise<unknown>;
    await act(async () => { hecho = host().change(recuperar(RELEASED, 'draft')); });
    await vi.waitFor(async () => { await pausa(); expect(container.querySelector('dialog.confirmar-perdida')).not.toBeNull(); });
    await click(T.app.cancelar);
    expect(await hecho).toBeNull();
    expect(mocks.lienzo.xml).toBe(antes);
    expect(sinGuardar()).toBe(false);
  });

  it('another process changes in the list only', async () => {
    const abiertos = mocks.lienzo.abierto.length;
    const antes = mocks.lienzo.xml;
    await cambiar(async (document) => ({
      document: { ...document, processes: document.processes!.map((p, i) => (i === 0 ? { ...p, model: { ...p.model, xml: p.model.xml.replace('name="Billing"', 'name="Invoices"'), revision: p.model.revision + 1 } } : p)) },
    }));
    expect(mocks.lienzo.abierto).toHaveLength(abiertos);
    expect(mocks.lienzo.xml).toBe(antes);
    expect(processesOf((await host().current()).document)[1]!.model.xml).toContain('name="Invoices"');
    expect(sinGuardar()).toBe(true);
  });

  it('a model the canvas cannot read is kept nowhere, another process included', async () => {
    mocks.lienzo.ilegible = true;
    await expect(cambiar(async (document) => ({
      document: { ...document, processes: document.processes!.map((p, i) => (i === 0 ? { ...p, model: { ...p.model, xml: '<x/>' } } : p)) },
    }))).rejects.toThrow(T.app.errorAbrirDiagrama('no diagram to display'));
    await expect(cambiar(recuperar(BILLING, 'process'))).rejects.toThrow(T.app.errorAbrirDiagrama('no diagram to display'));
    expect(sinGuardar()).toBe(false);
  });

  it('a call right after a change sees what the change did', async () => {
    const recuperado = hotel.files[`records/process-version/${RELEASED}/model.bpmn`]!;
    // Check-in is off the canvas: its recovery is in the list only.
    await act(async () => { [...container.querySelectorAll<HTMLButtonElement>('button.pestana-proceso')].find((b) => b.textContent!.includes('Check-out'))!.click(); });
    await pausa(250);
    let leido = '';
    await act(async () => {
      await host().change(recuperar(RELEASED, 'draft'));
      leido = processesOf((await host().current()).document)[0]!.model.xml;
      await host().change(recuperar(BILLING, 'process'));
    });
    await pausa();
    expect(leido).toBe(recuperado);
    const { document, onCanvas } = await host().current();
    expect(processesOf(document)[0]!.model.xml).toBe(recuperado);
    expect(processesOf(document).at(-1)!.slug).toBe(onCanvas);
  });

  // § 5: the scenarios are those of the version. On the canvas the app adds its default ones, as when it opens a file.
  it('a version without scenarios gets the default ones on the canvas, and is then not taken as a copy of the draft (#1237)', async () => {
    const { id } = (await cambiar(async (document, read) => {
      const made = await createVersion({ ...document, scenarios: {} }, read, processesOf(document)[0]!.id!, { name: 'bare', createdAt: '2026-12-10T10:00:00.000Z' });
      return { ...made, document: { ...made.document, scenarios: document.scenarios } };
    }))!;
    const borrador = (await host().current()).document.scenarios;
    await cambiar(recuperar(id, 'draft'));
    const { document } = await host().current();
    expect(Object.keys(document.scenarios)).toEqual(['as-is.scenario.json', 'to-be.scenario.json']);
    expect(document.scenarios).not.toEqual(borrador);
    await expect(recoverVersion(document, host().read, id, { as: 'draft', createdAt: '2026-12-10T10:00:00.000Z' })).rejects.toMatchObject({ reason: 'draft-not-saved' });
  });

  it('a new process is added and opened', async () => {
    const antes = processesOf((await host().current()).document);
    const hecho = await cambiar(recuperar(BILLING, 'process'));
    const { document, onCanvas } = await host().current();
    expect(processesOf(document)).toHaveLength(antes.length + 1);
    expect(onCanvas).toBe(slugDe(hecho!));
    expect(sinGuardar()).toBe(true);
  });

  it('a new process never takes the folder of a process deleted and not saved', async () => {
    const primero = await cambiar(recuperar(BILLING, 'process'));
    const slug = slugDe(primero!);
    await guardar();
    const nombre = processesOf((await host().current()).document).find((p) => p.slug === slug)!.name;
    await act(async () => { container.querySelector<HTMLButtonElement>(`button[aria-label="${T.procesos.borrarProceso(nombre)}"]`)!.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('dialog.dialogo-proceso button[type="submit"]')!.click(); });
    await pausa(250);
    expect(processesOf((await host().current()).document).map((p) => p.slug)).not.toContain(slug);
    const segundo = await cambiar(recuperar(BILLING, 'process'));
    expect(slugDe(segundo!)).not.toBe(slug);
    expect((await host().current()).onCanvas).toBe(slugDe(segundo!));
  });
});

describe('versions and quality records together (#1300)', () => {
  const calidad = (): QualityHost => mocks.quality!;
  const encender = (d: ProjectDocument) => ({ document: setQualityEnabled(d, true) });
  const anotar = (d: ProjectDocument) => createQualityRecord(d, 'quality-finding', { name: 'Noted', kind: 'observation' }, { today: '2026-12-10' });
  /** A change of the quality host, as a screen runs it. */
  async function registrar<R extends { readonly document: ProjectDocument }>(operation: (d: ProjectDocument) => R): Promise<R | null> {
    let hecho!: Promise<R | null>;
    await act(async () => { hecho = calidad().change(operation); await hecho.catch(() => {}); });
    await pausa();
    return await hecho;
  }
  const registros = async (): Promise<string[]> => ((await calidad().current()).qualityRecords ?? []).map((r) => r.id);
  const tarjetas = async (): Promise<string[]> => ((await host().current()).document.versions ?? []).map((v) => v.id);
  const deshacer = async (): Promise<void> => {
    await act(async () => { [...container.querySelectorAll<HTMLButtonElement>('.menu-archivo button')].find((b) => b.textContent === T.catalogo.deshacer)!.click(); });
    await pausa();
  };

  it('a project with both is saved, reloaded and reopened whole, and its versions are read by both hosts', async () => {
    await registrar(encender);
    const registro = (await registrar(anotar))!.id;
    const { id } = (await cambiar(crear('1.1')))!;
    const guardado = await guardar();
    for (const nombre of ['records/quality.json', `records/quality-finding/${registro}.json`, `records/process-version/${id}.json`, `records/process-version/${id}/model.bpmn`]) expect(guardado).toHaveProperty([nombre]);
    expect(sinGuardar()).toBe(false);
    const entero = async (): Promise<void> => {
      expect(await registros()).toEqual([registro]);
      expect(await tarjetas()).toContain(id);
      expect(await integridad(id)).toBe('ok');
      expect(sha((await calidad().read(id, 'model.bpmn'))!)).toBe(sha(guardado[`records/process-version/${id}/model.bpmn`]!));
      expect(sinGuardar()).toBe(false);
    };
    await recargar();
    await entero();
    localStorage.clear();
    await recargar();
    await abrir(zipSync(guardado));
    await entero();
  });

  it('one undo for both: it takes back the record, never the version made before or after it', async () => {
    await registrar(encender);
    await registrar(anotar);
    const primera = (await cambiar(crear('1.1')))!.id;
    await deshacer();
    expect(await registros()).toEqual([]);
    expect(await tarjetas()).toContain(primera);
    // A version needs a change since the last one.
    await editar('name="Verify booking"', 'name="Verify it"');
    const segunda = (await cambiar(crear('1.2')))!.id;
    await registrar(anotar);
    await deshacer();
    expect(await registros()).toEqual([]);
    expect(await tarjetas()).toEqual(expect.arrayContaining([primera, segunda]));
    expect(sinGuardar()).toBe(true);
  });

  it('a recovered draft keeps the undo of a record', async () => {
    await registrar(encender);
    await registrar(anotar);
    await cambiar((d, read) => recoverVersion(d, read, 'version-4k9w2m7q1z8c', { as: 'draft', createdAt: '2026-12-10T10:00:00.000Z', discardDraft: true }));
    const recuperado = mocks.lienzo.xml;
    await deshacer();
    expect(await registros()).toEqual([]);
    expect(mocks.lienzo.xml).toBe(recuperado);
  });

  it('a record written while a save runs waits for it, and stays unsaved', async () => {
    await registrar(encender);
    await cambiar(crear('1.1'));
    let soltar!: () => void;
    antesDeGuardar = () => new Promise<void>((resolve) => { soltar = resolve; });
    await click(T.app.guardar);
    const operacion = vi.fn(anotar);
    let hecho!: Promise<unknown>;
    await act(async () => { hecho = calidad().change(operacion); });
    await pausa(120);
    expect(operacion).not.toHaveBeenCalled();
    antesDeGuardar = async () => {};
    await act(async () => { soltar(); await hecho; });
    await pausa();
    expect(await registros()).toHaveLength(1);
    expect((await host().current()).document.versionContents).toBeUndefined();
    expect(sinGuardar()).toBe(true);
  });

  it('turning records on waits for the version 3 question of a first version, and does not answer it', async () => {
    localStorage.clear();
    await recargar();
    let version!: Promise<{ id: string } | null>;
    await act(async () => {
      version = host().change(async (document, read) => {
        const v3 = asVersion3(document);
        return createVersion(v3, read, processesOf(v3)[0]!.id!, { name: '1.0', createdAt: '2026-12-10T10:00:00.000Z' });
      });
    });
    await vi.waitFor(async () => { await pausa(); expect(container.querySelector('dialog.confirmar-mejora')).not.toBeNull(); });
    let interruptor!: Promise<unknown>;
    await act(async () => { interruptor = calidad().change(encender); });
    await pausa(120);
    expect(container.querySelector('dialog.confirmar-mejora h2')!.textContent).toBe(T.catalogo.mejoraTitulo);
    await click(T.catalogo.mejoraConfirmar);
    await act(async () => { await interruptor; });
    await pausa();
    expect(await version).not.toBeNull();
    const { document } = await host().current();
    expect(document.quality?.enabled).toBe(true);
    expect(document.versions).toHaveLength(1);
  });
});
