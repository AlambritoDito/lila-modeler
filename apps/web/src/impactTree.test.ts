/**
 * The tree of the impact report (#1016): a drawing of the rows of `impactReport` over the synthetic
 * SIPOC Hotel (`docs/EXAMPLES_POLICY.md`), and over hand-made reports for what no fixture holds.
 */
import { impactReport, processesOf, withProcesses, type ImpactReport, type ProjectDocument } from '@lila-modeler/engine/project';
import { beforeAll, describe, expect, it } from 'vitest';
import { FRONT_OFFICE, SHIFT_SUPERVISOR } from '../../../packages/engine/test/project/fixtures/hotel.js';
import { sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { impactTree, treeRows, type ProcessName, type TreeNode } from './impactTree';

let hotel: ProjectDocument;
beforeAll(async () => { hotel = await sipocHotelRepository(); });

const names = (d: ProjectDocument): ProcessName[] => processesOf(d).map((p) => ({ slug: p.slug, id: p.id, name: p.name }));
const idOf = (d: ProjectDocument, slug: string): string => processesOf(d).find((p) => p.slug === slug)!.id!;
const all = (root: TreeNode): readonly TreeNode[] => treeRows(root, new Set()).map((r) => r.node);
/** `kind name` of each node, indented by its level. */
const drawn = (root: TreeNode): string[] => treeRows(root, new Set()).map((r) => `${'  '.repeat(r.level - 1)}${r.node.kind} ${r.node.name}${r.node.more > 0 ? ` +${r.node.more}` : ''}`);

const archiveCallsBilling = (): ProjectDocument => withProcesses(hotel, processesOf(hotel).map((p) => (p.slug !== 'archive' ? p
  : { ...p, model: { ...p.model, xml: p.model.xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" name="Call back" calledElement="Process_Billing" /></bpmn:process>') } })), { repository: true });

const report = (over: Partial<ImpactReport>): ImpactReport => ({
  subject: { type: 'system', id: 'constructor', name: 'S' }, objects: [], elements: [], processes: [], maps: [], cycles: [],
  processesRead: 1, unreadable: [], unresolvedCalls: 0, ambiguousCalls: 0, ...over,
});

describe('impactTree', () => {
  it('Front office: each object, element and map node once, a task under its nearest way in', async () => {
    const r = await impactReport(hotel, { type: 'unit', id: FRONT_OFFICE });
    expect([r.objects.length, r.elements.length, r.processes.length, r.maps.length]).toEqual([8, 4, 2, 2]);
    const root = impactTree(r, names(hotel));
    const nodes = all(root);
    const once = (kind: string): number => new Set(nodes.filter((n) => n.kind === kind).map((n) => n.key)).size;
    expect([once('object'), once('element'), once('map')]).toEqual([8, 4, 2]);
    expect(nodes.filter((n) => n.kind === 'object')).toHaveLength(8);
    expect(nodes.filter((n) => n.kind === 'element')).toHaveLength(4);
    expect(nodes.filter((n) => n.kind === 'map')).toHaveLength(2);
    expect(nodes.filter((n) => n.kind === 'cycle')).toHaveLength(0);
    const supervisor = nodes.find((n) => n.object?.id === SHIFT_SUPERVISOR)!;
    const task = supervisor.children.flatMap((heading) => heading.children).find((n) => n.element?.element === 'Task_Verify')!;
    expect(task.more).toBe(1);
  });

  it('is the same for the same report', async () => {
    const r = await impactReport(hotel, { type: 'unit', id: FRONT_OFFICE });
    expect(drawn(impactTree(r, names(hotel)))).toEqual(drawn(impactTree(await impactReport(hotel, { type: 'unit', id: FRONT_OFFICE }), names(hotel))));
  });

  it('ends on a loop of calls and cuts the step back, naming it', async () => {
    const looped = archiveCallsBilling();
    const r = await impactReport(looped, { type: 'process', id: idOf(looped, 'archive') });
    expect(r.cycles).toHaveLength(2);
    const root = impactTree(r, names(looped));
    expect(drawn(root).slice(0, 6)).toEqual([
      'subject Archive', '  process Billing', '    process Check-in', expect.any(String), expect.any(String), expect.any(String),
    ]);
    const billing = root.children.find((n) => n.kind === 'process')!;
    const cut = billing.children.filter((n) => n.kind === 'cycle');
    expect(cut.map((n) => [n.name, n.children.length, n.cycle])).toEqual([['Archive', 0, { kind: 'above' }]]);
  });

  it('counts the other ways of a process and keeps `constructor` and `__proto__` apart', () => {
    const through = (id: string) => [{ type: 'system', id, relations: ['systemRef'] }];
    const root = impactTree(report({
      objects: [{ type: 'system', id: '__proto__', name: 'P', distance: 1, through: [{ type: 'system', id: 'constructor', fields: ['dependsOnRefs'] }] }],
      elements: [
        { slug: 'constructor', element: '__proto__', elementName: 'A', processLevel: false, distance: 1, through: through('constructor') },
        { slug: 'constructor', element: 'constructor', elementName: 'B', processLevel: false, distance: 2, through: through('__proto__') },
      ],
      processes: [
        { slug: 'constructor', name: 'One', distance: 1, calls: [] },
        {
          slug: 'two', name: 'Two', distance: 2,
          calls: [{ element: 'c1', elementName: 'x', target: 'constructor' }, { element: 'c2', elementName: '', target: 'constructor' }],
        },
      ],
      cycles: [{ kind: 'system', from: '__proto__', to: 'constructor' }, { kind: 'system', from: 'constructor', to: '__proto__' }],
    }), [{ slug: 'constructor', name: 'One' }, { slug: 'two', name: 'Two' }]);
    expect(drawn(root)).toEqual([
      'subject S', '  object P', '    process One', '      element B', '    cycle S',
      '  process One', '    element A', '    process Two +1',
    ]);
    expect(all(root).find((n) => n.name === 'Two')!.calls).toEqual(['x', 'c2']);
    expect(new Set(all(root).map((n) => n.key)).size).toBe(all(root).length);
  });

  it('draws a chain of 20,000 without recursion, and a folded node hides what is under it', () => {
    const objects = Array.from({ length: 20_000 }, (_, i) => ({
      type: 'system', id: `s${i}`, name: `s${i}`, distance: i + 1,
      through: [{ type: 'system', id: i === 0 ? 'constructor' : `s${i - 1}`, fields: ['dependsOnRefs'] }],
    }));
    const root = impactTree(report({ objects }), []);
    const rows = treeRows(root, new Set());
    expect(rows).toHaveLength(20_001);
    expect(rows[20_000]).toMatchObject({ level: 20_001, parent: 19_999 });
    expect(treeRows(root, new Set([rows[1]!.node.key]))).toHaveLength(2);
    expect(treeRows(root, new Set(['subject']))).toHaveLength(1);
  });

  it('draws a process under its elements when a call reaches it no nearer', () => {
    const through = [{ type: 'system', id: 'constructor', relations: ['systemRef'] }];
    const root = impactTree(report({
      elements: ['a', 'b'].map((slug) => ({ slug, element: `t-${slug}`, elementName: slug, processLevel: false, distance: 1, through })),
      // `b` calls `a`: that way in is two steps, its own element is one.
      processes: [{ slug: 'a', name: 'A', distance: 1, calls: [] }, { slug: 'b', name: 'B', distance: 1, calls: [{ element: 'c', elementName: 'c', target: 'a' }] }],
    }), []);
    expect(drawn(root)).toEqual(['subject S', '  process a', '    element a', '  process b +1', '    element b']);
  });

  it('says a cut step goes back to a row above only when it is above', () => {
    const calls = (target: string) => [{ element: 'c', elementName: 'c', target }];
    const through = [{ type: 'system', id: 'constructor', relations: ['systemRef'] }];
    const root = impactTree(report({
      elements: ['a', 'b'].map((slug) => ({ slug, element: `t-${slug}`, elementName: slug, processLevel: false, distance: 1, through })),
      processes: [{ slug: 'a', name: 'A', distance: 1, calls: calls('b') }, { slug: 'b', name: 'B', distance: 1, calls: calls('a') }],
      cycles: [{ kind: 'call', from: 'a', element: 'c', to: 'b' }, { kind: 'call', from: 'b', element: 'c', to: 'a' }],
    }), []);
    // Side by side: neither is above the other.
    expect(all(root).filter((n) => n.kind === 'cycle').map((n) => n.cycle)).toEqual([
      { kind: 'with', parent: 'a', parentSlug: 'a' }, { kind: 'with', parent: 'b', parentSlug: 'b' },
    ]);
  });
});
