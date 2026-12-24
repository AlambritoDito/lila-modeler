// @vitest-environment jsdom
/** The question before evidence is lost (#1306, RM-10 § 5.3), over the engine's own refusals. */
import { attachFile, detachFile, type ProjectDocument } from '@lila-modeler/engine/project';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHOTO, qualityHotel } from '../../../../packages/engine/test/project/fixtures/quality-hotel';
import { setLocale } from '../i18n';
import { en } from '../strings.en';
import { evidenceRefusal, PreguntaEvidencia, type EvidenceRefusal } from './PreguntaEvidencia';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  setLocale('en');
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); setLocale('en'); });

const request = { id: PHOTO, name: 'a.png', size: 1 };
const attached = (document: ProjectDocument, sha256: string, dropEvidence?: boolean) =>
  attachFile(document, [], { ...request, baseRevision: document.catalog!.find((o) => o.id === PHOTO)!.revision, sha256, dropEvidence }).document;
const refusal = (operation: () => unknown): EvidenceRefusal | null => {
  try { operation(); } catch (e) { return evidenceRefusal(e); }
  return null;
};

describe('PreguntaEvidencia', () => {
  it('is what Replace and Remove are refused with, and not the same bytes again', () => {
    const first = attached(qualityHotel(), 'a'.repeat(64));
    expect(refusal(() => attached(first, 'a'.repeat(64)))).toBeNull();
    expect(refusal(() => attached(first, 'b'.repeat(64)))).toMatchObject({ records: 1, off: false });
    expect(refusal(() => detachFile(first, { id: PHOTO, baseRevision: 2 }))).toMatchObject({ records: 1 });
    expect(evidenceRefusal(new Error('other'))).toBeNull();
    expect(attached(first, 'b'.repeat(64), true).qualityRecords).toBe(first.qualityRecords);
  });

  it('shows the sentences of § 5.3 that apply, without the one for a command line, on and off', () => {
    const first = attached(qualityHotel(), 'a'.repeat(64));
    const { quality: _quality, ...off } = first;
    for (const [document, locale, expected] of [
      [first, 'en', `document/${PHOTO}: nothing was changed. It is evidence of 1 quality records. Its file will leave the project unless another document uses it.`],
      [off, 'es', `document/${PHOTO}: no se cambió nada. Es evidencia de 1 registros de calidad. Su archivo saldrá del proyecto salvo que lo use otro documento. Los registros de calidad están ocultos; se encienden en la vista «Registros de calidad» de la app.`],
    ] as const) {
      act(() => { setLocale(locale); });
      const problem = refusal(() => detachFile(document, { id: PHOTO, baseRevision: 2 }))!;
      act(() => { root.render(<PreguntaEvidencia key={locale} problem={problem} onConfirm={() => {}} onCancel={() => {}} />); });
      expect(box.querySelector('p')!.textContent).toBe(expected);
    }
  });

  it('starts at Cancel, cancels with Escape, and confirms only from its button', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const problem: EvidenceRefusal = { reason: 'is-evidence', id: PHOTO, records: 1, files: [], attachment: true, off: false };
    act(() => { root.render(<PreguntaEvidencia problem={problem} onConfirm={onConfirm} onCancel={onCancel} />); });
    expect(document.activeElement!.textContent).toBe(en.calidad.evidencias.conservar);
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect([onCancel.mock.calls.length, onConfirm.mock.calls.length]).toEqual([1, 0]);
    act(() => { [...box.querySelectorAll('button')].find((b) => b.textContent === en.calidad.evidencias.seguir)!.click(); });
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
