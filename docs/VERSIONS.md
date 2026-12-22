# Versions of a process (RM-09): snapshots, states, recovery and comparison

> Read this in: [Español](es/VERSIONS.md).

**Status:** proposed on 2026-12-22 (ADR-042); the contract for the versions epic (#918, session 16).
Nothing in this document is implemented unless it says "today". It builds on
[the repository contract](REPOSITORY_CONTRACT.md) (RM-01) and [attachments](ATTACHMENTS.md) (RM-04,
kept entries), and amends ADR-029.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `4157868` (2.0.0-alpha.8); "1.0.x" means 1.0.2.
A claim marked **(ran)** was checked by running a built engine on synthetic files; **(read)** means
the code was read and not run.

Two terms. The **working draft** is the process as it is edited today: `model.bpmn` and its scenarios
under `processes/<slug>/`. A **version** is a frozen copy of it. Without either word, "draft" in this
document is the state of § 4, which only a version has.

## 1. What this contract adds

- **A version**: the diagram and the scenarios of one process, frozen by an explicit command (§ 2, § 3).
- **A state** for each version, with "valid until" (§ 4).
- **Recovery** of a version, without losing the working draft (§ 5).
- **A comparison** by element id between two versions, or a version and the working draft (§ 6), and
  of their results, apart (§ 7).
- **The origin line** of documents and reports: which version and state they come from (§ 8).

Five rules hold everywhere, in every view, export and tool answer:

1. **Nothing is created by itself.** No save, export, release, recovery or simulation makes a version
   unless the person or the agent asked for it in that command.
2. **The state is a label** set by whoever has the file. **It does not prove an approval**, and the
   text of § 4.4 says so wherever a state is set or printed.
3. **No name is collected.** Lila never reads or asks for the user of the machine, and no field for an
   author or an approver exists or is reserved.
4. **A version is never rewritten.** No operation of Lila changes frozen content; what can change is
   listed in § 2.3.
5. **What was not read is said.** A missing, changed or unreadable side never looks like "no changes".

## 2. The files

### 2.1 Layout

```
records/process-version/<version id>.json                    the card: what the version is, and its state
records/process-version/<version id>/model.bpmn              frozen
records/process-version/<version id>/<name>.scenario.json    frozen, one per scenario
```

The card holds everything that may change; the folder holds only frozen files. The manifest does not
change and lists nothing: cards are found by listing the folder, as maps are.

**Why there.** Three places were run on built engines, each with one card, one model and one scenario,
in versions 2 and 3, as archive and folder **(ran on alpha.3 and alpha.8, same result)**:

| Operation in 2.0.0-alpha.3 and alpha.8 | `versions/<id>/…` | `processes/<slug>/versions/<id>/…` | `records/process-version/…` |
| --- | --- | --- | --- |
| Open a `.lila` | Three lines "not understood by this version; kept as is" | The same three lines | No line |
| Open a folder | No line | No line | No line |
| Save in place, `.lila` and folder | Kept | Kept | Kept |
| Save as `.lila` → `.lila`, `.lila` → folder | Kept | Kept | Kept |
| **Save as folder → folder, folder → `.lila`** | **Lost, no message** | **Lost, no message** | Kept |
| Rename the process | Kept | Kept | Kept |
| Delete the process | Kept | Kept, under a slug nobody lists | Kept |
| A version 2 file down to its last process | Written as **version 1** | Written as **version 1** | Written as version 3 |

"Kept" is byte for byte. The first two are lost because a folder copy carries only the layout and the
reserved names (RM-04 § 9.1). Under `processes/<slug>/` a version would also be tied to a slug, which
is a path and not an identity (RM-01 § 3.2). `records/` is reserved since ADR-029 and is the only one
of the three that no 2.0 build loses. What is given up: the versions are not next to the process in
the folder, and a person finds them through the card, which names the process.

**The switch of quality records does not cover versions**, as it does not cover KPI measurements
(RM-05 § 2.6): an operation on quality records names its types and never acts on all of `records/`.

### 2.2 The card

| Field | Type | Required | Meaning and validation |
| --- | --- | --- | --- |
| `formatVersion` | integer | yes | `1`. |
| `type` | string | yes | `process-version`; must equal the folder. |
| `id` | string | yes | Equal to the file name without `.json`. |
| `process` | process id | yes | The process frozen (RM-01 § 3.2). Text of the id grammar. |
| `processName` | string | yes | The name of the process when it was frozen. Not empty after trimming. Shown only when the process is gone (§ 3.4). |
| `name` | string | yes | What the person calls it: `1.0`, `Before the audit`. Not empty after trimming, at most 120 characters, no control character. Not unique, not a key; the app says when another version of the process has it. |
| `createdAt` | string | yes | The instant of creation, in the form of `savedAt` ([project format](PROJECT_FORMAT.md), "When a run was saved"). |
| `state` | string | yes | `draft`, `in-review`, `released` or `archived` (§ 4). |
| `releasedOn` | date | no | `YYYY-MM-DD`, a real date. |
| `validUntil` | date | no | `YYYY-MM-DD`, a real date: the last day it is valid. |
| `note` | string | no | Free text, at most 2,000 characters. |
| `files` | array | yes | One entry per frozen file: `model.bpmn` first and exactly once, then the scenarios by name (code units). |
| `files[].name` | string | yes | `model.bpmn` or `<name>.scenario.json`, one segment, valid as an entry name (RM-01 § 1.4). No two equal under `folderNameKey`. |
| `files[].size` | integer ≥ 0 | yes | Bytes of the normalized text (below). |
| `files[].sha256` | string | yes | 64 lowercase hexadecimal digits: SHA-256 of the normalized text. |

- **Identity.** A new id is `version-<12 characters of [0-9a-z]>`, made and validated as RM-01 § 2.3
  says for objects (the names Windows refuses included). It never changes and never comes from the
  name. An id is taken when a card, loaded or not, or a folder of frozen files has it. `constructor` is
  a valid id: every lookup by id goes through a `Map`.
- **Normalized text**: the UTF-8 bytes of the file with every CR LF replaced by LF. Git on Windows may
  rewrite line ends on checkout; without this every version would look changed. XML and JSON read both
  alike once normalized, and § 6 normalizes too: comparing a model with its CR LF copy without it shows
  a changed description for each one of several lines **(ran)**.
- **`createdAt` and RM-01 § 2.1.** The objections there are to a time written on every edit. This one is
  written once, by the command that creates the version, and never by a save. So saving twice gives
  the same bytes. The engine has no clock: the caller passes it. There is no "changed on".
- **No `revision`**: a write to a card is checked against the state it finds (§ 4.2), and the container
  has its own check for external changes (`E-CAMBIO-EXTERNO`).
- **Canonical write**: the fields in the order of the table, two-space indentation, a final newline;
  unknown fields after the known ones, in a card and in an entry of `files`. A card nobody changed keeps
  the bytes it was read with. In an archive, cards and frozen files go among the kept entries, by name
  (RM-01 § 1.5).
- **Frozen files** are written once: `model.bpmn` with the text of the working model as Save would write
  it, each scenario with the canonical text of its working entry, `extends` untouched.

```json
{
  "formatVersion": 1,
  "type": "process-version",
  "id": "version-4k9w2m7q1z8c",
  "process": "process-h1chk1n0a2b3",
  "processName": "Check-in",
  "name": "1.0",
  "createdAt": "2026-12-02T09:30:00.000Z",
  "state": "released",
  "releasedOn": "2026-12-04",
  "validUntil": "2027-12-31",
  "note": "First version with the new payment step.",
  "files": [
    { "name": "model.bpmn", "size": 41872, "sha256": "9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a" },
    { "name": "as-is.scenario.json", "size": 1204, "sha256": "1f8ac10f23c5b5bc1167bda84b833e5c057a77d2bca1f3a1a1f3a1b2c3d4e5f6" }
  ]
}
```

### 2.3 What "immutable" means

The files are open: anyone can edit them with another program. The digests **detect a change**; they
are **not proof against tampering**, because whoever edits the content can also edit the card.

| Integrity of a version | When | What Lila does |
| --- | --- | --- |
| `ok` | Every file of `files` is there and matches | Everything |
| `changed` | One file does not match its digest, none is missing | Opens, compares, exports and recovers it, always with the notice of § 4.4; refuses to release it |
| `missing` | A file of `files` is not there | Lists it, changes its name, note and state (not to `released`), deletes it. Nothing else |

- The digests are checked when content is read, never on open. Until then a list says "not checked".
  `changed` does not block recovery: the content may be the only copy of the work.
- Lila has no command that accepts changed content as good. Recover it and create a new version.
- **What may change** in a card: `name`, `note`, `state`, `releasedOn` and `validUntil`, only through
  the operations of § 3 and § 4. Every other field is fixed at creation.
- A file in the version's folder that `files` does not name is not part of the version and is kept.
- **Opening a frozen file as a project is refused** (`E-VERSION`, `frozen`, naming the repository).
  Today the folder `records/process-version/<id>/` opens as a project of its own, and saving it writes
  a `lila-project.json` inside and rewrites its model **(ran)**.

### 2.4 Reading

Only `records/process-version/<name>.json`, one level deep, is a card. A repository never fails to open
because of a version. A card with anything invalid is excluded, explained in `problems` and kept byte
for byte, as `<detail> Not loaded; kept as is.`, with the first detail that applies:

| Order | Situation | `<detail>` |
| --- | --- | --- |
| 1 | Not JSON, or not an object | The parser's message, or `the content is not a JSON object.` |
| 2 | The file name is not an id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| 3 | Another `formatVersion` | `"formatVersion" <n> is not understood by this version.` |
| 4 | A field that breaks § 2.2, in the order of its table | `"<field>" is not valid.` |

While it is excluded, its frozen files are kept without a line, and every operation on that id is
refused (`unreadable`). Frozen files whose card does not exist give one line per folder,
`no version file <id>.json; its files are kept as they are.` A later build that adds an optional field
needs no new `formatVersion`; one that adds a state or changes a meaning does.

Lint warnings, in `catalogWarnings` of `lila validate` and `validate_bpmn` and in the app's list. Both
texts are normative:

| Code | English | Spanish |
| --- | --- | --- |
| `W-VERSION-CAMBIADA` | `<file>: <name> changed after the version was created.` | `<file>: <name> cambió después de crear la versión.` |
| `W-VERSION-INCOMPLETA` | `<file>: <name> is missing; the version cannot be opened.` | `<file>: falta <name>; la versión no se puede abrir.` |
| `W-VERSION-LIBERADAS` | `<n> versions of <process> are released: <ids>. None counts as the released one until the others are archived.` | `Hay <n> versiones liberadas de <process>: <ids>. Ninguna cuenta como la liberada hasta archivar las demás.` |

The first two need the content: the CLI and the MCP server read all of it, the app only that of the
versions already opened. Lint never warns about an expired version: its output would depend on the day.

### 2.5 In memory

The cards are part of the document, like maps. **Frozen files stay beside it**, as kept entries
(RM-04 § 5): in the desktop's main process, in the browser's byte store, in the engine's
`LilaPreserved`. They never cross into the renderer or the `localStorage` mirror except one version at
a time, when it is read. In the largest synthetic repository the document alone is already 14.4 million
characters of JSON and each version adds about 64 KB of text **(ran)**; carrying them in every
autosave is not an option.

**Content not saved yet.** A version created in the session has its files in the document
(`versionContents`, § 9) until the first save that writes it; then they are dropped from there. So a
version that was never saved survives the recovery copy and a browser reload with no new mechanism. When
`recovery.lila` is restored, the frozen files it holds go back to `versionContents`, and the others are
read from the source.

## 3. Operations

They change the open project and reach the file with the next save. None enters the undo history: undoing
an edit never adds, changes or removes a version.

### 3.1 Create

`createVersion` freezes the working draft of one process, unsaved edits included, with the state
`draft`. Order of checks: the process exists; `name` and `note` valid; something changed (below); the
limits of § 10.

- **Nothing changed**: refused (`no-changes`) when the files have the digests of the newest version of
  that process. Newest is the latest `createdAt`; a tie goes to the largest id in code units.
- **What cannot be frozen** is a scenario of the process that could not be read. The version is created
  without it, and the answer names it in `leftOut`; the app says it before.
- **The size is shown before and after**, with these figures: `bytes`, the sum of the UTF-8 sizes of the
  frozen files and the card, and `packed`, what the archive grows: for each entry its size as `encodeLila`
  would store it plus 76 bytes and twice its name. On one process of the synthetic repository both
  predict 63,756 and 7,286 bytes, and the archive grew by 7,286 **(ran)**. The list of versions shows
  the total of the process.
- **The first version of a version 1 or 2 project makes it version 3**, with the same question the
  first catalog object asks (`wouldUpgrade`). A loose `.bpmn` has no versions.
- Nothing is shared between versions: two with the same model hold it twice. It compresses to about a
  tenth **(ran)**, and sharing would make deleting one version depend on the others.

`lila:versionTag` stays what it is, a text inside the BPMN for other tools
([BPMN extension](BPMN_EXTENSION.md) § 3). Creating a version **never writes the BPMN**. The app offers
as name the tag when it has one that no version of the process uses, and otherwise `Version <n>`
(`Versión <n>`), `n` being one more than the versions the process has. The CLI and the MCP server
require a name. A changed tag is a change like any other in § 6.

### 3.2 Open, export

A version opens **read-only** in the same canvas: no palette, no property is editable, nothing it does
marks the project as changed. Its header shows the name, the state and the notices of § 4.4. From a
version one can export the process document, the diagram and the `.bpmn`.

**What a version resolves, and what it does not.** It holds a diagram and scenarios, nothing else:

| Inside a version | Resolves to |
| --- | --- |
| A catalog id (role, system, document, risk…) | The object of **today**: today's name and fields. A deleted one shows as unresolved, with its id |
| The attachment of a document object | Today's file. An older one is gone when it was replaced and saved: a version is not a use for RM-04 § 4.3 |
| `calledElement` of a call activity | A working process of today, by the rule of RM-01 § 3.2, never a version |
| KPI values, runs, maps | Not part of a version. Maps show the working draft |

### 3.3 Delete

- A version is deleted by an explicit command with confirmation: the card and the files `files` names.
  Any state except **`released`**, which is refused (`released`): archive it first.
- It cannot be undone, and the confirmation says so. Until the next save the file still has it.
- **How a writer knows.** A frozen file is left out of a save in place when its card was read in this
  session and is no longer in the document; in a folder it is deleted from disk. Files without a loaded
  card are always kept. A deleted version is not carried by a copy.

### 3.4 What happens to versions when something else changes

| Operation | Versions |
| --- | --- |
| Rename the process, or edit it | Nothing. The list shows the process's current name |
| **Delete the process** | **They stay.** The confirmation says how many, and offers to delete them too, released ones included. Left alone, they are listed under "Versions of deleted processes" with `processName`, and can be recovered as a new process (§ 5) |
| Import a process or a repository into another | They do not come; the import says so |
| Duplicate a process | No command does it today (read). One that comes later does not copy them |
| Copy the repository | They go with it, whole |
| **Delete a catalog object** that only versions use | Not refused. The confirmation and the answer say in how many versions it appears; it shows there as unresolved |
| `replaceWith`, `removeReferences`, adopting an id | Never touch frozen content |

**Where used.** The usage index of RM-01 § 4 covers the working drafts and does not change. Uses in
versions are a separate, on-demand question, `versionUses` (§ 9), shown under their own heading. It
reads the text of each version and parses only those that contain the id, or a numeric character
reference (`&#`), which could hide it.

### 3.5 Every save path

| Path | Cards | Frozen files |
| --- | --- | --- |
| Save in place, `.lila` and folder; the engine's writers | Written; unchanged ones with their bytes | Stay |
| Save as in the four directions, `lila project copy`, browser download or save after a reload | Same | Carried (RM-04 § 9.1); no digest check, as found |
| "Save a copy without attached files" | Same | Carried |
| `recovery.lila` | In it | Only `versionContents`; the rest from the source (RM-04 § 11). If the source is gone: `missing` |
| Browser reload | From the mirror | From the byte store; what it could not keep: `missing` |

The two rows of Save as are the behaviour of today for these entries **(ran on alpha.8)**.

## 4. States

### 4.1 What they are

| Token | English | Spanish | Meaning |
| --- | --- | --- | --- |
| `draft` | Draft | Borrador | Frozen, not proposed |
| `in-review` | In review | En revisión | Somebody is looking at it |
| `released` | Released | Liberada | The one to follow |
| `archived` | Archived | Archivada | No longer in use |

**Only a version has a state.** The working draft has none: it is always "working draft, not a saved
version". The reserved `processes/<slug>/process.json` does not hold it either, and stays reserved for
other metadata of a process. The document control of catalog documents (RM-01 § 2.5, § 10) is another
thing and still waits.

### 4.2 Transitions

| From | To | What it does besides |
| --- | --- | --- |
| `draft` | `in-review`, `released`, `archived` | To `released`, see below |
| `in-review` | `draft`, `released`, `archived` | The same |
| `released` | `archived` | Keeps `releasedOn` and `validUntil` |
| `archived` | `draft` | Removes `releasedOn` and `validUntil`; the app says so |

Any other is refused (`transition`), the state it already has included.

- **To `released`**: the integrity must be `ok` (otherwise `content-changed` or `content-missing`).
  `releasedOn` is today unless given; it is never after today. `validUntil` is optional and never before
  `releasedOn`.
- **One released version per process.** Releasing another is refused (`released-exists`) unless the
  caller says `archivePrevious`; then the previous one is archived in the same operation. In the app,
  the confirmation names it. A file with two (a merge) is read: `W-VERSION-LIBERADAS`, and no output
  picks one. With several, `archivePrevious` archives them all.
- `validUntil` can be set, moved or removed later while the version is `released`, and in no other state
  (`invalid`). Dates found in a `draft` or `in-review` card are kept and shown nowhere.
- No history of changes of state is kept.

### 4.3 Expired

A version is **expired** when it is `released`, has `validUntil`, and `today` is after it. On that day
it is still valid. Expired is computed and never stored: the state stays `released`, and nothing is
archived by itself.

`today` is a calendar date, `YYYY-MM-DD`: in the app, that of the clock and time zone of the machine;
in the engine, always an argument. The CLI and the MCP server take `--today`/`today`, default to the
local date, and answer with the one they used. With the same file and the same `today`, the output is
the same everywhere.

The notice is seen in the list of versions, in the header of the version, in the header of its process
while it is the released one, and in documents (§ 8). It never interrupts and never sends anything.

### 4.4 Normative texts

| Where | English | Spanish |
| --- | --- | --- |
| Setting or printing a state | `The state is a label that anyone with this file can change. It does not prove an approval.` | `El estado es una etiqueta que cualquiera que tenga este archivo puede cambiar. No prueba una aprobación.` |
| Next to `name` and `note` | `This text travels with every copy of the file. Leave out the names of people.` | `Este texto viaja con cada copia del archivo. No escribas nombres de personas.` |
| Before creating | `It will add <bytes> to the project (<packed> in a .lila). Every copy of the file will carry what the process says now, even if you delete it later.` | `Agregará <bytes> al proyecto (<packed> en un .lila). Cada copia del archivo llevará lo que el proceso dice ahora, aunque después lo borres.` |
| After creating | `Version "<name>" created: <bytes> (<packed> in a .lila). Save the project to keep it.` | `Versión «<name>» creada: <bytes> (<packed> en un .lila). Guarda el proyecto para conservarla.` |
| Expired | `Expired: it was valid until <date>.` | `Vencida: fue válida hasta el <date>.` |
| `changed` | `The content changed after the version was created.` | `El contenido cambió después de crear la versión.` |
| `missing` | `The content of this version is not in this copy.` | `El contenido de esta versión no está en esta copia.` |
| Opened in a version | `The names of roles, systems and documents are today's.` | `Los nombres de roles, sistemas y documentos son los de hoy.` |

The CLI and the MCP server write as they create, so the last sentence of "After creating" is left out
there.

## 5. Recovery

`recoverVersion` copies the frozen model and scenarios to a working draft. The version does not change.
There are two destinations, and the caller always says which.

**As the working draft of its process** (`as: 'draft'`; the app's default):

1. If the present working draft has the same digests as **any** version of that process, it is saved
   already: nothing is asked, and both options of step 2 do nothing.
2. Otherwise the caller must say one of: `saveDraftAs: <name>`, which first creates a version as § 3.1
   says; or `discardDraft: true`. With neither, it is refused (`draft-not-saved`) and nothing changes.
   The app asks with three buttons: **Save the current draft as a version and recover** (first, with the
   name filled in), **Recover without saving it**, **Cancel**.
3. The model text is the version's, byte for byte, and its revision goes up by one. The scenarios are
   exactly those of the version, with the same entry names; the revision of each is one more than the
   last known for that name, or 1. Scenarios the version lacks are gone from the working draft.
4. The process keeps its id, slug, name, place and runs. The runs show as of an earlier model.
5. If a scenario of the process could not be read and the version has one with that entry name, it is
   refused (`unreadable-scenario`): writing it would lose the file somebody has to fix.

**As a new process** (`as: 'process'`; the only one when the process was deleted): a new process id,
a free slug, the name `<processName> (<version name>)`, revisions at 1, no runs. BPMN ids are not
touched (RM-01 § 3.5). So both processes declare the same `bpmn:process` id, and a call to it becomes
ambiguous (RM-01 § 3.2); the app says so before.

- Both are one operation, all or nothing. The canvas opens the recovered model as if it were opened
  from the file, so its undo history starts empty; the way back is the version of step 2.
- A `changed` version can be recovered, with its notice; a `missing` one cannot (`content-missing`).
- References to objects deleted since stay and show as unresolved. Nothing is created.

## 6. Comparison

### 6.1 The sides

Two sides of **the same process**: two versions, or a version and the working draft. Otherwise it is
refused (`other-process`). They are called *before* and *after*. By default *before* is the older by
`createdAt` and the working draft is always *after*; the caller may swap them.

- **A side that cannot be read** (not XML, cut short, no `bpmn:definitions`, content missing) gives
  `unreadable` with the side and the reason, and **no lists**: not "everything was removed".
- **A side read with losses** (a repeated or reserved id, an unknown type of a known namespace) is
  compared, and `incomplete` lists for that side what the reader left out. The reader drops the second
  element with a repeated id with only a warning **(ran)**; without this the comparison would say "no
  changes".
- Ids are those of the file, before `sanitizeXmlIds`.

### 6.2 The items

An **item** is an element with an `id` that is one of: a root element directly under
`bpmn:definitions` (process, collaboration, message, error, data store…), a `bpmn:FlowElement`, a
`bpmn:Artifact`, a `bpmn:Participant`, a `bpmn:MessageFlow` or a `bpmn:Lane`. The key is the id, exact.
A changed id is one removed and one added.

Everything else is **content of the nearest item above it**: event definitions, loop markers, conditions,
lane sets, extension elements. The `id` of content is not compared, because tools regenerate it.

`bpmn:definitions` itself (exporter, namespaces, its id) is not compared.

| Change of an item | When |
| --- | --- |
| `added` | Only in *after* |
| `removed` | Only in *before* |
| `changed` | In both, with at least one field of § 6.3 different |
| `visual` | In both, no field of § 6.3 different, at least one aspect of § 6.4 different |

A `changed` item also lists its visual aspects. The children of a removed sub-process are listed one
by one, each with its `parent`.

### 6.3 Semantic fields

| `field` | Value compared | Not a change |
| --- | --- | --- |
| `type` | The BPMN type (`bpmn:Task` → `bpmn:UserTask`) | |
| `name` | The text, exact; absent and empty are equal | |
| `documentation` | The texts in order, with their `textFormat` when it is not `text/plain` | |
| `parent` | The id of the item that contains it | The lane set in between |
| `lane` | The id of the innermost lane that lists it, or the ids sorted | A lane set with another id |
| `source`, `target` | The ids of a sequence flow, message flow or association | |
| `references` | The set of `lila:` and `lilasipoc:` references: relation (RM-01 § 4), and id | Order, repetition |
| `attributes` | Per definition id, the values of `lila:attributeValue`; the definitions of a process, by id | Order |
| `properties` | Any other BPMN or `lila:` attribute or content, by its path (`eventDefinitions[0].timeDuration`, `conditionExpression`, `calledElement`, `versionTag`) | A missing attribute against its BPMN default (`isExecutable="false"`) |
| `outgoing` | The order of the outgoing flows that both sides have, on an item with two or more | A flow added or removed: that flow says it |
| `extensions` | Elements and attributes of namespaces Lila does not know, as a set of canonical texts: namespace IRI and local name (not the prefix), attributes sorted, content in order | Order among siblings, prefix, white space between elements |

- `incoming` and `outgoing` as sets, and `flowNodeRef` in a lane, are not compared: the flow and the
  element say it. **The order of elements in the file is never a change** **(ran)**, except `outgoing`,
  because the simulator walks the outgoing flows in that order (R-XOR-7).
- A reference by id is compared by the id written, resolved or not.
- An element moved to another lane is `changed` (`lane`) **(ran)**; moved inside its lane, `visual`.
- A model written again by the BPMN library of the engine gives no change of any kind, though its text
  differs **(ran on the restaurant example)**.

### 6.4 Visual aspects

From the `BPMNShape` and `BPMNEdge` elements that name the item, in file order over every diagram,
paired by position; numbers are compared as numbers.

| Aspect | Compares |
| --- | --- |
| `drawn` | How many there are (drawn on one side only, for instance) |
| `position` | `x`, `y` |
| `size` | `width`, `height` |
| `route` | The waypoints |
| `label` | The bounds of the label |
| `appearance` | Everything else on it: expanded, horizontal, marker visible, colours |

### 6.5 Scenarios

By entry name: `added`, `removed`, or `changed` with the paths that differ, as JSON pointers in code
unit order. Scenarios are compared as stored, without resolving `extends`; the order of keys does not
count, and a list is one value. **A scenario is not a version**: AS-IS and TO-BE are compared by the
existing scenario comparison, and no screen mixes the two.

### 6.6 Order, limits and cost

- `items` are listed `added`, `removed`, `changed`, `visual`, and inside each group in the order of the
  file: of *after*, and of *before* for the removed ones. Fields follow the order of § 6.3, and paths
  code unit order. The result depends only on the two texts.
- It must be linear in the size of the two files, and must not recurse by nesting depth. A prototype
  over the built reader took 27 ms on a 70-node process, 0.36 s on 20,000 tasks and finished on 5,000
  nested sub-processes **(ran)**. Nothing is cut by the engine; the CLI and the MCP server follow § 11.

### 6.7 What the screen shows

- **The list**, always complete: one row per item with its change, type, name (or id), and, opened,
  each field with before and after. Groups with their counts. `visual` is closed, with its count.
- **On the diagram**, one side at a time, with a switch **Before / After**:

| Side shown | Marks | Mark | Name read by a screen reader (EN / ES) |
| --- | --- | --- | --- |
| After | `added` | `+` | Added / Agregado |
| After and Before | `changed` | `~` | Changed / Cambiado |
| Before | `removed` | `−` | Removed / Eliminado |
| After and Before, only with "Show visual changes" on (off by default) | `visual` | `↔` | Moved or redrawn / Movido o redibujado |

- A mark is a badge with its sign and an outline; colour is never the only difference. Items with no
  shape on that side (a message, a process) are only in the list, marked "not on the diagram" / "no
  está en el diagrama". Choosing a row selects the element, and changes side when needed.
- With no differences it says so. If only the scenarios differ, or only visual changes exist, it says
  exactly that.

## 7. Results, apart

A version holds no runs and no run names a version. **A stored run is of a version when both hold:**

1. its `inputs.xml` and the version's model have no `added`, `removed` or `changed` item (§ 6). Not text equality:
   the app stores what the canvas writes, which may differ from the file in form only;
2. its `inputs.scenario` equals the version's scenario of the same entry name after resolving `extends`
   inside the version and applying the schema, as the writers of a run do, leaving `model` out. Order
   of keys does not count. A scenario that cannot be resolved has no run.

Revisions are not used: they start again for a scenario deleted and created with the same name. A run
made with another seed or number of replications than the scenario says does not match **(ran)**.

- Candidates are the runs of that process. With several, `lastSavedRun` chooses. For the working draft,
  the current runs, as Results does today.
- Per scenario entry name present on both sides, the two results go to the existing `compare()`, *before*
  as base, and are shown by the existing comparison view, apart from § 6. `compare()` does not change.
- A side without a run gives `no-run`, never a zero. The app offers to simulate that version: it runs the
  frozen files as they are, and that result lives in the session and is **not stored**.
- The runs of a deleted process are gone with it, so its versions have none.

## 8. Documents and reports

The **origin lines** are paragraphs placed right after "Generated by Lila Modeler …", in this order:

| Output | When | Lines (EN) | Lines (ES) |
| --- | --- | --- | --- |
| Process document of a version, Word and HTML | Always | `Saved version "<name>". State: <state>. Created on <date> (UTC).`; if released or archived with the date, `Released on <date>.`; if it has `validUntil`, `Valid until <date>.` or the "expired" text; the "changed" text if it applies; the "names … are today's" text; the state text | `Versión guardada «<name>». Estado: <state>. Creada el <date> (UTC).`; `Liberada el <date>.`; `Válida hasta el <date>.`; and those of § 4.4 |
| Process document of the working draft | The process has a version | `Working draft, not a saved version.`; and, with exactly one released, `Released version: "<name>".` plus its validity line | `Borrador de trabajo, no una versión guardada.`; `Versión liberada: «<name>».` |
| Chapter of a process in the repository manual (#914) | The same | The same, at the start of the chapter | The same |
| Role report, risk and control report, cover of the manual | The repository has a version | `Made from the working drafts, not from saved versions.` | `Hecho con los borradores de trabajo, no con versiones guardadas.` |

- `<date>` of creation is the first ten characters of `createdAt`; the others are the stored dates.
  `<state>` is the label of § 4.1. The day used for "expired" is the document's own date.
- "Version 1.3.0", which today's document prints for `lila:versionTag`, stays where it is and as it is.
- The document of a version has no results and says so with today's note. Reports are always made from
  the working drafts; making them from released versions is out.
- **Unchanged, byte for byte, with or without versions**: diagrams (SVG, PNG, PDF), result workbooks and
  CSV, RACI, SIPOC, impact and catalog sheets, risk workbook. They are data, and have no line to
  carry it.
- The persons rule of #914 does not change: a document of a version prints what the same document of
  the working draft would.

## 9. Engine surface (sketch)

Names and shapes for issues to state acceptance against, not code that exists. Pure functions in
`packages/engine/src/project/` and `src/bpmn/`, without `node:*` and without a clock.

```ts
type VersionState = 'draft' | 'in-review' | 'released' | 'archived';
interface VersionCard { /* § 2.2 */ readonly [field: string]: unknown }
interface VersionContent { readonly model: string; readonly scenarios: Readonly<Record<string, string>> } // texts
interface ProjectDocument { /* as today, plus */ readonly versions?: readonly VersionCard[]; // sorted by id
  readonly versionContents?: Readonly<Record<string, VersionContent>> }                       // § 2.5

type ReadVersionFile = (version: string, name: string) => Promise<Uint8Array | null>; // from the kept entries
function readVersion(document, read: ReadVersionFile, id): Promise<{ integrity: 'ok' | 'changed' | 'missing';
  files: { name: string; integrity: 'ok' | 'changed' | 'missing' }[]; content?: VersionContent }>;
function versionsOf(document, process?: string): VersionCard[];     // newest first
function isExpired(card: VersionCard, today: string): boolean;

function versionSize(document, process, fields): { bytes: number; packed: number };                    // § 3.1
function createVersion(document, process, fields: { name: string; note?: string; createdAt: string }): Promise<{ document; id; bytes; packed; leftOut: string[] }>;
function updateVersion(document, read, id, change: { name?; note?: string | null; state?; releasedOn?; validUntil?: string | null;
  archivePrevious?: boolean; today: string }): Promise<{ document; archived: string[] }>;
function deleteVersion(document, id): ProjectDocument;
function recoverVersion(document, read, id, options: { as: 'draft' | 'process'; saveDraftAs?: string; discardDraft?: boolean; createdAt: string }): Promise<{ document; process: string; savedAs?: string }>;
function versionUses(document, read, object: { type: string; id: string }): Promise<{ uses: { version: string; process: string; element: string; relation: string }[]; unreadable: string[] }>;

interface ItemChange { id: string; change: 'added' | 'removed' | 'changed' | 'visual'; type: string; name?: string; parent?: string;
  fields: { field: string; path?: string; before?: string; after?: string }[]; visual: string[] }
function compareModels(before: string, after: string): Promise<{ items: ItemChange[]; incomplete?: { side: 'before' | 'after'; lost: string[] }[] } | { unreadable: { side: 'before' | 'after'; reason: string }[] }>;
function compareVersions(document, read, before: string | null, after: string | null): Promise<…>; // null: the working draft; adds the sides and § 6.5
function versionRuns(document, read, id): Promise<Record<string, StoredRun | null>>;  // § 7, by scenario entry name
```

Object literals keyed by a scenario name or an id stand for the shape; implementations use `Map` or
objects without a prototype. SHA-256 is `crypto.subtle` in the browser and in Node, so these functions
are asynchronous. `formatVersionOf` answers 3 for a document with a version.

Refusals: engine code `LILA-VERSION`, shown as **`E-VERSION`**, with a stable `reason`:

| Reason | English | Spanish |
| --- | --- | --- |
| `no-version` | `there is no version <id>.` | `no hay ninguna versión <id>.` |
| `unreadable` | `the version file <file> could not be read; fix it by hand first.` | `el archivo de versión <file> no se pudo leer; corrígelo antes a mano.` |
| `no-process` | `there is no process <id> in the project.` | `no hay ningún proceso <id> en el proyecto.` |
| `invalid` | `"<field>" is not valid.` | `«<field>» no es válido.` |
| `no-changes` | `nothing changed since the version "<name>" (<id>).` | `nada cambió desde la versión «<name>» (<id>).` |
| `transition` | `a version cannot go from <state> to <state>.` | `una versión no puede pasar de <state> a <state>.` |
| `content-changed` | `the content changed after the version was created, so it cannot be released.` | `el contenido cambió después de crear la versión, así que no se puede liberar.` |
| `content-missing` | `the content of this version is not in this copy.` | `el contenido de esta versión no está en esta copia.` |
| `released-exists` | `"<name>" (<id>) is released; archive it in the same step or first.` | `«<name>» (<id>) está liberada; archívala en el mismo paso o antes.` |
| `released` | `a released version cannot be deleted; archive it first.` | `una versión liberada no se puede eliminar; archívala antes.` |
| `draft-not-saved` | `the current draft is not saved in any version; save it as one or say that it can be discarded.` | `el borrador actual no está guardado en ninguna versión; guárdalo como una o indica que se puede descartar.` |
| `unreadable-scenario` | `<file> could not be read and would be overwritten; fix or remove it by hand first.` | `<file> no se pudo leer y se sobrescribiría; corrígelo o quítalo antes a mano.` |
| `other-process` | `the two versions are of different processes.` | `las dos versiones son de procesos distintos.` |
| `limit` | `<n> versions at most <in this process/in this repository>.` | `<n> versiones como máximo <en este proceso/en este repositorio>.` |
| `frozen` | `this file belongs to a saved version of <repository>; open the repository instead.` | `este archivo es de una versión guardada de <repository>; abre el repositorio.` |

They are checked in this order, and a refusal writes nothing.

## 10. Limits, hostile input and cost

- **Write limits: 200 versions per process and 1,000 per repository.** A repository over them opens and
  saves; only creating is refused. The limits of an archive (RM-04 § 10.1) hold as for any entry.
- **Measured** on `synthetic-org-l-1` (200 processes, 70 flow nodes each), built engine, on a shared
  4-core Linux machine, **not the reference hardware** of RM-01 § 9.2, median of 5; the versions were
  added as kept entries, as a build of today sees them **(ran)**:

  | Versions | File | Open | Save |
  | --- | --- | --- | --- |
  | 0 | 2.6 MB | 0.10 s | 0.51 s |
  | 100 | 3.4 MB | 0.16 s | 0.63 s |
  | 1,000 | 9.9 MB | 0.36 s | 1.9 s |

  One version is 64 KB of text and about 7 KB in the archive. The digest of 200 models takes 8 ms, and
  looking for an id in their text 6 ms.
- **Targets, not measured**: comparing two versions of 70 nodes, reading included, in 200 ms; the list of
  1,000 versions on screen in 300 ms; `versionUses` with 1,000 versions in 1 s when 10 contain the id;
  no change over 10 ms in opening a repository without versions.
- **Memory.** Today a `.lila` is unpacked whole, so 1,000 versions of that size are 64 MB held by the
  main process or the tab. RM-04 § 5 says the same of attachments, and its remedy covers both.
- **Hostile input.** A path outside the version's folder is impossible: `files[].name` is one segment
  of a fixed grammar (§ 2.2) and only those names are read. Sizes, repeated entries and overlaps are
  RM-04 § 10.1's; symlinks are never followed (`keptOf`, read). Two scenarios that differ only in case
  exclude the card, and a copy to a folder refuses clashing names as today. The size in a card is never
  used to allocate. Comparing hostile text shows it as text; on screen and in HTML it is escaped as
  every name is.
- No spreadsheet is produced, so no formula can be injected by a name or a note.

## 11. CLI and MCP

All take the `.lila`; `--process` takes the slug, as everywhere. All answer with `--json`; those that write take `--dry-run`/`dryRun`.

| CLI `lila process version …` | MCP | |
| --- | --- | --- |
| `list <file> [--process slug] [--today date]` | `list_process_versions` | Cards, newest first, with `expired`, `bytes` and `today`. The CLI prints all; MCP 100 unless `limit`, with `total`. Integrity is `unchecked` unless `--check`/`check` |
| `show <file> <id> [--today date]` | `get_process_version` | One card with its integrity |
| `create <file> --name text [--process slug] [--note text]` | `create_process_version` | `{ id, bytes, packed, leftOut }`; with `dryRun`, the size before |
| `set <file> <id> [--name] [--note] [--state] [--released-on] [--valid-until date\|--clear-valid-until] [--archive-previous] [--today]` | `update_process_version` | § 4. The answer carries the state text of § 4.4 in `notice` |
| `delete <file> <id>` | `delete_process_version` | § 3.3 |
| `recover <file> <id> --as draft\|process [--save-draft-as name\|--discard-draft]` | `recover_process_version` | § 5 |
| `compare <file> <before> <after> [--visual] [--results] [--persons]` | `compare_process_versions` | § 6; `draft` names the working draft, so an id `draft` in a file must be written `version:draft`. `visual` items are only counted unless asked for. MCP returns 200 items unless `limit`, with `total` per change, and cuts a value over 2,000 characters, with `truncated: true`. With results, the rows of § 7 |

- `lila export doc`, `lila export diagram` and `lila process export-bpmn` gain `--version <id>`;
  `export_document`, `export_diagram` and `get_process_bpmn` gain `version`. With it, `--run`,
  `--scenario` and `--overlay` are refused as invalid use.
- `lila process delete` and `delete_process` gain `--delete-versions`/`deleteVersions`, and the answer
  `keptVersions` or `deletedVersions` (ids); `lila catalog usages` and `find_usages` gain
  `--versions`/`versions`; the delete of an object answers `versionUses` (a count). `lila project show`
  and `get_project` gain `versions` (a count) per process. **Each new member appears only when the
  project has a version**, so every answer without versions is byte for byte today's.
- **Persons.** `compare_process_versions` and its command follow the one rule of #993: in
  `references`, an id that a person has, or that starts with `person-`, and does not resolve to the
  type expected, reads "a person (name left out)" unless persons are asked for. Names, notes and
  documentation are printed as written. On screen it shows as written.
- What the MCP tools return reaches the agent's model provider, the text of old versions included.

## 12. References to a version

RM-01 § 3.3 reserves a `version` member. This is it:

```json
{ "process": "process-h1chk1n0a2b3", "version": "version-4k9w2m7q1z8c", "element": "Task_Verify" }
```

- `version` is the id of a card and always goes with `process`. `element` is optional. Without `version`
  the reference is to the working draft, as today.
- It **resolves** when a loaded card has that id and its `process` is that one. Otherwise it is
  unresolved: kept, shown with its id and "version not in this repository" / "la versión no está en este
  repositorio", and **never resolved to the working draft or to another version**. An element is looked
  for in the frozen model when it is needed.
- The state, the name and the digest are never copied into a reference.
- Deleting a version does not look for such references by itself; the contract that stores them
  (quality records, RM-10) adds their number to the confirmation and to the answer. It does not refuse
  the delete: what a record says about the past stays true.

## 13. Compatibility

| Container | 1.0.x | 2.0.0-alpha.3 and alpha.8 |
| --- | --- | --- |
| Version 3 `.lila` or folder with versions | Refused, `E-MANIFEST` **(ran)** | Opens with no message, saves and copies cards and frozen files byte for byte, in every direction **(ran)** |
| Version 2, with the files added by hand | `.lila`: opens, reports them, keeps them on a save in place and on a Save as that is given them **(ran)**. Folder: opens, leaves them alone **(ran)** | Opens and writes version 3 **(ran)** |

- **The repository version stays 3**: no build that reads version 3 corrupts a version by editing around
  it (RM-01 § 1.4).
- What an alpha does not know: it deletes a process or an object without saying that versions have it,
  and it writes documents without origin lines. Nothing is lost in either.
- **Byte-identical without versions**: every archive, folder, document, report, sheet and answer.
  **With versions**, all of them except the documents of § 8 and the members of § 11. `lila run`,
  `compare` and the `RunResult` never change.
- Two copies of the file edited apart: versions created in each have different ids and merge in git
  without conflict. Two releases, one in each copy, give `W-VERSION-LIBERADAS`.

## 14. Out of scope

- Several users, permissions, signatures, comments, notifications, portal, server; any proof of who
  approved.
- A history of changes of state; "valid from"; reminders before the date; archiving by itself.
- Versions of maps, of catalog objects, of attachments or of the whole repository; runs in a version;
  a frozen copy of the catalog names a version used.
- Merging two versions, or taking single changes from one.
- Exporting a comparison to Word, HTML or a spreadsheet; comparing two different processes.
- Reports and manual made from released versions; "Save a copy without versions" (§ 16, 7).
- Creating versions on a schedule, on save or on release; storing the results of a version (§ 7).

ADONIS 19.1 documents a release workflow with draft, review, release, archiving of the predecessor,
version history and optional validity, in its Enterprise edition
([research](research/ADONIS-CAPABILITIES.md)). Lila takes the states and the validity as labels, without
the workflow.

## 15. Promises the current code cannot keep

| Needed | Today | Size |
| --- | --- | --- |
| Cards as part of the document | Kept entries. Measurements show every place to touch: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, `projectWatcher.ts`, the app's dirty mark | M |
| Leaving out frozen files whose card was deleted (§ 3.3) | A writer writes back every kept entry | S |
| Reading one version's files from the app | The desktop's kept entries never leave the main process: one new IPC channel, which takes a version id and answers with the texts `files` names. The browser reads its byte store | S |
| A frozen file is not a project (§ 2.3) | It opens and is written (ran) | S |
| A read-only canvas of the current look | Only the phone viewer (`Visor.tsx`) | M |
| The comparison | Nothing compares models | L |
| A run matched by content | `isCurrentRun` compares revisions | S |

## 16. Owner decisions needed

Each is written with its recommended default, so nothing blocks. Only the first one cannot be changed
after the first release that writes these files.

1. **Versions live under `records/process-version/`** (§ 2.1). The alternative places are lost by
   folder copies in every 2.0 alpha.
2. **One released version per process; releasing another archives the previous one, after saying so**
   (§ 4.2). The alternative lets several be released and no output can say which one to follow.
3. **"Valid until" is optional and only warns** (§ 4.3). The alternative archives by itself.
4. **Deleting a process keeps its versions** (§ 3.4). The alternative deletes them with it.
5. **A version keeps ids, not the names of the catalog on that day** (§ 3.2), as #918 says it holds only
   the diagram and its scenarios; the document says so. The alternative freezes the names too and adds
   personal data and size.
6. **Workbooks and CSV files carry no origin line** (§ 8). The alternative changes sheets that other
   tools read.
7. **There is no "Save a copy without versions"** (§ 14). Versions travel with every copy and the
   screen that creates them says so; whoever wants to share without them deletes them in a copy.
8. **Recovering offers first to save the present draft as a version** (§ 5), and never does it alone.

## 17. Delivery slices

| # | Slice | Touches | Depends on | Accepted when |
| --- | --- | --- | --- | --- |
| 1 | Cards and frozen files: read, write, delete, digests, diagnostics | Engine | — | Every row of § 3.5 the engine has, in archive and folder, compares each entry byte for byte; every row of § 2.4; a card and a scenario named `constructor`; CR LF copies are `ok`; an archive without versions is identical |
| 2 | Create, update, delete, recover; process and object delete; `versionUses` | Engine | 1 | Every cell of § 4.2; each reason of § 9; `packed` equals the growth of the archive; recovery over an unsaved draft is refused; the day of `validUntil` and the next one |
| 3 | `compareModels`, `compareVersions` | Engine | 1 | One fixture per row of § 6.3 and § 6.4 and per "not a change"; same output twice and with elements reordered; the two hostile files of § 6.6; unreadable and incomplete sides |
| 4 | `versionRuns` and results by version | Engine | 3 | A run stored by the app and one by the CLI match; another seed does not; a scenario deleted and created again does not |
| 5 | Origin lines; document, diagram and `.bpmn` of a version | Engine | 2 | Each row of § 8 in both languages, Word and HTML, with an injected date; bytes identical without versions |
| 6 | CLI and MCP | Engine, `packages/mcp` | 2, 3, 4, 5 | Each row of § 11; persons sweep of `compare`; answers identical without versions |
| 7 | The app's plumbing: reading a version, watcher, recovery, reload | `apps/web/src/store/`, `apps/desktop/src/` | 1 | A version not saved yet survives a reload and a restored recovery copy; Save as in the four directions |
| 8 | List of versions, create, states, notices, read-only view | New views, `strings.*`, `app.css` | 2, 7 | Sizes before and after; the texts of § 4.4; expired with a fixed clock; nothing editable |
| 9 | Recover and delete; deleting a process with versions | The same | 8 | The three buttons; the draft comes back from its version |
| 10 | Comparison: list and marks on the diagram | The same | 3, 8 | § 6.7, keyboard included; not by colour alone |
| 11 | Results by version | `CompareView.tsx`, `strings.*` | 4, 10 | § 7, `no-run` included |
| 12 | Documents of a version from the app | `strings.*` | 5, 8 | The app and the CLI give the same document for the same date |

1 to 6 need no web work; 3 can go beside 2. 7 to 12 edit shared files and go one after another. Views
are components that the current interface and the new one (#915) can both mount.

The old issues: #89 is slices 1, 2, 8 and 9; #90 is 3, 4, 10 and 11; #91 is its local part, in 2, 5, 8
and 12. Its comments, search and approval are out (§ 14).
