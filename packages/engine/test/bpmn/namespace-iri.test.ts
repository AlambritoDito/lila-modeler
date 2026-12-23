/** A write keeps the escaping of a namespace IRI (#1148): moddle-xml writes it decoded and bare. */
import { describe, expect, it } from 'vitest';

import { annotateElement } from '../../src/bpmn/annotate.js';
import { drawMissingDiagram, editBpmn } from '../../src/bpmn/edit.js';
import { marcarExportador, unescapeXml } from '../../src/bpmn/ids.js';
import { roundTripXml } from '../../src/bpmn/parse.js';

const BPMN = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

function model(declarations: string, inner = '<o:thing/>', prolog = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
${prolog}<bpmn:definitions xmlns:bpmn="${BPMN}" ${declarations} id="Defs" targetNamespace="urn:t">
  <bpmn:process id="P">
    <bpmn:task id="T" name="Do"><bpmn:extensionElements>${inner}</bpmn:extensionElements></bpmn:task>
  </bpmn:process>
</bpmn:definitions>
`;
}

/** Every write of an existing model, each giving the new XML. */
const WRITES: Record<string, (xml: string) => Promise<string>> = {
  annotate: (xml) => annotateElement(xml, 'T', { documentation: 'd' }),
  edit: async (xml) => (await editBpmn(xml, [{ op: 'rename', id: 'T', name: 'R' }])).xml,
  reserialise: (xml) => roundTripXml(xml),
  draw: async (xml) => (await drawMissingDiagram(xml)).xml!,
};

/** The values XML reads from the declarations of `prefix`, in file order. */
const declared = (xml: string, prefix = 'o'): string[] =>
  [...xml.matchAll(new RegExp(`\\sxmlns:${prefix}=(?:"([^"<]*)"|'([^'<]*)')`, 'g'))].map((match) =>
    unescapeXml((match[1] ?? match[2]!).replace(/[\r\n\t]/g, ' ')),
  );

/** No `&` that does not start a reference. */
const BARE_AMPERSAND = /&(?!(?:lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);)/;

describe.each(Object.entries(WRITES))('%s', (_, write) => {
  it.each([
    ['&amp;', 'http://a/?x=1&y=2', '"http://a/?x=1&amp;y=2"'],
    ['&#38;', 'http://a/?x=1&y=2', '"http://a/?x=1&#38;y=2"'],
    ['&lt;', 'http://a/<v', '"http://a/&lt;v"'],
    ['&gt;', 'http://a/>v', '"http://a/&gt;v"'],
    ['&quot;', 'http://a/"v', '"http://a/&quot;v"'],
    ['a quote in single quotes', 'http://a/"v', `'http://a/"v'`],
    ['a tab', 'http://a/\tv', '"http://a/&#9;v"'],
    ['a line feed', 'http://a/\nv', '"http://a/&#10;v"'],
    ['a carriage return', 'http://a/\rv', '"http://a/&#13;v"'],
    ['the text &amp;amp;', 'http://a/&amp;amp;', '"http://a/&amp;amp;amp;"'],
    ['a character outside the first plane', 'http://a/\u{1F600}', '"http://a/&#x1F600;"'],
  ])('keeps %s in a namespace IRI', async (_name, value, written) => {
    const out = await write(model(`xmlns:o=${written}`));
    expect(declared(out)).toEqual([value]);
    expect(out).not.toMatch(BARE_AMPERSAND);
  });

  it('keeps every declaration of one IRI, nested, default and under other prefixes', async () => {
    const xml = model(
      'xmlns:o="http://a/?x&amp;y" xmlns:p="http://a/?x&#38;y" xmlns:l="https://lila-modeler.org/schema/bpmn/1"',
      '<o:thing/><p:thing/><l:riskRef ref="r"/><thing xmlns="http://d/?x&amp;y"/><q:thing xmlns:q="http://q/&lt;"/>',
    );
    const out = await write(xml);
    expect(declared(out)).toEqual(['http://a/?x&y']);
    expect(out).toContain('xmlns="http://d/?x&amp;y"');
    expect(declared(out, 'q')).toEqual(['http://q/<']);
    expect(out).not.toMatch(BARE_AMPERSAND);
  });
});

it('leaves text that only looks like a declaration as it is', async () => {
  const inner = `<o:thing note='xmlns:z="a&amp;b"'><!-- xmlns:o="c&amp;d" --><o:c><![CDATA[xmlns:o="e&f"]]></o:c></o:thing>`;
  const out = await annotateElement(model('xmlns:o="http://a/?x&amp;y"', inner), 'T', { documentation: 'd' });
  expect(out).toContain('note="xmlns:z=&#34;a&#38;b&#34;"');
  expect(out).toContain('<o:c>xmlns:o="e&amp;f"</o:c>');
  expect(declared(out.slice(0, out.indexOf('<bpmn:process')))).toEqual(['http://a/?x&y']);
});

it('marks the exporter after an IRI with a > in it', () => {
  const xml = `<bpmn:definitions xmlns:o="http://a/>v" xmlns:bpmn="${BPMN}">\n</bpmn:definitions>`;
  expect(marcarExportador(xml)).toContain(`xmlns:o="http://a/>v" xmlns:bpmn="${BPMN}" exporter="Lila Modeler"`);
});

describe('an IRI with an entity of the file', () => {
  const xml = model('xmlns:o="http://&host;/x"', '<o:thing/>', '<!DOCTYPE bpmn:definitions SYSTEM "e.dtd">\n');

  it.each([
    ['en', 'a namespace IRI uses the entity "&host;"'],
    ['es', 'un IRI de espacio de nombres usa la entidad "&host;"'],
  ] as const)('is not written (%s)', async (locale, message) => {
    await expect(editBpmn(xml, [{ op: 'rename', id: 'T', name: 'R' }], { locale })).rejects.toThrow(message);
  });

  it('is refused by the other writes too', async () => {
    await expect(annotateElement(xml, 'T', { documentation: 'd' })).rejects.toThrow('iriEntity');
    await expect(roundTripXml(xml)).rejects.toThrow('iriEntity');
  });
});
