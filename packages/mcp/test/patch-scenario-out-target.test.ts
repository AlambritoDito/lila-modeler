/**
 * #1362: `patch_scenario` refuses a file it cannot replace before reading it. A read of a pipe
 * blocks the whole server, so each pipe here has a writer waiting on it: a server that opened it
 * gets an answer instead of hanging the test, and the writer ends.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createServer } from '../src/server.js';

const scenario = fileURLToPath(new URL('../../../examples/pedido/as-is.scenario.json', import.meta.url));
const patch = [{ op: 'replace', path: '/run/replications', value: 2 }];

let client: Client;
let scratch: string;
let writer: ChildProcess | undefined;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-out-'));
});

afterEach(async () => {
  writer?.kill('SIGKILL');
  writer = undefined;
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('patch_scenario on a destination that is a pipe', () => {
  test.each(['a pipe', 'a link to a pipe', 'a pipe in a project folder', 'the scenario itself, in place'])(
    '%s is refused without being opened',
    async (what) => {
      const folder = join(scratch, 'out');
      mkdirSync(folder);
      if (what.endsWith('project folder')) writeFileSync(join(folder, 'lila-project.json'), '{}');
      const pipe = join(folder, 'new.scenario.json');
      execFileSync('mkfifo', [pipe]);
      let target = pipe;
      if (what.startsWith('a link')) {
        target = join(folder, 'link.scenario.json');
        symlinkSync(pipe, target);
      }
      const before = readdirSync(folder);
      writer = spawn('sh', ['-c', 'printf "{}" > "$0"', pipe]);

      const args = what.startsWith('the scenario') ? { scenario: target, patch } : { scenario, patch, saveTo: target };
      for (const dryRun of [false, true]) {
        const result = await client.callTool({ name: 'patch_scenario', arguments: { ...args, dryRun } });
        expect(result.isError).toBe(true);
        expect((result.content as { text: string }[])[0]!.text).toBe(
          `patch_scenario: cannot write ${target}: it is not a regular file (a device, a pipe or a socket); nothing was written.`,
        );
      }
      await new Promise((done) => setTimeout(done, 200));
      expect(writer.exitCode).toBeNull();
      expect(lstatSync(pipe).isFIFO()).toBe(true);
      expect(readdirSync(folder)).toEqual(before);
    },
    20_000,
  );
});
