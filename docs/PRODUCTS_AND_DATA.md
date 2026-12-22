# Products and data (RM-08): products, data entities, who makes and uses them, and their maps

> Read this in: [Español](es/PRODUCTS_AND_DATA.md).

**Status:** proposed on 2026-12-22 (ADR-041); the contract for the epic of product and data maps (#917,
session 15). Nothing in this document is implemented unless it says "today". It builds on
[the repository contract](REPOSITORY_CONTRACT.md) (RM-01), [the catalog types](CATALOG_TYPES.md)
(RM-03), [SIPOC and impact](SIPOC_AND_IMPACT.md) (RM-06) and [the map kinds](MAP_KINDS.md) (RM-07), and
adds rows to the registry of the last. What it does not mention stays as those say.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `a9d25dd4`; "1.0.x" means 1.0.2. A claim marked **(ran)**
was checked by running the named version on hand-made files; **(read)** means the code was read and not
run.

## 1. What this contract adds

| Addition | Where it is stored | § |
| --- | --- | --- |
| Two catalog types: **product** and **data entity** | `catalog/product/<id>.json`, `catalog/data-entity/<id>.json` | 2, 3 |
| What a product is made of | `componentRefs`, on the product that contains | 2 |
| What an entity holds, and what it relates to | `dataFields` and `relatesTo`, on the entity | 3 |
| Which processes and tasks **make** or **use** them | The BPMN, in two elements of a new sibling namespace | 5 |
| **Product map** and **data map** | Rows of the registry of RM-07 | 8 |

**No new directory, manifest member, map field or node kind, and no new version**: the repository stays
at 3 and a map's `formatVersion` at 1.

Not a database design tool: an entity says in words what the organization keeps about something. Data
types, lengths, required or unique marks, keys, indexes, lists of allowed values, inheritance and
formal cardinality are refused as fields (§ 20).

## 2. `product`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role that answers for the product | As `risk.ownerRef` (RM-03 § 4.5) |
| `componentRefs` | array of product ids | no | The products it is made of | List rules of RM-03 § 4.1; never closes a loop (below) |

```json
{
  "type": "product",
  "id": "product-h0stay0000a1",
  "name": "Hotel stay",
  "revision": 1,
  "ownerRef": "role-h0pm0000000x",
  "componentRefs": ["product-h0r00m0000b2", "product-h0brkfst00c3"]
}
```

- **One type, not two.** A component *is* a product: a breakfast is sold alone and is part of a stay.
  With a `component` type the same thing would change type, and so id and file, the day someone sells
  it. "Component" is what a product is to another, not what it is. A service is a product too.
- **Stored on the whole**, the only place. "Component of" is derived. So a change to a component
  reaches the products that contain it, the direction of RM-06 § 6.2.
- **A graph, not a tree.** A product may be a component of any number of products, and be listed both
  by a product and by one of its components.
- **No loop.** A write that would make a product contain itself, directly or through others, is
  refused (`component-cycle`, § 7). As for a unit's parent, what is checked is each **added** id,
  against the catalog as it is after the operation: a loop already in a file does not stop other edits,
  and removing an id is always allowed.
- **A loop found in a file** (a merge, a hand edit) is kept, loads, stays editable and has a lint
  warning. No reader walks components without marking what it visited.
- The order of the list is kept and means nothing. There is **no quantity**: a bill of materials is out
  (§ 21, decision 2).

## 3. `data-entity`

### 3.1 Fields

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role that answers for the data | As above |
| `dataFields` | array of `{ "name", "description"? }` | no | What is known about each one, in reading order | 1 to 100 entries (§ 3.2) |
| `relatesTo` | array of `{ "ref", "label"? }` | no | The entities it is related to | 1 to 100 entries (§ 3.3) |

```json
{
  "type": "data-entity",
  "id": "data-entity-h0b00k1ng0a1",
  "name": "Booking",
  "revision": 1,
  "dataFields": [
    { "name": "Arrival", "description": "The first night" },
    { "name": "Nights" }
  ],
  "relatesTo": [{ "ref": "data-entity-h0gu3st000b2", "label": "made by" }]
}
```

The token is `data-entity` and not `entity`, which people also use for a company.

### 3.2 `dataFields`: what the entity holds

| Member | Type | Required | Bounds |
| --- | --- | --- | --- |
| `name` | text | yes | Not empty after trimming, at most 80 characters, one line |
| `description` | text | no | Not empty when present, at most 240 characters, one line |

- Characters are UTF-16 units, as for `kpi.unit`. **One line** means none of U+0000–U+001F except the
  tab, U+007F–U+009F, U+2028 and U+2029.
- **The order is the author's** and every view keeps it. A name may repeat: a booking may have two
  "Address". Nothing refers to an entry, so it has no id.
- **It is not `attributes`.** The envelope's `attributes` (RM-01 § 2.1) are name and *value* pairs about
  the object: `Retention: 5 years`. `dataFields` says what is recorded about each booking, and never
  holds a value. The names are different in the file, the sheet, the CLI, MCP and the app, where they
  are "Data fields" / "Campos de datos" and "Attributes" / "Atributos". No code copies one to the other.

### 3.3 `relatesTo`: relations between entities

| Member | Type | Required | Bounds |
| --- | --- | --- | --- |
| `ref` | data entity id | yes | A writer only writes an id of the grammar |
| `label` | text | no | The words on the line: `made by`. Not empty when present, at most 80 characters, one line |

- Stored on the entity where it was written, read as "Booking relates to Guest (made by)" and shown from
  both. Writing it on both sides is allowed and gives two relations, each with its label.
- An entity may relate to itself (an employee's manager is an employee), and several times to the same
  one with different labels (a billing and a delivery address).
- **The same `ref` and `label` twice** (or twice without a label) is refused on write
  (`duplicate-reference`); in a file it counts once.
- The label is the author's text and nothing reads it: `1..n` may be written there, and is not checked.

### 3.4 Entries: common rules

- **Members not in the tables are kept**, after the known ones. In the form, an edit of an entry keeps its
  own. In any other write, an entry whose known members equal those of a stored one is written as that
  one, its other members included, **unless it is given with other members of its own**: then it is written as
  given, and an edit of them is not dropped. Each stored entry answers for one. The others are written as given.
- A list is replaced whole and an empty one is not written, as every list of RM-03.

## 4. A list as text

`dataFields` and `relatesTo` are written as **one line per entry**, `head: rest`, wherever they are text:
the Excel and CSV cell, the cell of the app's table and the options of the CLI. `head` is `name` or `ref`,
and `rest` is `description` or `label`:

```text
Arrival: The first night
Nights
```

- **Reading.** Text that, trimmed, starts with `[` is JSON. Any other is split at line breaks (CR LF, LF
  or CR), each line trimmed, empty lines dropped. A line is cut at its first colon that a space or the
  end of the line follows; both parts are trimmed, and an empty rest is no rest.
- **Writing.** The lines, when reading them back gives the stored value: the same entries in the same
  order with the same members. Otherwise the compact JSON of the value. So a name such as
  `Address: street`, a leading space, an unknown member and a value that is not a list lose nothing.
- **A first name that starts with `[`** (`[VIP] flag`) is read as JSON, and refused with the second message for
  `dataFields` or `relatesTo` in § 7, which says what to write. In the form each entry has its own boxes, and an
  option of the CLI is one entry and never JSON, so the rule is not there.
- **A valid list always fits a cell in this form**: at the bounds of § 3 it is 32,299 characters, and a
  cell holds 32,767. The JSON form of a list near the bounds may not; that row is then left out and
  reported (RM-03 § 10).

Run on today's XLSX writer and reader with a prototype of these rules: 16 lists (colons, brackets,
formulas, tabs, breaks, `__proto__`, the largest) came back equal, also after LibreOffice had opened and
saved the workbook. In CSV, one that starts with `'=` does not, the limit of #743 for every column **(ran)**.

## 5. References from processes and tasks

### 5.1 The elements

```xml
<bpmn:task id="Task_Verify" name="Verify booking">
  <bpmn:extensionElements>
    <lilaobjects:uses type="data-entity" ref="data-entity-h0b00k1ng0a1" />
    <lilaobjects:makes type="data-entity" ref="data-entity-h0b00k1ng0a1" />
  </bpmn:extensionElements>
</bpmn:task>
```

| Element | Meaning for a product | Meaning for a data entity |
| --- | --- | --- |
| `lilaobjects:makes` | Produces it, or delivers it | Creates, changes or deletes its records |
| `lilaobjects:uses` | Needs it, works on it or puts it in another | Reads its records |

| Attribute | Type | Required on write | Meaning |
| --- | --- | --- | --- |
| `type` | `product` or `data-entity` | yes | The catalog type of `ref` |
| `ref` | catalog id | yes | The object |

- **Make and use are told apart** because the epic asks for the processes "that make or use them". There
  is no finer split: create, change and delete is a database question. One element may have both.
- `type` is there for the reason of RM-06 § 2.1, and **reading is total** as it says there: any other value
  is an unknown type, kept, never resolved. A third type needs no new namespace.

### 5.2 A sibling namespace

`https://lila-modeler.org/schema/bpmn/objects/1`, prefix `lilaobjects`, descriptor
`lilaobjects.moddle.json`. The rule of RM-06 § 2.2 holds, checked again with these elements. In the
bpmn-js of each build with its own descriptor:

| | 1.0.2 | 2.0.0-alpha.3 | 2.0.0-alpha.8 |
| --- | --- | --- | --- |
| `<lila:uses …>`, `<lila:makes …>`, `<lila:productRef …>`: open and save, edited or not | **Lost** (ran) | **Lost** (ran) | **Lost** (ran) |
| `<lilaobjects:uses …>`, `<lilaobjects:makes …>`: open, edit another task, undo, save | Kept (ran) | Kept (ran) | Kept (ran) |
| The same on a task that is copied and pasted | The copy lacks them, the original keeps them (ran) | The same (ran) | The same (ran) |
| The same on a task whose **type is changed** (Task to User Task, to a sub-process) | **Lost** from that task (ran) | **Lost** (ran) | **Lost** (ran) |
| The same on a task that is **cut and pasted** | **Lost** from that task (ran) | **Lost** (ran) | **Lost** (ran) |

**What is lost, and what the user sees.** In the three edits bpmn-js makes a new element and copies only the
extension elements it has a descriptor for (RM-06 § 2.2). The references of *that* element go (in the first edit,
only from the copy); those of the process and of every other element stay. When what is cut and pasted is a
pool, everything in it is a new element, its process included **(ran)**. **The app says nothing**, no older app shows these references, and a
newer one cannot tell that they were there. Undoing the change of type brings them back, and so does undoing
both the paste and the cut. Today's base does the same **(ran)**. With the new descriptor registered
all three edits keep them **(ran)**, so the descriptor can be registered before the rest is built (§ 22).

The engine's own writer kept both forms in the three **(ran)**: only the canvas loses them. What RM-06 § 2.2
says about a file that uses a prefix of Lila's for something else holds for `lilaobjects`, with the same
message. Whether the two elements go in `lilasipoc` instead, which is possible only until a release carries
that descriptor, is § 21, decision 6.

### 5.3 Where, order and duplicates

- **Wherever `lila:input` may be today**: any element that can be annotated, the process and a pool
  included. A reference on a pool counts for its process, as `placeOf` does today.
- **A write** names the list of one element, `uses` or `makes`, and replaces that one whole. New elements
  go after `lilasipoc:customer` and before `lila:versionTag`: `uses`, then `makes`, attributes `type`,
  `ref`.
- As RM-06 § 2.4, for the list of that element: order has no meaning; the same `type` and `ref` counts
  once and is never written twice; an empty `ref` is a row not filled in; an entry that was there is
  written as found, extra attributes included; an entry of an unknown type is carried and not added.
- `xmlns:lilaobjects` is written only in a file that has one of these elements.

### 5.4 Documents, data objects and the SIPOC table

- **`lila:input` and `lila:output` stay what they are: documents.** A form is a document; what it is
  filled in with is an entity. An existing reference is never turned into another, and a document cannot
  be made or used with these elements.
- **BPMN data objects and data stores play no part.** They have a name and no catalog id. Lila does not
  create an entity from one, read "makes" or "uses" from its associations, or match them by name
  (RM-06 § 1, rule 4). The app does not offer these references on them; one written there by hand is a
  use like any other.
- **The SIPOC table lists them** (RM-06 § 4): what a process `uses` is in Inputs and what it `makes` in
  Outputs, among the documents. So a process that makes a product never shows an empty Outputs. Nothing is
  stored for it.

The table is built (#1006, #1011) and this only adds to it. Without `uses` and `makes` every output is the
same bytes:

| Output | What is added |
| --- | --- |
| An entry | One per `type` and `id`: a document and a product with the same id are two. An element that names it twice is there once. An empty `ref` is not listed |
| Order | RM-06 § 4.4, by name, then id, then type: `document`, `product`, `data-entity`, then any other by its text |
| `inputs`, `outputs` in the JSON | `type`, before `id`, **only when the entry is not a document**: `product`, `data-entity`, or the text found for an unknown one, `""` without one |
| Unresolved, or not looked up | As a document: `resolved: false` and no `name`; `[<id>]` in the sheet `sipoc`; an empty `name` in `entries` |
| Sheet `entries` and the CSV | No new column. `type` holds the type; `external` is empty |
| `outside` | Counts them by the rule of `lila:input` (RM-06 § 4.5) |
| Text of `lila insights sipoc` | The line of a document, with the type and a space in front, unless it is empty |

## 6. Where used, rename and delete

- **Usage index.** Process uses with the relations `uses:product`, `uses:data-entity`, `makes:product` and
  `makes:data-entity`, the text found for an unknown type. Object uses with the fields `ownerRef`,
  `componentRefs` and `relatesTo`, one per distinct id. An unresolved one is in `unresolved`.
- **Rename** writes the object's file and nothing else.
- **Delete** is RM-03 § 8.4 with the map nodes of RM-07 § 10.3. In the BPMN, RM-06 § 5.4 for an element with
  a `type`: replaced, removed and adopted by type, and an entry of an unknown type is not touched.

| Field | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| `componentRefs` | A list of RM-03 § 8.4 | The same; dropped when the new id is the product that holds the list. Refused as a whole (`component-cycle`) when the new product contains one that would hold it |
| `relatesTo` | Every entry with that `ref` goes; a list left empty is removed | `ref` is replaced in place and the label stays. The entry is dropped when it would repeat another, or when the new id is the entity that holds the list |

- An object that names itself does not stop its own delete, as a unit today.
- Undo is that of RM-07 § 10.4. The live canvas must put back each element with its `type`.

## 7. Validation

**Reading.** Both types follow the column "the six types" of RM-03 § 2.6: a bad type field never excludes an
object. In the order of the field tables:

| Found in a file | State | Diagnostic |
| --- | --- | --- |
| `ownerRef` that is not text; `componentRefs` that is not a list of texts; `dataFields` or `relatesTo` that is not an array, has more than 100 entries, or has an entry that breaks a type or a bound of § 3 | **Read-only** | One `problems` entry, `<detail> Loaded read-only; kept as is.` |
| A reference to nothing, to another type, or outside the id grammar | Editable, unresolved | `W-REF-SIN-CATALOGO` |
| A repeated id in `componentRefs`; a repeated `ref` and `label` in `relatesTo` | Editable, counts once | `W-REF-DUPLICADA` |
| A product in a loop of components | Editable | `W-PRODUCTO-CICLO` |
| An empty list | Editable, the same as absent | None |

The `<detail>` of the new fields, in English in both languages, as every one of `catalogFieldProblems`
today **(read)**: `"componentRefs" must be a list of object ids.`; `"dataFields" must be a list of 1 to 100 {
"name", "description" } entries: one line of text each, at most 80 and 240 characters.`; `"relatesTo" must be a
list of 1 to 100 { "ref", "label" } entries: an id, and one line of text of at most 80 characters.`; and for a
text of § 4 that starts with `[` and is not JSON, `"<field>" starts with "[", so it is read as JSON, and it is
not valid JSON: write the list as JSON, or put another entry first.`

**Writes** check the ids they add (RM-03 § 8.2), in this order: `invalid`, `duplicate-reference`,
`no-reference`, `component-cycle`. Refusals and warnings that are new, both texts normative:

| Code or reason | English | Spanish |
| --- | --- | --- |
| `LILA-CATALOG`, `component-cycle` | `product/<component> is product/<id> or contains it: as its component it would close a loop of components.` | `product/<component> es product/<id> o lo contiene: como componente suyo cerraría un ciclo de componentes.` |
| `W-PRODUCTO-CICLO`, lint, one per product that contains itself | `product/<id>: it contains itself, directly or through its components; componentRefs is kept as it is.` | `product/<id>: se contiene a sí mismo, directamente o a través de sus componentes; componentRefs se conserva tal cual.` |
| `W-REF-SIN-CATALOGO`, a reference of an unknown type | `<element> (process <id>): the type of the <relation> reference "<ref>" is neither product nor data-entity, so it points at no object; it is kept as it is.` | `<element> (proceso <id>): el tipo de la referencia <relation> "<ref>" no es ni product ni data-entity, así que no apunta a ningún objeto; se conserva tal cual.` |
| The refusal of the annotate operation, reason `object-type` | `an element makes or uses a product or a data-entity, not "<type>".` | `un elemento produce o usa un product o una data-entity, no "<type>".` |

An empty `ref` given to annotate is refused with today's `empty-ref`. `W-PRODUCTO-CICLO` is
`{ code, object, field: "componentRefs", message }`, after the warnings of the references of its object.

## 8. Product map and data map

The rows of RM-07 § 7. What a map does with them is RM-07 and is not repeated here.

**Map kinds**

| Token | Name (English / Spanish) | Object types it offers |
| --- | --- | --- |
| `products` | Product map / Mapa de productos | `product` |
| `data` | Data map / Mapa de datos | `data-entity` |

**Object types**

| Type | Name (English / Spanish) |
| --- | --- |
| `product` | Product / Producto |
| `data-entity` | Data entity / Entidad de datos |

**Relations**, after `uses`, in this order:

| Token | From → to | Source | Wording (forward; backward) | Line | To itself |
| --- | --- | --- | --- | --- | --- |
| `has-component` | `product` → `product` | Field `componentRefs` | has component; component of / tiene como componente; componente de | Dashed | No |
| `makes` | process → `product`, `data-entity` | Usage index: `makes:product`, `makes:data-entity` | makes; made by / produce; producido por | Dashed | No |
| `relates-to` | `data-entity` → `data-entity` | Field `relatesTo`, with a function that gives `label` | relates to; related from / se relaciona con; relacionada desde | Dashed | Yes |

**The row `uses` gains** `product` (`uses:product`) and `data-entity` (`uses:data-entity`). An output document
is still "used" on a map: that row does not change for the types it had.

**Two numbers instead of one.** A product or an entity is an end of two rows that start at a process, so
RM-07 § 4.4 counts each apart (its sentence changes with this contract):

| Where | Text |
| --- | --- |
| At the bottom of the box | `Made by: N · Used by: M` / `Producido por: N · Usado por: M`, the same words for any number. When some process cannot be read, each number is followed by `+` |
| Panel and text alternative | `Made by N processes`, `Made by 1 process`, `Made by no process`, `Made by at least N processes` / `Lo producen N procesos`, `Lo produce 1 proceso`, `No lo produce ningún proceso`, `Lo producen al menos N procesos`; then the sentence of RM-07 for `uses` |
| `mapOutline`, `lila map show`, `get_map` | `madeBy`, before `usedBy`, on nodes of these two types only: the processes with a token of the row `makes` |

**A box does not list the data fields**: with them the map becomes the table diagram this is not. They are in
the panel of the node and in the card (§ 21, decision 5).

## 9. A complete example

The objects of §§ 2 and 3, on the hotel of RM-07 § 8, with an entity Guest (`Full name`; `E-mail: Where the
invoice goes`), the task of § 5.1 in Check-in and `<lilaobjects:makes type="product"
ref="product-h0stay0000a1" />` on its `bpmn:process`. `maps/map-data0000001a.json`:

```json
{
  "formatVersion": 1,
  "id": "map-data0000001a",
  "name": "Front office data",
  "kind": "data",
  "revision": 1,
  "nodes": [
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 0, "y": 6, "width": 160, "height": 60,
      "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-b00k1ng00001", "kind": "object", "x": 260, "y": 0, "width": 180, "height": 72,
      "target": { "type": "data-entity", "object": "data-entity-h0b00k1ng0a1" } },
    { "id": "node-gu3st0000001", "kind": "object", "x": 560, "y": 0, "width": 180, "height": 72,
      "target": { "type": "data-entity", "object": "data-entity-h0gu3st000b2" } }
  ],
  "links": []
}
```

| Output | What it says |
| --- | --- |
| Relations of the map, in order | Check-in uses Booking; Check-in makes Booking; Booking relates to Guest (made by) |
| Boxes | Booking `Made by: 1 · Used by: 1`; Guest `Made by: 0 · Used by: 0` |
| SIPOC of Check-in | Inputs: Booking. Outputs: Booking, Hotel stay. And its documents |
| Impact of Room night | Hotel stay (1); Check-in as a whole through Hotel stay (2); every node of Check-in on a map, the one above included (3) |
| Impact of Guest | Booking (1), listed and not followed; its own node on the map above (1) |
| Unused | Guest is not: Booking relates to it. An entity nobody names is |

## 10. Summaries, cards and impact

**What the outputs gain.** `product` and `data-entity` join the types with an object card, after `control`.

| Output | What is added |
| --- | --- |
| Repository summary | "Unused" lists the two types after `control`; it keeps its meaning, no use in the usage index: a product that nobody makes, uses or contains. An unresolved reference has the relation of § 6 (`uses:product`) or the field. No new sheet or column |
| Process card, JSON | `uses` and then `makes`, after `controls`: `{ type, id, name?, resolved, uses }`, the last as in the other lists. **Each only when it has an entry**; neither for a model that cannot be read. One entry per `type` and `id`, by name, id and type (`product`, `data-entity`, any other by its text). An empty `ref` is not listed |
| Process card, workbook | A sheet for each of the two lists that is there, below, after `Controls` / `Controles` and before `Calls` / `Llamadas` |
| Object card, JSON | `labels`, last, on a row of `references` or `objectUses` whose field is `relatesTo`: the distinct labels between the two entities, in file order. Absent when there are none. The data fields are in `object`, which holds the object as stored: **no new member** |
| Object card, workbook | A last column `Labels` / `Etiquetas` in the sheets `References` / `Referencias` and `Used by objects` / `Uso en objetos`, **only in a sheet where some row has labels**: joined by `; `, empty without them. The data fields are the row `dataFields` of `Object` / `Objeto`, as JSON, like every list there |

| Sheet | Rows | Columns, in order |
| --- | --- | --- |
| `Uses` / `Usa` | One per object and element that uses it | `Type` / `Tipo`, `Id` / `Id`, `Name` / `Nombre`, `In catalog` / `En el catálogo`, `Element id` / `Id del elemento`, `Element name` / `Nombre del elemento` |
| `Makes` / `Produce` | One per object and element that makes it | The same |

- **Values.** `Type` is the token, or the text found for an unknown one. An unresolved entry has an empty name and
  `no` in `In catalog`; `Not checked` / `No revisado` when ids are not looked up. The process itself is
  `the process` / `el proceso`, as in the other sheets.
- **Text of the CLI.** `insights process` prints the two lists under the same headings and in the same place, only
  when they are there, each line as today with the type and a space in front. `insights object` adds ` · ` and the
  labels, joined by `; `, to a row that has them. `process annotate` prints `Uses` / `Usa` and `Makes` / `Produce`
  after the customers, as `<type>=<id>` joined by `, `, only the ones the call writes.

**Impact** (RM-06 § 6; built, #1008 and #1009). The elements that make or use an object are reached as every
BPMN reference is, with the relations of § 6 in `through`. The exports gain no sheet or column. Besides:

| From | To | By | Goes on from there |
| --- | --- | --- | --- |
| product | the products that contain it | `product.componentRefs` | yes |
| data entity | the entities that relate to it | `data-entity.relatesTo` | no |
| role | the products and entities it owns | `ownerRef` | no |

A relation between entities is listed and not followed, as ownership: in a data map almost everything is
joined, and following it would make every report the whole repository. `cycles` gains the steps between
products in one loop, `kind` = `product`, `from` the product that contains, `to` the component, after the
systems of RM-07 § 11.3. As with systems, a product that lists itself is one step.

## 11. Tables and Excel

Two sheets, in this order after `kpi`, by the rules of RM-03 § 10:

| Sheet | Type columns, in order |
| --- | --- |
| `product` | `ownerRef`, `ownerRef.name`, `componentRefs`, `componentRefs.name` |
| `data-entity` | `ownerRef`, `ownerRef.name`, `dataFields`, `relatesTo`, `relatesTo.name` |

- `dataFields` and `relatesTo` are the text of § 4 **in one cell**, so an entity is one row, with one
  revision, and an import is one update per object. A separate sheet with a row per data field would need
  a key for entries that have none.
- `relatesTo.name` is the companion: one name per entry, in order, joined by `; `. Labels are not in it.
- A date-typed cell is refused (`cell-type`); a number or a boolean is its text, one line; text that is not
  valid for the field refuses the row with `invalid` or `duplicate-reference`.
- In the app's table the cell is edited as text of several lines, as `description` is today; an entry that
  the lines cannot carry shows the JSON.
- **Element table** (`elementTable`, its JSON, CSV and XLSX): the columns `uses`, `uses.name`, `makes`,
  `makes.name`, after `output.name`, **the four together and only in a table where some row has one of them**; a
  row without them has empty cells.

| Cell | Resolved | Unresolved | Ids not looked up (version 1 or 2) |
| --- | --- | --- | --- |
| `uses`, `makes` | `<type>/<id>` | `<type>/<id>`, the type as found | `<type>/<id>` |
| `uses.name`, `makes.name` | The name | `[<type>/<id>]` | `<type>/<id>` |

Entries are in file order, each once, joined by `; `, with a name for each id. In a row of the JSON, `uses` and
`makes` are `{ ids, names }` as the other references, with those same texts, and only on a row that has any.

## 12. CLI and MCP

| CLI | MCP | |
| --- | --- | --- |
| `lila catalog create --type product`, `--type data-entity`, and `update` | `create_catalog_object`, `update_catalog_object` | The types |
| `--component-ref <id>` (repeatable), `--clear-component-refs` | `componentRefs`: a list of ids | § 2 |
| `--data-field "<name>: <description>"` (repeatable), `--clear-data-fields` | `dataFields`: `[{ name, description? }]` | § 3.2 |
| `--relation "<id>: <label>"` (repeatable), `--clear-relations` | `relatesTo`: `[{ ref, label? }]` | § 3.3 |
| `lila process annotate … --uses product=<id> --makes data-entity=<id>`, `--clear-uses`, `--clear-makes` | `annotate_element` with `uses`, `makes`: `[{ type, ref }]` | § 5 |

- Each option of a list is one entry and all of them replace the list. `--data-field` and `--relation` read
  one line of § 4; a line break in one is a usage error, and a name with a colon and a space needs MCP or
  a sheet.
- `list`, `show`, `usages`, `delete`, `adopt`, `export`, `import` and their tools take the two types with
  nothing of their own. `lila map` and its tools show the rows of § 8; `insights` shows § 10.
- MCP answers follow today's limits: 9 MB, and pages where there are pages.

## 13. In the app

- **Catalog panel:** the two types among the others. A product has its owner and its components, with the
  picker of lists. An entity has its owner; "Data fields", a list of rows with name and description that
  can be added, removed and moved; and "Relations", rows with an entity and its words, and below, read
  only, the ones other entities have to this one. Under Data fields, one line says that they describe the data
  and are not a place for real records.
- **Properties panel** of a task or a process: "Makes" and "Uses", beside inputs and outputs, each with the
  picker of the two types. Each change is one step of the canvas's undo.
- **Maps:** the panel of a product shows its components and what contains it; that of an entity, its data
  fields and relations. Editing them there changes the catalog, as the dependencies of a system.

## 14. Compatibility on open

A repository and a loose version 1 project were run on each build, with the engine, the CLI, the MCP server
(the two alphas) and the bpmn-js of the build. The apps themselves were not opened.

| What | 2.0.0-alpha.8 (ran) | 2.0.0-alpha.3 (ran) | 1.0.2 (ran) |
| --- | --- | --- | --- |
| The repository | Opens, no problem reported | The same | Refused, `E-MANIFEST`; the file is not touched |
| The two types, one with the id `constructor` | Loaded, listed and shown; **read-only**: update, delete, create and adopt are refused, in the CLI and MCP | The same | — |
| Save; archive → folder, folder → archive, folder → folder | Every object, map and model byte for byte | The same | — |
| Save without the bytes read (a browser reload) | The objects are written canonically, nothing lost | The same | — |
| Annotate another task; rename or delete another process | The references and the objects are kept | The same | — |
| Copy, cut and paste a task, or change its type, on the canvas | **That task loses its references**, § 5.2 | The same | The same |
| Who uses it | Says 0 uses: it sees no reference from the BPMN or from these objects | The same | — |
| Delete the role that owns a product | **Not refused**; `ownerRef` stays, unresolved in a newer build | The same | — |
| Export to Excel | Leaves the two types out and says how many | The same | — |
| Import a sheet named `product` | Ignored, and says so; nothing is written | The same | — |
| A map of kind `products` with an object box | As RM-07 § 16 says for any kind and type | As RM-07 § 16 | — |
| A version 1 `.lila` or a loose `.bpmn` with the elements of § 5 | Opens; the model is saved byte for byte | The same | The same |

- **1.0.2** opens a version 1 file and keeps all of it, except the references of a task whose type is changed
  there, or that is cut and pasted (§ 5.2). Ids are not looked up, as for every reference.
- **An older alpha does two things wrong**: it leaves a reference unresolved, which is kept and reported, and on
  its canvas it drops the references of a task whose type is changed, or that is cut and pasted (or is in a pool
  that is), **without a word**.
- **The versions stay all the same.** RM-01 § 1.4 takes a new one only when an older reader would corrupt a file
  by editing *around* what it does not know. These are edits of that very element or of the pool it is in, the argument of RM-06 § 10.3;
  every edit of anything else keeps them. A new version would shut 1.0.2 and every alpha out of the whole file.
- **A file written by hand under `catalog/product/`** before this contract, a name RM-01 reserved, follows
  RM-03 § 2.5: nothing is rewritten on open, and § 7 decides its state.

## 15. What every save path keeps

New objects are catalog files, new references are in the BPMN and new boxes in map files, so RM-01 § 1.4,
RM-02 § 9.3 and RM-04 § 9.1 hold as they are: archive, folder, the four directions of a copy, recovery and a
browser reload. An object nobody edited keeps its bytes, read-only ones included.

| Operation | Products and entities | BPMN references |
| --- | --- | --- |
| Rename a process | — | Kept |
| Duplicate a process | — | The copy has them: it is one more process that makes or uses |
| Delete a process | None changes | Go with it |
| Copy, cut and paste an element, or change its type | — | Kept, with the descriptor of § 5.2; without it, § 5.2 |
| Import a process from another repository (RM-01 § 3.5): **planned, no slice here**; today only a BPMN file is imported, whose references are kept verbatim | Those it references come with it. `componentRefs` and `relatesTo` are as they were, except the id of an object the user imports as a new one, which is rewritten in them; ids that did not come are unresolved | Kept, rewritten in the same case |

## 16. Byte-identical outputs

For a repository with nothing of this contract, everything is the bytes of before: archives, folders,
models (with no `xmlns:lilaobjects`), maps, usage index, lint, cards, summary, SIPOC, impact, element table,
CLI and MCP. The exceptions are the workbook of the whole catalog, which gains the two sheets with their
headers as it has one for every known type; the help texts; and the member lists of the MCP tools.

Always the same, with or without products and data: the simulation and its results, the process document,
the repository manual, the risk report, the RACI, and every other catalog sheet.

## 17. Privacy and hostile input

- **Persons.** Nothing here points at a person, and no picker offers one. A hand-written reference may still
  hold the id of one: in the SIPOC exports, the summary, the cards and the maps it follows RM-06 § 8 and
  RM-07 § 19, an unknown `type` as RM-06 § 8 says. The element table prints ids as written, as today.
- **An entity describes personal data and must not hold it.** `dataFields` has no place for a value; the app
  says so (§ 13). What a user types is theirs, and travels with every copy.
- Data field names, descriptions and labels are user text: escaped in SVG and HTML, and in a sheet under #743.

| Input | Rule |
| --- | --- |
| Ids, types, names or members called `constructor` or `__proto__` | `Map`s and own keys (#762). A product `constructor` loads and is kept by the two alphas **(ran)** |
| A loop of components; a chain of 20,000 | Visited once, without recursion (§ 18) |
| A list of 101 entries, or with a very long text | Read-only object; the file is kept |
| A `componentRefs` of thousands of ids | Each distinct id once; on a map, the limit of RM-07 § 4.5; in a sheet, a cell over 32,767 characters leaves its row out, reported |
| Thousands of labels between two entities | At most 100 per entity (§ 3.3); on the line, the 5 of RM-07 § 4.3 |
| Line breaks and control characters in a name | Not valid (§ 3.2). In a sheet, a break starts another entry |
| A cell with deeply nested JSON | Refused by the depth check that JSON cells have today **(read)** |
| ZIP tricks, path case, reserved Windows names | No new kind of entry name: RM-01 §§ 1.4 and 2.3 |

## 18. Cost

On the largest synthetic repository (RM-07 § 20 describes it) at `06acb213`, with 2,000 products of 5 components and 1,000
entities of 20 data fields and 4 relations added. Medians on a shared 4-core Linux machine, Node 22:

| Step | Time (ran) |
| --- | --- |
| Object half of the usage index, today; with the 3,000 objects | 12 ms; 25 ms |
| `usageIndex`, today; with 19,900 more references in the models, parsed and not yet indexed | 1,217 ms; 1,224 ms |
| Loop check of one write: 2,000 products; a chain of 20,000 (prototype) | 1 ms; 12 ms |
| Loops of the whole catalog for the lint: 2,000 products; one loop of 20,000 (prototype) | 7 ms; 40 ms |
| Text of § 4 for 1,000 entities (prototype) | 9 ms |

A batch or an import **must not** check loops once per row: once for all its rows, and again each time a refused
row is put back as it was, which can close a loop. **Target, not measured:** the
form of an entity with 100 data fields answers a key within 50 ms.

## 19. Engine surface and what the code lacks

```ts
CATALOG_TYPES: […, 'product', 'data-entity'];
TYPE_FIELDS.product = ['ownerRef', 'componentRefs'];
TYPE_FIELDS['data-entity'] = ['ownerRef', 'dataFields', 'relatesTo'];   // and SETTABLE, FIELD_RULES, CATALOG_TABLE_COLUMNS
interface DataField { readonly name: string; readonly description?: string }
interface EntityRelation { readonly ref: string; readonly label?: string }
interface ObjectReference { readonly type: string; readonly ref: string }     // type as found, '' without one
interface Annotations { /* as RM-06, plus */ uses?: readonly ObjectReference[]; makes?: readonly ObjectReference[] }
type CatalogReference = /* as RM-06, or */ { elementId: string; kind: 'uses' | 'makes'; type: string; ref: string };
function parseEntryLines(text: string, head: string, rest: string): unknown;       // § 4
function formatEntryLines(value: unknown, head: string, rest: string): string;     // § 4
function componentCycles(catalog: readonly CatalogObject[]): ReadonlySet<string>;  // § 2: products that contain themselves
```

| Needed | Today (read) | Size |
| --- | --- | --- |
| References whose type is in the element | `expectedTypeOf` takes the type from the reference (#1003), for `supplier` and `customer` with `role` and `unit`; `uses` and `makes` need their own pair of types | S |
| The descriptor registered everywhere | One shared constant, `LILA_MODDLE` (#1003) | S |
| A reference field that holds more than ids | `REFERENCE_FIELDS` knows one id or a list of ids; index, delete, checks and lint read it | M |
| References that are not in `REF_KINDS` | Suppliers and customers are already apart (#1003); the new kinds follow them. `ELEMENT_TABLE_COLUMNS` is one fixed list | S |
| Entries of more than one type in the SIPOC columns, and in the lists of a card | `SipocDocument` (#1006) and `CardEntry` have no `type`; `sipoc.ts` looks only for documents | S |
| Steps of a loop of products in the impact report | `impact.ts` (#1008) finds loops of calls and of units | S |
| A loop check over a graph | `parentCycleProblem` walks one parent | S |
| A list of entries in one cell | The kinds of `TableColumnKind` have none; the app's table has editors of several lines | S |
| The live canvas after a delete | `catalogLive.ts` puts back elements with a `type` (`PARTY_OF`, #1004); the two new ones join that list | S |

## 20. Out of scope

- Generating a schema, importing SQL, DMN, decisions and use cases. Fixed by the epic.
- Everything § 1 refuses for an entity; services, versions, variants, prices and stock of a product.
- Quantities of a component, and attributes of a relation other than its label.
- A relation between a product and an entity, or of either with a system or a document: a map shows both next
  to the process that joins them.
- Creating entities from data objects, data stores, documents or file headers, and any match by name.
- Products and data in the process document and in the annexes of the manual.
- A tree view of the components; a map made by itself from the catalog (RM-07 § 23).

## 21. Owner decisions needed

Each has the default taken, so nothing blocks.

1. **One type for products and components** (default), or two? One can be split later by a field; two could not
   be joined without changing ids.
2. **Quantity of a component.** Out (default). Later it would be a new field beside `componentRefs`.
3. **Make and use, without more detail** (default), or create, read, change and delete for data?
4. **Products and data in the SIPOC table**, as inputs and outputs (default), or only documents there?
5. **Data fields on the box of a data map.** Not drawn (default), or an option of the map?
6. **The namespace of the two elements.** The only decision that cannot be changed after the first release that
   writes them, and option B has an earlier deadline.

| Option | For | Against |
| --- | --- | --- |
| A. A second sibling namespace, `lilaobjects` (default) | No deadline: nothing published knows it. The name says what it holds. Its descriptor alone can go in the next release, with the gain of B | One more descriptor and one more reserved prefix |
| B. `uses` and `makes` in `lilasipoc` | One namespace instead of two. Every app from the next release on keeps them on copy, cut and change of type, even before this is built | Only **until the first release that carries the `lilasipoc` descriptor**: none published does, and the merged code already has it (#1003). The names and attributes must be fixed and merged before that release. The prefix says SIPOC and would hold data entities |
| C. `lila:` | No new namespace | Every released app loses them on open and save, unedited (§ 5.2) |

Apps already published behave the same with A and B.

## 22. Suggested delivery slices (not normative)

Engine before web. Every slice keeps § 16. RM-06's engine slices they need are merged; the RM-07
slices are named.

| # | Slice | Acceptance tests |
| --- | --- | --- |
| 1 | The two types: fields, checks, lint, index, delete, loops | Every row of §§ 6 and 7; entries with unknown members; id `constructor`; an untouched file keeps its bytes |
| 2 | Text of § 4, sheets, table cells, CLI and MCP of the catalog | The 16 lists of § 4 in XLSX and CSV; an untouched export imports as a no-op; the largest valid list |
| 3 | `lilaobjects`: descriptor (which may go in alone, before a release), read, write, index, delete, adopt, annotate in CLI and MCP | A model without them is the same text; unknown type carried; a prefix in use elsewhere; the canvas keeps them on change of type, cut, copy and paste; alpha.8 keeps them on an edit of anything else |
| 4 | Registry rows; the two numbers; `madeBy` (after RM-07's 1, 3, 4 and 5) | The example of § 9 in SVG, outline and `get_map`; self-relation with a label; a loop in a file |
| 5 | Cards, summary, element table; the SIPOC columns and impact | The example of § 9; every row of the tables of §§ 5.4, 10 and 11, in both languages; tables without the new references are the same bytes |
| 6 | Catalog panel and tables of the two types | Text not lost on closing; reorder; undo; an entry with unknown members edited in the form |
| 7 | "Makes" and "Uses" in the properties panel; the live canvas after a delete | One undo per change; copy and paste of a task keeps them |
| 8 | The two kinds of map in the app (after RM-07's 6 to 8) | Create both maps, pick several objects, panel, text alternative |
