// The demo page of the dock (#1102): fixed panels, a fake top bar, diagram and bpmn.io mark, so that
// every move can be tried. Not part of the build.
import { StrictMode, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/500.css';
import '@fontsource/archivo/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '../../theme/tokens.css';
import '../base.css';
import './demo.css';
import { setLocale } from '../../i18n';
import { applyTheme, type Theme } from '../../theme/applyTheme';
import { aplicarColores } from '../colores';
import type { PanelId, StoredLayouts } from '../contracts';
import { Docks } from './Docks';
import { BUILT_IN, defaults, reduce, sanitise } from './modelo';
import { textos } from './textos';

const query = new URLSearchParams(location.search);
const lang = query.get('lang') === 'es' ? 'es' : 'en';
setLocale(lang);
const T = lang === 'es'
  ? { layout: 'Disposición', reset: 'Restablecer', process: 'Registro de entrada', filter: 'Filtrar', row: 'Fila', diagram: 'Diagrama', zoom: 'Ajustar' }
  : { layout: 'Layout', reset: 'Reset', process: 'Check-in', filter: 'Filter', row: 'Row', diagram: 'Diagram', zoom: 'Fit' };
const names = textos[lang].panels;

const themes = import.meta.glob<Theme>('../../theme/themes/*.json', { eager: true, import: 'default' });
const theme = themes[`../../theme/themes/${query.get('theme')}.json`] ?? themes['../../theme/themes/lila-light.json']!;
const studio = document.getElementById('studio')!;
studio.dataset.densidad = ['compacta', 'comoda'].includes(query.get('density') ?? '') ? query.get('density')! : 'normal';
applyTheme(theme);
aplicarColores(studio, theme.tokens);

function Panel({ id }: { id: PanelId }): ReactNode {
  if (query.get('broken') === id) throw new Error('A panel broken on purpose');
  return (
    <div className="demo-panel">
      <div className="demo-filter"><input className="field" aria-label={`${T.filter}: ${names[id]}`} placeholder={T.filter} /></div>
      {Array.from({ length: 40 }, (_, i) => (
        <button type="button" className="row" key={i} tabIndex={i ? -1 : 0}>
          <span className="ellipsis">{`${names[id]} · ${T.row} ${i + 1}`}</span>
        </button>
      ))}
    </div>
  );
}

function Demo(): ReactNode {
  const [state, setState] = useState<StoredLayouts>(() => {
    const stored = sanitise(defaults());
    return reduce(stored, { type: 'use', layout: (query.get('layout') ?? 'model') as StoredLayouts['current'] });
  });
  return (
    <div className="demo">
      <header className="demo-top">
        <h2>Studio</h2>
        <select
          className="field" aria-label={T.layout} value={state.current}
          onChange={(e) => setState(reduce(state, { type: 'use', layout: e.target.value as StoredLayouts['current'] }))}
        >
          {BUILT_IN.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
        <button type="button" className="btn" onClick={() => setState(reduce(state, { type: 'reset' }))}>{T.reset}</button>
      </header>
      <Docks state={state} onChange={setState} keep={['elements', 'problems']} panel={(id) => <Panel id={id} />}>
        <div className="demo-tabs">
          <div className="tabs" role="tablist" aria-label={T.diagram}>
            <button type="button" role="tab" className="tab" aria-selected="true">{T.process}</button>
          </div>
        </div>
        <div className="demo-canvas">
          <div className="demo-node">{T.process}</div>
          <div className="demo-corner">
            <button type="button" className="btn">{T.zoom}</button>
            <a className="demo-mark" href="https://bpmn.io" aria-label="bpmn.io">BPMN.iO</a>
          </div>
        </div>
      </Docks>
    </div>
  );
}

createRoot(studio).render(query.get('strict') === '0' ? <Demo /> : <StrictMode><Demo /></StrictMode>);
