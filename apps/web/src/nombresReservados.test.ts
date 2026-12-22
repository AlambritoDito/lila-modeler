/** #802: pools and calendars named like `Object.prototype` members, in the web's models. */
import { describe, expect, it, vi } from 'vitest';
import type { ProcessIR } from '@lila-modeler/engine';
import type { ResolvedScenario } from '@lila-modeler/engine/schema';
import type { CompareEntry } from '@lila-modeler/engine/xlsx-report';
import { nombresDeRecursos } from './CompareView';
import { renombrarCalendario, type Contexto } from './escenarioModelo';
import { motivoRenombrar, renombrarRecurso } from './recursosModelo';
import { buildReplay } from './replay/replayModel';

const NOMBRES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty'];
const horario = { intervals: [] };

describe.each(NOMBRES)('`%s` is an ordinary name', (nombre) => {
  it('renames a calendar and a pool to it, also with a derived scenario', () => {
    const delta = { calendars: { dia: horario }, resources: { caja: { capacity: 1, calendar: 'dia' } } };
    const calendario = renombrarCalendario(delta, delta, null, 'dia', nombre);
    expect(Object.keys(calendario['calendars'] as object)).toEqual([nombre]);
    expect((calendario['resources'] as { caja: { calendar: string } }).caja.calendar).toBe(nombre);

    const editarVarios = vi.fn();
    const ctx = { resuelto: delta, delta, padre: {}, problemas: new Map(), editarVarios, editar: vi.fn(), quitar: vi.fn(),
      archivo: 'a.scenario.json', escenarios: { 'a.scenario.json': delta, 'b.scenario.json': { extends: 'a.scenario.json' } } } as unknown as Contexto;
    expect(motivoRenombrar(ctx, 'caja', nombre)).toBeNull();
    renombrarRecurso(ctx, 'caja', nombre);
    expect(Object.keys(editarVarios.mock.calls[0]![0][0].valor as object)).toEqual([nombre]);
  });

  it('is named in Compare and kept by the replay', () => {
    const scenario = { resources: { [nombre]: { name: 'Cashier', capacity: 2 } }, run: { replications: 1 } } as unknown as ResolvedScenario;
    expect(nombresDeRecursos([{ scenario } as CompareEntry, { scenario } as CompareEntry])[nombre]).toBe('Cashier');
    const row = { replication: 0, activityInstanceId: 'i', elementId: 'T', status: 'completed', caseId: 'c', enabledAt: 0, startedAt: 0, endedAt: 1, resourceId: nombre, resourceQuantity: 1 };
    const ir = { nodes: {}, flows: {} } as unknown as ProcessIR;
    expect(buildReplay([row as never], ir, scenario).pools).toEqual({ [nombre]: 2 });
  });
});

it('`__proto__` is refused, never written', () => {
  const delta = { calendars: { dia: horario }, resources: { caja: { capacity: 1 } } };
  expect(renombrarCalendario(delta, delta, null, 'dia', '__proto__')).toBe(delta);
  const editarVarios = vi.fn();
  const ctx = { resuelto: delta, delta, problemas: new Map(), editarVarios } as unknown as Contexto;
  expect(motivoRenombrar(ctx, 'caja', '__proto__')).toBe('reservada');
  renombrarRecurso(ctx, 'caja', '__proto__');
  expect(editarVarios).not.toHaveBeenCalled();
});
