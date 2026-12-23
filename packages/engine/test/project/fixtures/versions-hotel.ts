/**
 * The versions Hotel (RM-09, #1222), used by the issues of #918. Synthetic: `hotelPoolsRepository`
 * with the system Property system, the working draft of Check-in edited since its version 1.0, and
 * four versions: two of Check-in (one with the id `constructor`), one of Billing and one of a
 * process the repository no longer has. The cards are in the canonical form of VERSIONS § 2.2; the
 * frozen files are kept entries beside the document.
 */
import { createHash } from 'node:crypto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { autoLayout } from '../../../src/bpmn/layout.js';
import { encodeLila, processesOf, withProcesses, type ProjectDocument, type ScenarioDocument, type VersionCard, type VersionContent } from '../../../src/project/index.js';
import { HOTEL_POOLS_CATALOG, hotelPoolsRepository } from './hotel-pools.js';
import { agentToolMessages } from '../../../src/messages/agent-tools.js';

export const PROPERTY_SYSTEM = 'system-h0pms00000a1';
export const RELEASED = 'version-4k9w2m7q1z8c';
export const ARCHIVED = 'constructor';
export const BILLING_2026 = 'version-9p3x5t1r7b2d';
export const GONE = 'version-7d2k4f6h8j1m';
export const IDS = [ARCHIVED, RELEASED, GONE, BILLING_2026] as const;

export const cardEntry = (id: string): string => `records/process-version/${id}.json`;
export const frozenEntry = (id: string, name: string): string => `records/process-version/${id}/${name}`;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

function replace(text: string, from: string | RegExp, to: string): string {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`the fixture found no ${String(from)}`);
  return out;
}

export interface VersionsHotel {
  /** The repository with the working draft, without versions. */
  readonly document: ProjectDocument;
  /** The four cards, by id. */
  readonly cards: readonly VersionCard[];
  /** The 4 card files and the 7 frozen files, by entry name. */
  readonly files: Readonly<Record<string, string>>;
}

export async function versionsHotel(): Promise<VersionsHotel> {
  const base = hotelPoolsRepository([...HOTEL_POOLS_CATALOG, { type: 'system', id: PROPERTY_SYSTEM, name: 'Property system', revision: 1 }]);
  const [checkIn, billing, ...others] = processesOf(base);

  const m1 = await autoLayout(checkIn!.model.xml);
  // The working draft: a user task with a note, no `I`, a plain task for the call, the end moved.
  let draft = replace(m1, /<bpmn:task id="Task_Verify" name="Verify booking">/, '<bpmn:userTask id="Task_Verify" name="Verify booking">\n      <bpmn:documentation>Ask for the booking code.</bpmn:documentation>');
  draft = replace(draft, /(<bpmn:userTask id="Task_Verify"[\s\S]*?)<\/bpmn:task>/, '$1</bpmn:userTask>');
  draft = replace(draft, /\n *<lila:responsibility type="I" roleRef="[^"]*" \/>/, '');
  draft = replace(draft, /<bpmn:callActivity id="Call_Bill"[^>]*>([\s\S]*?)<\/bpmn:callActivity>/, '<bpmn:task id="Task_Key" name="Hand over the key">$1</bpmn:task>');
  draft = draft.replaceAll('Call_Bill', 'Task_Key');
  draft = replace(draft, 'x="807"', 'x="857"');
  draft = replace(draft, /(<bpmndi:BPMNEdge[^>]*bpmnElement="Flow_5"[\s\S]*?)x="807"/, '$1x="857"');

  const asIs = checkIn!.scenarios['as-is.scenario.json'] as { elements: Record<string, ScenarioDocument> };
  const toBe = checkIn!.scenarios['to-be.scenario.json']!;
  const { Call_Bill: _call, ...elements } = asIs.elements;
  const draftAsIs = {
    ...asIs,
    elements: {
      ...elements,
      Task_Verify: { ...elements['Task_Verify'], processingTime: { type: 'triangular', min: 120, mode: 150, max: 400 } },
      Task_Key: { processingTime: { type: 'constant', value: 60 } },
    },
  };
  const document = withProcesses(base, [
    {
      ...checkIn!,
      model: { ...checkIn!.model, xml: draft, revision: 2 },
      scenarios: { 'as-is.scenario.json': draftAsIs, 'to-be.scenario.json': toBe },
      scenarioRevisions: { 'as-is.scenario.json': 2, 'to-be.scenario.json': 2 },
    },
    billing!,
    ...others,
  ]);

  const audited = replace(
    replace(m1, 'name="Verify booking"', 'name="Check booking"'),
    /(<bpmn:task id="Task_Verify"[\s\S]*?)(\n *<\/bpmn:extensionElements>)/,
    `$1\n        <lila:systemRef ref="${PROPERTY_SYSTEM}" />$2`,
  );
  const nightAudit = replace(replace(billing!.model.xml, 'name="Billing"', 'name="Night audit"'), 'name="Issue invoice"', 'name="Close the day"');

  const files: Record<string, string> = {};
  const card = (fields: Omit<VersionCard, 'formatVersion' | 'type' | 'files'>, frozen: Readonly<Record<string, string>>): VersionCard => {
    const { id, process, processName, name, createdAt, state, releasedOn, validUntil, note } = fields;
    const made = {
      formatVersion: 1 as const,
      type: 'process-version' as const,
      id, process, processName, name, createdAt, state,
      ...(releasedOn === undefined ? {} : { releasedOn }),
      ...(validUntil === undefined ? {} : { validUntil }),
      ...(note === undefined ? {} : { note }),
      files: Object.entries(frozen).map(([file, text]) => ({ name: file, size: strToU8(text).length, sha256: digest(text) })),
    };
    files[cardEntry(id)] = json(made);
    for (const [file, text] of Object.entries(frozen)) files[frozenEntry(id, file)] = text;
    return made;
  };
  const ofCheckIn = { process: checkIn!.id!, processName: 'Check-in' };
  const cards = [
    card(
      { id: ARCHIVED, ...ofCheckIn, name: 'Before the audit', createdAt: '2026-11-02T08:15:00.000Z', state: 'archived', releasedOn: '2026-11-03' },
      { 'model.bpmn': audited, 'as-is.scenario.json': json(asIs) },
    ),
    card(
      {
        id: RELEASED, ...ofCheckIn, name: '1.0', createdAt: '2026-12-02T09:30:00.000Z', state: 'released',
        releasedOn: '2026-12-04', validUntil: '2027-12-31', note: 'First version with the new payment step.',
      },
      { 'model.bpmn': m1, 'as-is.scenario.json': json(asIs), 'to-be.scenario.json': json(toBe) },
    ),
    card(
      { id: GONE, process: 'process-h9n1ghtaud1t', processName: 'Night audit', name: '2025', createdAt: '2026-10-01T07:00:00.000Z', state: 'draft' },
      { 'model.bpmn': nightAudit },
    ),
    card(
      {
        id: BILLING_2026, process: billing!.id!, processName: 'Billing', name: 'Billing 2026',
        createdAt: '2026-12-01T16:45:00.000Z', state: 'released', releasedOn: '2026-12-01', validUntil: '2026-12-31',
      },
      { 'model.bpmn': billing!.model.xml },
    ),
  ];
  return { document, cards, files };
}

/** The archive of the fixture with `extra` entries added or replaced (a `null` one removed). */
export async function versionsHotelLila(extra: Readonly<Record<string, string | Uint8Array | null>> = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { document, files } = await versionsHotel();
  const entries = new Map<string, Uint8Array>(Object.entries(unzipSync(encodeLila(document))));
  for (const [name, bytes] of Object.entries({ ...files, ...extra })) {
    if (bytes === null) entries.delete(name);
    else entries.set(name, typeof bytes === 'string' ? strToU8(bytes) : bytes);
  }
  return zipSync(Object.fromEntries(entries)) as Uint8Array<ArrayBuffer>;
}

/** The card of the released version with an unknown member over each bound of #1080, and the reason of each. */
export function overBoundsCards(hotel: VersionsHotel): readonly (readonly [string, string, string])[] {
  const card = hotel.files[cardEntry(RELEASED)]!;
  const holding = (member: string): string => card.replace('{', () => `{"later":${member},`);
  return [
    ['nested too deep', holding(`${'['.repeat(101)}${']'.repeat(101)}${' '.repeat(1_000_000)}`),
      agentToolMessages('en').jsonTooDeep(100)],
    ['too many values', holding(`[${'{},'.repeat(1_100_000)}{}]`), agentToolMessages('en').jsonTooManyValues()],
  ];
}

/** The frozen files of version `id` as `versionContents` holds them (#1223). */
export function contentOf(hotel: VersionsHotel, id: string): VersionContent {
  const card = hotel.cards.find((c) => c.id === id)!;
  const [model, ...scenarios] = card.files.map((file) => [file.name, hotel.files[frozenEntry(id, file.name)]!] as const);
  return { model: model![1], scenarios: Object.fromEntries(scenarios) };
}

/** The entries of the fixture without the card and the files of version `id`. */
export function filesWithout(hotel: VersionsHotel, id: string): Record<string, string> {
  return Object.fromEntries(Object.entries(hotel.files).filter(([name]) => name !== cardEntry(id) && !name.startsWith(frozenEntry(id, ''))));
}

/** A version whose scenarios are called like members of every object (#762). */
export const ODD = 'version-odd000000000';
export const ODD_CONTENT: VersionContent = {
  model: '<odd/>\n',
  scenarios: { '__proto__.scenario.json': '{}\n', 'constructor.scenario.json': '{ "a": 1 }\n' },
};
export function withOddVersion(document: ProjectDocument, hotel: VersionsHotel): ProjectDocument {
  const texts = [['model.bpmn', ODD_CONTENT.model], ...Object.entries(ODD_CONTENT.scenarios)];
  const card: VersionCard = {
    ...hotel.cards.find((c) => c.id === RELEASED)!,
    id: ODD,
    files: texts.map(([name, text]) => ({ name: name!, size: strToU8(text!).length, sha256: digest(text!) })),
  };
  return { ...document, versions: [...document.versions!, card], versionContents: { [ODD]: ODD_CONTENT } };
}
export const ODD_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  [['model.bpmn', ODD_CONTENT.model], ...Object.entries(ODD_CONTENT.scenarios)].map(([name, text]) => [frozenEntry(ODD, name!), text!]),
);
