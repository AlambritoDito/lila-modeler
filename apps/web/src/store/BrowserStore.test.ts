// @vitest-environment jsdom
/**
 * Aceptación de LILA-058: «la demo abre y descarga archivos». Lo que hay que verificar es que
 * `BrowserStore` habla con el DOM como se espera: `getProcess` dispara un `<input type=file>`
 * real y resuelve con lo que el usuario elige; `put*` crean un Blob y hacen clic en un
 * `<a download>`. `jsdom` es la única dependencia nueva de este ticket — `apps/web` no la traía
 * porque LILA-057 no montaba el DOM en sus tests (ver `exportar.test.ts`); aquí sí hace falta.
 *
 * LILA-067 adds the `localStorage` mirror, and the last block below covers the three cases that
 * decide whether the public demo is trustworthy: the session comes back in a new instance (a
 * reload), corrupt stored content falls back to the seed instead of breaking the boot, and a
 * full quota leaves the store working in memory.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import { createMap, createQualityRecord, decodeLila, decodeLilaArchive, deleteQualityRecord, encodeLila, lilaEntryNames, withCatalog } from '@lila-modeler/engine/project';
import { hotelWithMaps } from '../../../../packages/engine/test/project/fixtures/maps-hotel.js';
import { en } from '../strings.en';
import { es } from '../strings.es';
import { getPreferencia, setLocale } from '../i18n';
import { tomarAvisoRecuperacion } from '../project';
import { BrowserStore } from './BrowserStore';
import type { ManejadorArchivo } from './BrowserStore';
import { MemoryKeptStore } from './keptStore';
import type { ProcessData, ProjectDocument } from './ProjectStore';
import { SATISFACTION, SATISFACTION_ENTRY, TIME, TIME_ENTRY, hotelWith } from '../../../../packages/engine/test/project/fixtures/measurements-hotel.js';
import { QUALITY_FILES } from '../../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { ATTACHMENT, KEPT, keptSix } from '../../../../packages/engine/test/project/fixtures/kept-six';

/** Simula la elección del usuario: encuentra el `<input>` que crea `getProcess` y lo dispara. */
function elegirArchivo(file: File): void {
  const input = document.body.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('getProcess no creó el input');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

describe('BrowserStore', () => {
  // Cada caso arranca sin sesión guardada: desde LILA-067 el store escribe en `localStorage`, y
  // sin esto lo que persiste un test lo hereda el siguiente al construir su propio store.
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('importBpmn (#591)', () => {
    it('reads the chosen .bpmn/.xml without keeping or downloading anything', async () => {
      const store = new BrowserStore();
      const promesa = store.importBpmn();
      const input = document.body.querySelector<HTMLInputElement>('input[type="file"]');
      expect(input?.accept).toBe('.bpmn,.xml');
      elegirArchivo(new File(['<xml-signavio/>'], 'signavio.xml', { type: 'application/xml' }));

      await expect(promesa).resolves.toEqual({ xml: '<xml-signavio/>', name: 'signavio.xml' });
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
      expect(await store.listProcesses()).toEqual([]);
    });

    it('a cancelled dialog is null', async () => {
      const store = new BrowserStore();
      const promesa = store.importBpmn();
      document.body.querySelector('input[type="file"]')?.dispatchEvent(new Event('cancel'));
      await expect(promesa).resolves.toBeNull();
    }, 1000);
  });

  describe('getProcess', () => {
    it('devuelve el proceso ya cargado sin tocar el DOM', async () => {
      const semilla: ProcessData = { xml: '<xml-pedido/>', name: 'model.bpmn' };
      const store = new BrowserStore(new Map([['pedido', semilla]]));

      await expect(store.getProcess('pedido')).resolves.toEqual(semilla);
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
    });

    it('abre un selector de archivo cuando el id no está en memoria', async () => {
      const store = new BrowserStore();
      const promesa = store.getProcess('nuevo');

      const archivo = new File(['<xml-elegido/>'], 'elegido.bpmn', { type: 'application/xml' });
      elegirArchivo(archivo);

      await expect(promesa).resolves.toEqual({ xml: '<xml-elegido/>', name: 'elegido.bpmn' });
      // El input se retira del DOM tras resolver: no deja huérfanos entre aperturas.
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
    });

    it('deja el archivo elegido disponible para próximas llamadas con el mismo id', async () => {
      const store = new BrowserStore();
      const primera = store.getProcess('x');
      elegirArchivo(new File(['<a/>'], 'a.bpmn', { type: 'application/xml' }));
      await primera;

      await expect(store.getProcess('x')).resolves.toEqual({ xml: '<a/>', name: 'a.bpmn' });
    });

    // Lo que dispara de verdad cerrar el diálogo nativo: `cancel`, no `change`. Antes no se
    // escuchaba, así que la promesa se quedaba pendiente para siempre y el `<input>` vivía en
    // el `<body>` hasta recargar la página: seis «Importar BPMN…» cancelados, seis huérfanos.
    it('resuelve con null y limpia el DOM si el diálogo se cierra sin elegir nada', async () => {
      const store = new BrowserStore();
      const promesa = store.getProcess('nuevo');
      document.body.querySelector('input[type="file"]')?.dispatchEvent(new Event('cancel'));

      await expect(promesa).resolves.toBeNull();
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
    }, 1000);

    it('no deja inputs huérfanos tras varias cancelaciones seguidas', async () => {
      const store = new BrowserStore();
      for (let i = 0; i < 5; i++) {
        const promesa = store.getProcess(`nuevo-${String(i)}`);
        document.body.querySelector('input[type="file"]')?.dispatchEvent(new Event('cancel'));
        await promesa;
      }

      expect(document.body.querySelectorAll('input[type="file"]')).toHaveLength(0);
    }, 1000);

    it('un `change` sin archivo también se trata como cancelación', async () => {
      const store = new BrowserStore();
      const promesa = store.getProcess('nuevo');
      document.body.querySelector('input[type="file"]')?.dispatchEvent(new Event('change'));

      await expect(promesa).resolves.toBeNull();
    }, 1000);
  });

  describe('listProcesses', () => {
    it('incluye la semilla inicial', async () => {
      const store = new BrowserStore(
        new Map([['pedido', { xml: '<x/>', name: 'model.bpmn' }]]),
      );

      await expect(store.listProcesses()).resolves.toEqual([
        { id: 'pedido', name: 'model.bpmn' },
      ]);
    });
  });

  describe('descargas', () => {
    beforeEach(() => {
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: vi.fn(() => 'blob:mock'),
        revokeObjectURL: vi.fn(),
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('putProcess descarga el xml con el nombre del proceso', async () => {
      const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore(
        new Map([['pedido', { xml: '<viejo/>', name: 'model.bpmn' }]]),
      );

      await store.putProcess('pedido', '<nuevo/>');

      expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
      expect(clic).toHaveBeenCalledTimes(1);
      // El anchor que disparó el clic es el mismo al que se le puso el nombre de descarga.
      expect(clic.mock.instances[0]).toMatchObject({ download: 'model.bpmn', href: 'blob:mock' });
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
      // Sin persistencia real, pero el estado en memoria sí queda al día para la próxima lectura.
      await expect(store.getProcess('pedido')).resolves.toEqual({
        xml: '<nuevo/>',
        name: 'model.bpmn',
      });
    });

    it('putScenario descarga un .scenario.json y queda en listScenarios', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore();
      const escenario = { version: 1, name: 'as-is', model: 'model.bpmn', run: {} } as never;

      await store.putScenario('pedido', 'as-is', escenario);

      expect(URL.createObjectURL).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'application/json' }),
      );
      await expect(store.listScenarios('pedido')).resolves.toEqual(['as-is']);
    });

    it('putRun descarga un .result.json sin exigir un putScenario previo', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore();
      const resultado = { elements: {}, flows: {}, resources: {}, bottlenecks: [] } as never;

      await expect(store.putRun('pedido', 'as-is', resultado)).resolves.toBeUndefined();
      expect(URL.createObjectURL).toHaveBeenCalled();
    });
  });

  /**
   * El contenedor `.lila` (ADR-027, #317): la demo pasa a descargar el proyecto zipeado en vez de
   * un `.lila.json`. Lo que hay que fijar es que lo escrito se puede volver a abrir y que el
   * formato viejo —el que ya está en el disco de quien usó la demo antes— sigue abriéndose.
   */
  describe('proyectos .lila', () => {
    const DOC = {
      version: 1 as const,
      id: 'p1',
      name: 'Pedido',
      model: { id: 'Process_1', name: 'model.bpmn', xml: '<definitions/>', revision: 4 },
      scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS' } },
      scenarioRevisions: { 'as-is.scenario.json': 2 },
      runs: [],
    };

    beforeEach(() => {
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: vi.fn(() => 'blob:mock'),
        revokeObjectURL: vi.fn(),
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('#814: a picked .lila of 2 GiB is refused from its size, before any byte is read, in both languages', async () => {
      const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
      const enorme = { name: 'Big.lila', size: 2_147_483_648, lastModified: 1, arrayBuffer, text: vi.fn(async () => '') } as unknown as File;
      const handle = { name: 'Big.lila', getFile: vi.fn(async () => enorme) } as unknown as Parameters<BrowserStore['openHandle']>[0];
      const previa = getPreferencia();
      try {
        setLocale('en');
        await expect(new BrowserStore().openHandle(handle)).rejects.toThrow(en.proyecto.errorLimiteArchivo);
        setLocale('es');
        await expect(new BrowserStore().openHandle(handle)).rejects.toThrow(es.proyecto.errorLimiteArchivo);
      } finally {
        setLocale(previa);
      }
      expect(arrayBuffer).not.toHaveBeenCalled();
      // A small archive opens as before.
      const pequeno = { name: 'Pedido.lila', getFile: vi.fn(async () => new File([encodeLila(DOC)], 'Pedido.lila')) } as unknown as Parameters<BrowserStore['openHandle']>[0];
      await expect(new BrowserStore().openHandle(pequeno)).resolves.toEqual(DOC);
    });

    it('saveProject descarga un .lila con su propio MIME', async () => {
      const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore();

      await store.saveProject(DOC);

      expect(clic.mock.instances[0]).toMatchObject({ download: 'Pedido.lila' });
      const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Blob;
      expect(blob.type).toBe('application/vnd.lila-modeler+zip');
      // Lo descargado es exactamente lo que `decodeLila` vuelve a leer: la ida y la vuelta del
      // formato ya la cubre el motor, aquí importa que sea ESTO lo que se escribe.
      expect(decodeLila(new Uint8Array(await blob.arrayBuffer()))).toEqual(DOC);
    });

    it('saveProject descarga un repositorio con todos sus procesos (#498) y restoreSession los trae', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore();
      const segundo = { slug: 'facturacion', name: 'Facturación', model: { id: 'P2', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
      const repo: ProjectDocument = { ...DOC, process: { slug: 'pedido', name: 'Pedido' }, processes: [segundo] };

      await store.saveProject(repo);

      const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Blob;
      expect(decodeLila(new Uint8Array(await blob.arrayBuffer()))).toEqual(repo);
      expect(store.restoreSession()).toEqual(repo);
    });

    it('an only process with a name of its own keeps it in the file and after a reload (#1175)', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const named: ProjectDocument = { ...DOC, process: { slug: 'archivo', name: 'Archivo' } };
      await new BrowserStore().saveProject(named);

      const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Blob;
      expect(decodeLila(new Uint8Array(await blob.arrayBuffer()))).toEqual(named);
      expect(new BrowserStore().restoreSession()).toEqual(named);
    });

    it('openProject abre el .lila que acaba de descargarse', async () => {
      const store = new BrowserStore();
      const promesa = store.openProject();
      elegirArchivo(new File([encodeLila(DOC)], 'Pedido.lila'));

      await expect(promesa).resolves.toEqual(DOC);
    });

    it('saving an opened .lila keeps the entries it could not use, byte for byte (#725)', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const kept = { 'notes.md': '# Notes\n', 'base.scenario.json': '{ "version": 1, ' };
      const entries = Object.fromEntries(Object.entries(kept).map(([name, text]) => [name, new TextEncoder().encode(text)]));
      const store = new BrowserStore();
      const promesa = store.openProject();
      elegirArchivo(new File([encodeLila(DOC, { entries, objects: {}, slugs: [] })], 'Pedido.lila'));
      const { problems, ...opened } = (await promesa) as ProjectDocument;
      expect(problems?.map((p) => p.file).sort()).toEqual(['base.scenario.json', 'notes.md']);

      await store.saveProject(opened);

      const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Blob;
      const { preserved } = decodeLilaArchive(new Uint8Array(await blob.arrayBuffer()));
      expect(Object.fromEntries(Object.entries(preserved.entries).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]))).toEqual(kept);
    });

    it('un .lila ilegible se reporta en el idioma de la UI, no en el del motor', async () => {
      // `BrowserStore` llamaba a `decodeLila` directamente y se saltaba el catálogo, así que un
      // `.lila` corrupto salía en inglés con la UI en español (hallazgo 5 del QA a #323).
      const previa = getPreferencia();
      setLocale('es');
      try {
        const store = new BrowserStore();
        const promesa = store.openProject();
        elegirArchivo(new File([new Uint8Array([1, 2, 3, 4, 5])], 'Pedido.lila'));

        await expect(promesa).rejects.toThrow(es.proyecto.errorZip);
      } finally {
        setLocale(previa);
      }
    });

    it('a version 3 .lila (#92): opened, saved and recovered keeps every catalog object; the file keeps notes.md', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      // In catalog order (type, then id), which is how a `.lila` is read back.
      const catalog = [
        { type: 'document', id: 'document-x9d2k7m4q1wa', name: 'Check-in form', revision: 1, url: 'https://example.org/check-in' },
        { type: 'risk', id: 'risk-c5n2v8b1x7qa', name: 'No-show', revision: 1 },
        { type: 'role', id: 'role-7k2m9q4x1pzd', name: 'Receptionist', revision: 1, unitRef: 'unit-b3r8w1c6k0qe' },
        { type: 'system', id: 'system-m4q8w2k6z1rd', name: 'Booking system', revision: 1 },
        { type: 'unit', id: 'unit-b3r8w1c6k0qe', name: 'Front office', revision: 1 },
      ];
      const v3 = withCatalog(DOC, catalog);
      const notas = new TextEncoder().encode('# Notes\n');
      const bytes = encodeLila(v3, { entries: { 'notes.md': notas }, objects: {}, slugs: [] });

      const store = new BrowserStore();
      const promesa = store.openProject();
      elegirArchivo(new File([bytes], 'Hotel.lila'));
      const abierto = (await promesa)!;
      expect(abierto.formatVersion).toBe(3);
      expect(abierto.catalog).toEqual(catalog);

      await store.saveProject(abierto);
      const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Blob;
      const guardado = new Uint8Array(await blob.arrayBuffer());
      // Saving to a file writes back what this version does not interpret, byte for byte.
      expect([...decodeLilaArchive(guardado).preserved.entries['notes.md']!]).toEqual([...notas]);
      expect(lilaEntryNames(guardado).filter((n) => n.startsWith('catalog/'))).toHaveLength(5);
      // The `localStorage` mirror carries the catalog, never the bytes of notes.md.
      expect(localStorage.getItem('lila.project.v1')).not.toContain('# Notes');
      const recuperado = new BrowserStore().restoreSession();
      expect(recuperado?.catalog).toEqual(catalog);
      expect(recuperado?.formatVersion).toBe(3);
      expect(recuperado?.process?.id).toBe(v3.process?.id);
    });

    it('maps (#793): a project opened and never saved is not mirrored; a map created and saved comes back after a reload', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const store = new BrowserStore();
      const promesa = store.openProject();
      elegirArchivo(new File([hotelWithMaps().slice()], 'Hotel.lila'));
      const abierto = (await promesa)!;
      // The mirror is the last explicit save (#818): an open alone writes nothing.
      expect(new BrowserStore().restoreSession()).toBeNull();
      const conMapa = createMap(abierto, { name: 'Overview' });
      await store.saveProject(conMapa.document);
      const recuperado = new BrowserStore().restoreSession()!;
      expect(recuperado.maps!.map((m) => m.name).sort()).toEqual(['Back office', 'Hotel', 'Overview']);
      expect(recuperado.maps!.find((m) => m.name === 'Overview')).toEqual(conMapa.map);
    });

    it('openProject sigue abriendo el .lila.json de antes de ADR-027', async () => {
      const store = new BrowserStore();
      const promesa = store.openProject();
      elegirArchivo(new File([JSON.stringify(DOC)], 'Pedido.lila.json', { type: 'application/json' }));

      await expect(promesa).resolves.toEqual(DOC);
    });
  });

  // El espejo en `localStorage` (LILA-067): lo que hace que la demo publicada en GitHub Pages
  // aguante un F5. Las descargas siguen ocurriendo en todos estos casos, así que hace falta el
  // mismo doblaje de `URL` y del clic que en el bloque anterior.
  describe('persistencia en localStorage', () => {
    it('restores the exact saved project rather than the seed collections', async () => {
      const store = new BrowserStore();
      const doc = { version: 1 as const, id: 'custom', name: 'Saved project',
        model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 4 },
        // El nombre lleva el sufijo del formato: desde ADR-027 guardar produce un `.lila`, cuyas
        // entradas son las MISMAS que las de la carpeta ADR-018 (`<nombre>.scenario.json`), y el
        // escritor de carpetas ya lo exigía. El resto del caso —el borrador inválido— no cambia.
        scenarios: { 'draft.scenario.json': { version: 1, name: 'Draft', run: { duration: -1 } } },
        scenarioRevisions: { 'draft.scenario.json': 2 }, runs: [] };
      await store.saveProject(doc);
      expect(new BrowserStore().restoreSession()).toEqual(doc);
      doc.name = 'Later unsaved edit';
      expect(store.restoreSession()?.name).toBe('Saved project');
    });

    it('does not replace the last saved project when initiating the download fails', async () => {
      const store = new BrowserStore();
      const doc = { version: 1 as const, id: 'saved', name: 'Saved project',
        model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 },
        scenarios: {}, scenarioRevisions: {}, runs: [] };
      await store.saveProject(doc);
      vi.mocked(URL.createObjectURL).mockImplementationOnce(() => { throw new Error('Download failed'); });
      await expect(store.saveProject({ ...doc, name: 'Failed save' })).rejects.toThrow('Download failed');
      expect(store.restoreSession()).toEqual(doc);
      // A later legacy export must not flush the failed save into the mirror either.
      await store.putProcess('P', '<definitions/>');
      expect(new BrowserStore().restoreSession()).toEqual(doc);
    });

    it('isolates the saved snapshot from returned documents and restore callers', async () => {
      const store = new BrowserStore();
      const doc = { version: 1 as const, id: 'saved', name: 'Saved project',
        model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 },
        scenarios: { 'draft.scenario.json': { name: 'Original draft' } }, scenarioRevisions: {}, runs: [] };
      const saved = await store.saveProject(doc);
      Object.assign(saved!.scenarios['draft.scenario.json']!, { name: 'Unsaved returned edit' });
      Object.assign(store.restoreSession()!.scenarios['draft.scenario.json']!, { name: 'Unsaved restored edit' });
      await store.putProcess('P', '<definitions/>');
      expect(new BrowserStore().restoreSession()).toEqual(doc);
    });

    const SEMILLA = new Map([['pedido', { xml: '<viejo/>', name: 'model.bpmn' }]]);
    const ESCENARIO = { version: 1, name: 'as-is', model: 'model.bpmn', run: {} } as never;

    beforeEach(() => {
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: vi.fn(() => 'blob:mock'),
        revokeObjectURL: vi.fn(),
      });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('una instancia nueva recupera procesos y escenarios de la sesión anterior', async () => {
      const store = new BrowserStore(SEMILLA);
      await store.putProcess('pedido', '<nuevo/>');
      await store.putScenario('pedido', 'as-is', ESCENARIO);

      // Lo que ve el navegador al recargar: mismo `main.tsx`, misma semilla, otro objeto.
      const recargado = new BrowserStore(SEMILLA);

      await expect(recargado.getProcess('pedido')).resolves.toEqual({
        xml: '<nuevo/>',
        name: 'model.bpmn',
      });
      await expect(recargado.listScenarios('pedido')).resolves.toEqual(['as-is']);
    });

    it('la semilla sigue disponible para los ids que la sesión guardada no cubre', async () => {
      const store = new BrowserStore();
      await store.putScenario('otro', 'as-is', ESCENARIO);

      // La sesión guardada no tiene ni un proceso: si pisara a la semilla en vez de escribirse
      // encima, quien guardó un escenario antes de tocar el modelo se quedaría sin el ejemplo.
      await expect(new BrowserStore(SEMILLA).listProcesses()).resolves.toEqual([
        { id: 'pedido', name: 'model.bpmn' },
      ]);
    });

    it.each([
      ['JSON roto', '{esto no es json'],
      ['forma inesperada', '{"processes":42,"scenarios":{},"runs":{}}'],
    ])('arranca con la semilla si lo guardado no sirve (%s)', async (_caso, guardado) => {
      localStorage.setItem('lila.project.v1', guardado);
      const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const store = new BrowserStore(SEMILLA);

      await expect(store.getProcess('pedido')).resolves.toEqual({
        xml: '<viejo/>',
        name: 'model.bpmn',
      });
      expect(aviso).toHaveBeenCalledTimes(1);
      // Y la clave rota se retira: el siguiente guardado escribe sobre terreno limpio y el
      // aviso no vuelve en cada recarga.
      expect(localStorage.getItem('lila.project.v1')).toBeNull();
    });

    it('sigue funcionando en memoria si `setItem` se queda sin cuota', async () => {
      const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('cuota agotada', 'QuotaExceededError');
      });
      const store = new BrowserStore(SEMILLA);

      await store.putProcess('pedido', '<nuevo/>');
      await store.putScenario('pedido', 'as-is', ESCENARIO);

      // Ni la excepción sale del store ni se pierde nada de lo que la pestaña ya tenía.
      await expect(store.getProcess('pedido')).resolves.toEqual({
        xml: '<nuevo/>',
        name: 'model.bpmn',
      });
      await expect(store.listScenarios('pedido')).resolves.toEqual(['as-is']);
      // Dos escrituras fallidas, un solo aviso: el problema se ve en la consola sin inundarla.
      expect(aviso).toHaveBeenCalledTimes(1);
    });
  });

  // #572 / #573 (ADR-031): the File System Access API in Chrome and Edge. jsdom has none of it,
  // which is exactly the Safari/Firefox case; the pickers and handles here are test doubles.
  describe('File System Access API (#572, #573)', () => {
    const DOC = {
      version: 1 as const, id: 'p1', name: 'Pedido',
      model: { id: 'Process_1', name: 'model.bpmn', xml: '<definitions/>', revision: 4 },
      scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS' } },
      scenarioRevisions: { 'as-is.scenario.json': 2 }, runs: [],
    };
    const abort = (): DOMException => new DOMException('The user aborted a request.', 'AbortError');

    /** A `FileSystemFileHandle` double: what was written ends up in `escrito`. */
    function handle(name: string, contenido: BlobPart, permiso: PermissionState = 'granted', respuesta: PermissionState = 'granted') {
      const h = {
        name,
        escrito: [] as Uint8Array[],
        /** The file's `lastModified`: moves on with every write, like a disk. */
        mtime: 1_000,
        getFile: vi.fn(async () => new File([contenido], name, { lastModified: h.mtime })),
        queryPermission: vi.fn(async () => permiso),
        requestPermission: vi.fn(async () => respuesta),
        abort: vi.fn(async () => undefined),
        falla: false,
        createWritable: vi.fn(async () => {
          let pendiente: Uint8Array | null = null;
          return {
            write: async (datos: BlobPart) => {
              if (h.falla) throw new Error('disk full');
              pendiente = datos as Uint8Array;
            },
            close: async () => { if (pendiente) { h.escrito.push(pendiente); h.mtime += 1_000; } },
            abort: h.abort,
          };
        }),
      };
      return h;
    }

    let clic: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() });
      clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('without the API (Safari, Firefox) Save still downloads a new .lila and Open is the file input', async () => {
      expect('showSaveFilePicker' in globalThis).toBe(false);
      expect('showOpenFilePicker' in globalThis).toBe(false);
      const store = new BrowserStore();
      await expect(store.saveProject(DOC)).resolves.toEqual(DOC);
      expect(clic).toHaveBeenCalledTimes(1);
      const promesa = store.openProject();
      elegirArchivo(new File([encodeLila(DOC)], 'Pedido.lila'));
      await expect(promesa).resolves.toEqual(DOC);
      // The second save downloads again: there is no file to write back to.
      await store.saveProject(DOC);
      expect(clic).toHaveBeenCalledTimes(2);
    });

    it('Open keeps the handle and Save rewrites the same file, with no download and no dialog', async () => {
      const archivo = handle('Pedido.lila', encodeLila(DOC));
      const abrir = vi.fn(async () => [archivo]);
      const guardarComo = vi.fn();
      vi.stubGlobal('showOpenFilePicker', abrir);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();

      await expect(store.openProject()).resolves.toEqual(DOC);
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
      const cambiado = { ...DOC, model: { ...DOC.model, revision: 5 } };
      await expect(store.saveProject(cambiado)).resolves.toEqual(cambiado);
      await store.saveProject(cambiado);

      expect(archivo.escrito).toHaveLength(2);
      expect(decodeLila(archivo.escrito[0]!)).toEqual(cambiado);
      expect(guardarComo).not.toHaveBeenCalled();
      expect(clic).not.toHaveBeenCalled();
      expect(new BrowserStore().restoreSession()).toEqual(cambiado);
    });

    it('a closed open picker is a cancel', async () => {
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => { throw abort(); }));
      await expect(new BrowserStore().openProject()).resolves.toBeNull();
    });

    it('the first save asks where; closing the save dialog is a cancel that changes nothing', async () => {
      const destino = handle('Pedido.lila', '');
      const guardarComo = vi.fn().mockRejectedValueOnce(abort()).mockResolvedValueOnce(destino);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();

      await expect(store.saveProject(DOC)).resolves.toBeNull();
      expect(store.restoreSession()).toBeNull();
      expect(clic).not.toHaveBeenCalled();

      await expect(store.saveProject(DOC)).resolves.toEqual(DOC);
      expect(guardarComo).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'Pedido.lila' }));
      expect(decodeLila(destino.escrito[0]!)).toEqual(DOC);
      // From now on Save goes back to the file the dialog chose.
      await store.saveProject(DOC);
      expect(guardarComo).toHaveBeenCalledTimes(2);
      expect(destino.escrito).toHaveLength(2);
    });

    it('another project, «Save as» and forget() never reuse the remembered file', async () => {
      const original = handle('Pedido.lila', encodeLila(DOC));
      const otro = handle('Otro.lila', '');
      const guardarComo = vi.fn(async () => otro);
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => [original]));
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();
      await store.openProject();

      await store.saveProject({ ...DOC, id: 'nuevo', name: 'Nuevo' });
      expect(guardarComo).toHaveBeenCalledTimes(1);
      await store.openProject();
      await store.saveProject(DOC, { saveAs: true });
      expect(guardarComo).toHaveBeenCalledTimes(2);
      await store.openProject();
      store.forget();
      await store.saveProject(DOC);
      expect(guardarComo).toHaveBeenCalledTimes(3);
      expect(original.escrito).toHaveLength(0);
    });

    it('a launched file (openHandle) asks for write permission on the first save', async () => {
      const lanzado = handle('Pedido.lila', encodeLila(DOC), 'prompt', 'granted');
      vi.stubGlobal('showSaveFilePicker', vi.fn());
      const store = new BrowserStore();
      await expect(store.openHandle(lanzado)).resolves.toEqual(DOC);
      await store.saveProject(DOC);
      expect(lanzado.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
      expect(lanzado.escrito).toHaveLength(1);
    });

    it('write permission refused: Save asks where instead', async () => {
      const lanzado = handle('Pedido.lila', encodeLila(DOC), 'prompt', 'denied');
      const copia = handle('Pedido copia.lila', '');
      vi.stubGlobal('showSaveFilePicker', vi.fn(async () => copia));
      const store = new BrowserStore();
      await store.openHandle(lanzado);
      await store.saveProject(DOC);
      expect(lanzado.escrito).toHaveLength(0);
      expect(copia.escrito).toHaveLength(1);
    });

    it('a .lila.json opened through a handle is read but not overwritten by the .lila save', async () => {
      const viejo = handle('Pedido.lila.json', JSON.stringify(DOC));
      const nuevo = handle('Pedido.lila', '');
      vi.stubGlobal('showSaveFilePicker', vi.fn(async () => nuevo));
      const store = new BrowserStore();
      await expect(store.openHandle(viejo)).resolves.toEqual(DOC);
      await store.saveProject(DOC);
      expect(viejo.createWritable).not.toHaveBeenCalled();
      expect(nuevo.escrito).toHaveLength(1);
    });

    it('a picker the browser refuses (no user activation) falls back to the download', async () => {
      vi.stubGlobal('showSaveFilePicker', vi.fn(async () => { throw new DOMException('Must be handling a user gesture', 'SecurityError'); }));
      const store = new BrowserStore();
      await expect(store.saveProject(DOC)).resolves.toEqual(DOC);
      expect(clic).toHaveBeenCalledTimes(1);
    });

    it('an open picker refused for lack of user activation is a cancel, not a file input that never answers', async () => {
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => { throw new DOMException('Must be handling a user gesture', 'SecurityError'); }));
      await expect(new BrowserStore().openProject()).resolves.toBeNull();
      expect(document.body.querySelector('input[type="file"]')).toBeNull();
    });

    it('New with the save dialog refused (no user activation) opens unsaved instead of downloading', async () => {
      const destino = handle('Pedido.lila', '');
      const guardarComo = vi.fn()
        .mockRejectedValueOnce(new DOMException('Must be handling a user gesture', 'SecurityError'))
        .mockResolvedValueOnce(destino);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();
      await expect(store.createProject(DOC)).resolves.toEqual(DOC);
      expect(clic).not.toHaveBeenCalled();
      // Its first Save asks where.
      await store.saveProject(DOC);
      expect(guardarComo).toHaveBeenCalledTimes(2);
      expect(destino.escrito).toHaveLength(1);
    });

    it('a file saved elsewhere since it was opened (another window) is not overwritten', async () => {
      const archivo = handle('Pedido.lila', encodeLila(DOC));
      const otro = handle('Copia.lila', '');
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => [archivo]));
      const guardarComo = vi.fn(async () => otro);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();
      await store.openProject();
      await store.saveProject(DOC);
      expect(archivo.escrito).toHaveLength(1);
      archivo.mtime += 5_000; // Another window saved it.
      await expect(store.saveProject({ ...DOC, name: 'Mío' })).rejects.toThrow(/changed outside this window/);
      expect(archivo.escrito).toHaveLength(1);
      expect(guardarComo).not.toHaveBeenCalled();
      expect(store.restoreSession()).toEqual(DOC);
      // «Save as» still keeps this window's version in another file.
      await store.saveProject({ ...DOC, name: 'Mío' }, { saveAs: true });
      expect(otro.escrito).toHaveLength(1);
    });

    it.each(['NotFoundError', 'NotAllowedError'])('a remembered file that cannot be written (%s) asks where instead', async (nombre) => {
      const archivo = handle('Pedido.lila', encodeLila(DOC));
      const otro = handle('Pedido.lila', '');
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => [archivo]));
      const guardarComo = vi.fn(async () => otro);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();
      await store.openProject();
      archivo.createWritable.mockRejectedValueOnce(new DOMException('moved', nombre));
      await expect(store.saveProject(DOC)).resolves.toEqual(DOC);
      expect(guardarComo).toHaveBeenCalledTimes(1);
      expect(otro.escrito).toHaveLength(1);
    });

    it('a remembered file that is gone (getFile fails) asks where instead', async () => {
      const archivo = handle('Pedido.lila', encodeLila(DOC));
      const otro = handle('Pedido.lila', '');
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => [archivo]));
      const guardarComo = vi.fn(async () => otro);
      vi.stubGlobal('showSaveFilePicker', guardarComo);
      const store = new BrowserStore();
      await store.openProject();
      archivo.getFile.mockRejectedValueOnce(new DOMException('gone', 'NotFoundError'));
      await store.saveProject(DOC);
      expect(archivo.createWritable).not.toHaveBeenCalled();
      expect(otro.escrito).toHaveLength(1);
    });

    it('a failed write aborts the swap file, rejects, and keeps the last save', async () => {
      const archivo = handle('Pedido.lila', encodeLila(DOC));
      vi.stubGlobal('showOpenFilePicker', vi.fn(async () => [archivo]));
      vi.stubGlobal('showSaveFilePicker', vi.fn());
      const store = new BrowserStore();
      await store.openProject();
      await store.saveProject(DOC);
      archivo.falla = true;
      await expect(store.saveProject({ ...DOC, name: 'Roto' })).rejects.toThrow('disk full');
      expect(archivo.abort).toHaveBeenCalled();
      expect(store.restoreSession()).toEqual(DOC);
    });

    it('undoOpen goes back to the file saved before the open that did not take', async () => {
      const primero = handle('Pedido.lila', encodeLila(DOC));
      const segundo = handle('Otro.lila', encodeLila({ ...DOC, id: 'p2', name: 'Otro' }));
      vi.stubGlobal('showSaveFilePicker', vi.fn());
      const store = new BrowserStore();
      await store.openHandle(primero);
      await store.openHandle(segundo);
      store.undoOpen();
      await store.saveProject(DOC);
      expect(primero.escrito).toHaveLength(1);
      expect(segundo.escrito).toHaveLength(0);
    });
  });
});

/**
 * #818 (RM-04 § 5.3, § 9.1): what a `.lila` keeps beside its document is mirrored in the byte
 * store and comes back after a reload, so the next Save writes it. A reload is simulated by
 * resetting the modules (`conservadas` is gone) and keeping `localStorage` and the fake store.
 */
describe('kept entries across reloads (#818)', () => {
  const sha = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
  const H = sha('qa-project');
  const ROLE = 'catalog/role/role-7k2m9q4x1pzd.json';
  /** A hand-formatted object: an unchanged one is written back with these bytes, not canonically. */
  const ROLE_BYTES = '{"type":"role",   "id":"role-7k2m9q4x1pzd",\n "name":"Receptionist","revision":1}';
  const SIX = keptSix();
  const fuente = unzipSync(SIX);
  /** The three kept names in byte order. */
  const NOMBRES = [...KEPT].sort();
  let descargas: Blob[];

  beforeEach(() => {
    localStorage.clear();
    descargas = [];
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((blob: Blob) => { descargas.push(blob); return 'blob:mock'; }), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** A launched file with no write access: Save downloads, so the bytes are in `descargas`. */
  const archivo = (bytes: Uint8Array | string, name = 'Hotel.lila'): ManejadorArchivo => ({ name, getFile: async () => new File([bytes as BlobPart], name) });
  /** The token of `kept.v1`: what the store's `meta` must carry for a load to be accepted. */
  const token = (): string => (JSON.parse(localStorage.getItem('lila.kept.v1') ?? '{}') as { token?: string }).token ?? '';
  const ultimaDescarga = async (): Promise<Record<string, Uint8Array>> => unzipSync(new Uint8Array(await descargas.at(-1)!.arrayBuffer()));
  /** A new page: fresh modules over the same `localStorage`. */
  async function recargar(): Promise<typeof BrowserStore> {
    vi.resetModules();
    return (await import('./BrowserStore')).BrowserStore;
  }
  /** Open the six-entry archive, Save it (the mirror holds it from then on) and let the store settle. */
  async function abrirYGuardar(kept: MemoryKeptStore, bytes = SIX): Promise<void> {
    const store = new BrowserStore(undefined, kept);
    const doc = await store.openHandle(archivo(bytes));
    await store.saveProject(doc);
    if (kept.available) await vi.waitFor(() => expect(kept.keys().length).toBeGreaterThan(0));
  }

  it('a Save stores every kept entry, object and the meta record under sha256 of the id; the open stores nothing and shows no warning', async () => {
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    await store.openHandle(archivo(SIX));
    expect(tomarAvisoRecuperacion(decodeLila(SIX))).toBeNull();
    // The open leaves the mirror alone, and the store and kept.v1 follow the mirror: nothing yet.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(kept.keys()).toEqual([]);
    expect(localStorage.getItem('lila.project.v1')).toBeNull();
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();
    await store.saveProject(decodeLila(SIX));
    await vi.waitFor(() => expect(kept.keys()).toHaveLength(5));
    expect(kept.keys().map((k) => [...k]).sort()).toEqual([
      [H, 'entry', ATTACHMENT], [H, 'entry', 'maps/m.json'], [H, 'entry', 'notes.md'],
      [H, 'meta', ''], [H, 'object', 'catalog/document/document-x9d2k7m4q1wa.json'],
    ].sort());
    expect((kept.records.get(JSON.stringify([H, 'entry', ATTACHMENT]))![1] as { size: number }).size).toBe(22);
    const { preserved } = decodeLilaArchive(SIX);
    expect(kept.records.get(JSON.stringify([H, 'meta', '']))![1]).toEqual({ token: token(), slugs: ['front-desk'], ...(preserved.models === undefined ? {} : { models: preserved.models }) });
    expect(await kept.load('qa-project', token())).toEqual(preserved);
    expect(JSON.parse(localStorage.getItem('lila.kept.v1')!)).toEqual({ project: H, entries: NOMBRES, objects: 1, token: expect.any(String) });
    // Names only: no byte of a kept entry reaches localStorage.
    expect(localStorage.getItem('lila.kept.v1')).not.toContain('kept note');
    expect(localStorage.getItem('lila.project.v1')).not.toContain('kept note');
  });

  it('after a reload, Save writes every kept entry and the original bytes of an unchanged object', async () => {
    const bytes = keptSix({ extra: { [ROLE]: ROLE_BYTES } });
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept, bytes);

    const Recargado = await recargar();
    const store = new Recargado(undefined, kept);
    await store.saveProject(store.restoreSession()!);
    const guardado = await ultimaDescarga();
    for (const nombre of KEPT) expect(sha(guardado[nombre]!), nombre).toBe(sha(fuente[nombre]!));
    expect(new TextDecoder().decode(guardado[ROLE])).toBe(ROLE_BYTES);
  });

  it('KPI measurements (#959) and quality records (#1291): the first Save and the one after a reload write every file under records/ byte for byte, an excluded one included', async () => {
    const records: Record<string, string> = { [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION, 'records/kpi-observation/Bad.json': '{', 'records/review/r.json': '{}', ...QUALITY_FILES };
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept, await hotelWith(records));
    const escritos = async () => Object.fromEntries(Object.entries(await ultimaDescarga()).filter(([n]) => n.startsWith('records/')).map(([n, b]) => [n, new TextDecoder().decode(b)]));
    expect(await escritos()).toEqual(records);

    const Recargado = await recargar();
    const store = new Recargado(undefined, kept);
    const doc = store.restoreSession()!;
    expect(doc.measurements).toHaveLength(2);
    expect(doc.qualityRecords).toHaveLength(7);
    await store.saveProject({ ...doc, model: { ...doc.model, xml: doc.model.xml.replace('</bpmn:definitions>', '<!-- edited --></bpmn:definitions>') } });
    expect(await escritos()).toEqual(records);
  });

  it('a record created and saved is there after a reload, `constructor` deleted is not, and an excluded file stays (#1300)', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept, await hotelWith({ 'records/quality-audit/bad.json': '{', ...QUALITY_FILES }));
    const Recargado = await recargar();
    const store = new Recargado(undefined, kept);
    const { id, document } = createQualityRecord(store.restoreSession()!, 'quality-finding', { name: 'New', kind: 'observation' }, { today: '2027-01-05' });
    await store.saveProject(deleteQualityRecord(document, { type: 'quality-finding', id: 'constructor' }).document);
    const otraVez = new (await recargar())(undefined, kept);
    const doc = otraVez.restoreSession()!;
    expect(doc.qualityRecords!.map((r) => r.id)).toContain(id);
    expect(doc.qualityRecords!.map((r) => r.id)).not.toContain('constructor');
    expect(doc.problems!.map((p) => p.file)).toContain('records/quality-audit/bad.json');
    await otraVez.saveProject(doc);
    const escritos = Object.keys(await ultimaDescarga()).filter((n) => n.startsWith('records/quality'));
    expect(escritos.sort()).toEqual([...Object.keys(QUALITY_FILES).filter((n) => !n.endsWith('/constructor.json')), 'records/quality-audit/bad.json', `records/quality-finding/${id}.json`].sort());
  });

  it('the mirror holds 5,000 records; with no quota left the save stands, as today (#1300)', async () => {
    const records = Array.from({ length: 5000 }, (_, i) => ({ formatVersion: 1 as const, type: 'quality-finding' as const, id: `quality-finding-${String(i).padStart(12, '0')}`, name: `Finding ${i}`, state: 'open', kind: 'observation' }));
    const base = await hotelWith({ ...QUALITY_FILES });
    const store = new BrowserStore(undefined, new MemoryKeptStore());
    const doc = { ...decodeLila(base), qualityRecords: records };
    await store.saveProject(doc);
    expect(JSON.parse(localStorage.getItem('lila.project.v1')!).project.qualityRecords).toHaveLength(5000);

    localStorage.clear();
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const lleno = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    await expect(store.saveProject(doc)).resolves.toMatchObject({ id: doc.id });
    expect(aviso).toHaveBeenCalled();
    expect(Object.keys(await ultimaDescarga()).filter((n) => n.startsWith('records/quality-finding/'))).toHaveLength(5000);
    lleno.mockRestore();
    aviso.mockRestore();
  });

  it('a Save issued before the store answers waits for it', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    let soltar!: () => void;
    const espera = new Promise<void>((resolve) => { soltar = resolve; });
    const load = kept.load.bind(kept);
    const cargado = vi.fn();
    kept.load = async (id, t) => { await espera; const leido = await load(id, t); cargado(); return leido; };

    const Recargado = await recargar();
    const store = new Recargado(undefined, kept);
    const antes = descargas.length;
    const guardando = store.saveProject(store.restoreSession()!);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(descargas).toHaveLength(antes);
    soltar();
    await guardando;
    expect(cargado).toHaveBeenCalled();
    const guardado = await ultimaDescarga();
    for (const nombre of KEPT) expect(sha(guardado[nombre]!), nombre).toBe(sha(fuente[nombre]!));
  });

  it('a store that never answers does not hang Save, and that Save leaves the records and kept.v1 for a later reload (QA N2)', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    const registro = localStorage.getItem('lila.kept.v1');
    const load = kept.load.bind(kept);
    kept.load = () => new Promise(() => undefined);
    const Recargado = await recargar();
    // Real timers: the 2 s timer starts only after the id is hashed.
    const store1 = new Recargado(undefined, kept);
    const inicio = Date.now();
    await store1.saveProject(store1.restoreSession()!);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(1900);
    // What #819 lists: everything kept.v1 named, since nothing came back.
    expect(await (await import('../project')).conservadasListas('qa-project')).toEqual({ entries: NOMBRES, objects: 1 });
    expect(Object.keys(await ultimaDescarga()).filter((n) => (KEPT as readonly string[]).includes(n))).toEqual([]);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(localStorage.getItem('lila.kept.v1')).toBe(registro);
    expect(await load('qa-project', token())).toEqual(decodeLilaArchive(SIX).preserved);

    // The store answers again on the next reload: that Save has everything.
    kept.load = load;
    const store = new (await recargar())(undefined, kept);
    await store.saveProject(store.restoreSession()!);
    for (const nombre of KEPT) expect(sha((await ultimaDescarga())[nombre]!), nombre).toBe(sha(fuente[nombre]!));
  }, 10_000);

  it('IndexedDB unavailable: the open warns as today in both languages, the same session still saves them, kept.v1 is written with the mirror', async () => {
    // The attachment by its name and its document's, the rest by entry name.
    const nombres = Object.keys(decodeLilaArchive(SIX).preserved.entries).map((n) => (n === ATTACHMENT ? '"Check-in form.pdf" ("Check-in form")' : n)).join(', ');
    const previa = getPreferencia();
    try {
      for (const [idioma, S] of [['en', en], ['es', es]] as const) {
        setLocale(idioma);
        const store = new BrowserStore(undefined, new MemoryKeptStore(false));
        const doc = await store.openHandle(archivo(SIX));
        expect(tomarAvisoRecuperacion(decodeLila(SIX))).toBe(S.app.avisoEntradasSinRecuperacion(nombres));
        await store.saveProject(doc);
        const guardado = await ultimaDescarga();
        for (const nombre of KEPT) expect(sha(guardado[nombre]!), nombre).toBe(sha(fuente[nombre]!));
        expect(JSON.parse(localStorage.getItem('lila.kept.v1')!)).toEqual({ project: H, entries: NOMBRES, objects: 1, token: expect.any(String) });
      }
    } finally {
      setLocale(previa);
    }
    // After a reload there is nothing to read them back from: that Save lacks them (#819 asks first).
    const Recargado = await recargar();
    const store = new Recargado(undefined, new MemoryKeptStore(false));
    // kept.v1 names what the restored project should have: #819's list, before and after that Save.
    expect(await store.missingKeptEntries('qa-project')).toEqual({ entries: NOMBRES, objects: 1 });
    await store.saveProject(store.restoreSession()!);
    expect(Object.keys(await ultimaDescarga()).filter((n) => (KEPT as readonly string[]).includes(n))).toEqual([]);
    expect(JSON.parse(localStorage.getItem('lila.kept.v1')!)).toEqual({ project: H, entries: NOMBRES, objects: 1, token: expect.any(String) });
  });

  it('the byte store and kept.v1 follow the mirror: the restored project always finds its kept entries', async () => {
    const DOC_B = { version: 1 as const, id: 'b', name: 'B', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    const NOTA_B = new TextEncoder().encode('b');
    const otro = encodeLila(DOC_B, { entries: { 'notes.md': NOTA_B }, objects: {}, slugs: [] });
    const HB = sha('b');
    const kept = new MemoryKeptStore();
    const asentar = () => new Promise((resolve) => { setTimeout(resolve, 100); });
    /** Reload, then check the invariant: the restored project's entries are in the store and kept.v1 names exactly them. */
    async function recargarYComprobar(id: string): Promise<InstanceType<typeof BrowserStore>> {
      await asentar();
      const store = new (await recargar())(undefined, kept);
      const restaurado = store.restoreSession()!;
      expect(restaurado.id).toBe(id);
      const leido = (await kept.load(id, token()))!;
      expect(leido).not.toBeNull();
      // The store holds the mirrored project alone, and kept.v1 names exactly what it holds.
      expect(new Set(kept.keys().map((k) => k[0]))).toEqual(new Set([sha(id)]));
      expect(JSON.parse(localStorage.getItem('lila.kept.v1')!)).toEqual({ project: sha(id), entries: Object.keys(leido.entries).sort(), objects: Object.keys(leido.objects).length, token: expect.any(String) });
      expect(await (await import('../project')).conservadasListas(id)).toEqual({ entries: [], objects: 0 });
      return store;
    }

    // Open A, Save, open B without saving, reload: A comes back with its entries.
    let store = new BrowserStore(undefined, kept);
    await store.saveProject(await store.openHandle(archivo(SIX)));
    await store.openHandle(archivo(otro, 'B.lila'));
    store = await recargarYComprobar('qa-project');
    expect(await kept.load('qa-project', token())).toEqual(decodeLilaArchive(SIX).preserved);
    await store.saveProject(store.restoreSession()!);
    for (const nombre of KEPT) expect(sha((await ultimaDescarga())[nombre]!), nombre).toBe(sha(fuente[nombre]!));

    // An open that did not take (undoOpen), and a gallery example (forget) never saved: still A.
    await store.openHandle(archivo(otro, 'B.lila'));
    store.undoOpen();
    store.forget();
    store = await recargarYComprobar('qa-project');

    // Open B, Save, reload: B with its entries, and A's records are gone.
    await store.saveProject(await store.openHandle(archivo(otro, 'B.lila')));
    store = await recargarYComprobar('b');
    expect(new Set(kept.keys().map((k) => k[0]))).toEqual(new Set([HB]));
    expect([...(await kept.load('b', token()))!.entries['notes.md']!]).toEqual([...NOTA_B]);
    expect(kept.keys().some((k) => k[0] === H)).toBe(false);
  });

  it('QA M1: opening another copy of the mirrored project (same id) and not saving it leaves the mirrored one\'s entries', async () => {
    const copia = keptSix({ extra: {} });
    const otra = unzipSync(copia);
    for (const nombre of KEPT) delete otra[nombre];
    otra['notes.md'] = new TextEncoder().encode('OLDER note');
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    const store = new BrowserStore(undefined, kept);
    await store.openHandle(archivo(zipSync(otra), 'Copy.lila'));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    const recargado = new (await recargar())(undefined, kept);
    await recargado.saveProject(recargado.restoreSession()!);
    const guardado = await ultimaDescarga();
    for (const nombre of KEPT) expect(sha(guardado[nombre]!), nombre).toBe(sha(fuente[nombre]!));
  });

  it('QA M3: a store write that never committed leaves an older copy\'s records; a reload takes nothing from them and lists everything as missing', async () => {
    const otra = unzipSync(SIX);
    for (const nombre of KEPT) delete otra[nombre];
    otra['notes.md'] = new TextEncoder().encode('NEW note');
    otra['video.bin'] = new Uint8Array(64);
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    const tokenA = token();
    // From now on every store write fails (a quota abort, or a tab gone before the commit).
    const save = kept.save.bind(kept);
    kept.save = async () => 'failed';
    const store = new BrowserStore(undefined, kept);
    const a2 = await store.openHandle(archivo(zipSync(otra), 'Copy.lila'));
    await store.saveProject(a2);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(token()).not.toBe(tokenA);
    expect(JSON.parse(localStorage.getItem('lila.kept.v1')!)).toMatchObject({ project: H, entries: ['notes.md', 'video.bin'], objects: 1 });
    // Same session: memory has everything, Saves keep working.
    await store.saveProject(a2);
    expect(new TextDecoder().decode((await ultimaDescarga())['notes.md'])).toBe('NEW note');

    const registro = localStorage.getItem('lila.kept.v1');
    const recargado = new (await recargar())(undefined, kept);
    expect(await recargado.missingKeptEntries('qa-project')).toEqual({ entries: ['notes.md', 'video.bin'], objects: 1 });
    await recargado.saveProject(recargado.restoreSession()!);
    const guardado = await ultimaDescarga();
    // Nothing of A's copy: not its notes.md, not its PDF or map.
    for (const nombre of [...KEPT, 'video.bin']) expect(guardado[nombre], nombre).toBeUndefined();
    // The guard: the store and kept.v1 stay as they were.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(localStorage.getItem('lila.kept.v1')).toBe(registro);
    expect(await kept.load('qa-project', tokenA)).toEqual(decodeLilaArchive(SIX).preserved);

    // #819's "save without them": the next Save makes the store and kept.v1 follow memory again.
    kept.save = save;
    recargado.acceptMissingKeptEntries('qa-project');
    await expect(recargado.missingKeptEntries('qa-project')).resolves.toEqual({ entries: [], objects: 0 });
    await recargado.saveProject(recargado.restoreSession()!);
    // Memory holds nothing kept for it: the store is emptied and kept.v1 removed.
    await vi.waitFor(() => expect(kept.keys()).toEqual([]));
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();
  });

  it('#819: after a reload that brought nothing back, «Save without them» writes the three document entries, clears kept.v1, and the next Save is not asked about', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    kept.load = async () => null;
    const store = new (await recargar())(undefined, kept);
    // What the dialog lists; the six-entry fixture keeps one (canonical) object's bytes.
    expect(await store.missingKeptEntries('qa-project')).toEqual({ entries: NOMBRES, objects: 1 });
    store.acceptMissingKeptEntries('qa-project');
    const antes = descargas.length;
    await store.saveProject(store.restoreSession()!);
    expect(descargas).toHaveLength(antes + 1);
    expect(Object.keys(await ultimaDescarga()).sort()).toEqual(['catalog/document/document-x9d2k7m4q1wa.json', 'lila-project.json', 'processes/front-desk/model.bpmn']);
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();
    await vi.waitFor(() => expect(kept.keys()).toEqual([]));
    expect(await store.missingKeptEntries('qa-project')).toEqual({ entries: [], objects: 0 });
    // A reload now has nothing to bring back: nothing to ask about either.
    const otra = new (await recargar())(undefined, kept);
    expect(await otra.missingKeptEntries('qa-project')).toEqual({ entries: [], objects: 0 });
  });

  it('#819: a different project opened after the reload has nothing missing', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    kept.load = async () => null;
    const store = new (await recargar())(undefined, kept);
    const otro = unzipSync(SIX);
    const manifiesto = JSON.parse(new TextDecoder().decode(otro['lila-project.json'])) as { id: string };
    otro['lila-project.json'] = new TextEncoder().encode(JSON.stringify({ ...manifiesto, id: 'other-project' }));
    const doc = await store.openHandle(archivo(zipSync(otro), 'Other.lila'));
    expect(doc.id).toBe('other-project');
    expect(await store.missingKeptEntries('other-project')).toEqual({ entries: [], objects: 0 });
  });

  it('QA M5: without crypto.randomUUID (not a secure context) Save reports no error and kept.v1 still carries a token', async () => {
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new TypeError('crypto.randomUUID is not a function'); });
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    const doc = await store.openHandle(archivo(SIX));
    await expect(store.saveProject(doc)).resolves.not.toBeNull();
    expect(token()).toMatch(/^[0-9a-f]{32}$/);
    await vi.waitFor(() => expect(kept.keys()).toHaveLength(5));
    expect(await kept.load('qa-project', token())).not.toBeNull();
  });

  it('QA N1: accepting before the reload has read the store changes nothing; the next Save still carries every entry', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    const Recargado = await recargar();
    const store = new Recargado(undefined, kept);
    store.acceptMissingKeptEntries('qa-project');
    await store.saveProject(store.restoreSession()!);
    const guardado = await ultimaDescarga();
    for (const nombre of KEPT) expect(sha(guardado[nombre]!), nombre).toBe(sha(fuente[nombre]!));
    expect(kept.keys()).toHaveLength(5);
    expect(localStorage.getItem('lila.kept.v1')).not.toBeNull();
  });

  it('QA M4: a .lila that keeps something warns when the database cannot be opened or does not answer', async () => {
    // The attachment by its name and its document's, the rest by entry name.
    const nombres = Object.keys(decodeLilaArchive(SIX).preserved.entries).map((n) => (n === ATTACHMENT ? '"Check-in form.pdf" ("Check-in form")' : n)).join(', ');
    const falla = new MemoryKeptStore();
    falla.ready = async () => false;
    await new BrowserStore(undefined, falla).openHandle(archivo(SIX));
    expect([en.app.avisoEntradasSinRecuperacion(nombres), es.app.avisoEntradasSinRecuperacion(nombres)]).toContain(tomarAvisoRecuperacion(decodeLila(SIX)));

    const colgada = new MemoryKeptStore();
    colgada.ready = () => new Promise(() => undefined);
    const inicio = Date.now();
    await new BrowserStore(undefined, colgada).openHandle(archivo(SIX));
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(1900);
    expect([en.app.avisoEntradasSinRecuperacion(nombres), es.app.avisoEntradasSinRecuperacion(nombres)]).toContain(tomarAvisoRecuperacion(decodeLila(SIX)));

    // A project with nothing kept does not open the database at all.
    const sinNada = new MemoryKeptStore();
    const ready = vi.spyOn(sinNada, 'ready');
    const doc: ProjectDocument = { version: 1, id: 'legacy', name: 'Legacy', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    await new BrowserStore(undefined, sinNada).openHandle(archivo(JSON.stringify(doc), 'Legacy.lila.json'));
    expect(ready).not.toHaveBeenCalled();
  }, 10_000);

  it('the restored project is read back on its first Save, not when the store is built (the viewer builds one too)', async () => {
    const kept = new MemoryKeptStore();
    await abrirYGuardar(kept);
    const load = vi.spyOn(kept, 'load');
    const ready = vi.spyOn(kept, 'ready');
    const recargado = new (await recargar())(undefined, kept);
    expect(recargado.restoreSession()?.id).toBe('qa-project');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(load).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    await recargado.saveProject(recargado.restoreSession()!);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('saving a project with nothing kept clears the store only if something may be in it', async () => {
    const doc: ProjectDocument = { version: 1, id: 'legacy', name: 'Legacy', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    const kept = new MemoryKeptStore();
    const clear = vi.spyOn(kept, 'clear');
    const store = new BrowserStore(undefined, kept);
    await store.saveProject(doc);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(clear).not.toHaveBeenCalled();
    await store.saveProject(await store.openHandle(archivo(SIX)));
    await store.saveProject(doc);
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    expect(kept.keys()).toEqual([]);
  });

  it('QA M2: two tabs saving one after the other — the last writer\'s entries are the ones kept', async () => {
    const DOC_B = { version: 1 as const, id: 'b', name: 'B', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    const otro = encodeLila(DOC_B, { entries: { 'notes.md': new TextEncoder().encode('b') }, objects: {}, slugs: [] });
    const kept = new MemoryKeptStore();
    const asentar = () => new Promise((resolve) => { setTimeout(resolve, 50); });
    const uno = new BrowserStore(undefined, kept);
    const dos = new BrowserStore(undefined, kept);
    const a = await uno.openHandle(archivo(SIX));
    await uno.saveProject(a);
    await asentar();
    await dos.saveProject(await dos.openHandle(archivo(otro, 'B.lila')));
    await asentar();
    await uno.saveProject(a);
    await asentar();
    expect(new Set(kept.keys().map((k) => k[0]))).toEqual(new Set([H]));
    expect(await kept.load('qa-project', token())).toEqual(decodeLilaArchive(SIX).preserved);
    const recargado = new (await recargar())(undefined, kept);
    await recargado.saveProject(recargado.restoreSession()!);
    for (const nombre of KEPT) expect(sha((await ultimaDescarga())[nombre]!), nombre).toBe(sha(fuente[nombre]!));
  });

  it('a project with nothing kept (a .lila.json, a gallery example) stores nothing, clears the others once saved, and saves the same bytes as before', async () => {
    const doc: ProjectDocument = { version: 1, id: 'legacy', name: 'Legacy', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    const kept = new MemoryKeptStore();
    const store = new BrowserStore(undefined, kept);
    await store.saveProject(await store.openHandle(archivo(SIX)));
    await vi.waitFor(() => expect(kept.keys()).toHaveLength(5));
    await store.openHandle(archivo(JSON.stringify(doc), 'Legacy.lila.json'));
    await store.saveProject(doc);
    expect(new Uint8Array(await descargas.at(-1)!.arrayBuffer())).toEqual(encodeLila(doc));
    // Saved, the legacy project is the mirror's: nothing kept, so nothing stored and no kept.v1.
    await vi.waitFor(() => expect(kept.keys()).toEqual([]));
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();

    await store.saveProject(await store.openHandle(archivo(SIX)));
    await vi.waitFor(() => expect(kept.keys()).toHaveLength(5));
    store.forget();
    const ejemplo = { ...doc, id: 'ejemplo', name: 'Ejemplo' };
    await store.saveProject(ejemplo);
    expect(new Uint8Array(await descargas.at(-1)!.arrayBuffer())).toEqual(encodeLila(ejemplo));
    await vi.waitFor(() => expect(kept.keys()).toEqual([]));
    expect(localStorage.getItem('lila.kept.v1')).toBeNull();
  });
});

describe('saved versions (#1233)', () => {
  const sha = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
  /** The part of the fixture this suite reads: importing its types would break the type check. */
  const [fixture] = Object.values(import.meta.glob<{ versionsHotel: () => Promise<{ files: Record<string, string> }>; versionsHotelLila: () => Promise<Uint8Array<ArrayBuffer>> }>(
    '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
  ));
  const de = (id: string) => `records/process-version/${id}/model.bpmn`;

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** A `.lila` open for writing: what was written ends up in `escrito`. */
  async function abierto(kept = new MemoryKeptStore()) {
    const contenido = await (await fixture!()).versionsHotelLila();
    const h = {
      name: 'Hotel.lila', mtime: 1_000, escrito: [] as Uint8Array[],
      getFile: async () => new File([contenido], 'Hotel.lila', { lastModified: h.mtime }),
      queryPermission: async (): Promise<PermissionState> => 'granted',
      createWritable: async () => ({ write: async (datos: BlobPart) => { h.escrito.push(datos as Uint8Array); }, close: async () => { h.mtime += 1_000; }, abort: async () => {} }),
    };
    vi.stubGlobal('showSaveFilePicker', async () => h);
    const store = new BrowserStore(undefined, kept);
    const doc = await store.openHandle(h as unknown as ManejadorArchivo);
    return { store, doc, h, kept, escrito: () => unzipSync(h.escrito.at(-1)!) };
  }
  /** `doc` with a new version `id` whose texts are not written yet. */
  function conNueva(doc: ProjectDocument, id = 'version-new000000000'): ProjectDocument {
    const model = 'new model';
    const card = { ...doc.versions!.find((v) => v.id === 'constructor')!, id, files: [{ name: 'model.bpmn', size: model.length, sha256: sha(model) }] };
    return { ...doc, versions: [...doc.versions!, card], versionContents: { [id]: { model, scenarios: {} } } };
  }
  const sinEsa = (doc: ProjectDocument, id: string): ProjectDocument => ({ ...doc, versions: doc.versions!.filter((v) => v.id !== id) });

  it('readVersionFile gives the bytes of the file that was opened, null for what it does not have', async () => {
    const { store, doc } = await abierto();
    const { files } = await (await fixture!()).versionsHotel();
    expect(new TextDecoder().decode((await store.readVersionFile(doc.id, 'constructor', 'model.bpmn'))!)).toBe(files[de('constructor')]);
    expect(await store.readVersionFile(doc.id, 'toString', 'model.bpmn')).toBeNull();
    expect(await store.readVersionFile(doc.id, 'constructor', 'constructor')).toBeNull();
    expect(await store.readVersionFile('another', 'constructor', 'model.bpmn')).toBeNull();
  });

  it('an older copy of the project that did not open leaves the frozen files of this one', async () => {
    const { store, doc, h, escrito } = await abierto();
    const { files } = await (await fixture!()).versionsHotel();
    const vieja = zipSync(Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await (await h.getFile()).arrayBuffer()))).filter(([n]) => !n.includes('/constructor'))));
    await store.openHandle({ ...h, getFile: async () => new File([vieja as BlobPart], 'Older.lila') } as unknown as ManejadorArchivo);
    store.undoOpen();
    await store.saveProject(doc);
    expect(new TextDecoder().decode(escrito()[de('constructor')])).toBe(files[de('constructor')]);
  });

  it('a new version is written, read back and left out of the returned document and the mirror; a deleted one leaves with the save', async () => {
    const { store, doc, h, kept, escrito } = await abierto();
    const guardado = await store.saveProject(conNueva(doc));
    expect(guardado!.versionContents).toBeUndefined();
    expect(new TextDecoder().decode(escrito()[de('version-new000000000')])).toBe('new model');
    expect(localStorage.getItem('lila.project.v1')).not.toContain('new model');
    expect(new TextDecoder().decode((await store.readVersionFile(doc.id, 'version-new000000000', 'model.bpmn'))!)).toBe('new model');
    await vi.waitFor(() => expect(kept.keys().some((k) => k[2] === de('version-new000000000'))).toBe(true));
    // The next save writes it again from what memory keeps.
    await store.saveProject(guardado!);
    expect(escrito()[de('version-new000000000')]).toBeDefined();

    // «Save as» closed: nothing is written, nothing leaves memory or the byte store.
    vi.stubGlobal('showSaveFilePicker', async () => { throw new DOMException('closed', 'AbortError'); });
    expect(await store.saveProject(sinEsa(guardado!, 'constructor'), { saveAs: true })).toBeNull();
    expect(await store.readVersionFile(doc.id, 'constructor', 'model.bpmn')).not.toBeNull();
    expect(kept.keys().some((k) => k[2] === de('constructor'))).toBe(true);
    await store.saveProject(sinEsa(guardado!, 'constructor'));
    expect(escrito()[de('constructor')]).toBeUndefined();
    expect(await store.readVersionFile(doc.id, 'constructor', 'model.bpmn')).toBeNull();
    await vi.waitFor(() => expect(kept.keys().some((k) => k[2].includes('/constructor'))).toBe(false));
  });

  it('a reload reads the frozen files back from the byte store; without one they are not there', async () => {
    for (const disponible of [true, false]) {
      localStorage.clear();
      const { store, doc, kept } = await abierto(new MemoryKeptStore(disponible));
      await store.saveProject(doc);
      if (disponible) await vi.waitFor(() => expect(kept.keys().length).toBeGreaterThan(0));
      vi.resetModules();
      const { BrowserStore: Recargado } = await import('./BrowserStore');
      const otro = new Recargado(undefined, kept);
      expect(otro.restoreSession()!.versions).toHaveLength(4);
      expect(await otro.readVersionFile(doc.id, 'constructor', 'model.bpmn') !== null).toBe(disponible);
    }
  });

  it('a file another program changed is not overwritten, and reopening it brings its versions', async () => {
    const { store, doc, h } = await abierto();
    h.mtime += 5_000;
    await expect(store.saveProject(conNueva(doc))).rejects.toThrow(en.almacen.errorCambioExternoWeb('Hotel.lila'));
    expect(h.escrito).toHaveLength(0);
    expect((await store.openHandle(h as unknown as ManejadorArchivo)).versions).toHaveLength(4);
  });
});
