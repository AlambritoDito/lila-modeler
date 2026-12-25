// @vitest-environment jsdom
/**
 * The RACI view (#94): `RaciView` over the synthetic Hotel repository (`RaciView.fixture.ts`,
 * `docs/EXAMPLES_POLICY.md`). What the table shows is checked against the engine's `raciMatrix`
 * computed here on its own, process by process; the exports are read back with the engine's
 * readers. The shell's side (File menu, ⌘K, the live canvas, navigation) is `App.test.tsx`.
 */
import { parseBpmn, readAnnotations } from '@lila-modeler/engine/bpmn';
import { buildRoleReport, raciMatrix, toDocx, toHtml, type RaciMatrix } from '@lila-modeler/engine/process-document';
import { processesOf, raciView, raciViewCsv, roleAssignments, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCsv, readWorkbook } from '../../../packages/engine/src/xlsx-read.js';
import { sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { setLocale } from './i18n';
import { AUDITOR, BILLING_CLERK, FINANCE, FRONT_OFFICE, HOTEL_CATALOG, HOTEL_CYCLIC_CATALOG, hotelRepository, LEGACY_ROLE, OPERATIONS, RECEPTIONIST, SHIFT_SUPERVISOR } from './RaciView.fixture';
import { RaciView } from './RaciView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const R = T.raci;
const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

interface Montado {
  dialogo: () => HTMLDialogElement | null;
  exportar: ReturnType<typeof vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void>>;
  informe: ReturnType<typeof vi.fn<(tipo: 'docx' | 'html', datos: string | Uint8Array, nombre: string) => void>>;
  ir: ReturnType<typeof vi.fn<(destino: { slug: string; element: string }) => void>>;
  cerrado: ReturnType<typeof vi.fn<() => void>>;
}

/** Mounts the view over `documento` with `enLienzo` on the canvas, and waits for the table. */
async function montar(documento: ProjectDocument, enLienzo = 'check-in', mostrarIds = false): Promise<Montado> {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void>();
  const informe = vi.fn<(tipo: 'docx' | 'html', datos: string | Uint8Array, nombre: string) => void>();
  const ir = vi.fn<(destino: { slug: string; element: string }) => void>();
  const cerrado = vi.fn<() => void>();
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    if (!abierto) return null;
    return <RaciView leer={async () => ({ documento, enLienzo })} mostrarIds={mostrarIds} onExportar={exportar} onInforme={informe} onIr={ir} onCerrar={() => { cerrado(); setAbierto(false); }} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await listo();
  return { dialogo: () => contenedor.querySelector('dialog.raci'), exportar, informe, ir, cerrado };
}

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.raci')!;
async function listo(): Promise<void> {
  await vi.waitFor(() => { expect(dialogo().querySelector('[role="status"]')?.textContent).not.toBe(R.pendiente); });
}
/** The column headers' texts; a role's is its name, without its report menu (#737). */
const cabeceras = (): string[] => [...dialogo().querySelectorAll('thead th')].map((th) => (th.querySelector('.raci-rol') ?? th).textContent!);
/** Each body row as [element, lane, ...cells]; a group's heading row as [heading]. */
const filas = (cuerpo: ParentNode = dialogo()): string[][] =>
  [...cuerpo.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent!));
async function alcance(nombre: string): Promise<void> {
  const radio = [...dialogo().querySelectorAll<HTMLLabelElement>('.raci-alcance label')].find((l) => l.textContent === nombre)!.querySelector('input')!;
  await act(async () => { radio.click(); });
  await listo();
}

/** The engine's `raciMatrix` of one stored process, built as `lila process raci` builds it. */
async function matrizDe(xml: string): Promise<RaciMatrix> {
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml);
  return raciMatrix({ ir, annotations: await readAnnotations(xml), subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types, title: '', date: '' });
}
/** What the table must show for `matriz` under the view's role columns `roles`. */
const esperadas = (matriz: RaciMatrix, roles: readonly string[]): string[][] =>
  matriz.rows.map((fila) => [fila.name, fila.lane ?? '', ...roles.map((r) => (Object.hasOwn(fila.cells, r) ? fila.cells[r]! : ''))]);

describe('This process', () => {
  it('shows the canvas process: 3 rows of Check-in and its four roles by catalog name, cells as raciMatrix', async () => {
    const doc = hotelRepository();
    await montar(doc);
    expect(dialogo().open).toBe(true);
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor']);
    expect(filas()).toEqual([
      ['Greet guest', '', 'R', '', '', ''],
      ['Verify booking', '', 'R', 'A', '', ''],
      ['Take payment', '', '', '', 'R', 'I'],
    ]);
    expect(filas()).toEqual(esperadas(await matrizDe(doc.model.xml), [RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR]));
    // The scope switch is the first stop of the keyboard.
    expect(document.activeElement).toBe(dialogo().querySelector('.raci-alcance input'));
    expect(dialogo().querySelector('caption')!.textContent).toBe('Check-in');
    for (const th of dialogo().querySelectorAll('tbody th')) expect(th.getAttribute('scope')).toBe('row');
    for (const th of dialogo().querySelectorAll('thead th')) expect(th.getAttribute('scope')).toBe('col');
  });

  it('follows the process on the canvas', async () => {
    await montar(hotelRepository(), 'check-out');
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor']);
    expect(filas()).toEqual([['Close the stay', '', 'R', 'C']]);
  });
});

describe('All processes', () => {
  it('cells equal raciMatrix for every process of the fixture, grouped in project order', async () => {
    const doc = hotelRepository();
    await montar(doc);
    await alcance(R.todos);
    const roles = [RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR, LEGACY_ROLE];
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor', T.catalogo.noEnCatalogo(LEGACY_ROLE)]);
    const grupos = [...dialogo().querySelectorAll('tbody')];
    expect(grupos.map((g) => g.querySelector('th[scope="rowgroup"]')!.textContent)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive']);
    const procesos = processesOf(doc);
    for (const [i, grupo] of grupos.entries()) {
      expect(filas(grupo).slice(1)).toEqual(esperadas(await matrizDe(procesos[i]!.model.xml), roles));
    }
    expect(filas(grupos[1])[1]).toEqual(['Issue invoice', '', '', '', 'R', '', 'C']);
    expect(dialogo().querySelector('thead th.no-resuelto')!.textContent).toBe(`${LEGACY_ROLE} — not in catalog`);
  });

  it('a renamed role changes its header and no cell', async () => {
    await montar(hotelRepository());
    await alcance(R.todos);
    const antes = filas();
    act(() => { desmontar.pop()!(); });
    const renombrado: CatalogObject[] = HOTEL_CATALOG.map((o) => (o.id === RECEPTIONIST ? { ...o, name: 'Front desk agent', revision: 2 } : o));
    await montar(hotelRepository(renombrado));
    await alcance(R.todos);
    expect(cabeceras()[2]).toBe('Front desk agent');
    expect(filas()).toEqual(antes);
  });

  it('exports what is shown: CSV and XLSX with «Name (id)» headers and the same cells', async () => {
    const { exportar } = await montar(hotelRepository());
    await alcance(R.todos);
    const tabla = filas().filter((f) => f.length > 1);
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === R.exportarCsv)!.click(); });
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === R.exportarXlsx)!.click(); });
    const [[tipoCsv, csv], [tipoXlsx, xlsx]] = exportar.mock.calls as [[string, string], [string, Uint8Array]];
    expect([tipoCsv, tipoXlsx]).toEqual(['csv', 'xlsx']);
    const columnas = [`Receptionist (${RECEPTIONIST})`, `Shift supervisor (${SHIFT_SUPERVISOR})`, `Billing clerk (${BILLING_CLERK})`, `Auditor (${AUDITOR})`, LEGACY_ROLE];
    const hoja = readCsv(csv).rows;
    const libro = readWorkbook(xlsx)[0]!.rows;
    for (const filasLeidas of [hoja, libro]) {
      expect(filasLeidas[0]!.slice(4)).toEqual(columnas);
      // Process, id, name, lane, then the cells: the name, lane and cells are the table's.
      // The readers drop trailing empty cells.
      expect(filasLeidas.slice(1).map((f) => Array.from({ length: tabla[0]!.length }, (_, j) => f[j + 2] ?? ''))).toEqual(tabla);
    }
  });
});

it('a version 2 project with typed ids shows its matrix with no «not in catalog» mark', async () => {
  const { formatVersion: _v, catalog: _c, ...v2 } = hotelRepository();
  await montar(v2 as ProjectDocument);
  await alcance(R.todos);
  expect(cabeceras().slice(2)).toEqual([RECEPTIONIST, SHIFT_SUPERVISOR, BILLING_CLERK, AUDITOR, LEGACY_ROLE]);
  expect(dialogo().textContent).not.toContain('not in catalog');
  expect(dialogo().querySelector('.no-resuelto')).toBeNull();
});

it('clicking an element closes the view and asks for its process and element', async () => {
  const { ir, cerrado, dialogo: d } = await montar(hotelRepository());
  await alcance(R.todos);
  const boton = [...dialogo().querySelectorAll<HTMLButtonElement>('tbody th button')].find((b) => b.textContent === 'Close the stay')!;
  expect(boton.title).toBe(R.irA('Close the stay', 'Check-out'));
  await act(async () => { boton.click(); });
  expect(cerrado).toHaveBeenCalled();
  expect(d()).toBeNull();
  expect(ir).toHaveBeenCalledWith({ slug: 'check-out', element: 'Task_Close' });
});

it('Escape closes the view and puts the focus back where it was', async () => {
  const origen = document.createElement('button');
  document.body.append(origen);
  origen.focus();
  const { cerrado, dialogo: d } = await montar(hotelRepository());
  await act(async () => { dialogo().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(cerrado).toHaveBeenCalled();
  expect(d()).toBeNull();
  expect(document.activeElement).toBe(origen);
});

it('shows ids with Settings → Advanced; names render as text', async () => {
  const doc = hotelRepository();
  const xml = doc.model.xml.replace('name="Greet guest"', 'name="Greet &lt;b&gt; &amp; &quot;guest&quot;"');
  await montar({ ...doc, model: { ...doc.model, xml } }, 'check-in', true);
  const primera = dialogo().querySelector('tbody th button')!;
  expect(primera.textContent).toBe('Greet <b> & "guest"Task_Greet');
  expect(primera.querySelector('b')).toBeNull();
  expect(primera.querySelector('.raci-id')!.textContent).toBe('Task_Greet');
});

it('lists a process that cannot be read, with why, and says when nothing has responsibilities', async () => {
  const doc = hotelRepository();
  const roto = { ...doc, model: { ...doc.model, xml: '<not bpmn' } };
  await montar(roto);
  expect(dialogo().textContent).toContain(R.vacio);
  expect([...dialogo().querySelectorAll('p.catalogo-error')].map((p) => p.textContent!.startsWith(R.ilegible('Check-in', '')))).toEqual([true]);
  expect(dialogo().querySelector('table')).toBeNull();
  await alcance(R.todos);
  expect([...dialogo().querySelectorAll('tbody th[scope="rowgroup"]')].map((t) => t.textContent)).toEqual(['Billing', 'Check-out', 'Archive']);
});

it('speaks Spanish', async () => {
  setLocale('es');
  await montar(hotelRepository());
  await vi.waitFor(() => { expect(dialogo().querySelector('[role="status"]')?.textContent).not.toBe(ES.raci.pendiente); });
  expect(dialogo().querySelector('h2')!.textContent).toBe(ES.raci.titulo);
  expect(cabeceras().slice(0, 2)).toEqual([ES.raci.elemento, ES.raci.carril]);
  await act(async () => { [...dialogo().querySelectorAll<HTMLLabelElement>('.raci-alcance label')].find((l) => l.textContent === ES.raci.todos)!.querySelector('input')!.click(); });
  await vi.waitFor(() => { expect(cabeceras()).toContain(ES.catalogo.noEnCatalogo(LEGACY_ROLE)); });
});

describe('Unit filter (#736)', () => {
  const selector = (): HTMLSelectElement | null => dialogo().querySelector<HTMLSelectElement>('.raci-unidad select');
  async function unidad(id: string): Promise<void> {
    const s = selector()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(s, id);
      s.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await listo();
  }
  /** What the table must show for `raciView(doc, { unit })`: role headers, then each group's heading and rows. */
  async function esperado(doc: ProjectDocument, unit: string): Promise<{ cabeceras: string[]; filas: string[][] }> {
    const vista = await raciView(doc, { unit });
    const roles = vista.roles.map((r) => r.id);
    return {
      cabeceras: [R.elemento, R.carril, ...vista.roles.map((r) => r.name ?? T.catalogo.noEnCatalogo(r.id))],
      filas: vista.processes.filter((p) => p.matrix.rows.length > 0).flatMap((p) => [[p.name], ...esperadas(p.matrix, roles)]),
    };
  }

  it('lists All units and the units indented as the tree; hidden without units', async () => {
    await montar(hotelRepository());
    const s = selector()!;
    expect(s.labels![0]!.textContent).toContain(R.unidad);
    expect([...s.options].map((o) => [o.value, o.textContent])).toEqual([
      ['', R.todasUnidades],
      [FINANCE, 'Finance'],
      [OPERATIONS, 'Operations'],
      [FRONT_OFFICE, '\u00a0\u00a0Front office'],
      [expect.any(String), '\u00a0\u00a0\u00a0\u00a0Reception desk'],
    ]);
    act(() => { desmontar.pop()!(); });
    await montar(hotelRepository(HOTEL_CATALOG.filter((o) => o.type !== 'unit')));
    expect(selector()).toBeNull();
  });

  it('All processes: Front office and Operations keep Receptionist and Shift supervisor; Finance only Billing clerk; each equals raciView({ unit })', async () => {
    const doc = hotelRepository();
    await montar(doc);
    await alcance(R.todos);
    await unidad(FRONT_OFFICE);
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor']);
    const texto = dialogo().querySelector('table')!.textContent!;
    for (const fuera of ['Take payment', 'Issue invoice', 'File documents']) expect(texto).not.toContain(fuera);
    // A process left with no row is not an empty group.
    expect([...dialogo().querySelectorAll('tbody th[scope="rowgroup"]')].map((t) => t.textContent)).toEqual(['Check-in', 'Check-out']);
    const delantera = await esperado(doc, FRONT_OFFICE);
    expect({ cabeceras: cabeceras(), filas: filas() }).toEqual(delantera);

    await unidad(OPERATIONS);
    expect({ cabeceras: cabeceras(), filas: filas() }).toEqual(await esperado(doc, OPERATIONS));
    expect({ cabeceras: cabeceras(), filas: filas() }).toEqual(delantera);

    await unidad(FINANCE);
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Billing clerk']);
    expect({ cabeceras: cabeceras(), filas: filas() }).toEqual(await esperado(doc, FINANCE));

    await unidad('');
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor', T.catalogo.noEnCatalogo(LEGACY_ROLE)]);
    expect([...dialogo().querySelectorAll('tbody th[scope="rowgroup"]')].map((t) => t.textContent)).toEqual(['Check-in', 'Billing', 'Check-out', 'Archive']);
  });

  it('This process with a unit that fills none of its rows says so', async () => {
    await montar(hotelRepository(), 'check-out');
    await unidad(FINANCE);
    expect(dialogo().querySelector('table')).toBeNull();
    expect(dialogo().textContent).toContain(R.vacio);
  });

  it('the exports follow the filter: only the unit\'s roles and rows', async () => {
    const doc = hotelRepository();
    const { exportar } = await montar(doc);
    await alcance(R.todos);
    await unidad(FRONT_OFFICE);
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === R.exportarCsv)!.click(); });
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === R.exportarXlsx)!.click(); });
    const [[, csv], [, xlsx]] = exportar.mock.calls as [[string, string], [string, Uint8Array]];
    expect(csv).toBe(raciViewCsv(await raciView(doc, { unit: FRONT_OFFICE })));
    for (const filasLeidas of [readCsv(csv).rows, readWorkbook(xlsx)[0]!.rows]) {
      expect(filasLeidas[0]!.slice(4)).toEqual([`Receptionist (${RECEPTIONIST})`, `Shift supervisor (${SHIFT_SUPERVISOR})`]);
      expect(filasLeidas.slice(1).map((f) => f[2])).toEqual(['Greet guest', 'Verify booking', 'Close the stay']);
    }
  });

  it('a hand-written cycle: every unit listed once, and the filter terminates', async () => {
    await montar(hotelRepository(HOTEL_CYCLIC_CATALOG));
    await alcance(R.todos);
    expect([...selector()!.options].map((o) => o.textContent!.trim())).toEqual([R.todasUnidades, 'Finance', 'Front office', 'Reception desk', 'Operations']);
    await unidad(OPERATIONS);
    expect(cabeceras()).toEqual([R.elemento, R.carril, 'Receptionist', 'Shift supervisor']);
  });

  it('speaks Spanish', async () => {
    setLocale('es');
    await montar(hotelRepository());
    await vi.waitFor(() => { expect(selector()).not.toBeNull(); });
    expect(selector()!.options[0]!.textContent).toBe(ES.raci.todasUnidades);
    expect(selector()!.labels![0]!.textContent).toContain(ES.raci.unidad);
  });
});

describe('Role report (#737)', () => {
  /** The report menu of the column headed `nombre`, or null. */
  const menu = (nombre: string): HTMLDetailsElement | null =>
    [...dialogo().querySelectorAll('thead th')].find((th) => (th.querySelector('.raci-rol') ?? th).textContent === nombre)!.querySelector('details.raci-informe');
  async function pedir(nombre: string, tipo: 'docx' | 'html', montado: Montado): Promise<string | Uint8Array> {
    const m = menu(nombre)!;
    await act(async () => { m.querySelector('summary')!.click(); });
    const boton = [...m.querySelectorAll('button')].find((b) => b.textContent === (tipo === 'docx' ? 'Word' : 'HTML'))!;
    const llamadas = montado.informe.mock.calls.length;
    await act(async () => { boton.click(); });
    await vi.waitFor(() => { expect(montado.informe.mock.calls.length).toBe(llamadas + 1); });
    const [t, datos, archivo] = montado.informe.mock.calls.at(-1)!;
    expect([t, archivo]).toEqual([tipo, nombre]);
    return datos;
  }
  /** Each table of an HTML report (in its scroll box) as its rows of cells, under the heading before it: [[heading], ...rows]. */
  const tablasHtml = (html: string): string[][] => {
    const cuerpo = new DOMParser().parseFromString(html, 'text/html').body;
    return [...cuerpo.querySelectorAll('table')].flatMap((t) => [
      [t.parentElement!.previousElementSibling!.textContent!],
      ...[...t.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td, th')].map((c) => c.textContent!)),
    ]);
  };
  /** The Receptionist's column of «All processes», as the report lists it: process, then element, lane, letters. */
  async function columnaEnTodos(): Promise<string[][]> {
    await alcance(R.todos);
    const roles = cabeceras();
    const col = roles.indexOf('Receptionist');
    const salida: string[][] = [];
    for (const grupo of dialogo().querySelectorAll('tbody')) {
      const [cabeza, ...resto] = filas(grupo);
      const propias = resto.filter((f) => f[col] !== '').map((f) => [f[0]!, f[1]!, f[col]!]);
      if (propias.length > 0) salida.push(cabeza!, ...propias);
    }
    return salida;
  }

  it('with a saved version, says that it is made from the working drafts (#1236)', async () => {
    const card = { id: 'version-4k9w2m7q1z8c', process: 'x', processName: 'x', name: '1.0', createdAt: '2026-12-02T09:30:00.000Z', state: 'draft', files: [] } as unknown as NonNullable<ProjectDocument['versions']>[number];
    const line = 'Made from the working drafts, not from saved versions.';
    const montado = await montar({ ...hotelRepository(), versions: [card] });
    const con = await pedir('Receptionist', 'html', montado) as string;
    expect(con.split('\n').filter((l) => l.includes(line))).toHaveLength(1);
    desmontar.splice(0).forEach((d) => d());
    const sin = await pedir('Receptionist', 'html', await montar(hotelRepository())) as string;
    expect(sin).not.toContain(line);
    expect(con.split('\n').filter((l) => !l.includes(line)).join('\n')).toBe(sin);
  });

  it('Receptionist → HTML: Greet guest R, Verify booking R (Check-in), Close the stay R (Check-out), equal to its All processes column, from This process and with a unit filter', async () => {
    const doc = hotelRepository();
    const montado = await montar(doc);
    expect(cabeceras()[2]).toBe('Receptionist');
    const desdeProceso = await pedir('Receptionist', 'html', montado) as string;
    const esperado = [['Check-in'], ['Greet guest', '', 'R'], ['Verify booking', '', 'R'], ['Check-out'], ['Close the stay', '', 'R']];
    expect(tablasHtml(desdeProceso)).toEqual(esperado);
    // The same as the engine builds it from `roleAssignments` of every process (the date is today's).
    const fecha = /\d{4}-\d{2}-\d{2}/.exec(desdeProceso)![0];
    const role = HOTEL_CATALOG.find((o) => o.id === RECEPTIONIST)!;
    const propio = buildRoleReport({ role, assignments: roleAssignments(await raciView(doc), RECEPTIONIST), date: fecha, catalog: HOTEL_CATALOG });
    expect(desdeProceso).toBe(toHtml(propio));
    // The menu closes once the report is out.
    expect(menu('Receptionist')!.open).toBe(false);

    // With a unit filter and All processes: the same report.
    const selector = dialogo().querySelector<HTMLSelectElement>('.raci-unidad select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(selector, FRONT_OFFICE);
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await listo();
    expect(await pedir('Receptionist', 'html', montado)).toBe(desdeProceso);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(selector, '');
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await listo();
    expect(await columnaEnTodos()).toEqual(esperado);
    expect(await pedir('Receptionist', 'html', montado)).toBe(desdeProceso);
  });

  it('Auditor → Word: Take payment I, File documents R; the document text says so', async () => {
    const montado = await montar(hotelRepository());
    const docx = await pedir('Auditor', 'docx', montado) as Uint8Array;
    const texto = strFromU8(unzipSync(docx)['word/document.xml']!).replace(/<w:p[ >]/g, '\n$&').replace(/<[^>]+>/g, ' ').replace(/[ ]+/g, ' ');
    expect(texto).toMatch(/Check-in\s*\n.*Take payment\s+I\s/s);
    expect(texto).toMatch(/Archive\s*\n.*File documents\s+R\s/s);
    expect(texto).not.toContain('Greet guest');
    const role = HOTEL_CATALOG.find((o) => o.id === AUDITOR)!;
    const fecha = /\d{4}-\d{2}-\d{2}/.exec(texto)![0];
    expect(docx).toEqual(toDocx(buildRoleReport({ role, assignments: roleAssignments(await raciView(hotelRepository()), AUDITOR), date: fecha, catalog: HOTEL_CATALOG })));
  });

  it('a role not in the catalog, or a version 2 project, offers no report; every catalog role does, by keyboard', async () => {
    await montar(hotelRepository());
    await alcance(R.todos);
    expect(menu(T.catalogo.noEnCatalogo(LEGACY_ROLE))).toBeNull();
    for (const nombre of ['Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor']) {
      const m = menu(nombre)!;
      const resumen = m.querySelector('summary')!;
      expect(resumen.textContent).toBe(R.informe);
      expect(resumen.getAttribute('aria-label')).toBe(R.informeDe(nombre));
      // Native controls: the summary and the two buttons take the focus and answer Enter and Space.
      resumen.focus();
      expect(document.activeElement).toBe(resumen);
      expect([...m.querySelectorAll('button')].map((b) => [b.type, b.getAttribute('aria-label')])).toEqual([
        ['button', R.informeComo('Word', nombre)], ['button', R.informeComo('HTML', nombre)],
      ]);
    }
    for (const th of dialogo().querySelectorAll('thead th')) expect(th.getAttribute('scope')).toBe('col');
    act(() => { desmontar.pop()!(); });
    const { formatVersion: _v, catalog: _c, ...v2 } = hotelRepository();
    await montar(v2 as ProjectDocument);
    await alcance(R.todos);
    expect(dialogo().querySelector('details.raci-informe')).toBeNull();
  });

  it('a role name renders as text and is handed over as the file name, as written', async () => {
    const raro = 'A/b: <c> "d"\nE';
    const catalogo = HOTEL_CATALOG.map((o) => (o.id === RECEPTIONIST ? { ...o, name: raro } : o));
    const montado = await montar(hotelRepository(catalogo));
    const th = dialogo().querySelectorAll('thead th')[2]!;
    expect(th.querySelector('.raci-rol')!.textContent).toBe(raro);
    expect(th.querySelector('c')).toBeNull();
    const html = await pedir(raro, 'html', montado) as string;
    expect(html).toContain('A/b: &lt;c&gt;');
  });

  it('a role whose name is blank is handed over under its id', async () => {
    const montado = await montar(hotelRepository(HOTEL_CATALOG.map((o) => (o.id === AUDITOR ? { ...o, name: ' ' } : o))));
    const m = dialogo().querySelectorAll('thead th')[5]!.querySelector('details.raci-informe')!;
    await act(async () => { [...m.querySelectorAll('button')].find((b) => b.textContent === 'HTML')!.click(); });
    await vi.waitFor(() => { expect(montado.informe).toHaveBeenCalledOnce(); });
    expect(montado.informe.mock.calls[0]![2]).toBe(AUDITOR);
  });

  it('speaks Spanish: the menu and the report', async () => {
    setLocale('es');
    const montado = await montar(hotelRepository());
    await vi.waitFor(() => { expect(dialogo().querySelector('details.raci-informe')).not.toBeNull(); });
    const m = menu('Receptionist')!;
    expect(m.querySelector('summary')!.textContent).toBe(ES.raci.informe);
    const html = await pedir('Receptionist', 'html', montado) as string;
    const fecha = /\d{4}-\d{2}-\d{2}/.exec(html)![0];
    const role = HOTEL_CATALOG.find((o) => o.id === RECEPTIONIST)!;
    expect(html).toBe(toHtml(buildRoleReport({ role, assignments: roleAssignments(await raciView(hotelRepository(), { locale: 'es' }), RECEPTIONIST), date: fecha, locale: 'es', catalog: HOTEL_CATALOG })));
    expect(html).toContain('Totales');
  });
});

describe('external units in the RACI view (#1014)', () => {
  const conFinanzas = async (): Promise<ProjectDocument> => {
    const documento = await sipocHotelRepository();
    return { ...documento, catalog: documento.catalog!.map((o) => (o.id === FINANCE ? { ...o, external: true } : o)) };
  };
  const columna = (nombre: string): HTMLElement => [...dialogo().querySelectorAll<HTMLElement>('thead th')].find((th) => th.querySelector('.raci-rol')?.textContent === nombre)!;

  it('marks the column of an external role and the unit filter; the exports keep their bytes; the report says it', async () => {
    const montado = await montar(await conFinanzas());
    await alcance(R.todos);
    expect(columna('Billing clerk').querySelector('.marca-externa')!.textContent).toBe('External (from Finance)');
    // Part of the column header's text, which names the cells under it.
    expect(columna('Billing clerk').textContent).toContain('Billing clerk External (from Finance)');
    expect(columna('Receptionist').querySelector('.marca-externa')).toBeNull();
    const opciones = [...dialogo().querySelectorAll('.raci-unidad option')].map((o) => o.textContent!.trim());
    expect(opciones).toContain('Finance · External');
    expect(opciones).toContain('Booking desk · External (from Travel agency)');

    const boton = (texto: string): HTMLButtonElement => [...dialogo().querySelectorAll('button')].find((b) => b.textContent === texto)!;
    await act(async () => { boton(R.exportarCsv).click(); });
    // The hash of the fixture's RACI CSV at e8de79ea, before the mark (and with Finance not ticked).
    expect(createHash('sha256').update(montado.exportar.mock.calls[0]![1]).digest('hex').slice(0, 16)).toBe('3e374261c8a745e2');

    await act(async () => { [...columna('Billing clerk').querySelectorAll('button')].find((b) => b.textContent === 'HTML')!.click(); });
    await vi.waitFor(() => { expect(montado.informe).toHaveBeenCalledOnce(); });
    expect(montado.informe.mock.calls[0]![1]).toContain('Finance, external (from Finance)');
  });

  it('speaks Spanish: a role is «Externo»', async () => {
    setLocale('es');
    await montar(await conFinanzas());
    await vi.waitFor(() => { expect(columna('Billing clerk')).toBeDefined(); });
    expect(columna('Billing clerk').querySelector('.marca-externa')!.textContent).toBe('Externo (por Finance)');
  });
});
