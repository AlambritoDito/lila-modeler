import { describe, expect, it } from 'vitest';
import { RecordError, setQualityEnabled, updateQualityRecord } from '@lila-modeler/engine/project';
import { FINDING, qualityHotel } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { qualityTexts, reason } from './comun';
import { memoryQualityHost, TODAY } from './fixture';

describe('what the screens of quality records take from the app (#919)', () => {
  it('a refused operation changes nothing, and is said in the language of the screen', async () => {
    const hotel = qualityHotel();
    const host = memoryQualityHost(hotel, async () => null);
    const refused = host.change((d) => updateQualityRecord(d, { type: 'quality-finding', id: 'nobody' }, { name: 'x' }, { today: TODAY }));
    await expect(refused).rejects.toBeInstanceOf(RecordError);
    const said = await refused.catch((e: unknown) => [reason(e, 'en'), reason(e, 'es')]) as string[];
    expect(said[0]).toContain('nobody');
    expect(said[0]).not.toBe(said[1]);
    expect(said.join()).not.toContain('E-REGISTRO');
    expect(host.document).toBe(hotel);
  });

  it('a write is one step, and one that changes nothing is none', async () => {
    const host = memoryQualityHost(qualityHotel(), async () => null);
    await host.change((d) => ({ document: setQualityEnabled(d, true) }));
    expect(host.before).toHaveLength(0);
    await host.change((d) => updateQualityRecord(d, { type: 'quality-finding', id: FINDING }, { name: 'Another name' }, { today: TODAY }));
    expect(host.before).toHaveLength(1);
  });

  it('the texts of RM-10 § 3.3 are those of the engine', () => {
    expect(qualityTexts('en').qualityTurningOff(7)).toBe('The records will be hidden, not deleted: 7 stay in the file and in every copy of it.');
    expect(qualityTexts('es').qualityOwnNotes()).toBe('Son notas de tu propio trabajo. No demuestran que se cumpla ninguna norma.');
  });
});
