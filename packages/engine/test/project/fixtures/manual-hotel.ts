/**
 * The "Insights Hotel" as the fixture of the report issues (#984–#987, `docs/EXAMPLES_POLICY.md`:
 * invented names): three processes get a diagram, one document an attachment, and the leaky
 * variant puts a person's id wherever a role belongs.
 */
import { annotateElement, type Annotations } from '../../../src/bpmn/index.js';
import { autoLayout } from '../../../src/bpmn/layout.js';
import { processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { BEN_CARTER, DANA_KOWAL, INSIGHTS_CATALOG, insightsHotelRepository, REGISTRATION_CARD } from './insights-hotel.js';
import { OVERBOOKING } from './risk-hotel.js';

const SHA = 'a'.repeat(64);
const ATTACHMENT = { file: `attachments/${SHA}.pdf`, name: 'ana-rivera-cv.pdf', mediaType: 'application/pdf', size: 1234, sha256: SHA };

const MANUAL_CATALOG: readonly CatalogObject[] = INSIGHTS_CATALOG.map((object) =>
  object.id === REGISTRATION_CARD ? { ...object, attachment: ATTACHMENT } : object);

async function withModel(document: ProjectDocument, slug: string, change: (xml: string) => Promise<string>): Promise<ProjectDocument> {
  const processes = await Promise.all(processesOf(document).map(async (process) =>
    process.slug === slug ? { ...process, model: { ...process.model, xml: await change(process.model.xml) } } : process));
  return withProcesses(document, processes, { repository: true });
}

/** `check-in`, `billing` and `check-out` laid out; `archive` stays without a diagram. */
export async function manualHotelRepository(catalog: readonly CatalogObject[] = MANUAL_CATALOG): Promise<ProjectDocument> {
  let document = await insightsHotelRepository(catalog);
  for (const slug of ['check-in', 'billing', 'check-out']) document = await withModel(document, slug, autoLayout);
  return document;
}

/** The manual hotel with Ben Carter and Dana Kowal where roles belong. */
export async function leakyHotelRepository(): Promise<ProjectDocument> {
  const catalog = MANUAL_CATALOG.map((object) =>
    object.id === OVERBOOKING || object.id === REGISTRATION_CARD ? { ...object, ownerRef: BEN_CARTER } : object);
  const responsibilities: Annotations['responsibilities'] = [{ type: 'R', roleRef: DANA_KOWAL }];
  return withModel(await manualHotelRepository(catalog), 'check-in', (xml) => annotateElement(xml, 'Task_Verify', { responsibilities: responsibilities! }));
}
