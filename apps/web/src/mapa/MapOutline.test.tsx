// @vitest-environment jsdom
/**
 * #796: the map as a list beside its canvas (RM-02 § 11) — the same content as the engine's
 * `mapOutline`, as a nested list of buttons: focus selects, activation on a targeted process box.
 * What the app does with an activation (the trail, the process switch) is in `App.test.tsx`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mapOutline, mapRelations, processesOf, usageIndex, withMaps, type MapOutlineItem, type MapOutlineNode, type ProjectDocument } from '@lila-modeler/engine/project';
import { setLocale } from '../i18n';
import { HOTEL_MAP_ID, hotelWithMapsDocument } from '../maps.fixture';
import { en as T } from '../strings.en';
import { es as ES } from '../strings.es';
import { APPLICATIONS_MAP_ID, mapKindsHotel } from '../../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { MapOutline, outlineDe, type DestinoDelIndice } from './MapOutline';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); setLocale('en'); });

interface Montado { readonly seleccionados: string[]; readonly activados: DestinoDelIndice[] }
async function montar(documento: ProjectDocument, mapa: string, seleccion: readonly string[] = []): Promise<Montado> {
  const m: Montado = { seleccionados: [], activados: [] };
  await act(async () => root.render(<MapOutline documento={documento} mapa={mapa} seleccion={seleccion}
    onSeleccionar={(id) => m.seleccionados.push(id)} onActivar={(d) => m.activados.push(d)} />));
  return m;
}

/** The list as read: each entry's text and, for a group, its children. */
type Leido = string | [string, Leido[]];
function leer(ul: Element): Leido[] {
  return [...ul.querySelectorAll(':scope > li')].map((li) => {
    const texto = li.querySelector(':scope > button')!.textContent!;
    const hijos = li.querySelector(':scope > ul');
    return hijos === null ? texto : [texto, leer(hijos)];
  });
}
const listas = (): Element[] => [...container.querySelectorAll('.mapa-indice > ul')];
const boton = (texto: string): HTMLButtonElement => [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice button')].find((b) => b.textContent === texto)!;

/** The outline written as the issue states it, from the engine's own items. */
function esperado(items: readonly MapOutlineItem[]): { nodos: Leido[]; enlaces: string[] } {
  const marca = (n: Extract<MapOutlineNode, { kind: 'process' }>): string => {
    const t = n.target;
    if (t === undefined) return ` — ${T.mapas.indice.marcador}`;
    if (!t.resolved) return ` — ${t.kind === 'process' ? T.mapas.indice.procesoAusente(t.id) : T.mapas.indice.mapaAusente(t.id)}`;
    return t.kind === 'map' ? ` — ${T.mapas.indice.mapa}` : '';
  };
  const nodo = (n: MapOutlineNode): Leido => (n.kind === 'label' ? n.text
    : n.kind === 'object' ? n.name
    : n.kind === 'process' ? `${n.name}${marca(n)}`
      : n.children.length === 0 ? `${n.name}${n.category === undefined ? '' : ` (${n.category})`}`
        : [`${n.name}${n.category === undefined ? '' : ` (${n.category})`}`, n.children.map(nodo)]);
  return {
    nodos: items.filter((i): i is MapOutlineNode => !('from' in i)).map(nodo),
    enlaces: items.flatMap((i) => ('from' in i && 'id' in i ? [`${i.from.name} → ${i.to.name}${i.name === undefined ? '' : ` (${i.name})`}`] : [])),
  };
}

describe('the map outline (#796, RM-02 § 11)', () => {
  it('Hotel reads as the issue says, equal to mapOutline', async () => {
    const doc = hotelWithMapsDocument();
    await montar(doc, HOTEL_MAP_ID);
    const [nodos, enlaces] = listas();
    expect(leer(nodos!)).toEqual([
      ['Management (management)', ['Plan the season — placeholder']],
      ['Guest stay (core)', ['Check-in', 'Check-out']],
      ['Support (support)', ['Billing', 'Archive', 'Back office — map']],
      'Draft for the 2027 season',
    ]);
    expect(leer(enlaces!)).toEqual(['Check-in → Check-out (guest stays)']);
    expect({ nodos: leer(nodos!), enlaces: leer(enlaces!) }).toEqual(esperado(mapOutline(doc, HOTEL_MAP_ID)));
    // A real list, collapsible and open at first.
    expect(container.querySelector('details.mapa-indice')!.hasAttribute('open')).toBe(true);
    expect(container.querySelector('.mapa-indice > summary')!.textContent).toBe(T.mapas.indice.titulo);
  });

  it('Enter (a click) on Check-out activates it; focusing an entry selects its node; a group or the label only selects', async () => {
    const doc = hotelWithMapsDocument();
    const checkOut = processesOf(doc).find((p) => p.name === 'Check-out')!.id!;
    const m = await montar(doc, HOTEL_MAP_ID);
    await act(async () => boton('Check-out').focus());
    expect(m.seleccionados).toEqual(['node-ch3ck0ut0001']);
    await act(async () => boton('Check-out').click());
    expect(m.activados).toEqual([{ kind: 'process', id: checkOut, resolved: true }]);
    await act(async () => boton('Back office — map').click());
    expect(m.activados[1]).toEqual({ kind: 'map', id: 'map-b4ck0ff1c3x9', resolved: true });
    for (const texto of ['Plan the season — placeholder', 'Guest stay (core)', 'Draft for the 2027 season', 'Check-in → Check-out (guest stays)']) {
      await act(async () => boton(texto).click());
    }
    expect(m.activados).toHaveLength(2);
    expect(m.seleccionados).toEqual(['node-ch3ck0ut0001', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-n0t3l4b3l001', 'link-1n2out000001']);
  });

  it('the entry of the node selected on the canvas is marked aria-current', async () => {
    await montar(hotelWithMapsDocument(), HOTEL_MAP_ID, ['node-b1ll1ng00001']);
    expect([...container.querySelectorAll('.mapa-indice [aria-current="true"]')].map((b) => b.textContent)).toEqual(['Billing']);
  });

  it('broken references: unresolved targets say what is missing, and are still handed up on activation', async () => {
    const doc = hotelWithMapsDocument('broken');
    const m = await montar(doc, 'map-br0k3nr3fs01');
    const textos = [...container.querySelectorAll('.mapa-indice button')].map((b) => b.textContent!);
    expect(textos.some((t) => t.endsWith(` — ${T.mapas.indice.procesoAusente('process-zz9m1ss1ng00')}`))).toBe(true);
    const ausente = [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice button')].find((b) => b.textContent!.endsWith(T.mapas.indice.mapaAusente('map-n3w3rf0rm4t1')))!;
    await act(async () => ausente.click());
    expect(m.activados).toEqual([{ kind: 'map', id: 'map-n3w3rf0rm4t1', resolved: false }]);
    const listas2 = listas();
    expect({ nodos: leer(listas2[0]!), enlaces: listas2[1] === undefined ? [] : leer(listas2[1]) }).toEqual(esperado(mapOutline(doc, 'map-br0k3nr3fs01')));
  });

  it('ids (#762): the node `constructor` of map `constructor` is a missing process named `constructor`', async () => {
    const m = await montar(hotelWithMapsDocument('ids'), 'constructor');
    const b = [...container.querySelectorAll<HTMLButtonElement>('.mapa-indice button')].find((x) => x.textContent!.endsWith(T.mapas.indice.procesoAusente('constructor')))!;
    await act(async () => b.click());
    expect(m.activados).toEqual([{ kind: 'process', id: 'constructor', resolved: false }]);
  });

  it('Spanish: the same structure with the Spanish words', async () => {
    setLocale('es');
    await montar(hotelWithMapsDocument(), HOTEL_MAP_ID);
    expect(leer(listas()[0]!)[0]).toEqual([`Management (${ES.mapas.indice.categorias.management})`, [`Plan the season — ${ES.mapas.indice.marcador}`]]);
    expect(container.querySelector('.mapa-indice > summary')!.textContent).toBe(ES.mapas.indice.titulo);
  });

  it('is derived once per document object and map, not per render', async () => {
    const doc = hotelWithMapsDocument();
    expect(outlineDe(doc, HOTEL_MAP_ID)).toBe(outlineDe(doc, HOTEL_MAP_ID));
    expect(outlineDe({ ...doc }, HOTEL_MAP_ID)).not.toBe(outlineDe(doc, HOTEL_MAP_ID));
    expect(outlineDe(doc, 'no-such-map')).toEqual([]);
  });
});

it('object boxes: the name of the object, a placeholder said, a broken one marked `! `, a type that is not drawn plain; a click only selects (#1154)', async () => {
  const doc = mapKindsHotel();
  const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  const caja = (id: string, type: string) => ({ id, kind: 'object' as const, name: id, x: 0, y: 900, width: 180, height: 72, target: { type, object: 'x-1' } });
  const m = await montar({ ...doc, maps: [{ ...mapa, nodes: [...mapa.nodes, caja('roto', 'system'), caja('rol', 'role')] }] }, APPLICATIONS_MAP_ID);
  expect(leer(listas()[0]!)).toEqual([['Front office', ['Property system — System', 'Check-in']], 'Payment gateway — System', 'Loyalty app (not chosen yet) — placeholder', '! roto — System', 'rol']);
  await act(async () => boton('Payment gateway — System').click());
  expect(m.seleccionados).toContain('node-pay000000001');
  expect(m.activados).toEqual([]);
});

it('object boxes hand up their target when the shell takes it; a person target is not named (#1165)', async () => {
  const doc = mapKindsHotel();
  const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
  const roto = { id: 'roto', kind: 'object' as const, x: 0, y: 900, width: 180, height: 72, target: { type: 'system', object: 'person-ana' } };
  const documento = { ...doc, maps: [{ ...mapa, nodes: [...mapa.nodes, roto] }] };
  const abiertos: unknown[] = [];
  await act(async () => root.render(<MapOutline documento={documento} mapa={APPLICATIONS_MAP_ID} seleccion={[]} onSeleccionar={() => {}} onActivar={() => {}} onObjeto={(d) => abiertos.push(d)} />));
  expect(container.textContent).toContain('! a person (name left out) — System');
  expect(container.textContent).not.toContain('person-ana');
  await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Payment gateway — System')!.click());
  expect(abiertos).toEqual([{ type: 'system', object: 'system-h0pay00000b2' }]);
  await act(async () => setLocale('es'));
  expect(container.textContent).toContain('! una persona (nombre omitido) — Sistema');
  await act(async () => setLocale('en'));
});

describe('with the relations (#1167)', () => {
  const doc = mapKindsHotel();
  const conRelaciones = async (documento: ProjectDocument, ilegibles: readonly string[] = []) => {
    const r = mapRelations(documento, APPLICATIONS_MAP_ID, await usageIndex(documento));
    await act(async () => root.render(<MapOutline documento={documento} mapa={APPLICATIONS_MAP_ID} seleccion={[]}
      relaciones={{ estado: 'listas', relaciones: { ...r, partial: ilegibles.length > 0 }, ilegibles }} onSeleccionar={() => {}} onActivar={() => {}} />));
  };
  const frases = (): string[] => [...container.querySelectorAll('.mapa-indice-relacion')].map((li) => li.textContent!);
  const texto = (): string => container.querySelector('.mapa-indice')!.textContent!;

  it('says each relation and number, in English and in Spanish', async () => {
    await conRelaciones(doc);
    expect(frases()).toEqual(['Property system depends on Payment gateway', 'Check-in uses Property system']);
    expect(texto()).toContain('Property system — System · Used by 1 process');
    setLocale('es');
    await conRelaciones(doc);
    expect(frases()).toEqual(['Property system depende de Payment gateway', 'Check-in usa Property system']);
    expect(texto()).toContain('Lo usa 1 proceso');
  });

  it('lists an undrawn one as such, says at least and how many processes are unread', async () => {
    const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
    const encima = { ...mapa, nodes: mapa.nodes.map((n) => ('faulty' in n || n.id !== 'node-pay000000001' ? n : { ...n, x: 270, y: 44 })) };
    await conRelaciones(withMaps(doc, [encima]), ['Billing']);
    expect(frases()[0]).toBe('Property system depends on Payment gateway · no line drawn');
    expect(texto()).toContain('Used by at least 1 process');
    expect(texto()).toContain('1 process cannot be read, so uses and relations are a minimum: Billing.');
  });

  it('over the limit, says how many are left out, written without grouping', async () => {
    const mapa = doc.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
    const proceso = mapa.nodes.find((n) => !('faulty' in n) && n.id === 'node-ch3ck1n00001')!;
    const sistema = mapa.nodes.find((n) => !('faulty' in n) && n.id === 'node-pms000000001')!;
    const nodes = Array.from({ length: 1000 }, (_, i) => [{ ...proceso, parent: undefined, id: `p${i}`, x: 0, y: i * 100 }, { ...sistema, parent: undefined, id: `s${i}`, x: 1000, y: i * 100 }]).flat();
    await conRelaciones(withMaps(doc, [{ ...mapa, nodes: nodes as typeof mapa.nodes }]));
    expect(frases()).toHaveLength(4000);
    expect(texto()).toContain('996000 relations are left out (limit 4,000).');
  }, 30000);
});
