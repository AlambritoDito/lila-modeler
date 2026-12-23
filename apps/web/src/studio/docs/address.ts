// The text form of an `Address` (#1103, design 2.2): what goes after the `#`. The page's path and
// search (`?editor`) are never part of it. Segments are percent-encoded, so any id `refs.ts`
// accepts survives; reading never throws.
import { CATALOG_TYPES, processesOf, type ProjectDocument } from '@lila-modeler/engine/project';
import type { Address, Ref, Selection, ViewId } from '../contracts';

const VIEWS: readonly ViewId[] = ['home', 'elements', 'raci', 'process-tree', 'org', 'register',
  'heatmap', 'risk-control', 'import'];
/** Longer is no address: nothing the app writes comes near. */
const LIMIT = 8192;

export const HOME: Address = { doc: 'view', view: 'home' };
export const EMPTY: Selection = { primary: null, items: [] };

// A lone surrogate cannot be in a URL (`encodeURIComponent` throws) nor in an XML file.
const enc = (s: string): string => encodeURIComponent(s.replace(/\p{Cs}/gu, '\uFFFD'));
function dec(s: string): string | null {
  try { return decodeURIComponent(s); } catch { return null; }
}

/** `?sel=<id>` for an element of the process shown, `?sel=node:<id>` for a node of the map shown. */
function selOfRef(address: Address, ref: Ref | null): string {
  if (ref?.kind === 'element' && (address.doc === 'process' || address.doc === 'results') && ref.process === address.process) {
    return `?sel=${enc(ref.id)}`;
  }
  return ref?.kind === 'map-node' && address.doc === 'map' && ref.map === address.map ? `?sel=node:${enc(ref.id)}` : '';
}

export function hashOf(address: Address, selection: Selection = EMPTY): string {
  const sel = selOfRef(address, selection.primary);
  switch (address.doc) {
    case 'process': return `#/process/${enc(address.process)}${address.facet === 'diagram' ? '' : `/${address.facet}`}${sel}`;
    case 'results': return `#/results/${enc(address.process)}${sel}`;
    case 'map': return `#/map/${enc(address.map)}${address.facet === 'canvas' ? '' : '/list'}${sel}`;
    case 'object': return `#/${address.type}/${enc(address.id)}`;
    case 'list': return `#/list/${address.type}`;
    case 'view': return address.view === 'home' ? '#/' : `#/view/${address.view}`;
  }
}

function parse(path: string): Address | null {
  if (path === '') return HOME;
  const parts = path.split('/').map(dec);
  const [kind, id, facet, ...rest] = parts;
  // An id is anything non-empty without '/' (`refs.ts`); a `%2F` would smuggle one in.
  if (rest.length > 0 || parts.some((p) => p === null || p === '' || p.includes('/')) || kind == null || id == null) return null;
  if (kind === 'process') {
    if (facet === undefined) return { doc: 'process', process: id, facet: 'diagram' };
    return facet === 'text' || facet === 'card' ? { doc: 'process', process: id, facet } : null;
  }
  if (kind === 'map') {
    if (facet === undefined) return { doc: 'map', map: id, facet: 'canvas' };
    return facet === 'list' ? { doc: 'map', map: id, facet } : null;
  }
  if (facet !== undefined) return null;
  if (kind === 'results') return { doc: 'results', process: id };
  if (kind === 'view') {
    const view = VIEWS.find((v) => v === id);
    return view === undefined ? null : { doc: 'view', view };
  }
  const type = CATALOG_TYPES.find((t) => t === (kind === 'list' ? id : kind));
  if (kind === 'list') return id === 'process' ? { doc: 'list', type: id } : type === undefined ? null : { doc: 'list', type };
  return type === undefined ? null : { doc: 'object', type, id };
}

/** True when what `address` names is in `project`. Lists and views always are. */
export function exists(address: Address, project: ProjectDocument): boolean {
  switch (address.doc) {
    case 'process':
    case 'results': return processesOf(project).some((p) => p.slug === address.process);
    case 'map': return project.maps?.some((m) => m.id === address.map) ?? false;
    case 'object': return project.catalog?.some((o) => o.type === address.type && o.id === address.id) ?? false;
    case 'list':
    case 'view': return true;
  }
}

/** What a notice calls `address`: its name in `project`, else its slug or id. */
export function nameOf(address: Address, project?: ProjectDocument): string {
  switch (address.doc) {
    case 'process':
    case 'results': return (project && processesOf(project).find((p) => p.slug === address.process)?.name) || address.process;
    case 'map': return project?.maps?.find((m) => m.id === address.map)?.name || address.map;
    case 'object': return String(project?.catalog?.find((o) => o.type === address.type && o.id === address.id)?.name || address.id);
    case 'list': return address.type;
    case 'view': return address.view;
  }
}

/** The `Address` a hash names; `null` when it names none, or nothing that is in `project`. */
export function addressOf(hash: string, project?: ProjectDocument): Address | null {
  if (hash.length > LIMIT || !hash.startsWith('#/')) return null;
  const address = parse(hash.slice(2).split('?', 1)[0]!);
  return address !== null && (project === undefined || exists(address, project)) ? address : null;
}

/** The selection `?sel=` carries in `hash`, which names `address`. Empty without one. */
export function selectionOf(hash: string, address: Address): Selection {
  const at = hash.indexOf('?sel=');
  if (at < 0 || hash.length > LIMIT) return EMPTY;
  let value = hash.slice(at + 5).split('&', 1)[0]!;
  let ref: Ref | null = null;
  if (address.doc === 'map') {
    value = dec(value) ?? '';
    const id = value.startsWith('node:') ? value.slice(5) : '';
    if (id !== '' && !id.includes('/')) ref = { kind: 'map-node', map: address.map, id };
  } else if (address.doc === 'process' || address.doc === 'results') {
    const id = dec(value) ?? '';
    if (id !== '' && !id.includes('/')) ref = { kind: 'element', process: address.process, id };
  }
  return ref === null ? EMPTY : { primary: ref, items: [ref] };
}
