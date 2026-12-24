/** The numbers of a delete confirmation (#1308, RM-10 § 5.3) over the quality Hotel. */
import type { ProjectDocument } from '@lila-modeler/engine/project';
import { describe, expect, it } from 'vitest';
import { CHECK_IN, qualityHotel, SAVED_VERSION } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { qualityDeleteLines } from './DeleteQuality';
import { withVersion } from './fixture';

const hotel = withVersion(qualityHotel(), SAVED_VERSION, CHECK_IN);
const off: ProjectDocument = { ...hotel, quality: { formatVersion: 1, enabled: false } };
const named = (n: number): string => (n === 1 ? 'Named by 1 quality record.' : `Named by ${n} quality records.`);

describe('the delete of a process and of a version', () => {
  it('check-in 1, and 3 with its versions; version 1.0 2; with the switch off the same', () => {
    for (const document of [hotel, off]) {
      expect(qualityDeleteLines(document, { process: CHECK_IN }, 'en')).toEqual([named(1)]);
      expect(qualityDeleteLines(document, { process: CHECK_IN, versions: [SAVED_VERSION] }, 'en')).toEqual([named(3)]);
      expect(qualityDeleteLines(document, { versions: [SAVED_VERSION] }, 'en')).toEqual([named(2)]);
    }
  });

  it('no line when 0; the excluded file in each; ids that are members of Object', () => {
    for (const process of ['constructor', '__proto__']) expect(qualityDeleteLines(hotel, { process }, 'en')).toEqual([]);
    const bad: ProjectDocument = { ...hotel, problems: [{ file: 'records/quality-action/x.json', message: 'x' }] };
    const line = '1 file of quality records could not be read and may name it.';
    expect(qualityDeleteLines(bad, { process: CHECK_IN }, 'en')).toEqual([named(1), line]);
    expect(qualityDeleteLines(bad, { versions: ['constructor'] }, 'en')).toEqual([line]);
    expect(qualityDeleteLines(bad, { process: CHECK_IN }, 'es')).toEqual(['Lo nombra 1 registro de calidad.', '1 archivo de registros de calidad no se pudo leer y podría nombrarlo.']);
  });
});
