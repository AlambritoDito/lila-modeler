// The types Studio is built on (#1084, design 4.8 "Types"). Types, and the one constant with them;
// `keyOf` and `refOf` are in `refs.ts`. Only the owner of the shell changes this file.
import type { ElementEdit } from '@lila-modeler/engine/bpmn';
import type {
  CATALOG_TYPES, CatalogBatchResult, CatalogEditsResult, CatalogOperationResult, ProjectDocument,
} from '@lila-modeler/engine/project';
import type { ReferenceChanges } from '../catalogDelete';
import type { MapCanvasHandle } from '../mapa/MapCanvas';
import type { ScenarioPanelProps } from '../ScenarioPanel';

export type ObjectType = (typeof CATALOG_TYPES)[number];
// 'role' | 'unit' | 'system' | 'document' | 'position' | 'person' | 'risk-scale' | 'risk' | 'control' | 'kpi' | 'product' | 'data-entity'
// Read from the engine: a new type reaches the addresses, the lists and the inspector without touching this file.

/** Something with an identity. */
export type Ref =
  | { readonly kind: 'process'; readonly process: string }                       // its slug
  | { readonly kind: 'element'; readonly process: string; readonly id: string }  // BPMN id
  | { readonly kind: 'map'; readonly map: string }
  | { readonly kind: 'map-node'; readonly map: string; readonly id: string }
  | { readonly kind: 'object'; readonly type: ObjectType; readonly id: string };

/** The same as text, to compare, to index and to store. Slugs and ids have no '/'. */
export type RefKey =
  | `process:${string}` | `element:${string}/${string}`
  | `map:${string}` | `map-node:${string}/${string}`
  | `${ObjectType}:${string}`;

/**
 * `items` has several only when all are elements of one process or nodes of one map.
 * `primary` is the last one chosen and is always in `items`; the inspector, Where used
 * and the trail follow it. Empty: { primary: null, items: [] }.
 */
export interface Selection { readonly primary: Ref | null; readonly items: readonly Ref[] }

export type ViewId = 'home' | 'elements' | 'raci' | 'process-tree' | 'org' | 'register'
  | 'heatmap' | 'risk-control' | 'import';
/** A document tab. Written as in 2.2; read back by `addressOf(hash)`, null when unknown: no tab, and a notice says why. */
export type Address =
  | { readonly doc: 'process'; readonly process: string; readonly facet: 'diagram' | 'text' | 'card' }
  | { readonly doc: 'results'; readonly process: string }
  | { readonly doc: 'map'; readonly map: string; readonly facet: 'canvas' | 'list' }
  | { readonly doc: 'object'; readonly type: ObjectType; readonly id: string }
  | { readonly doc: 'list'; readonly type: ObjectType | 'process' }
  | { readonly doc: 'view'; readonly view: ViewId };

/** Back and Forward: places, not changes. 50 at most. */
export interface Visit { readonly address: Address; readonly half: 0 | 1; readonly selection: Selection }

/** Undo and Redo: changes, not places. */
export interface HistoryEntry {
  readonly id: number;
  readonly label: string;            // already in the language of the interface: "Give File documents a role"
  readonly at: Ref | null;           // what undo selects, where it can be seen
  readonly parts: readonly Change[]; // undone from the last to the first
}
/** Path of a file inside the .lila: `processes/archive/model.bpmn`, `catalog/role/<id>.json`, `records/kpi-observation/<id>.json`, `lila-project.json`… Never a run. */
export type ProjectFile = string;
/** Grows with every change of that file; undo returns to the earlier one. Never reused. */
export type Version = number;
/** Undone only when `file`, and `modeler` where there is one, are at `to`; redone only when they are at `from`. */
export type Change =
  | { readonly on: 'canvas'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly modeler: number } // one command of that modeler, or canvas of a map; the number is never reused
  | { readonly on: 'in-place'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly modeler: number; readonly changes: InPlace; readonly revert: InPlace } // outside the commandStack
  | { readonly on: 'text'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly before: string | null; readonly after: string | null };
/** One of a map's own fields, as its panel writes it: an empty `description` removes it. */
export type MapOwnFields = { readonly name: string } | { readonly description: string };
/** The references of a diagram that a catalog change rewrites, or a field of a map: both keep the ⌘Z of their canvas. */
export type InPlace = ReferenceChanges | MapOwnFields;
export const HISTORY_LIMITS = { entries: 100, bytes: 268_435_456, modelers: 12 } as const; // bytes: 2 per character, equal texts once
/** Selects `ref` in this view and scrolls to it. False when the view does not contain it; it never opens anything. */
export type Reveal = (ref: Ref) => boolean;

export type PanelId = 'navigator' | 'shapes' | 'scenario' | 'inspector' | 'summary'
  | 'results' | 'elements' | 'uses' | 'problems' | 'help';
export type Side = 'left' | 'right' | 'bottom';
export interface Dock {
  readonly size: number; readonly open: boolean;
  readonly groups: readonly { readonly panels: readonly PanelId[]; readonly active: number; readonly flex: number }[]; // 0 to 2
}
export type BuiltIn = 'model' | 'simulate' | 'results' | 'repository' | 'risks' | 'read';
export interface Layout {
  readonly id: BuiltIn | `user-${string}`;
  readonly name?: string;            // only the user's; the six take theirs from the catalog of texts
  readonly docks: Readonly<Record<Side, Dock>>;
  readonly detached: readonly PanelId[];
}
/** `lila.espacio`. Another `v` or a damaged value: defaults. */
export interface StoredLayouts { readonly v: 1; readonly current: Layout['id']; readonly layouts: readonly Layout[]; readonly folded: readonly string[] }

/** The one way to move. A click selects; `open` opens its document; `beside` in the other half. */
export type Go = (target: Ref | Address, how?: { readonly open?: boolean; readonly beside?: boolean; readonly add?: boolean }) => void;

/** One element, as the `Elements` table and `annotateElements` write it: each key given replaces that part. */
export type ElementChange = Omit<ElementEdit, 'elementId'>;
/** One catalog operation: pure, from the document as it is when its turn comes. It throws the engine's `CatalogError`. */
export type CatalogOperation = (document: ProjectDocument) =>
  CatalogOperationResult | CatalogBatchResult | CatalogEditsResult | Promise<CatalogOperationResult>;
/** What the scenario panel and its steps hand up: the whole new content of the scenario file (its delta). */
export type ScenarioChange = Parameters<ScenarioPanelProps['onCambio']>[1];
/** The writes of the map editor's panel: one node, as `cambiarNodo` of its canvas takes it, or a field of the map. */
export type MapChange =
  | { readonly node: string; readonly change: Parameters<MapCanvasHandle['cambiarNodo']>[1] }
  | MapOwnFields;

/** The one way to write. False: refused, with the reason to show next to the field. */
export type Written = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly retry: boolean };
export interface Edit {
  element(ref: Ref & { kind: 'element' }, change: ElementChange): Promise<Written>;
  object(change: CatalogOperation): Promise<Written>;
  scenario(process: string, file: string, change: ScenarioChange): Promise<Written>;
  map(map: string, change: MapChange): Promise<Written>;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

/** What every panel receives. It takes nothing from App and shows no dialog of its own. */
export interface PanelProps {
  readonly project: ProjectDocument; readonly selection: Selection;
  readonly process: string | null;   // the current one: of the half in use, or the last one that was
  readonly go: Go; readonly edit: Edit; readonly readOnly: boolean;
  readonly onReveal: (reveal: Reveal) => () => void; // registers it while mounted; undo asks in order
}
/** A view in the centre: also where it is, and a state to keep (sort, filter, scroll), JSON, 4 KB at most. */
export interface ViewProps<S = unknown> extends PanelProps {
  readonly address: Address; readonly state: S | null; readonly onState: (state: S) => void;
}
