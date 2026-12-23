import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { compareFiles, firstDifference, Record, textOrHash, unzipEntries } from './classic-shared.mjs';

const line = (step, data) => JSON.stringify({ part: 'p', step, ...data });
const state = { file: 'Check-in · Saved', selection: [], canvas: ['Task_A 0,0 First', 'Task_B 1,0 Second'] };
const record = (...lines) => `${lines.join('\n')}\n`;

describe('firstDifference', () => {
  it('is null for equal records, whatever the order of the keys', () => {
    const a = record(line('one', { state }));
    expect(firstDifference(a, a)).toBeNull();
    expect(firstDifference(record('{"part":"p","step":"one","x":1,"y":2}'), record('{"step":"one","part":"p","y":2,"x":1}'))).toBeNull();
  });

  it('names the first step that differs and the paths in it', () => {
    const a = record(line('one', { state }), line('two', { state }), line('three', { state }));
    const b = record(line('one', { state }), line('two', { state: { ...state, file: 'Check-in · Unsaved' } }), line('three', { state: { ...state, selection: ['x'] } }));
    const found = firstDifference(a, b);
    expect(found).toMatchObject({ line: 2, part: 'p', step: 'two' });
    expect(found.differences.map((d) => d.path)).toEqual(['state.file']);
  });

  it('notices a revision one up inside a saved file, and shows where', () => {
    const files = (revision) => line('files', { files: { 'catalog/role/r.json': `{"name":"${'x'.repeat(200)}","revision": ${revision}}` } });
    const [difference] = firstDifference(record(files(1)), record(files(2))).differences;
    expect(difference.path).toBe('files.catalog/role/r.json');
    expect(difference.a).toContain('1}');
    expect(difference.b).toContain('2}');
  });

  it('notices an entry that a save left out, a field that is new and a record that ends early', () => {
    const a = record(line('files', { files: { 'maps/a.json': '{}', 'maps/b.json': '{}' } }));
    const b = record(line('files', { files: { 'maps/a.json': '{}' } }));
    expect(firstDifference(a, b).differences).toEqual([{ path: 'files.maps/b.json', a: '"{}"', b: undefined }]);
    expect(firstDifference(record(line('one', {})), record(line('one', { errors: ['boom'] }))).differences[0].path).toBe('errors');
    expect(firstDifference(a, `${a}${line('more', {})}\n`)).toMatchObject({ line: 2, step: 'more' });
  });
});

describe('textOrHash', () => {
  it('gives text as it is and anything else as its hash and size', () => {
    expect(textOrHash(strToU8('<svg>ñ</svg>'))).toBe('<svg>ñ</svg>');
    expect(textOrHash(new Uint8Array([0x89, 0x50, 0xff]))).toMatchObject({ bytes: 3, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(textOrHash(new Uint8Array([65, 0])).bytes).toBe(2);
  });
});

describe('compareFiles', () => {
  it('answers 0 for equal files and 1, with the step, for different ones', () => {
    const folder = mkdtempSync(join(tmpdir(), 'classic-record-test-'));
    try {
      const [a, b] = ['a', 'b'].map((n) => join(folder, n));
      writeFileSync(a, record(line('Ctrl+Z 3', { state })));
      writeFileSync(b, record(line('Ctrl+Z 3', { state: { ...state, canvas: [] } })));
      const said = [];
      expect(compareFiles(a, a, (s) => said.push(s))).toBe(0);
      expect(compareFiles(a, b, (s) => said.push(s))).toBe(1);
      expect(said.join('\n')).toContain('step “Ctrl+Z 3”');
      // Equal files that are empty, or cut short, are not equal records.
      for (const text of ['', record(line('one', {})).slice(0, -3)]) {
        writeFileSync(b, text);
        expect(compareFiles(b, b, (s) => said.push(s))).toBe(1);
      }
      expect(said.at(-1)).toContain('empty or cut short');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});

describe('unzipEntries', () => {
  it('gives text as text, anything else by its hash, in name order', () => {
    const entries = unzipEntries(zipSync({ 'b.json': strToU8('{"a":"ñ"}'), 'a.bin': new Uint8Array([0xff, 0x00, 0x01]) }));
    expect(Object.keys(entries)).toEqual(['a.bin', 'b.json']);
    expect(entries['b.json']).toBe('{"a":"ñ"}');
    expect(entries['a.bin']).toMatchObject({ bytes: 3 });
  });
});

describe('Record', () => {
  it('keeps the steps that did not do what they say', () => {
    const folder = mkdtempSync(join(tmpdir(), 'classic-record-test-'));
    try {
      const r = new Record(join(folder, 'r.jsonl'));
      r.check('p', 'one', true, 'nothing');
      r.check('p', 'two', false, 'the shape did not move');
      expect(r.unmet).toEqual(['p › two: the shape did not move']);
      // A part recorded apart is taken over whole: its lines, their count and what it did not meet.
      const other = new Record(join(folder, 'other.jsonl'));
      other.write('q', 'one', {});
      other.check('q', 'one', false, 'nothing opened');
      r.append(other);
      expect(readFileSync(r.path, 'utf8')).toBe('{"part":"q","step":"one"}\n');
      expect([r.count, r.unmet.length]).toEqual([1, 2]);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});
