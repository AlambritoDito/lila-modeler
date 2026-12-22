/**
 * The synthetic "Hotel pools" repository of #96: `hotel.ts` with two scenarios on Check-in (TO-BE
 * extends AS-IS and adds a receptionist) and, on the roles, links to their resource pools. One
 * link names a pool no scenario has, one a key of `Object.prototype`, one a missing process.
 */
import type { CatalogObject, ProjectDocument } from '../../../src/project/index.js';
import { AUDITOR, BILLING_CLERK, HOTEL_CATALOG, hotelRepository, RECEPTIONIST, SHIFT_SUPERVISOR } from './hotel.js';

export const CHECK_IN = 'process-h1chk1n0a2b3';
export const MISSING_PROCESS = 'process-h9n0n3x1st00';

export const AS_IS = {
  version: 1,
  name: 'AS-IS',
  model: 'model.bpmn',
  run: { start: '2026-09-07T08:00:00Z', duration: 28800, warmup: 0, replications: 3, seed: 7, baseTimeUnit: 's' },
  resources: {
    receptionist: { name: 'Receptionists', capacity: 2, costPerHour: 18 },
    cashier: { name: 'Cashier desk', capacity: 1, costPerHour: 20 },
  },
  elements: {
    Start_1: { interTriggerTimer: { type: 'exponential', mean: 300 } },
    Task_Greet: { processingTime: { type: 'triangular', min: 60, mode: 90, max: 180 }, resources: [{ ref: 'receptionist' }] },
    Task_Verify: { processingTime: { type: 'triangular', min: 120, mode: 180, max: 400 }, resources: [{ ref: 'receptionist' }] },
    Task_Payment: { processingTime: { type: 'triangular', min: 60, mode: 120, max: 240 }, resources: [{ ref: 'cashier' }] },
    Call_Bill: { processingTime: { type: 'constant', value: 30 } },
  },
};

export const TO_BE = {
  version: 1,
  name: 'TO-BE',
  extends: 'as-is.scenario.json',
  resources: { receptionist: { name: 'Receptionists', capacity: 3, costPerHour: 18 } },
};

const POOL_LINKS: ReadonlyMap<string, readonly { process: string; pool: string }[]> = new Map([
  [RECEPTIONIST, [{ process: CHECK_IN, pool: 'receptionist' }]],
  [BILLING_CLERK, [{ process: CHECK_IN, pool: 'cashier' }, { process: CHECK_IN, pool: 'constructor' }]],
  [SHIFT_SUPERVISOR, [{ process: CHECK_IN, pool: 'supervisor' }]],
  [AUDITOR, [{ process: MISSING_PROCESS, pool: 'auditor' }]],
]);

/** The Hotel catalog with the links on its roles. */
export const HOTEL_POOLS_CATALOG: readonly CatalogObject[] = HOTEL_CATALOG.map((object) => {
  const poolLinks = POOL_LINKS.get(object.id);
  return poolLinks === undefined ? object : { ...object, poolLinks };
});

export function hotelPoolsRepository(catalog: readonly CatalogObject[] = HOTEL_POOLS_CATALOG): ProjectDocument {
  return {
    ...hotelRepository(catalog),
    scenarios: { 'as-is.scenario.json': AS_IS, 'to-be.scenario.json': TO_BE },
    scenarioRevisions: { 'as-is.scenario.json': 1, 'to-be.scenario.json': 1 },
  };
}
