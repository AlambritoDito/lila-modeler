/** #1099: the service worker does not precache Studio, so whoever stays in Classic never downloads it. */
import { expect, it } from 'vitest';
import { precacheList } from '../serviceWorker';
import marco from './studio/ShellStudio.tsx?raw';

it('leaves Studio’s own files out of the precache list, and nothing else', () => {
  const files = ['assets/ShellStudio-a1B2.js', 'assets/ShellStudio-c3D4.css', 'assets/index-e5.js', 'assets/ShellClasico-f6.js', 'index.html'];
  expect(precacheList(files)).toEqual(['./', 'assets/ShellClasico-f6.js', 'assets/index-e5.js']);
});

/** A module that Studio and Classic both import becomes one more download of Classic's first load. */
it('the frame imports no code that Classic also holds: only types and its own CSS', () => {
  const imports = marco.split('\n').filter((l) => l.startsWith('import '));
  expect(imports.filter((l) => !/^import type |^import '\.\/base\.css';$/.test(l))).toEqual([]);
});
