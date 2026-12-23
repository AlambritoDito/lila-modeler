// @vitest-environment jsdom
/**
 * #1030: the process of a diagram's only pool through delete, cut, copy and paste, on a real bpmn-js
 * `Modeler` (the SVG stubs are those of `carriles.test.ts`).
 */
import { idSafe, LILA_MODDLE } from '@lila-modeler/engine/bpmn';
import Modeler from 'bpmn-js/lib/Modeler';
import { beforeAll, describe, expect, it } from 'vitest';
import { moduloDatosProceso, type DatosDelProceso } from './datosProceso';
import { moduloLote } from './lote';

/** The few SVG APIs diagram-js calls while drawing, which jsdom does not implement. */
beforeAll(() => {
  class Matriz {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    multiply(): Matriz { return this; }
    inverse(): Matriz { return this; }
    translate(): Matriz { return this; }
    scale(): Matriz { return this; }
    rotate(): Matriz { return this; }
  }
  class Transformacion { matrix = new Matriz(); setMatrix(m: Matriz): void { this.matrix = m; } setTranslate(): void {} setScale(): void {} setRotate(): void {} }
  const lista = () => {
    const items: Transformacion[] = [];
    return {
      get numberOfItems() { return items.length; },
      clear: () => { items.length = 0; },
      initialize: (t: Transformacion) => { items.length = 0; items.push(t); return t; },
      appendItem: (t: Transformacion) => { items.push(t); return t; },
      getItem: (i: number) => items[i],
      consolidate: () => items[0] ?? null,
      createSVGTransformFromMatrix: (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; },
    };
  };
  (globalThis as Record<string, unknown>)['SVGMatrix'] = Matriz;
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, 'transform', {
    configurable: true,
    get(this: { __t?: unknown }) { return (this.__t ??= { baseVal: lista() }); },
  });
  proto['getBBox'] = function getBBox(this: Element) {
    return { x: 0, y: 0, width: (this.textContent ?? '').length * 7, height: 14 };
  };
  proto['getComputedTextLength'] = function getComputedTextLength(this: Element) { return (this.textContent ?? '').length * 7; };
  proto['getScreenCTM'] = () => new Matriz();
  proto['createSVGMatrix'] = () => new Matriz();
  proto['createSVGTransform'] = () => new Transformacion();
  proto['createSVGTransformFromMatrix'] = (m: Matriz) => { const t = new Transformacion(); t.matrix = m; return t; };
});

const DATOS = '<bpmn:documentation>How a guest checks in</bpmn:documentation><bpmn:extensionElements><lila:riskRef ref="risk-1" /><lila:documentRef ref="doc-1" /></bpmn:extensionElements>';
const xmlDe = (id: string, datos: string, nombre = 'Check-in'): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="http://example.com">
  <bpmn:collaboration id="C"><bpmn:participant id="Hotel" name="Hotel" processRef="${id}" /></bpmn:collaboration>
  <bpmn:process id="${id}"${nombre === '' ? '' : ` name="${nombre}"`}>${datos}<bpmn:task id="T" name="Greet" /></bpmn:process>
  <bpmndi:BPMNDiagram id="DI"><bpmndi:BPMNPlane id="PL" bpmnElement="C">
    <bpmndi:BPMNShape id="Hotel_di" bpmnElement="Hotel" isHorizontal="true"><dc:Bounds x="100" y="100" width="600" height="250" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="T_di" bpmnElement="T"><dc:Bounds x="200" y="160" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
const UN_POOL = xmlDe('P', DATOS);
const DOS_POOLS = UN_POOL
  .replace('processRef="P" />', 'processRef="P" /><bpmn:participant id="Bar" processRef="P2" />')
  .replace('<bpmndi:BPMNDiagram', '<bpmn:process id="P2" name="Bar" /><bpmndi:BPMNDiagram')
  .replace('</bpmndi:BPMNPlane>', '<bpmndi:BPMNShape id="Bar_di" bpmnElement="Bar" isHorizontal="true"><dc:Bounds x="100" y="450" width="600" height="250" /></bpmndi:BPMNShape></bpmndi:BPMNPlane>');
/** A diagram without pools whose process has data. */
const SIN_POOL = xmlDe('P', DATOS).replace(/<bpmn:collaboration.*<\/bpmn:collaboration>/, '')
  .replace('bpmnElement="C"', 'bpmnElement="P"').replace(/<bpmndi:BPMNShape id="Hotel_di".*?<\/bpmndi:BPMNShape>/, '');

async function montar(xml: string, modulos: unknown[] = [moduloLote, moduloDatosProceso]) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const modeler = new Modeler({ container, additionalModules: modulos, moddleExtensions: LILA_MODDLE } as never);
  idSafe(modeler.get<object>('moddle'));
  await modeler.importXML(xml);
  const g = <T>(n: string): T => modeler.get<T>(n);
  const registro = g<{ get(id: string): never; filter(f: (e: { type: string }) => boolean): never[] }>('elementRegistry');
  const pools = (): never[] => registro.filter((e) => e.type === 'bpmn:Participant');
  const copyPaste = g<{ copy(e: never[]): void; cut(e: never[]): void; paste(c: object): unknown }>('copyPaste');
  const modeling = g<{ removeElements(e: never[]): void; createShape(s: unknown, p: object, t: unknown): unknown }>('modeling');
  const raiz = (): { id: string } => g<{ getRootElement(): { id: string } }>('canvas').getRootElement();
  return {
    g, pools, copyPaste, modeling,
    el: (id: string) => registro.get(id),
    cortar: (...e: never[]) => copyPaste.cut(e),
    pegar: (y = 300) => copyPaste.paste({ element: raiz(), point: { x: 400, y } }),
    dibujar: (y = 300) => modeling.createShape(g<{ createParticipantShape(): unknown }>('elementFactory').createParticipantShape(), { x: 400, y }, raiz()),
    aviso: (): boolean => g<DatosDelProceso>('lilaDatosProceso').perdidos(),
    descartar: (): void => g<DatosDelProceso>('lilaDatosProceso').descartar(),
    deshacer: () => g<{ undo(): void }>('commandStack').undo(),
    rehacer: () => g<{ redo(): void }>('commandStack').redo(),
    xml: async () => (await modeler.saveXML({ format: false })).xml!,
  };
}

/** The `bpmn:process` elements of an exported file. */
const procesos = (xml: string): string[] => xml.match(/<bpmn:process\b[^>]*?(\/>|>.*?<\/bpmn:process>)/gs) ?? [];
const veces = (xml: string, trozo: string): number => xml.split(trozo).length - 1;

describe('the only pool of a diagram (#1030): the issue\'s table', () => {
  it('drawing the first pool keeps the data of the process, and so does its undo', async () => {
    const m = await montar(SIN_POOL);
    const antes = await m.xml();
    m.dibujar();
    expect(procesos(await m.xml())[0]).toContain('id="P" name="Check-in"');
    expect(await m.xml()).toContain('ref="risk-1"');
    m.deshacer();
    expect(await m.xml()).toBe(antes);
  });

  it('deleting the only pool drops them, and undo restores the file', async () => {
    const m = await montar(UN_POOL);
    const antes = await m.xml();
    m.modeling.removeElements(m.pools());
    expect(await m.xml()).not.toContain('risk-1');
    m.deshacer();
    expect(await m.xml()).toBe(antes);
  });

  it('cut and paste of the only pool gives the process its data back, once each', async () => {
    const m = await montar(UN_POOL);
    const antes = await m.xml();
    m.cortar(...m.pools());
    const cortado = await m.xml();
    m.pegar();
    const despues = await m.xml();
    expect(procesos(despues)).toHaveLength(1);
    expect(procesos(despues)[0]).toContain('id="P" name="Check-in"');
    for (const t of ['How a guest checks in', 'ref="risk-1"', 'ref="doc-1"', 'id="T"']) expect(veces(despues, t)).toBe(1);
    m.deshacer();
    expect(await m.xml()).toBe(cortado);
    m.rehacer();
    expect(await m.xml()).toBe(despues);
    m.deshacer();
    m.deshacer();
    expect(await m.xml()).toBe(antes);
  });

  it('cut and paste of one of two pools keeps the data', async () => {
    const m = await montar(DOS_POOLS);
    m.cortar(m.el('Hotel'));
    m.pegar(800);
    const despues = await m.xml();
    expect(despues).toContain('<bpmn:process id="P" name="Check-in"');
    expect(veces(despues, 'ref="risk-1"')).toBe(1);
  });

  it('copy and paste of the only pool copies the data', async () => {
    const m = await montar(UN_POOL);
    m.copyPaste.copy(m.pools());
    m.pegar(700);
    const despues = await m.xml();
    expect(procesos(despues)).toHaveLength(2);
    expect(veces(despues, 'ref="risk-1"')).toBe(2);
    expect(veces(despues, 'id="P"')).toBe(1);
  });
});

/** bpmn-js draws new ids at random. */
const sinAzar = (xml: string): string => xml.replace(/_[01][0-9a-z]{6}(?![0-9a-z])/g, '_#');

describe('what must not change: the whole file is the one bpmn-js writes on its own', () => {
  const casos: [string, string, (m: Awaited<ReturnType<typeof montar>>) => void][] = [
    ['drawing the first pool', SIN_POOL, (m) => m.dibujar()],
    ['copying the only pool', UN_POOL, (m) => { m.copyPaste.copy(m.pools()); m.pegar(700); }],
    ['cutting one of two pools', DOS_POOLS, (m) => { m.cortar(m.el('Hotel')); m.pegar(800); }],
    ['deleting the only pool', UN_POOL, (m) => m.modeling.removeElements(m.pools())],
    ['cutting the only pool', UN_POOL, (m) => m.cortar(...m.pools())],
    // The undone paste keeps the process id claimed, and the root has its own: it keeps that one.
    ['pasting a copy of a first pool that was undone', SIN_POOL.replace(/ name="Check-in">.*?<bpmn:task/s, '><bpmn:task'), (m) => {
      m.dibujar(); m.copyPaste.copy(m.pools()); m.deshacer(); m.pegar();
    }],
  ];
  it.each(casos)('%s', async (_, xml, hacer) => {
    const sin = await montar(xml, [moduloLote]);
    const con = await montar(xml);
    for (const m of [sin, con]) hacer(m as never);
    expect(sinAzar(await con.xml())).toBe(sinAzar(await sin.xml()));
  });
});

describe('cut, delete and paste of the only pool (#1030)', () => {
  it('pastes twice: the first keeps the process id, the second is a copy under a new one', async () => {
    const m = await montar(UN_POOL);
    m.cortar(...m.pools());
    m.pegar();
    m.pegar(800);
    const xml = await m.xml();
    expect(procesos(xml)).toHaveLength(2);
    expect(veces(xml, 'id="P"')).toBe(1);
    expect(veces(xml, 'ref="risk-1"')).toBe(2);
  });

  it('cut, undo, paste: the original stays and the pasted pool is a copy', async () => {
    const m = await montar(UN_POOL);
    const antes = await m.xml();
    m.cortar(...m.pools());
    m.deshacer();
    expect(await m.xml()).toBe(antes);
    m.pegar(700);
    const xml = await m.xml();
    expect(procesos(xml)).toHaveLength(2);
    expect(veces(xml, 'id="P"')).toBe(1);
    expect(veces(xml, 'ref="risk-1"')).toBe(2);
  });

  it('paste, undo, paste: the data is still there', async () => {
    const m = await montar(UN_POOL);
    m.cortar(...m.pools());
    m.pegar();
    m.deshacer();
    m.pegar();
    const xml = await m.xml();
    expect(procesos(xml)).toHaveLength(1);
    expect(xml).toContain('<bpmn:process id="P" name="Check-in"');
    expect(veces(xml, 'ref="risk-1"')).toBe(1);
  });

  it('a process with nothing but its id keeps it', async () => {
    const m = await montar(xmlDe('P', '', ''));
    m.cortar(...m.pools());
    m.pegar();
    expect(procesos(await m.xml())[0]).toContain('id="P"');
  });

  it('cut with the other elements, and two pools cut together: each keeps its process', async () => {
    const m = await montar(DOS_POOLS);
    m.cortar(...m.g<{ filter(f: (e: { parent?: unknown }) => boolean): never[] }>('elementRegistry').filter((e) => e.parent != null));
    m.pegar();
    const xml = await m.xml();
    expect(xml).toContain('<bpmn:process id="P" name="Check-in"');
    expect(xml).toContain('<bpmn:process id="P2" name="Bar"');
    expect(procesos(xml)).toHaveLength(2);
    expect(veces(xml, 'ref="risk-1"')).toBe(1);
  });

  it('keeps the new data of the empty diagram over that of the pasted pool', async () => {
    const m = await montar(UN_POOL);
    m.cortar(...m.pools());
    const raiz = m.g<{ getRootElement(): { businessObject: unknown } }>('canvas').getRootElement();
    m.g<{ updateModdleProperties(e: unknown, o: unknown, p: object): void }>('modeling').updateModdleProperties(raiz, raiz.businessObject, { name: 'New' });
    m.pegar();
    const [proceso, ...otros] = procesos(await m.xml());
    expect(otros).toEqual([]);
    expect(proceso).toContain('name="New"');
  });

  it('pasting over another drawn pool keeps both processes', async () => {
    const m = await montar(UN_POOL);
    m.cortar(...m.pools());
    m.dibujar(800);
    m.pegar();
    const xml = await m.xml();
    expect(procesos(xml)).toHaveLength(2);
    expect(xml).toContain('<bpmn:process id="P" name="Check-in"');
  });

  it('keeps suppliers, customers and what another tool wrote', async () => {
    const m = await montar(xmlDe('P', '<bpmn:extensionElements><lilasipoc:supplier type="role" ref="r" /><lilasipoc:customer type="unit" ref="u" /><x:note v="1" /></bpmn:extensionElements>', '')
      .replace('id="D"', 'xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:x="urn:x" id="D"'));
    const [antes] = procesos(await m.xml());
    m.cortar(...m.pools());
    m.pegar();
    expect(procesos(await m.xml())).toEqual([antes]);
  });

  it('keeps the foreign elements once, in their order, through undo and redo', async () => {
    const m = await montar(xmlDe('P', '<bpmn:extensionElements><x:a v="1" /><lila:riskRef ref="r" /><x:b v="2" /></bpmn:extensionElements>', '')
      .replace('id="D"', 'xmlns:x="urn:x" x:owner="o" id="D"').replace('<bpmn:process id="P"', '<bpmn:process id="P" x:kind="k"'));
    const [antes] = procesos(await m.xml());
    m.cortar(...m.pools());
    m.pegar();
    const despues = await m.xml();
    expect(procesos(despues)).toEqual([antes]);
    m.deshacer();
    m.rehacer();
    expect(await m.xml()).toBe(despues);
  });

  it.each(['constructor', 'toString'])('a process named %s keeps its id and data', async (id) => {
    const m = await montar(xmlDe(id, DATOS));
    m.cortar(...m.pools());
    m.pegar();
    expect(procesos(await m.xml())[0]).toContain(`id="${id}" name="Check-in"`);
  });
});

/** A diagram without pools whose process has an id and nothing else, as a file may come. */
const SOLO_ID = SIN_POOL.replace('<bpmn:process id="P" name="Check-in">', '<bpmn:process id="Process_Request" isExecutable="false">')
  .replace(DATOS, '').replace('bpmnElement="P"', 'bpmnElement="Process_Request"');

describe('the process the file came with (#1030, QA)', () => {
  it('is never replaced by a pasted one, though it has nothing but its id', async () => {
    const pasos = (m: Awaited<ReturnType<typeof montar>>): void => {
      m.dibujar(); m.dibujar(700); m.copyPaste.copy([m.pools()[1]!]); m.deshacer(); m.deshacer(); m.pegar();
    };
    const sin = await montar(SOLO_ID, [moduloLote]);
    const con = await montar(SOLO_ID);
    pasos(sin);
    pasos(con);
    const xml = await con.xml();
    expect(xml).toContain('<bpmn:process id="Process_Request" isExecutable="false"');
    expect(sinAzar(xml)).toBe(sinAzar(await sin.xml()));
  });
});

describe('the notice of a deleted only pool (#1030)', () => {
  it('follows the delete through undo and redo, with the files byte-identical', async () => {
    const m = await montar(UN_POOL);
    const antes = await m.xml();
    m.modeling.removeElements(m.pools());
    const borrado = await m.xml();
    expect(m.aviso()).toBe(true);
    m.deshacer();
    expect(m.aviso()).toBe(false);
    expect(await m.xml()).toBe(antes);
    m.rehacer();
    expect(m.aviso()).toBe(true);
    expect(await m.xml()).toBe(borrado);
    m.descartar();
    expect(m.aviso()).toBe(false);
  });

  it.each([
    ['only documentation', xmlDe('P', '<bpmn:documentation>d</bpmn:documentation>', ''), true],
    ['only a name', xmlDe('P', ''), true],
    ['only an element of another tool', xmlDe('P', '<bpmn:extensionElements><x:note v="1" /></bpmn:extensionElements>', '').replace('id="D"', 'xmlns:x="urn:x" id="D"'), true],
    ['nothing of its own', xmlDe('P', '', ''), false],
    ['nothing but attribute definitions, which stay', xmlDe('P', '<bpmn:extensionElements><lila:attributeDefinition id="a" name="A" type="text" /></bpmn:extensionElements>', ''), false],
  ])('%s', async (_, xml, aviso) => {
    const m = await montar(xml);
    m.modeling.removeElements(m.pools());
    expect(m.aviso()).toBe(aviso);
  });

  it('none for a cut, its undo and redo, or for one of two pools', async () => {
    const m = await montar(UN_POOL);
    m.cortar(...m.pools());
    expect(m.aviso()).toBe(false);
    m.deshacer();
    m.rehacer();
    expect(m.aviso()).toBe(false);
    const dos = await montar(DOS_POOLS);
    dos.modeling.removeElements([dos.el('Hotel')]);
    expect(dos.aviso()).toBe(false);
  });

  it('goes once a copy of the pool brings the process back, and returns with its undo', async () => {
    const m = await montar(UN_POOL);
    m.copyPaste.copy(m.pools());
    m.modeling.removeElements(m.pools());
    m.pegar();
    expect(m.aviso()).toBe(false);
    expect(procesos(await m.xml())[0]).toContain('id="P" name="Check-in"');
    m.deshacer();
    expect(m.aviso()).toBe(true);
  });

  it('a delete undone and then cut leaves no notice', async () => {
    const m = await montar(UN_POOL);
    m.modeling.removeElements(m.pools());
    m.deshacer();
    m.cortar(...m.pools());
    expect(m.aviso()).toBe(false);
  });
});

describe('the notice is read from what is in the diagram now (#1030, QA)', () => {
  it.each([
    ['cut, paste, delete', (m: Awaited<ReturnType<typeof montar>>) => { m.cortar(...m.pools()); m.pegar(); m.modeling.removeElements(m.pools()); }],
    ['copy, delete, paste, delete', (m: Awaited<ReturnType<typeof montar>>) => { m.copyPaste.copy(m.pools()); m.modeling.removeElements(m.pools()); m.pegar(); m.modeling.removeElements(m.pools()); }],
  ])('%s, then undo three times', async (_, hacer) => {
    const m = await montar(UN_POOL);
    const antes = await m.xml();
    hacer(m);
    expect(m.aviso()).toBe(true);
    for (let i = 0; i < 3; i++) {
      m.deshacer();
      // Wherever the data is in the file, or only in the clipboard after a cut, nothing is claimed.
      if ((await m.xml()).includes('risk-1') || i === 2) expect(m.aviso()).toBe(false);
    }
    expect(await m.xml()).toBe(antes);
  });

  it('after any sequence the data is there, on the clipboard by a cut, or the notice says it left', async () => {
    let semilla = 1030;
    const azar = (n: number): number => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
    for (let caso = 0; caso < 150; caso++) {
      const m = await montar(UN_POOL);
      const pasos: string[] = [];
      // A cut, or deleting one of several pools: the data may leave without a notice.
      let cortado = false;
      let dosVeces = false;
      for (let i = 0; i < 10; i++) {
        const pools = m.pools();
        const op = ['cut', 'copy', 'paste', 'paste', 'delete', 'delete', 'undo', 'undo', 'undo', 'redo', 'draw'][azar(11)]!;
        pasos.push(op);
        if (op === 'cut' && pools.length > 0) { m.cortar(pools[azar(pools.length)]!); cortado = true; }
        else if (op === 'copy' && pools.length > 0) m.copyPaste.copy([pools[azar(pools.length)]!]);
        else if (op === 'paste') m.pegar(300 + 400 * i);
        else if (op === 'delete' && pools.length > 0) { m.modeling.removeElements([pools[azar(pools.length)]!]); cortado ||= pools.length > 1; }
        else if (op === 'draw') m.dibujar(300 + 400 * i);
        else if (op === 'undo') m.deshacer();
        else if (op === 'redo') m.rehacer();
        const xml = await m.xml();
        const copias = veces(xml, 'ref="risk-1"');
        dosVeces ||= copias > 1;
        const donde = `case ${caso}: ${pasos.join(', ')}`;
        // Once two processes held the data, the deleted one may be gone while its twin is here.
        if (copias > 0 && !dosVeces) expect(m.aviso(), donde).toBe(false);
        else if (copias === 0 && !cortado) expect(m.aviso(), donde).toBe(true);
        // Beside another pool a repeated paste gets a new id, as bpmn-js does on its own.
        if (copias > 0 && !dosVeces && !pasos.includes('draw')) expect(xml, donde).toContain('<bpmn:process id="P" name="Check-in"');
      }
    }
  }, 60_000);
});
