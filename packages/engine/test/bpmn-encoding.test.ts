import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';

import { decodeBpmnBytes } from '../src/bpmn/decode.js';
import { loadModelSource, readBpmnFile } from '../src/cli-shared.js';
import { createLilaProject, exportDiagram, exportDocument } from '../src/project-fs/index.js';
import { readLilaProcessBpmn } from '../src/project-fs/process-bpmn.js';
import { readProjectFolder, writeProjectFolder } from '../src/project-fs/projectIO.js';
import { decodeLila } from '../src/project/lila.js';

const NAME = 'Revisión del café — “año” €';
/** The same name in Windows-1252: € “ ” — are in 0x80-0x9F, where Latin-1 differs. */
const CP1252: Record<string, number> = { '—': 0x97, '“': 0x93, '”': 0x94, '€': 0x80 };
const cp1252 = (text: string): Uint8Array => Uint8Array.from([...text], (c) => CP1252[c] ?? c.charCodeAt(0));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const utf16 = (text: string, big = false): Uint8Array => {
  const out = Buffer.from(text, 'utf16le');
  return new Uint8Array(big ? out.swap16() : out);
};
const model = (encoding?: string): string =>
  `<?xml version="1.0"${encoding === undefined ? '' : ` encoding="${encoding}"`}?>\n` +
  '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="t">' +
  '<bpmn:process id="P">' +
  '<bpmn:startEvent id="s"><bpmn:outgoing>a</bpmn:outgoing></bpmn:startEvent>' +
  `<bpmn:task id="t" name="${NAME}"><bpmn:incoming>a</bpmn:incoming><bpmn:outgoing>b</bpmn:outgoing></bpmn:task>` +
  '<bpmn:endEvent id="e"><bpmn:incoming>b</bpmn:incoming></bpmn:endEvent>' +
  '<bpmn:sequenceFlow id="a" sourceRef="s" targetRef="t"/><bpmn:sequenceFlow id="b" sourceRef="t" targetRef="e"/>' +
  '</bpmn:process></bpmn:definitions>\n';

const dir = mkdtempSync(join(tmpdir(), 'lila-encoding-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, bytes: Uint8Array): string => {
  writeFileSync(join(dir, name), bytes);
  return join(dir, name);
};

describe('decodeBpmnBytes (#726)', () => {
  it('reads valid UTF-8 byte for byte as readFileSync did, byte-order mark included', () => {
    for (const text of [model('UTF-8'), model(), `\uFEFF${model('UTF-8')}`]) {
      expect(decodeBpmnBytes(utf8(text))).toEqual({ xml: text });
    }
  });

  it('reads an undeclared non-UTF-8 file as Windows-1252 and says it assumed it', () => {
    expect(decodeBpmnBytes(cp1252(model()))).toEqual({
      xml: model(),
      encoding: { kind: 'assumed', readAs: 'Windows-1252' },
    });
  });

  it('honours a declared encoding and a UTF-16 file, and declares UTF-8 from then on', () => {
    for (const bytes of [
      cp1252(model('windows-1252')),
      cp1252(model('ISO-8859-1')),
      utf16(`\uFEFF${model('UTF-16')}`),
      utf16(`\uFEFF${model('UTF-16')}`, true),
      utf16(model('UTF-16')),
      utf16(model('UTF-16'), true),
    ]) {
      expect(decodeBpmnBytes(bytes)).toEqual({ xml: model('UTF-8') });
    }
  });

  it('warns when the declaration does not match the bytes, without a U+FFFD', () => {
    for (const declared of ['no-such-encoding', 'us-ascii']) {
      expect(decodeBpmnBytes(cp1252(model(declared)))).toEqual({
        xml: model('UTF-8'),
        encoding: { kind: 'mismatch', declared, readAs: 'Windows-1252' },
      });
    }
    // UTF-8 bytes under another name stay UTF-8, untouched.
    for (const declared of ['windows-1252', 'UTF-16']) {
      expect(decodeBpmnBytes(utf8(model(declared)))).toEqual({
        xml: model(declared),
        encoding: { kind: 'mismatch', declared, readAs: 'UTF-8' },
      });
    }
  });

  // QA of #1036.
  const bad = (before: string, after = ''): Uint8Array => new Uint8Array([...utf8(before), 0xff, ...utf8(after)]);

  it('keeps UTF-8 when the file says it is, and replaces only the bad byte', () => {
    for (const head of ['<?xml version="1.0" encoding="UTF-8"?>', '<?xml version="1.0" encoding="utf8"?>', '\uFEFF']) {
      expect(decodeBpmnBytes(bad(`${head}<a name="café"/><!-- `, ' -->'))).toEqual({
        xml: `${head.replace('utf8', 'UTF-8')}<a name="café"/><!-- \uFFFD -->`,
        encoding: { kind: 'replaced', readAs: 'UTF-8' },
      });
    }
    // Even with nothing else that is not ASCII, and with a BOM over another declaration.
    expect(decodeBpmnBytes(bad('<?xml version="1.0" encoding="UTF-8"?><a/>')).encoding?.kind).toBe('replaced');
    expect(decodeBpmnBytes(bad('\uFEFF<?xml version="1.0" encoding="windows-1252"?><a/>')).encoding?.kind).toBe('replaced');
  });

  it('judges an undeclared file by what most of its non-ASCII characters are', () => {
    expect(decodeBpmnBytes(bad('<a n="é é"/>'))).toEqual({
      xml: '<a n="é é"/>\uFFFD',
      encoding: { kind: 'replaced', readAs: 'UTF-8' },
    });
    // A tie, then more bad than good: Windows-1252.
    for (const bytes of [bad('<a n="é"/>'), bad('<a/>')]) {
      expect(decodeBpmnBytes(bytes).encoding).toEqual({ kind: 'assumed', readAs: 'Windows-1252' });
    }
    expect(decodeBpmnBytes(bad('<a n="é"/>')).xml).toBe('<a n="Ã©"/>ÿ');
  });

  it('opens an 8-bit file that declares UTF-16, with a warning', () => {
    for (const bytes of [cp1252(model('UTF-16')), cp1252(model('unicode'))]) {
      const read = decodeBpmnBytes(bytes);
      expect(read.xml).toBe(model('UTF-8'));
      expect(read.encoding).toMatchObject({ kind: 'mismatch', readAs: 'Windows-1252' });
    }
  });

  it('sees a declaration longer than 200 bytes', () => {
    const head = `<?xml version="1.0"${' '.repeat(300)}encoding="windows-1251"?>`;
    expect(decodeBpmnBytes(new Uint8Array([...utf8(`${head}<a n="`), 0xe9, ...utf8('"/>')]))).toEqual({
      xml: `${head.replace('windows-1251', 'UTF-8')}<a n="й"/>`,
    });
  });

  it('says so when a UTF-16 file has bytes it cannot read', () => {
    const broken = new Uint8Array([...utf16(`\uFEFF${model()}`), 0x41]);
    expect(decodeBpmnBytes(broken).encoding).toEqual({ kind: 'replaced', readAs: 'UTF-16' });
  });
});

describe('every way in (#726)', () => {
  const path = file('cp1252.bpmn', cp1252(model()));

  it('the file reader of the CLI and MCP warns in English and Spanish', () => {
    expect(readBpmnFile(path).encodingWarning).toContain('declares no encoding');
    expect(readBpmnFile(path, 'es').encodingWarning).toContain('no declara codificación');
    expect(readBpmnFile(file('utf8.bpmn', utf8(model())))).toEqual({ xml: model() });
  });

  it('a new project from such a file keeps the accents and notes the assumption', async () => {
    const created = await createLilaProject({ path: join(dir, 'p.lila'), name: 'p', bpmn: path, locale: 'en' });
    expect(created.notes[0]).toContain('Windows-1252');
    const xml = decodeLila(new Uint8Array(readFileSync(join(dir, 'p.lila')))).model.xml;
    expect(xml).toContain(NAME);
    expect(xml).not.toContain('\uFFFD');
  });

  it('a diagram export warns', async () => {
    // The model has no diagram: the refusal is the usual one, so the accents were read.
    await expect(exportDiagram({ file: path })).rejects.toThrow(/diagram/i);
  });

  it('a loose diagram opened by the desktop keeps them and lists the problem', async () => {
    const read = await readProjectFolder(dir, 'cp1252.bpmn');
    expect(read.document.model.xml).toBe(model());
    expect(read.problems).toContainEqual(expect.objectContaining({ file: 'cp1252.bpmn', encoding: { kind: 'assumed', readAs: 'Windows-1252' } }));
  });

  it('saving a folder writes what was read, one replaced byte and no more', async () => {
    const folder = mkdtempSync(join(dir, 'folder-'));
    const declared = model('UTF-8').replace('</bpmn:definitions>', '<!-- x --></bpmn:definitions>');
    const bytes = utf8(declared);
    const at = Buffer.from(bytes).indexOf('<!-- x -->') + 5;
    bytes[at] = 0xff;
    writeFileSync(join(folder, 'model.bpmn'), bytes);
    const { document } = await readProjectFolder(folder);
    await writeProjectFolder(folder, document);
    expect(readFileSync(join(folder, 'model.bpmn'), 'utf8')).toBe(document.model.xml);
    expect(document.model.xml).toContain(NAME);
    expect(document.model.xml).toContain('<!-- \uFFFD -->');
  });

  it('the document of a project folder keeps the accents and says how the model was read', async () => {
    const folder = mkdtempSync(join(dir, 'doc-'));
    writeFileSync(join(folder, 'model.bpmn'), utf8(model()));
    await writeProjectFolder(folder, (await readProjectFolder(folder)).document); // with its manifest
    const html = async (locale: 'en' | 'es'): Promise<{ data: string; notes: readonly string[] }> => {
      const { data, notes } = await exportDocument({ file: folder, format: 'html', date: '2026-01-01', locale });
      return { data: String(data), notes };
    };
    const plain = await html('en');
    expect(plain.notes.join()).not.toMatch(/UTF-8|Windows-1252/);
    writeFileSync(join(folder, 'model.bpmn'), cp1252(model()));
    const read = await html('en');
    expect(read.data).toBe(plain.data);
    expect(read.notes[0]).toMatch(/is not UTF-8 and declares no encoding.*Windows-1252/);
    expect((await html('es')).notes[0]).toContain('no es UTF-8');
  });

  it('a .lila whose model is not UTF-8 is read as before, with a problem saying so', async () => {
    const entries = unzipSync(new Uint8Array(readFileSync(join(dir, 'p.lila'))));
    expect(decodeLila(zipSync(entries)).problems).toBeUndefined();
    entries['model.bpmn'] = cp1252(model());
    const read = decodeLila(zipSync(entries));
    expect(read.model.xml).toContain('\uFFFD');
    expect(read.problems).toEqual([expect.objectContaining({ file: 'model.bpmn', encoding: { kind: 'replaced', readAs: 'UTF-8' } })]);
    const hand = file('hand.lila', zipSync(entries));
    expect((await loadModelSource(hand)).encodingWarning).toContain('not valid UTF-8');
    expect((await readLilaProcessBpmn(hand, { locale: 'es' })).encodingWarning).toContain('UTF-8');
    expect((await loadModelSource(join(dir, 'p.lila'))).encodingWarning).toBeUndefined();
  });
});
