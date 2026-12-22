/**
 * `lila export manual|risk-report` (#988): the bytes of the engine builders, the flags, the files it
 * refuses to write over, and what the notes may say about persons.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { toDocx, toHtml } from '../src/process-document.js';
import { exportReport } from '../src/project-fs/exports.js';
import { encodeLila, processesOf, withProcesses, type ProjectDocument } from '../src/project/index.js';
import { personScrubber } from '../src/project/insights-persons.js';
import { buildRepositoryManual } from '../src/repository-manual.js';
import { buildRiskReport } from '../src/risk-report.js';
import { BEN_CARTER } from './project/fixtures/insights-hotel.js';
import { manualHotelRepository } from './project/fixtures/manual-hotel.js';

let scratch: string;
let project: string;
let out: string[];
let err: string[];

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-reports-'));
  project = join(scratch, 'hotel.lila');
  writeFileSync(project, await encodeLila(await manualHotelRepository()));
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void err.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

async function lila(...argv: string[]): Promise<number> {
  out.length = 0;
  err.length = 0;
  return main(['export', ...argv]);
}

const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

test('the same date writes the bytes of the engine builders: four files', async () => {
  const document = await manualHotelRepository();
  const date = '2026-03-01';
  for (const format of ['docx', 'html'] as const) {
    const write = format === 'docx' ? toDocx : toHtml;
    const manual = await buildRepositoryManual(document, { date, locale: 'en', format });
    const risk = await buildRiskReport(document, { date });
    const answers = [
      [await exportReport({ file: project, kind: 'manual', format, date }), manual],
      [await exportReport({ file: project, kind: 'risk-report', format, date }), risk],
    ] as const;
    for (const [answer, built] of answers) {
      expect(Buffer.from(answer.data).equals(Buffer.from(write(built.doc))), format).toBe(true);
      expect(answer.notes).toEqual(built.notes);
    }
  }
});

test('both reports: the path on stdout, the notes on stderr, the source untouched', async () => {
  const before = sha(project);
  for (const kind of ['manual', 'risk-report']) {
    for (const format of ['docx', 'html']) {
      const target = join(scratch, `${kind}.${format}`);
      expect(await lila(kind, project, '--out', target), err.join('\n')).toBe(0);
      expect(out).toEqual([`${format.toUpperCase()}: ${target.replaceAll('\\', '/')}`]);
    }
  }
  await lila('manual', project, '--out', join(scratch, 'm.docx'));
  expect(err[0]).toBe('This Word manual has no diagrams. The HTML manual and the app include them.');
  await lila('manual', project, '--out', join(scratch, 'es.docx'), '--locale', 'es');
  expect(err[0]).toMatch(/^Este manual en Word/);
  expect(readFileSync(join(scratch, 'manual.html'), 'utf8').match(/data:image\/svg\+xml;base64,/g)).toHaveLength(3);
  expect(sha(project)).toBe(before);
});

test('--process chooses chapters in project order; an unknown one is named', async () => {
  const target = join(scratch, 'two.html');
  expect(await lila('manual', project, '--out', target, '--process', 'billing', '--process', 'check-in')).toBe(0);
  const chapters = [...readFileSync(target, 'utf8').matchAll(/<h2 id="[^"]*" class="pb">([^<]*)</g)].map((m) => m[1]);
  expect(chapters.filter((text) => ['Check-in', 'Billing', 'Check-out', 'Archive'].includes(text!))).toEqual(['Check-in', 'Billing']);
  expect(await lila('manual', project, '--out', join(scratch, 'no.html'), '--process', 'nope')).toBe(1);
  expect(err.join('\n')).toContain('"nope"');
  expect(await lila('risk-report', project, '--out', join(scratch, 'no.html'), '--process', 'billing')).toBe(1);
  expect(existsSync(join(scratch, 'no.html'))).toBe(false);
});

test('an existing file needs --force, and the .lila is never written over, by any spelling', async () => {
  const target = join(scratch, 'm.html');
  writeFileSync(target, 'mine');
  const before = sha(project);
  expect(await lila('manual', project, '--out', target)).toBe(1);
  expect(readFileSync(target, 'utf8')).toBe('mine');
  expect(await lila('manual', project, '--out', target, '--force')).toBe(0);
  const link = join(scratch, 'link.html');
  symlinkSync(project, link);
  for (const kind of ['manual', 'risk-report']) {
    for (const source of [project, link, join(scratch, '.', 'hotel.lila')]) {
      expect(await lila(kind, project, '--out', source, '--format', 'html', '--force'), source).toBe(1);
      expect(err.join('\n')).toContain('is the file being exported');
    }
  }
  expect(sha(project)).toBe(before);
});

test('wrong arguments: no --out, an unknown format, not a .lila; --help says free text is printed', async () => {
  expect(await lila('manual', project)).toBe(1);
  expect(err.join('\n')).toContain('lila export manual needs --out <path>.');
  expect(await lila('risk-report', project, '--out', join(scratch, 'r.pdf'))).toBe(1);
  expect(await lila('manual', join(scratch, 'm.bpmn'), '--out', join(scratch, 'm.html'))).toBe(1);
  expect(err.join('\n')).toContain('is not a .lila project');
  expect(await lila('manual', '--help')).toBe(0);
  expect(out.join('\n')).toContain('is printed as written');
});

/** `billing` cannot be read, and the parser's message quotes a person's id. */
async function broken(): Promise<ProjectDocument> {
  const document = await manualHotelRepository();
  const processes = processesOf(document).map((p) => (p.slug !== 'billing' ? p : {
    ...p,
    model: { ...p.model, xml: p.model.xml.replace(/<\/(\w+:)?process>/, (end, ns: string = '') => `<${ns}task id="${BEN_CARTER}"/><${ns}task id="${BEN_CARTER}"/>${end}`) },
  }));
  return withProcesses(document, processes, { repository: true });
}

test('a parser message in the notes names no person, unless --persons', async () => {
  writeFileSync(project, await encodeLila(await broken()));
  for (const kind of ['manual', 'risk-report']) {
    const target = join(scratch, `${kind}.html`);
    expect(await lila(kind, project, '--out', target), err.join('\n')).toBe(0);
    expect(err.join('\n')).toContain('a person (name left out)');
    expect([...out, ...err].join('\n') + readFileSync(target, 'utf8')).not.toContain(BEN_CARTER);
    expect(await lila(kind, project, '--out', target, '--persons', '--force')).toBe(0);
    expect(err.join('\n')).toContain(BEN_CARTER);
  }
});

test('the scrubber takes whole person ids and names, and leaves other words and ids', async () => {
  const scrub = personScrubber(await manualHotelRepository(), 'en');
  expect(scrub(`Ben Carter owns <${BEN_CARTER}>; person-unknown-1. Benjamin Carterson, salesperson-x.`))
    .toBe('a person (name left out) owns <a person (name left out)>; a person (name left out). Benjamin Carterson, salesperson-x.');
});
