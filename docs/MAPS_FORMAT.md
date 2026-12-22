# The map format (RM-02): `maps/`, the drawn macroprocess map

> Read this in: [Español](es/MAPS_FORMAT.md).

**Status:** accepted on 2026-12-08 (ADR-034; proposed on 2026-12-07); the contract for the drawn macroprocess map (process
landscape) of lot A3. Nothing in this document is implemented yet unless it says "today". It
builds on [the repository contract](REPOSITORY_CONTRACT.md) (RM-01), which reserved the name
`maps/` (§ 1.1) and fixed process identity (§ 3.2) and cross-model references (§ 3.3). The sibling
contracts are RM-03 (`docs/CATALOG_TYPES.md`, ADR-035) and RM-04 (`docs/ATTACHMENTS.md`, ADR-036).
[RM-07](MAP_KINDS.md) (ADR-040) extends this format with the kind of a map and nodes that stand for
catalog objects.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "2.0.0-alpha.2" is the build at `origin/lote/a1-v2` (`59db7d91`); "1.0.2" is `origin/main`.

A **map** is a drawing a person makes: boxes for groups of processes (management, core, support, or
any other grouping), boxes for processes, lines between them and loose text. It is stored. It is
not the **process tree** (`processTree`, `packages/engine/src/project/process-tree.ts`), which is
derived from call activities and never stored. § 6 says how the two live together.

## 1. Where maps live

### 1.1 One file per map

```
maps/<id>.json        one map (section 2)
```

- A map is one JSON file directly under `maps/`, in the `.lila` and in the folder alike. `<id>` is
  the map's identity (§ 3). A repository may hold any number of maps, including none.
- **The manifest does not list maps.** They are discovered by listing `maps/`, as catalog objects
  are discovered by listing `catalog/` (RM-01 § 1.2): a list in the manifest would make every new
  map touch the one file every other edit also touches.
- **Nothing says which map is "the" map.** The app lists maps by `name` and then `id` (code point
  order). A map that no node of another map targets (§ 2.3) is a *root*; the app opens the first
  root when the user asks for "the map". When there is no root (every map is targeted, which needs
  a cycle, § 8.3), it opens the first map of that same order: lowest `name`, then lowest `id`. No
  pointer is stored (§ 14, decision 4).
- Only `maps/<name>.json` one level deep is a map. Any other entry under `maps/` (a deeper path, a
  file that does not end in `.json`) is kept silently and never read, as every entry under a
  reserved name is today (`readOtherEntry` in `packages/engine/src/project/lila.ts`). Leftover
  `*.tmp-*`, `*.prev-*` and `*.lock` files are litter (RM-01 § 1.4).
- A map carries no file bytes. Anything that needs a file (a background image, a logo) would
  reference a `document` object by id under RM-04; version 1 of the map format has no such field
  (§ 13).

### 1.2 Repository version

**A repository that has a map is version 3**, and the repository version stays 3: this contract
adds no version 4.

- Writing the first map makes a version 1 or 2 repository version 3, with the same one-time
  confirmation the first catalog object asks for today (`upgradeQuestion` in
  `apps/web/src/catalogUpgrade.ts`). `formatVersionOf` (`packages/engine/src/project/upgrade.ts`)
  must answer 3 for a document that holds a map, readable or not.
- Version 3 is also what makes a map's references possible: process ids exist only in a version 3
  manifest (RM-01 § 1.2). A version 1 or 2 repository gets fresh process ids on every open, so a
  hand-made `maps/` file in one can never resolve its process targets (§ 9.2).
- Why not version 4: § 9 shows that 2.0.0-alpha.2 keeps a map byte for byte through every save of
  the same container and never edits inside it, so RM-01 § 1.4's rule ("a new version only if an
  older reader editing around it would corrupt it") does not ask for one. The save paths where
  alpha.2 *drops* a map are listed in § 9.3, with the rule that follows from them: no build that
  reads version 3 is published until they are closed.

### 1.3 The map's own format version

Each map carries `formatVersion` (§ 2.1). This document specifies `1`.

- A reader that finds a `formatVersion` it does not know (2 or more) **refuses that map only**:
  the map is excluded, explained in `problems` (§ 8.1) and kept byte for byte, like a catalog file
  that could not be read (RM-01 § 2.4). The repository opens; every other map and process works.
- It does not refuse the repository: one map drawn with a newer build must not lock a person out
  of their processes.
- **"Kept byte for byte" holds on every save path**, including a change of container, *Save as*,
  recovery and a browser reload. That rests on the prerequisite of § 9.3 and **is false until it
  ships**: this rule is the whole forward-compatibility story of the map format, so no map code is
  built before it.
- A node of another map that targets the excluded map shows as unresolved (§ 8.2). Nothing can be
  linked to it and it cannot be deleted from the app, because this build cannot tell what it holds.
- A later format takes a new `formatVersion` only when a version 1 reader that preserves unknown
  fields (§ 2.5) would still misread or damage the map; new optional fields do not.

## 2. Schema

### 2.1 The map

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `formatVersion` | integer | yes | `1`. § 1.3. |
| `id` | string | yes | The identity (§ 3); must equal the file name without `.json`. |
| `name` | string | yes | What the UI shows. Not empty after trimming. Not a key, not unique. |
| `description` | string | no | Plain text. |
| `kind` | string | no | What the map is of; absent on a process map. [RM-07](MAP_KINDS.md) § 2. |
| `revision` | integer ≥ 1 | yes | 1 at creation, +1 on each save that changes the map's content, as for catalog objects (RM-01 § 5.4). |
| `nodes` | array of nodes (§ 2.2) | yes | May be empty. Array order is the paint order **among siblings** (§ 2.2). |
| `links` | array of links (§ 2.4) | yes | May be empty. Painted above every node, in array order. |

No timestamps and no author, for the reasons of RM-01 § 2.1. No canvas size: the extent is the
bounding box of the nodes and waypoints.

**Bounds.** A map file is at most 2,097,152 bytes (2 MiB) and holds at most 2,000 nodes and 4,000
links; every `x`, `y` and waypoint coordinate is within ±1,000,000, and every `width` and `height`
is at most 1,000,000. A map beyond any of these is **refused as a whole**: excluded, explained in
`problems` (§ 8.1) and kept byte for byte. Writers never produce one: the editor refuses the
gesture that would cross a bound.

### 2.2 Nodes

| Field | Type | Required | Kinds | Meaning |
| --- | --- | --- | --- | --- |
| `id` | string | yes | all | Unique within the map (§ 3). |
| `kind` | string | yes | all | `group`, `process`, `label` or `object` ([RM-07](MAP_KINDS.md) § 3). |
| `name` | string | see below | all | Plain text; line breaks allowed. |
| `x`, `y` | finite number | yes | all | Top-left corner, in map units, in the map's coordinate system (not relative to the parent). |
| `width`, `height` | finite number > 0 | yes | all | Size in map units. |
| `parent` | string | no | all | Id of a `group` node of the same map that contains this node. |
| `color` | string | no | `group`, `process`, `object` | A colour token (§ 2.6). |
| `category` | string | no | `group` | `management`, `core` or `support`. |
| `target` | object | no | `process`, `object` | What the node stands for (§ 2.3; for `object`, [RM-07](MAP_KINDS.md) § 3). |

- **`group`** — a container: a band or box that holds processes, labels and other groups. This is
  how "management / core / support" is drawn; `category` says which one a group is, for the text
  alternative and later filters. A group without `category` is a free grouping. A value other than
  the three is kept and treated as absent.
- **`process`** — a box that stands for a process or a macroprocess. With a `target` it opens what
  it points at; **without one it is a placeholder**: a macroprocess that has no model yet, or one
  whose model lives elsewhere. A placeholder is a normal state, not a problem, and gets no
  diagnostic.
- **`label`** — loose text. It never has a target and cannot be an end of a link.
- **`name`** is required and not empty for `label`. For `group` and for a `process` without a
  target it is optional (an unnamed box is drawn empty). For a `process` **with** a target, `name`
  is normally **absent** and the node shows the current name of the process or map it targets,
  resolved when it is drawn — so a rename shows everywhere without touching the map. A writer
  stores `name` on a targeted node only when the user typed a label of their own, and never copies
  the target's name into it.
- **Map units** are the units of BPMN DI: one unit is one CSS pixel at 100 % zoom, x grows to the
  right and y downwards.
- **Numbers.** Readers accept any finite number within the bounds of § 2.1, fractions included. A
  map nobody edited is kept byte for byte (§ 2.5), so its fractions stay. **When a map is edited,
  the whole file is rewritten canonically and every `x`, `y`, `width`, `height` and waypoint
  coordinate is rounded with `Math.round` to an integer** — on the nodes the edit did not touch
  too; a `width` or `height` that would round to 0 becomes 1. The first edit of a map with
  fractions therefore moves its nodes by less than one unit, once.
- **A field that belongs to another kind** (`target` on a group, `color` or `category` on a label,
  `category` on a process) is kept and ignored. It is not a fault.
- **Nesting** is `parent`. Geometry stays absolute, as in BPMN DI: moving a group rewrites the
  `x`/`y` of its descendants in the same command. A reader does not require a child to lie inside
  its parent's rectangle (a hand edit may leave it outside); the editor keeps it inside.
- **Paint order is hierarchical.** A node's descendants (by `parent`) are painted directly above
  it, before anything else that comes later. Among siblings — nodes with the same `parent`, or
  the roots — **array order is paint order**, back to front. So the order is a depth-first walk:
  each root in array order, each followed by its children in array order, and so on. Links are
  painted above all nodes, in array order. This is what a diagram-js canvas does (a child's
  graphics live in its parent's layer), and `renderMapSvg` must do the same (§ 11).
  - A child that precedes its parent in the array is painted above its parent like any child;
    its array position only orders it among its siblings. No diagnostic.
  - A writer never reorders the array on its own. "Bring to front" and "send to back" move the
    node **among its siblings only**; its descendants follow by the rule and are not moved in the
    array. A node that is re-parented keeps its array position. A new node is appended.
  - A node whose `parent` is ignored (`W-MAPA-PADRE`, § 8.2) is a root for this rule.
- **Shape.** Every node is a rectangle with square corners, in the app and in every export. The
  app's zero-radius rule (`apps/web/src/modernist.test.tsx`) applies to the map as to the rest of
  the UI. No shape, font, border or line-style field exists in version 1 (§ 14, decision 1).

### 2.3 What a process node targets

`target` is an object with **exactly one** of these members:

| Member | Value | Meaning |
| --- | --- | --- |
| `process` | process id | The process with that `processes[].id` in the manifest (RM-01 § 3.2). The reference of RM-01 § 3.3 to the process itself. |
| `map` | map id | Another map of the same repository: a sub-map that details this node. |

- **Always an id, never a slug, a BPMN process id or a name.** The slug is a path and the BPMN
  process id can repeat (RM-01 § 3.2).
- One field with one member, rather than two optional fields, so that "a node with two targets"
  cannot be written: activating a node always has one meaning.
- A member whose value is a string outside the id grammar of § 3 (`"Process_1"`, a slug with a
  capital) is a well-formed target that **resolves to nothing**: it is unresolved, with the same
  warning as an id that matches nothing (§ 8.2). A value that is not a string is a mistyped field
  (`W-MAPA-ELEMENTO`).
- `element` (RM-01 § 3.3: an element inside the process) and `version` (release identity, phase 7)
  are reserved. A version 1 writer does not create them; a reader keeps them and ignores them.
- **The same process may be the target of any number of nodes**, in one map or several. So may
  the same map. No diagnostic.
- A `process` node does not reference catalog objects; an `object` node does ([RM-07](MAP_KINDS.md) § 3). No node
  has an owner, role or unit field (§ 13).

### 2.4 Links

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Unique within the map, in the same namespace as node ids (§ 3). |
| `kind` | string | yes | `flow`. |
| `from` | string | yes | Id of a `process` or `group` node of this map. |
| `to` | string | yes | Id of a `process` or `group` node of this map, different from `from`. |
| `name` | string | no | Plain text drawn next to the middle of the line. |
| `waypoints` | array of `{ "x": number, "y": number }` | no | Bend points between the two ends, in order, in map units. |

- A `flow` is a directed line with an arrowhead at `to`: "the output of this one feeds that one".
  It is the only kind in version 1 (§ 14, decision 6). Two nodes may be joined by several links.
- **A link is a drawing.** It is not a sequence flow, not a call and not a dependency the engine
  knows. It never reaches the simulation, the process tree, the usage index of the catalog or any
  validation of a process (§ 6).
- **Path (normative, so every renderer draws the same line).** Let *A* and *B* be the centres of
  the rectangles of `from` and `to`, and *W₁ … Wₖ* the waypoints **as stored** (k may be 0). A
  rectangle includes its border.
  1. The link is **not drawn** when the rectangle of `from` contains *B* or the rectangle of `to`
     contains *A* (this covers a link between a group and a node inside it).
  2. The start *S* is the point where the half-line from *A* through the next point (*W₁*, or *B*
     when k = 0) meets the border of the rectangle of `from`. The end *E* is the point where the
     half-line from *B* through the previous point (*Wₖ*, or *A* when k = 0) meets the border of
     the rectangle of `to`. Each is unique. When the next or previous point *is* the centre, there
     is no direction and the link is not drawn.
  3. The polyline is *S*, *W₁ … Wₖ*, *E*. Waypoints are never moved, dropped or clipped, even one
     that lies inside either rectangle.
  4. With k = 0, when *S* is not strictly nearer to *A* than *E* is (the rectangles overlap along
     the line), nothing remains and the link is not drawn.
  A link that is not drawn by rules 1, 2 or 4 is reported (`W-MAPA-ENLACE`, § 8.2) and kept in the
  file. The ends are never stored; the arrowhead points along the last segment into *E*.
- A link has no colour of its own in version 1.

### 2.5 Canonical write and unknown fields

- A map is written as JSON with two-space indentation and a final newline, like scenarios and
  catalog objects.
- Known fields come first, in the order of the tables above (for `target`: its one member, or `type` and `object`; for a
  waypoint: `x`, `y`). **Fields a writer does not know are preserved**, after the known ones, in
  their original order — on the map, on each node, on each link and inside `target`.
- `nodes` and `links` are written in array order; a writer never sorts them (order is meaning for
  nodes, and creation order for links).
- **Unknown fields keep their order whatever their names.** A field called `__proto__` or
  `constructor`, and integer-like keys (`"10"`, `"2"`), are preserved like any other, in the order
  the file had them. An implementation therefore **cannot hold a map, a node, a link or a `target`
  in a plain JavaScript object** to carry its unknown fields: a plain object moves integer-like
  keys to the front, and assigning `__proto__` sets the prototype instead of a field (#762). It
  keeps them as an ordered list of name and value (§ 15.2).
- A rewrite is whole: when any part of a map changes, the file is written canonically from top to
  bottom (known fields first, numbers rounded as § 2.2 says).
- **A map that was not changed is written with the bytes it was read from**, in the archive and in
  the folder, as catalog objects are (`encodeLila`; `catalogObjectFiles` in `projectIO.ts`). A map
  formatted by hand is not reformatted until someone edits it. The original bytes live beside the
  document, like the bytes of catalog objects, so this too rests on the prerequisite of § 9.3.
- **Archive order.** After the attachments, maps are written sorted by entry name together with
  the preserved entries (RM-01 § 1.5), so `maps/…` sits where 2.0.0-alpha.2 already writes it and
  an untouched archive that holds maps is the same bytes under both builds. Two saves of the same
  repository still give identical bytes.
- **Folder.** A save writes the map files that changed, removes the file of a map deleted in the
  session — only a file this build read as a map — and leaves every other file under `maps/`
  alone. Map writes go in the same `commitWithRollback` as catalog objects, before the manifest
  (RM-01 § 7).

### 2.6 Colours and themes

- `color` is a **token**, not a colour value. The eight persisted names are English and stable;
  the table is normative and lives **in the engine**, so `renderMapSvg` and the editor draw the
  same colours:

  | Token | Fill | Stroke, light canvas | Stroke, dark canvas | Text |
  | --- | --- | --- | --- | --- |
  | `blue` | `#BBDEFB` | `#0D4372` | `#64B5F6` | `#0D4372` |
  | `green` | `#C8E6C9` | `#205022` | `#81C784` | `#205022` |
  | `yellow` | `#FFF59D` | `#5F4B00` | `#FFF176` | `#5F4B00` |
  | `orange` | `#FFE0B2` | `#6B3C00` | `#FFB74D` | `#6B3C00` |
  | `red` | `#FFCDD2` | `#831311` | `#E57373` | `#831311` |
  | `purple` | `#E1BEE7` | `#5B176D` | `#CE93D8` | `#5B176D` |
  | `teal` | `#B2DFDB` | `#004D40` | `#4DB6AC` | `#004D40` |
  | `grey` | `#E0E0E0` | `#424242` | `#BDBDBD` | `#424242` |

  The values are those of the palette the BPMN canvas offers today (`COLORES` in
  `apps/web/src/colores.ts`: `azul`, `verde`, `amarillo`, `naranja`, `rojo`, `morado`, `turquesa`,
  `gris`, in that order; `fill`, `stroke`, `strokeOscuro`). That palette lives in `apps/web`, has
  Spanish ids and is never persisted — BPMN stores hex values in the DI — so the engine table is
  new (§ 15.2). The fill is the same on both canvases; the text is the light-canvas stroke on
  both, because the fill behind it does not change. The paper look and the phone viewer are light
  canvases; a renderer is told which canvas it draws on and never guesses it from a colour.
- **A map never stores a theme colour**, a hex value, a CSS variable or a font. A node without
  `color` is drawn with the theme's diagram tokens (`diagram.fill`, `diagram.stroke`,
  `diagram.label`; `apps/web/src/theme/tokens.ts`), so it follows the theme. A node with `color` is
  drawn with that palette entry's fill and stroke, as a coloured BPMN element is today.
- A token this build does not know is kept and drawn as if absent.
- An export on paper (§ 11) uses the paper look: white fill and black stroke and text for nodes
  without `color`, the palette entry for the others.

### 2.7 A complete example

`maps/map-h0t3lm4pr00t.json`, a map of the synthetic "Hotel" repository
(`packages/engine/test/project/fixtures/hotel.ts`; [examples policy](EXAMPLES_POLICY.md)):

```json
{
  "formatVersion": 1,
  "id": "map-h0t3lm4pr00t",
  "name": "Hotel",
  "description": "Macroprocesses of the hotel.",
  "revision": 3,
  "nodes": [
    { "id": "node-m4n4g3m3nt01", "kind": "group", "name": "Management", "x": 40, "y": 40,
      "width": 760, "height": 140, "category": "management" },
    { "id": "node-pl4nn1ng0001", "kind": "process", "name": "Plan the season", "x": 80, "y": 80,
      "width": 160, "height": 60, "parent": "node-m4n4g3m3nt01" },
    { "id": "node-c0r3gr0up001", "kind": "group", "name": "Guest stay", "x": 40, "y": 220,
      "width": 760, "height": 160, "category": "core", "color": "blue" },
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 80, "y": 270, "width": 160, "height": 60,
      "parent": "node-c0r3gr0up001", "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-ch3ck0ut0001", "kind": "process", "x": 320, "y": 270, "width": 160,
      "height": 60, "parent": "node-c0r3gr0up001", "target": { "process": "process-h3chk0ut6d7e" } },
    { "id": "node-b4ck0ff1c301", "kind": "process", "name": "Back office", "x": 560, "y": 270,
      "width": 160, "height": 60, "parent": "node-c0r3gr0up001",
      "target": { "map": "map-b4ck0ff1c3x9" } },
    { "id": "node-n0t3l4b3l001", "kind": "label", "name": "Draft for the 2027 season", "x": 40,
      "y": 400, "width": 240, "height": 24 }
  ],
  "links": [
    { "id": "link-1n2out000001", "kind": "flow", "from": "node-ch3ck1n00001",
      "to": "node-ch3ck0ut0001" },
    { "id": "link-out2b4ck0001", "kind": "flow", "from": "node-ch3ck0ut0001",
      "to": "node-b4ck0ff1c301", "name": "invoice", "waypoints": [{ "x": 520, "y": 250 }] }
  ]
}
```

"Plan the season" is a placeholder; "Check-in" and "Check-out" show the names of their processes;
"Back office" opens the sub-map `maps/map-b4ck0ff1c3x9.json`, whose nodes target "Billing"
(`process-h2b1ll1ng4c5`) and "Archive" (`process-h4arch1v8f9g`). The example is shown wrapped for
reading; a writer puts each field on its own line.

## 3. Valid ids

| Id | Grammar | Generated as | Scope |
| --- | --- | --- | --- |
| Map id | `^[a-z0-9][a-z0-9-]{0,63}$` (RM-01 § 2.3, `isCatalogId`) | `map-<12 characters of [0-9a-z]>` | The repository's maps |
| Node id, link id | the same grammar | `node-<12…>`, `link-<12…>` | One map; nodes and links share the namespace |
| Process id (in `target.process`) | the same grammar | `process-<12…>` (RM-01 § 3.2, `newProcessId`) | The manifest |

- **Generated, never derived from the name, never changed.** A rename changes `name` only. Ids come
  from `crypto.getRandomValues`, as `newCatalogId` does. A duplicate of a map gets a new map id;
  its node and link ids may stay, since they are local to the map. Importing a map from another
  repository is out of scope (§ 13).
- Map ids are their own namespace: a map id may equal a catalog id or a process id without
  ambiguity, because every reference field says what it points at. The `map-` prefix makes it not
  happen in practice.
- Writers never create a map whose id is a reserved Windows name (`con`, `nul`, `com1`…;
  `isAdoptableId`). A reader that finds one reads it.
- A file `maps/<name>.json` whose `<name>` does not match the grammar (`maps/Hotel.json`,
  `maps/__proto__.json`) is **not a map**: it is excluded, explained in `problems` (§ 8.1) and kept
  byte for byte. It is never dropped without a diagnostic, which is what #762 reports for
  `catalog/unit/__proto__.json`.

**Ids equal to `Object.prototype` members (#762).** Of `constructor`, `__proto__`, `toString`,
`hasOwnProperty` and `valueOf`, the grammar admits only **`constructor`** (lowercase letters);
`__proto__` has underscores and the other three have capitals, so they are refused as any id
outside the grammar is. `constructor` is therefore a **valid** map id, node id, link id and
target, and must behave like any other id:

- `maps/constructor.json` is a map; a node may be called `constructor`; `{ "process":
  "constructor" }` is a well-formed target that resolves or is unresolved like any other.
- **Implementations must not look ids up in plain objects.** Indexes keyed by map id, node id,
  link id or process id are a `Map`, or an object without a prototype read with `Object.hasOwn`,
  as `usageIndex` and `newExtras` do today. `maps[id]` on a `{}` is a defect.
- Acceptance for the engine slice includes a fixture with a map `constructor`, a node
  `constructor` and a target `{ "process": "constructor" }`, read, linted, indexed, rendered and
  written back.

Verified by running 2.0.0-alpha.2: an archive with `maps/constructor.json` and
`maps/__proto__.json` is read, and both entries are written back byte for byte (§ 9.4).

## 4. Reading rules

- A map file that is not JSON, is not an object, lacks a required field of § 2.1, has a field of
  the wrong type, whose `id` differs from its file name, whose `formatVersion` is not `1`, or
  that is beyond a bound of § 2.1, is **excluded and explained** in `problems` and **kept byte for
  byte** — never rewritten, never deleted by a save, on any save path (given the prerequisite of
  § 9.3).
- A fault inside one node or one link does **not** exclude the map. The item is reported by lint
  (§ 8.2), not drawn, and **kept in the file** in its place: a writer that saves the map writes
  the item back unchanged. This covers a missing or mistyped field, an unknown `kind`, a `target`
  with no member or with both, and an id that repeats an earlier one of the same map (the first
  wins).
- Maps are small and are loaded whole on open, with the catalog (RM-01 § 5.1).
- A symlink under `maps/` in a folder is excluded and reported, as under `catalog/` (`readCatalog`
  in `projectIO.ts`).

## 5. Navigation

The roadmap's acceptance for this capability is *navigate macroprocess → process → activity*.

- **Activating** a node (double-click, or Enter on the selected node) with `target.process` opens
  that process in the canvas, exactly as its tab would. With `target.map` it opens the sub-map.
  A placeholder, a group and a label do nothing on activation.
- **Macroprocess → process → activity**: the map (or a chain of sub-maps) leads to a process node;
  activating it opens the BPMN diagram, where the activities are. A map does not point at an
  activity directly in version 1 (`element` is reserved, § 2.3).
- **Back.** After arriving from a map, the app offers one step back to that map, as it does today
  after following a call activity (`origen` in `apps/web/src/App.tsx`). Through sub-maps the way
  back is the trail of maps opened in this session. The trail is session state, never stored.
- **From a process to its maps.** The "used in" of a process lists the nodes that target it
  (§ 7), each clickable: it opens the map and selects the node.
- An unresolved target (§ 8.2) does not navigate; the node says what is missing.

## 6. The map and the derived process tree

`processTree(document)` exists today: a tree **derived** from call activities (`calledElement`),
with the "used in" paths of each process, shown by `apps/web/src/ProcessTree.tsx`. It is never
stored. The map is **drawn and stored**. They coexist under these rules:

- **They state different things.** The tree states *which process calls which*, a fact of the
  models. The map states *how the organization chooses to present its processes*, an opinion of
  its author. Neither is a source for the other.
- **The map never feeds the tree.** `processTree` reads models only. A link on a map does not
  create a call; a node's `parent` does not make a process a sub-process.
- **The tree never edits the map.** Adding or removing a call activity changes no map file.
- **No diagnostic compares them.** A link A → B on a map without a call from A to B is not a
  warning, and neither is a call that no map draws. They cannot contradict each other because no
  rule relates them.
- **Nothing is stored twice.** A map does not store which process calls which, a process's name or
  its slug; the tree does not store positions. The only thing a map stores about a process is its
  id (decision 3 of the brief: a relation lives in one place).
- **In the UI** both are reachable and neither replaces the other. A process's "used in" shows its
  callers (derived) and its map nodes (stored) as two separate lists.
- A map may be *created from* the tree later (one node per process, laid out automatically). That
  is a generator, a one-time copy the user then owns, and it is out of scope here (§ 13).

## 7. The map index and safe delete

### 7.1 The map index

A pure engine function, `mapIndex(document)`, **derived and never persisted** like the usage index
(RM-01 § 4):

- for each process id, the nodes that target it: `{ "map": <map id>, "node": <node id> }`, in map
  order (by id) and then node order;
- for each map id, the nodes of other maps (or of itself) that target it, in the same shape;
- the unresolved targets (§ 8.2), the root maps (§ 1.1) and the nodes that close a cycle (§ 8.3);
- for each catalog object, the nodes that show it ([RM-07](MAP_KINDS.md) § 10.1).

It is a separate function, not a new member of `UsageIndex`: showing an object on a map is not using
it, so `usageIndex` is unchanged (§ 10); "where used" and safe delete read both ([RM-07](MAP_KINDS.md) § 10). Process-level "where used" does not exist today — `usage.ts` indexes catalog objects only,
and callers come from `processTree` — so this is the first index keyed by process id.

### 7.2 Renaming

Renaming a process or a map writes that process's entry in the manifest, or that map's file. No
other map changes: a targeted node holds an id and shows the current name (§ 2.2).

### 7.3 Deleting a process that a map shows

Today the app deletes a process after a confirmation that mentions its scenarios and runs
(`borrarProceso` in `App.tsx`, the dialog of `PestanasProcesos.tsx`) and checks no reference at
all; the engine's `deleteLilaProcess` (`packages/engine/src/project-fs/manage.ts`) refuses when
another process calls the one being deleted.

**One rule, for the app and for agents alike** (RM-01 § 3.4):

- Deleting a process that a readable map targets is **refused** with `E-PROCESO-EN-USO` (engine
  `LILA-PROCESS-IN-USE`) and the list of its uses, each as `<map id>/<node id>`, **unless the
  caller passes `removeReferences`**. Nothing is written on a refusal.
- With `removeReferences`, the process is deleted **and `target` is removed from those nodes in
  the same write**: they become placeholders that keep their place, size and colour, and each
  takes the process's last name as its `name` when it had none, so the box stays readable. No
  unresolved target is left behind on purpose.
- `removeReferences` detaches **map nodes only**. The existing refusal when another process
  calls the one being deleted (call activities) stays in place and is not overridden by it.
- There is **no `replaceWith`** for processes: pointing every node at another process is not a
  meaningful bulk operation on a drawing. The user re-targets the placeholders one by one.
- **In the app**, the confirmation lists the nodes and *is* that option: confirming calls the
  delete with `removeReferences`; cancelling changes nothing (§ 14, decision 3).
- **`deleteLilaProcess`** — and through it `lila process delete` and the MCP `delete_process` —
  gets the same option and the same code. So an agent can always delete a process that maps show,
  without a map-writing tool.
- Uses inside a map this build excluded (a newer `formatVersion`, a broken file) are not visible
  to it. Deleting the process leaves those targets unresolved, and the build that reads the map
  shows them so. This is RM-01 § 3.4's last rule, unchanged.

Two things said honestly:

- Today's refusal for callers in `deleteLilaProcess` is an **uncoded `Error`** with a localized
  message (`manageProcessCalled`). `E-PROCESO-EN-USO` is the first stable code on that path; the
  caller refusal keeps its text and may take the same code when it is next touched, which this
  contract does not require.
- RM-01 § 3.4 asks for "one undoable command". **Process delete in the app has no undo today**
  (`borrarProceso`), so deleting with `removeReferences` is not undoable either: it is one
  operation and one save, not one undoable command. This contract does not add an undo for
  process delete; the confirmation says the nodes will become placeholders.

### 7.4 Deleting a map

- A map that no node targets is deleted after a plain confirmation.
- A map that nodes of other maps target: the confirmation lists them, and confirming removes
  those `target`s in the same operation (the nodes become placeholders, as above). The engine
  operation refuses with `E-MAPA-EN-USO` (engine `LILA-MAP-IN-USE`) unless the caller passes
  `removeReferences`, as `E-OBJETO-EN-USO` works for catalog objects.
- Deleting a map never deletes a process.

## 8. Cycles and references to things that do not exist

Diagnostics are of two kinds, as for the catalog: file-level text in `problems` (shown when the
repository opens), and coded lint warnings from `lintMaps` (§ 12). **Every one is a warning; none
stops a repository from opening, a process from simulating or a save.** #761 reports a reference
to a missing object that a writer accepted silently (`parentRef` to a missing unit); under this
contract every reference field has a named outcome:

### 8.1 File-level (`problems`, the map is excluded and kept)

Checked in this order; the first that applies is the one reported.

| Condition | `message` (after the file name) |
| --- | --- |
| Name outside the grammar (§ 3) | `the file name is not a map id (a-z, 0-9, -). Not loaded; kept as is.` |
| File larger than 2,097,152 bytes (not parsed) | `larger than 2097152 bytes. Not loaded; kept as is.` |
| Not JSON, or not an object | `the content is not a JSON object. Not loaded; kept as is.` |
| `formatVersion` missing or not a positive integer | `"formatVersion" must be a positive integer. Not loaded; kept as is.` |
| `formatVersion` greater than 1 | `map format version <n>; this version understands 1. Not loaded; kept as is.` |
| `id` missing or outside the grammar | `"id" must match ^[a-z0-9][a-z0-9-]{0,63}$. Not loaded; kept as is.` |
| `name` missing, not a string, or empty after trimming | `"name" must be a non-empty string. Not loaded; kept as is.` |
| `description` present and not a string | `"description" must be a string. Not loaded; kept as is.` |
| `revision` missing or not a positive integer | `"revision" must be a positive integer. Not loaded; kept as is.` |
| `nodes` or `links` missing or not an array | `"nodes" must be an array. Not loaded; kept as is.` (or `"links"`) |
| More than 2,000 nodes, or more than 4,000 links | `more than 2000 nodes. Not loaded; kept as is.` / `more than 4000 links. Not loaded; kept as is.` |
| A coordinate or size beyond the bounds of § 2.1 | `a coordinate or size is outside the limits (1000000). Not loaded; kept as is.` |
| `id` differs from the file name | `"id" must equal the file name. Not loaded; kept as is.` |

### 8.2 Lint warnings (the map loads; the item is kept)

| Code | Condition | Effect and where it shows |
| --- | --- | --- |
| `W-MAPA-ELEMENTO` | A node or link with a missing or mistyped field, an unknown `kind`, a `target` without exactly one member (for `object`, without `type` and `object`), or an id that repeats an earlier one | Not drawn; kept in the file. Lint and the map's problem list. |
| `W-MAPA-PROCESO-AUSENTE` | `target.process` matches no process of the manifest, or is a string outside the id grammar | The node is drawn **broken**: its own `name` or, without one, **the id of the missing target** (`process-h2b1ll1ng4c5`), with a marker. Kept as written. Lint, `mapIndex.unresolved`, the node, the text alternative. |
| `W-MAPA-SUBMAPA-AUSENTE` | `target.map` matches no map this build loaded (missing, broken, of a newer format), or is a string outside the id grammar | As above, with the id of the missing map. |
| `W-MAPA-CICLO` | `target.map` leads, through sub-map targets, back to the node's own map (a self-target included) | § 8.3. |
| `W-MAPA-PADRE` | `parent` names no drawn node (a missing id, an item excluded by `W-MAPA-ELEMENTO`, the losing copy of a repeated id, a link), names a node that is not a `group`, names the node itself, or the node lies **on a parent cycle** | Reported on that node — on **every** node of a cycle. The node is drawn as a root: its `parent` is ignored and kept as written. A node below a cycle, not on it, keeps its parent and gets no warning. |
| `W-MAPA-ENLACE` | `from` or `to` names no drawn node (as above), names a `label` or an `object`, both name the same node, or the path rule of § 2.4 leaves nothing to draw | The link is not drawn; kept in the file. |
| `W-MAPA-OBJETO-AUSENTE`, `W-MAPA-OBJETO-TIPO`, `W-MAPA-TIPO` | [RM-07](MAP_KINDS.md) § 9: an object that is not in the catalog, a type that cannot be drawn, an unknown kind of map | As § 9 there says. |

- **Unresolved targets are kept and shown, never invented and never cleared by a reader** (RM-01
  § 3.4). The app offers to pick another process or to detach the node — only when the user asks.
- **A broken node shows the missing target's id and nothing else readable, by design.** A targeted
  node normally stores no `name` (§ 2.2), so once its target is gone — deleted by 2.0.0-alpha.2,
  by a hand edit or by a merge — the map has no copy of what the box was called. Storing a copy
  would bring back the stale names this format avoids. It is the reason a delete under this
  contract never leaves that state: it detaches to a **named** placeholder (§ 7.3).
- A link can come to match `W-MAPA-ENLACE` through ordinary use of the app: dragging one linked
  box over another leaves the path rule with nothing to draw. That is a **display state, not a
  broken file** — the link is intact and reappears when the boxes are moved apart.
- Apart from that, the app's own writers never create any of these states: a picker offers only existing processes
  and maps; a deleted node takes its links with it and re-parents or deletes its children in the
  same command.
- Each warning carries `map`, and `node` or `link`, plus the offending id where there is one, so a
  front end can select the item.

### 8.3 Cycles between maps

A sub-map target is a hyperlink, and a cycle of hyperlinks (A → B → A) harms nothing when
followed. It is therefore **accepted, not refused**, and:

- `lintMaps` reports `W-MAPA-CICLO` on every node whose `target.map` leads back to the node's own
  map;
- any view that expands maps into a hierarchy (the text alternative with sub-maps expanded, a
  future tree of maps) shows the cycle **broken at the repeated map**, as the unit tree and the
  process tree already do, and never loops;
- navigation still follows the link; the trail (§ 5) is a history, not a tree.

A `parent` cycle inside one map is `W-MAPA-PADRE` (§ 8.2).

## 9. Compatibility on open

"Ran" means checked by running the built engines of 2.0.0-alpha.2 and of 1.0.2 on hand-made
archives and folders that hold `maps/<id>.json`; "read" means read in the code only.

### 9.1 What each build does

| Container as found | 1.0.2 opens | 1.0.2 saves | 2.0.0-alpha.2 opens | 2.0.0-alpha.2 saves |
| --- | --- | --- | --- | --- |
| `.lila`, manifest version 3 (what a build of this contract writes) | Refuses: `LILA-MANIFEST`, "declares version 3; this reader understands versions 1 and 2" (`decodeLila`). **Ran.** | — | Opens. Maps are kept silently, no `problems` (`readOtherEntry`, `RESERVED_DIRS`). **Ran.** | Version 3; every `maps/` entry byte for byte; two saves identical. **Ran.** |
| Folder, manifest version 3 | Refuses: `E-MANIFEST` (`readRepositoryManifestOf`). **Ran.** | — | Opens, no `problems` (`readCatalog` counts a non-empty `maps/`). **Ran.** | Version 3; the map file is not touched. **Ran.** |
| `.lila`, version 1 or 2, with a hand-made `maps/` | Opens; reports each entry as "not understood by this version; kept as is." **Ran.** | Version 1 or 2, entries written back byte for byte. **Ran.** | Opens as version 3, silently. **Ran.** | **Version 3.** **Ran.** |
| Folder, version 1 or 2, with a hand-made `maps/` | Opens with no report at all. **Ran.** | Leaves foreign files alone. **Read** (RM-01 § 1.4; not run). | Opens as version 3. **Ran.** | Version 3 manifest; the map file is not touched. **Ran.** |

- Builds of this contract always write version 3 when a map exists (§ 1.2), so the first two rows
  are the ones that happen. The last two exist only by hand; they are why a writer must force
  version 3 — 1.0.2 would open such a file without understanding it.
- After 2.0.0-alpha.2 saves any of them, 1.0.2 refuses the result (`LILA-MANIFEST`,
  `E-MANIFEST`). **Ran.**
- 2.0.0-alpha.2's agent writes keep maps: `renameLilaProcess` and `deleteLilaProcess` on a version
  3 `.lila` with maps leave every `maps/` entry byte for byte. **Ran.** The other writing tools
  share the same path (`writeLilaProject` → `encodeLila` with the kept entries). **Read.**

### 9.2 What 2.0.0-alpha.2 cannot know

- It deletes a process that a map targets without a word, in the app and through
  `deleteLilaProcess`; the map keeps its target, now unresolved. **Ran** (`deleteLilaProcess`).
  A build of this contract shows it as `W-MAPA-PROCESO-AUSENTE`. Accepted, as RM-01 § 3.4 accepts
  it for every preserved entry.
- A hand-made `maps/` in a version 1 or 2 repository cannot resolve: those versions have no
  process ids, and each open assigns fresh ones (`asVersion3`). **Read.**
- It never changes a process id of a version 3 repository, so editing around a map does not
  silently retarget a node. **Read** (`asVersion3`, `version3ManifestOf`). The reviewer of this
  contract **ran** the cases: a rename keeps the id; deleting down to one process keeps version 3
  and the id; a version 3 manifest without ids, or with a repeated one, is refused in both
  containers (`LILA-MANIFEST`, `E-MANIFEST`).

### 9.3 Where 2.0.0-alpha.2 drops a map, and the prerequisite

In 2.0.0-alpha.2 a map is a *kept entry*: bytes held beside the document (`LilaPreserved`), never
inside it. Every save path that does not carry those bytes writes the repository **without its
maps, silently**. None of them edits inside a map. All of them:

| Path | What happens | Verified |
| --- | --- | --- |
| *Save as*, folder → `.lila` | The archive has no `maps/`. The folder is untouched. | **Ran** (`readProjectFolder` → `writeLilaFile`): the folder reader collects no kept entries. |
| *Save as*, `.lila` → folder | The folder has no `maps/`. The archive is untouched. | **Ran** (`readLilaFile` → `writeProjectFolder`): the folder writer takes no kept entries. |
| *Save as*, folder → another folder | The new folder has no `maps/`. The first is untouched. | **Ran** (`writeProjectFolder` to a second folder): it writes what the document holds and copies nothing else. |
| `writeLilaFile(file, document, { saveAs: true })` without `preserved`, **over the same `.lila`** | **The original is overwritten without its maps.** `writeLilaFileLocked` takes the existing archive's kept entries only when `saveAs` is not set. | **Ran** (before: manifest, model, `maps/map-a.json`; after: manifest, model). |
| …which the desktop reaches after a restart, or after restoring `recovery.lila` | Kept entries are remembered in memory by project id (`keptEntries.ts`); after a restart or a recovery there are none, and a *Save as* onto the file the project came from **replaces the original**. | **Read** (`writeLilaKeeping`, `main.ts`); the engine call it makes **ran** (row above). |
| A browser save after a reload | Kept entries live in memory only (`conservadas` in `apps/web/src/project.ts`); the `localStorage` mirror holds the document alone, and the file handle (`destino` in `BrowserStore.ts`) is gone too, so the save goes through the picker. **Picking the same file replaces the original without its maps.** The app warns when it opens such a file (`tomarAvisoRecuperacion`). | **Read**; the engine half **ran** (`encodeLila(document, null)` writes no `maps/`). |

A same-container save without *Save as* keeps every map byte for byte, in both containers (§ 9.1,
ran).

2.0.0-alpha.2 was never published. The only builds in the field are 1.0.x, which refuse version
3 (§ 9.1), so **nothing in the field is affected**. That is why the repository version stays 3.
It is also the only reason it can: RM-01 § 1.4 requires that "no reader that drops it can open the
file", and 2.0.0-alpha.2 is a version 3 reader that drops it. Hence three normative rules:

1. **Prerequisite: kept entries survive every save path.** The mechanism — kept entries, and the
   original bytes of unchanged objects and maps, carried through folder ↔ `.lila`, folder →
   folder, every *Save as* (same path or new), recovery and a browser reload — is **specified by
   [RM-04](ATTACHMENTS.md)**, which needs the same mechanism for attachment bytes: its § 9.1 (the
   copy rule and its table of save paths), § 5.3 (the browser's byte store) and § 14 (its engine
   surface). It is delivered as RM-04's slices 1–4 (its § 21), **before any map code**; slice E1
   depends on it (§ 17).
2. **A build that implements RM-02 must keep an excluded map** (a newer `formatVersion`, a broken
   file, a name outside the grammar, a map beyond the bounds) **byte for byte on every path of the
   table above**, and must write an unchanged map with the bytes it was read from on every one of
   them. **This is false until the prerequisite ships**; §§ 1.3, 2.5, 4 and 10 state it as a
   requirement, not as today's behaviour.
3. **No build that reads version 3 is published until the prerequisite ships.** This binds the
   whole 2.0 line, not only the map code.

### 9.4 Ids named like `Object.prototype` members

An archive holding `maps/constructor.json` and `maps/__proto__.json` is read by 2.0.0-alpha.2 and
both are written back byte for byte, in every manifest version. **Ran.** (`newExtras` keeps
entries in an object without a prototype.)

## 10. Byte-identical outputs

After this contract is implemented, these must be the same bytes as before it:

- **Version 1, 2 and 3 archives and folders that hold no map**, after open and save without
  changes, in the app, the CLI and the MCP server. A repository without maps gains no `maps/`
  folder, no manifest member and no version change. The frozen archives of
  `packages/engine/test/fixtures/released-lila/` keep round-tripping.
- **A repository that holds maps, after open and save without touching a map**: every map file,
  byte for byte (§ 2.5), and in the archive the same entry order 2.0.0-alpha.2 writes. This holds
  on every save path of § 9.3 once its prerequisite ships.
- **The process document** (Word and HTML, `buildProcessDocument` in
  `packages/engine/src/process-document.ts`), for every process, whether or not maps exist or
  target it. The map is not part of the process document (§ 11).
- **RACI** CSV and XLSX, the per-role report, results (`*.result.json`, the results exports), the
  event log, the diagram exports of a process (`exportDiagram`, the app's SVG/PNG/PDF), and
  `renderSvg` of a BPMN.
- **`usageIndex`, `lintCatalog` and `processTree`** for the same document with and without maps,
  and **`raciMatrix`** for each of its processes (it takes one process, not the repository). Maps add `mapIndex` and `lintMaps`; they change no existing function's output.
- **Every CLI command and MCP tool that writes** — `patch_scenario`, `run_simulation` with
  `saveRun`, `create_process`, `edit_process`, `annotate_element`, `import_scenario_sheet`,
  `rename_process`, the scenario rename and delete, the catalog tools — must leave every `maps/`
  entry byte for byte. The one deliberate change: `delete_process` and `lila process delete` refuse
  a process a map targets with `E-PROCESO-EN-USO` unless `removeReferences` is passed, and then
  rewrite the maps that targeted it (§ 7.3); when no map targets the process, their output and
  every `maps/` entry are unchanged. Deleting a catalog object that a map shows follows
  [RM-07](MAP_KINDS.md) § 10.3.
- **`lila validate` and `get_project`** print what they print today for a repository without
  maps.

Acceptance for the engine slice includes the round trip of a version 3 fixture with two maps (one
of them hand-formatted) through each writing MCP tool and CLI command, comparing every `maps/`
entry, as RM-01 § 8 asks for the catalog.

## 11. Reading a map without the editor, and exports

The map must be readable where the editor is not loaded or cannot be used.

**Required of version 1:**

- **A pure engine renderer**, `renderMapSvg(document, mapId, options)`, that returns a standalone
  SVG string with no DOM, like `renderSvg` for BPMN (`packages/engine/src/bpmn/render-svg.ts`). It
  applies §§ 2.2–2.6 literally: rectangles with square corners, the paint order of § 2.2, the link path of
  § 2.4, names resolved from targets, unresolved targets drawn broken, text wrapped on an
  estimated width as `renderSvg` does. Paper look by default; text is escaped with the engine's
  XML escaping. The editor's canvas and this renderer must agree on every rectangle, on every link
  path and on the **paint order** (which node covers which, § 2.2); they may differ in fonts and in selection chrome.
- **A text alternative**, `mapOutline(document, mapId)`: the map as a nested list — groups (with
  their category), then their content in reading order (top to bottom, then left to right), each
  process node with the name it shows, what it targets and whether it resolves, then the links as
  "A → B (name)". The app shows it as a real list beside the canvas, keyboard reachable, with the
  same activation as the nodes. This is the accessibility of the map: the BPMN canvas has no text
  alternative today, and the map does not inherit that gap.
- **Export of a map as SVG and PNG** from the app: `renderMapSvg`, and the existing rasteriser
  for PNG (`aPng` in `apps/web/src/exportarDiagrama.ts`), with the paper and theme looks the BPMN
  export offers. Print and PDF go through the same print path (`imprimirSvg`).

**Later, not required of version 1:**

- **The phone viewer** (`apps/web/src/Visor.tsx`) listing maps and showing them read-only with pan
  and zoom. Until then the viewer ignores maps and keeps working on a repository that has them.
- **Maps in the Word/HTML document.** The process document is per process and does not change
  (§ 10). A repository-level document (maps, then the processes they lead to) is a separate
  deliverable.
- **CLI and MCP export of a map** (§ 12): specified in [RM-07](MAP_KINDS.md) § 14.

## 12. Engine surface (sketch)

A sketch for the issues to implement, not code that exists. The plain-object types below are
illustrative: § 2.5's rule on unknown fields and their order governs how an implementation
actually holds a map. Everything is pure and browser-safe,
in `packages/engine/src/project/` next to `catalog.ts`; the disk half is in `project-fs/`.

```ts
type MapTarget = { readonly process: string } | { readonly map: string };

interface MapNode {
  readonly id: string;
  readonly kind: 'group' | 'process' | 'label';
  readonly name?: string;
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly parent?: string;
  readonly color?: string;
  readonly category?: string;           // group
  readonly target?: MapTarget;          // process
  readonly [field: string]: unknown;    // fields this build does not know
}

interface MapLink {
  readonly id: string;
  readonly kind: 'flow';
  readonly from: string; readonly to: string;
  readonly name?: string;
  readonly waypoints?: readonly { readonly x: number; readonly y: number }[];
  readonly [field: string]: unknown;
}

interface MapDocument {
  readonly formatVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly revision: number;
  /** Valid items and, in place, the raw items `W-MAPA-ELEMENTO` excluded (kept for writing). */
  readonly nodes: readonly (MapNode | unknown)[];
  readonly links: readonly (MapLink | unknown)[];
  readonly [field: string]: unknown;
}

// ProjectDocument gains: readonly maps?: readonly MapDocument[]   (like `catalog`)

newMapId(): string;                      // 'map-…'; newMapItemId('node' | 'link')
readMap(id: string, text: string): { map: MapDocument } | { problem: string };   // § 4, § 8.1
serializeMap(map: MapDocument): string;  // § 2.5
withMaps(document, maps): ProjectDocument;          // a non-empty list makes it version 3

createMap(document, { name }): MapOperationResult;
updateMap(document, map: MapDocument, baseRevision: number): MapOperationResult;  // E-REVISION
deleteMap(document, id, { removeReferences?: boolean }): MapOperationResult;      // E-MAPA-EN-USO
detachProcess(document, processId): ProjectDocument; // § 7.3: targets removed, names filled in
// deleteLilaProcess({ file, process, removeReferences?: boolean }): E-PROCESO-EN-USO without it
MAP_PALETTE: Readonly<Record<string, { fill; stroke; strokeDark; text }>>;        // § 2.6
// MapOperationResult = { document, change: { wouldUpgrade: boolean } }, as CatalogOperationResult

mapIndex(document): MapIndex;            // § 7.1
lintMaps(document, { locale? }): MapWarning[];       // § 8.2; [] when there are no maps
mapOutline(document, mapId): MapOutlineItem[];       // § 11
renderMapSvg(document, mapId, { look?: 'paper' | 'theme'; colors? }): string;     // § 11
```

- **Codec.** `decodeLilaArchive`/`encodeLila` (`lila.ts`) and `readProjectFolder`/
  `writeProjectFolder` (`projectIO.ts`) read and write `maps/<id>.json`; an excluded map stays a
  kept entry. `formatVersionOf` answers 3 when `maps` is not empty. The desktop watcher counts
  `maps/` as project files (`relevantProjectFile` in `apps/desktop/src/projectWatcher.ts`).
- **`deleteLilaProcess`** gains the refusal and the `removeReferences` option of § 7.3
  (`LILA-PROCESS-IN-USE` → `E-PROCESO-EN-USO` in the explicit map of `lilaFile.ts`), and the CLI
  and MCP pass the option through.
- **`lila validate` and the MCP `validate`** may append `lintMaps` warnings the way they append
  catalog warnings today (`lilaCatalogWarnings` in `cli-shared.ts`). It is read-only and small,
  and optional for the first delivery; when it is absent their output is unchanged (§ 10).
- **Out of the engine surface for now:** CLI commands and MCP tools that create, edit or delete
  maps (other than the detaching of § 7.3), and `lila export map`. A read-only `list maps`/`export map` is trivial once `mapIndex` and
  `renderMapSvg` exist and may ride with them ([RM-07](MAP_KINDS.md) § 14 specifies them); writing tools wait until
  the editor has settled what an edit is.

## 13. Out of scope

- Value chain diagrams, as a separate diagram type with its own notation.
- Organization charts (a separate contract and session). Drawn maps of documents and systems are
  [RM-07](MAP_KINDS.md).
- Drawn risk maps and heat maps (lot A4).
- Automatic layout, and generating a map from the process tree or from the catalog.
- Collaboration: multi-user editing, accounts, permissions, comments, a portal, a server, release
  workflow and versions of a map. Nothing here blocks them; nothing here designs them (decision 4
  of the brief).
- An owner, a role or a unit on a node, and catalog objects that point at a map. RM-03 owns catalog
  types; nodes that stand for an object are [RM-07](MAP_KINDS.md).
- Files on a map: images, logos, backgrounds, icons. RM-04 owns attachments.
- Node shapes other than the rectangle; fonts, text sizes, line styles, per-link colours, link
  kinds other than `flow`; free drawing; node numbering.
- A target that is an element of a process (`element`), or a released version (`version`).
- Colouring a map by an attribute or by simulation results.
- Attributes of a `Process` object distinct from the process (ADONIS's Process object and its
  synchronisation, § 16): in Lila the process is the object.
- Maps in the Word/HTML process document, in the phone viewer, and in the CLI and MCP beyond the
  read-only lint (§§ 11, 12) — later, not never.
- Importing a map from another repository, alone or with its processes. RM-01 § 3.5 gives every
  imported process a new process id, so an import would have to rewrite `target.process` and
  `target.map`; no such import exists today and none is specified here.
- Importing or exporting a map in another tool's format (ADONIS, ARIS, Visio, BPMN).
- A performance budget of its own: a map is expected to hold tens of nodes; the editor must stay
  interactive at 500 nodes, a target to measure with the fixtures of RM-01 § 9.

## 14. Owner decisions needed

Each has a recommended default, and the contract is written with it, so nothing blocks.

1. **Node shape.** Rectangles only (default), or also the chevron many process maps use for core
   processes? Default: rectangles — one shape, the zero-radius rule holds, and a `shape` field can
   be added later without a new `formatVersion`.
2. **Categories.** A fixed optional tag on groups — `management`, `core`, `support` (default) — or
   free text? Default: the fixed three plus untagged free groups; the group's `name` says anything
   else.
3. **Deleting a process that a map shows.** Confirm and detach (default) — the confirmation lists
   the nodes and, on yes, deletes with `removeReferences`, turning them into named placeholders —
   or always refuse until the user detaches each node by hand? Default: confirm and detach. Either
   way the rule is the same for the app and for agents (§ 7.3); the choice is only whether the
   app offers the option.
4. **A "home" map.** None stored; the app opens the first root map by name (default), or a stored
   pointer? Default: none — a pointer belongs in the manifest, which every edit touches.
5. **Publishing.** The repository version stays 3 (settled). The consequence needs the owner's
   eye: 2.0.0-alpha.2 drops maps on the save paths of § 9.3, two of which overwrite the original
   file, so **no build that reads version 3 may be published until kept entries survive every
   save path**. Default: accept that gate for the whole 2.0 line.
6. **Links.** One kind, the directed `flow` (default), or also an undirected association? Default:
   one kind.
7. **The phone viewer.** Later (default), or part of the first delivery? Default: later; the
   renderer it needs is in the first delivery.

## 15. Which editor draws it

bpmn-js draws only BPMN. Four options were compared against this codebase.

**Facts read in the code** (2.0.0-alpha.2): `apps/web` depends on `bpmn-js` 18.28.0, which brings
`diagram-js` 15.26.0 (MIT, no watermark clause; bpmn-js's own licence adds the bpmn.io watermark
clause). `diagram-js` is only a transitive dependency, yet the app already imports it directly at
runtime (`BaseRenderer` in `colores.ts` and `BottleneckOverlay.ts`, `RuleProvider` in `ancho.ts`,
`KeyboardUtil` in `controlesCarriles.ts`). The minimap is `diagram-js-minimap` 5.4.1 behind a
subclass that overrides a private method (`moduloMinimapa.ts`). Themes reach the BPMN canvas as
resolved colours passed to the renderer, repainted on a theme change (`coloresDelDiagrama`,
`repintar` in `Modeler.tsx`). Undo is diagram-js's `commandStack`; the keyboard is diagram-js's,
on the focused canvas. Tests run real bpmn-js in jsdom with SVG polyfills copied into each test
file (no shared setup); rendering does not converge for external labels. React is 19. Nothing of
React Flow, elkjs or dagre is installed. The whole editor is one lazily loaded chunk.

| | (a) diagram-js directly | (b) hand-written SVG + React | (c) React Flow (new dependency) | (d) a BPMN diagram, abused |
| --- | --- | --- | --- | --- |
| New dependency | None installed; two lines to declare `diagram-js` and `diagram-js-direct-editing` in `apps/web/package.json` | None | `@xyflow/react` and its own dependencies; exporting needs a second one | None |
| Licence | MIT, no watermark | — | MIT | bpmn-js's, as today |
| Bundle | No new library code of note: the core is already shipped | Only what is written | New code, size **not measured here** | None |
| Pan, zoom, select, move, resize, connect, bend points | Provided as modules | To write | Provided | Provided |
| Undo | `commandStack`, the mechanism the app already wires | To write | Not provided | Provided |
| Keyboard | Same as the BPMN canvas | To write | Provided, its own conventions | Same |
| Minimap | The app's minimap module is a diagram-js plugin | To write | Provided, its own | Same |
| Themes | The pattern of `Modeler.tsx`: resolved tokens into a custom renderer | CSS variables directly | Its own stylesheet to override, radius included | bpmn-js defaults; task corners are rounded |
| Export SVG/PNG | Engine renderer (§ 11) | Engine renderer | Nodes are HTML, not SVG: no SVG without another library | `saveSVG` |
| jsdom tests | The polyfills the BPMN tests already use; no external labels here | Plain React DOM | Needs `ResizeObserver` and matrix stubs | As today |
| Fidelity to this format | Full: elements are built from the JSON | Full | Full | **None**: see below |

**(d) is rejected on substance, not cost.** A map drawn as collapsed call activities is a BPMN
process: it lands in `processes/`, the engine validates and offers to simulate it, and
`processTree` derives calls from it — the exact contradiction § 6 forbids. `calledElement` names a
BPMN process id, which RM-01 § 3.2 rules out as identity; a placeholder would be a call activity
with an empty target, which lint reports; categories would need lanes; and any other tool
importing the file would read a process that does not exist.

**(c) is rejected** because it costs a dependency to gain what diagram-js already gives, loses
SVG output (its nodes are HTML), brings no undo, and adds a third set of interaction and styling
conventions beside the BPMN canvas.

**(b) is the fallback.** It is the most testable and the most theme-friendly, and the least
surprising to maintain; but pan/zoom, selection, drag, resize, link routing, undo, keyboard and a
minimap are each small and together large, and the result would feel different from the BPMN
canvas for no reason a user could see.

**Decision: (a), diagram-js directly, for editing; the engine's `renderMapSvg` for every
read-only use.** The map editor then behaves like the BPMN canvas (same gestures, same shortcuts,
same undo, same minimap) with no new library, and the format never depends on the editor: if (a)
proves harder than estimated, (b) can replace it without touching a file, a fixture or an export.

### 15.1 What it costs

S: up to a day; M: a few days; L: a week or more. Estimates, not measurements.

| Piece | Size | Notes |
| --- | --- | --- |
| **Prerequisite: kept entries survive every save path** (§ 9.3) | L | Specified and sized by RM-04; delivered as its slices 1–4 (RM-04 § 21: S–M, M, M, M–L), before everything below. |
| Engine: format, read/serialise (order-preserving), codec in archive and folder, `formatVersionOf`, watcher | M | No UI. `lila.ts`, `projectIO.ts`. |
| Engine: the palette table of § 2.6 | S | New in the engine; the app's `COLORES` can then read from it. |
| Engine: `mapIndex`, `lintMaps`, operations, `deleteLilaProcess` refusal | M | |
| Engine: `renderMapSvg`, `mapOutline` | M | Text measuring is the estimate `render-svg.ts` already uses. |
| Declare `diagram-js` and `diagram-js-direct-editing` as direct dependencies at the versions bpmn-js resolves | S | Two copies in the bundle if the versions drift: pin them and test it. |
| Process ids assigned in memory when a process is created | S | § 15.2, item 9. `App.tsx`. |
| Desktop native menu when a map is on the canvas | S | § 15.2, item 12. `bridge.ts`, `main.ts`, `menu.ts`. |
| Map canvas: a diagram-js instance with move, resize, connect, bend points, selection, zoom, keyboard, direct editing of names, minimap | M | No moddle: elements are built from the JSON. |
| Custom renderer (three kinds, links, theme tokens, palette, broken marker) and theme repaint | S–M | Three `BaseRenderer` subclasses exist to copy from. |
| JSON ↔ canvas import and export with stable order and unknown fields preserved | M | The piece with no precedent in the app: bpmn-js does this through moddle. |
| Rules and nesting (what nests where, group moves its content, re-parent on drop, links follow) | M | |
| Palette rail and a properties panel for map nodes, with the process and map pickers | M | A separate small panel, not more branches in `PropertiesPanel.tsx`. |
| **App shell: a map as something the canvas area can show** | **L** | § 15.2, item 1. |
| Maps in the explorer, create/rename/delete, the version 3 confirmation | S–M | |
| Navigation: activation, back to the map, "used in" of a process | S–M | § 15.2, item 3. |
| Text alternative list in the app | S | |
| Export SVG/PNG/print from the app | S | Reuses `aPng`, `imprimirSvg`. |
| Strings in English and Spanish | S | Hot files. |

### 15.2 Promises the current code cannot keep

Mechanisms this contract needs that do not exist today:

1. **A second kind of canvas in the app shell (L).** `App.tsx` assumes the canvas area holds one
   BPMN `Modelador`: the active view is an index into the process list (`activo`), and export,
   the command palette, undo/redo buttons, validation markers and the Simulate and Results modes
   all talk to that one object. Showing a map needs an explicit "what is on the canvas: a process
   or a map", with the modes that make no sense for a map switched off. This is the largest and
   riskiest piece, in the hottest file.
2. **A map codec in the engine (M).** Today `maps/` is opaque bytes beside the document. Maps must
   enter `ProjectDocument` (a `maps` member, like `catalog`), which is also what carries them
   across IPC, the `localStorage` mirror and a *Save as* to the other container.
3. **A way back to something that is not a process (S).** `origen` in `App.tsx` is a process slug.
4. **A process-level "where used" (S–M).** `usageIndex` has no use keyed by process;
   `borrarProceso` in the app checks nothing before deleting, not even callers.
5. **JSON-backed diagram-js modelling (M).** Everything the app knows about diagram-js goes
   through bpmn-js and moddle. A canvas whose source of truth is a JSON document needs its own
   importer, its own updater from commands to JSON, and its own rules.
6. **`diagram-js` as a declared dependency (S).** It is imported today without being declared
   (see also item 11).
7. **Kept entries do not survive every save path (L) — a prerequisite, not a footnote.** § 9.3
   lists the paths; two overwrite the original. This contract needs it closed for excluded maps
   and for the original bytes of unchanged maps. RM-04 specifies and sizes the mechanism (it needs
   it for attachment bytes); it ships as RM-04's slices 1–4 (its § 21) before any map code, and no
   build that reads version 3 is published before it.
8. **Undo across views.** Each open of a process creates a new modeler, so its undo history ends
   when the user switches tabs. A map canvas will behave the same unless something new is built;
   this contract does not ask for more. Deleting a process or a map with `removeReferences`
   (§§ 7.3, 7.4) is exactly as undoable as deleting a process is today, which is: not.
9. **A process created in the session has no process id (S).** In 2.0.0-alpha.2 ids are assigned
   when the document is snapshotted for a save, from a cache keyed by **slug** (`idsDeProceso` in
   `App.tsx`); until then a new process has no `id` in the app's state. The target picker writes
   an id, so it cannot offer a process created since the last save. Ids must be assigned in memory
   when a process is created or imported (`newProcessId`) and held with the process, not looked up
   by slug.
10. **A palette in the engine (S).** § 2.6's table does not exist outside `apps/web`: `COLORES`
    has Spanish ids, is never persisted and cannot be imported by `renderMapSvg`. The engine gets
    the table; the token names are fixed by this contract.
11. **`diagram-js-direct-editing` as a declared dependency (S).** Editing a name in place needs it.
    It is a dependency of bpmn-js (`^3.5.1`), not part of diagram-js, and is undeclared in
    `apps/web` like diagram-js itself: two lines, not one.
12. **The desktop's native menu does not know what is on the canvas (S).** `apps/desktop/src/menu.ts`
    enables its entries from a `MenuState` of three booleans (`catalog`, `loose`, `undoCatalog`)
    that the renderer reports over `lila:setMenuState` (#742). With a map on the canvas, the
    entries that act on a BPMN process — export of the diagram, the process document, Simulate,
    the BPMN edit commands — must be off or re-pointed. **The channel suffices; no new IPC channel
    is needed.** What must change is its payload: `MenuState` (`bridge.ts`) gains a member that
    says a map is shown, the strict validator of the handler in `main.ts` (which today drops any
    state that is not exactly those three booleans) accepts it, and `menu.ts` reads it.
13. **Order-preserving reading of unknown fields (S).** § 2.5 asks that unknown fields keep their
    order whatever their names; `JSON.parse` itself reorders integer-like keys, because it builds
    plain objects. The map reader therefore needs an order-preserving JSON reader, not `JSON.parse`,
    for unknown members. The catalog's reader has the same latent gap for RM-01 § 2.1; this contract
    only requires it for maps.

**Not needed:** no new IPC *channel* (the whole `ProjectDocument` already crosses
`lila:readProject` and `lila:writeProject`, `requireProjectDocument` does not strip unknown
members, and `lila:setMenuState` carries the menu state — item 12 changes its payload), no
IndexedDB for maps themselves (they are small JSON and fit the mirror; what the prerequisite of
item 7 needs is RM-04's to say), no new package in the lockfile.

## 16. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-07 (base
`https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/`). Nothing was observed in a running
ADONIS. **The manual pages read do not list the object types or connector types of a Process
Landscape**; where this contract chooses node and link kinds, it is Lila's design, not ADONIS
parity.

| Capability | Source | Status | Lila |
| --- | --- | --- | --- |
| A Process Landscape is an overview of business processes or of other landscapes, and the entry point into the process hierarchy | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | Documented | The same: a map of process nodes and sub-map targets (§ 2.3). |
| A Process object points at a model through "Referenced business process/process landscape" | [adinf-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/adinf-00000/) | Documented | `target` with one member, `process` or `map`. **Differs:** Lila has no separate Process object; the node targets the process itself. |
| A Process without a referenced model | adinf-00000 (a reference is added "if none exists yet") | Inferred | The placeholder node (§ 2.2), stated outright. |
| One-way synchronisation of properties from a diagram to its Process object; "Process type" and "Key process" in a *Classification* chapter | [procmap-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/procmap-000000/) | Documented (the values of "Process type" were not found) | **Differs:** nothing is copied, so nothing is synchronised. `category` on a group is Lila's; management/core/support is the common convention, not a documented ADONIS list. |
| Which objects and connectors a landscape may hold | [objgra-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/objgra-00000/), mty-000000, [amm-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/amm-000000/) | **Not found** | `group`, `process`, `label`, `flow`: Lila's own minimum. |
| Dropping an object inside another creates a relation; containers align their content | objgra-00000, [edimo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/edimo-00000/) | Documented in general; not for landscapes | `parent` on a node; only groups contain. |
| "Move to front" / "Move to back" | objgra-00000 | Documented | Array order among siblings (§ 2.2). |
| Notes and text annotations with formatting | [motoo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/motoo-00000/) | Documented | `label`, plain text. **Differs:** no fonts or text colours. |
| Colouring objects by an attribute value (heat map), saved with the model | motoo-00000 | Documented; a manual colour per object was not found | **Differs:** a manual palette token per node; colouring by attribute is out (§ 13). |
| Grid, alignment, distribution, numbering of landscape objects, modelling direction | motoo-00000 (from a summary of the page), edimo-00000 | Documented | Editor behaviour, not format; numbering is out. |
| *View Process Hierarchy*: path to the top-level model, "Also referenced in" | motoo-00000 (from a summary of the page); the hierarchy widget in [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | Documented | The derived process tree, which already exists, beside the map (§ 6); "used in" lists map nodes (§ 7). |
| Export of a model as PNG, JPEG or SVG; PDF print; reports that include the model graphic | [pubwc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/pubwc-000000/) | Documented | SVG, PNG and print (§ 11). **Differs:** no JPEG, no dpi choice; maps in a report are later. |
| Valid and broken references, shown per object; models using a repository object | [usa-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/usa-000000/) | Documented | `mapIndex`, unresolved targets drawn broken (§§ 7, 8). |
| Deleting a used object warns, and can be forced | [mamoo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mamoo-00000/) (from a summary of the page) | Documented | **Differs:** refused with `E-PROCESO-EN-USO` unless the caller asks to detach; detaching turns the nodes into named placeholders in the same write and never leaves a broken target on purpose (§ 7.3). |
| Release workflow covering Process Landscapes | [ADONIS capability research](research/ADONIS-CAPABILITIES.md) (rwf-000000, read on 2026-10-15, not reopened) | Documented | Out (§ 13). |

Not found in the pages read, and therefore not claimed: the notation of a landscape (shapes,
swimlanes, aggregations), how a Process object is activated in the drawing area, undo and redo,
and a navigator or minimap.

## 17. Suggested delivery slices (not normative)

For the issues of the session that builds this. Engine slices touch no file of `apps/web` and run
in parallel with the whole web series.

| Slice | Content | Depends on | Parallel with |
| --- | --- | --- | --- |
| **E0** Prerequisite (not a map slice) | Kept entries survive every save path (§ 9.3); specified by RM-04 and delivered as its slices 1–4 (RM-04 § 21: engine, desktop and browser) | — | W0 |
| **E1** Engine format | Types, `readMap`/`serializeMap`, the palette table, codec in archive and folder, `formatVersionOf`, watcher, the round-trip acceptance of § 10 on every path of § 9.3 | **E0** | W0 |
| **E2** Engine validation and index | `lintMaps`, `mapIndex`, operations, `deleteLilaProcess` with `removeReferences` and `E-PROCESO-EN-USO` (engine, CLI, MCP), optional lint in `validate` | E1 | E3, W1 |
| **E3** Engine rendering | `renderMapSvg`, `mapOutline` | E1 | E2, W1 |
| **W0** App shell | "A process or a map on the canvas" in `App.tsx`, with an empty map view; process ids assigned at creation; the desktop menu state; no editor yet | — | E0, E1 |
| **W1** Editor | The diagram-js canvas, renderer, import/export, rules, palette, node panel, undo, minimap | E1, W0 | E2, E3 |
| **W2** Maps in the repository | Explorer entries, create/rename/delete, the version 3 confirmation, delete with detaching | E2, W0 | W1 |
| **W3** Navigation | Activation, back to the map, "used in", text alternative | E2, E3, W1 | W4 |
| **W4** Export | SVG, PNG, print from the app | E3, W0 | W3 |

**Hot files** — one web slice at a time should own each, and W0 should land before the others
branch: `apps/web/src/App.tsx` (W0, then W2, W3, W4 each add a little), `apps/web/src/strings.en.ts`
and `strings.es.ts` (every web slice), `apps/web/src/app.css` (W1, W2, W3). `PropertiesPanel.tsx`
should **not** be touched: the node panel is its own component. In the engine,
`packages/engine/src/project/lila.ts` and `project-fs/projectIO.ts` belong to E1 alone.

## Where the code will be

Not built yet. The format, lint, index, outline and renderer belong in
`packages/engine/src/project/` (browser-safe, next to `catalog.ts` and `process-tree.ts`); the
disk half in `packages/engine/src/project-fs/`; the editor in `apps/web/src/` as its own
components beside `Modeler.tsx`. Engine `core/` stays free of map code.
