/**
 * The KPI Hotel (#958) with measurement files (#959, RM-05 § 2): the three measurements of
 * «Check-in time», a hand-formatted file of the KPI whose id is `constructor`, and every excluded
 * file of RM-05 § 9.1 with its text.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { CHECK_IN_TIME, GUEST_SATISFACTION, kpiHotelLila } from './kpi-hotel.js';

export const CHECK_IN = 'process-h1chk1n0a2b3';
export const TIME_ENTRY = `records/kpi-observation/${CHECK_IN_TIME}.json`;
export const SATISFACTION_ENTRY = `records/kpi-observation/${GUEST_SATISFACTION}.json`;

/** The example of RM-05 § 2.5: canonical. */
export const TIME = `{
  "formatVersion": 1,
  "type": "kpi-observation",
  "id": "${CHECK_IN_TIME}",
  "measurements": [
    {"date":"2026-10-31","value":5.2,"unit":"min","source":"observed","origin":"Front desk log"},
    {"date":"2026-11-30","value":4.6,"unit":"min","source":"observed","origin":"Front desk log"},
    {"process":"${CHECK_IN}","element":"Task_Verify","date":"2026-11-30","value":1.5,"unit":"min","source":"manual"}
  ]
}
`;

/** By hand: another order, other spaces, and fields this version does not know at both levels. */
export const SATISFACTION =
  '{"id":"constructor", "survey": {"by":"Front desk","n":[1,2]}, "type":"kpi-observation","formatVersion":1,\n' +
  ' "measurements":[ {"note":"card","value":91,"date":"2026-12-31","source":"manual"},\n  {"value":88,"date":"2025-12-31","source":"manual"} ]}';

/** The hotel's archive with `extra` entries added (a `null` one removed). */
export async function hotelWith(extra: Readonly<Record<string, string | Uint8Array | null>>): Promise<Uint8Array<ArrayBuffer>> {
  const entries = new Map<string, Uint8Array>(Object.entries(unzipSync(await kpiHotelLila())));
  for (const [name, bytes] of Object.entries(extra)) {
    if (bytes === null) entries.delete(name);
    else entries.set(name, typeof bytes === 'string' ? strToU8(bytes) : bytes);
  }
  return zipSync(Object.fromEntries(entries)) as Uint8Array<ArrayBuffer>;
}

export async function measuredHotel(): Promise<Uint8Array<ArrayBuffer>> {
  return hotelWith({ [TIME_ENTRY]: TIME, [SATISFACTION_ENTRY]: SATISFACTION });
}

export const textOf = (archive: Uint8Array, name: string): string | undefined => {
  const entries = unzipSync(archive);
  return Object.hasOwn(entries, name) ? strFromU8(entries[name]!) : undefined;
};

const one = (measurement: string, head = `"formatVersion":1,"type":"kpi-observation","id":"${CHECK_IN_TIME}"`): string => `{${head},"measurements":[${measurement}]}`;
const GOOD = '{"date":"2026-10-31","value":5.2,"source":"observed"}';
const NOT_LOADED = ' Not loaded; kept as is.';
/** `[what, entry, content, text of problems]`; a text ending in `…` only fixes its start. */
export const EXCLUDED: readonly (readonly [string, string, string | Uint8Array, string])[] = [
  ['not JSON', TIME_ENTRY, '{not json', '…'],
  ['git conflict marks', TIME_ENTRY, TIME.replace('    {"date":"2026-11-30"', '<<<<<<< HEAD\n    {"date":"2026-11-30"'), '…'],
  ['not UTF-8', TIME_ENTRY, Uint8Array.of(...strToU8(one(GOOD)).slice(0, -1), 0x22, 0xff, 0x22), '…'],
  ['bad file name', 'records/kpi-observation/Check-In.json', one(GOOD), `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).${NOT_LOADED}`],
  ['formatVersion 2', TIME_ENTRY, one(GOOD, `"formatVersion":2,"type":"kpi-observation","id":"${CHECK_IN_TIME}"`), `"formatVersion" 2 is not understood by this version.${NOT_LOADED}`],
  ['another type', TIME_ENTRY, one(GOOD, `"formatVersion":1,"type":"kpi","id":"${CHECK_IN_TIME}"`), `"type" is not valid.${NOT_LOADED}`],
  ['the id of another KPI', TIME_ENTRY, one(GOOD, '"formatVersion":1,"type":"kpi-observation","id":"constructor"'), `"id" is not valid.${NOT_LOADED}`],
  ['no list', TIME_ENTRY, `{"formatVersion":1,"type":"kpi-observation","id":"${CHECK_IN_TIME}"}`, `"measurements" is not valid.${NOT_LOADED}`],
  ['a value that is text', TIME_ENTRY, one(`${GOOD},{"date":"2026-11-30","value":"4.6","source":"observed"}`), `measurements[1]: "value" is not valid.${NOT_LOADED}`],
  ['a day that does not exist', TIME_ENTRY, one('{"date":"2026-02-30","value":1,"source":"manual"}'), `measurements[0]: "date" is not valid.${NOT_LOADED}`],
  ['a long origin', TIME_ENTRY, one(`{"date":"2026-02-28","value":1,"source":"manual","origin":"${'x'.repeat(201)}"}`), `measurements[0]: "origin" is not valid.${NOT_LOADED}`],
  ['an origin of two lines', TIME_ENTRY, one('{"date":"2026-02-28","value":1,"source":"manual","origin":"a\\nb"}'), `measurements[0]: "origin" is not valid.${NOT_LOADED}`],
  ['a simulated value', TIME_ENTRY, one('{"date":"2026-02-28","value":1,"source":"simulated"}'), `measurements[0]: "source" is not valid.${NOT_LOADED}`],
  ['an element without a process', TIME_ENTRY, one('{"element":"Task_Verify","date":"2026-02-28","value":1,"source":"manual"}'), `measurements[0]: "element" is not valid.${NOT_LOADED}`],
];
