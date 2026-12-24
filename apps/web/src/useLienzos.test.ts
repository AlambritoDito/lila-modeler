/** #1094: what moving the modeler out of `App.tsx` made callable without React. */
import { expect, it, vi } from 'vitest';
import { canvasLoadHandlers, createCanvasRegistry, serviciosDe } from './useLienzos';
import type { Modelador } from './Modeler';
import type { MapCanvasHandle } from './mapa/MapCanvas';

it('holds one canvas of each kind, the last one set, and neither creates nor destroys it', () => {
  const registry = createCanvasRegistry();
  expect([registry.get('process'), registry.get('map')]).toEqual([null, null]);
  const modelador = {} as Modelador;
  const map = {} as MapCanvasHandle;
  registry.set('process', modelador);
  registry.set('map', map);
  expect(registry.get('process')).toBe(modelador);
  expect(registry.get('map')).toBe(map);
  registry.set('map', null);
  expect(registry.get('map')).toBeNull();
  expect(registry.get('process')).toBe(modelador);
  expect(createCanvasRegistry().get('process')).toBeNull();
});

it('gives no services while the canvas has no diagram', () => {
  expect(serviciosDe(null)).toBeNull();
  expect(serviciosDe({ get servicios(): never { throw new Error('no BPMN'); } } as unknown as Modelador)).toBeNull();
});

it('a change and a load move the counters at once and drop the run', () => {
  const revisionRef = { current: 3 };
  const cargaRef = { current: 0 };
  const de = {
    revisionRef, cargaRef, setRevision: vi.fn(), setCarga: vi.fn(), setReparseando: vi.fn(), setEjecutarPendiente: vi.fn(),
    setCorrida: vi.fn(), cancelarCorrida: vi.fn(),
  };
  const { alCambiarModelo, anunciarCarga } = canvasLoadHandlers(de);
  alCambiarModelo();
  expect(revisionRef.current).toBe(4);
  expect(de.setRevision).toHaveBeenLastCalledWith(4);
  expect(de.setReparseando).toHaveBeenLastCalledWith(true);
  expect(de.setCorrida).toHaveBeenLastCalledWith(null);
  anunciarCarga({ id: 'P', name: 'model.bpmn', xml: '', revision: 9 });
  expect([cargaRef.current, revisionRef.current]).toEqual([1, 9]);
  expect(de.setCarga).toHaveBeenLastCalledWith(1);
  expect(de.setEjecutarPendiente).toHaveBeenLastCalledWith(false);
  expect(de.cancelarCorrida).toHaveBeenCalledTimes(2);
});
