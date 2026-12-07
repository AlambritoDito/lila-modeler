/**
 * The process tree of a repository (#732, S6): roots, children, "used in", unresolved calls and
 * cycles shown broken. Every model is built here, so the file shares no fixture.
 */
import { describe, expect, test } from 'vitest';

import { callActivitiesOf, processTree, withProcesses } from '../../src/project/index.js';
import type { ProcessDocument, ProjectDocument } from '../../src/project/index.js';

/** A process `Process_<slug>` (or `bpmnId`) whose body is `body`. */
function model(bpmnId: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1">
  <bpmn:process id="${bpmnId}" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    ${body}
  </bpmn:process>
</bpmn:definitions>`;
}

/** `<bpmn:callActivity id="Call_<n>" calledElement="<target>" />` for every target, numbered from 1. */
function calling(...targets: string[]): string {
  return targets.map((target, i) => `<bpmn:callActivity id="Call_${i + 1}" calledElement="${target}" />`).join('\n    ');
}

function processOf(slug: string, xml: string): ProcessDocument {
  return { slug, name: slug.toUpperCase(), model: { id: slug, name: 'model.bpmn', xml, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
}

/** A repository of processes `[slug, body]`, each declaring `Process_<slug>` unless `ids` says otherwise. */
function repository(processes: readonly (readonly [string, string])[], ids: Readonly<Record<string, string>> = {}): ProjectDocument {
  const list = processes.map(([slug, body]) => processOf(slug, model(ids[slug] ?? `Process_${slug}`, body)));
  const base: ProjectDocument = { version: 1, id: 'repo', name: 'Repo', model: list[0]!.model, scenarios: {}, scenarioRevisions: {}, runs: [] };
  return withProcesses(base, list, { repository: true });
}

const leaf = (slug: string, elements: string[]) => ({ slug, elements, children: [] });

describe('callActivitiesOf', () => {
  test('lists the call activities in document order, comments and CDATA left out', () => {
    const xml = model(
      'Process_a',
      `<bpmn:callActivity id="Call_1" name=" Check &amp; pay " calledElement=" tns:Process_b " />
       <!-- <bpmn:callActivity id="Call_gone" calledElement="Process_c" /> -->
       <bpmn:documentation><![CDATA[<bpmn:callActivity id="Call_text" calledElement="Process_c" />]]></bpmn:documentation>
       <callActivity id='Call_2' name="a > b"></callActivity>`,
    );
    expect(callActivitiesOf(xml)).toEqual([
      { element: 'Call_1', name: 'Check & pay', calledElement: 'tns:Process_b' },
      { element: 'Call_2', name: 'a > b', calledElement: '' },
    ]);
  });
});

describe('processTree', () => {
  test('A calls B and C, D calls B: two roots, B under both, with its callers and paths', () => {
    const tree = processTree(repository([['a', calling('Process_b', 'Process_c')], ['b', ''], ['c', ''], ['d', calling('Process_b')]]));
    expect(tree.roots).toEqual([
      { slug: 'a', elements: [], children: [leaf('b', ['Call_1']), leaf('c', ['Call_2'])] },
      { slug: 'd', elements: [], children: [leaf('b', ['Call_1'])] },
    ]);
    expect(tree.calls).toEqual({
      a: [
        { element: 'Call_1', calledElement: 'Process_b', target: 'b' },
        { element: 'Call_2', calledElement: 'Process_c', target: 'c' },
      ],
      b: [],
      c: [],
      d: [{ element: 'Call_1', calledElement: 'Process_b', target: 'b' }],
    });
    expect(tree.usedIn['b']).toEqual({
      callers: [{ slug: 'a', element: 'Call_1' }, { slug: 'd', element: 'Call_1' }],
      paths: [['a', 'b'], ['d', 'b']],
    });
    expect(tree.usedIn['a']).toEqual({ callers: [], paths: [] });
    expect(tree.unresolved).toEqual([]);
  });

  test('several call activities from one parent to the same child are one node that lists them', () => {
    const tree = processTree(repository([['a', calling('Process_b', 'Process_c', 'Process_b')], ['b', ''], ['c', '']]));
    expect(tree.roots).toEqual([{ slug: 'a', elements: [], children: [leaf('b', ['Call_1', 'Call_3']), leaf('c', ['Call_2'])] }]);
    expect(tree.usedIn['b']).toEqual({ callers: [{ slug: 'a', element: 'Call_1' }, { slug: 'a', element: 'Call_3' }], paths: [['a', 'b']] });
  });

  test('A → B → C: the path to C goes through B; paths are listed shortest first', () => {
    const chain = processTree(repository([['a', calling('Process_b')], ['b', calling('Process_c')], ['c', '']]));
    expect(chain.roots).toEqual([{ slug: 'a', elements: [], children: [{ slug: 'b', elements: ['Call_1'], children: [leaf('c', ['Call_1'])] }] }]);
    expect(chain.usedIn['c']!.paths).toEqual([['a', 'b', 'c']]);

    const both = processTree(repository([['a', calling('Process_b', 'Process_c')], ['b', calling('Process_c')], ['c', '']]));
    expect(both.usedIn['c']!.paths).toEqual([['a', 'c'], ['a', 'b', 'c']]);
  });

  test('A → B → A: one root, and A again under B as a cycle leaf', () => {
    const tree = processTree(repository([['a', calling('Process_b')], ['b', calling('Process_a')]]));
    expect(tree.roots).toEqual([
      { slug: 'a', elements: [], children: [{ slug: 'b', elements: ['Call_1'], children: [{ slug: 'a', elements: ['Call_1'], cycle: true, children: [] }] }] },
    ]);
    expect(tree.usedIn['a']).toEqual({ callers: [{ slug: 'b', element: 'Call_1' }], paths: [] });
    expect(tree.usedIn['b']!.paths).toEqual([['a', 'b']]);
  });

  test('a process that calls itself shows itself once as a cycle leaf, and stays a root', () => {
    const tree = processTree(repository([['a', calling('Process_a', 'Process_a')], ['b', '']]));
    expect(tree.roots).toEqual([{ slug: 'a', elements: [], children: [{ slug: 'a', elements: ['Call_1', 'Call_2'], cycle: true, children: [] }] }, leaf('b', [])]);
    expect(tree.calls['a']!.map((c) => c.target)).toEqual(['a', 'a']);
    expect(tree.unresolved).toEqual([]);
  });

  test('a group that only calls itself is rooted at its first process, wherever a process it calls sits', () => {
    // c ↔ d → a ↔ b: `a` comes first in project order but `c` and `d` call into its group.
    const tree = processTree(
      repository([['a', calling('Process_b')], ['b', calling('Process_a')], ['c', calling('Process_d')], ['d', calling('Process_c', 'Process_a')]]),
    );
    expect(tree.roots.map((root) => root.slug)).toEqual(['c']);
    expect(tree.usedIn['b']!.paths).toEqual([['c', 'd', 'a', 'b']]);
    expect(tree.usedIn['d']!.paths).toEqual([['c', 'd']]);
  });

  test('a missing and an empty calledElement are unresolved, not tree nodes', () => {
    const tree = processTree(
      repository([
        ['a', `<bpmn:callActivity id="Call_1" name="Bill" calledElement="Process_Missing" />
               <bpmn:callActivity id="Call_2" calledElement="" />
               <bpmn:callActivity id="Call_3" />
               <bpmn:callActivity id="Call_4" calledElement="Process_b" />`],
        ['b', ''],
      ]),
    );
    expect(tree.unresolved).toEqual([
      { process: 'a', element: 'Call_1', name: 'Bill', calledElement: 'Process_Missing', reason: 'missing' },
      { process: 'a', element: 'Call_2', calledElement: '', reason: 'empty' },
      { process: 'a', element: 'Call_3', calledElement: '', reason: 'empty' },
    ]);
    expect(tree.roots).toEqual([{ slug: 'a', elements: [], children: [leaf('b', ['Call_4'])] }]);
    expect(tree.calls['a']!.map((c) => c.target)).toEqual([undefined, undefined, undefined, 'b']);
  });

  test('a prefixed calledElement resolves like its local part; comments and CDATA are ignored', () => {
    const tree = processTree(
      repository([
        ['a', `${calling('tns:Process_b')}
               <!-- <bpmn:callActivity id="Call_gone" calledElement="Process_c" /> -->
               <bpmn:documentation><![CDATA[<bpmn:callActivity id="Call_text" calledElement="Process_c" />]]></bpmn:documentation>`],
        ['b', ''],
        ['c', ''],
      ]),
    );
    expect(tree.calls['a']).toEqual([{ element: 'Call_1', calledElement: 'tns:Process_b', target: 'b' }]);
    expect(tree.roots.map((root) => root.slug)).toEqual(['a', 'c']);
    expect(tree.usedIn['c']).toEqual({ callers: [], paths: [] });
  });

  test('two processes declaring the same BPMN process id: the first one, flagged ambiguous', () => {
    const tree = processTree(repository([['a', calling('Process_shared')], ['b', ''], ['c', '']], { b: 'Process_shared', c: 'Process_shared' }));
    expect(tree.calls['a']).toEqual([{ element: 'Call_1', calledElement: 'Process_shared', target: 'b', ambiguous: true }]);
    expect(tree.roots).toEqual([{ slug: 'a', elements: [], children: [leaf('b', ['Call_1'])] }, leaf('c', [])]);
  });

  test('a one-process (version 1) project gives one root and nothing else', () => {
    const xml = model('Process_1', '<bpmn:task id="Task_1" />');
    const v1: ProjectDocument = { version: 1, id: 'pedido', name: 'Pedido', model: { id: 'Process_1', name: 'model.bpmn', xml, revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
    expect(processTree(v1)).toEqual({ roots: [leaf('pedido', [])], calls: { pedido: [] }, usedIn: { pedido: { callers: [], paths: [] } }, unresolved: [] });
  });

  test('every call activity of the repository is a target in calls or an entry of unresolved', () => {
    const document = repository([
      ['a', calling('Process_b', 'Process_gone', '', 'Process_a')],
      ['b', calling('x:Process_c', 'Process_a')],
      ['c', calling('Process_nowhere')],
    ]);
    const tree = processTree(document);
    const all = Object.entries(tree.calls).flatMap(([slug, calls]) => calls.map((call) => ({ slug, ...call })));
    expect(all).toHaveLength(7);
    for (const call of all) {
      const listed = tree.unresolved.some((u) => u.process === call.slug && u.element === call.element);
      expect(listed).toBe(call.target === undefined);
    }
    expect(tree.unresolved).toHaveLength(3);
  });
});
