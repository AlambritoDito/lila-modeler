import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectDocument } from '@lila-modeler/engine/project';
import type { WriteReport } from '@lila-modeler/engine/project-fs';
import { createAttachmentNotice } from './avisoAdjuntos';
import { setLocale } from './i18n';

const hash = (n: number): string => n.toString(16).padStart(64, '0');
const entry = (n: number): string => `attachments/${hash(n)}.pdf`;
const report = (missing: readonly number[], damaged: readonly number[] = []): WriteReport =>
  ({ attachmentsWritten: [], attachmentsRemoved: [], attachmentsNotIncluded: missing.map(entry), attachmentsDamaged: damaged.map(entry) });
/** One document object per `[id, content, file name]`. */
const project = (id: string, ...objects: (readonly [string, number, string])[]): ProjectDocument => ({
  version: 1, id, name: id, model: { id: 'P', name: 'model.bpmn', xml: '', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [],
  catalog: objects.map(([name, n, file]) => ({
    type: 'document', id: name, name: `Doc ${name}`, revision: 1,
    attachment: { file: entry(n), name: file, mediaType: 'application/pdf', size: 1, sha256: hash(n) },
  })),
});

afterEach(() => setLocale('en'));

describe('the notice of a save about attached files (#948)', () => {
  const document = project('p', ['constructor', 1, 'form.pdf'], ['b', 1, 'form.pdf'], ['c', 2, 'plan\u202e.pdf']);

  it('names the file and its documents, not the entry, in the language of the app', () => {
    setLocale('en');
    const text = createAttachmentNotice()(document, report([1], [2]))!;
    expect(text).toContain('could not be found: "form.pdf" ("Doc constructor", "Doc b").');
    expect(text).toContain('damaged in the saved project: "plan.pdf" ("Doc c").');
    expect(text).not.toContain(hash(1));
    setLocale('es');
    expect(createAttachmentNotice()(document, report([1]))).toContain('Se guardó sin estos archivos adjuntos');
  });

  it('says each file once, per project, and again only if it was right in between', () => {
    const notice = createAttachmentNotice();
    expect(notice(document, report([1]))).toContain('form.pdf');
    expect(notice(document, report([1]))).toBeNull();
    const more = notice(document, report([1, 2]))!;
    expect(more).toContain('plan.pdf');
    expect(more).not.toContain('form.pdf');
    expect(notice(project('other', ['a', 1, 'form.pdf']), report([1]))).toContain('form.pdf');
    expect(notice(document, report([]))).toBeNull();
    expect(notice(document, report([1]))).toContain('form.pdf');
  });

  it('a save that did not measure a damaged file does not make it news again; one that replaced it does', () => {
    const notice = createAttachmentNotice();
    expect(notice(document, report([], [2]))).toContain('plan.pdf');
    expect(notice(document, report([]))).toBeNull();
    expect(notice(document, report([], [2]))).toBeNull();
    expect(notice(document, { ...report([]), attachmentsWritten: [entry(2)] })).toBeNull();
    expect(notice(document, report([], [2]))).toContain('plan.pdf');
  });

  it('is silent about an entry no document names, and shortens a long list', () => {
    const notice = createAttachmentNotice();
    expect(notice(document, report([], [9]))).toBeNull();
    const many = Array.from({ length: 13 }, (_, i) => i + 1);
    const text = notice(project('q', ...many.map((n) => [`d${n}`, n, `f${n}.pdf`] as const)), report(many))!;
    expect(text).toContain('and 3 more');
    expect(text).not.toContain('f11.pdf');
  });
});
