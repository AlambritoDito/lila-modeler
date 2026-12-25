/**
 * The fixture of #1309 as `.lila` bytes, for the tests: the quality Hotel with a saved version, the PDF of #1299 on the photo document, one excluded record file, two foreign ones, a measurement
 * and a map. `changes` adds, replaces or (`null`) removes entries. Synthetic.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createVersion, decodeLilaArchive, encodeLila, sha256Hex, versionFileReader } from '@lila-modeler/engine/project';
import { TIME, TIME_ENTRY } from '../../../../packages/engine/test/project/fixtures/measurements-hotel';
import { CHECK_IN, hotelArchive, PHOTO, QUALITY_FILES } from '../../../../packages/engine/test/project/fixtures/quality-hotel';

export const PDF = strToU8('%PDF-1.4 qa synthetic\n');
export const PHOTO_ENTRY = `catalog/document/${PHOTO}.json`;
export const BAD = 'records/quality-action/bad.json';
export const MAP_ENTRY = 'maps/map-h0t3lm4pr00t.json';

const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);

export async function copyFixture(changes: Readonly<Record<string, Uint8Array | null>> = {}): Promise<{ readonly bytes: Uint8Array; readonly pdfEntry: string }> {
  const hotel = decodeLilaArchive(hotelArchive(QUALITY_FILES));
  const saved = await createVersion(hotel.document, versionFileReader(hotel.preserved), CHECK_IN, { name: '1.0', createdAt: '2026-12-01T00:00:00Z' });
  const entries: Record<string, Uint8Array> = unzipSync(encodeLila(saved.document, hotel.preserved));
  const hash = await sha256Hex(PDF);
  const pdfEntry = `attachments/${hash}.pdf`;
  const photo = JSON.parse(strFromU8(entries[PHOTO_ENTRY]!)) as object;
  const added: Record<string, Uint8Array | null> = {
    [PHOTO_ENTRY]: json({ ...photo, attachment: { file: pdfEntry, name: 'Form.pdf', mediaType: 'application/pdf', size: PDF.length, sha256: hash } }),
    [pdfEntry]: PDF,
    'records/quality-audit/sub/x.txt': strToU8('nested'),
    'records/Quality-Audit/x.json': strToU8('{"name":"Other case"}'),
    [BAD]: strToU8('{not json'),
    [TIME_ENTRY]: strToU8(TIME),
    'records/other.txt': strToU8('other'),
    [MAP_ENTRY]: json({ formatVersion: 1, id: 'map-h0t3lm4pr00t', name: 'Hotel', revision: 1, nodes: [], links: [] }),
    ...changes,
  };
  for (const [name, bytes] of Object.entries(added)) {
    if (bytes === null) delete entries[name];
    else entries[name] = bytes;
  }
  // As a save writes it: the order and the metadata of the app.
  const { document, preserved } = decodeLilaArchive(zipSync(entries));
  return { bytes: encodeLila(document, preserved), pdfEntry };
}
