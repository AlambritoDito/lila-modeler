// Runs tools/history-bench.html: the history of Studio (#1086) over two real bpmn-js modelers, with
// the export 5 s after a change and both ways a modeler can fail.
//   PLAYWRIGHT_CORE=… CHROME=… node tools/history-bench.mjs [port]
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('..', import.meta.url)),
  logLevel: 'error',
  optimizeDeps: { entries: ['tools/history-bench.html'] },
  server: { port: Number(process.argv[2] ?? 5173), strictPort: true },
});
await server.listen();
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_CORE).href);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
let result;
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(`page error: ${error.message}`));
  await page.goto(`${server.resolvedUrls.local[0]}tools/history-bench.html`);
  result = await (await page.waitForFunction(() => window.result, null, { timeout: 120_000 })).jsonValue();
  console.log(result.log.trim());
} finally {
  await browser.close();
  await server.close();
}
console.log(result?.ok ? '\nhistory bench: ok' : '\nhistory bench: FAILED');
process.exitCode = result?.ok ? 0 : 1;
