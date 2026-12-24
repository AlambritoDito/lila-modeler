// @vitest-environment jsdom
/// <reference path="../../../packages/engine/src/bpmn/bpmn-auto-layout.d.ts" />
/**
 * The export of the repository manual (#990): `ReportDialog` with the engine's real builder over the
 * synthetic Insights Hotel (`manual-hotel.ts`, `docs/EXAMPLES_POLICY.md`: invented names). Only the
 * pictures of a Word file are faked: jsdom has no canvas. The shell's side (File menu, ⌘K, the
 * native menu, the live canvas, the browser's download) belongs to the app that mounts it.
 */
import { messages } from '@lila-modeler/engine/messages';
import { processesOf, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEN_CARTER, DANA_KOWAL } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { leakyHotelRepository, manualHotelRepository } from '../../../packages/engine/test/project/fixtures/manual-hotel.js';
import { setLocale } from './i18n';
import { ReportDialog, type FormatoInforme } from './ReportDialog';
import { en } from './strings.en';
import { es } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T = en.informe;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

/** The signature and size a PNG starts with: what the builder and `toDocx` read of one. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

type Rasterizar = (svg: string, width: number, height: number) => Promise<Uint8Array>;
type Guardar = (tipo: FormatoInforme, datos: Uint8Array | string, nombre: string) => unknown;

interface Opciones {
  leer?: () => Promise<{ documento: ProjectDocument }>;
  rasterizar?: Rasterizar;
  guardar?: Guardar;
  escritorio?: boolean;
}

async function montar(documento: ProjectDocument, opciones: Opciones = {}) {
  const contenedor = document.createElement('div');
  const abridor = document.createElement('button');
  document.body.append(abridor, contenedor);
  const raiz = createRoot(contenedor);
  const leer = vi.fn(opciones.leer ?? (async () => ({ documento })));
  const rasterizar = vi.fn<Rasterizar>(opciones.rasterizar ?? (async (_svg, w, h) => png(w, h)));
  const guardar = vi.fn<Guardar>(opciones.guardar ?? (() => undefined));
  const cerrado = vi.fn();
  let abrir!: () => void;
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    abrir = () => setAbierto(true);
    if (!abierto) return null;
    return <ReportDialog leer={leer} locale={localeDelArnes} rasterizar={rasterizar} guardar={guardar} escritorio={opciones.escritorio ?? false}
      onCerrar={() => { cerrado(); setAbierto(false); }} />;
  }
  abridor.focus();
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  const q = <E extends Element>(s: string): E | null => contenedor.querySelector<E>(s);
  const boton = (nombre: string): HTMLButtonElement => [...contenedor.querySelectorAll('button')].find((b) => b.textContent === nombre)!;
  const casillas = (): HTMLInputElement[] => [...contenedor.querySelectorAll<HTMLInputElement>('.manual-lista input')];
  const personas = (): HTMLInputElement => q<HTMLInputElement>('.manual-cuerpo > label input[type="checkbox"]')!;
  const radios = (): HTMLInputElement[] => [...contenedor.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const estado = (): string => q('[aria-live="polite"]')!.textContent!;
  const pulsar = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
  /** Lets the export go on until `hasta`. */
  const esperar = async (hasta: () => boolean) => {
    for (let n = 0; n < 500 && !hasta(); n++) await act(async () => { await new Promise((ok) => setTimeout(ok, 10)); });
    expect(hasta()).toBe(true);
  };
  await esperar(() => casillas().length > 0);
  return { contenedor, abridor, leer, rasterizar, guardar, cerrado, q, boton, casillas, personas, radios, estado, pulsar, esperar, abrir: () => act(async () => { abrir(); }) };
}

let localeDelArnes: 'en' | 'es' = 'en';
afterEach(() => { localeDelArnes = 'en'; });

type Montado = Awaited<ReturnType<typeof montar>>;

/** Presses Export with `formato` and returns what was saved. */
async function exportar(m: Montado, formato: FormatoInforme): Promise<{ datos: Uint8Array | string; nombre: string }> {
  const antes = m.guardar.mock.calls.length;
  await m.pulsar(m.radios()[formato === 'docx' ? 0 : 1]!);
  await m.pulsar(m.boton(T.exportar));
  await m.esperar(() => m.estado() === T.guardado);
  expect(m.guardar.mock.calls.length).toBe(antes + 1);
  const [tipo, datos, nombre] = m.guardar.mock.calls[antes]!;
  expect(tipo).toBe(formato);
  return { datos, nombre };
}

const word = (datos: Uint8Array | string): { xml: string; media: string[] } => {
  const files = unzipSync(datos as Uint8Array);
  return { xml: strFromU8(files['word/document.xml']!), media: Object.keys(files).filter((f) => f.startsWith('word/media/')) };
};
const pagina = (datos: Uint8Array | string): Document => new DOMParser().parseFromString(datos as string, 'text/html');

/** The XML of one process, renamed or grown. */
function conModelo(documento: ProjectDocument, slug: string, cambia: (xml: string) => string): ProjectDocument {
  const processes = processesOf(documento).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: cambia(p.model.xml) } } : p));
  return withProcesses(documento, processes, { repository: true });
}

describe('the export of the repository manual (#990)', () => {
  it('lists the processes of the hotel in project order, all checked, and saves three pictures and four chapters', async () => {
    const hotel = await manualHotelRepository();
    const m = await montar(hotel);
    const nombres = m.casillas().map((c) => c.parentElement!.textContent);
    expect(nombres).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive']);
    expect(m.casillas().every((c) => c.checked)).toBe(true);
    expect(m.radios()[0]!.checked).toBe(true);
    expect(m.contenedor.textContent).toContain(T.textoLibre);

    const docx = await exportar(m, 'docx');
    expect(docx.nombre).toBe(`${hotel.name} manual`);
    const { xml, media } = word(docx.datos);
    expect(media).toHaveLength(3);
    for (const nombre of nombres) expect(xml).toContain(nombre);
    expect(m.rasterizar).toHaveBeenCalledTimes(3);
    // One read for the list, one for the file.
    expect(m.leer).toHaveBeenCalledTimes(2);

    const html = await exportar(m, 'html');
    expect(m.contenedor.textContent).toContain(T.textoLibre);
    const dom = pagina(html.datos);
    expect(dom.querySelectorAll('img')).toHaveLength(3);
    expect([...dom.querySelectorAll('h2')].map((h) => h.textContent).slice(0, 4)).toEqual(nombres);
  }, 30_000);

  it('the file is of the repository as read when Export was pressed, unsaved renames included', async () => {
    const hotel = await manualHotelRepository();
    let actual = hotel;
    const m = await montar(hotel, { leer: async () => ({ documento: actual }) });
    const sistema = hotel.catalog!.find((o) => o.type === 'system' && o.name === 'Property system')!;
    actual = conModelo(hotel, 'check-in', (xml) => xml.replace('name="Verify booking"', 'name="Verify the reservation"'));
    actual = { ...actual, catalog: hotel.catalog!.map((o) => (o === sistema ? { ...o, name: 'Front desk system' } : o)) };
    const { datos } = await exportar(m, 'html');
    const texto = pagina(datos).body.textContent!;
    expect(texto).toContain('Verify the reservation');
    expect(texto).toContain('Front desk system');
    expect(texto).not.toContain('Property system');
  }, 30_000);

  it('exports the chosen processes only, and nothing without one, saying why', async () => {
    const m = await montar(await manualHotelRepository());
    await m.pulsar(m.boton(T.ninguno));
    expect(m.casillas().some((c) => c.checked)).toBe(false);
    const boton = m.boton(T.exportar);
    expect(boton.disabled).toBe(true);
    expect(document.getElementById(boton.getAttribute('aria-describedby')!)!.textContent).toBe(T.sinProcesos);
    await m.pulsar(m.boton(T.todos));
    expect(boton.disabled).toBe(false);
    await m.pulsar(m.casillas()[1]!);
    const { datos } = await exportar(m, 'html');
    const capitulos = [...pagina(datos).querySelectorAll('h2')].map((h) => h.textContent);
    expect(capitulos).toContain('Check-out');
    expect(capitulos).not.toContain('Billing');
  }, 30_000);

  it('leaves persons out unless the box is ticked, and the box is off again the next time', async () => {
    const m = await montar(await leakyHotelRepository());
    const prohibido = ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL];
    expect(m.personas().checked).toBe(false);
    const sinWord = word((await exportar(m, 'docx')).datos).xml;
    const sinHtml = (await exportar(m, 'html')).datos as string;
    for (const palabra of prohibido) {
      expect(sinWord).not.toContain(palabra);
      expect(sinHtml).not.toContain(palabra);
    }
    await m.pulsar(m.personas());
    const con = pagina((await exportar(m, 'html')).datos);
    expect([...con.querySelectorAll('h2')].map((h) => h.textContent)).toContain(messages('en').cli.manualAnnex('person'));
    expect(con.body.textContent).toContain('Ben Carter');
    await m.pulsar(m.boton(T.cerrar));
    await m.abrir();
    await m.esperar(() => m.casillas().length > 0);
    expect(m.personas().checked).toBe(false);
  }, 30_000);

  it('says how far it is, and Cancel stops it without saving, leaving the dialog open', async () => {
    let soltar: (() => void) | undefined;
    const dichos: string[] = [];
    const m: Montado = await montar(await manualHotelRepository(), {
      rasterizar: (_svg, w, h) => new Promise((ok) => {
        dichos.push(m.estado());
        if (dichos.length === 1) ok(png(w, h));
        else soltar = () => ok(png(w, h));
      }),
    });
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => soltar !== undefined);
    expect(m.estado()).toBe(T.progreso(1, 4));
    expect(m.boton(T.exportar).disabled).toBe(true);
    // The disabled button had the focus to lose.
    expect(document.activeElement).toBe(m.boton(T.cancelar));
    await m.pulsar(m.boton(T.cancelar));
    expect(m.estado()).toBe(T.cancelado);
    expect(m.boton(T.exportar).disabled).toBe(false);
    await act(async () => { soltar!(); await new Promise((ok) => setTimeout(ok, 200)); });
    expect(m.rasterizar).toHaveBeenCalledTimes(2);
    expect(m.guardar).not.toHaveBeenCalled();
    expect(m.estado()).toBe(T.cancelado);
    expect(m.cerrado).not.toHaveBeenCalled();
  }, 30_000);

  it('Esc closes, cancels the export and gives the focus back', async () => {
    let soltar: (() => void) | undefined;
    const m = await montar(await manualHotelRepository(), { rasterizar: (_svg, w, h) => new Promise((ok) => { soltar = () => ok(png(w, h)); }) });
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => soltar !== undefined);
    await act(async () => { m.q('dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(m.q('dialog')).toBeNull();
    expect(document.activeElement).toBe(m.abridor);
    await act(async () => { soltar!(); await new Promise((ok) => setTimeout(ok, 200)); });
    expect(m.rasterizar).toHaveBeenCalledOnce();
    expect(m.guardar).not.toHaveBeenCalled();
  }, 30_000);

  it('goes on past a diagram that cannot be drawn and notes it, in either language', async () => {
    let primero = true;
    localeDelArnes = 'es';
    setLocale('es');
    const m = await montar(await manualHotelRepository(), {
      rasterizar: async (_svg, w, h) => {
        if (primero) { primero = false; throw new Error('canvas too large'); }
        return png(w, h);
      },
    });
    await m.pulsar(m.boton(es.informe.exportar));
    await m.esperar(() => m.estado() === es.informe.guardado);
    const { media } = word(m.guardar.mock.calls[0]![1]);
    expect(media).toHaveLength(2);
    const notas = [...m.contenedor.querySelectorAll('.manual-notas li')].map((li) => li.textContent);
    expect(notas.join(' ')).toContain('canvas too large');
    expect(m.contenedor.querySelector('h3')!.textContent).toBe(es.informe.notas(notas.length));
  }, 30_000);

  it('shows why the file was not saved, and says so when the save dialog was dismissed', async () => {
    let veces = 0;
    const m = await montar(await manualHotelRepository(), {
      guardar: async () => {
        if (veces++ === 0) throw new Error('the export is larger than 64 MB');
        return null;
      },
    });
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.q('[role="alert"]') !== null);
    expect(m.q('[role="alert"]')!.textContent).toBe(T.error('the export is larger than 64 MB'));
    expect(m.estado()).toBe('');
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.estado() === T.noGuardado);
    expect(m.q('[role="alert"]')).toBeNull();
  }, 30_000);

  it('warns before a very large HTML manual on the desktop only', async () => {
    const hotel = conModelo(await manualHotelRepository(), 'billing', (xml) => `${xml}<!--${'x'.repeat(21 * 1024 * 1024)}-->`);
    const escritorio = await montar(hotel, { escritorio: true });
    const aviso = (m: Montado): boolean => m.contenedor.textContent!.includes(T.htmlGrande);
    expect(aviso(escritorio)).toBe(false);
    await escritorio.pulsar(escritorio.radios()[1]!);
    expect(aviso(escritorio)).toBe(true);
    expect(escritorio.boton(T.exportar).disabled).toBe(false);
    // Without the large process there is nothing to warn about.
    await escritorio.pulsar(escritorio.casillas()[1]!);
    expect(aviso(escritorio)).toBe(false);
    const web = await montar(hotel);
    await web.pulsar(web.radios()[1]!);
    expect(aviso(web)).toBe(false);
  }, 30_000);
});
