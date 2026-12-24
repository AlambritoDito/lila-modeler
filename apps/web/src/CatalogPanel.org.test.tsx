// @vitest-environment jsdom
/**
 * Positions and persons in the catalog panel (#789), on the Hotel org fixture: `CatalogPanel` over a
 * harness that keeps the document the way `App.tsx` keeps it, with the engine's operations.
 */
import {
  adoptReference,
  createCatalogObject,
  processesOf,
  updateCatalogObject,
  type CatalogObject,
  type CatalogOperationResult,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CatalogPanel } from './CatalogPanel';
import { attemptDelete } from './catalogDelete';
import { buildIndex, PANEL_TYPES, scanProcesses, type ProcessScan } from './catalogo';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { AUDITOR, FINANCE } from './RaciView.fixture';
import {
  CASHIER, DAY_RECEPTIONIST, FRONT_OFFICE_MANAGER, GHOST_POSITION, HOTEL_ORG_CATALOG, hotelOrgRepository, NIGHT_RECEPTIONIST,
} from './catalogOrg.fixture';
import { setLocale } from './i18n';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = T.catalogo.panel;
const RECEPTIONIST = 'role-h5rc9p4t1n6s';
const SUPERVISOR = 'role-h6sh3f8t2s7v';
const desmontar: Array<() => void> = [];
let doc: ProjectDocument;

async function esperar(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function montar(inicial: ProjectDocument = hotelOrgRepository()): Promise<HTMLElement> {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [documento, setDocumento] = useState(inicial);
    const [entrada, setEntrada] = useState<CatalogUndoEntry | null>(null);
    const [escaneos, setEscaneos] = useState<readonly ProcessScan[] | 'pending'>('pending');
    doc = documento;
    useEffect(() => {
      void scanProcesses(processesOf(documento).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map()).then(setEscaneos);
    }, [documento]);
    const aplicar = (resultado: CatalogOperationResult): CatalogObject => {
      setDocumento(resultado.document);
      if (resultado.changed) setEntrada(recordCatalogChange(documento, resultado));
      return resultado.object;
    };
    return <CatalogPanel
      catalogo={{
        objetos: documento.catalog ?? [],
        conCatalogo: true,
        crear: async (type, name) => aplicar(await createCatalogObject(documento, { type, name })),
        adoptar: async (type, ref) => aplicar(await adoptReference(documento, { type, ref })),
      }}
      indice={escaneos === 'pending' ? 'pending' : buildIndex(documento.catalog ?? [], escaneos)}
      procesos={processesOf(documento)}
      actualizar={async (o, campos) => aplicar(updateCatalogObject(documento, { ...campos, id: o.id, type: o.type, baseRevision: o.revision }))}
      eliminar={async (o, como, visto) => {
        const intento = await attemptDelete(documento, o, como, visto);
        if (intento.state !== 'deleted') return intento;
        aplicar(intento.result);
        return 'deleted';
      }}
      puedeDeshacer={entrada !== null}
      onDeshacer={() => { if (entrada !== null) { setDocumento(undoCatalogChange(documento, entrada)); setEntrada(null); } }}
      onIr={() => {}}
      onCerrar={() => {}}
    />;
  }
  act(() => { raiz.render(<Arnes />); });
  await esperar();
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}

beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const objeto = (id: string): CatalogObject => doc.catalog!.find((o) => o.id === id)!;
const detalle = (d: HTMLElement): HTMLElement => d.querySelector<HTMLElement>('section.catalogo-detalle')!;
const control = <E extends HTMLElement = HTMLInputElement>(d: ParentNode, etiqueta: string): E => d.querySelector<E>(`[aria-label="${etiqueta}"]`)!;
const boton = (d: ParentNode, texto: string): HTMLButtonElement => [...d.querySelectorAll('button')].find((b) => b.textContent === texto)!;
async function pulsar(el: HTMLElement): Promise<void> {
  await act(async () => { el.click(); });
  await esperar();
}
async function elegir(d: HTMLElement, nombre: string): Promise<void> {
  await pulsar([...d.querySelectorAll<HTMLElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!);
}
async function teclear(input: HTMLInputElement, texto: string): Promise<void> {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function tecla(el: HTMLElement, key: string): Promise<void> {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  await esperar();
}
async function elegirTipo(d: HTMLElement, tipo: string, etiqueta: string = P.nuevoTipo): Promise<void> {
  const selector = control<HTMLSelectElement>(d, etiqueta);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(selector, tipo);
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const filas = (d: HTMLElement, campo: string): string[] => {
  const grupo = [...detalle(d).querySelectorAll('[role="group"]')].find((g) => g.querySelector('span')!.textContent === campo)!;
  return [...grupo.querySelectorAll<HTMLInputElement>('[role="combobox"]')].map((i) => i.value);
};

describe('catalog panel: positions and persons (#789)', () => {
  it('lists a group per panel type, positions by name, and offers those types', async () => {
    const d = await montar();
    expect([...d.querySelectorAll('.catalogo-lista h3')].map((h) => h.textContent)).toEqual([...PANEL_TYPES.map((t) => P.tipos[t]), P.sinResolver]);
    const puestos = [...d.querySelectorAll('.catalogo-lista section')][4]!;
    expect([...puestos.querySelectorAll('.nombre')].map((n) => n.textContent)).toEqual(['Cashier', 'Concierge', 'Front office manager', 'Receptionist (day)', 'Receptionist (night)']);
    expect(control<HTMLSelectElement>(d, P.nuevoTipo).options).toHaveLength(11);
  });

  it('a data entity (#1245) is listed under its label, read-only until it has a form, and says where to edit it', async () => {
    const d = await montar({ ...hotelOrgRepository(), catalog: [...HOTEL_ORG_CATALOG, { type: 'data-entity', id: 'data-entity-a', name: 'Booking', revision: 1 }] });
    expect([...d.querySelectorAll('.catalogo-lista h3')].map((h) => h.textContent)).toContain('Data entities');
    await elegir(d, 'Booking');
    expect(detalle(d).textContent).toContain(P.sinFormulario);
    expect(detalle(d).querySelectorAll('input, textarea, select')).toHaveLength(0);
  });

  it('a position: its roles with the repeat noted; removing one writes the list once; undo restores it', async () => {
    const d = await montar();
    await elegir(d, 'Receptionist (night)');
    expect(control(d, P.campos.unitRef).value).toBe('Reception desk');
    expect(filas(d, P.campos.roleRefs)).toEqual(['Receptionist', 'Auditor', 'Receptionist']);
    expect(detalle(d).textContent).toContain(P.listaRepetido);
    expect(detalle(d).querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    await pulsar(control(d, P.listaQuitar(P.campos.roleRefs, 2)));
    expect(objeto(NIGHT_RECEPTIONIST)).toMatchObject({ roleRefs: [RECEPTIONIST], revision: 2 });
    await pulsar(boton(d, T.catalogo.deshacer));
    expect(objeto(NIGHT_RECEPTIONIST)).toMatchObject({ roleRefs: [RECEPTIONIST, AUDITOR, RECEPTIONIST], revision: 1 });
  });

  it('«Heads its unit» writes true, or removes the field', async () => {
    const d = await montar();
    await elegir(d, 'Front office manager');
    const casilla = (): HTMLInputElement => detalle(d).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(casilla().checked).toBe(true);
    await pulsar(casilla());
    expect(Object.hasOwn(objeto(FRONT_OFFICE_MANAGER), 'head')).toBe(false);
    await pulsar(casilla());
    expect(objeto(FRONT_OFFICE_MANAGER)['head']).toBe(true);
  });

  it('a person: the notice, an unresolved position kept, and another added without offering one held', async () => {
    const d = await montar();
    await elegir(d, 'Dana Kowal');
    expect(detalle(d).textContent).toContain(P.datosPersonales);
    expect(filas(d, P.campos.positionRefs)).toEqual(['Receptionist (day)', T.catalogo.noEnCatalogo(GHOST_POSITION)]);
    await pulsar(control(d, P.listaAnadirA(P.campos.positionRefs)));
    const nueva = control(d, `${P.campos.positionRefs} 3`);
    await teclear(nueva, 'R');
    await teclear(nueva, '');
    const ofrecidas = [...detalle(d).querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(ofrecidas).toContain('Cashier');
    expect(ofrecidas).not.toContain('Receptionist (day)');
    await teclear(nueva, 'Cashier');
    await tecla(nueva, 'Enter');
    expect(objeto('person-h4d4n4k0w4l7')['positionRefs']).toEqual([DAY_RECEPTIONIST, GHOST_POSITION, CASHIER]);
  });

  it('shows the notice under «New» while Person is chosen, in both languages', async () => {
    for (const [locale, S] of [['en', T], ['es', ES]] as const) {
      act(() => { setLocale(locale); });
      const d = await montar();
      const nuevo = d.querySelector('.catalogo-nuevo')!;
      expect(nuevo.textContent).not.toContain(S.catalogo.panel.datosPersonales);
      await elegirTipo(d, 'person', S.catalogo.panel.nuevoTipo);
      expect(nuevo.textContent).toContain(S.catalogo.panel.datosPersonales);
    }
  });

  it('«Held by» lists the positions and persons of a role, each selecting its object', async () => {
    const d = await montar();
    const bloque = (): string[] => [...[...detalle(d).querySelectorAll('.campo')].find((c) => c.querySelector('span')?.textContent === P.responsables)!.querySelectorAll('button')].map((b) => b.textContent!);
    await elegir(d, 'Auditor');
    expect(bloque()).toEqual(['Receptionist (night)', 'Chen Wei']);
    await elegir(d, 'Receptionist');
    expect(bloque()).toEqual(['Receptionist (day)', 'Receptionist (night)', 'Ben Carter', 'Chen Wei', 'Dana Kowal']);
    await pulsar(boton(detalle(d), 'Chen Wei'));
    expect(control(detalle(d), P.nombre).value).toBe('Chen Wei');
  });

  it('a role nothing performs says so', async () => {
    const d = await montar(hotelOrgRepository(HOTEL_ORG_CATALOG.filter((o) => o.type !== 'position' && o.type !== 'person')));
    await elegir(d, 'Receptionist');
    expect(detalle(d).textContent).toContain(P.sinResponsables);
  });

  it('deleting a role used in lists is refused with its five uses; replacing rewrites them', async () => {
    const d = await montar();
    await elegir(d, 'Receptionist');
    await pulsar(control(d, P.borrarDe('Receptionist')));
    const usos = [...d.querySelectorAll('.catalogo-en-uso .catalogo-usos button')].map((b) => b.textContent);
    expect(usos).toHaveLength(5);
    expect(usos.slice(3)).toEqual([P.usoObjeto('Receptionist (day)', P.campos.roleRefs), P.usoObjeto('Receptionist (night)', P.campos.roleRefs)]);
    const reemplazo = control(d, P.reemplazarPor);
    await teclear(reemplazo, 'Shift');
    await tecla(reemplazo, 'Enter');
    await pulsar(boton(d, P.reemplazarYBorrar));
    expect(objeto(NIGHT_RECEPTIONIST)['roleRefs']).toEqual([SUPERVISOR, AUDITOR]);
  });

  it('an unresolved position can be adopted', async () => {
    const d = await montar();
    await pulsar(control(d, P.adoptarFila(GHOST_POSITION, P.tipo.position)));
    await pulsar(d.querySelector<HTMLElement>('.catalogo-adopcion button.primario')!);
    expect(objeto(GHOST_POSITION).type).toBe('position');
    expect(d.textContent).toContain(P.sinResolverFila('rol-legacy', P.tipo.role, P.usoProceso('Billing', 'Task_Invoice', P.relaciones['responsibility:C'])));
    expect(d.textContent).not.toContain(`${GHOST_POSITION} (`);
  });

  it('a new position gets its unit and a role through the pickers', async () => {
    const d = await montar();
    await elegirTipo(d, 'position');
    await teclear(control(d, P.nuevoNombre), 'Night auditor');
    await pulsar(boton(d, P.crear));
    const unidad = control(d, P.campos.unitRef);
    await teclear(unidad, 'Fin');
    await tecla(unidad, 'Enter');
    await pulsar(control(d, P.listaAnadirA(P.campos.roleRefs)));
    const rol = control(d, `${P.campos.roleRefs} 1`);
    expect(document.activeElement).toBe(rol);
    await teclear(rol, 'Audi');
    await tecla(rol, 'Enter');
    expect(doc.catalog!.find((o) => o.name === 'Night auditor')).toMatchObject({ type: 'position', unitRef: FINANCE, roleRefs: [AUDITOR] });
  });

  it('a position loaded read-only says why and has no edit controls', async () => {
    const d = await montar(hotelOrgRepository([...HOTEL_ORG_CATALOG, { type: 'position', id: 'position-bad', name: 'Broken', revision: 1, head: 'yes' }]));
    await elegir(d, 'Broken');
    expect(detalle(d).textContent).toContain(P.soloLecturaCampo('position', 'position-bad'));
    expect(detalle(d).querySelector('input, textarea, .acciones')).toBeNull();
  });
});
