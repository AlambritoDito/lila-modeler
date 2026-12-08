/**
 * The six-entry archive of the review of RM-04 (#769, #814; the reviewer's `d12.mjs`), zipped by
 * hand with `zipSync`: a version 3 manifest (id `qa-project`, one process `front-desk`), its model,
 * a `document` object naming an attachment, the attachment itself, a `notes.md` this build does not
 * understand and a `maps/m.json`. The last three are the kept entries a save must not drop. All
 * names and contents are invented (`docs/EXAMPLES_POLICY.md`).
 *
 * `scenario` adds `processes/front-desk/as-is.scenario.json` (seven entries), so `patch_scenario`
 * has something to patch; `extra` adds more kept entries.
 */
import { createHash } from 'node:crypto';

import { strToU8, zipSync } from 'fflate';

export const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test">
  <bpmn:process id="Process_FrontDesk" isExecutable="false"><bpmn:startEvent id="S"/><bpmn:task id="T"/><bpmn:endEvent id="E"/>
  <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="T"/><bpmn:sequenceFlow id="f2" sourceRef="T" targetRef="E"/></bpmn:process>
</bpmn:definitions>`;

const json = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`);

const PDF = strToU8('%PDF-1.4 qa synthetic\n');
export const ATTACHMENT = `attachments/${createHash('sha256').update(PDF).digest('hex')}.pdf`;

/** The entries every save must keep, byte for byte. */
export const KEPT = [ATTACHMENT, 'notes.md', 'maps/m.json'] as const;

export const SCENARIO_ENTRY = 'processes/front-desk/as-is.scenario.json';

export function keptSixEntries(options: { readonly scenario?: boolean; readonly extra?: Readonly<Record<string, string>> } = {}): Record<string, Uint8Array> {
  const manifest = {
    version: 3,
    id: 'qa-project',
    name: 'Hotel',
    processes: [
      { id: 'process-4k9w2m7q1z8c', slug: 'front-desk', name: 'Front desk', model: { id: 'Process_FrontDesk', name: 'model.bpmn', revision: 1 }, scenarioRevisions: {} },
    ],
  };
  const document = {
    type: 'document',
    id: 'document-x9d2k7m4q1wa',
    name: 'Check-in form',
    revision: 1,
    attachment: { file: ATTACHMENT, name: 'Check-in form.pdf', mediaType: 'application/pdf', size: PDF.length, sha256: ATTACHMENT.slice(12, 76) },
  };
  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  entries['lila-project.json'] = json(manifest);
  entries['processes/front-desk/model.bpmn'] = strToU8(BPMN);
  if (options.scenario === true) {
    entries[SCENARIO_ENTRY] = json({
      version: 1,
      name: 'AS-IS',
      model: 'model.bpmn',
      run: { start: '2026-09-07T08:00:00Z', duration: 3600, warmup: 0, replications: 1, seed: 42, baseTimeUnit: 'min' },
      elements: { S: { triggerCount: 5, interTriggerTimer: { type: 'constant', value: 60 } }, T: { processingTime: { type: 'constant', value: 30 } } },
    });
  }
  entries['catalog/document/document-x9d2k7m4q1wa.json'] = json(document);
  entries[ATTACHMENT] = PDF;
  entries['notes.md'] = strToU8('kept note');
  entries['maps/m.json'] = strToU8('{}');
  for (const [name, text] of Object.entries(options.extra ?? {})) entries[name] = strToU8(text);
  return entries;
}

/** The archive of `keptSixEntries(options)`. */
export function keptSix(options: Parameters<typeof keptSixEntries>[0] = {}): Uint8Array {
  return zipSync({ ...keptSixEntries(options) });
}
