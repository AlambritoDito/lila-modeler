# Map kinds (RM-07): document maps, application maps and the registry behind them

> Read this in: [Español](es/MAP_KINDS.md).

**Status:** proposed on 2026-12-22 (ADR-040); the contract for the epic of document and application
maps (#916, session 14). Nothing in this document is implemented unless it says "today". It builds on
[the map format](MAPS_FORMAT.md) (RM-02), [the repository contract](REPOSITORY_CONTRACT.md) (RM-01),
[catalog types](CATALOG_TYPES.md) (RM-03) and [SIPOC and impact](SIPOC_AND_IMPACT.md) (RM-06). What it
does not mention stays as those say.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `4157868` (2.0.0-alpha.8 and later fixes); "1.0.x" means
1.0.2. A claim marked **(ran)** was checked by running the built engine, CLI, MCP server or canvas
code of the named version on hand-made files; **(read)** means the code was read and not run.

## 1. What this contract adds

| Addition | Where it is stored | § |
| --- | --- | --- |
| A map may say its **kind**: document map, application map | `kind`, an optional field of the map | 2 |
| A node may stand for a **catalog object**: a document, a system | A new node kind, `object` | 3 |
| Lines that show **facts of the repository**: which process uses what, which system depends on which | Nowhere: they are derived when the map is shown | 4 |
| **What a system depends on** | `dependsOnRefs`, a field of the system object | 5 |
| **The registry**: three small tables, of map kinds, of object types that can be drawn and of relations | In the engine's code, not in any file | 7 |

One canvas, one file format, one renderer: those of RM-02. **No new editor, file, directory, manifest
member, BPMN element or repository version.** The repository version stays 3 and the map's
`formatVersion` stays 1 (§ 16). A map or a system that uses none of this is written with the bytes it
has today.

## 2. The kind of a map

| Field of the map | Type | Required | Meaning |
| --- | --- | --- | --- |
| `kind` | string | no | A token of the table below. Written after `description` and before `revision`. |

| Token | Name in the app (English / Spanish) | Object types it offers |
| --- | --- | --- |
| *(absent)* | Process map / Mapa de procesos | none |
| `documents` | Document map / Mapa de documentos | `document` |
| `applications` | Application map / Mapa de aplicaciones | `system` |

[RM-08](PRODUCTS_AND_DATA.md) § 8 adds `products` and `data`.

- **The kind decides what the app offers, never what a map may hold or what is drawn**: the name shown
  beside the map, the tools of the palette and the type the picker opens with. Process, group and
  label nodes and `flow` links are offered on every kind. An object node found on a map of any kind is
  drawn the same.
- A process map has no token, so no existing map changes. The palette of a process map is today's.
- The kind is chosen when the map is created and may be changed later: a normal edit of the map, one
  revision up. Changing it changes no node. Choosing "Process map" removes the field.
- **A text that is not a token of this build** is kept as written. The map opens as a process map, its
  name line shows the text in quotes, and lint says `W-MAPA-TIPO` (§ 9).
- **A `kind` that is not text** is an unknown field (RM-02 § 2.5): kept, after the known ones once the map
  is edited, with the same warning. Choosing a kind **replaces** it, so the file never has `kind` twice.
  The map is never excluded for its `kind`.

## 3. A node that stands for an object

A fourth node kind next to `group`, `process` and `label`:

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `kind` | string | yes | `object`. |
| `target` | object | no | `type` and `object`, both text, in this order. |
| `target.type` | string | yes, in a target | The catalog type (RM-01 § 2.4). |
| `target.object` | string | yes, in a target | The object's id, never a name. |

`id`, `name`, `x`, `y`, `width`, `height`, `parent` and `color` are those of a `process` node (RM-02
§ 2.2). `category` is kept and ignored, as any field of another kind.

- **The object is never copied.** The node stores the type and the id. Its name is the object's
  current one, resolved when it is drawn, unless the user typed a label of their own in `name`: the
  rule of RM-02 § 2.2 for targeted nodes, unchanged. So a rename shows on every map and writes none.
- **The type is stored as well as the id** because a typed reference resolves against the type it
  expects (RM-01 § 2.3): two objects of different types may share an id in a file edited by hand.
- **Without a `target` it is a placeholder**: something the map wants to show and the catalog does not
  have yet, or what is left after the object was deleted (§ 10.3). It is a normal state with no
  diagnostic, and it says no type.
- **The same object may stand on any number of nodes**, in one map or several.
- **Only the types of the registry are drawn as objects** (§ 7.1): `document` and `system`. For another
  type the node is drawn as a plain box with its own `name` or, without one, the id in the target. The
  object's own name is **never read**, so a target `person/…` written by hand cannot bring a person's
  name into a picture (§ 19). Lint says `W-MAPA-OBJETO-TIPO`.
- Other members of `target` are kept, in order, and ignored. A `target` with `object` on a `process`
  node, or one with `process` on an `object` node without `type` and `object`, is a mistyped field:
  `W-MAPA-ELEMENTO`, as today.
- **Writers** put in `target` only an object that exists when the node is written, of a type of the
  registry.

**Look (normative for the canvas and `renderMapSvg`).** The rectangle, colours and centred name of a
process node, square corners. A node at least 56 high also has two lines of 10-unit text, inset 8 from
the left: the type (`Document`, `System`) at the top and, once the uses are known, how many processes
use the object at the bottom (§ 4.4). Lower nodes leave both out; the text alternative always has them.
A new object node is 180 × 72. An unresolved target is drawn broken as RM-02 § 8.2 says: dashed border
and `! `.

## 4. Relations: lines nobody draws

### 4.1 The two relations

| Token | From → to | Read from | Wording (forward; backward) | Line |
| --- | --- | --- | --- | --- |
| `depends-on` | `system` → `system` | The field `dependsOnRefs` (§ 5) | depends on; needed by / depende de; requerido por | Dashed `8 4`, filled arrowhead |
| `uses` | process → `document`, `system` | The BPMN of the process, through the usage index: `systemRef`, `documentRef`, `input` and `output` | uses; used by / usa; usado por | Dotted `2 4`, open arrowhead |

- **A relation is a fact of the catalog or of a process, not of the drawing.** It is stored once, there
  (§ 5; the BPMN), and a map only shows it. No map file ever holds one, so none can go stale, and two
  maps cannot say different things.
- **Every relation of the registry is shown on every map**, whatever its kind, between each pair of
  nodes that stand for its two ends: an object by its `target`, a process by a `process` node whose
  target is that process. A node that targets a map, a placeholder, a broken node, one of a type without
  a row and a group are never an end.
- `uses` covers every element of the process and the process itself.
- **A drawn relation never adds a node.** What is not on the map is said in words (§ 4.4).

### 4.2 How they are told apart from what is drawn by hand

- **A line that touches an object box is always a fact of the repository.** `flow` links join `process`
  and `group` nodes only, exactly as RM-02 § 2.4 says today. The canvas offers no connect tool on an
  object node; a link in a file with such an end is not drawn and is kept (`W-MAPA-ENLACE`, as today
  for a label). So nobody can draw an arrow between two systems and believe it was recorded as a
  dependency (§ 24, decision 2).
- A `flow` is a solid line. A relation is dashed or dotted, so the difference never rests on colour.
- Relations cannot be selected, moved, bent, named or deleted on the canvas, take no part in its undo
  and are never handed to the code that turns the canvas into a map file. That code appends every
  connection it does not know as a new link today (`reconciliar`, `apps/web/src/mapa/exportMap.ts`)
  **(read)**, so relations **must not** be connections of the canvas model.
- The app has a switch to hide them. It is not stored in the map and does not change an export.

### 4.3 What one relation is: the same rules for every row

These hold for any row of the registry, today's and later ones, in the picture and in every list.

1. **One relation is a row, a `from` node and a `to` node.** Several facts of one row between the same two
   things, in the same direction, are one relation: a process that uses a system in six tasks, or two
   references from one object to another.
2. **Labels.** A row may give its facts a label (§ 7.2). The relation has the distinct ones, in the order
   its source holds them: the first 5, each cut to 64 characters, in `labels`; the number of the others in
   `moreLabels`. They are drawn as one text, joined by `, ` and ending in ` +N` when there are more, centred
   on the line at one third of its length from the `from` end.
3. **Both directions.** A → B and B → A of one row are **two relations**: two rows in every list, two
   sentences, two toward the limit. They are drawn as **one line** with an arrowhead at each end, and each
   keeps its own labels at its own third. When the limit of § 4.5 leaves one of them out, the line has only the
   arrowhead of the other. Its `<g>` has the `from` and `to` of the one that comes first,
   and `data-both="true"`.
4. **A thing related to itself.** The row says which of the two holds. *Not allowed* (`depends-on`): writes
   refuse it, and one found in a file is no relation, with the warning of the field's contract. *Allowed*:
   one relation from each node of that thing to the same node, never to another node of the same thing,
   drawn as a loop at the right edge: from a third of the height, 16 units out, back at two thirds, the
   arrowhead there, the label to its right.
5. **Path.** The straight line of RM-02 § 2.4 with no waypoints. Where that rule leaves nothing to draw
   (boxes that overlap or contain each other) there is no line and no diagnostic; the relation stays in
   the lists with `drawn: false`.
6. **Two rows between the same two nodes.** The line of the first row of the table is drawn as rule 5 says.
   Each following row's is moved 8 units more, sideways: to the right as seen from the node that comes
   first in `nodes`.
7. **Order.** The place of the row in `MAP_RELATIONS`; then the place of the `from` node in `nodes`; then that
   of the `to` node. It is the order of every list, and the later is painted above the earlier. Relations
   are painted above every node and below every `flow` link.

### 4.4 Which processes use an object

| Where | What it says |
| --- | --- |
| On the node, and in the text alternative | `Used by N processes`, `Used by 1 process`, `Used by no process` |
| In the panel of the node | The same number, then the list of processes by name, each with its relations, those already on the map marked. It shows 100 at a time and gives the total |
| On the map | A `uses` line to each process that is on the map |

- N counts distinct processes with a relation of the row `uses`, of the whole repository and not only those on the map.
- A type that is an end of another row from `process` has one number per row; the contract of that row
  gives its words and the name of its number ([RM-08](PRODUCTS_AND_DATA.md) § 8).
- Only a node whose target resolves has it, and only for a type that is an end of `uses`. A placeholder, a
  broken node and a plain box say nothing: the processes that name a missing id are in the summary of
  the repository.
- **Missing is not zero.** Until the processes are read, no number and no line are shown, and the panel
  says `Reading the processes…`. When some process cannot be read, N is a minimum: `Used by at least N
  processes`, also for 0, and the map says how many could not be read. In Spanish: `Lo usan N procesos`,
  `Lo usa 1 proceso`, `No lo usa ningún proceso`, `Leyendo los procesos…`, `Lo usan al menos N procesos`.
- The panel can put a listed process, or an object of either side of a relation between objects, on
  the map: an explicit action, one command of the canvas. Nothing else adds nodes.

### 4.5 The limit of relations

One process on 1,000 nodes and one system on 1,000 make 1,000,000 relations in a valid map of about 230 KB.
So the limit is on what is **produced**, not only on what is drawn:

- `mapRelations` returns at most **4,000** relations, the bound RM-02 § 2.1 puts on links: the first in the
  order of § 4.3. The picture, the text alternative, the CLI, MCP and the canvas use that list and no
  other, so none can pass it. One with `drawn: false` takes a place, as any other.
- `notListed` is the exact number of the rest. It **must** be counted without producing them, per row and
  per direction: for each pair of related things, the nodes of one times the nodes of the other; for a
  thing related to itself, its nodes.
- It is never silent. The app, the text alternative, the CLI and the picture itself, below its last box,
  say `N relations are left out (limit 4,000).` / `N relaciones quedan fuera (límite 4000).`; the JSON
  answers have `notListed`. N is written without digit grouping, as the counts of the engine's messages are
  today.
- The processes that use an object are kept once per object, not per node.

It is reachable without repeated nodes too: a map with 200 processes and 1,800 objects of the largest
synthetic repository has 21,588 **(ran, prototype)**.

## 5. `dependsOnRefs` on a system

| Field of `system` | Type | Required | Meaning | Valid on write |
| --- | --- | --- | --- | --- |
| `dependsOnRefs` | array of system ids | no | The systems this one needs to work | A list field of RM-03 § 4.1: each id once, an empty list is not written. Never the system itself |

It is written after `url`. It is a **list field of RM-03** in every respect: the reference table
(`REFERENCE_FIELDS`), where used, safe delete, the sheet, the form, the CLI and MCP follow from that.

**Why a field of the object and not of the map.** Epic #916 asks that a system appear in where-used,
impact, tables, Excel, CLI and MCP and never be copied. A dependency kept in a drawing would be in none
of them, and two maps could disagree. It is stored on the system that depends, one side only; "needed
by" is derived.

| Found in a file | What happens | Diagnostic |
| --- | --- | --- |
| Not an array, or an entry that is not text | **Editable**, like `role.poolLinks` and `unit.external` (RM-03 § 2.6): a system that loads today must not stop loading. The text entries count as references; the value is kept as found until someone edits the field, and an edit replaces it whole | `W-SISTEMA-DEPENDENCIA` |
| The system's own id | Kept as written. No line; in the impact report, only a step of `cycles` (§ 11.3). Exactly as a unit that is its own parent today **(ran)**: it does not stop a delete, and everywhere else it is a use like any other, so where used and the card list it and the summary does not call the system unused | `W-SISTEMA-DEPENDENCIA` |
| An id twice | Counts once | `W-REF-DUPLICADA`, as in RM-03 |
| An id of no system | Unresolved, kept | `W-REF-SIN-CATALOGO`, as in RM-03 |
| An empty list | The same as absent | none |

**Writes** check the ids they add (RM-03 § 8.2): reasons `invalid`, `no-reference` and
`duplicate-reference`, and one new reason of `LILA-CATALOG`, `self-reference`, for the system's own id:

| Reason | English | Spanish |
| --- | --- | --- |
| `self-reference` | `system/<id> cannot depend on itself.` | `system/<id> no puede depender de sí mismo.` |

**Cycles are accepted** (A needs B, B needs A): they are real, so refusing them would only keep them out
of the record. They are not a problem to report, so lint is silent. The map draws them, and the impact
report lists them cut (§ 11.3).

## 6. The group of a document

**A group is a `group` node of the map** (RM-02 § 2.2), and a document is in the group it is drawn in.
It is an opinion of that map, not a fact about the document: the same procedure may be under "Front
office" on one map and under "Audit" on another, and both are right. Nothing new is stored.

Scope 4 of the epic asks where-used, tables and Excel for *the document*, which has them as a catalog
object; the group appears where the map appears: on the canvas, in the text alternative, in the exports
and in `lila map show` and `get_map` (`parent`). A group that must be filtered in a table is an
attribute of the object today. Decision 1 of § 24 has the alternative, a catalog field, which could be
added later without touching this format.

## 7. The registry, and how a row is added

Three constant tables of the engine, `MAP_KINDS`, `MAP_OBJECT_TYPES` and `MAP_RELATIONS`. The canvas,
the renderer, the text alternative, the CLI and the MCP server read them and hold no list of their own.
They are looked up as own keys, so `constructor` is an unknown token (#762).

### 7.1 The tables

- **Map kinds:** token, the two names, the object types offered. § 2.
- **Object types:** catalog type, the two names. Today's rows: `document` (Document / Documento) and
  `system` (System / Sistema). [RM-08](PRODUCTS_AND_DATA.md) § 8 adds `product` and
  `data-entity`.
- **Relations:** token; the types of each end (`process` or object types); the source, one of the two of
  § 7.2; the two wordings in both languages; one of the two lines of § 4.1; whether a thing may be related
  to itself (§ 4.3, rule 4; no for both rows of today).

### 7.2 Adding a row, and extending one

[RM-08](PRODUCTS_AND_DATA.md) § 8 (products and data) adds and extends rows by these rules:

1. **A map kind:** a token of `^[a-z][a-z0-9-]{0,31}$` that is not in the table, two names, types that
   have a row.
2. **An object type:** a catalog type whose contract is written and whose objects are not personal data.
   Nothing else is needed: node, target, index, delete and exports are the same for every row.
3. **A relation:** a token of the same grammar, added **at the end of the table**; types that have a row, or
   `process`; one of the two lines, not the one of a row that can join the same two types; whether a thing
   may be related to itself; and **one source**, which already stores the fact once:
   - *the usage index*: `from` is `process`, and for each type at `to`, the BPMN tokens that count
     (today `system`: `systemRef`; `document`: `documentRef`, `input`, `output`);
   - *a field*: for each type at `from`, a row of `REFERENCE_FIELDS`, so that where-used and delete see it.
     A field that holds more than ids brings a function from the object to a list of `{ type, id, label? }`,
     and gives the same references to the usage index. `label` is a role or a cardinality (§ 4.3, rule 2).
4. **An existing row may gain** end types that have a row, and with each type its tokens or its field. Its
   token, direction, wording, line, place and self rule never change, nor what it says of the types it
   had.
5. **Not allowed for a row:** a new node or link kind, a new member of `target`, a stored copy of a
   relation in the map, a `formatVersion`, a diagnostic of its own, or a rule that § 4.3 does not have.

**A new row can add lines to a map nobody edited**, because relations are derived: a build that knows
more shows more. The map file does not change.

**Tried on paper** with what #917 asks. The names are only an illustration: the rows are those
of [RM-08](PRODUCTS_AND_DATA.md) § 8.

| Row | Written as | What § 4.3 answers |
| --- | --- | --- |
| Kinds `products`, `data`; types `product`, `entity` | Rows of the first two tables | — |
| `component-of`: product → product | New; a field; dashed; not to itself | A product in two products: two relations. Two that contain each other in a file: rule 3 |
| `relates-to`: entity → entity | New; a field with a function, `label` such as `billing 1..n`; dashed; to itself allowed | An order with a billing and a delivery address: one relation, two labels. An employee's manager: rule 4. Both sides declared: rule 3, each with its label |
| `uses` | Extended: `product` and `entity` with their tokens | Nothing new; `document` and `system` as before |

### 7.3 What an app does with a row it does not know

| In the file | A build with this contract and without the row | 2.0.0-alpha.8 (ran, § 16) |
| --- | --- | --- |
| A map `kind` | Opens as a process map; `W-MAPA-TIPO`; kept | Opens; kept as an unknown field |
| An object node of an unknown type | Drawn as a plain box with its `name` or the id; can be moved, renamed and deleted; `W-MAPA-OBJETO-TIPO`; `target` kept | Not drawn; `W-MAPA-ELEMENTO`; kept |
| An object of an unknown type | Read-only, as today (RM-01 § 2.4), so it cannot be deleted there | The same |
| The field of an unknown relation | An unknown field of the object: kept. No line, and nothing says one is missing, because this build cannot know | The same |

## 8. A complete example

`maps/map-app1icat10n1.json`, on the synthetic "Hotel" repository
(`packages/engine/test/project/fixtures/hotel.ts`; [examples policy](EXAMPLES_POLICY.md)):

```json
{
  "formatVersion": 1,
  "id": "map-app1icat10n1",
  "name": "Applications",
  "kind": "applications",
  "revision": 1,
  "nodes": [
    { "id": "node-fr0nt0ff1c31", "kind": "group", "name": "Front office", "x": 0, "y": 0,
      "width": 480, "height": 160 },
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 20, "y": 50, "width": 160, "height": 60,
      "parent": "node-fr0nt0ff1c31", "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-pms000000001", "kind": "object", "x": 270, "y": 44, "width": 180, "height": 72,
      "parent": "node-fr0nt0ff1c31", "color": "blue",
      "target": { "type": "system", "object": "system-h0pms00000a1" } },
    { "id": "node-pay000000001", "kind": "object", "x": 560, "y": 44, "width": 180, "height": 72,
      "target": { "type": "system", "object": "system-h0pay00000b2" } },
    { "id": "node-l0yalty00001", "kind": "object", "name": "Loyalty app (not chosen yet)", "x": 560,
      "y": 160, "width": 180, "height": 72 }
  ],
  "links": []
}
```

`catalog/system/system-h0pms00000a1.json`:

```json
{
  "type": "system",
  "id": "system-h0pms00000a1",
  "name": "Property system",
  "revision": 1,
  "url": "https://example.com/pms",
  "dependsOnRefs": ["system-h0pay00000b2"]
}
```

With `Verify booking` of Check-in naming the Property system, the map draws two relations: Check-in
*uses* Property system and Property system *depends on* Payment gateway. The boxes say `Used by 1
process` and `Used by no process`: Check-in does not name the gateway, and the map does not pretend it
does. The placeholder says neither a type nor a number. On a document map the only differences are
`"kind": "documents"` and `"type": "document"`.

## 9. Validation

A map is checked in the order of RM-02 § 8.1; **no file-level check is added**, so nothing here can
exclude a map. Per node, in this order: the fields every node has; `kind`; for `object`, that `target`
is absent or has `type` and `object` as text, otherwise `W-MAPA-ELEMENTO` as today.

New lint warnings of `lintMaps`. `W-MAPA-TIPO` comes first of its map, before those of its nodes. The other
two stand where `W-MAPA-PROCESO-AUSENTE` does for a process node: before `W-MAPA-PADRE` of the same node.
Both texts are normative:

| Code | Condition | English | Spanish |
| --- | --- | --- | --- |
| `W-MAPA-TIPO` | `kind` of the map is present and is no token of the registry | `map <map>: the kind <value> is not one this version knows; the map is shown as a process map and the kind is kept.` | `mapa <map>: el tipo <value> no es uno que esta versión conozca; el mapa se muestra como mapa de procesos y el tipo se conserva.` |
| `W-MAPA-OBJETO-TIPO` | `target.type` has no row | `node <node> (map <map>): objects of type "<type>" cannot be shown on a map by this version; the node is drawn as a plain box and its target is kept.` | `nodo <node> (mapa <map>): esta versión no puede mostrar en un mapa objetos de tipo "<type>"; el nodo se dibuja como una caja simple y su destino se conserva.` |
| `W-MAPA-OBJETO-AUSENTE` | The type has a row and no loaded object of that type has the id; text outside the id grammar included | `node <node> (map <map>): the target <type> "<object>" matches no object of the catalog; the node is drawn broken and kept as it is.` | `nodo <node> (mapa <map>): el destino <type> "<object>" no coincide con ningún objeto del catálogo; el nodo se dibuja roto y se conserva tal cual.` |

`<value>` is the JSON text of the value, cut to 64 characters. New object warning, in
`catalogWarnings` and in the app's problem list:

| Code | Condition | English | Spanish |
| --- | --- | --- | --- |
| `W-SISTEMA-DEPENDENCIA` | Malformed (§ 5) | `system/<id>: dependsOnRefs is not a list of system ids; it is kept as it is.` | `system/<id>: dependsOnRefs no es una lista de ids de sistemas; se conserva tal cual.` |
| — | Its own id | `system/<id>: dependsOnRefs lists the system itself; it is kept as it is and not drawn.` | `system/<id>: dependsOnRefs lista el propio sistema; se conserva tal cual y no se dibuja.` |

## 10. Where used, rename and delete

### 10.1 Two indexes, as today

`usageIndex` is unchanged by maps (RM-02 § 10): it answers which processes and objects *refer to* an
object. `dependsOnRefs` is in it, as every list field: `{ "object": "system/…", "field": "dependsOnRefs" }`.

`mapIndex` gains the map nodes that *show* an object:

- `objects`: by `<type>/<id>`, the nodes `{ map, node }`, in the order of the other lists. Only types of
  the registry, only targets that resolve.
- `unresolved` gains entries `{ map, node, object: { type, id } }`.

"Where used" shows both, apart. A map is not a reason for the object to exist, so an object that is only
on a map is still **unused** (§ 11.1) and says on how many maps it is.

### 10.2 Rename

Writes the object's file. No map, no other object (§ 3).

### 10.3 Delete

Deleting an object that a readable map shows is **refused** like any object in use:
`E-OBJETO-EN-USO` (engine `LILA-OBJECT-IN-USE`). Its uses are those of the usage index, then those of
the map index, each worded `map <map id>/<node id>` (`mapa …` in Spanish), and the count is of both.

| | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Map nodes | Lose `target` and take the object's name when they had none, as RM-02 § 7.3: a named placeholder in the same place, size and colour | `target.object` takes the new id. A `name` of its own stays |
| `dependsOnRefs` | The id is removed; a list left empty is removed | Replaced in place; dropped when the new id is already in the list, **or is the system that holds the list** |

- One operation and one write with the models and the other objects. Each map it changes goes one
  revision up, once. A map that would pass a bound of RM-02 § 2.1 refuses the whole operation
  (`LILA-MAP-INVALID`).
- `CatalogChange` gains `maps`, the ids of the maps rewritten, **only when there are any**, so every
  other answer keeps its shape. The CLI prints, per map, `map <id>: N nodes became placeholders` or
  `map <id>: N nodes now show <type>/<id>` (`mapa <id>: N nodos pasaron a ser marcadores`, `mapa <id>: N
  nodos muestran ahora <type>/<id>`).
- `dryRun` reports the same and writes nothing.
- **Nodes this build cannot read as object nodes of the registry are not uses**: maps it excluded, and
  targets of a type without a row. RM-01 § 3.4's last rule.
- Deleting a system that others depend on follows the same command; the refusal lists them.
- Deleting or detaching a **process** is RM-02 § 7.3, unchanged. Its `uses` lines go with it.
- Adopting a reference (`adoptReference`) never writes a map. When the id can be kept, a broken node with
  that target resolves by itself. When it cannot (text outside the id grammar, only possible by hand), the
  object gets a new id and the node stays broken until *Pick another*.

### 10.4 Undo in the app

The one-level "Undo last catalog change" puts back the maps the change rewrote, as it does the models:
target and name of those nodes as they were, one revision up. It is refused, naming the map, when one of
them was edited since. A catalog change that rewrites the map on the canvas redraws it and ends the
canvas's own undo history, as a process delete does today (`MapCanvas.tsx`) **(read)**; otherwise a later
undo on the canvas would bring back a target the delete removed.

This is the current interface. In Studio there is one line of changes, for maps and catalog alike
([its contract](design/workspace/04-computer.md)); there a map rewritten by a catalog change is one of the
files of that entry, and its rules replace this section.

## 11. Summaries, cards and impact

### 11.1 Repository summary

- `unresolvedMapTargets` gains one row per unresolved object target: `missingObject: { type, id }` in
  the JSON; in the workbook, the type in the existing column for the missing type and the id in the one
  for the missing id. Both follow the persons rule of § 19. `examined` counts object targets of registered types too.
- `unusedObjects` keeps its meaning, no use in the usage index. A row whose object is on some map has
  `onMaps`, the number of maps. The sheet has the column `On maps` / `En mapas` only when a row has it.

### 11.2 Object card

`objectCard` gains `mapUses`: `{ map, mapName, node, nodeName, group? }`, by map name, map id and node
order, **only when there are any**. `group` is the name of the group the node is in, so the card of a
document says its groups. The workbook then has a sheet `Maps` / `Mapas` after the object uses. The
card of a system lists its dependencies among its references and the systems that need it among its
object uses, with nothing new. The app's card opens the map with the node selected.

### 11.3 Impact report (RM-06 § 6; built, #1162)

| From | To | By | Goes on from there |
| --- | --- | --- | --- |
| system | the systems that depend on it | `system.dependsOnRefs` | yes |
| object | the map nodes that show it | `target.object`, as `mapIndex` resolves them | no |

- So a payment gateway reaches the property system (1), the tasks that use the property system (2) and
  their processes (2). A system's own dependencies are not reached: the direction is always from the
  referenced to what references it.
- Objects that are listed and not followed (what a role owns) do not bring their maps either.
- A node reached both as an object and through a process cannot exist: it has one target. A row of
  `maps` shows an object *or* a process. In the export an object row leaves `process` empty and has
  `<type>/<id>` in `through`.
- `cycles` gains the steps between systems in one loop: `kind` = `system`, `from` the system that
  depends, `element` empty, `to` the system it depends on, after the units, in catalog order. A
  system that depends on itself is one step, as a unit that is its own parent.

## 12. Table and Excel

The `system` sheet gains two columns after `url`: `dependsOnRefs` and `dependsOnRefs.name`, a list of ids
and its companion, with the cells and the import rules of RM-03 § 10. The table of the app gains the same
two. The headers are there in every repository, as with `unit.external`: it is the one output that
changes for a repository that uses nothing of this contract.

- A sheet exported before this contract has no such column, and an import leaves the field alone. A
  2.0.0-alpha.8 that is given the new sheet reports the column as ignored and keeps the field **(ran)**.
- A malformed value, also one that is not an array, is exported as its compact JSON text (`"x"`, `["a",3]`),
  and that same text back is "no change", as RM-06 § 3.4 for `external`. Any other text is read as the list
  it says (RM-03 § 10).
- A row that adds the system's own id is refused with `self-reference`.
- Maps have no sheet: a map is not a table. Which objects a map shows is in `lila map show --json`.

## 13. Text alternative and exports

- **`mapOutline`** lists object nodes among the others: `{ kind: "object", id, name, target?: { type, id,
  resolved }, usedBy? }`. With the relations given, `usedBy` is the number of § 4.4, and after the links
  comes one item per relation of the list of § 4.5, `drawn: false` included: `{ relation, from: { id, name },
  to: { id, name }, drawn, labels?, moreLabels? }`, shown as "Property system depends on Payment gateway".
  Without object nodes the result is today's.
- **`renderMapSvg`** draws object nodes always, and relations and counts when it is given them:
  `relations`, the result of `mapRelations(document, mapId, usage)`, and `locale` for the words of §§ 3,
  4.4 and 4.5. Each line is `<g data-map-relation="<token>" data-from="…" data-to="…">`. **Every export
  gives them**; only the canvas may draw a map before the processes are read.
- SVG, PNG, PDF and print of the app are those of RM-02 § 11. A map without object nodes gives the bytes
  it gives today.
- The Word/HTML document and the phone viewer stay as RM-02 § 11 leaves them.

## 14. CLI and MCP

Read-only: nothing here changes the project. Creating and editing maps from an agent waits, as RM-02
§ 12 says.

The MCP hint `readOnlyHint` promises more: the call writes no file at all, so a client may run it
without asking. `list_maps` and `get_map` declare it. `export_map` does not (#1324): with `saveTo` it
writes a file, and with `overwrite` it can replace one outside the project. No tool with `saveTo`
carries the hint, not even in a call that leaves `saveTo` out, since the hint belongs to the tool.

| CLI | MCP | Answers |
| --- | --- | --- |
| `lila map list <project.lila> [--json]` | `list_maps({ project, locale? })` | `{ file, maps, problems }` |
| `lila map show <project.lila> <map id> [--json]` | `get_map({ project, map, section?, offset?, locale? })` | `{ file, map, unreadable, notListed, nodes, links, relations, warnings }` |
| `lila export map <project.lila> <map id> [--out file.svg] [--force]` | `export_map({ project, map, saveTo?, overwrite?, locale? })` | The SVG, paper look: on stdout or `{ map, svg }`; with a file, its path or `{ map, file }` |

- `maps`: `{ id, name, kind?, description?, revision, nodes, links, warnings }`, the last three numbers, by
  name then id. `problems`: the excluded maps, `{ file, message }`. A project without maps answers
  with an empty list and exits 0. `list_maps` takes `offset?` and gives `maps` in pages, as below.
- `map`: `{ id, name, kind?, description?, revision }`. `unreadable`: the processes that could not be read,
  as in the repository summary. `notListed`: the relations over the limit of § 4.5.
- `nodes`, in file order, drawn nodes only: `{ id, kind, name, parent?, target?, usedBy? }`. `name` is what
  the box shows. `target` is `{ type, id, slug?, resolved }`, with `type` `process`, `map` or the object
  type. `usedBy` is the number of § 4.4, a minimum when `unreadable` is not empty; the processes are in
  `find_usages`. No geometry: that is `export_map`.
- `links`: `{ id, from, to, name? }`. `relations`: `{ relation, from, to, drawn, labels?, moreLabels? }`, node
  ids, in the order of § 4.3, at most 4,000. `warnings`: those of `lintMaps` for this map, `{ code, node?, link?, message }`.
- In MCP the four lists are `{ total, rows }` with at most 500 rows, `section` and `offset` for the next
  ones. As in `get_repository_summary` today, a page over 9 MB is halved until it fits, and the call is
  refused only when one row does not. `total` counts the rows there are to ask for, so `notListed` is not
  in it. An SVG over 9 MB is refused with `saveTo` as the way out. The CLI writes the lists whole.
- An id that is no loaded map exits 1 (`LILA-NO-MAP`); a map is never found by name, which may repeat.
- **What exists follows the field and the index:** `catalog create|update` take `--depends-on-ref <id>`
  (repeatable, replaces the list) and `--clear-depends-on-refs`; the MCP tools take `dependsOnRefs`.
  `catalog usages` and `find_usages` gain `mapUses`: with an id, a list of `{ map, node }`, unresolved
  targets of that id included; without one, an object by `<type>/<id>` of the objects of the catalog; in both cases **only when there
  are any**. It grows with the nodes of the maps, never with pairs of them, and an MCP answer over 9 MB is
  refused. `catalog delete`, `insights object`, `insights summary` and their tools change as §§ 10 and
  11 say. `lila validate` prints the new catalog warning; it still does not lint maps.

## 15. In the app

Views are components both the current interface and "Studio" (#915) can mount.

- **New map** asks the kind, "Process map" by default. The list of maps shows the kind beside the name.
- **The palette** has one tool per object type the kind offers. It opens the catalog picker of that type,
  which can search, choose **several at once** (up to 200) and create one, as the picker does today. The
  chosen objects are placed in a grid, in one command of the canvas; those already on the map are marked.
- **The panel** of an object node: name, colour, what it shows with *Open*, *Pick another* and *Detach*
  as a process node has; the processes that use it; for a system, what it depends on and what needs it.
  The dependencies are edited there with the editor of the system's form: it is a change of the
  **catalog**, undone with "Undo last catalog change" (in Studio, by its one Undo), and the panel says so.
- Enter or a double click on an object node opens its card, from which "On maps" leads to every map.
- The confirmation of a delete lists the nodes as `<map name> › <node name>` with the other uses.

## 16. Compatibility on open

Candidate files were run on 2.0.0-alpha.8, 2.0.0-alpha.3 and 1.0.2: the engine, the CLI, the MCP server
and, for alpha.8, the code that turns the canvas into a map file. The apps themselves were not opened.

| What | 2.0.0-alpha.8 (ran) | 2.0.0-alpha.3 (ran) | 1.0.2 (ran) |
| --- | --- | --- | --- |
| The repository | Opens | Opens; has no maps, keeps `maps/` as entries it does not know | Refused, `E-MANIFEST`, as any version 3 file; nothing written |
| A map with `kind` | Loads and is editable. After an edit `kind` is kept, moved after `links` | Kept byte for byte | — |
| An `object` node | Not drawn, `W-MAPA-ELEMENTO`, kept. Moving another node and saving leaves it as it was | Kept byte for byte | — |
| Editing around: the CLI and MCP writes to the catalog, a model and a process name; save as archive → folder, folder → archive, folder → folder, archive → archive | Every map file byte for byte | The same | — |
| Deleting the group the node is in | The node keeps the `parent` of a group that is gone: `W-MAPA-PADRE` in a newer build, drawn at the top level | — | — |
| Deleting an object that only a map shows | Not refused: it cannot see the node. The node stays, broken in a newer build | The same | — |
| `dependsOnRefs` through the form's operation, the table, an Excel import, `catalog update` and MCP | Kept, also when another field changes | The same (it has no table editor) | — |
| Deleting a system others depend on | Not refused; the id stays, unresolved in a newer build | The same | — |

- **Why `formatVersion` stays 1.** A new one makes alpha.8 exclude the whole map
  (`map format version 2; this version understands 1. Not loaded; kept as is.` **(ran)**), its process
  nodes included. RM-02 § 1.3 asks for it only when a version 1 reader would misread or damage the map.
  It does neither: it leaves out the boxes it does not know, says so and writes them back.
- **Why a new node kind and not a new member of `target`.** `{ "kind": "process", "target": { "object": … } }`
  gives the same result in alpha.8 **(ran)**; a box that is not a process should not say it is one.
- **Why the repository version stays 3.** Everything an older alpha can get wrong ends in a reference
  that resolves to nothing, which is kept and reported. Nothing is lost or misread (RM-01 § 1.4).
- 2.0.0-alpha.1 and alpha.2 drop every map on some save paths; RM-02 § 9.3 says which, unchanged.

## 17. What every save path keeps

Nothing new is stored outside a map file and a system file, so the rules of RM-02 § 2.5 and § 9.3 and of
RM-04 § 9.1 hold as they are: archive, folder, the four directions of a copy, recovery and a browser
reload carry both files. A map or a system nobody edited keeps its bytes; an edited one keeps its unknown
fields, those of `target` included.

| Operation | Maps | Systems |
| --- | --- | --- |
| Rename a process, a map or an object | No map with a target to it changes | — |
| Duplicate a process | No map changes; the copy is one more process that uses the object | — |
| Delete a process | Its nodes are detached (RM-02 § 7.3) | — |
| Delete an object | § 10.3 | § 10.3 |
| Import a process from another repository (RM-01 § 3.5) | Never brings a map | A system that comes along keeps `dependsOnRefs` as it is; ids that did not come are unresolved |

## 18. Byte-identical outputs

For a repository with none of `kind`, `object` nodes and `dependsOnRefs`, everything is the bytes of
today: every file of the archive and the folder, `mapOutline`, `renderMapSvg` and the exports of a map,
`usageIndex`, `lintMaps`, `lintCatalog`, `processTree`, cards, summary, RACI, results, the process
document and every CLI and MCP answer. The exceptions are the two columns of the `system` sheet (§ 12),
the help texts and the list of MCP tools. For a repository that uses them, every map and object nobody
touched keeps its bytes through every writing command and tool.

## 19. Privacy and hostile input

- A map of this contract holds ids, geometry and what the user typed. It adds no owner, author or date.
- **Persons.** `person` never gets a row (§ 7.2). **Any output of this contract** that would print the id of
  an object target that is unresolved or of a type without a row, when that id is a person's or starts
  with `person-`, prints `a person (name left out)` instead, the words of `get_object_card` today:
  - the box and the text alternative (§§ 3, 13), and `name`, `target.id` and the `message` of a warning in
    § 14, where the same holds for an unresolved process or map target;
  - the summary (§ 11.1): `missingObject.id`, and `nodeName` when it is that id, in the JSON, the workbook,
    the app's exports and MCP. There `--persons` / `includePersons` prints them, as it does for the rest;
  - the card of a system whose `dependsOnRefs` names one: the rule of `REFERENCE_FIELDS` covers its ids
    today, and entries that are not text **must** be covered as well.

  Only the panel of a node, the app's own problem list and the catalog sheet, which holds stored values,
  show the id. The drawing of process nodes does not change. What a user types in a box is theirs, as in
  RM-02.
- An exported SVG shows the names of processes, systems and documents. That is its purpose; the owner of
  a system and its URL are not in it.

| Input | Rule |
| --- | --- |
| Ids, types or kinds named `constructor` or `__proto__` | Looked up in `Map`s or as own keys (#762). Alpha.8 keeps such a target as written **(ran)** |
| A `parent`, sub-map or dependency cycle; a chain of 700 systems | The drawing needs one step per relation and never walks. The impact report visits each item once, without recursion |
| A map over 2 MiB, 2,000 nodes or 4,000 links | Refused as a whole, RM-02 § 2.1. An object node counts as a node |
| One process on 1,000 nodes and one system it uses on 1,000: 1,000,000 relations | At most 4,000 produced, in the picture and in every list, the rest counted (§ 4.5) |
| A `dependsOnRefs` with many ids | Read once per distinct id; the same limit |
| A field with thousands of labels between two things | 5 of 64 characters, the rest counted (§ 4.3, rule 2) |
| Names with markup, control characters or a leading `=` | Escaped in the SVG as every name (`escapeXml`); in a sheet the rule of #743 and RM-03 § 10 |
| A type or an id used as a path | Never: they are looked up in what was read |
| ZIP tricks, names that differ in case, reserved Windows names | No new entry name exists. RM-01 § 2.3 and RM-04 § 9.1 hold |

## 20. Cost

On the largest synthetic repository (`npm run synthetic -- --size l`: 200 processes, 700 systems, 2,500
documents, 50,000 references), medians on a shared 4-core Linux machine, Node 22, not the reference
hardware of RM-01 § 9:

| Step | Time (ran) |
| --- | --- |
| `usageIndex` of the repository, today | 857 ms |
| Object half of the index, today; with 5 dependencies on each of the 700 systems | 5 ms; 7 ms |
| `mapIndex` and `lintMaps` of a map with 2,000 nodes (340 KB) | 4 ms; 1 ms |
| Relations of that map, 200 processes and 1,800 objects: 21,588 (prototype) | 18 ms |
| First 4,000 of 1,000,000 relations and the count of the rest (prototype): two things on 1,000 nodes each; 2,000 different things | 1 ms; 102 ms |
| `renderMapSvg` of the map; with 4,000 lines, 1.7 MB | 12 ms; 27 ms |

So the cost is reading the processes, which the app already does once after open for "where used"; maps
**must** share that index and never build a second one, nor rebuild it when a node moves. An object is
used by at most 26 processes there (median 9), so the list of a panel is short, and one used by all 200
is paged (§ 4.4).

**Targets, not measured:** a map with 500 nodes and 4,000 relation lines stays interactive on the
canvas (the target of RM-02 § 13 for nodes); relations appear within 100 ms of the index being ready.

## 21. Engine surface (sketch)

```ts
type MapTarget = { readonly process: string } | { readonly map: string } | { readonly type: string; readonly object: string };
// MapNode.kind gains 'object'; MapDocument gains `kind?: string`.

MAP_KINDS: Readonly<Record<string, { names; objectTypes: readonly string[] }>>;
MAP_OBJECT_TYPES: Readonly<Record<string, { names }>>;
MAP_RELATIONS: Readonly<Record<string, { from; to; source: RelationSource; names; line: 'dashed' | 'dotted'; self: boolean }>>;  // key order is § 4.3's
type RelationSource =                    // by type
  | { usage: Readonly<Record<string, readonly string[]>> }   // { system: ['systemRef'], document: ['documentRef', 'input', 'output'] }
  | { field: Readonly<Record<string, string | ((object: CatalogObject) => { type: string; id: string; label?: string }[])>> };

createMap(document, { name, description?, kind? }): MapWriteResult;
mapIndex(document): MapIndex;      // gains `objects`, and object entries in `unresolved`
interface MapRelations {
  readonly relations: readonly { relation: string; from: string; to: string; drawn: boolean; labels?: string[]; moreLabels?: number }[];  // at most 4,000
  readonly processes: ReadonlyMap<string, readonly { slug: string; relations: readonly string[] }[]>;  // by <type>/<id>; relations: BPMN tokens as in `source`; usedBy counts the processes with a token of the row `uses`, which with the rows of this document is all
  readonly partial: boolean;       // some process could not be read
  readonly notListed: number;      // over the limit of § 4.5
}
mapRelations(document, mapId, usage: UsageIndex): MapRelations;                    // § 4
renderMapSvg(document, mapId, { look?; canvas?; colors?; relations?; locale? }): string;
mapOutline(document, mapId, { relations? }?): MapOutlineItem[];
// catalog: TYPE_FIELDS.system, SETTABLE and REFERENCE_FIELDS gain dependsOnRefs; CatalogChange gains maps?.
```

## 22. Promises the current code cannot keep

| Promise | Today (read unless marked) | Size |
| --- | --- | --- |
| A delete sees map nodes | `deleteCatalogObject` asks `usageIndex` only | S |
| A `dependsOnRefs` that is a bare text is exported as JSON | `tableCell` writes the text as it is **(ran)** | S |
| `nodeName` of an unresolved target hides a person's id | `summaryWithoutPersons` hides `process` and `missingMap` only: a process target `person-ana` shows in `nodeName` today **(ran)**, a defect of its own | S |
| Undo restores maps | `undoCatalogChange` restores catalog, models and measurements | M |
| Several objects from one picker | `SelectorCatalogo.tsx` chooses one | M |
| Lines on the canvas that are not links | The canvas has shapes and links; a layer that follows a moved box is new | M |
| A malformed list on an existing type stays editable | No list field exists on the four A1 types; the fields of the other types make an object read-only | S |

## 23. Out of scope

- Services, interfaces and nodes as types of their own; exchange with architecture tools; DMN, use cases
  and conversation models. Fixed by the epic.
- Products, components and data entities: [RM-08](PRODUCTS_AND_DATA.md), as rows (§ 7.2).
- A relation typed by hand between two objects, attributes on a dependency (protocol, criticality), and
  dependencies between documents.
- **Generating a map from the catalog**, and automatic layout, RM-02 § 13. Choosing several objects at
  once (§ 15) covers the first map.
- Object nodes for roles, units, risks, controls, KPIs, positions or persons.
- Editing maps from the CLI or MCP; maps in the Word/HTML document and the phone viewer.
- A repository setting for kinds, colours by kind, icons and shapes other than the rectangle.
- Copying a map, alone or with its objects, to another repository: no such import exists (RM-02 § 13).

## 24. Owner decisions needed

Each has the reversible default taken, so nothing blocks.

1. **The group of a document.** The group it is drawn in, per map (default), or a field of the document,
   the same everywhere and with a column in Excel? Default: the drawing. A field can be added later; one
   that was filled in cannot be taken away without losing data.
2. **Arrows drawn by hand to an object.** Not possible (default), or allowed as a comment? Default: not
   possible, so every line at a system is a recorded fact. Allowing them later changes no file.
3. **Dependencies in a circle.** Accepted and drawn (default), or refused on write as for units?
4. **An object that is only on a map.** Still listed as unused, with the number of maps (default), or
   counted as used?
5. **Deleting an object a map shows.** List the nodes, then detach them on confirmation (default), as with
   processes, or refuse until each is detached by hand?
6. **A first map made by itself from the catalog.** Out (default), or a one-time command that draws
   every system in a grid?

## 25. Suggested delivery slices (not normative)

Engine before web. Every slice keeps § 18, checked with the frozen archives and the maps of `maps-hotel.ts`.

| # | Slice | Acceptance tests |
| --- | --- | --- |
| 1 | Registry; `kind`; `object` nodes in codec, geometry, lint, outline and SVG | The example of § 8 read, drawn, edited and written; each row of § 9; unknown kind and type; 2,000 nodes |
| 2 | `dependsOnRefs`: field, checks, lint, index, sheet, table cells, CLI and MCP fields | Every row of § 5; an untouched export imports as a no-op; `self-reference` from form, batch, sheet and CLI |
| 3 | `mapIndex.objects`; safe delete with maps; `mapUses` in where used, card and summary | Refusal, `removeReferences` and `replaceWith` on two maps, dry run, atomic with a model; a person's id in `missingObject` and `nodeName`, with and without `--persons`; answers without maps unchanged |
| 4 | `mapRelations`: lines, counts, limit; in SVG and outline | Each rule of § 4.3, with a test row that has labels and allows self-relation; unreadable process; 1,000 × 1,000 nodes; the cost of § 20 |
| 5 | `lila map list` and `show`, `lila export map`, `list_maps`, `get_map`, `export_map` | CLI and MCP give the same data; paging; persons rule; every entry byte for byte after a read |
| 6 | Canvas: object nodes, kind in *New map* and the list, palette and multiple picker | 200 objects in one command and one undo; canvas and SVG agree; keyboard |
| 7 | Canvas: relations, panel, text alternative, *put on the map* | A relation is never written to the file; a moved box takes its lines; pending and partial states |
| 8 | Form and table of a system; delete dialog; undo with maps; "On maps" of the card | Undo after a delete on two maps, refused after an edit; the canvas redraws |
| 9 | The steps of § 11.3 in the impact report | With RM-06's slice, or after it |

## Where the code will be

`packages/engine/src/project/`: `map-registry.ts` and `map-relations.ts` (new), `maps.ts`,
`map-geometry.ts`, `map-index.ts`, `map-lint.ts`, `map-outline.ts`, `map-render.ts`, `usage.ts`,
`catalog.ts`, `catalog-ops.ts`, `catalog-lint.ts`, `catalog-table.ts`, `insights-*.ts`;
`packages/engine/src/project-fs/` and `cli-map.ts` (new); `packages/mcp/src/server.ts`;
`apps/web/src/mapa/`.
