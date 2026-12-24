/**
 * The host the app gives the screens of quality records (#1300): over the quality Hotel and an app
 * as `App.tsx` holds one — the extras and the processes apart, the file lock, the number of the
 * opened project.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createQualityRecord,
  deleteQualityRecord,
  encodeLila,
  RecordError,
  setQualityEnabled,
  updateQualityRecord,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { FINDING_KEYS, qualityHotel, withoutQuality } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { hotelPoolsRepository } from '../../../../packages/engine/test/project/fixtures/hotel-pools';
import { undoCatalogChange, type CatalogUndoEntry } from '../catalogUndo';
import { strings } from '../i18n';
import { appQualityHost, type QualityApp } from './appHost';

const today = '2027-01-05';
const create = (d: ProjectDocument) => createQualityRecord(d, 'quality-finding', { name: 'New', kind: 'observation' }, { today });

function app(initial: ProjectDocument) {
  const state = {
    document: initial,
    busy: false,
    opening: 1,
    entries: [] as CatalogUndoEntry[],
    asked: 0,
    answer: true as boolean | (() => Promise<boolean>),
  };
  const current: QualityApp = {
    revision: 0,
    showIds: false,
    loose: false,
    read: async () => null,
    snapshot: async () => state.document,
    busy: () => state.busy,
    opening: () => state.opening,
    extras: () => state.document,
    document: () => state.document,
    ask: async () => { state.asked += 1; return typeof state.answer === 'function' ? state.answer() : state.answer; },
    apply: (document, entry) => { state.document = document; state.entries.push(entry); },
  };
  return { state, current, host: appQualityHost({ current }) };
}

describe('the quality host of the app (#1300)', () => {
  it('a change is one entry that undo takes back; one that changes nothing is none', async () => {
    const hotel = qualityHotel();
    const { state, host } = app(hotel);
    const done = await host.change(create);
    expect(state.document).toBe(done!.document);
    expect(state.entries).toHaveLength(1);
    expect(undoCatalogChange(state.document, state.entries[0]!)).toStrictEqual(hotel);
    await host.change((d) => ({ document: setQualityEnabled(d, true) }));
    expect(state.entries).toHaveLength(1);
    expect(state.asked).toBe(0);
    await host.change((d) => deleteQualityRecord(d, { type: 'quality-finding', id: FINDING_KEYS }));
    expect(state.document.qualityRecords!.map((r) => r.id)).not.toContain(FINDING_KEYS);
  });

  it('rejects with what the operation threw, with nothing changed', async () => {
    const hotel = qualityHotel();
    const { state, host } = app(hotel);
    await expect(host.change((d) => updateQualityRecord(d, { type: 'quality-finding', id: '__proto__' }, { name: 'x' }, { today }))).rejects.toBeInstanceOf(RecordError);
    expect(state.document).toBe(hotel);
    expect(state.entries).toEqual([]);
  });

  it('asks the version 3 question once, and «no» changes nothing', async () => {
    const hotel = withoutQuality(hotelPoolsRepository());
    const v2: ProjectDocument = { ...hotel, catalog: [] };
    delete (v2 as { formatVersion?: number }).formatVersion;
    const { state, host } = app(v2);
    state.answer = false;
    expect(await host.change((d) => ({ document: setQualityEnabled(d, true) }))).toBeNull();
    expect(state.document).toBe(v2);
    expect(state.entries).toEqual([]);
    state.answer = true;
    const done = await host.change((d) => ({ document: setQualityEnabled(d, true) }));
    expect(done!.document.formatVersion).toBe(3);
    expect(state.asked).toBe(2);
    expect(state.document.quality?.enabled).toBe(true);
  });

  it('waits for a save under way, and runs the operation on what it left', async () => {
    vi.useFakeTimers();
    try {
      const { state, host } = app(qualityHotel());
      state.busy = true;
      const operation = vi.fn(create);
      const change = host.change(operation);
      await vi.advanceTimersByTimeAsync(500);
      expect(operation).not.toHaveBeenCalled();
      const saved = { ...state.document, name: 'Saved' };
      state.document = saved;
      state.busy = false;
      await vi.advanceTimersByTimeAsync(100);
      expect((await change)!.document.name).toBe('Saved');
      expect(operation).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('a save that starts while the operation runs is waited for, and the operation run again', async () => {
    vi.useFakeTimers();
    try {
      const { state, host } = app(qualityHotel());
      let first = true;
      const operation = vi.fn((d: ProjectDocument) => {
        if (first) { first = false; state.busy = true; }
        return create(d);
      });
      const change = host.change(operation);
      await vi.advanceTimersByTimeAsync(500);
      expect(state.entries).toEqual([]);
      state.busy = false;
      await vi.advanceTimersByTimeAsync(100);
      await change;
      expect(operation).toHaveBeenCalledTimes(2);
      expect(state.entries).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('`current` waits for a save or an opening under way', async () => {
    vi.useFakeTimers();
    try {
      const { state, host } = app(qualityHotel());
      state.busy = true;
      const read = host.current();
      await vi.advanceTimersByTimeAsync(500);
      state.document = { ...state.document, name: 'Saved' };
      state.busy = false;
      await vi.advanceTimersByTimeAsync(100);
      expect((await read).name).toBe('Saved');
    } finally { vi.useRealTimers(); }
  });

  it('changes take turns: a second switch-on waits for the question of the first and is not a «no»', async () => {
    const v1: ProjectDocument = { ...withoutQuality(hotelPoolsRepository()), catalog: [] };
    delete (v1 as { formatVersion?: number }).formatVersion;
    const { state, host } = app(v1);
    let answer!: (yes: boolean) => void;
    state.answer = () => new Promise((resolve) => { answer = resolve; });
    const on = (d: ProjectDocument) => ({ document: setQualityEnabled(d, true) });
    const both = Promise.all([host.change(on), host.change(on)]);
    await vi.waitFor(() => expect(state.asked).toBe(1));
    answer(true);
    expect((await both).map((r) => r?.document.quality?.enabled)).toEqual([true, true]);
    expect(state.asked).toBe(1);
    expect(state.entries).toHaveLength(1);
  });

  it('a change that was refused does not stop the next one', async () => {
    const { state, host } = app(qualityHotel());
    const refused = host.change((d) => updateQualityRecord(d, { type: 'quality-finding', id: 'nobody' }, { name: 'x' }, { today }));
    const next = host.change(create);
    await expect(refused).rejects.toBeInstanceOf(RecordError);
    await next;
    expect(state.entries).toHaveLength(1);
  });

  it('a write made while the operation ran is kept', async () => {
    const { state, host } = app(qualityHotel());
    let first = true;
    await host.change(async (d) => {
      if (first) { first = false; state.document = createQualityRecord(d, 'quality-audit', { name: 'Meanwhile' }, { today }).document; }
      return create(d);
    });
    expect(state.document.qualityRecords!.map((r) => r.name)).toEqual(expect.arrayContaining(['Meanwhile', 'New']));
  });

  it.each(['while it waits', 'over the question'])('rejects, with nothing changed, when another project is opened %s', async (when) => {
    const other = qualityHotel();
    const { state, host } = app(withoutQuality(hotelPoolsRepository()));
    const open = (): void => { state.opening += 1; state.document = other; };
    if (when === 'while it waits') {
      state.busy = true;
      setTimeout(() => { open(); state.busy = false; }, 10);
    } else {
      const v1 = { ...state.document, catalog: [] as never[] };
      delete (v1 as { formatVersion?: number }).formatVersion;
      state.document = v1;
      // Opening a project cancels the question that is up (`activate`).
      state.answer = async () => { open(); return false; };
    }
    await expect(host.change((d) => ({ document: setQualityEnabled(d, true) }))).rejects.toThrow(strings().calidad.host.projectChanged);
    expect(state.document).toBe(other);
    expect(state.entries).toEqual([]);
  });

  it('a single diagram has no switch', async () => {
    const { state, current } = app(qualityHotel());
    const host = appQualityHost({ current: { ...current, loose: true } });
    await expect(host.change((d) => ({ document: setQualityEnabled(d, false) }))).rejects.toThrow(strings().calidad.host.loose);
    expect(state.entries).toEqual([]);
  });

  it('gives the project of a save, and the day of this machine', async () => {
    vi.useFakeTimers({ now: new Date(2027, 0, 5, 23, 59) });
    try {
      const { state, host } = app(qualityHotel());
      expect(host.today()).toBe('2027-01-05');
      expect(encodeLila(await host.current())).toEqual(encodeLila(state.document));
    } finally { vi.useRealTimers(); }
  });
});
