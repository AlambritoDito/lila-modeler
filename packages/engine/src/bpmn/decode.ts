/**
 * The bytes of a `.bpmn` as text (#726). The one decoder of every way in: app, desktop, CLI, MCP.
 *
 * Valid UTF-8 is always read as UTF-8, whatever it declares, so it reads as it did before there was
 * a decoder (a byte-order mark included). A UTF-16 file and a declared encoding are honoured. Bytes
 * that are not UTF-8 and declare nothing are read as Windows-1252, what a Windows tool set to
 * English or Spanish writes. Every guess comes back as a `note`, so no U+FFFD gets in unnoticed.
 */

/**
 * Why a file may not read as its author wrote it: `assumed`, nothing declared the encoding;
 * `mismatch`, what it declares is not what its bytes are; `replaced`, some bytes could not be read
 * and are now U+FFFD.
 */
export interface EncodingNote {
  readonly kind: 'assumed' | 'mismatch' | 'replaced';
  /** The encoding the XML declaration names, when it names one. */
  readonly declared?: string;
  /** The encoding the text was read with. */
  readonly readAs: string;
}

export interface DecodedBpmn {
  readonly xml: string;
  readonly encoding?: EncodingNote;
}

/** 0x80-0x9F of Windows-1252. Node 22 decodes `windows-1252` as Latin-1, so they are mapped here. */
const C1 =
  '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F' +
  '\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178';

const DECLARATION = /^(\uFEFF?<\?xml\s[^>]*?\bencoding\s*=\s*["'])([A-Za-z0-9._:-]+)(["'])/;

function strict(label: string, bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined; // Invalid bytes, or a label the platform does not know.
  }
}

function windows1252(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252')
    .decode(bytes)
    .replace(/[\x80-\x9F]/g, (c) => C1.charAt(c.charCodeAt(0) - 0x80));
}

/** A text that did not come from UTF-8 is saved as UTF-8: its declaration has to say so. */
const asUtf8 = (xml: string): string => xml.replace(DECLARATION, '$1UTF-8$3');

export function decodeBpmnBytes(bytes: Uint8Array): DecodedBpmn {
  const [a, b] = bytes;
  // UTF-16: by its byte-order mark, or by the `<` that opens the document.
  const utf16 =
    (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0) ? 'utf-16le'
    : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c) ? 'utf-16be'
    : undefined;
  if (utf16 !== undefined) {
    const read = strict(utf16, bytes);
    const text = read ?? new TextDecoder(utf16, { ignoreBOM: true }).decode(bytes);
    const xml = asUtf8(text.replace(/^\uFEFF/, ''));
    return read !== undefined ? { xml } : { xml, encoding: { kind: 'replaced', readAs: 'UTF-16' } };
  }

  const bom = a === 0xef && b === 0xbb && bytes[2] === 0xbf;
  const body = bom ? bytes.subarray(3) : bytes;
  const declared = DECLARATION.exec(String.fromCharCode(...body.subarray(0, 200)))?.[2];
  const saysUtf8 = declared === undefined || /^(utf-?8|us-ascii)$/i.test(declared);

  const utf8 = strict('utf-8', bytes);
  if (utf8 !== undefined) {
    // ASCII reads the same in every encoding a declaration is likely to name.
    return saysUtf8 || !/[^\x00-\x7F]/.test(utf8.replace(/^\uFEFF/, ''))
      ? { xml: utf8 }
      : { xml: utf8, encoding: { kind: 'mismatch', declared, readAs: 'UTF-8' } };
  }

  if (!saysUtf8 && !bom) {
    if (/^(windows-1252|cp1252|iso-8859-1|latin1)$/i.test(declared)) return { xml: asUtf8(windows1252(body)) };
    const read = strict(declared, body);
    if (read !== undefined) return { xml: asUtf8(read) };
  }
  return {
    xml: asUtf8(windows1252(body)),
    encoding:
      declared === undefined && !bom
        ? { kind: 'assumed', readAs: 'Windows-1252' }
        : { kind: 'mismatch', declared: declared ?? 'UTF-8', readAs: 'Windows-1252' },
  };
}
