// @vitest-environment jsdom
/// <reference path="../../../packages/engine/src/bpmn/bpmn-auto-layout.d.ts" />
/**
 * The export of the repository manual (#990): `ReportDialog` with the engine's real builder over the
 * synthetic Insights Hotel (`manual-hotel.ts`, `docs/EXAMPLES_POLICY.md`: invented names). Only the
 * pictures of a Word file are faked: jsdom has no canvas. The shell's side (File menu, ⌘K, the
 * native menu, the live canvas, the browser's download) belongs to the app that mounts it.
 */
import { messages } from '@lila-modeler/engine/messages';
import { catalogTable, processesOf, riskControlMatrix, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as writers from '@lila-modeler/engine/process-document';
import { BEN_CARTER, DANA_KOWAL, insightsHotelRepository } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { OVERBOOKING } from '../../../packages/engine/test/project/fixtures/risk-hotel.js';
import { leakyHotelRepository, manualHotelRepository } from '../../../packages/engine/test/project/fixtures/manual-hotel.js';
import { setLocale } from './i18n';
import { ReportDialog, type FormatoInforme } from './ReportDialog';
import { en } from './strings.en';
import { es } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The real writers; `toDocx` is watched so that a test can press Cancel while the file is written.
vi.mock('@lila-modeler/engine/process-document', async (original) => {
  const real = await original<typeof import('@lila-modeler/engine/process-document')>();
  return { ...real, toDocx: vi.fn(real.toDocx) };
});

const T = en.informe;
const apagado = (boton: HTMLButtonElement): boolean => boton.getAttribute('aria-disabled') === 'true';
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
  kind?: 'manual' | 'risks';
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
    return <ReportDialog kind={opciones.kind ?? 'manual'} leer={leer} locale={localeDelArnes} rasterizar={rasterizar} guardar={guardar} escritorio={opciones.escritorio ?? false}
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
  // The manual lists its processes; the risk report says why not, or turns Export on.
  await esperar(() => casillas().length > 0 || (opciones.kind === 'risks' && q('.manual-estado')!.textContent === ''));
  const desmontarYa = () => act(() => { raiz.unmount(); });
  return { desmontarYa, contenedor, abridor, leer, rasterizar, guardar, cerrado, q, boton, casillas, personas, radios, estado, pulsar, esperar, abrir: () => act(async () => { abrir(); }) };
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
    expect(apagado(boton)).toBe(true);
    expect(document.getElementById(boton.getAttribute('aria-describedby')!)!.textContent).toBe(T.sinProcesos);
    await m.pulsar(m.boton(T.todos));
    expect(apagado(boton)).toBe(false);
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
    expect(apagado(m.boton(T.exportar))).toBe(true);
    // Never to the button that cancels: a second Enter must not.
    expect(document.activeElement).not.toBe(m.boton(T.cancelar));
    expect(m.q('dialog')!.contains(document.activeElement)).toBe(true);
    await m.pulsar(m.boton(T.cancelar));
    expect(m.estado()).toBe(T.cancelado);
    expect(apagado(m.boton(T.exportar))).toBe(false);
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

  it('warns before a very large HTML manual on the desktop only, past 20 MiB of XML and not at it', async () => {
    const limite = 20 * 1024 * 1024;
    const hotel = await manualHotelRepository();
    const xml = processesOf(hotel).find((p) => p.slug === 'billing')!.model.xml;
    const resto = limite - new TextEncoder().encode(xml).length - '<!---->'.length;
    const de = (extra: number) => conModelo(hotel, 'billing', (x) => `${x}<!--${'x'.repeat(resto + extra)}-->`);
    const aviso = (m: Montado): boolean => m.contenedor.textContent!.includes(T.htmlGrande);
    /** Billing alone, as HTML. */
    const elegir = async (documento: ProjectDocument, escritorio: boolean): Promise<Montado> => {
      const m = await montar(documento, { escritorio });
      await m.pulsar(m.boton(T.ninguno));
      await m.pulsar(m.casillas()[1]!);
      expect(aviso(m)).toBe(false);
      await m.pulsar(m.radios()[1]!);
      return m;
    };
    expect(aviso(await elegir(de(0), true))).toBe(false);
    const grande = await elegir(de(1), true);
    expect(aviso(grande)).toBe(true);
    expect(apagado(grande.boton(T.exportar))).toBe(false);
    await grande.pulsar(grande.radios()[0]!);
    expect(aviso(grande)).toBe(false);
    expect(aviso(await elegir(de(1), false))).toBe(false);
  }, 30_000);

  it('cannot be left while the file is being saved, and keeps the focus so that the failure is seen', async () => {
    let fallar!: (e: Error) => void;
    const m = await montar(await manualHotelRepository(), { guardar: () => new Promise((_ok, falla) => { fallar = falla; }) });
    m.boton(T.exportar).focus();
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.estado() === T.guardando);
    // Chromium honours one `preventDefault` of Esc: with the focus on the page, the second closes.
    expect(m.q('dialog')!.contains(document.activeElement)).toBe(true);
    expect(apagado(m.boton(T.cancelar))).toBe(true);
    for (let vez = 0; vez < 2; vez++) {
      const tecla = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      await act(async () => { document.activeElement!.dispatchEvent(tecla); });
      expect(tecla.defaultPrevented).toBe(true);
    }
    await m.pulsar(m.boton(T.cancelar));
    expect(m.cerrado).not.toHaveBeenCalled();
    await act(async () => { fallar(new Error('disk full')); });
    expect(m.q('[role="alert"]')!.textContent).toBe(T.error('disk full'));
  }, 30_000);

  it('a dialog the browser closes on its own is closed for the app too, once', async () => {
    const m = await montar(await manualHotelRepository());
    await act(async () => { m.q('dialog')!.dispatchEvent(new Event('close')); });
    expect(m.cerrado).toHaveBeenCalledOnce();
    expect(m.q('dialog')).toBeNull();
    await m.abrir();
    await m.esperar(() => m.casillas().length > 0);
    await m.pulsar(m.boton(T.cancelar));
    // The `close` event that follows `close()`.
    expect(m.cerrado).toHaveBeenCalledTimes(2);
  });

  it('unmounting it, as when the app closes it, saves nothing', async () => {
    let soltar: (() => void) | undefined;
    const m = await montar(await manualHotelRepository(), { rasterizar: (_svg, w, h) => new Promise((ok) => { soltar = () => ok(png(w, h)); }) });
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => soltar !== undefined);
    await m.desmontarYa();
    await act(async () => { soltar!(); await new Promise((ok) => setTimeout(ok, 200)); });
    expect(m.rasterizar).toHaveBeenCalledOnce();
    expect(m.guardar).not.toHaveBeenCalled();
  }, 30_000);

  it('a Cancel pressed while the file is written saves nothing', async () => {
    const m = await montar(await manualHotelRepository());
    const { toDocx } = await vi.importActual<typeof writers>('@lila-modeler/engine/process-document');
    vi.mocked(writers.toDocx).mockImplementationOnce((doc) => {
      m.boton(T.cancelar).click();
      return toDocx(doc);
    });
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => vi.mocked(writers.toDocx).mock.calls.length > 0 && m.estado() === T.cancelado);
    await act(async () => { await new Promise((ok) => setTimeout(ok, 200)); });
    expect(m.guardar).not.toHaveBeenCalled();
    expect(m.estado()).toBe(T.cancelado);
  }, 30_000);

  it('two clicks, or a held Enter, are one export and cancel nothing', async () => {
    const m = await montar(await manualHotelRepository());
    const boton = m.boton(T.exportar);
    boton.focus();
    await act(async () => { boton.click(); });
    await m.pulsar(boton);
    expect(document.activeElement).toBe(boton);
    const repetida = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    await act(async () => { boton.dispatchEvent(repetida); });
    expect(repetida.defaultPrevented).toBe(true);
    await m.esperar(() => m.estado() === T.guardado);
    expect(m.guardar).toHaveBeenCalledOnce();
    expect(m.leer).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('names in the notes a chosen process that is gone when Export is pressed, and fails when all are', async () => {
    const hotel = await manualHotelRepository();
    let actual = hotel;
    const m = await montar(hotel, { leer: async () => ({ documento: actual }) });
    actual = withProcesses(hotel, processesOf(hotel).filter((p) => p.slug !== 'billing'), { repository: true });
    await exportar(m, 'html');
    expect(m.contenedor.querySelector('.manual-notas li')!.textContent).toBe(T.procesoAusente('Billing'));
    await m.pulsar(m.boton(T.ninguno));
    await m.pulsar(m.casillas()[1]!);
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.q('[role="alert"]') !== null);
    expect(m.q('[role="alert"]')!.textContent).toBe(T.error(T.procesoAusente('Billing')));
    expect(m.guardar).toHaveBeenCalledOnce();
  }, 30_000);

  it('tells two processes of one name apart by their files', async () => {
    const hotel = await manualHotelRepository();
    const doble = withProcesses(hotel, processesOf(hotel).map((p) => (p.slug === 'billing' ? { ...p, name: 'Check-in' } : p)), { repository: true });
    const m = await montar(doble);
    expect(m.casillas().map((c) => c.parentElement!.textContent)).toEqual(['Check-in (check-in)', 'Check-in (billing)', 'Check-out', 'Archive']);
  });
});

describe('the export of the risk and control report (#991)', () => {
  const C = messages('en').cli;
  const R = T.riesgos;

  /** Presses Export with `formato` and returns what was saved. */
  async function informe(m: Montado, formato: FormatoInforme): Promise<{ datos: Uint8Array | string; nombre: string }> {
    const antes = m.guardar.mock.calls.length;
    await m.pulsar(m.radios()[formato === 'docx' ? 0 : 1]!);
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.estado() === R.guardado);
    const [tipo, datos, nombre] = m.guardar.mock.calls[antes]!;
    expect(tipo).toBe(formato);
    return { datos, nombre };
  }

  /** The cells, per row, of the first table under the heading `titulo` of the HTML. */
  function filas(datos: Uint8Array | string, titulo: string): string[][] {
    let en = [...pagina(datos).querySelectorAll('h2, h3')].find((h) => h.textContent === titulo)!.nextElementSibling!;
    while (en.querySelector('td') === null) en = en.nextElementSibling!;
    return [...en.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!)).filter((r) => r.length > 0);
  }

  it('offers the format, the persons box and Export, and saves both files with the figures of the register', async () => {
    const hotel = await insightsHotelRepository();
    const m = await montar(hotel, { kind: 'risks' });
    expect(m.q('h2')!.textContent).toBe(R.titulo);
    expect(m.casillas()).toEqual([]);
    expect(m.contenedor.textContent).not.toContain(T.procesos);
    expect(m.contenedor.textContent).toContain(T.textoLibre);
    expect(m.personas().checked).toBe(false);
    expect(document.activeElement).toBe(m.radios()[0]);

    // What the Risk register view lists, and the columns of the matrix view.
    const riesgos = catalogTable(hotel, 'risk').rows.length;
    const controles = riskControlMatrix(hotel.catalog!).controls.length;
    expect([riesgos, controles]).toEqual([6, 4]);
    const html = await informe(m, 'html');
    expect(html.nombre).toBe(`${hotel.name} risks and controls`);
    expect(filas(html.datos, C.riskReportSection('summary')).slice(0, 2).map((f) => f[1])).toEqual([String(riesgos), String(controles)]);
    const docx = await informe(m, 'docx');
    const { xml, media } = word(docx.datos);
    expect(media).toEqual([]);
    expect(xml).toContain(C.riskReportSection('register'));
    expect(xml).toContain('Overbooking');
    expect(m.rasterizar).not.toHaveBeenCalled();
  }, 30_000);

  it('is of the repository as read at Export, an unsaved assessment included', async () => {
    const hotel = await insightsHotelRepository();
    let actual = hotel;
    const m = await montar(hotel, { kind: 'risks', leer: async () => ({ documento: actual }) });
    const residual = (datos: Uint8Array | string): string => filas(datos, C.riskReportSection('register')).find((f) => f[0] === 'Overbooking')!.join(' | ');
    expect(residual((await informe(m, 'html')).datos)).not.toContain('5 × 3 = 15');
    actual = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === OVERBOOKING ? { ...o, residualLikelihood: 5 } : o)) };
    expect(residual((await informe(m, 'html')).datos)).toContain('5 × 3 = 15');
  }, 30_000);

  it('leaves persons out unless the box is ticked', async () => {
    const m = await montar(await leakyHotelRepository(), { kind: 'risks' });
    const prohibido = ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL];
    const sinWord = word((await informe(m, 'docx')).datos).xml;
    const sinHtml = (await informe(m, 'html')).datos as string;
    for (const palabra of prohibido) {
      expect(sinWord).not.toContain(palabra);
      expect(sinHtml).not.toContain(palabra);
    }
    expect(sinHtml).not.toContain(C.riskReportSection('holders'));
    await m.pulsar(m.personas());
    const con = (await informe(m, 'html')).datos as string;
    expect(con).toContain(C.riskReportSection('holders'));
    expect(con).toContain('Ben Carter');
  }, 30_000);

  it.each(['en', 'es'] as const)('says on a version 1 project what the engine says, and exports nothing (%s)', async (locale) => {
    localeDelArnes = locale;
    setLocale(locale);
    const textos = locale === 'en' ? en.informe : es.informe;
    const hotel = await insightsHotelRepository();
    const { formatVersion: _version, catalog: _catalog, ...uno } = hotel;
    const m = await montar(uno as ProjectDocument, { kind: 'risks' });
    const dicho = messages(locale).cli.riskReportNeedsCatalog();
    await m.esperar(() => m.contenedor.textContent!.includes(dicho));
    const boton = m.boton(textos.exportar);
    expect(apagado(boton)).toBe(true);
    expect(document.getElementById(boton.getAttribute('aria-describedby')!)!.textContent).toBe(dicho);
    await m.pulsar(boton);
    expect(m.guardar).not.toHaveBeenCalled();
    expect(m.leer).toHaveBeenCalledOnce();
  }, 30_000);

  it('Cancel stops it without saving, and a failure names the report', async () => {
    const hotel = await insightsHotelRepository();
    let soltar!: () => void;
    let veces = 0;
    const m = await montar(hotel, {
      kind: 'risks',
      // The read at open and the last one answer at once; the one of the first Export waits.
      leer: () => (veces++ === 1 ? new Promise((ok) => { soltar = () => ok({ documento: hotel }); }) : Promise.resolve({ documento: hotel })),
      guardar: () => { throw new Error('disk full'); },
    });
    await m.pulsar(m.boton(T.exportar));
    await m.pulsar(m.boton(T.cancelar));
    expect(m.estado()).toBe(T.cancelado);
    await act(async () => { soltar(); await new Promise((ok) => setTimeout(ok, 200)); });
    expect(m.guardar).not.toHaveBeenCalled();
    await m.pulsar(m.boton(T.exportar));
    await m.esperar(() => m.q('[role="alert"]') !== null);
    expect(m.q('[role="alert"]')!.textContent).toBe(R.error('disk full'));
  }, 30_000);
});
