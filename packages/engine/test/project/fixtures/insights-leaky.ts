/**
 * The Insights Hotel with a person's id written where something else is expected (#993), in catalog
 * fields and in a model: what `lila insights` and its MCP tools must not print.
 */
import { annotateElement } from '../../../src/bpmn/index.js';
import { encodeLila, processesOf, withProcesses, type CatalogObject, type ProjectDocument } from '../../../src/project/index.js';
import { BEN_CARTER, INSIGHTS_CATALOG, insightsHotelRepository, PROPERTY_SYSTEM, REGISTRATION_CARD } from './insights-hotel.js';
import { RECEPTION_DESK, RECEPTIONIST } from './hotel.js';
import { CARD_FRAUD } from './risk-hotel.js';

/** `person` is the id Ben Carter has in the copy. */
export async function leakyHotelRepository(person: string = BEN_CARTER): Promise<ProjectDocument> {
  const changes = new Map<string, Record<string, unknown>>([
    [CARD_FRAUD, { ownerRef: person, controlRefs: [person], scaleRef: person }],
    [REGISTRATION_CARD, { ownerRef: person, attributes: [{ name: 'contact', value: person }] }],
    [PROPERTY_SYSTEM, { ownerRef: person }],
    [RECEPTION_DESK, { parentRef: person }],
    [RECEPTIONIST, { unitRef: person, poolLinks: [{ process: person, pool: person }] }],
    [BEN_CARTER, { id: person }],
  ]);
  const catalog = INSIGHTS_CATALOG.map((o): CatalogObject => ({ ...o, ...changes.get(o.id) }));
  const document = await insightsHotelRepository(catalog);
  const processes = [...processesOf(document)];
  const at = processes.findIndex((p) => p.slug === 'check-in');
  const process = processes[at]!;
  let xml = await annotateElement(process.model.xml, 'Task_Verify', {
    responsibilities: [{ type: 'R', roleRef: person }],
    refs: { systemRef: [person], input: [person], riskRef: [person, CARD_FRAUD], controlRef: [person] },
  });
  xml = xml.replace(/calledElement="[^"]*"/, `calledElement="${person}"`);
  processes[at] = { ...process, model: { ...process.model, xml } };
  return withProcesses(document, processes, { repository: true });
}

export const leakyHotelLila = async (person?: string): Promise<Uint8Array<ArrayBuffer>> => encodeLila(await leakyHotelRepository(person));
