#!/usr/bin/env node
/**
 * The thresholds of `docs/design/workspace/tools/check-craft.mjs` (#1101) on any page given:
 * contrast (4.5 : 1 text, 3 : 1 large text and field boundaries), targets of 24 × 24 px (a
 * `display: inline` link among text excepted, WCAG 2.5.8), a name on every control (the one
 * Chromium gives assistive technology; a placeholder alone is not one), no text under 11 px, no
 * sideways scroll.
 *
 *   PLAYWRIGHT_CORE=…/playwright/index.mjs CHROME=… node tools/studio-craft.mjs [options] <url>…
 *     --themes=a,b|all      each address again per theme, added as ?theme=
 *     --viewport=1440x900
 *     --self-test           run the planted defects of `studio-craft.fixtures.html` instead
 *
 * Prints one line per finding with its theme and element. Exit 1 with findings, 2 if it could not look.
 * Contrast over a gradient or an image cannot be computed: it is printed as `not-measured` and does
 * not fail. Not looked at: disabled controls (WCAG exempts them), SVG and `::before`/`::after` text,
 * the size of `role=separator` (5 px by design 4.2), what lies behind an element without being its
 * ancestor, `opacity`, and hover or focus unless the page shows them at rest.
 */
import { pathToFileURL } from 'node:url';

const BUILT_IN = ['lila-light', 'lila-dark', 'papel', 'tieso', 'eva-01', 'akira', 'montana'];
const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const urls = args.filter((a) => !a.startsWith('--'));
const selfTest = args.includes('--self-test');
if (selfTest) urls.splice(0, urls.length, new URL('studio-craft.fixtures.html', import.meta.url).href);
if (urls.length === 0) {
  console.error('usage: node tools/studio-craft.mjs [--themes=all] [--viewport=WxH] [--self-test] <url>…');
  process.exit(2);
}
// The fixtures hide a label under 820 px, so they are looked at in a narrow window.
const [width, height] = (selfTest ? '640x360' : option('viewport') ?? '1440x900').split('x').map(Number);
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
  // `null` when a gradient or an image paints the ground: there is no one colour to compare with.
  const ground = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      if (getComputedStyle(e).backgroundImage !== 'none') return null;
      const c = rgba(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    return layers.reduceRight((under, c) => over(c, under), [255, 255, 255]);
  };
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    // `checkVisibility` also knows what a closed `<details>` or `content-visibility` keeps out.
    return el.checkVisibility({ visibilityProperty: true }) && box.width > 1 && box.height > 1;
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
    if (!under) { add('not-measured', el, `${what}contrast over a gradient or an image`); return; }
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
  // A link of running text: `display: inline`, with text beside it that is not another control's.
  const inText = (el) => {
    if (!el.matches('a[href], [role=link], .link') || getComputedStyle(el).display !== 'inline') return false;
    let block = el.parentElement;
    while (block && getComputedStyle(block).display === 'inline') block = block.parentElement;
    if (!block) return false;
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const control = texts.currentNode.parentElement.closest(CONTROLS);
      if (texts.currentNode.data.trim() && (!control || control.contains(block))) return true;
    }
    return false;
  };
  const controls = [];
  for (const el of document.querySelectorAll(CONTROLS)) {
    if (!shown(el)) continue;
    // Its name is asked of the browser afterwards.
    el.dataset.craft = controls.length;
    controls.push(describe(el));
    // A check box or a radio button is pressed through its label too.
    const target = el.matches('[type=checkbox], [type=radio]') ? el.closest('label') ?? el : el;
    const box = target.getBoundingClientRect();
    if (!el.matches('[role=separator]') && !inText(el) && (box.width < 23.5 || box.height < 23.5)) {
      add('target', el, `${Math.round(box.width * 10) / 10} × ${Math.round(box.height * 10) / 10} px, needs 24 × 24`);
    }
    if (!el.matches('input, select, textarea') || el.matches('[type=checkbox], [type=radio], [type=range]')) continue;
    if (el.placeholder && !el.value) text(el, 'placeholder, ', getComputedStyle(el, '::placeholder').color);
    else text(el, 'field, ');
    const style = getComputedStyle(el);
    const border = rgba(style.borderTopColor);
    if (off(el) || parseFloat(style.borderTopWidth) === 0 || border[3] === 0) continue;
    const outside = ground(el.parentElement);
    if (!outside) { add('not-measured', el, 'boundary over a gradient or an image'); continue; }
    const got = ratio(over(border, outside), outside);
    if (got < 3) add('boundary', el, `${got.toFixed(2)} : 1, needs 3`);
  }

  for (const el of [document.documentElement, document.body, ...document.querySelectorAll('.studio')]) {
    const room = el === document.documentElement || el === document.body ? window.innerWidth : el.clientWidth;
    if (el.scrollWidth > room + 1) add('sideways-scroll', el, `${el.scrollWidth} px in ${room}`);
  }
  return { found, controls };
}

/** The controls Chromium gives no name: its own computation, hidden text and `aria-labelledby` included. */
async function nameless(context, page, controls) {
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const found = [];
  for (const [i, element] of controls.entries()) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-craft="${i}"]` });
    const { nodes: [node] } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const from = node.name?.sources?.find((s) => s.value?.value && !s.superseded);
    if (!node.name?.value?.trim() || from?.attribute === 'placeholder') {
      found.push({ check: 'name', element, detail: 'a control without a name' });
    }
  }
  return found;
}

/** `data-expect="check …"` on an element of the fixtures, against what was found on it. */
async function selfCheck(page, found) {
  const expected = await page.evaluate(() => [...document.querySelectorAll('[data-expect]')]
    .flatMap((el) => el.dataset.expect.split(' ').map((check) => `${check} #${el.id}`)));
  const got = found.map((f) => `${f.check} #${f.element.match(/#([\w-]+)/)?.[1] ?? f.element}`);
  const missed = expected.filter((e) => !got.includes(e));
  const extra = got.filter((g) => !expected.includes(g));
  console.log(`# self-test: ${expected.length} planted, missed: ${missed.join(', ') || 'none'}; not planted: ${extra.join(', ') || 'none'}`);
  return missed.length + extra.length === 0;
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
    const { found, controls } = await page.evaluate(look);
    found.push(...await nameless(context, page, controls));
    const failed = found.filter((f) => f.check !== 'not-measured').length;
    total += failed;
    for (const f of found) console.log(`${theme}  ${f.check}  ${f.element}  ${f.detail}`);
    console.log(`# ${url.href} (${width}×${height}): ${failed} finding(s), ${found.length - failed} not measured`);
    if (selfTest && !await selfCheck(page, found)) process.exitCode = 1;
    await context.close();
  }
  if (!selfTest) process.exitCode = total ? 1 : 0;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  await browser?.close();
}
