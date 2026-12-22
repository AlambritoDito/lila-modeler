/**
 * The check page of #1103: the documents of Studio on a made-up project. Served by `vite dev` at
 * `/src/studio/docs/demo.html`; nothing imports it, so it is not in the build.
 */
import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProjectDocument } from '@lila-modeler/engine/project';
import type { Address } from '../contracts';
import { hashOf, HOME } from './address';
import { createDocs, historyKey } from './docs';
import { docKey, shown, type HalfIndex } from './tabs';
import { noticeText, textos } from './textos';

const slugs = ['check-in', 'check-out', 'billing', 'housekeeping'];
const projectWith = (names: readonly string[]): ProjectDocument => ({
  version: 1, id: 'demo', name: 'Demo', model: { id: 'm', name: 'model.bpmn', xml: '', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [],
  process: { slug: names[0]!, name: names[0]! },
  processes: names.slice(1).map((slug) => ({ slug, name: slug, model: { id: 'm', name: 'model.bpmn', xml: '', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] })),
  catalog: [{ type: 'role', id: 'rol-1', name: 'Receptionist', revision: 1 }],
  maps: [{ id: 'hotel', name: 'Hotel' }] as unknown as NonNullable<ProjectDocument['maps']>,
});

let present: readonly string[] = slugs;
const docs = createDocs({ project: projectWith(present), win: window, storage: localStorage });
if (navigator.userAgent.includes('Electron')) {
  window.addEventListener('keydown', (event) => { historyKey(event, docs, navigator.userAgent.includes('Mac')); });
}

const documents: readonly Address[] = [
  HOME,
  ...slugs.map((process): Address => ({ doc: 'process', process, facet: 'diagram' })),
  { doc: 'process', process: 'check-in', facet: 'card' },
  { doc: 'map', map: 'hotel', facet: 'canvas' },
  { doc: 'object', type: 'role', id: 'rol-1' },
  { doc: 'view', view: 'raci' },
];

function Demo() {
  const { tabs, selection, notice, canBack, canForward } = useSyncExternalStore(docs.subscribe, docs.get);
  const current = shown(tabs)!;
  const note = docs.viewState(current);
  const step = selection.primary?.kind === 'element' ? selection.primary.id : '';
  return (
    <main style={{ font: '14px sans-serif', padding: 12 }}>
      <p>
        {/* aria-disabled, not disabled: the focus stays on the arrow that has nowhere left to go. */}
        <button type="button" id="back" aria-disabled={!canBack} onClick={() => docs.back()}>←</button>{' '}
        <button type="button" id="forward" aria-disabled={!canForward} onClick={() => docs.forward()}>→</button>{' '}
        <code id="hash">{hashOf(current, selection)}</code>
      </p>
      <p role="status" id="notice">{notice && noticeText(notice, textos.en)}</p>
      <p>{documents.map((a) => (
        <span key={hashOf(a)}>
          <button type="button" data-open={hashOf(a)} onClick={() => docs.open(a)}>{hashOf(a)}</button>
          <button type="button" data-beside={hashOf(a)} onClick={() => docs.open(a, { beside: true })}>‖</button>{' '}
        </span>
      ))}</p>
      <div style={{ display: 'flex', gap: 12 }}>
        {([0, 1] as const).filter((h: HalfIndex) => tabs.halves[h].tabs.length > 0).map((h) => (
          <section key={h} id={`half-${h}`} style={{ flex: 1, border: '1px solid', padding: 8, borderWidth: h === tabs.active ? 3 : 1 }} onPointerDown={() => docs.focus(h)} onFocus={() => docs.focus(h)}>
            {tabs.halves[h].tabs.map((tab, index) => (
              <span key={docKey(tab)}>
                <button type="button" aria-pressed={index === tabs.halves[h].current} onClick={() => docs.show(h, index)}>{hashOf(tab)}</button>
                <button type="button" data-close={hashOf(tab)} onClick={() => docs.close(h, index)}>×</button>{' '}
              </span>
            ))}
          </section>
        ))}
      </div>
      <p>
        <label>sel <input id="sel" value={step} disabled={current.doc !== 'process'} onChange={(e) => {
          const ref = current.doc === 'process' && e.target.value ? { kind: 'element' as const, process: current.process, id: e.target.value } : null;
          docs.select({ primary: ref, items: ref ? [ref] : [] });
        }} /></label>{' '}
        <label>state <input id="state" key={hashOf(current)} defaultValue={typeof note === 'string' ? note : ''} onChange={(e) => docs.setViewState(current, e.target.value)} /></label>
      </p>
      <p>{slugs.map((slug) => (
        <button type="button" key={slug} data-toggle={slug} onClick={() => {
          present = present.includes(slug) ? present.filter((s) => s !== slug) : [...present, slug];
          docs.setProject(projectWith(present));
        }}>{present.includes(slug) ? '−' : '+'} {slug}</button>
      ))}</p>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
