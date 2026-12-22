#!/usr/bin/env node
/**
 * The thresholds of `docs/design/workspace/tools/check-craft.mjs` (#1101) on any page given:
 * contrast (4.5 : 1 text, 3 : 1 large text and field boundaries), targets of 24 × 24 px (inline
 * links excepted, WCAG 2.5.8), a name on every control, no text under 11 px, no sideways scroll.
 *
 *   PLAYWRIGHT_CORE=…/playwright/index.mjs CHROME=… node tools/studio-craft.mjs [options] <url>…
 *     --themes=a,b|all      each address again per theme, added as ?theme=
 *     --viewport=1440x900
 *
 * Prints one line per finding with its theme and element. Exit 1 with findings, 2 if it could not look.
 * Not measured: disabled controls (WCAG exempts them), SVG text, the size of `role=separator`
 * (5 px by design 4.2), text over an image or a gradient, `opacity`, and hover or focus unless the
 * page shows them at rest.
 */
import { pathToFileURL } from 'node:url';

const BUILT_IN = ['lila-light', 'lila-dark', 'papel', 'tieso', 'eva-01', 'akira', 'montana'];
const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const urls = args.filter((a) => !a.startsWith('--'));
if (urls.length === 0) {
  console.error('usage: node tools/studio-craft.mjs [--themes=all] [--viewport=WxH] <url>…');
  process.exit(2);
}
const [width, height] = (option('viewport') ?? '1440x900').split('x').map(Number);
const themes = option('themes') === 'all' ? BUILT_IN : option('themes')?.split(',');
const targets = urls.flatMap((url) => (themes ?? [null]).map((theme) => {
  const u = new URL(url);
  if (theme) u.searchParams.set('theme', theme);
  return u;
}));

/** Runs in the page. */
function look() {
  const found = [];
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  ctx.canvas.width = ctx.canvas.height = 1;
  // Any CSS colour (`color()`, `color-mix()` results too) as [r, g, b, a].
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (c, under) => [0, 1, 2].map((i) => c[i] * c[3] + under[i] * (1 - c[3]));
  const lum = (c) => {
    const [r, g, b] = c.map((n) => { const x = n / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const ground = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = rgba(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    return layers.reduceRight((under, c) => over(c, under), [255, 255, 255]);
  };
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return el.getClientRects().length > 0 && box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== 'hidden';
  };
  const off = (el) => el.closest(':disabled, [aria-disabled="true"], [inert]') !== null;
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const cls = [...el.classList].map((c) => `.${c}`).join('');
    const text = (el.getAttribute('aria-label') || el.textContent || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
  };
  const add = (check, el, detail) => found.push({ check, element: describe(el), detail });

  const text = (el, what, colour) => {
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (size < 11) add('text-size', el, `${what}${size} px`);
    if (off(el)) return;
    const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const under = ground(el);
    const got = ratio(over(rgba(colour ?? style.color), under), under);
    if (got < need) add('contrast', el, `${what}${got.toFixed(2)} : 1, needs ${need}`);
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!walker.currentNode.data.trim() || seen.has(el) || el.closest('svg, option, script, style, noscript') || !shown(el)) continue;
    seen.add(el);
    text(el, '');
  }

  const CONTROLS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=switch], [role=slider], [role=separator][tabindex], [tabindex]:not([tabindex="-1"])';
  const named = (el) => {
    const byId = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join('');
    const inside = () => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('[aria-hidden="true"]').forEach((e) => e.remove());
      return copy.textContent + [...copy.querySelectorAll('img[alt], [aria-label]')].map((e) => e.getAttribute('alt') ?? e.getAttribute('aria-label')).join('');
    };
    // The text inside a field is its value, not its name.
    const own = el.matches('input, select, textarea')
      ? [...(el.labels ?? [])].map((l) => l.textContent).join('') + (el.matches('[type=button], [type=submit], [type=reset]') ? el.value || el.type : '')
      : inside();
    return [byId, el.getAttribute('aria-label'), own, el.getAttribute('title'), el.getAttribute('alt')].some((v) => v?.trim());
  };
  for (const el of document.querySelectorAll(CONTROLS)) {
    if (!shown(el)) continue;
    if (!named(el)) add('name', el, 'a control without a name');
    // A check box or a radio button is pressed through its label too.
    const target = el.matches('[type=checkbox], [type=radio]') ? el.closest('label') ?? el : el;
    const box = target.getBoundingClientRect();
    const inline = el.tagName === 'A' || el.classList.contains('link') ? getComputedStyle(el).display.startsWith('inline') && !el.classList.contains('alone') : false;
    if (!el.matches('[role=separator]') && !inline && (box.width < 23.5 || box.height < 23.5)) {
      add('target', el, `${Math.round(box.width * 10) / 10} × ${Math.round(box.height * 10) / 10} px, needs 24 × 24`);
    }
    if (!el.matches('input, select, textarea') || el.matches('[type=checkbox], [type=radio], [type=range]')) continue;
    if (el.placeholder && !el.value) text(el, 'placeholder, ', getComputedStyle(el, '::placeholder').color);
    else text(el, 'field, ');
    const style = getComputedStyle(el);
    const border = rgba(style.borderTopColor);
    if (off(el) || parseFloat(style.borderTopWidth) === 0 || border[3] === 0) continue;
    const outside = ground(el.parentElement);
    const got = ratio(over(border, outside), outside);
    if (got < 3) add('boundary', el, `${got.toFixed(2)} : 1, needs 3`);
  }

  for (const el of [document.documentElement, document.body, ...document.querySelectorAll('.studio')]) {
    const room = el === document.documentElement || el === document.body ? window.innerWidth : el.clientWidth;
    if (el.scrollWidth > room + 1) add('sideways-scroll', el, `${el.scrollWidth} px in ${room}`);
  }
  return found;
}

let browser;
let total = 0;
try {
  const core = process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : 'playwright-core';
  const { chromium } = await import(core);
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true });
  for (const url of targets) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', locale: 'en-US' });
    const page = await context.newPage();
    const response = await page.goto(url.href, { waitUntil: 'networkidle' });
    if (response && !response.ok()) throw new Error(`${url.href} answered ${response.status()}`);
    await page.evaluate(() => document.fonts.ready);
    const theme = url.searchParams.get('theme') ?? 'as loaded';
    const found = await page.evaluate(look);
    total += found.length;
    for (const f of found) console.log(`${theme}  ${f.check}  ${f.element}  ${f.detail}`);
    console.log(`# ${url.href} (${width}×${height}): ${found.length} finding(s)`);
    await context.close();
  }
  process.exitCode = total ? 1 : 0;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  await browser?.close();
}
