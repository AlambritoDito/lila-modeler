// Shared by measure-today.mjs and measure-prototypes.mjs. The counting rule is in ../06-measurements.md.
// playwright-core is not a dependency of this repository: point PLAYWRIGHT_CORE at an installed copy
// and CHROME at a headless Chrome.
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_CORE).href);
export const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });

export async function newPage(url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options });
  // Playwright cannot answer the native file pickers; without them the app uses <input type=file>.
  await context.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForTimeout(1200);
  return page;
}

export const results = [];

/** One task: counts actions, surface changes and how often a modal covered the diagram. */
export class Task {
  constructor(id, name, page, start = 'canvas') { Object.assign(this, { id, name, page, at: start, log: [], crossings: 0, covers: 0, covered: false }); }

  /** One action (click, shortcut, typed value) on `surface`. */
  async act(surface, what, run, wait = 350) {
    await run(this.page);
    await this.page.waitForTimeout(wait);
    if (surface !== this.at) { this.crossings += 1; this.at = surface; }
    const covered = await this.page.evaluate(() => document.querySelector('dialog:modal') !== null);
    if (covered && !this.covered) this.covers += 1;
    this.covered = covered;
    this.log.push(`${surface}: ${what}`);
  }

  /** Scrolls `target` into view; one action per page scrolled, none if it was visible already. */
  async scroll(surface, what, target) {
    const pages = await target.first().evaluate((el) => {
      let box = el.parentElement;
      while (box && !((box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))
        || (box.scrollWidth > box.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(box).overflowX)))) box = box.parentElement;
      if (!box) return 0;
      const b = box.getBoundingClientRect(); const e = el.getBoundingClientRect();
      const y = e.bottom > b.bottom ? (e.bottom - b.bottom) / b.height : 0;
      const x = e.right > b.right ? (e.right - b.right) / b.width : 0;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return Math.ceil(Math.max(x, y));
    });
    for (let i = 0; i < pages; i += 1) await this.act(surface, `scroll (${what})`, async () => {}, 0);
  }

  /** Asserts the task is really done, then stores it. */
  async done(check) {
    const ok = await check(this.page);
    if (!ok) throw new Error(`${this.id}: the task did not end where it should`);
    results.push({ id: this.id, name: this.name, actions: this.log.length, crossings: this.crossings, covers: this.covers, log: this.log });
    if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await this.page.screenshot({ path: `${process.env.SHOTS}/${this.id}.png` }); }
    await this.page.context().close();
  }
}

export async function report() {
  await browser.close();
  if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 1));
  else for (const r of results) console.log(`${r.id}  ${r.actions} actions, ${r.crossings} changes of surface, ${r.covers} covered  ${r.name}\n    ${r.log.join('\n    ')}`);
}
