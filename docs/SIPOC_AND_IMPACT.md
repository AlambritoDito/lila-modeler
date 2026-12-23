# SIPOC and impact (RM-06): suppliers, customers, external units and what a change reaches

> Read this in: [Español](es/SIPOC_AND_IMPACT.md).

**Status:** proposed on 2026-12-22 (ADR-039); the contract for the SIPOC and impact epic (#912,
session 12). Nothing in this document is implemented unless it says "today". It builds on
[the repository contract](REPOSITORY_CONTRACT.md) (RM-01), [the catalog types](CATALOG_TYPES.md)
(RM-03) and [the BPMN extension](BPMN_EXTENSION.md), and amends ADR-014.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `2e83ee25` (2.0.0-alpha.8); "1.0.x" means 1.0.0 and
1.0.2. A claim marked **(ran)** was checked by running a built engine, or the bpmn-js of that build,
on hand-made files; **(read)** means the code was read and not run.

## 1. What this contract adds

- **Suppliers and customers of a process**: references from the BPMN process to roles or units of the
  catalog (§ 2).
- **`external`** on a unit: it is outside the organization (§ 3).
- **The SIPOC table** of a process: suppliers, inputs, tasks, outputs, customers. Derived (§ 4).
- **The impact report** of an object or a process: what a change to it reaches, directly and
  indirectly. Derived (§ 6).

Four rules hold everywhere, in every view, export and tool answer:

1. **Nothing derived is stored.** The SIPOC table and the impact report are pure functions of the
   document. The only new stored data are the two BPMN elements of § 2 and the field of § 3.
2. **The direction stays BPMN → catalog** (RM-01 § 3.1). A role or a unit never lists the processes it
   supplies.
3. **What was not read is said.** Unreadable processes, unresolved calls and cut lists are part of
   the answer. "Nothing found" and "not checked" never look alike.
4. **Nothing is guessed.** A pool, a lane, a message flow or a name never becomes a supplier, a
   customer or an external unit.

## 2. Suppliers and customers

### 2.1 The elements

```xml
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:lila="https://lila-modeler.org/schema/bpmn/1"
                  xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" id="Defs_1"
                  targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process_CheckIn" name="Check-in" isExecutable="false">
    <bpmn:extensionElements>
      <lila:controlRef ref="control-h0d41lyr3c0n" />
      <lilasipoc:supplier type="unit" ref="unit-h6b00k1ngd3k" />
      <lilasipoc:supplier type="role" ref="role-h9gu3st0000a" />
      <lilasipoc:customer type="role" ref="role-h9gu3st0000a" />
    </bpmn:extensionElements>
    …
  </bpmn:process>
</bpmn:definitions>
```

| Element | Attribute | Type | Required on write | Meaning |
| --- | --- | --- | --- | --- |
| `lilasipoc:supplier` | `type` | `role` or `unit` | yes | The catalog type of `ref`. |
| | `ref` | catalog id | yes | Who provides something the process needs. |
| `lilasipoc:customer` | `type` | `role` or `unit` | yes | The catalog type of `ref`. |
| | `ref` | catalog id | yes | Who receives something the process produces. |

- `type` is needed because one id may belong to objects of two types (RM-01 § 2.3) and every other
  reference element points at exactly one type.
- **Reading is total.** `type="role"` expects a role and `type="unit"` a unit. Any other value, and
  no `type`, is an **unknown type** (`Role` and an empty text too: the text is compared exactly): the
  entry is kept as found, never resolves, not even to an object of the type it names, and is shown as
  unresolved. Its relation is `supplier:` or `customer:` plus the text found (nothing, without a
  `type`). A released reader cannot be corrected later: this leaves room for a third type; reading it
  as a `unit` would not.
- The same role or unit may be both supplier and customer.

### 2.2 Why a second namespace

`https://lila-modeler.org/schema/bpmn/1` was meant to grow by adding elements. That does not work for
an app already published: each build reads the file with **its own** descriptor of that namespace, and
bpmn-moddle drops an element whose namespace it knows and whose type it does not.

| The app of | `<lila:supplier …/>`, then edit and save | `<lilasipoc:supplier …/>`, then edit and save |
| --- | --- | --- |
| 1.0.0 | **Lost** **(ran)** | Kept **(ran)** |
| 1.0.2 | **Lost** (its descriptor with bpmn-moddle) **(ran)** | Kept **(ran)** |
| 2.0.0-alpha.3 | **Lost** **(ran)** | Kept **(ran)** |
| 2.0.0-alpha.8 | **Lost** **(ran)** | Kept **(ran)** |
| bpmn-js with no Lila descriptor, as other tools have | Kept **(ran)** | Kept **(ran)** |

The loss is silent: `advertenciasDePerdida` (`apps/web/src/modelerXml.ts`) reports an illegal or
repeated id and not an unknown type **(read)**. An unknown namespace is kept by all of them on open,
edit, undo and save. **One exception (ran):** bpmn-js does not copy an extension element it has no
descriptor for, so in those apps a pool that is copied, or cut, and pasted has a process without its
suppliers and customers. The same happens to one written by hand on a pool or a task (§ 2.3) when the type of that
element is changed, or it is cut and pasted **(ran)**. Under `lila:` they would be lost there too. Changing a pool
to an empty one removes its process with all its data in every build, until it is undone **(ran)**. (The only pool of a diagram, cut
and pasted, loses all the data of its process in every build: § 15.)

So the two elements live in **`https://lila-modeler.org/schema/bpmn/sipoc/1`**, canonical prefix
**`lilasipoc`**, with their own descriptor, `sipoc.moddle.json`, next to `lila.moddle.json`. The
prefix is not `sipoc`: moddle-xml cannot write a file that binds a registered prefix to another IRI
and uses it, and another tool may well use `sipoc`. A file that already binds this IRI to another
prefix keeps its own. The IRI does not resolve and does not change. The rule for later contracts,
which amends ADR-014: **once a release carries a descriptor, its namespace gets no new element type;
new types go in a new sibling namespace, whose prefix starts with `lila`.**

**A foreign use of the prefix.** With the second descriptor registered, a file with elements of
another tool under `xmlns:sipoc` is read and written with them kept **(ran)**. One with elements of
another tool under `xmlns:lilasipoc` is read, and every write of it throws
`no namespace uri given for prefix <ns0>` **(ran)**. No prefix is free of that: `lila` does the same
today **(ran)**. An attribute of another tool under one of these prefixes is worse: the write does
not throw and drops it **(ran)**.

Lila does not rename prefixes. A file **uses** a prefix for another namespace when any element or
attribute of it, at any depth and wherever the prefix is declared, is in that namespace through that
prefix. For such a file:

- **The engine looks for that use before it serializes the model again** and does not wait for the
  exception. It refuses the write, before any other refusal, with the message of § 7, which names the
  first use in file order. The file stays as it was. An operation over several models, as a catalog
  delete, then writes none of them.
- **Reading never refuses.** The lint, the usage index, a simulation, the cards and the exports work.
  An operation that gives the text of the model back as it got it, as a catalog operation with no use
  in that model or a save of the repository, is not a write of it and is not refused.
- **The app says it on opening, not on saving.** It does not open such a model for editing, gives the
  message of § 7, and in a repository opens the other processes, as it does for a model the canvas
  cannot draw (#762). It says it again when the person chooses that process, and stays where it was.
  With no other process to open, what was on screen stays. The viewer, which writes nothing, shows
  the model. Nobody edits what cannot be saved.
- **The person can always get the file out unchanged.** A save of the repository keeps that model
  byte for byte, `lila process export-bpmn` writes it as it is **(ran)**, and in the app the message
  comes with a button that saves the `.bpmn` of that process, the same text that was read. The button
  is there also when nothing else opens: the only copy may be the one the browser kept.

A file that only declares the prefix is written, and new elements get `lilasipoc_1` **(ran)**.

A file is read by namespace, whatever its prefix **(ran)**. `<lila:supplier>` is not read.

### 2.3 Where they are written

- **On the `bpmn:process`**, inside `bpmn:extensionElements`, as process-level risks are (RM-03
  § 5.2). In a collaboration each process carries its own. That is the only place Lila writes them.
- A write addressed to a **participant with a process** goes to its process; what else that write
  holds goes where it goes today. A write to anything else (a task, a lane, the collaboration, a pool
  without a process) is refused (§ 7). When one batch names the same list of a process twice, by its
  id or by its pools, the later one wins, as for one element today.
- A file made by hand may hold them elsewhere. On a participant with a process they count as its
  process's, as `placeOf` does today. Anywhere else they are kept, they are uses in the usage index
  (§ 5.1), and the SIPOC table does not list them: it says how many references are outside (§ 4.5).

### 2.4 Order, duplicates and canonical write

- **Order has no meaning.** Reading keeps file order; views sort by name (§ 4.4).
- **The list of a process** is its own entries and then those of the participants whose `processRef`
  it is, each in file order. The table, the panel and the rules below use that list. The annotations
  of one element are only what that element holds.
- **Duplicates.** The same element name, `type` as found and `ref` twice in that list counts once. A
  write never adds a second one: a repeated entry of the list given is written once, at its first
  place. Existing duplicates are kept until someone writes that list.
- **An empty or missing `ref`** is a row not filled in: no view lists it. It stays an unresolved
  reference for the lint, as today for every kind. It is not in the list of the process, so a write
  of that list removes it.
- **Canonical write.** A write replaces the whole list it names (suppliers, customers, or both) and
  leaves the other alone. The new elements go after every kept extension element, in this order: the
  existing kinds as `applyAnnotations` writes them, then suppliers, then customers, each in the order
  given, and then the `lila:versionTag` and the extended attributes that the same write carries. The
  attributes of a new element go in the order `type`, `ref`.
- **An entry that was already there is written as found.** When the list given holds an entry that
  the list of the process had, with the same `type` (or none) and `ref`, the element written is the
  first of those found, with any other attribute it has. So a later attribute (§ 2.5) survives a
  change to the rest of the list.
- **What a write removes.** The list a write replaces is the one the table shows: the write also
  removes the elements of that list from every participant whose `processRef` is that process. It is
  the only case where this write changes a second element.
- **An unknown type is not written, only carried.** A list given may hold an entry of an unknown type
  that the process already has in that list, on itself or on a participant whose `processRef` it is,
  with the same `type` (or none) and `ref`, and it is written on the process as found, as a foreign
  responsibility is today. Any other one is refused (§ 7). "Already has" is asked of the model as
  read, before any edit of the same batch.
- `extensionElements` left empty is removed. `xmlns:lilasipoc` is written only in a file that has one
  of these elements: a file without them serializes to the same text with and without the new
  descriptor registered **(ran)**.

### 2.5 Inputs and outputs are not tied to a supplier or a customer

This version does not say which supplier provides which input, nor which customer receives which
output. A tie would be a third reference (process, party, document) stored in one more place, and the
reference product has none on the pages read (§ 14). A later version may add an optional attribute to
the two elements: an unknown attribute is kept by every app tested **(ran)**.

## 3. `external` on a unit

### 3.1 The field

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `external` | boolean | no | `true`: the unit is outside the organization (a travel agency, a regulator, the guests). |

```json
{
  "type": "unit",
  "id": "unit-h5tr4v3lag3n",
  "name": "Travel agency",
  "revision": 1,
  "external": true
}
```

- **Only `true` is written**, after `parentRef`. Absent and `false` mean the same: not marked. A
  reader accepts `false` and does not rewrite it (RM-03 § 4.1).
- A role has no such field: **a role is external when its unit is.** There is no "external partner"
  type: a unit marked external is one, and `partner` stays a reserved name (RM-01 § 2.5).
- **Any other value** (`"yes"`, `1`, `null`) reads as not marked. The object stays **editable**, the
  value is kept until someone sets the field, and the lint says so (§ 7). It must not exclude the
  object or make it read-only: a unit may already hold a field of that name, and today it opens.

### 3.2 Inheritance

A unit is **external** when it, or any unit above it by `parentRef`, has `external: true`. This is
derived and never written.

- `external: false` under an external unit does not take it back inside. Move it under another parent.
- The walk up stops at an unresolved `parentRef` and at a unit already visited, so a cycle ends. Every
  unit of a cycle that has one marked unit is external.
- Views say which: "external", or "external (from Travel agency)", naming the nearest marked unit.

One engine function answers it for the whole catalog (§ 9); no view walks the tree on its own.

### 3.3 What it changes in what exists

| Place | Effect |
| --- | --- |
| Organization chart, RACI view | A mark in words next to the unit, or to the role by its unit. Nothing is hidden, moved or counted apart. |
| Role report (Word, HTML) | The same mark, in the document: its unit line changes when the unit is external, and only then. |
| Repository manual (Word, HTML) | The same mark after the unit's name wherever an annex names it: the Units annex (its name and its parent unit) and the unit of a role or of a position. |
| Positions and persons | No mark of their own, there or anywhere: a position under an external unit may perform an internal role. A unit named beside a position keeps its own mark. |
| CSV and XLSX of the chart and of RACI | None: same bytes. |
| `W-ACTIVIDAD-SIN-RESPONSABLE` and every other lint | None. An external role that is Responsible is a Responsible. |
| Simulation, resource pools, `poolLinks` | None. |
| Catalog sheet of `unit`, tables editor | One more column (§ 3.4). |

### 3.4 Excel and CSV

The `unit` sheet of RM-03 § 10 becomes `parentRef`, `parentRef.name`, `external`. The column is there
in every export, with or without external units. A cell is `TRUE` or empty, read as every boolean of
that section, with one addition: a stored value that is neither `true` nor `false` is exported as its
compact JSON text (`"yes"`), and that same text back is "no change". Any other text is refused
(`cell-type`).

A sheet without the column changes nothing. An older alpha that imports a sheet with it ignores it and
says so **(ran)**.

## 4. The SIPOC table

### 4.1 One table per `bpmn:process`

A process of the repository is one `.bpmn`, which may hold several `bpmn:process`. The answer is a
list with one table for each, in file order, including the ones with no tasks. A pool without a
process (black box) has no table and is never read as a supplier or a customer. A process called by a
call activity is another table, never expanded here.

### 4.2 The five columns

| Column | What it lists |
| --- | --- |
| Suppliers | `lilasipoc:supplier` of the process (§ 2.3) |
| Inputs | `lila:input` on the process, on its pool or on any element inside it; and what it uses ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) |
| Process | Its activities (§ 4.3) |
| Outputs | `lila:output`, as the inputs; and what it makes ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) |
| Customers | `lilasipoc:customer` of the process |

- "Any element inside it" is what `annotatableElements` reaches from that `bpmn:process`: flow
  elements at any depth, sequence flows, lanes and artifacts.
- A document, a product or a data entity is listed **once per column**, with the elements that name it, each once. A pool counts
  as its process here too. One that a task produces and a later one consumes is in both columns: the
  table does not decide which ones cross the border.
- `lila:documentRef` is neither input nor output and is not listed. Data objects, data stores and
  their associations have no catalog id: they are not listed, and the table says how many
  `dataObjectReference` and `dataStoreReference` the process has, at any depth (§ 4.5).

### 4.3 The tasks and their order

The activities are the types `W-ACTIVIDAD-SIN-RESPONSABLE` looks at: every kind of task, sub-process
(ad hoc, transaction and event ones included) and call activity. Gateways and events are not listed.

They are listed in reading order. For one container (the process, or a sub-process):

1. The queue starts with its flow nodes that no sequence flow of the container enters, in file order,
   except boundary events and event sub-processes.
2. Take the first of the queue. If it was visited, skip it. Else visit it: list it when it is an
   activity and, when it is a sub-process, list its contents right after it by these same steps, with
   it as `parent`. Then queue its boundary events, in file order, and then the targets of its outgoing
   sequence flows, in file order of the flows.
3. When the queue is empty, visit every node not visited yet, in file order, without queueing anything:
   event sub-processes, and nodes only reachable from a loop with no start.

A sequence flow whose source or target is not in the container is ignored.
`<bpmn:incoming>`/`<bpmn:outgoing>` are not read: they are optional.

For a process with, in file order, an event sub-process `OnCancel` (holding `Refund`), `Pack`,
`Close`, a start, a gateway, a sub-process `Prepare` (holding `Clean` and `Inspect`, with a flow from
`Inspect` to `Clean`) and its boundary event `Late`, then `Escalate`, `Alone1` and `Alone2`; and the
flows start → gateway, gateway → `Prepare`, gateway → `Pack`, `Prepare` → `Close`, `Pack` → `Close`,
`Close` → gateway, `Late` → `Escalate`, `Alone1` ⇄ `Alone2`, the order is `Prepare`, `Inspect`,
`Clean`, `Pack`, `Close`, `Escalate`, `OnCancel`, `Refund`, `Alone1`, `Alone2` (a prototype of these
steps, **(ran)**).

This is not the order of the process document, which describes one simulated process with its
sub-processes flattened. The two agree on processes without them.

A call activity shows the process it resolves to, by the rule of `processTree`; one that resolves to
nothing shows its `calledElement` text.

### 4.4 Order of the other columns

By name, then id, then `type` (`role`, `unit`; in inputs and outputs `document`, `product`, `data-entity`; then any other by its text), an unresolved one by its
id, with the comparison `processCard` uses. The elements of an entry follow file order. Rows of
different columns are **not related**: the first supplier does not provide the first input. Views and
the sheet's documentation say so.

### 4.5 What the table says about itself

`dataObjects` (how many are drawn and not listed), `outside` (supplier, customer, input and output
references of the file on an element that belongs to no process: the collaboration, a message flow, a
pool without a process; plus suppliers and customers on an element that is neither a process nor its
pool; products and data entities ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) by the rule of inputs and outputs; each element counts once, repeated ones included, and one with an empty `ref` does not count)
and, for a version 1 or 2 project, that ids were not looked up (`checked: false`). A model that
cannot be read has no table and gives the reason; it is never an empty table.

### 4.6 An example

The Insights Hotel (`packages/engine/test/project/fixtures/insights-hotel.ts`) with five more objects:
units `Travel agency` (external), `Booking desk` (under it) and `Guests` (external), unit `constructor`
"Night cleaning" (`"external": "yes"`) and role `Guest` (unit `Guests`). Check-in has the suppliers
Booking desk, Guest, `unit-h0gh0st0000x` and a hand-written `type="person" ref="person-ben-carter"`,
and the customers Guest and Reception desk. By the rules above (a prototype over the built engine,
**(ran)**):

| Suppliers | Inputs | Process | Outputs | Customers |
| --- | --- | --- | --- | --- |
| Booking desk (external, from Travel agency) | Registration card | Greet guest | Registration card | Guest (external, from Guests) |
| Guest (external, from Guests) | | Verify booking | | Reception desk |
| [person-ben-carter] | | Take payment | | |
| [unit-h0gh0st0000x] | | Bill the stay → Billing | | |

The third supplier is of an unknown type: it stays unresolved whether or not a person has that id. In
an export without persons it reads as § 8 says.

### 4.7 Export

- **XLSX**, three sheets. `sipoc`: `process`, `supplier`, `input`, `task`, `output`, `customer`; for
  each table as many rows as its longest column, at least one, with `process` (the name of the
  `bpmn:process`, or its id when it has none) on every row. `entries`: one row per entry, with the
  columns below. `summary`: what the table says about itself, below. The sheets go in this order.
- **CSV**: the `entries` table, written with `toCsv` as the other exports.

| Column of `entries` | Value |
| --- | --- |
| `process` | The slug |
| `bpmnProcess` | The id of the `bpmn:process` |
| `column` | `supplier`, `input`, `task`, `output` or `customer` |
| `type` | `role`, `unit`, `document`, `product`, `data-entity`, or the BPMN type of an activity without its prefix (`UserTask`); for an entry of an unknown type, the text found, or empty |
| `id` | The id |
| `name` | The name; empty when unresolved or when the element has none |
| `external` | `TRUE` for a role or unit that is external (§ 3.2), else empty |
| `resolved` | `TRUE`, `FALSE`, or `not checked` when ids were not looked up; empty for a task |
| `elements` | For an input or an output, the ids of the elements that name it, joined by `; `; empty for the rest |
| `parent` | For an activity inside a sub-process, the sub-process's id |
| `calls` | For a call activity, the slug it calls, or its `calledElement` in square brackets; empty when it has none |

Rows go by table, then in the order of § 4.2, then in each column's order. In `sipoc`, an unresolved
entry, or one not looked up, is its id in square brackets and an activity without a name is its id.
Its cells hold nothing else: "external", the sub-process and the called process are in `entries`. The
text that stands for a person's id (§ 8) goes without brackets, because it is not an id. The sheet
names, the column keys and the tokens are not translated, and `TRUE` and `FALSE` are text. A cell
over 32,767 characters follows the rule of § 6.8.

**What the table says about itself is exported too.** The sheet `summary` has the columns `key` and
`value` and the rows `process`, `checked`, `outside`, one `dataObjects <bpmn:process id>` per table
and, when the model cannot be read, `unreadable` with the reason in place of `outside` and
`dataObjects`, in this order. `process` is the slug, `checked` is `TRUE` or `FALSE`, the counts are
numbers, and the tables go in file order. In `entries` and the CSV, an unreadable process is one row
with `process`, `column` = `unreadable` and the reason in `name`; the sheet `sipoc` then has no rows.
In a CSV, `outside` and `dataObjects` are given by the front end that writes it.

## 5. References, objects that do not exist, safe rename and safe delete

### 5.1 In the usage index

`lilasipoc:supplier` and `lilasipoc:customer` are uses like any other BPMN reference (RM-01 § 4), in
file order among them. The relation carries the type, as a responsibility carries its letter:
**`supplier:role`, `supplier:unit`, `customer:role`, `customer:unit`**, with the type as found
(§ 2.1). `readCatalogReferences` gives `kind: 'supplier' | 'customer'` with that `type`; the expected
type of a reference comes from the reference, no longer from its kind alone. An entry of an unknown
type is an unresolved reference and a use of no object, whatever object has that type and id.

"Where used", the object card and the repository summary take them from the index with no rule of their
own. A unit that only supplies a process stops being an unused object.

### 5.2 References that do not resolve (#761)

They are kept as written and reported with the existing `W-REF-SIN-CATALOGO`, whose `<relation>` and
`<type>` come from § 5.1. For example:
`Process_CheckIn (process process-h1chk1n0a2b3): the supplier:unit reference "unit-h0gh0st0000x" matches no unit object in the catalog; it is kept as it is.`
An entry of an unknown type has the same code and its own text (§ 7): "matches no person object"
would be false when that person exists. Nothing refuses to open, simulate or save. Whether a write
may add an unresolved id follows what each writer does today for the other references.

### 5.3 Rename

Renaming a role or a unit changes its `name` and nothing else: no BPMN is rewritten, and every view
shows the new name.

### 5.4 Delete

RM-01 § 3.4 applies unchanged, now seeing these uses:

- An object in use is refused (`LILA-OBJECT-IN-USE`) with its uses.
- `replaceWith` an object of the **same type** rewrites `ref`. One that would repeat an entry of the
  same list on the same element is dropped, as today. A unit is never replaced by a role: today's
  refusal (`replace-type`) stands.
- `removeReferences` removes the elements.
- `adoptReference` turns an unresolved supplier or customer into a role or a unit, as its `type`
  says.
- All of them change `ref` only. An entry of an unknown type is no object's use: replace, remove and
  adopt do not touch it, and no view offers to adopt it. When someone adopts it by the type found, a
  type the catalog does not know is refused with today's `unknown-type`; for one it knows the object
  is created, as today, and the entry stays as it was, because it does not point at that object. It
  goes away when someone writes that list without it.

### 5.5 Undo

- In the process panel, adding or removing a supplier or a customer is one step of the canvas's own
  undo (⌘Z), as a risk of the process is.
- A catalog delete, replace or adopt stays one operation, undone by "Undo last catalog change", which
  puts back the BPMN and the catalog together. On the live canvas it must restore each element with its
  `type`.
- Setting `external` is a catalog change like any other field.

## 6. The impact report

### 6.1 The question and its subject

"If this changes, what does it reach?" The subject is an object of any known type except `person` and
`position` (no process, map or other object depends on them through the relations of § 6.2), or a
process, by its id or, in a version 1 or 2 project, its slug. The CLI and the MCP server take the
slug in version 3 too, and give the engine the id. Another type, and an id that nothing of the type
has, is refused (`LILA-CATALOG`, reason `no-reference`), as `objectCard` does.

### 6.2 What is followed, and in which direction

Always from **the referenced to the one that references it**. Never the other way: a change to a
control does not reach the document it uses as evidence.

| From | To | By | Goes on from there |
| --- | --- | --- | --- |
| unit | the units under it | `unit.parentRef` | yes |
| unit | its roles | `role.unitRef` | yes |
| unit, role | positions | `position.unitRef`, `position.roleRefs` | no |
| role | what it owns | `ownerRef` of system, document, risk, control, kpi, product, data entity | no |
| document | the controls it is evidence of | `control.evidenceRefs` | yes |
| control | the risks it addresses | `risk.controlRefs` | yes |
| risk scale | the risks assessed on it | `risk.scaleRef` | yes |
| system | the systems that depend on it | `system.dependsOnRefs` ([RM-07](MAP_KINDS.md) § 11.3) | yes |
| product | the products that contain it | `product.componentRefs` ([RM-08](PRODUCTS_AND_DATA.md) § 10) | yes |
| data entity | the entities that relate to it | `data-entity.relatesTo` ([RM-08](PRODUCTS_AND_DATA.md) § 10) | no |
| object | the map nodes that show it | `target.object`, as `mapIndex` resolves them | no |
| object | the elements that name it | every BPMN reference, `supplier` and `customer` included | yes |
| element | its process | — | yes |
| process | the processes that call it | call activities, as `processTree` resolves them | yes |
| process | the map nodes that show it | `target.process`, as `mapIndex` resolves them | no |

- **Ownership is listed and not followed.** Changing the role that owns a system changes who answers
  for the system, not the tasks that use it. The system has its own report.
- Persons are never reached: only `person.positionRefs` leads to them, and positions stop the walk.
- Not followed: maps that show another map, a unit's parent, the next task of the flow, and
  `role.poolLinks`, which the object card of the role shows.
- An element is a place as `placeOf` gives it: a pool with a process is its process.

### 6.3 Direct and indirect

Every item has a **distance**: the fewest steps of § 6.2 from the subject. The step from an element to
its process costs 0; every other one costs 1. **Direct is distance 1. Indirect is 2 or more.**

| Subject | Direct | Indirect |
| --- | --- | --- |
| role | Elements and processes where it has a responsibility, supplies or receives; positions; what it owns | Callers of those processes; maps |
| unit | Units right under it, its roles and positions; processes it supplies or receives from | Elements of its roles and of the units under it; what its roles own; callers; maps |
| system | Elements that name it and their processes; systems that depend on it; maps that show it | Those systems' elements, dependents and maps; callers; maps |
| product | Elements that make or use it and their processes; products that contain it; maps that show it | Those products' elements, containers and maps; callers; maps |
| data entity | Elements that make or use it and their processes; entities that relate to it; maps that show it | Callers; maps |
| kpi | Elements that name it and their processes | Callers; maps |
| document | Elements that name it and their processes; controls it is evidence of; maps that show it | Those controls' elements and risks; those risks' elements; callers; maps |
| control | Elements where it is performed; the risks it addresses | Those risks' elements; callers; maps |
| risk | Elements that name it and their processes | Callers; maps |
| risk scale | The risks assessed on it | Those risks' elements; callers; maps |
| process | Processes that call it; maps that show it | Callers of the callers; their maps |

### 6.4 What the report holds

Each item appears **once**, with its distance and everything that leads to it, so no path is lost and
the report stays the size of the repository however many paths there are. "Leads to it" means a step
of § 6.2 from the subject or from another item of the report that the walk goes on from: a control
listed only because the role owns it leads nowhere, and no row names it in `through`.

| List | Each row | Order |
| --- | --- | --- |
| `objects` | `type`, `id`, `name`, `distance`, `through`: the objects that lead to it, each with the field of this one that names it | distance, then name, then id, then type |
| `elements` | process, element id and name, whether it is the whole process, `distance`, `through`: the objects that lead to it, each with its relations | process in project order, then file order |
| `processes` | id, slug, name, `distance`, `calls`: its call activities that call the subject or a listed process, each with its target | distance, then project order |
| `maps` | map id and name, node id and name, the process or the object shown, `distance` | map name, map id, then node in file order |

- The subject is never a row of its own report. A process-level element row does not replace the row
  of its process.
- `through` lists objects in the order of `objects`, the subject first, and relations in file order,
  each once. `calls` follows file order.
- A process and its pools are one row of `elements`, with the relations of all of them, in the file
  position of the process.
- `objects` never holds what a listed element happens to use as well. It is empty for a process.
- Comparison of names and ids is that of `processCard` for `objects` and that of `mapIndex` for maps.

A **tree** is a drawing of these rows: subject → objects → elements grouped by process → callers. An
item with several ways in is drawn under the nearest one, first by the order above, and says how many
others it has. No second function computes it.

### 6.5 Cycles, shown cut

Calls may form a loop, and so may `parentRef` in a file edited by hand. The walk visits each item once,
so it ends. The report has a `cycles` list with every step followed whose two ends are in the
same loop, a process that calls itself and a unit that is its own parent included: for calls, the
calling process, the element and the called process; for units, the unit and its parent. Views draw
such a step cut, with the name of the one it goes back to. The order is project order and file order
for calls, then catalog order for units. Steps between systems in one loop follow the units
([RM-07](MAP_KINDS.md) § 11.3), and those between products follow the systems ([RM-08](PRODUCTS_AND_DATA.md) § 10).

### 6.6 Limits, said and never silent

- `processesRead`: how many processes have a model that was read, so those in `unreadable` are not in
  it. `unreadable`: the processes whose model cannot be read, with the reason. The subject may be
  used there, so a report with any is **partial**, and says it before its lists. Their calls still
  count: reading them does not need the whole model.
- `unresolvedCalls`: how many call activities of the repository resolve to no process. A caller may be
  hidden behind one. `ambiguous` on a call whose target is one of several with that id.
- `ambiguousCalls`: how many calls marked `ambiguous` could also have resolved to the subject or to a
  listed process other than their target. Each call counts once, also when its target is in the
  report. The processes a call could resolve to are the ones `processTree` finds today, the local
  part of `calledElement` included. It takes one of them, so without this the report of another would
  say that nobody calls it.
- With nothing reached the report says "Nothing found in N processes", never only an empty list.
- The engine does not cut. A front end that shows or returns part of a list gives its total. The MCP
  server pages each list as `get_repository_summary` does today: `total`, one page of rows, and
  `section` with `offset` for the next one.

### 6.7 What it does not duplicate

| | Answers | Reaches |
| --- | --- | --- |
| Usage index (RM-01 § 4) | Which references name this object | One step, ids only |
| Object card (`objectCard`) | What this object is and where it is used | One step, with names, holders and assessments |
| Impact report | What a change reaches | Every step of § 6.2 |

It is built on `usageOfReadable`, `processTree` and `mapIndex`, each called once. Its direct elements
are the `processUses` of the object card, except that a pool counts as its process.

### 6.8 Export

One table, in CSV and in the sheet `impact` of the workbook. The rows are `objects`, `elements`,
`processes` and `maps`, in that order, each in its own order.

| Column | Object | Element | Process | Map |
| --- | --- | --- | --- | --- |
| `kind` | `object` | `element` | `process` | `map` |
| `reach` | `direct` or `indirect` | same | same | same |
| `distance` | number | number | number | number |
| `type` | catalog type | `process` for the whole process, else `element` | `process` | `map` |
| `id` | id | element id | process id, or its slug without one | map id |
| `name` | name | element name | name | map name |
| `process` | empty | slug | slug | slug of the process shown; empty for an object |
| `node` | empty | empty | empty | node id |
| `through` | `<type>/<id> <field>`, one per field, joined by `; ` | `<type>/<id> <relation>`, one per relation, joined by `; ` | `<element> → <slug>` joined by `; ` | empty; `<type>/<id>` of the object shown |

After the maps, one row per unreadable process: `kind` = `unreadable`, `type` = `process`, `id`,
`name` and `process` as in a process row, the reason in `through`, and `reach`, `distance` and `node`
empty. So a CSV of a partial report says that it is partial.

The workbook adds three sheets, in this order after `impact`:

- `summary` has the columns `key` and `value` and these rows, in this order: `subjectType`,
  `subjectId`, `subjectName`, `objects direct`, `objects indirect`, `elements direct`,
  `elements indirect`, `processes direct`, `processes indirect`, `maps direct`, `maps indirect`,
  `processesRead`, `partial` (`TRUE` when a process is unreadable, else `FALSE`), `unreadable` (how
  many), `unresolvedCalls`, `ambiguousCalls`. The totals count rows, so `maps` counts nodes; the
  counts are numbers.
- `cycles` has the columns `kind` (`call`, `unit`, `system` or `product`), `from`, `element` and `to`: slugs and the
  element id for a call, object ids and an empty `element` for the rest, in the order of § 6.5.
- `unreadable` has the columns `process` (the slug), `id`, `name` and `reason`; `id` is empty when
  the process has none.

Unreadable processes go in project order, here and in `impact`. `cycles` and `unreadable` are there
only when they have rows. The sheet names, the column keys and the tokens are not translated, and
`TRUE` and `FALSE` are text. The CSV is written with `toCsv`. A cell over 32,767 characters follows
the rule of `elementTableWorkbook`: its row is left out and reported, in every sheet and in the CSV.
The reason of an unreadable process is cut to that length instead, so its row is never missing.

### 6.9 Examples

On the hotel of § 4.6 with the two maps of `maps-hotel.ts` (a prototype over the built engine,
**(ran)**):

- **Property system**: elements `Task_Verify` and `Task_Payment` of Check-in (direct); process
  Check-in (direct); the node of Check-in on the map Hotel (indirect).
- **Travel agency**: unit Booking desk (direct); the process Check-in, which Booking desk supplies
  (indirect, 2); its map node (3).
- **Night audit report**: control Daily booking reconciliation (direct) and risk Overbooking (2);
  Check-in as a whole through the control (2) and `Task_Verify` through the risk (3).
- **Process Archive**: Billing calls it (direct); Check-in and Check-out call Billing (2); Archive's
  own map node (direct), the two of Billing (2), those of Check-in and Check-out (3).
- **Unit `constructor`**: nothing found in 4 processes.

## 7. Diagnostics

No existing code changes its meaning.

| Case | Code | Text (EN) | Text (ES) |
| --- | --- | --- | --- |
| Supplier or customer that matches no object | `W-REF-SIN-CATALOGO` | Today's (§ 5.2) | Today's |
| Supplier or customer of an unknown type (§ 2.1) | `W-REF-SIN-CATALOGO` | `<element> (process <id>): the type of the <relation> reference "<ref>" is neither role nor unit, so it points at no object; it is kept as it is.` | `<element> (proceso <id>): el tipo de la referencia <relation> "<ref>" no es ni role ni unit, así que no apunta a ningún objeto; se conserva tal cual.` |
| `external` neither `true` nor `false` | `W-UNIDAD-EXTERNA` (new; lint only) | `unit/<id>: "external" is not true or false; it counts as not marked and is kept as it is.` | `unit/<id>: "external" no es true ni false; cuenta como no marcada y se conserva tal cual.` |
| Write of a supplier or customer to an element that is not a process or a pool with one | the refusal of the annotate operation, reason `not-a-process` | `<element>: suppliers and customers go on a process, or on a pool that has one.` | `<element>: los proveedores y clientes van en un proceso, o en un pool que tenga uno.` |
| Write with a `type` other than `role` or `unit`, not carried (§ 2.4) | the same, reason `party-type` | `a supplier or customer is a role or a unit, not "<type>".` | `un proveedor o cliente es un rol o una unidad, no "<type>".` |
| Write with an empty `ref` | the same, reason `empty-ref` | Today's | Today's |
| Write to a file that uses the prefix `lila` or `lilasipoc` for another namespace (§ 2.2) | the refusal of the write, reason `prefix-in-use` | `this file uses the prefix "<prefix>" for <iri>, so it cannot be written.` | `este archivo usa el prefijo "<prefix>" para <iri>, así que no se puede escribir.` |
| `external` set to something other than `true`, `false` or `null` | `LILA-CATALOG`, reason `invalid` | Today's shape for a boolean field | Today's |
| Impact report of a person, a position or an unknown object | `LILA-CATALOG`, reason `no-reference` | Today's | Today's |

`W-UNIDAD-EXTERNA` is `{ code, object, field: "external", message }`, with the warnings of its object
and after those of its references.

## 8. Persons, valid ids and privacy

- **Persons.** A supplier or a customer is a role or a unit, never a person, and no picker offers
  one. An id written by hand may still be a person's. Every output listed below follows the rule of
  #993 and its one function: unless persons are asked for, an id that does not resolve to the type
  expected, and that a person has or that starts with `person-`, is replaced by "a person (name left
  out)". The row stays and counts. On screen it shows as written.
- **An entry of an unknown type never resolves for that rule either.** The rule prints an id when an
  object of the type given has it, so `type="person"` with the id of a person who exists would be
  printed **(read)**. Asking it without a type is not the answer: that is another branch, which hides
  only ids of persons who exist, and a `person-…` id that nobody has would be printed **(read)**. For
  an entry of an unknown type the rule is: hidden when a person has the id or it starts with
  `person-`, whatever else has it.
- **Where it applies**: the SIPOC exports and their CLI and MCP outputs, the repository summary, and
  the object and process cards, which list no unresolved supplier or customer and keep today's rule
  for the rest. The lint (`lila validate` and its MCP tool) is not among them, nor is any other
  output that exists today: they quote the id as written, as for every reference. The lint is for the
  person who corrects the file.
- **The impact report has no such option**: every id it prints is one that resolved, except inside
  the reason of an unreadable process, which quotes ids and stray text of the file as today's cards
  do. It never reaches a person. The name of a position is not a person's.
- **Ids named like object members** (#762). `constructor` is a valid object id: a unit with it is
  supplied, received from and reported like any other. `toString` and `__proto__` are outside the
  grammar of object ids, so a `ref` with one never resolves; it is kept and shown. Every lookup by an
  id read from a file goes through a `Map` or an own-property check.
- **An element with such an id.** Since #956 (`5b6914be`), `constructor` and `toString` are read like
  any other element id, and only `__proto__` still makes its process unreadable **(ran at
  `e8de79ea`)**. Then the SIPOC table gives the reason and the impact report lists the process in
  `unreadable`; neither may show it as a process without tasks.
- An id is compared exactly: case matters and nothing is trimmed, as for every reference today.

## 9. Engine surface (sketch)

A sketch: names and shapes for issues to state acceptance against, not code that exists. Pure
functions in `packages/engine/src/project/` and `src/bpmn/`, without `node:*` and without a clock.

```ts
/** Written: `role` or `unit`. Read: the text found, '' without one (§ 2.1). */
interface Party { readonly type: string; readonly ref: string }
interface Annotations { /* as today, plus */ suppliers?: readonly Party[]; customers?: readonly Party[] }
type CatalogReference = /* as today, or */ { elementId: string; kind: 'supplier' | 'customer'; type: string; ref: string };
function expectedTypeOf(reference: Pick<CatalogReference, 'kind' | 'type'>): string | undefined; // undefined: an unknown type

/** unit id → the nearest marked unit, itself included. A unit that is not external has no entry. */
function externalUnits(catalog: readonly CatalogObject[]): ReadonlyMap<string, string>;

interface SipocParty { type: string; id: string; name?: string; resolved: boolean; external?: string }
interface SipocDocument { type?: string; /* RM-08 § 5.4: only when it is not a document */ id: string; name?: string; resolved: boolean; uses: { element: string; elementName: string; processLevel: boolean }[] }
interface SipocTask { element: string; name: string; type: string; parent?: string; calls?: { slug: string; name: string } | { calledElement: string } }
interface SipocTable { bpmnProcess: string; name: string; suppliers: SipocParty[]; inputs: SipocDocument[];
  tasks: SipocTask[]; outputs: SipocDocument[]; customers: SipocParty[]; dataObjects: number }
type ProcessSipoc = { id?: string; slug: string; name: string; checked: boolean } &
  ({ tables: SipocTable[]; outside: number } | { unreadable: string });
function processSipoc(document, processId: string, options?: { locale? }): Promise<ProcessSipoc>;
function processSipocWithoutPersons(sipoc, locale?): ProcessSipoc; // § 8: what the CLI and MCP give unless persons are asked for
function processSipocWorkbook(sipoc, options: { locale?; includePersons? }): { bytes: Uint8Array; report: TableExportReport };
function processSipocCsv(sipoc, options: { locale?; includePersons? }): { text: string; report: TableExportReport };

interface ImpactObject { type: string; id: string; name: string; distance: number; through: { type: string; id: string; fields: string[] }[] }
interface ImpactElement { slug: string; element: string; elementName: string; processLevel: boolean; distance: number;
  through: { type: string; id: string; relations: string[] }[] }
interface ImpactProcess { id?: string; slug: string; name: string; distance: number;
  calls: { element: string; elementName: string; target: string; ambiguous?: true }[] }
interface ImpactMap { map: string; mapName: string; node: string; nodeName: string; process?: string; object?: { type: string; id: string }; distance: number }
type ImpactCycle = { kind: 'call'; from: string; element: string; to: string } | { kind: 'unit' | 'system' | 'product'; from: string; to: string };
interface ImpactReport { subject: { type: string; id: string; name: string };
  objects: ImpactObject[]; elements: ImpactElement[]; processes: ImpactProcess[]; maps: ImpactMap[]; // § 6.4
  cycles: ImpactCycle[]; processesRead: number; unreadable: UnreadableProcess[]; unresolvedCalls: number; ambiguousCalls: number }
function impactReport(document, subject: { type: string; id: string }, options?: { pause?; locale? }): Promise<ImpactReport>;
function impactReportWorkbook(report, options: { locale? }): { bytes: Uint8Array; report: TableExportReport };
function impactReportCsv(report, options: { locale? }): { text: string; report: TableExportReport };
```

| CLI | MCP | |
| --- | --- | --- |
| `lila process annotate <file> <element> --supplier unit=<id> --customer role=<id>`, `--clear-suppliers`, `--clear-customers` | `annotate_element` with `suppliers`, `customers` | § 2 |
| `lila catalog create`/`update … --external`, `--no-external` | `create_catalog_object`, `update_catalog_object` with `external` | § 3 |
| `lila insights sipoc <file> [--process slug] [--json] [--xlsx out] [--csv out] [--persons]` | `get_process_sipoc` | § 4 |
| `lila insights impact <file> --id id [--type type] [--json] [--xlsx out] [--csv out]` | `get_impact_report` | § 6 |

## 10. Compatibility on open

### 10.1 What each build does

The file is the hotel of § 4.6. "Saves" is the engine's own save; what the app's canvas does is § 2.2.

| Build | Version 3 `.lila` | Version 1 `.lila` or a loose `.bpmn` with the elements of § 2 |
| --- | --- | --- |
| 1.0.0, 1.0.2 | Refuses: "declares version 3" **(ran)**. Never writes. | Opens, parses with no warning, keeps the BPMN byte for byte on save and all the elements when a task is annotated **(ran on the `.lila`)**. |
| 2.0.0-alpha.3 to alpha.7 | Opens. Keeps `external` on save and when the unit is renamed, and the suppliers when a task is annotated; of the file's entries only `lila-project.json` changes on save **(ran, alpha.3 and alpha.7)**. | Not run. |
| 2.0.0-alpha.8 | The same, and saves byte for byte **(ran)**. | Opens and saves byte for byte **(ran)**. |

What an older alpha, or 1.0.x on a file it opens, gets wrong:

- It pastes a pool without its suppliers and customers (§ 2.2). After a cut they are lost unless the
  cut is undone **(ran)**.
- It **deletes a unit that only supplies a process without asking**, because it does not see the use.
  The reference stays and shows as unresolved in the first build that reads it **(ran)**.
- It keeps a malformed `external` when the unit is renamed **(ran)**.
- It ignores the `external` column of a sheet and says so **(ran)**.
- It lists such a unit as unused **(read)**.

### 10.2 Other tools

A tool that keeps unknown namespaces keeps these elements, as it does `lila:` (BPMN_EXTENSION § 8).
bpmn-js without any Lila descriptor does **(ran)**. No other tool was run.

### 10.3 Version

**The repository version stays 3**, and neither the elements nor the field force it: RM-01 § 1.4
takes a new version only when an older reader would corrupt a file by editing around it, and none
does: a pasted pool (§ 10.1) or a change of type (§ 2.2) is an edit of that very process or element. The elements may be in a version 1 or 2
project, where ids are not looked up, as for every other reference. `external` lives in the catalog,
so only in version 3. Nothing is migrated on open.

## 11. Byte-identical outputs

These **must** stay identical, byte for byte:

- Version 1, 2 and 3 archives and folders after opening and saving, with or without the new data.
- A `.bpmn` without the new elements after any write (annotate, edit, layout, catalog delete): the
  same text as before this contract, with no `xmlns:lilasipoc`.
- Every other catalog object, and a unit nobody changed.
- `lila run`, `run_simulation`, stored runs and every export of results. A model gives the same internal
  model with and without the elements **(ran)**.
- The process document (Word, HTML), the element table, the RACI and risk exports, the process card
  and its workbook, and every catalog sheet other than `unit`. None of them lists suppliers or
  customers, with or without them in the file.
- The object card, "where used" and the repository summary of a repository without suppliers or
  customers.

Three outputs change on purpose: the `unit` sheet and CSV, by the column of § 3.4, always; the role
report document (Word, HTML), by the mark of § 3.3, only for a role whose unit is external; and the
repository manual (Word, HTML), by the same mark, only where it names an external unit.

The exports of § 4.7 and § 6.8 are the same bytes on every run, machine and time zone: no clock, no
path, no locale-dependent number, and nothing from the environment. `locale` changes messages only.

## 12. Bounds

- The SIPOC table reads one model. Its order visits each flow node and each sequence flow once, and
  must look flows up by source, not scan them per node.
- The impact report is linear in references, calls and map nodes. It must not use `usedIn.paths` of
  `processTree`, which is cut at 100.
- Both must yield between processes with the existing `pause` option when a page draws them.
- The issues set the times on `synthetic-org-l`; this contract sets none.

## 13. Out of scope

- Tying an input to a supplier or an output to a customer (§ 2.5); quantities, requirements or
  measures of an input.
- Suppliers and customers in the process document, in the element table and in the tables editor.
- Suggesting suppliers from black-box pools, message flows or `poolLinks`.
- A SIPOC of the whole repository, or of a process with the ones it calls expanded.
- Ishikawa, a graphical dependency modeller, a visual graph, simulating a change, saved queries.
- Impact of a person or a position; KPI measurements (RM-05), attachments (RM-04) and `poolLinks` in
  the impact report.
- Maps that show other maps in the impact report.
- Multiple users, accounts, permissions, portal, server, comments, and release workflow.

## 14. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-22. Nothing was observed in a running ADONIS.

| Topic | What the page says | Page | What Lila does |
| --- | --- | --- | --- |
| SIPOC | A widget of the dashboard of a business process diagram, with five columns. **Documented.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | § 4 |
| Supplier and customer | External partners, organizational units and roles listed as process suppliers or customers of the diagram. **Documented.** | same | Roles and units; an external partner is a unit marked `external` |
| Input and output | Documents listed as input or output of the diagram, or as data input or output of its objects. **Documented.** | same | `lila:input`/`lila:output` on the process or its elements; no data objects |
| Process | All the tasks of the diagram. **Documented.** Their order: **not on the page.** | same | § 4.3 |
| Internal or external | Suppliers and customers can be either. **Documented.** | same | `external`, on the unit |
| Which supplier gives which input | **Not on the pages read.** | same | Out (§ 13) |
| Dependencies | The dependency modeller shows incoming and outgoing references of an object as a tree by type, one step at a time, and builds a model. **Documented.** | [dep-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/dep-000000/) | A computed list of every step, one direction; no model |
| Direct and indirect, cycles, limits | **Not on the pages read.** | same | § 6, Lila's own |
| Usage in models | A table of the models that contain an object. **Documented.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | "Where used" and the object card, already built |

## 15. Promises the current code cannot keep

No new IPC channel, storage or dependency. What does not exist:

| Needed | Today | Size |
| --- | --- | --- |
| A second descriptor, registered everywhere the first one is | `BpmnModdle({ lila })` in ten places of the engine and `moddleExtensions: { lila }` in three of the web app, each on its own; one shared constant must replace them, or a writer without it treats the elements as foreign | S |
| A reference whose expected type is not fixed by its kind | `expectedTypeOf(kind)`, used by the index, the lint, delete, adopt, the cards, the tables and the document | S |
| Suppliers and customers kept out of the outputs driven by `REF_KINDS` | The element table and its CSV and XLSX make two columns per entry of that list; the new kinds must not join it | S |
| The live canvas after a catalog delete or its undo | `RELATION_OF` in `apps/web/src/catalogLive.ts` lists the elements it knows, each with only a `ref`; without the new ones the canvas would keep a deleted reference | S |
| `external`, malformed and still editable | Units have no boolean, and the boolean fields that exist make their object read-only when malformed | S |
| Activities in reading order for any process of a file, with their sub-process | `flowOrder` works on the flattened model of one simulated process | S |
| A model that reads well and is not opened for editing, with a way to save it as it is (§ 2.2) | The app skips a model by the ids the canvas cannot draw (#762), says so and offers no file | S |
| The other processes an ambiguous call could resolve to (§ 6.6) | `processTree` finds them and gives only the target and `ambiguous` | S |
| The walk of § 6.2 | Nothing goes past one step; `processTree` has direct callers and up to 100 paths | M |

**The first and the last pool.** Drawing the first pool around a process keeps these elements and
`lila:riskRef` on the same process. Deleting the last pool removes its process with everything on it,
documentation and `lila:riskRef` included, and bpmn-js puts a new empty one in its place; undo
restores all of it. Cutting and pasting the only pool loses the same data, with or without the second
descriptor **(ran on 1.0.0, alpha.8 and `486cf071`)**. The app does not tell the person: #1030, a
defect of today that this contract does not fix. The issue of the web panel holds the regression
test.

## 16. Owner decisions needed

The contract is written with each recommended default, so nothing blocks.

1. **A second namespace for the new elements** (§ 2.2). Recommended and written, because the same
   element under `lila:` is lost, without a word, by every app published so far. The alternative keeps
   one namespace and accepts that loss for files opened in 1.0.x or an earlier alpha.
2. **A unit under an external one is external** (§ 3.2). Recommended and written. The alternative is
   to mark each unit by hand.
3. **Inputs are not tied to suppliers, nor outputs to customers** (§ 2.5). Recommended and written.
4. **The impact report lists what a role owns and does not go on from there** (§ 6.2). Recommended and
   written. Going on would make the report of any role that owns a common system the whole repository.

All four can be changed until the first release that writes these files; the first one cannot be
changed after it.

## 17. Suggested delivery slices (not normative)

| # | Slice | Touches |
| --- | --- | --- |
| 1 | The two elements: descriptor, read, write, index, lint, delete, adopt | Engine |
| 2 | `external`: field, derived value, lint, sheet, CLI and MCP of the catalog | Engine, `packages/mcp` |
| 3 | `processSipoc` and its exports | Engine |
| 4 | `impactReport` and its exports | Engine |
| 5 | CLI and MCP of the annotations, the SIPOC table and the impact report | Engine, `packages/mcp` |
| 6 | Suppliers and customers in the process panel; the live canvas after a delete | `PropertiesPanel.tsx`, `catalogLive.ts`, `strings.*` |
| 7 | `external` in the catalog panel, the organization chart and the RACI view | `CatalogPanel.tsx`, `strings.*` |
| 8 | The SIPOC view | New view, `strings.*`, `app.css` |
| 9 | The impact view | New view, `strings.*`, `app.css` |
| 10 | The app and a file that uses one of the prefixes for another namespace (§ 2.2) | `App.tsx`, `modelerXml.ts`, `strings.*` |

Slices 1 to 5 need no web work. 3 depends on 1 and 2; 4 on 1; 5 on all of them; 10 on 1; 6 to 10 edit
the string catalogs and go one after another.
