/** #1099: the service worker does not precache Studio, so whoever stays in Classic never downloads it. */
import { expect, it } from 'vitest';
import { precacheList } from '../serviceWorker';

it('leaves Studio’s own files out of the precache list, and nothing else', () => {
  const files = ['assets/ShellStudio-a1B2.js', 'assets/ShellStudio-c3D4.css', 'assets/index-e5.js', 'assets/ShellClasico-f6.js', 'index.html'];
  expect(precacheList(files)).toEqual(['./', 'assets/ShellClasico-f6.js', 'assets/index-e5.js']);
});
