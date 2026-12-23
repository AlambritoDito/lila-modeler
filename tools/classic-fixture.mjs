/**
 * The inputs of the record (#1087): the synthetic Risk Hotel of the web tests as a `.lila`, with its
 * two maps, two scenarios per process, a KPI with measurements, an attachment and one role (Auditor)
 * in all four processes; a copy that would lose something on saving; one with an entry that is not
 * understood; a loose diagram to import; and a file that cannot be read.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { tsImport } from 'tsx/esm/api';

const load = (path) => tsImport(new URL(`../${path}`, import.meta.url).href, import.meta.url);
/** The timestamp `encodeLila` gives every entry. */
const MTIME = new Date(1980, 0, 2, 12, 0, 0, 0);
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, [bytes, { mtime: MTIME, level: 6 }]])));

export const KPI = 'kpi-h1w41tt1m300';

/** Writes `hotel.lila`, `lossy.lila`, `problems.lila`, `broken.lila`, `import.bpmn` and `unreadable.lila` into `folder`. */
export async function writeFixtures(folder) {
  const { riskHotelRepository } = await load('apps/web/src/RiskHotel.fixture.ts');
  const { AUDITOR } = await load('apps/web/src/RaciView.fixture.ts');
  const { encodeLila } = await load('packages/engine/src/project/lila.ts');
  const { processesOf, withProcesses } = await load('packages/engine/src/project/index.ts');
  const { hotelMapEntries } = await load('packages/engine/test/project/fixtures/maps-hotel.ts');

  const hotel = await riskHotelRepository();
  const scenarios = (xml) => {
    const elements = {};
    for (const [, id] of xml.matchAll(/<bpmn:task id="([^"]+)"/g)) elements[id] = { processingTime: { type: 'constant', value: 60 } };
    elements.Start_1 = { triggerCount: 20, interTriggerTimer: { type: 'constant', value: 30 } };
    return {
      'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn', run: { start: '2026-09-07T08:00:00Z', duration: 3600, warmup: 0, replications: 2, seed: 42, baseTimeUnit: 'min', currency: 'MXN' }, elements },
      'to-be.scenario.json': { version: 1, name: 'TO-BE', extends: 'as-is.scenario.json' },
    };
  };
  const auditor = `<lila:responsibility type="I" roleRef="${AUDITOR}"/>`;
  const processes = processesOf(hotel).map((p) => {
    let xml = p.model.xml;
    // Auditor in all four processes, so that one delete with replacement rewrites the four.
    const also = { billing: 'Task_Invoice', 'check-out': 'Task_Close' }[p.slug];
    if (also) {
      const at = xml.indexOf('</bpmn:extensionElements>', xml.indexOf(`id="${also}"`));
      xml = `${xml.slice(0, at)}${auditor}${xml.slice(at)}`;
    }
    return { ...p, model: { ...p.model, xml }, scenarios: scenarios(xml) };
  });
  const catalog = [...hotel.catalog, { type: 'kpi', id: KPI, name: 'Waiting time', revision: 1 }];
  const files = unzipSync(encodeLila(withProcesses({ ...hotel, catalog }, processes, { repository: true })));
  for (const [name, text] of Object.entries(hotelMapEntries())) files[name] = strToU8(text);
  files[`records/kpi-observation/${KPI}.json`] = strToU8(`${JSON.stringify({ formatVersion: 1, type: 'kpi-observation', id: KPI, measurements: [{ date: '2026-08-31', value: 4.6, unit: 'min', source: 'manual' }] }, null, 2)}\n`);
  const note = strToU8('Night audit: invented content.\n');
  files[`attachments/${createHash('sha256').update(note).digest('hex')}.txt`] = note;
  writeFileSync(join(folder, 'hotel.lila'), zip(files));

  // The same, with a sequence flow to an element that does not exist: saving it would drop the flow.
  // A task of its first process and one of Billing have no scenario data: opening does not add it.
  const model = 'processes/check-in/model.bpmn';
  const lossy = strFromU8(files[model]).replace('</bpmn:process>', '<bpmn:sequenceFlow id="Flow_Lost" sourceRef="Task_Greet" targetRef="Task_Gone" /></bpmn:process>');
  const without = (slug, task) => {
    const name = `processes/${slug}/as-is.scenario.json`;
    const scenario = JSON.parse(strFromU8(files[name]));
    delete scenario.elements[task];
    return { [name]: strToU8(`${JSON.stringify(scenario, null, 2)}\n`) };
  };
  writeFileSync(join(folder, 'lossy.lila'), zip({ ...files, [model]: strToU8(lossy), ...without('check-in', 'Task_Greet'), ...without('billing', 'Task_Invoice') }));

  writeFileSync(join(folder, 'problems.lila'), zip({ ...files, 'maps/map-br0k3n000001.json': strToU8('{') }));
  // The same project with a first process that is not BPMN: it is read, and then does not open.
  writeFileSync(join(folder, 'broken.lila'), zip({ ...files, [model]: strToU8('This is not BPMN.') }));
  writeFileSync(join(folder, 'import.bpmn'), strFromU8(files['processes/check-out/model.bpmn']));

  writeFileSync(join(folder, 'unreadable.lila'), 'This is not a project.\n');
}
