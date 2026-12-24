/** #1095: what moving scenarios and runs out of `App.tsx` made callable without React. */
import { describe, expect, it, vi } from 'vitest';
import { accionesDeSimulacion, escenarioResuelto, etiquetaEscenario, semillaEscenario } from './useSimulacion';

const escenarios = {
  'base.scenario.json': { name: 'Base', run: { seed: 7 } },
  'hijo.scenario.json': { extends: 'base.scenario.json' },
  'roto.scenario.json': { extends: 'no-existe.scenario.json' },
};

describe('the scenario helpers', () => {
  it('labels by name, or by file name without one', () => {
    expect(etiquetaEscenario('base.scenario.json', escenarios)).toBe('Base');
    expect(etiquetaEscenario('hijo.scenario.json', escenarios)).toBe('hijo.scenario.json');
  });

  it('resolves `extends`, and keeps the delta with its error when the chain is broken', () => {
    expect(escenarioResuelto('hijo.scenario.json', escenarios)).toMatchObject({ error: null, resuelto: { run: { seed: 7 } } });
    const roto = escenarioResuelto('roto.scenario.json', escenarios);
    expect(roto.error).toContain('no-existe.scenario.json');
    expect(roto.resuelto).toBe(escenarios['roto.scenario.json']);
    expect(semillaEscenario('hijo.scenario.json', escenarios)).toBe('7');
  });
});

describe('cancelarCorrida', () => {
  it('aborts the run in flight and leaves a comparison side waiting for Retry', () => {
    const control = new AbortController();
    const simulacion = {
      enVuelo: { current: control as AbortController | null },
      ladoEnVuelo: { current: 'b' as string | null },
      intentosComparar: { current: new Set(['b@1:0', 'a@1:0']) },
      setPausaComparar: vi.fn(),
      setSim: vi.fn(),
    };
    const { cancelarCorrida } = accionesDeSimulacion(
      simulacion as unknown as Parameters<typeof accionesDeSimulacion>[0],
      {} as Parameters<typeof accionesDeSimulacion>[1],
    );
    cancelarCorrida();
    expect(control.signal.aborted).toBe(true);
    expect(simulacion.enVuelo.current).toBeNull();
    expect([...simulacion.intentosComparar.current]).toEqual(['a@1:0']);
    expect(simulacion.setPausaComparar).toHaveBeenCalledWith('b');
    expect(simulacion.setSim).toHaveBeenCalledWith({ tipo: 'inactivo' });
  });
});
