# Quality records (RM-10): audits, findings and actions

> Read this in: [Español](es/QUALITY_RECORDS.md).

**Status:** proposed on 2026-12-22 (ADR-043); the contract for the quality records epic (#919,
session 17). Nothing in this document is implemented unless it says "today". It builds on
[the repository contract](REPOSITORY_CONTRACT.md) (RM-01), [catalog types](CATALOG_TYPES.md) (RM-03),
[attachments](ATTACHMENTS.md) (RM-04) and [versions](VERSIONS.md) (RM-09), and fills the space that
ADR-029 reserves for quality records.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `a9d25dd4` (2.0.0-alpha.8 and later work); "1.0.x" means
1.0.2. A claim marked **(ran)** was checked by running a built engine on synthetic files; **(read)**
means the code was read and not run.

## 1. What this contract adds

- **Three kinds of record**: an **audit**, a **finding** (nonconformity or observation) and an
  **action** (corrective or preventive), one JSON file each (§ 2).
- **A switch**, off until the person turns it on for the repository (§ 3).
- **States, dates and overdue items** (§ 4), and links to what a record is about (§ 5).
- A list, a workbook, read-only commands and tools, and a copy without records (§ 7, § 8).

Five rules hold everywhere:

1. **A record never changes the model**, the catalog, a map or a version, and no operation on those
   changes a record.
2. **Off hides, it does not delete.** No switch, save or older app removes a record.
3. **No name is collected.** Lila never reads or asks who audited, found, did or verified something, and
   no field for it exists or is reserved. Who answers is a role of the catalog.
4. **Nothing is claimed.** A state is a label that anyone with the file can change. No screen, export or
   answer says that an organization complies with a standard.
5. **No other output gains a record** (§ 10).

## 2. The files

### 2.1 Layout

```
records/quality.json                       the switch (§ 3)
records/quality-audit/<id>.json            one audit
records/quality-finding/<id>.json          one finding
records/quality-action/<id>.json           one action
```

These four names are **the quality records** wherever an operation covers them (RM-05 § 2.6). KPI
measurements (`records/kpi-observation/`), versions (`records/process-version/`) and every other name
under `records/` are not, and nothing here acts on them. The manifest does not change; records are found
by listing the folders, one level deep.

**One file per record**, not a list per type: records are edited one at a time and for months, and two
people in git then touch two files. It costs about 520 bytes of a `.lila` per record (§ 11).

### 2.2 The fields

One table for the three types, in the order they are written. A field that a type does not have in the
"In" column is an unknown field there.

| Field | In | Type | Required | Meaning and validation |
| --- | --- | --- | --- | --- |
| `formatVersion` | all | integer | yes | `1`. |
| `type` | all | string | yes | `quality-audit`, `quality-finding` or `quality-action`; equal to the folder. |
| `id` | all | string | yes | Equal to the file name without `.json`. |
| `name` | all | string | yes | What the list shows. Not empty after trimming, at most 200 characters, no control character. Not a key, not unique. |
| `state` | all | string | yes | A token of § 4.1 for the type. |
| `kind` | finding | string | yes | `nonconformity` or `observation`. |
| `kind` | action | string | yes | `corrective` or `preventive`. |
| `description` | all | string | no | Free text, at most 4,000 characters. |
| `cause` | finding | string | no | Why it happened. Free text, at most 4,000 characters. |
| `about` | all | array | no | What the record is about (§ 5.1). At most 50 entries. |
| `auditRef` | finding | audit id | no | The audit that found it. A finding may come from daily work and have none. |
| `findingRefs` | action | array of finding ids | no | The findings it answers. At most 50. A preventive action may have none. |
| `ownerRef` | all | role id | no | The **role** that answers for the record: for the audit, for resolving the finding, for doing the action. |
| `evidenceRefs` | all | array of document ids | no | The `document` objects that hold the evidence (§ 6). At most 50. |
| `foundOn` | finding | date | no | The day it was found. |
| `dueOn` | all | date | no | The day the audit is planned for, or by which the finding or the action must be finished. |
| `doneOn` | audit, action | date | § 4.2 | The day it was done. |
| `closedOn` | finding | date | § 4.2 | The day it stopped being open. |
| `verifiedOn` | action | date | § 4.2 | The day somebody checked whether it worked. |
| `effective` | action | boolean | § 4.2 | What that check said. |

- **Characters** are code points. Free text may hold tabs and line ends and no other control character;
  a writer writes line ends as LF and drops a text that is blank after trimming. **Dates** are
  `YYYY-MM-DD`, a real calendar date without time or zone.
- **Ids.** The grammar is RM-01 § 2.3. A new id is `<type>-<12 characters of [0-9a-z]>`, not used in
  any of the three folders by a file loaded or not. Two types may hold the same id in a file somebody
  made by hand: a reference is looked up in the type it expects, and a command that is given such an id
  asks for `<type>/<id>`.
- **Each relation is stored once**: finding → audit in `auditRef`, action → finding in `findingRefs`. The
  findings of an audit and the actions of a finding are derived. A cycle is not possible.
- **An id repeated in a list, or an equal entry of `about`, counts once**; the next write of that field
  drops the repeat. An empty list is read as absent and not written.
- **No `revision` and no time stamp of a change.** Nothing writes a record but the app, on the document it
  holds, and the container has its own check for external changes (`E-CAMBIO-EXTERNO`). Two copies that
  edit different fields then do not conflict in git over a counter.
- **Canonical write**: the order of the table, two-space indentation, a final newline, unknown fields
  after the known ones, also inside an entry of `about`. A record nobody changed keeps the bytes it was read
  with. In an archive the four names go among the kept entries, by name (RM-01 § 1.5), and make the
  repository version 3.

### 2.3 A complete example

`records/quality-audit/quality-audit-4k9w2m7q1z8c.json`, an audit of a saved version:

```json
{
  "formatVersion": 1,
  "type": "quality-audit",
  "id": "quality-audit-4k9w2m7q1z8c",
  "name": "Front desk, autumn round",
  "state": "done",
  "about": [
    { "process": "process-h1chk1n0a2b3", "version": "version-4k9w2m7q1z8c" }
  ],
  "ownerRef": "role-h8ad7t0r3x5q",
  "dueOn": "2026-11-20",
  "doneOn": "2026-11-24"
}
```

`records/quality-finding/quality-finding-b7x1n5t9c3ld.json`:

```json
{
  "formatVersion": 1,
  "type": "quality-finding",
  "id": "quality-finding-b7x1n5t9c3ld",
  "name": "Identity not checked for late arrivals",
  "state": "open",
  "kind": "nonconformity",
  "description": "In 3 of 20 late arrivals the check-in form has no document number.",
  "cause": "The night shift checks guests in before the form is printed.",
  "about": [
    { "process": "process-h1chk1n0a2b3", "version": "version-4k9w2m7q1z8c", "element": "Task_Verify" },
    { "object": { "type": "control", "id": "control-h0d41lyr3c0n" } }
  ],
  "auditRef": "quality-audit-4k9w2m7q1z8c",
  "ownerRef": "role-h6sh3f8t2s7v",
  "evidenceRefs": ["document-h6n1ght4ud1t"],
  "foundOn": "2026-11-24",
  "dueOn": "2027-01-31"
}
```

`records/quality-action/quality-action-p2w8k4r6y0mj.json`:

```json
{
  "formatVersion": 1,
  "type": "quality-action",
  "id": "quality-action-p2w8k4r6y0mj",
  "name": "Print the form when the booking is made",
  "state": "verified",
  "kind": "corrective",
  "findingRefs": ["quality-finding-b7x1n5t9c3ld"],
  "ownerRef": "role-h6sh3f8t2s7v",
  "dueOn": "2026-12-10",
  "doneOn": "2026-12-08",
  "verifiedOn": "2026-12-20",
  "effective": true
}
```

### 2.4 Reading

A repository never fails to open because of a record. A file that breaks a rule is **excluded, explained in
`problems` and kept byte for byte**, as `<detail> Not loaded; kept as is.`, with the first detail that
applies:

| Order | Situation | `<detail>` |
| --- | --- | --- |
| 1 | More than 1,048,576 bytes | `the file is larger than 1 MiB.` |
| 2 | Not UTF-8, not JSON, or not an object | The parser's message, or `the content is not a JSON object.` |
| 3 | Lists or objects nested more than 64 deep | `the content is nested more than 64 levels deep.` |
| 4 | The file name is not an id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| 5 | Another `formatVersion` | `"formatVersion" <n> is not understood by this version.` |
| 6 | A field that breaks § 2.2 on its own, in the order of its table; `formatVersion` missing is this one | `"<field>" is not valid.` |

- What is wrong only **against something else** (a target that is not there, a date that does not fit the
  state) does not exclude: the record loads and § 9.1 reports it.
- Rule 3 is there because an unknown field nested 5,000 deep is read by `JSON.parse` and then makes
  `JSON.stringify` fail **(ran)**: such a record could be opened and never saved.
- Any other name in those folders is kept without a line, as everything under `records/` is today.
- A writer never writes a file that this table would exclude; the operation is refused (`invalid`).
- A later build that adds an optional field needs no new `formatVersion`; one that adds a state or a
  token, raises a bound or changes a meaning does.

## 3. The switch

### 3.1 Where it is

`records/quality.json`, with the reading rules of § 2.4 (rule 4 does not apply):

```json
{
  "formatVersion": 1,
  "enabled": true
}
```

`enabled` is a required boolean. **On** means that this file is loaded and says `true`. Everything else is
off: no file (the default), `false`, or a file that was excluded. Unknown fields are kept.

**Why a file.** Three places were tried by saving, copying in the four directions, deleting and renaming a
process and deleting an object, on alpha.3 and alpha.8, versions 1 to 3 **(ran)**:

| Place | What those builds do |
| --- | --- |
| A new member of the manifest | **Lost by every save**, in the archive and in the folder, without a word |
| A member inside `limits` | Kept in version 3; versions 1 and 2 have no `limits`, and the two settings have nothing in common |
| `records/quality.json` | Kept byte for byte by all of them |

It belongs to the repository, so it travels with it: whoever opens a copy sees what its author saw.

### 3.2 On and off

| | Off, no records | Off, with records | On |
| --- | --- | --- | --- |
| The app | Nothing but the switch, in the settings of the project | The same, and once per open the notice "hidden" of § 3.3 | The list (§ 7), the forms, and the section of § 5.4 |
| Writing a record | Refused (`off`) | Refused (`off`) | § 4, § 5 |
| CLI and MCP | § 7.4 | § 7.4: the numbers, no content | § 7.4 |
| Lint (§ 9.1) | — | Says nothing | Says everything |
| `problems` of an excluded file (§ 2.4) | — | Said | Said |
| Deleting something a record names (§ 5.3) | — | The number is given, and evidence is protected | The same |
| Every save path (§ 8.1) | — | Kept | Kept |

- **Turning on** writes the file with `true`. On a version 1 or 2 project it asks the question the first
  catalog object asks (`wouldUpgrade`), because it makes it version 3. A loose `.bpmn` has no switch.
- **Turning off** writes `false`, and deletes nothing. The app says the text of § 3.3 and how many records
  stay.
- With a `records/quality.json` that was excluded, both are refused (`settings-unreadable`): somebody has
  to fix that file.
- Only the app turns it on or off, by an explicit command of the person. It is one change, undone as the
  writes of § 4.4 are.
- Hiding is **not protection**: whoever has the file has the records. § 8.2 is the way to leave them out.

### 3.3 Normative texts

| Where | English | Spanish |
| --- | --- | --- |
| Next to the switch, before it is turned on, and at the head of the list | `Audits, findings and actions change often, and several people follow them. Keeping them in a file is optional and not recommended: two people can edit two copies, and nothing brings them together or records who changed what.` | `Las auditorías, los hallazgos y las acciones cambian a menudo y los siguen varias personas. Guardarlos en un archivo es opcional y no se recomienda: dos personas pueden editar dos copias, y nada las junta ni registra quién cambió qué.` |
| Next to the switch, and on the `summary` sheet of § 7.3 | `They are notes of your own work. They do not show that a standard is met.` | `Son notas de tu propio trabajo. No demuestran que se cumpla ninguna norma.` |
| Turning it off | `The records will be hidden, not deleted: <n> stay in the file and in every copy of it.` | `Los registros se ocultarán, no se borrarán: <n> se quedan en el archivo y en cada copia.` |
| Off, with records ("hidden") | `This project holds <n> quality records that are hidden. They travel with every copy.` | `Este proyecto contiene <n> registros de calidad que están ocultos. Viajan con cada copia.` |
| Next to `name`, `description` and `cause` | The text of RM-09 § 4.4 for `name` and `note` | The same |
| Adding evidence | `The file travels with every copy of the project. Check whether it names people.` | `El archivo viaja con cada copia del proyecto. Revisa si nombra a personas.` |

`<n>` counts the files in the three folders that are named as records, excluded ones included.

## 4. States and dates

### 4.1 States and transitions

| Type | State | English | Spanish | May go to |
| --- | --- | --- | --- | --- |
| audit | `planned` | Planned | Planeada | `done`, `cancelled` |
| | `done` | Done | Hecha | `planned` |
| | `cancelled` | Cancelled | Cancelada | `planned` |
| finding | `open` | Open | Abierto | `closed`, `dismissed` |
| | `closed` | Closed | Cerrado | `open` |
| | `dismissed` | Dismissed (it was not a finding) | Descartado (no era un hallazgo) | `open` |
| action | `open` | Open | Abierta | `done`, `cancelled` |
| | `done` | Done, not verified | Hecha, sin verificar | `verified`, `open` |
| | `verified` | Verified | Verificada | `open` |
| | `cancelled` | Cancelled | Cancelada | `open` |

The first state of each type is its **pending** state. Any other transition is refused (`transition`),
the state it already has included. A record may be created in any state, with the dates that state needs.

- **Reopening** is the transition back to the pending state. It removes the dates of § 4.2 and `effective`.
  No history is kept.
- **No write leaves an action `open` on a finding that is not `open`**: refused (`open-actions`) on
  either side, whether the write closes or dismisses the finding, reopens the action or links it. The app
  offers to open the finding, or to finish or unlink the actions.
- Closing a finding whose actions are done and **not verified** is allowed; the confirmation says how many.
- **An action that did not work** is `verified` with `effective: false`. The app then offers a new action
  for the same findings; reopening the old one would erase the result. It never changes the finding, nor
  the assessment of a risk (RM-03 § 6.4).

### 4.2 The dates of each state

| State after the write | `doneOn` | `closedOn` | `verifiedOn` | `effective` |
| --- | --- | --- | --- | --- |
| audit or action `done` | Required | — | Not accepted | Not accepted |
| action `verified` | Required | — | Required | Required |
| finding `closed`, `dismissed` | — | Required | — | — |
| any other | Not accepted | Not accepted | Not accepted | Not accepted |

- **Required** dates are the one given, else the stored one, else today. `effective` has no default: the
  caller gives it. A required value may be changed later and not removed.
- **Not accepted**: giving one is refused (`invalid`, with the field). A transition removes the stored one.
- `dueOn` and `foundOn` are optional in every state, may be set, changed or removed at any time, and are
  never filled in by the engine. The form proposes today for `foundOn`.
- **Order.** A given `foundOn`, `doneOn`, `closedOn` or `verifiedOn` is not after today; `foundOn` is not
  after `closedOn`, nor `doneOn` after `verifiedOn`. Refused (`invalid`) with the date that was given, and
  with the later field of § 2.2 when both were. `dueOn` has no order rule: a date already past is an
  overdue item, not a mistake. Nothing is compared between two records.
- These rules look at the result of a write that changes the state or one of these dates. A file with
  another combination loads (§ 9.1), and its other fields can be edited.

### 4.3 Overdue

A record is **overdue** when it is in its pending state, has a `dueOn`, and `today` is after it. On that
day it is not. Overdue is computed and never stored; it changes no state, interrupts nothing and sends
nothing. An action done and not verified is not overdue: the list has a filter for it (§ 7.1).

`today` is given, defaulted and reported as in RM-09 § 4.3.

### 4.4 Writing

Create, update, delete and the switch are operations on the open project; the file changes with the next
save. Each is one change, which "Undo last catalog change" takes back as it does a catalog change, and
refuses when one of those records was edited since; in Studio it is one entry of its line of changes. It
never enters the undo history of a diagram.

**Added references are checked, stored ones are not** (the rule of RM-03 § 8.2): an id that a write adds to
`ownerRef`, `evidenceRefs`, `auditRef`, `findingRefs` or `about` must resolve, else `no-reference`. An
`element` is accepted with the warning `element-not-checked`, as RM-05 § 10.3 does.

**Deleting a record** asks for confirmation. One that others name is refused (`in-use`, with their ids)
unless the caller says `removeReferences`: then the findings lose their `auditRef`, or the actions that id
from `findingRefs`, and stay. The app offers exactly that, and says how many. Evidence documents stay in
the catalog.

## 5. What a record is about

### 5.1 The entries of `about`

Each entry is one of these, and never both:

| Entry | Points at | Resolves when |
| --- | --- | --- |
| `{ "process": <id> }` | The process, as its working draft | The repository has that process |
| `{ "process", "element": <BPMN id> }` | An element of the working draft | And its model has that element |
| `{ "process", "version": <id> }`, with or without `element` | A saved version, or an element of it | RM-09 § 12; an element, in the frozen model |
| `{ "object": { "type", "id" } }` | A catalog object | `type` is `risk` or `control`, and one has that id |

- `process`, `version` and the `id` of an object are texts of the id grammar, `type` one of the type grammar
  (RM-01 § 2.4), `element` a non-empty text of at most 200 characters. An entry that breaks this makes
  `about` invalid (§ 2.4).
- Two entries are equal when these members are. Order is kept and means nothing.
- Another `type` than `risk` and `control` is read, kept and shown as unresolved; a write does not add one.
  A role, a system or a document is reached through the process that uses it.
- **Version or draft is never guessed.** An entry with a version opens that version, read-only, and one
  without it opens the working draft. When the audit of a new finding names a version, the form proposes
  the same one; when a new audit names a process with exactly one released version, it proposes that one.
- No name is stored. A target that is gone is shown with its id and "not in this repository" / "no está en
  este repositorio"; a version, with the words of RM-09 § 12.

### 5.2 What a record concerns

A record **names** its own references. It **concerns** what its `about` names and, for an action, what the
`about` of its findings names. The second is derived each time and never copied into the action. Counts of
§ 5.3 use *names*; the filters and § 5.4 use *concerns*, and mark what came through a finding.

### 5.3 When a target is deleted

A record says what was found on a day, and that stays true: **deleting, replacing or renaming something
never changes a record**, as with measurements (RM-05 § 10.4) and versions (RM-09 § 3.4).

| Deleted | What happens |
| --- | --- |
| A process | Not refused because of records. Entries with a version still resolve while the version is kept |
| An element | Nothing is asked. The entry becomes unresolved |
| A version | Not refused (RM-09 § 12) |
| A risk, a control, a role | The uses of RM-01 § 3.4 and RM-07 § 10.3 refuse as always; records do not. `replaceWith` and `removeReferences` do not touch records |
| **A document that a record names as evidence** | **Refused**: `LILA-CATALOG`, reason `is-evidence`, with the number of records, after the checks of its other uses, `replaceWith` included. The caller must say `deleteEvidence`; in the app, that is the confirmation |

- The document is the exception because its file leaves the repository with it (RM-04 § 4.3): that would
  destroy the evidence, not a link to it. After `deleteEvidence` the entry stays, unresolved.
- **The number.** Every delete of a process, a version or a catalog object, a dry run included, says how
  many records hold a reference that it leaves unresolved: `qualityUses` in the answer, only when there is
  one or more, and in the confirmation of the app. It gives no names or ids of records.

Text of `is-evidence`: `<type>/<id> is evidence of <n> quality records, and its file would be lost; nothing
was deleted. To delete it anyway, pass deleteEvidence (CLI: --delete-evidence).` / `<type>/<id> es
evidencia de <n> registros de calidad y su archivo se perdería; no se borró nada. Para borrarlo de todos
modos, pasa deleteEvidence (CLI: --delete-evidence).`

### 5.4 Where used, cards and impact

- **On screen, only while on**: the card of a process, a risk, a control, a role or a document, and the panel of an
  element, have a section "Quality records" with those that concern it (for a role, that it owns; for a
  document, that it is evidence of), pending ones first. For an element, those about a version are listed
  under the name of that version.
- It is a section beside the card. `objectCard`, `processCard`, `usageIndex` and the exports of both do not
  change; from the command line the question is a filter of § 7.4.
- **The impact report does not follow records** (RM-06 § 6): nothing in the model depends on one.
- A document that is only evidence is still **unused** in the repository summary, whose output does not
  change. § 5.3 is what protects it.

## 6. Evidence

**A record has no files of its own.** Evidence is a list of `document` objects, as for a control (RM-03
§ 4.6), and each document has its attachment, its `url`, or neither.

- RM-04 does not change what an attachment is. The entry is referenced by its document, so it is never
  reported as unreferenced nor cleaned while the document exists, and the types, the limits of 20 MB and
  200 MB and every save path are those of RM-04.
- The form of a record lets one pick a document, or add a file: that creates the document and attaches the
  file as RM-04 § 6.1 says, and then names it. A finding with three photos has three documents.
- Replacing the file of a document replaces the evidence; Lila keeps no earlier one. A record that must keep
  what was seen on a day uses its own document.

## 7. The list, the workbook, the CLI and MCP

### 7.1 The list and its filters

`qualityList` (§ 12) is the only list. Filters combine, and each is optional:

| Filter | Keeps |
| --- | --- |
| `type`, `kind`, `state` | That token. `pending` as a state is the pending state of each type |
| `overdue` | § 4.3 |
| `process` | What concerns that process, any element or version of it included |
| `element`, `version` | With `process`: what concerns that element, in the draft or in any version; that version |
| `object` | `<type>/<id>`. A risk or a control: what concerns it. A role: what it owns. A document: what it is evidence of |
| `audit`, `finding` | An audit and its findings and their actions; a finding and its actions |

**Order**: pending records first, by `dueOn`, those without one last; then the others, by the newest of
their `doneOn`, `closedOn` and `verifiedOn` first, those without one last. Ties: audit, finding, action;
then id, by code unit.

### 7.2 What the app shows

- One list with those filters, the number of overdue items, and for each row its type, name, state, date,
  owner and what it is about. "Overdue" is a word with its date, never only a colour. The first view keeps
  what is not finished: pending records and actions without verification.
- A form for each type, with only the actions § 4.1 allows. An audit lists its findings; a finding, its
  actions; both can add one that is already linked.
- Files that could not be read are said above the list, with their reason.
- Nothing appears by itself: no badge outside this view, no message at a date.

### 7.3 The workbook

`.xlsx`, **export only**; no import reads it. Always every loaded record: sheets are filtered in the
spreadsheet. The sheets, in this order:

| Sheet | Columns |
| --- | --- |
| `summary` | `key`, `value`: `today`, `audits`, `findings`, `actions`, `overdue`, `unreadable`, then `note` with the second text of § 3.3 in the language of the export |
| `quality-audit`, `quality-finding`, `quality-action` | The fields the type has in § 2.2, in that order, without `formatVersion` and `type`; `overdue` after `dueOn`. Each of `about`, `auditRef`, `findingRefs`, `ownerRef` and `evidenceRefs` is followed by `<field>.name` |
| `unreadable` | `file`, `message`. Only when there is one |

- Rows in the order of ids. The three sheets are always there. Sheet names, keys and tokens are not
  translated.
- Cells follow RM-03 § 10: dates as text, ids joined by `; `, `TRUE` or empty for `overdue`. `about` is its
  compact JSON. `effective` is `TRUE` or `FALSE`, and empty when absent. `about.name` joins with `; `: for a
  process `<process name>`, `<process name> (<version name>)`, with ` / <element name or id>` when it has
  one; for an object, its name. What does not resolve is its id in square brackets. A process with a blank name is
  its slug.
- **Every cell is typed text or a number, never a formula**, so a name that starts with `=` is shown as
  written. There is no CSV. A row with a cell over 32,767 characters is left out and reported, as RM-03
  § 10 says.

### 7.4 Commands and tools

All **read only**: nothing here creates, changes or deletes a record or the switch. They take the `.lila`.

| CLI `lila quality …` | MCP | |
| --- | --- | --- |
| `list <file> [--type t] [--kind k] [--state s] [--overdue] [--process slug [--element id] [--version id]] [--object type/id] [--audit id] [--finding id] [--today date]` | `list_quality_records` | § 7.1. MCP takes the same names, and returns 100 from `offset` unless `limit` |
| `show <file> <id>`, or `<type>/<id>` | `get_quality_record` | One record |
| `export <file> --out <file.xlsx> [--force]` | `export_quality_records` (`saveTo`, `overwrite`) | § 7.3. Never over the `.lila`. Answers `{ file, project, today, rows, leftOut, unreadable }`, `leftOut` being the rows of § 7.3's last rule |

All take `--today`, `--persons` and `--locale`, and `--json` in the CLI; in MCP, `today`, `persons` and
`locale`. `lila catalog delete` and `delete_catalog_object` gain `--delete-evidence`/`deleteEvidence`.
`<slug>` may be the id of a process that is gone.

**The JSON.** Members in this order; those with `?` are left out when they have no value:

| Answer | Members |
| --- | --- |
| list | `file`, `enabled`, `today`, `counts`: `{ audits, findings, actions, overdue }` of the whole repository, `total`: rows after the filters, `records`: rows, `unreadable`: `[{ file, message }]` |
| a row | `type`, `id`, `name`, `state`, `kind?`, `about?`, `through?`, `audit?`, `findings?`, `owner?`, `evidence?`, `foundOn?`, `dueOn?`, `overdue`, `doneOn?`, `closedOn?`, `verifiedOn?`, `effective?` |
| show | `file`, `today`, `record`: the row plus `description?` and `cause?`, `linked`: the rows of the findings of an audit or the actions of a finding |

- `through` is what an action concerns by its findings: entries like those of `about`, with `finding`, its id.
- A reference is `{ id, name, resolved }`, `name` being `null` when it does not resolve. An entry of `about` is
  `{ process, version?, element? }`, each a reference, `process` with its `slug` when it resolves; or
  `{ object }`, a reference with `type`. An element whose model could not be read has `resolved: null`.
- **Off**: `list` answers with `enabled: false`, the numbers of `counts` except `overdue`, which is `null`,
  `total: 0` and empty `records`; the CLI prints the text "hidden" of § 3.3 and exits 0. `show` and
  `export` are refused (`off`). The person hid them, and an agent's model provider reads what a tool returns.

## 8. Saves and copies

### 8.1 Every save path

Records and the switch are part of the document, as maps and measurements are. So saving in place, Save as
in the four directions, `lila project copy`, "Save a copy without attached files", a download, a browser
reload and `recovery.lila` carry all of them, and a record deleted in the session is removed by the next
save in place and not carried by a copy (RM-04 § 9.1). Excluded and foreign files are kept entries.

| Operation | Records |
| --- | --- |
| Rename or edit a process or an object | No record changes |
| Duplicate a process; import a process, an object or a repository | No record comes. The import says so when the source has any |
| Create, recover or compare a version | A version holds none |
| Every CLI command and MCP tool that writes | All four names byte for byte |

### 8.2 "Save a copy without records"

`Save a copy without quality records…` / `Guardar una copia sin registros de calidad…` writes a new `.lila`
of the open project, a `.lila` or a folder, unsaved changes included. It is there whenever the project
holds one of the four names, on or off. The open project does not change, stays open and stays unsaved if
it was. Where the copy may be written, and the browser's download, are RM-04 § 9.3.

| | In the copy |
| --- | --- |
| Every entry under the three folders, at any depth: loaded, excluded, foreign, whichever the switch | **Left out** |
| `records/quality.json` | **Left out**, so the copy is off |
| KPI measurements, versions, maps, catalog, runs, attachments, everything else | Carried, by the copy rule of RM-04 § 9.1. The dialog says that measurements and versions stay |
| Documents that are evidence, with their files | Carried, unless the person asks otherwise (below) |

- Names are matched by `folderNameKey`, so `records/Quality-Audit/x.json` is left out too.
- **Evidence documents may tell what the records said.** Before writing, the dialog lists the documents that
  are **only evidence**: a loaded record names them, and no process, catalog object, map or version does.
  A box, off by default, leaves them out too, with the files no other document refers to (RM-04 § 4.3).
  When a process, a map, a version, a record or an object could not be read and its text holds the id of a document,
  that document counts as used and stays.
- **CLI**: `lila project copy <in.lila> --out <out.lila> --without-records [--without-evidence]`, which
  joins with `--without-attachments`. The answer gains `recordsLeftOut`, how many entries, and
  `evidenceOnly`, the ids of those documents, whether they were left out or not. `--without-evidence` alone
  is invalid use. There is no MCP tool, as RM-04 § 15 decides for copies.

## 9. Diagnostics

### 9.1 Lint

Warnings, in `catalogWarnings` of `lila validate` and `validate_bpmn` and in the app's problems, only while
on. Last of all, by file, then in the order of this table and of § 2.2. The entry is `{ code, file, field,
message }`. Both texts are normative:

| Code | When | English | Spanish |
| --- | --- | --- | --- |
| `W-REGISTRO-AUSENTE` | A reference of a record does not resolve; one per distinct one | `<file>: <field> names <target>, which is not in the repository; it is kept as it is.` | `<file>: <field> nombra <target>, que no está en el repositorio; se conserva tal cual.` |
| `W-REGISTRO-ESTADO` | A date or `effective` that § 4.2 requires for the state is missing, or one it does not accept is there; the first field | `<file>: "<field>" does not fit the state <state>; it is kept as it is.` | `<file>: «<field>» no corresponde al estado <state>; se conserva tal cual.` |
| `W-REGISTRO-ESTADO` | A finding that is not `open` with an action that is (`field` is `state`); one per action | `<file>: the finding is <state> and the action <id> is still open.` | `<file>: el hallazgo está en <state> y la acción <id> sigue abierta.` |

`<target>` is `<type>/<id>`, `process <id>`, `version <id>` or `<element> (process <id>)`: the first part
that does not resolve. An element is looked for only in a model that can be read, and in a version only
when its content was read (RM-09 § 2.4).

### 9.2 Refusals

Engine code `LILA-RECORD`, shown as **`E-REGISTRO`**, with a stable `reason`. Checked in this order; a
refusal changes nothing:

| Reason | English | Spanish |
| --- | --- | --- |
| `settings-unreadable` | `records/quality.json could not be read; fix or remove it by hand first.` | `records/quality.json no se pudo leer; corrígelo o quítalo antes a mano.` |
| `off` | `quality records are turned off for this repository.` | `los registros de calidad están desactivados en este repositorio.` |
| `unreadable` | `<file> could not be read; fix it by hand first.` | `<file> no se pudo leer; corrígelo antes a mano.` |
| `no-record` | `there is no quality record <id>.` | `no hay ningún registro de calidad <id>.` |
| `invalid` | `"<field>" is not valid.` | `«<field>» no es válido.` |
| `transition` | `<type> cannot go from <state> to <state>.` | `<type> no puede pasar de <state> a <state>.` |
| `no-reference` | `"<field>" names <target>, which is not in the repository.` | `«<field>» nombra <target>, que no está en el repositorio.` |
| `open-actions` | `the finding <id> cannot be other than open while these actions are open: <ids>.` | `el hallazgo <id> solo puede estar abierto mientras estas acciones sigan abiertas: <ids>.` |
| `in-use` | `<id> is named by <n> records: <ids>. Say that the reference may be removed.` | `<id> está nombrado en <n> registros: <ids>. Indica que se puede quitar la referencia.` |
| `limit` | `<n> quality records at most in a repository.` | `<n> registros de calidad como máximo en un repositorio.` |

## 10. Byte-identical outputs

**Without any of the four names**, everything is the bytes of today: every archive, folder, document,
sheet, report and answer, the help texts and the list of tools aside.

**With them, on or off**, these stay identical to the same repository without them: the process document in
Word and HTML, the role report, the risk report and the repository manual, RACI, SIPOC, impact, the repository summary, object
and process cards, catalog, risk and KPI sheets, the matrix and the heatmap, diagrams and maps, documents and comparisons of a
version, scenarios, runs and results, `usageIndex`, and every CLI and MCP answer that is not in this list:

- the answers of a delete, with `qualityUses` and `is-evidence` (§ 5.3);
- `problems`, with the lines of § 2.4, and `catalogWarnings`, with those of § 9.1;
- the new commands and tools, and the new options of `lila project copy`.

A document that is evidence is an ordinary catalog object: where documents are listed, it is.

## 11. Privacy, limits, hostile input and cost

- **Persons.** `ownerRef` takes a role, and no picker offers a person. Instead of who audited or found
  something, a record names the role that answers; an organization that needs a signed report keeps it as a
  document and names it as evidence. Lila does not read what it holds.
- **Free text can name people**, and a warning is all that § 3.3 can do. The name, the description and the
  cause are printed as written, in the workbook, the CLI and MCP, whatever `persons` says.
- **Ids.** In the workbook, the CLI and MCP, an id that does not resolve to the type expected and that a
  person has, or that starts with `person-`, is replaced by "a person (name left out)" unless persons are asked
  for: the one rule of #993 (`personRule`), for every reference of a record and inside the JSON of `about`.
  On screen, in lint and in refusals it shows as written.
- **Write limit: 5,000 records per repository**, the three types together. A repository over it opens, saves
  and can be reduced; only creating is refused. With typical text that is about 2.8 million characters in
  the browser's mirror, whose 5 million are shared with everything else (RM-05 § 13).

| Input | Rule |
| --- | --- |
| `constructor` as a record id; `__proto__` or `toString` as an element id | The first is a valid id. Every lookup goes through a `Map`; a key of several parts is `JSON.stringify` of them (#762) |
| A huge or deep file; thousands of files | § 2.4, rules 1 and 3; the bounds of an archive (RM-04 § 10.1) |
| `../`, repeated or overlapping entries, reserved Windows names, symlinks | No field is ever used as a path. RM-01 § 1.4 and § 2.3, RM-04 § 10.1; symlinks are not followed |
| Names that differ only in case | `records/Quality-Audit/` is not read as records and is kept; a copy to a folder that would clash is refused (RM-04 § 9.1) |
| An action on 50 findings with 50 entries each | At most 2,500 entries in `through`, equal ones once with their first finding |
| Markup or formulas in a text | Escaped on screen; § 7.3 in the workbook |

**Measured** on `synthetic-org-l-1` (200 processes, 5,000 objects), built engine, a shared 4-core Linux machine,
**not the reference hardware** of RM-01 § 9.2, median of 3; the records as kept entries, as today's build sees
them **(ran)**:

| Records | Their text | File | Open | Save |
| --- | --- | --- | --- | --- |
| 0 | — | 2.6 MB | 0.15 s | 0.66 s |
| 1,000 | 0.6 MB | 3.2 MB | 0.14 s | 0.71 s |
| 5,000 | 3.2 MB | 5.2 MB | 0.23 s | 1.1 s |

Parsing 5,000 took 14 ms, and a prototype of the index by target with the overdue list 5 ms. 5,000 records use
8 % of the entries of an archive. **Targets, not measured**: the list of 5,000 on screen in 300 ms; `list` in
the CLI in 2 s with the names of elements; no change over 10 ms on open without records.

## 12. Engine surface (sketch)

Names and shapes for issues to state acceptance against, not code that exists. Pure functions in
`packages/engine/src/project/`, without `node:*` and without a clock.

```ts
type RecordType = 'quality-audit' | 'quality-finding' | 'quality-action';
type RecordTarget = { process: string; version?: string; element?: string } | { object: { type: string; id: string } };
interface QualityRecord { /* § 2.2 */ readonly [field: string]: unknown }
interface QualitySettings { readonly formatVersion: 1; readonly enabled: boolean; readonly [field: string]: unknown }
interface ProjectDocument { /* as today, plus */ readonly quality?: QualitySettings;
  readonly qualityRecords?: readonly QualityRecord[] }                          // sorted by type, then id

function qualityEnabled(document): boolean;
function setQualityEnabled(document, enabled: boolean): ProjectDocument;
interface RecordResult { document: ProjectDocument; changed: string[]; warnings: { code: 'element-not-checked'; process: string; element: string }[] } // <type>/<id>
function createQualityRecord(document, type: RecordType, fields, options: { today: string }): RecordResult & { id: string };
function updateQualityRecord(document, key: { type: RecordType; id: string }, change, options: { today: string }): RecordResult; // null removes a field
function deleteQualityRecord(document, key, options?: { removeReferences?: boolean }): RecordResult;

function isOverdue(record: QualityRecord, today: string): boolean;                       // § 4.3
function qualityList(document, models, options: { today: string } & QualityFilters): QualityList;   // § 7.4
function qualityUsesOf(document, deleted: { process: string } | { version: string } | { type: string; id: string }): number; // § 5.3
function onlyEvidence(document, read: ReadVersionFile): Promise<string[]>;                 // § 8.2
function qualityWorkbook(document, models, options: { today: string; persons?: boolean; locale? }): { sheets; leftOut };
// deleteCatalogObject gains deleteEvidence; copyLilaProject gains withoutRecords and withoutEvidence
```

`models` is what gives the names of elements: the parsed drafts and the versions that were read.
`formatVersionOf` answers 3 for a document with either member.

## 13. Compatibility

| Container | 1.0.x | 2.0.0-alpha.3 and alpha.8 |
| --- | --- | --- |
| Version 3, archive or folder | Refused, `E-MANIFEST` **(ran)** | Opens without a message. Saving in place, the four directions of Save as, renaming and deleting a process keep the four names byte for byte, an excluded and a foreign file included; two saves are identical **(ran)** |
| Version 1 or 2, with the files added by hand | `.lila`: opens, one line per file in `problems`, keeps them in place and on a Save as that is given them. Folder: opens, leaves them alone **(ran)** | Opens and writes version 3, all kept **(ran)** |

- **The repository version stays 3**: no build that reads it corrupts a record by editing around it.
- alpha.8 deletes a role, a control or a document that a record names without saying so **(ran)**. The
  reference stays unresolved; the file of that document stays in the project, referred to by nothing (RM-04 § 4.3).
- Two copies edited apart: new records have different ids and merge in git; the same record edited in both
  conflicts as text, and one left with conflict marks is excluded and kept. Two `.lila` are not merged.

## 14. Out of scope

- Notifications, reminders, assignment to people, comments, signatures, approvals, tamper-proof logs, a
  history of changes, several users, a server.
- Any claim, checklist or template of a standard; requirements and compliance coverage.
- Writing records from the CLI or MCP; importing a workbook; CSV.
- Severity, root-cause methods (an Ishikawa diagram is another type of ADR-029), costs, recurring audits,
  audit programmes, an "in progress" state, a custom field or number.
- Charts, dashboards and counts of findings per control; records in documents, reports or the manual.
- Records about maps, positions, KPIs or whole repositories.

## 15. Promises the current code cannot keep

| Needed | Today | Size |
| --- | --- | --- |
| Records as part of the document | Kept entries. Measurements show each place to touch: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, the app's dirty mark, undo and mirror | M |
| The desktop offers a reload when a record changes on disk | `relevantProjectFile` (`projectWatcher.ts`) knows `maps/<name>.json` and `records/kpi-observation/`; it needs the three folders and `records/quality.json` | S |
| A copy without some entries | No copy command exists; `lila project copy` is #937 | S, after it |
| Deleting a process answers with a number | No member for it; deleting an object has the shape (`has-measurements`) | S |

## 16. Owner decisions needed

Each is written with its default, so nothing blocks. Only the first cannot be changed after a release
writes these files.

1. **The four names of § 2.1**, and with them that the switch is a file.
2. **Off means that the CLI and MCP give numbers and no content** (§ 7.4). The alternative shows them
   anyway, since whoever has the file can read them.
3. **The workbook is export only** (§ 7.3). An import can be added later over the same columns.
4. **Deleting a document that is evidence is refused until confirmed; every other delete only says how many
   records name the target** (§ 5.3). The alternative refuses both, or neither.
5. **An action is verified with a yes or a no, and there is no "in progress"** (§ 4.1). A state can be added
   later; taking one away cannot.
6. **A finding cannot be closed while one of its actions is open** (§ 4.1). The alternative only warns.
7. **A copy without records keeps the evidence documents, after listing them** (§ 8.2). The alternative
   leaves out by default those that are only evidence.
8. **5,000 records** (§ 11).

## 17. Delivery slices

| # | Slice | Touches | Depends on | Accepted when |
| --- | --- | --- | --- | --- |
| 1 | The four names: read, write, diagnostics, version 3 | Engine | — | The files of § 2.3 and § 3.1, exact; each row of § 2.4; ids `constructor` in two types; every path of § 8.1 the engine has, archive and folder, byte for byte; without the names, identical |
| 2 | Operations: switch, create, update, delete | Engine | 1 | Each cell of § 4.1 and § 4.2; each reason of § 9.2; the day of `dueOn` and the next; an odd file can be renamed; everything written is read back |
| 3 | Targets, list, lint | Engine | 2; RM-09 slice 1 | Each row of § 5.1 and § 7.1; the order; an action through its finding; the same element id in the draft and in a version; each row of § 9.1, and none while off |
| 4 | Deletes: `qualityUses`, `is-evidence` | Engine, `packages/mcp` | 1; attachments (RM-04) | Each row of § 5.3, on and off, dry run included; answers without records identical |
| 5 | The workbook | Engine | 3 | Columns and cells of § 7.3; a name that starts with `=`; persons sweep; injected date |
| 6 | `lila quality` and the MCP tools | Engine, `packages/mcp` | 3, 5 | CLI and MCP give the same data; off; persons sweep; the `.lila` unchanged after each |
| 7 | The copy without records | Engine | 1, #937; for "only evidence", RM-07 and RM-09 | § 8.2, from an archive and a folder, with excluded, foreign and other-case names; the original identical |
| 8 | The app's plumbing: dirty mark, undo, mirror, watcher, recovery | `apps/web/src/`, `apps/desktop/src/` | 2 | A record not saved survives a reload and a restored recovery copy; Save as in the four directions |
| 9 | The switch and its texts | New view, `strings.*`, `app.css` | 8 | Off by default; § 3.2 and § 3.3; a version 1 project asks |
| 10 | The list and the filters | The same | 3, 9 | § 7.2, keyboard included; overdue with a fixed clock |
| 11 | Forms, transitions, evidence | The same | 10; attachments in the app | Each transition; a closed finding with open actions; adding a file |
| 12 | Section of the cards, dialogs of delete, copy and workbook | The same | 4, 5, 7, 10 | § 5.4 on and off; the numbers in the confirmations; the copy leaves the project open and unchanged |

1 to 7 need no web work. 8 to 12 edit shared files and go one after another. Views are components that the
current interface and the new one (#915) can both mount.
