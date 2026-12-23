/** A list of entries as text (#1245, RM-08 § 4 and § 19): the two functions and the one-line reading. */
import { describe, expect, test } from 'vitest';

import { formatEntryLines, parseEntryLine, parseEntryLines } from '../../src/project/index.js';

const format = (value: unknown): string => formatEntryLines(value, 'name', 'description');
const parse = (text: string): unknown => parseEntryLines(text, 'name', 'description');

describe('the text of a list of entries', () => {
  test('one line per entry, read back with any line end and empty lines', () => {
    const value = [{ name: 'Arrival', description: 'The first night' }, { name: 'Nights' }];
    expect(format(value)).toBe('Arrival: The first night\nNights');
    expect(parse('Arrival: The first night\r\nNights\r\n\r\n')).toEqual(value);
    expect(parse('  \rArrival: The first night\rNights')).toEqual(value);
    expect([format([]), parse(''), parse(' \n ')]).toEqual(['', [], []]);
  });

  test.each([
    [[{ name: 'Address: street' }]],
    [[{ name: ' Nights' }]],
    [[{ name: 'Nights ' }]],
    [[{ name: '[x]' }]],
    [[{ name: '[{"name":"a"}]' }]],
    [[{ name: 'a', unit: 'n' }]],
    [[{ name: 'a', description: '' }]],
    [[{ name: 'a', description: ' b' }]],
    [[{ name: 'a\nb' }]],
    [[{ name: 'a:' }]],
    [[{ name: '' }]],
    [[{ description: 'b' }]],
    [[{}]],
    [[1]],
  ])('%j is its compact JSON, and reads back', (value) => {
    expect(format(value)).toBe(JSON.stringify(value));
    expect(parse(format(value))).toEqual(value);
  });

  test('a value that is not a list is its compact JSON', () => {
    expect(format('x')).toBe('"x"');
    expect([format(7), format(null), format({ a: 1 })]).toEqual(['7', 'null', '{"a":1}']);
  });

  test('the cut is at the first colon that a space or the end of the line follows', () => {
    expect(parse('Check-in 12:30')).toEqual([{ name: 'Check-in 12:30' }]);
    expect(parse('Note:')).toEqual([{ name: 'Note' }]);
    expect(parse('  Price :  net: gross ')).toEqual([{ name: 'Price', description: 'net: gross' }]);
    expect(parse('a:: b')).toEqual([{ name: 'a:', description: 'b' }]);
    expect(parse(': b')).toEqual([{ name: '', description: 'b' }]);
  });

  test('a `[` starts JSON in a cell and a name in one option line', () => {
    expect(() => parse('[VIP] flag')).toThrow(SyntaxError);
    expect(parseEntryLine('[VIP] flag', 'name', 'description')).toEqual({ name: '[VIP] flag' });
    expect(parseEntryLine('[1]: x', 'name', 'description')).toEqual({ name: '[1]', description: 'x' });
  });

  test('JSON nested too deeply is a `RangeError`, never a stack overflow', () => {
    expect(() => parse('['.repeat(65) + ']'.repeat(65))).toThrow(RangeError);
    expect(() => parse('['.repeat(1_000_000))).toThrow(RangeError);
    expect(parse('['.repeat(64) + ']'.repeat(64))).toBeInstanceOf(Array);
    expect(parse('[{"name":"[[[[","d":"' + '{'.repeat(100) + '"}]')).toBeInstanceOf(Array);
  });

  test('the largest valid lists are under the 32,767 characters of a cell', () => {
    const fields = Array.from({ length: 100 }, () => ({ name: 'n'.repeat(80), description: 'd'.repeat(240) }));
    expect(format(fields)).toHaveLength(32_299);
    const relations = Array.from({ length: 100 }, () => ({ ref: 'r'.repeat(64), label: 'l'.repeat(80) }));
    expect(formatEntryLines(relations, 'ref', 'label')).toHaveLength(14_699);
    expect(parseEntryLines(formatEntryLines(relations, 'ref', 'label'), 'ref', 'label')).toEqual(relations);
  });

  test('`constructor` and `__proto__` are own keys, as names and as members (#762)', () => {
    const value = JSON.parse('[{"name":"constructor","description":"__proto__"},{"name":"__proto__","__proto__":{"a":1},"constructor":2}]') as object[];
    const text = format(value);
    const back = parse(text) as object[];
    expect(JSON.stringify(back)).toBe(JSON.stringify(value));
    expect(Object.hasOwn(back[1]!, '__proto__')).toBe(true);
    expect(format([{ name: 'constructor' }, { name: '__proto__', description: 'toString' }])).toBe('constructor\n__proto__: toString');
    expect(Object.hasOwn(parseEntryLine('x', '__proto__', 'constructor'), '__proto__')).toBe(true);
  });
});
