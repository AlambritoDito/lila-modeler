// @vitest-environment node
/** #1236: the app's document of a version says what `lila export doc --version` says of the saved file (#1230). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { decodeLilaArchive, readVersion, versionFileReader } from '@lila-modeler/engine/project';
import { exportDocument } from '@lila-modeler/engine/project-fs';
import { versionDocument } from './exportarVersion';

// The engine's fixture, loaded without bringing it into this project's type check, which it does not pass.
const [load] = Object.values(import.meta.glob<{ versionsHotelLila: () => Promise<Uint8Array> }>(
  '../../../../packages/engine/test/project/fixtures/versions-hotel.ts',
));
const RELEASED = 'version-4k9w2m7q1z8c';
const ARCHIVED = 'constructor';

const folder = mkdtempSync(join(tmpdir(), 'lila-1236-'));
const file = join(folder, 'hotel.lila');
let bytes: Uint8Array;
beforeAll(async () => { bytes = await (await load!()).versionsHotelLila(); writeFileSync(file, bytes); });
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** The words, without the pictures: the app sends a PNG and the CLI its own SVG. */
const htmlText = (html: string): string => html.replace(/<svg[\s\S]*?<\/svg>|<img[^>]*>|<figure[\s\S]*?<\/figure>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/\n\s*\n/g, '\n');
const docxText = (docx: Uint8Array): string => new TextDecoder().decode(unzipSync(docx)['word/document.xml']!);

it.each([['1.0', RELEASED, 'en'], ['1.0', RELEASED, 'es'], ['Before the audit', ARCHIVED, 'en']] as const)('%s (%s)', async (_name, id, locale) => {
  const { document, preserved } = decodeLilaArchive(bytes);
  const { integrity, content } = await readVersion(document, versionFileReader(preserved), id);
  const saved = { card: document.versions!.find((c) => c.id === id)!, integrity, content: content! };
  const date = '2027-01-01';
  const app = async (format: 'docx' | 'html') => versionDocument(document, saved, { format, date, locale });
  const cli = async (format: 'docx' | 'html') => (await exportDocument({ file, version: id, format, date, locale })).data;
  expect(htmlText((await app('html')) as string)).toBe(htmlText((await cli('html')) as string));
  expect(docxText((await app('docx')) as Uint8Array)).toBe(docxText((await cli('docx')) as Uint8Array));
});
