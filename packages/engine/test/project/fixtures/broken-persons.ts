/** A repository whose broken files quote a person's id in the reason, whole and cut (#1061). */
import { hotelWith, TIME_ENTRY } from './measurements-hotel.js';

export const PERSON = 'person-h2b3nc4rt3r5';
/** Short enough for `JSON.parse` to quote the whole text. */
export const SHORT = 'person-zq7';
/** What `JSON.parse` quotes of an id that its window cuts. */
export const CUT = 'rt3r5",x';
export const LEAK = /person-h|h2b3|rt3r5|zq7/;

export const brokenHotel = (): Promise<Uint8Array> =>
  hotelWith({
    [TIME_ENTRY]: `["${PERSON}",x]`,
    [`catalog/person/${PERSON}.json`]: `["${SHORT}",x]`,
    'catalog/role/role-broken.json': `{"name":"a longer text before","owner":"${PERSON}",x}`,
    'maps/broken.json': `[x,"${PERSON}"]`,
    'processes/check-in/broken.scenario.json': `{"name":"a longer text before","owner":"${PERSON}",x}`,
    'processes/check-in/runs/broken.result.json': `["${SHORT}",x]`,
    'processes/billing/model.bpmn': `<a></${PERSON}>`,
  });
