# Versions of a process (RM-09): snapshots, states, recovery and comparison

> Read this in: [Español](es/VERSIONS.md).

**Status:** proposed on 2026-12-22 (ADR-042); the contract for the versions epic (#918, session 16). Nothing
in this document is implemented unless it says "today". It builds on [the repository
contract](REPOSITORY_CONTRACT.md) (RM-01) and [attachments](ATTACHMENTS.md) (RM-04, kept entries), and
amends ADR-029.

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
| `processName` | string | yes | The name of the process when it was frozen, as it was; may be empty. Shown only when the process is gone (§ 3.4). |
| `name` | string | yes | What the person calls it: `1.0`, `Before the audit`. Written trimmed. Not empty after trimming, at most 120 characters (code points, here and in `note`), no control character. Not unique, not a key; the app says when another version of the process has it. |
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
- **A writer never writes a card that § 2.4 would exclude.** Each operation of § 3 and § 4 checks the card it
  is about to write with the rules of the reader, and refuses (`invalid`, with the field) instead.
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
  a `lila-project.json` inside and rewrites its model **(ran)**. The refusal covers that folder and its
  `model.bpmn` opened as a loose file in the app, known by its path; a browser that gives no path cannot tell.
  Commands that only read a `.bpmn` (`lila validate`, `lila run`, `lila export diagram`) still take it.

### 2.4 Reading

Only `records/process-version/<name>.json`, one level deep, is a card. A repository never fails to open
because of a version. A card with anything invalid is excluded, explained in `problems` and kept byte
for byte, as `<detail> Not loaded; kept as is.`, with the first detail that applies:

| Order | Situation | `<detail>` |
| --- | --- | --- |
| 1 | Not JSON, or not an object | The parser's message, or `the content is not a JSON object.` |
| 2 | The file name is not an id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| 3 | Another `formatVersion` | `"formatVersion" <n> is not understood by this version.` |
| 4 | A field that breaks § 2.2, in the order of its table | `"<field>" is not valid.`; anything wrong inside `files` is reported as `files` |

While it is excluded, its frozen files are kept without a line, and every operation on that id is
refused (`unreadable-card`). Frozen files whose card does not exist give one line per folder,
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
(`versionContents`, § 9) until the first save that writes it; then they are dropped from there. So a version
that was never saved survives the desktop's recovery copy with no new mechanism. A browser has no recovery
copy: a reload opens the last document saved there, so a version created since then is lost with every other
unsaved change, and the browser asks before leaving the page **(ran** with a change of today's app**)**.
When `recovery.lila` is restored, the frozen files it holds go back to `versionContents`, and the others are
read from the source. A deletion not saved yet does not survive: a card the source has and the recovery copy
lacks is loaded again, because nothing tells it from one that another program added. The confirmation says
so (§ 4.4).

## 3. Operations

They change the open project and reach the file with the next save. None enters the undo history: undoing
an edit never adds, changes or removes a version.

### 3.1 Create

`createVersion` freezes the working draft of one process, unsaved edits included, with the state
`draft`. Order of checks: the process exists; the card is valid; the scenario names can be frozen; something
changed; the limits of § 10.

- **Scenario names.** Today a `.lila` with `Base.scenario.json` and `base.scenario.json` in one process
  opens with no problem, and so does one whose process has a blank name **(ran)**. The blank name is frozen
  as it is. Two names equal under `folderNameKey`, or one a folder cannot hold (RM-04 § 9.1), refuse the
  creation (`scenario-name`): the person renames one first.
- **Nothing changed**: refused (`no-changes`) when the files have the digests of the newest version of that
  process **and the content of that version, read now, is `ok`**. A `missing` or `changed` one does not hold
  the draft, whatever its card says, so the version is created. Newest is the latest `createdAt`; a tie goes
  to the largest id in code units.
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

`lila:versionTag` stays what it is, a text inside the BPMN for other tools ([BPMN
extension](BPMN_EXTENSION.md) § 3). Creating a version **never writes the BPMN**. The app offers as name the
tag when it has one that no version of the process uses, and otherwise `Version <n>` (`Versión <n>`), `n`
being one more than the versions the process has. The CLI and the MCP server require a name. A changed tag
is a change like any other in § 6.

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
| KPI values, runs, maps | Not part of a version. Maps, and the relations they draw (RM-07), show the working draft |

### 3.3 Delete

- A version is deleted by an explicit command with confirmation: the card and the files `files` names.
  Any state except **`released`**, which is refused (`released`): archive it first.
- It cannot be undone. Until the next save the file still has it, and a restored recovery copy brings it back
  (§ 2.5). The confirmation says both (§ 4.4).
- **How a writer knows.** A frozen file is left out of a save in place when its card was read **or written**
  in this session and is no longer in the document; in a folder it is deleted from disk. A browser drops
  them from its byte store with the save that writes the deletion, not before: a reload without saving
  brings the card back, and its files must still be there. Files whose card this session never read or wrote
  are always kept. A deleted version is not carried by a copy.

### 3.4 What happens to versions when something else changes

| Operation | Versions |
| --- | --- |
| Rename the process, or edit it | Nothing. The list shows the process's current name |
| **Delete the process** | **They stay.** The confirmation says how many, and offers to delete them too, released ones included. When a map shows the process, the refusal of RM-02 § 7.3 comes first and deletes no version. Left alone, they are listed under "Versions of deleted processes" with `processName`, and can be recovered as a new process (§ 5) |
| Import a process or a repository into another | They do not come; the import says so |
| Duplicate a process | No command does it today (read). One that comes later does not copy them |
| Copy the repository | They go with it, whole |
| **Delete a catalog object** that only versions use | Not refused. Uses in the working drafts and on maps ([RM-07](MAP_KINDS.md) § 10.3) refuse it as always. The confirmation and the answer say in how many versions it appears, and which could not be read; it shows there as unresolved |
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
| Browser reload | From the mirror, which holds the last saved document | From the byte store; what it could not keep: `missing` |

What exists today, for these entries as kept entries: saving in place, and the four directions of Save as
through the engine **(ran on alpha.8)**; the browser and recovery paths **(read)**. `lila project copy` and
"Save a copy without attached files" are planned (RM-04 § 9).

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

| From | To |
| --- | --- |
| `draft` | `in-review`, `released`, `archived` |
| `in-review` | `draft`, `released`, `archived` |
| `released` | `archived` |
| `archived` | `draft` |

Any other is refused (`transition`), the state it already has included.

- **To `released`**: the integrity must be `ok` (otherwise `content-changed` or `content-missing`).
- **One released version per process.** Releasing another is refused (`released-exists`) unless the
  caller says `archivePrevious`; then the previous one is archived in the same operation. In the app,
  the confirmation names it. A file with two (a merge) is read: `W-VERSION-LIBERADAS`, and no output
  picks one. With several, `archivePrevious` archives them all.
- No history of changes of state is kept.

**The dates.** One table; a date given where it is not accepted is refused (`invalid`, with the field):

| State after the operation | `releasedOn` | `validUntil` | Printed (§ 8) and shown |
| --- | --- | --- | --- |
| `draft`, `in-review` | Not accepted. A transition here removes it | Not accepted. A transition here removes it | Neither |
| `released`, by a transition | The one given, or today; an old one in the card is replaced | The one given, or none; an old one is removed | Both |
| `released`, already there | May be moved, not removed | May be set, moved or removed | Both |
| `archived` | Not accepted. Kept from `released`, removed from another state | The same | `releasedOn` only |

`releasedOn` is never after today, and `validUntil` never before `releasedOn`, checked on what results:
moving one past the other is refused with the field that was given (`validUntil` when both were). A card
edited by hand can hold other combinations: it loads, keeps them, and prints what the table prints for its
state.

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
| List of versions | `Versions live in this file. Two copies edited apart are not brought together on their own.` | `Las versiones viven en este archivo. Dos copias editadas por separado no se juntan solas.` |
| Before creating | `It will add <bytes> to the project (<packed> in a .lila). Every copy of the file will carry what the process says now, even if you delete it later.` | `Agregará <bytes> al proyecto (<packed> en un .lila). Cada copia del archivo llevará lo que el proceso dice ahora, aunque después lo borres.` |
| After creating | `Version "<name>" created: <bytes> (<packed> in a .lila). Save the project to keep it.` | `Versión «<name>» creada: <bytes> (<packed> en un .lila). Guarda el proyecto para conservarla.` |
| Expired | `Expired: it was valid until <date>.` | `Vencida: fue válida hasta el <date>.` |
| `changed` | `The content changed after the version was created.` | `El contenido cambió después de crear la versión.` |
| `missing` | `The content of this version is not in this copy.` | `El contenido de esta versión no está en esta copia.` |
| Confirming a deletion | `This cannot be undone. The version leaves the file when you save; until then, restoring a recovery copy brings it back.` | `Esto no se puede deshacer. La versión sale del archivo cuando guardas; hasta entonces, restaurar una copia de recuperación la trae de vuelta.` |
| Opened in a version | `The names of roles, systems and documents are today's.` | `Los nombres de roles, sistemas y documentos son los de hoy.` |

The CLI and the MCP server write as they go, so they leave out the last sentence of "After creating" and of
"Confirming a deletion".

## 5. Recovery

`recoverVersion` copies the frozen model and scenarios to a working draft. The version does not change.
There are two destinations, and the caller always says which.

**As the working draft of its process** (`as: 'draft'`; the app's default):

1. **The draft is saved already** only when some version of that process has its digests **and the frozen
   files of that version, read now, are `ok`** (from the kept entries or from `versionContents`). A card
   alone never counts: a `missing` or `changed` version no longer holds the draft. Nor does any version
   hold a draft whose model has U+FFFD or with a scenario that is not UTF-8. Then nothing is asked,
   and both options of step 2 do nothing.
2. Otherwise the caller must say one of: `saveDraftAs: <name>`, which first creates a version as § 3.1
   says; or `discardDraft: true`. With neither, it is refused (`draft-not-saved`) and nothing changes.
   When that version cannot be created, the refusal of § 3.1 is the answer and nothing is recovered.
   The app asks with three buttons: **Save the current draft as a version and recover** (first, with the
   name filled in), **Recover without saving it**, **Cancel**.
3. The model text is the version's, byte for byte, and its revision goes up by one. The scenarios are
   exactly those of the version, with the same entry names; the revision of each is one more than the
   largest among the working entry of that name and the stored runs that name it, or 1 without either. Scenarios
   the version lacks are gone from the working draft.
4. The process keeps its id, slug, name, place and runs. The runs show as of an earlier model.
5. If a scenario of the process could not be read and the version has one whose name is equal under
   `folderNameKey`, it is refused (`unreadable-scenario`): writing it would lose the file somebody has to
   fix.

**As a new process** (`as: 'process'`; the only one when the process was deleted): a new process id, a free
slug, the name `<processName> (<version name>)`, or the version name alone when `processName` is blank,
revisions at 1, no runs. BPMN ids are not touched (RM-01 § 3.5). So both processes declare the same
`bpmn:process` id, and a call to it becomes ambiguous (RM-01 § 3.2); the app says so before.

- Both are one operation, all or nothing. The canvas opens the recovered model as if it were opened
  from the file, so its undo history starts empty; the way back is the version of step 2.
- A `changed` version can be recovered, with its notice; a `missing` one cannot (`content-missing`).
- Map nodes that showed a deleted process stay placeholders: the new process has another id, and nothing
  links them again by itself. A recovery as the working draft changes no map.
- References to objects deleted since stay and show as unresolved. Nothing is created.

## 6. Comparison

### 6.1 The sides

Two sides of **the same process**: two versions, or a version and the working draft. Otherwise it is
refused (`other-process`). They are called *before* and *after*. By default *before* is the older by
`createdAt` and the working draft is always *after*; the caller may swap them.

- **A side that cannot be read** goes in `unreadable`, with its `side` and a `reason`, and there are
  **no lists**: not "everything was removed". The reasons are the table below.
- **A side read with losses** (a repeated or reserved id, an unknown type of a known namespace) is
  compared, and `incomplete` lists for that side what the reader left out. The reader drops the second
  element with a repeated id with only a warning **(ran)**; without this the comparison would say "no
  changes".
- **Ids are those of the file.** The reader drops an element whose id is not an XML name (`"1 S"`), so
  the text goes through the engine's `sanitizeXmlIds` first, as in `parseBpmn`, and every value equal to a
  rewritten id is turned back by the map it returns, before anything is compared **(ran)**.

| `reason` | When | English | Spanish |
| --- | --- | --- | --- |
| `content-missing` | The integrity of the version is `missing` | `the content of this version is not in this copy.` | `el contenido de esta versión no está en esta copia.` |
| `not-xml` | The reader rejects the text: it is not XML, or it is cut short, which the reader does not tell apart | `the diagram is not XML, or is cut short.` | `el diagrama no es XML, o está cortado.` |
| `no-definitions` | It is XML, and its first element is not `bpmn:definitions` | `the file is XML but not a BPMN diagram.` | `el archivo es XML pero no un diagrama BPMN.` |
| `too-deep` | A content value (§ 6.3) has more than 200 elements one inside another, itself included | `the diagram has content nested more than 200 levels deep.` | `el diagrama tiene contenido anidado a más de 200 niveles.` |

They are checked in this order. The answer carries the code; the app and the CLI write the text after the
name of the side. `content-missing` is the same code and text as in § 9.

### 6.2 The items

An **item** is an element with an `id` that is one of: a root element directly under `bpmn:definitions`
(process, collaboration, message, error, data store…), a `bpmn:FlowElement`, a `bpmn:Artifact`, a
`bpmn:Participant`, a `bpmn:MessageFlow` or a `bpmn:Lane`; and that is directly under `bpmn:definitions`,
under another item, or under a lane set of an item. The key is the id, exact. A changed id is one removed
and one added.

Everything else is **content of the nearest item above it**: event definitions, loop markers, conditions,
lane sets, extension elements. Two rules settle what is inside content:

- **Content is whole.** An element of those types **without an `id`** (legal in BPMN) is content, and so is
  all it holds: what is inside it is never an item, even with an id. The same goes for what is inside an
  extension element.
- **The exception is the lane set of an item.** Its lanes with an `id` are items, with rows of their own,
  and are not written in the lane set; its lanes without one are.

The `id` of content is not compared, because tools regenerate it.

`bpmn:definitions` is not an item. What changes on it (documentation, extensions, a root element without
`id`, and the order of the processes) goes in `file`, with the fields of § 6.3. Its `id`, namespaces, exporter,
`targetNamespace` and language attributes are not compared.

| Change of an item | When |
| --- | --- |
| `added` | Only in *after* |
| `removed` | Only in *before* |
| `changed` | In both, with at least one field of § 6.3 different |
| `visual` | In both, no field of § 6.3 different, at least one aspect of § 6.4 different |

A `changed` item also lists its visual aspects. The children of a removed sub-process are listed one
by one, each with its `parent`.

### 6.3 Semantic fields

Each side of an item becomes a list of entries `(field, path) → value`. An entry whose JSON text differs, or
that only one side has, is one difference. `path` is present only where the table gives one; a side without
the entry has no `before` or no `after`. This table is the whole rule:

| `field` | `path` | Value (JSON) |
| --- | --- | --- |
| `type` | | The BPMN type, a string |
| `name` | | A string; an empty name is no entry |
| `documentation` | | An array, in file order, one per element: its text, or its content value when it has more than the text |
| `parent` | | The id of the item that contains it; a lane set in between does not count |
| `lane` | | An array: the ids of the innermost lanes that list it, sorted. Only lanes that are items count |
| `source`, `target` | | The id written in `sourceRef`, `targetRef` of a flow or association |
| `references` | | An array without repeats, sorted: `"<relation> <id>"`, with the relation of RM-01 § 4 (`"responsibility:R role-1"`) |
| `attributes` | The definition id | An array: the values of the `lila:attributeValue` with that `ref`, in file order |
| `properties` | The name of the BPMN property (`eventDefinitions`, `loopCharacteristics`, `calledElement`), or the type of a `lila:` element (`lila:VersionTag`, `lila:AttributeDefinition`) | Everything else that BPMN or Lila defines: a content value, or an array of them where BPMN allows several. A `lila:` element always gives an array |
| `order` | `boundaryEvents`, `outgoing`, `startEvents`; `processes` in `file` | An array of ids, below |
| `extensions` | The `$name` of a foreign element, or the key of a foreign attribute, both below | An array of content values in file order; the attribute's text |

**Content value.**

- **A string, number or boolean** is itself, as the reader types it. **A reference** is the id written,
  resolved or not. **What BPMN lets repeat** is an array in file order, whatever its length; the rest is one
  value.
- **An element that BPMN or Lila defines** is an object: `$type`, its type as read; one key per attribute,
  reference or child element present, under the name of its property (`timeDuration`, `lanes`);
  `extensionElements`, the array of its children; and its foreign attributes.
- **An element of any other namespace** is an object: `$name`, which is `{<IRI>}<name>`; its attributes;
  `$body`, its text, when it is not only white space; and `$children`, an array.
- **A foreign attribute**, and any attribute of an element of another namespace, has the key
  `@{<IRI>}<name>` when it is written with a prefix and `@<name>` when it is not. Its value is its text.
- `<IRI>` is that of the namespace in scope where it is written, empty when there is none; never a prefix,
  nor one the reader made up for a default namespace (`ns0`). The keys of every object are in code unit
  order.
- **Left out**: `id`, except in a `lila:AttributeDefinition`, where it is the key; `bpmn:incoming` and
  `bpmn:outgoing`; namespace declarations; a list with nothing in it; and an attribute equal to its default.
  An element with nothing else in it is still written, as `{ "$type": … }`: that is how a loop marker added,
  or an empty timer changed for an empty signal, is a difference.
- **An attribute equal to its default** is left out of `properties` too. The defaults are those that the
  engine's reader declares (`bpmn.json` of bpmn-moddle) and these, which it does not declare. A subtype
  takes those of its type:

| Type | Attribute and default |
| --- | --- |
| `bpmn:Process` | `isExecutable` false, `isClosed` false, `processType` `None` |
| `bpmn:Collaboration` | `isClosed` false |
| `bpmn:Association` | `associationDirection` `None` |
| `bpmn:ItemDefinition` | `itemKind` `Information` |
| `bpmn:Transaction` | `method` `##Compensate` |
| `bpmn:ServiceTask`, `bpmn:SendTask`, `bpmn:ReceiveTask` | `implementation` `##WebService` |
| `bpmn:UserTask`, `bpmn:BusinessRuleTask`, `bpmn:GlobalUserTask`, `bpmn:GlobalBusinessRuleTask` | `implementation` `##unspecified` |

All but `isExecutable`, for which BPMN states none, are the ones of the BPMN 2.0 schema **(ran**, the two lists
compared**)**.

**Lane sets, in full.** The process `P` had only the task `T`, and gains this **(ran)**:

```xml
<bpmn:laneSet id="LS" name="Areas">
  <bpmn:lane id="L" name="Front desk"><bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane>
  <bpmn:lane name="Spare" />
</bpmn:laneSet>
```

The `items` of the answer are exactly:

```json
[
  { "id": "L", "change": "added", "type": "bpmn:Lane", "name": "Front desk", "parent": "P", "fields": [], "visual": [] },
  { "id": "P", "change": "changed", "type": "bpmn:Process", "fields": [
    { "field": "properties", "path": "laneSets", "after": [
      { "$type": "bpmn:LaneSet", "lanes": [ { "$type": "bpmn:Lane", "name": "Spare" } ], "name": "Areas" } ] } ], "visual": [] },
  { "id": "T", "change": "changed", "type": "bpmn:Task", "parent": "P", "fields": [
    { "field": "lane", "after": ["L"] } ], "visual": [] }
]
```

- Without the name and the spare lane, `after` is `[{ "$type": "bpmn:LaneSet" }]`: a lane set always gives
  an entry.
- An empty `bpmn:childLaneSet` added to `L` gives, on `L`, `{ "field": "properties", "path": "childLaneSet",
  "after": { "$type": "bpmn:LaneSet" } }`: an object, because a lane has one at most.
- Renaming `L` changes `L` and not `P`; moving `T` to another lane with an id changes `T` (`lane`) and not `P`.
- A lane without an id keeps its `flowNodeRef`, an array of ids, since no `lane` can name it: moving `T`
  between two of those changes `P`.

**Pairing.** Lists are never paired element by element: a list is one value, reported whole on both sides.
There are no indexes in a path, and adding one in front does not change the entries after it.

**Order.** Inside a list of content it counts, and shows as a change of that entry. Of the elements that are
items, the file order counts only where the simulator uses it, compared over the ids that both sides have:

| `path` of `order` | On | Order of | Why |
| --- | --- | --- | --- |
| `outgoing` | The source of the flows | Its `bpmn:sequenceFlow` elements, **not** its `bpmn:outgoing` children | R-XOR-7, R-TOK-3, and ties of an event-based gateway |
| `boundaryEvents` | The host | The boundary events attached to it | The draw among errors, and ties between timers |
| `startEvents` | The process or sub-process | Its start events | The queue when they arrive at the same instant |
| `processes` | `file` | The processes, under `bpmn:definitions` | R-DURA-5: the first one is simulated on a tie |

Each of the first three gave another result with the same seed, and the fourth another simulated process, when
swapped **(ran)**. Any other reordering of items gives no difference; 30 random ones on each of six models, with
those orders kept, gave no difference and the same results **(ran)**.

- `bpmn:incoming`, `bpmn:outgoing` and the `flowNodeRef` of a lane that is an item are not compared as such:
  the flow and the `lane` of the element say it.
- An element moved to another lane is `changed` (`lane`) **(ran)**; moved inside its lane, `visual`.
- The restaurant example written again by the engine's BPMN library gives no difference, though its text is
  another **(ran)**.

### 6.4 Visual aspects

From the `BPMNShape` and `BPMNEdge` elements that name the item, in file order over every diagram, paired by
position; numbers are compared as numbers. `visual` lists the aspects that differ, in this order, without
values.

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
count, and a list is one value. A key that only one side has gives its own pointer, not those under it.

**A scenario that exists on a side and could not be read** is `unreadable`, with the `sides` where that
happens, whatever the other side has: never `added`, `removed` or left out. In a version it is a file that
is no longer a JSON object (content changed by hand); in the working draft, a scenario file of the process
that opening the project left out and explained in `problems`. The screen says "could not be read" / "no se
pudo leer".

**A scenario is not a version**: AS-IS and TO-BE are compared by the existing scenario comparison, and no
screen mixes the two.

### 6.6 The answer, its order and its cost

- `items` are listed `added`, `removed`, `changed`, `visual`, and inside each group in the order of the
  file: of *after*, and of *before* for the removed ones. Fields follow the order of § 6.3, and paths
  code unit order. The result depends only on the two texts.
- It must be linear in the size of the two files, and must not recurse by nesting depth. The prototype that
  gave the example below, over the built reader, took 51 ms on a 70-node process, 0.7 s on 20,000 tasks and
  finished on 5,000 nested sub-processes **(ran)**. Nothing is cut by the engine; the CLI and the MCP server
  follow § 11.

**The complete JSON**, the same in `compareVersions`, `--json` and MCP. Members in this order; those marked
`?` are left out when there is nothing to say:

| Member | Content |
| --- | --- |
| `process` | The process id |
| `before`, `after` | `{ version, name, state, integrity }` or `{ "draft": true }` |
| `unreadable?` | `[{ side, reason }]`, `side` being `before` or `after`, `reason` a code of § 6.1. With it, none of the members below |
| `incomplete?` | `[{ side, lost }]`, `lost` being the reader's messages as they are, not translated |
| `file` | The differences on `bpmn:definitions`: `[{ field, path?, before?, after? }]` |
| `totals` | `{ added, removed, changed, visual }`: how many items of each, always counting all |
| `items` | `[{ id, change, type, name?, parent?, fields, visual }]`; `type`, `name` and `parent` are those of *after*, or of *before* for a removed one |
| `scenarios` | `[{ name, change, paths?, sides? }]`, by name; `change` is `added`, `removed`, `changed` or `unreadable` (§ 6.5); `paths` with `changed`, `sides` with `unreadable` |
| `results?` | Only when asked for: `[{ scenario, before, after, comparison? }]`, one per scenario on both sides, by name: the id of the run of each side, or `null` when it has none; `comparison` is what `compare()` returns, with both |

Example **(ran** for `file`, `totals` and `items`; the rest is by hand**)**. *Before*, inside `<bpmn:process
id="P">`:

```xml
<bpmn:startEvent id="S" />
<bpmn:task id="Check" name="Check in"><bpmn:extensionElements><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:task>
<bpmn:task id="Pay" name="Pay" />
<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" />
<bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="Pay" />
```

*After*:

```xml
<bpmn:startEvent id="S"><bpmn:timerEventDefinition id="x9"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:startEvent>
<bpmn:userTask id="Check" name="Check in"><bpmn:documentation>Ask for the booking.</bpmn:documentation>
  <bpmn:extensionElements><lila:systemRef ref="system-2" /><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:userTask>
<bpmn:endEvent id="E" name="Done" />
<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" />
<bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="E" />
```

```json
{
  "process": "process-h1chk1n0a2b3",
  "before": { "version": "version-4k9w2m7q1z8c", "name": "1.0", "state": "released", "integrity": "ok" },
  "after": { "draft": true },
  "file": [],
  "totals": { "added": 1, "removed": 1, "changed": 3, "visual": 0 },
  "items": [
    { "id": "E", "change": "added", "type": "bpmn:EndEvent", "name": "Done", "parent": "P", "fields": [], "visual": [] },
    { "id": "Pay", "change": "removed", "type": "bpmn:Task", "name": "Pay", "parent": "P", "fields": [], "visual": [] },
    { "id": "S", "change": "changed", "type": "bpmn:StartEvent", "parent": "P", "fields": [
      { "field": "properties", "path": "eventDefinitions", "after": [
        { "$type": "bpmn:TimerEventDefinition", "timeDuration": { "$type": "bpmn:Expression", "body": "PT1H" } } ] } ], "visual": [] },
    { "id": "Check", "change": "changed", "type": "bpmn:UserTask", "name": "Check in", "parent": "P", "fields": [
      { "field": "type", "before": "bpmn:Task", "after": "bpmn:UserTask" },
      { "field": "documentation", "after": ["Ask for the booking."] },
      { "field": "references", "before": ["systemRef system-1"], "after": ["systemRef system-1", "systemRef system-2"] } ], "visual": [] },
    { "id": "F2", "change": "changed", "type": "bpmn:SequenceFlow", "parent": "P", "fields": [
      { "field": "target", "before": "Pay", "after": "E" } ], "visual": [] }
  ],
  "scenarios": [ { "name": "as-is.scenario.json", "change": "changed", "paths": ["/elements/Check/processingTime/value"] } ],
  "results": [ { "scenario": "as-is.scenario.json", "before": "5d0c6a1e-7f0b-4b53-9c57-0d4a7f3f2b11", "after": null } ]
}
```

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

1. **the engine simulates the same thing in both.** `parseBpmn` reads its `inputs.xml` and the version's
   model, each with all the scenarios of the version, and the JSON texts of the two `ProcessIR`, leaving
   `source` out, are equal. That is the exact input of `simulate`, orders of § 6.3 included. And the keys of
   `result.elements` are the ids of its nodes, so that a run of another process of the same file does not
   count;
2. **it ran the same scenario.** The JSON text of its `inputs.scenario` equals the one of the version's
   scenario of the same entry name after resolving `extends` inside the version and applying the schema, as
   the writers of a run do, leaving `model` out.

When any of these cannot be read or resolved, the run is not of that version. A doubt is never a match:
the person can simulate the version again. § 6 is not used here.

On the restaurant example a run matches its own model, the same model with another exporter and layout of
the text (what the app stores can differ so) and with a shape moved; it does not with two flows of a gateway
swapped, nor does a run with another seed or number of replications **(ran)**. Revisions are not used: they
start again for a scenario deleted and created with the same name.

- Candidates are the runs of that process. With several, `lastSavedRun` chooses. For the working draft,
  the current runs, as Results does today.
- Per scenario entry name present on both sides, the two results go to the existing `compare()`, *before*
  as base, and are shown by the existing comparison view, apart from § 6. `compare()` does not change.
- A side without a run is `null` in `results` (§ 6.6), and "No saved run" / "Sin corrida guardada" on
  screen, never a zero. The app offers to simulate that version: it runs the frozen files as they are, and
  that result lives in the session and is **not stored**.
- The runs of a deleted process are gone with it, so its versions have none.

## 8. Documents and reports

The **origin lines** are paragraphs placed right after "Generated by Lila Modeler …", in this order:

| Output | When | Lines (EN) | Lines (ES) |
| --- | --- | --- | --- |
| Process document of a version, Word and HTML | Always | `Saved version "<name>". State: <state>. Created on <date> (UTC).`; the dates that § 4.2 prints for its state, when the card has them: `Released on <date>.`, and `Valid until <date>.` or the "expired" text; the "changed" text if it applies; the "names … are today's" text; the state text | `Versión guardada «<name>». Estado: <state>. Creada el <date> (UTC).`; `Liberada el <date>.`; `Válida hasta el <date>.`; and those of § 4.4 |
| Process document of the working draft | The process has a version | `Working draft, not a saved version.`; and, with exactly one released, `Released version: "<name>".` plus its validity line | `Borrador de trabajo, no una versión guardada.`; `Versión liberada: «<name>».` |
| Chapter of a process in the repository manual (#914) | The same | The same, at the start of the chapter | The same |
| Role report, risk and control report, cover of the manual | The repository has a version | `Made from the working drafts, not from saved versions.` | `Hecho con los borradores de trabajo, no con versiones guardadas.` |

- `<date>` of creation is the first ten characters of `createdAt`; the others are the stored dates.
  `<state>` is the label of § 4.1. The day used for "expired" is the document's own date.
- "Version 1.3.0", which today's document prints for `lila:versionTag`, stays where it is and as it is.
- The document of a version has no results and says so with today's note. Reports are always made from
  the working drafts; making them from released versions is out.
- **Unchanged, byte for byte, with or without versions**: diagrams and maps (SVG, PNG, PDF), result
  workbooks and CSV, RACI, SIPOC, impact and catalog sheets, risk workbook. They are data, and have no line
  to carry it.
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
function createVersion(document, read, process, fields: { name: string; note?: string; createdAt: string }): Promise<{ document; id; bytes; packed; leftOut: string[] }>;
function updateVersion(document, read, id, change: { name?; note?: string | null; state?; releasedOn?; validUntil?: string | null;
  archivePrevious?: boolean; today: string }): Promise<{ document; archived: string[] }>;
function deleteVersion(document, id): ProjectDocument;
function recoverVersion(document, read, id, options: { as: 'draft' | 'process'; saveDraftAs?: string; discardDraft?: boolean; createdAt: string }): Promise<{ document; process: string; savedAs?: string }>;
function versionUses(document, read, object: { type: string; id: string }): Promise<{ uses: { version: string; process: string; element: string; relation: string }[]; unreadable: string[] }>; // unreadable: the versions whose content could not be read

type Json = string | number | boolean | readonly Json[] | { readonly [key: string]: Json };
interface Difference { field: string; path?: string; before?: Json; after?: Json }                       // § 6.3
interface ItemChange { id: string; change: 'added' | 'removed' | 'changed' | 'visual'; type: string; name?: string; parent?: string; fields: Difference[]; visual: string[] }
type Side = 'before' | 'after';
type ModelComparison = { unreadable: { side: Side; reason: 'content-missing' | 'not-xml' | 'no-definitions' | 'too-deep' }[] }
  | { incomplete?: { side: Side; lost: string[] }[]; file: Difference[]; totals: Record<ItemChange['change'], number>; items: ItemChange[] };
function compareModels(before: string, after: string): Promise<ModelComparison>;
function compareVersions(document, read, before: string | null, after: string | null, options?: { results?: boolean }): Promise<VersionComparison>; // null: the working draft; the JSON of § 6.6
function versionRuns(document, read, id): Promise<Record<string, StoredRun | null>>;  // § 7, by scenario entry name
```

Object literals keyed by a scenario name or an id stand for the shape; implementations use `Map` or
objects without a prototype. SHA-256 is `crypto.subtle` in the browser and in Node, so these functions
are asynchronous. `formatVersionOf` answers 3 for a document with a version.

Refusals: engine code `LILA-VERSION`, shown as **`E-VERSION`**, with a stable `reason`:

| Reason | English | Spanish |
| --- | --- | --- |
| `no-version` | `there is no version <id>.` | `no hay ninguna versión <id>.` |
| `unreadable-card` | `the version file <file> could not be read; fix it by hand first.` | `el archivo de versión <file> no se pudo leer; corrígelo antes a mano.` |
| `no-process` | `there is no process <id> in the project.` | `no hay ningún proceso <id> en el proyecto.` |
| `invalid` | `"<field>" is not valid.` | `«<field>» no es válido.` |
| `scenario-name` | `the scenario "<name>" cannot be saved in a version: <its name is too long for a folder/it is equal to "<other>" on many systems>. Rename it first.` | `el escenario «<name>» no se puede guardar en una versión: <su nombre es demasiado largo para una carpeta/es igual a «<other>» en muchos sistemas>. Cámbiale el nombre antes.` |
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
  saves; only creating is refused. The limits of an archive (RM-04 § 10.1) hold as for any entry; creating
  does not check them, so a file at its limit is refused at the save, with nothing written.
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

All take the `.lila`; the exports below also take the project folder where they do without a version (#745).
`--process` takes the slug, as everywhere. All answer with `--json`; those that write take `--dry-run`/`dryRun`.

| CLI `lila process version …` | MCP | |
| --- | --- | --- |
| `list <file> [--process slug] [--today date]` | `list_process_versions` | Cards, newest first, with `expired`, `bytes` and `today`. The CLI prints all; MCP 100 unless `limit`, with `total`. Integrity is `unchecked` unless `--check`/`check` |
| `show <file> <id> [--today date]` | `get_process_version` | One card with its integrity |
| `create <file> --name text [--process slug] [--note text]` | `create_process_version` | `{ id, bytes, packed, leftOut }`; with `dryRun`, the size before |
| `set <file> <id> [--name] [--note] [--state] [--released-on] [--valid-until date\|--clear-valid-until] [--archive-previous] [--today]` | `update_process_version` | § 4. The answer carries the state text of § 4.4 in `notice` |
| `delete <file> <id>` | `delete_process_version` | § 3.3 |
| `recover <file> <id> --as draft\|process [--save-draft-as name\|--discard-draft]` | `recover_process_version` | § 5 |
| `compare <file> <before> <after> [--visual] [--results] [--persons]` | `compare_process_versions` | § 6; `draft` names the working draft, so an id `draft` in a file must be written `version:draft`. `visual` items are only counted unless asked for. MCP returns 200 items unless `limit`, while `totals` counts all, and a `before` or `after` whose JSON text is over 2,000 characters becomes a string with its first 2,000, with `truncated: true` in that difference. With results, the rows of § 7 |

- `lila export doc`, `lila export diagram` and `lila process export-bpmn` gain `--version <id>`;
  `export_document`, `export_diagram` and `get_process_bpmn` gain `version`. With it, `--run`,
  `--scenario` and `--overlay` are refused as invalid use.
- `lila process delete` and `delete_process` gain `--delete-versions`/`deleteVersions`, and the answer
  `keptVersions` or `deletedVersions` (ids); `lila catalog usages` and `find_usages` gain
  `--versions`/`versions`; the delete of an object answers `versionUses` (how many versions use it, each
  counted once) and, only when there are some, `unreadableVersions` (the ids of the versions whose content
  could not be read, which are not in the count). `lila project show` and `get_project` gain `versions` (a
  count) per process. **Each new member appears only when the project has a version**, so every answer
  without versions is byte for byte today's.
- **Persons.** `compare_process_versions` and its command follow the one rule of #993: in `references`, an
  id that a person has, or that starts with `person-`, and does not resolve to the type expected, is
  replaced in its `"<relation> <id>"` by "a person (name left out)" unless persons are asked for. Names,
  notes and documentation are printed as written. On screen it shows as written.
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
   personal data and size. It can change only for later versions: those already made will never have the names.
6. **Workbooks and CSV files carry no origin line** (§ 8). The alternative changes sheets that other
   tools read.
7. **There is no "Save a copy without versions"** (§ 14). Versions travel with every copy and the
   screen that creates them says so; whoever wants to share without them deletes them in a copy.
8. **Recovering offers first to save the present draft as a version** (§ 5), and never does it alone.

## 17. Delivery slices

| # | Slice | Touches | Depends on | Accepted when |
| --- | --- | --- | --- | --- |
| 1 | Cards and frozen files: read, write, delete, digests, diagnostics | Engine | — | Every row of § 3.5 the engine has, in archive and folder, compares each entry byte for byte; every row of § 2.4; a card and a scenario named `constructor`; CR LF copies are `ok`; create, save, delete, save leaves no file behind; an archive without versions is identical |
| 2 | Create, update, delete, recover; process and object delete; `versionUses` | Engine | 1 | Every cell of § 4.2; each reason of § 9; `packed` equals the growth of the archive; recovery over an unsaved draft is refused, also when a `missing` or `changed` version has its digests; every row of the dates table; every card written is read back; the day of `validUntil` and the next one |
| 3 | `compareModels`, `compareVersions` | Engine | 1 | The example of § 6.6, exact; one fixture per row of the tables of § 6.3 and § 6.4 and per thing left out; the same output twice, and the same items with elements reordered; an element without `id`; **the lane sets of § 6.3, exact: a first lane set, with a name and without, a `childLaneSet`, a lane without `id`**; ids that are not XML names (`"1 S"`); each default of § 6.3 written out gives nothing; one file with other prefixes gives nothing; the two hostile files of § 6.6; each `reason` of § 6.1; a scenario unreadable in a version and in the working draft; `incomplete` sides |
| 4 | `versionRuns` and results by version | Engine | 3 | A run stored by the app and one by the CLI match; another seed does not; nor each of the four orders of § 6.3 swapped; a scenario deleted and created again does not |
| 5 | Origin lines; document, diagram and `.bpmn` of a version | Engine | 2 | Each row of § 8 in both languages, Word and HTML, with an injected date; bytes identical without versions |
| 6 | CLI and MCP | Engine, `packages/mcp` | 2, 3, 4, 5 | Each row of § 11; persons sweep of `compare`; answers identical without versions |
| 7 | The app's plumbing: reading a version, watcher, recovery, reload | `apps/web/src/store/`, `apps/desktop/src/` | 1 | A version not saved yet survives a restored recovery copy; a saved one survives a browser reload; Save as in the four directions |
| 8 | List of versions, create, states, notices, read-only view | New views, `strings.*`, `app.css` | 2, 7 | Sizes before and after; the texts of § 4.4; expired with a fixed clock; nothing editable |
| 9 | Recover and delete; deleting a process with versions | The same | 8 | The three buttons; the draft comes back from its version |
| 10 | Comparison: list and marks on the diagram | The same | 3, 8 | § 6.7, keyboard included; not by colour alone |
| 11 | Results by version | `CompareView.tsx`, `strings.*` | 4, 10 | § 7, a side without a run included |
| 12 | Documents of a version from the app | `strings.*` | 5, 8 | The app and the CLI give the same document for the same date |

1 to 6 need no web work; 3 can go beside 2. 7 to 12 edit shared files and go one after another. Views
are components that the current interface and the new one (#915) can both mount.

The old issues: #89 is slices 1, 2, 8 and 9; #90 is 3, 4, 10 and 11; #91 is its local part, in 2, 5, 8
and 12. Its comments, search and approval are out (§ 14).
