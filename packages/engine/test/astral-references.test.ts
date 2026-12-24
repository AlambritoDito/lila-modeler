/** #1444: a reference to a character above U+FFFF is read as that character, wherever the engine reads XML. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { annotateElement, readAnnotations, readElementLabels, readTextNotes } from '../src/bpmn/annotate.js';
import { compareModels } from '../src/bpmn/compare-models.js';
import { editBpmn } from '../src/bpmn/edit.js';
import { BpmnModdle } from '../src/bpmn/moddle.js';
import { bpmnToOutline } from '../src/bpmn/outline.js';
import { parseBpmn, roundTripXml } from '../src/bpmn/parse.js';
import { readLossless } from '../src/bpmn/preserve.js';
import { renderSvg } from '../src/bpmn/render-svg.js';
import { decodedCharacterReferences } from '../src/project/version-uses.js';
import { literal, model, references, type Spell } from './astral-references.fixture.js';

const plain = model(literal);
const spelled = model(references());

const entries: Record<string, (xml: string) => Promise<unknown>> = {
  parseBpmn: async (xml) => (await parseBpmn(xml)).ir,
  readElementLabels: async (xml) => [...(await readElementLabels(xml))],
  readAnnotations,
  readTextNotes,
  renderSvg: (xml) => renderSvg(xml),
  roundTripXml,
  readLossless: async (xml) => (await readLossless(xml)).write(),
  bpmnToOutline: (xml) => bpmnToOutline(xml),
  annotateElement: async (xml) => (await annotateElement(xml, 'G', { documentation: 'x' })).xml,
  editBpmn: async (xml) => (await editBpmn(xml, [{ op: 'rename', id: 'G', name: 'Fine?' }])).xml,
};

describe('references above U+FFFF', () => {
  test('the fixture has them', () => {
    expect(spelled).toMatch(/&#128\d+;/);
    expect(spelled).toContain('&#x1F');
    expect(spelled).toContain('&#x000');
  });

  test.each(Object.keys(entries))('%s reads them as the characters written directly', async (name) => {
    expect(await entries[name]!(spelled)).toEqual(await entries[name]!(plain));
  });

  test('a write keeps the character, and CDATA and `&amp;#` stay literal', async () => {
    const out = await roundTripXml(spelled);
    expect(out).toContain('name="Ship 😀🚀"');
    expect(out).toContain('<v:tag key="😀">text 😀</v:tag>');
    expect(out).toContain('&amp;#x1F600; &amp;#x1F600; </bpmn:documentation>');
  });

  // Another tool's content is carried as text where the reader cannot read something, `&#233;` as well.
  test('a write that carries another tool\'s content as text keeps the spelling it has there', async () => {
    const carried = '<v:kept a="&#x1F600; &#233;">&#128512;</v:kept><bpmn:nothing/>';
    const out = await (await readLossless(plain.replace('<bpmn:endEvent id="E" name="End"/>', `<bpmn:endEvent id="E" name="&#x1F600;"><bpmn:extensionElements>${carried}</bpmn:extensionElements></bpmn:endEvent>`))).write();
    expect(out).toContain('name="😀"');
    expect(out).toContain('<v:kept a="&#x1F600; &#233;">&#128512;</v:kept>');
  });

  test('a comparison finds no difference between the two spellings', async () => {
    const found = await compareModels(spelled, plain);
    expect(found).toMatchObject({ file: [], items: [], totals: { added: 0, removed: 0, changed: 0, visual: 0 } });
  });

  test('ids and references to them agree, however each is spelled', async () => {
    const xml = (of: Spell, to: Spell): string => plain.replaceAll('"T"', `"T${of('😀')}"`).replace(`sourceRef="T${of('😀')}"`, `sourceRef="T${to('😀')}"`).replace('<bpmn:flowNodeRef>T<', `<bpmn:flowNodeRef>T${to('😀')}<`);
    const hex: Spell = () => '&#x1F600;';
    for (const [of, to] of [[hex, hex], [hex, literal], [literal, hex]] as const) {
      const { ir } = await parseBpmn(xml(of, to));
      const task = Object.entries(ir.nodes).find(([, node]) => node.name === 'Ship 😀🚀')![0];
      expect([ir.flows['F1']!.to, ir.flows['F2']!.from]).toEqual([task, task]);
      expect(ir.nodes[task]!.lane).toBe('Sales 💰');
    }
  });

  test('what saxen read otherwise is read as before', async () => {
    const read = async (name: string): Promise<string | undefined> =>
      (await BpmnModdle().fromXML(`<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" name="${name}"/>`)).rootElement.name;
    // Surrogates, past U+10FFFF, zero, an upper-case X, `&amp;`, a huge number.
    expect(await read('&#xD83D;&#xDE00; &#55357;&#56832;')).toBe('😀 😀');
    expect(await read('&#x110041; &#1114177;')).toBe('A A');
    expect(await read('&#0; &#x0000000;')).toBe('\0 \0');
    expect(await read('&#X1F600;')).toBe('\uF600');
    expect(await read('&amp;#x1F600;')).toBe('&#x1F600;');
    expect(await read(`&#${'9'.repeat(400)}; &#x${'F'.repeat(400)};`)).toBe('\0 \0');
    expect(await read('&#65536;&#x10FFFF;')).toBe('\u{10000}\u{10FFFF}');
  });

  test('the text search for catalog ids decodes as the reader does', () => {
    expect(decodedCharacterReferences('&#x1F600;&#128512;&#x41;&#x110041;')).toBe('😀😀AA');
  });

  test('a comment, a PI and CDATA are left as they are, also beside a quoted `<!--`', async () => {
    const { rootElement } = await BpmnModdle().fromXML(
      `<?p &#x1F600; ?><!-- " &#x1F600; --><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" name="<!-- &#x1F600; >">` +
        `<bpmn:process id="P"><bpmn:documentation><![CDATA[&#x1F600;]]><!--'--></bpmn:documentation></bpmn:process></bpmn:definitions>`,
    );
    expect(rootElement.name).toBe('<!-- 😀 >');
    expect((rootElement.rootElements![0] as unknown as { documentation: { text: string }[] }).documentation[0]!.text).toBe('&#x1F600;');
  });

  test('line and column in a warning are those of the file', async () => {
    // Two elements the reader does not know, after references on their line and on another.
    const xml = (c: Spell): string => plain.replace('<bpmn:endEvent id="E" name="End"/>', `<bpmn:endEvent id="E" name="${c('😀')}${c('😀')}"/><bpmn:nothing/>\r\n<bpmn:endEvent id="E2" name="${c('😀')}"/> <bpmn:nothing id="N"/>`);
    const hex: Spell = () => '&#x1F600;';
    const columns = async (text: string): Promise<number[]> => (await BpmnModdle().fromXML(text)).warnings.map((w) => Number(/column: (\d+)/.exec(w.message)![1]));
    const written = xml(hex).split(/\r\n|\n/);
    const found = await columns(xml(hex));
    expect(found).toHaveLength(2);
    expect(found).toEqual(written.filter((line) => line.includes('<bpmn:nothing')).map((line) => line.indexOf('<bpmn:nothing')));
    // `readLossless` finds those elements by these positions and carries them.
    expect(await (await readLossless(xml(hex))).write()).toEqual(await (await readLossless(xml(literal))).write());
  });
});

describe('the CLI', () => {
  const bin = fileURLToPath(new URL('../bin/lila.js', import.meta.url));
  let cwd: string;
  const lila = (...args: string[]): string => execFileSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' });

  beforeAll(() => {
    cwd = mkdtempSync(join(tmpdir(), 'lila-astral-'));
    writeFileSync(join(cwd, 'spelled.bpmn'), spelled);
    writeFileSync(join(cwd, 'plain.bpmn'), plain);
  });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  test('draws, imports and annotates the characters', () => {
    for (const name of ['spelled', 'plain']) {
      lila('export', 'diagram', `${name}.bpmn`, '--out', `${name}.svg`);
      lila('process', 'create', '--outline', fileURLToPath(new URL('../../../examples/outline/credit-application.json', import.meta.url)), '-p', `${name}.lila`);
      lila('process', 'import', '-p', `${name}.lila`, '--bpmn', `${name}.bpmn`, '--name', 'Orders', '--allow-unsimulatable');
    }
    const of = (file: string): string => readFileSync(join(cwd, file), 'utf8');
    expect(of('spelled.svg')).toContain('Ship 😀🚀');
    expect(of('spelled.svg')).toEqual(of('plain.svg'));
    lila('process', 'annotate', 'spelled.lila', 'G', '--process', 'orders', '--documentation', 'Checked');
    lila('process', 'export-bpmn', '-p', 'spelled.lila', '--process', 'orders', '--out', 'out.bpmn');
    expect(of('out.bpmn')).toContain('name="Ship 😀🚀"');
    expect(of('out.bpmn')).not.toMatch(/name="[^"]*&#/);
    expect(of('out.bpmn')).toContain('value="high 🔥"');
  });
});
