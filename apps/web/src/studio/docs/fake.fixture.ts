import type { ProjectDocument } from '@lila-modeler/engine/project';

const process = { model: { id: 'm', name: 'model.bpmn', xml: '', revision: 1 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
const name = (slug: string): string => slug.charAt(0).toUpperCase() + slug.slice(1);

/** A project with these processes (at least one), a map `hotel` and a role `constructor`. */
export function fake(slugs: readonly string[], id = 'fake'): ProjectDocument {
  return {
    version: 1, id, name: 'Fake', ...process,
    process: { slug: slugs[0]!, name: name(slugs[0]!) },
    processes: slugs.slice(1).map((slug) => ({ slug, name: name(slug), ...process })),
    catalog: [{ type: 'role', id: 'constructor', name: 'Receptionist', revision: 1 }],
    maps: [{ id: 'hotel', name: 'Hotel' }] as unknown as NonNullable<ProjectDocument['maps']>,
  };
}
