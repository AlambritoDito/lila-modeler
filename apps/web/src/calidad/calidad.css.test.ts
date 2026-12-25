/**
 * `app.css` is read after `calidad.css`, so a rule of ours that colours a button of the app must weigh
 * more than `.boton:hover`, or the pointer on the button takes its background and leaves our text.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const here = import.meta.dirname;
const source = (name: string): string => readFileSync(join(here, name), 'utf8');

it('every colour calidad.css gives a button of the app holds under the pointer', () => {
  // The classes these screens add next to `boton`.
  const own = new Set(readdirSync(here).filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))
    .flatMap((name) => [...source(name).matchAll(/['"`]boton ([^'"`]*)['"`]/g)])
    .flatMap((match) => match[1]!.split(' ')).filter((name) => name.startsWith('calidad-')));
  expect([...own]).toContain('calidad-vencidos');
  const rules = [...source('calidad.css').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const weak = rules
    .filter(([, , body]) => /(^|;)\s*(color|background|border-color)\s*:/.test(body!))
    .flatMap(([, selectors]) => selectors!.split(',').map((selector) => selector.trim()))
    .filter((selector) => [...own].some((name) => selector.includes(`.${name}`)))
    // Classes, attributes and pseudo-classes: `.boton:hover` has two.
    .filter((selector) => (selector.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g)?.length ?? 0) < 3);
  expect(weak).toEqual([]);
});
