# Attachments (RM-04): file bytes inside a repository

> Read this in: [Español](es/ATTACHMENTS.md).

**Status:** accepted on 2026-12-08 (ADR-036; proposed on 2026-12-07); the contract for the attachments work of the
organizational plan. **Nothing in this document is implemented unless it says "today".** It turns
§ 1.2, § 1.5, § 5 and § 6 of [the repository contract](REPOSITORY_CONTRACT.md) (RM-01) into something
that can be built on the code as it is in 2.0.0-alpha.2, where lot A1 did not build RM-01's storage
design (no change-set store, no IndexedDB working copy). § 22 says which sentences of RM-01 stand
and which change. The sibling contracts are maps (RM-02, ADR-034, `docs/MAPS_FORMAT.md`) and
catalog types (RM-03, ADR-035, `docs/CATALOG_TYPES.md`); this one owns the mechanics of file bytes
and nothing of theirs.

It also owns one mechanism that is wider than attachments: **every kept entry survives every save
path** (§ 9.1). An attachment is a kept entry, and so are a map of RM-02, an entry this build does
not understand, a broken object and an unreadable scenario or run. Today several save paths drop
them all; the rule that closes those paths is written here once, for all of them.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at 2.0.0-alpha.2; "1.0.x" means 1.0.2 on `origin/main`.
Claims marked **(ran)** were checked by running the built engine of that build on hand-made
archives and folders; claims marked **(read)** come from reading the code named beside them.

## 1. What an attachment is

- An attachment is **the bytes of one file, owned by one `document` object** of the catalog. Only
  `document` objects carry bytes (orchestrator decision 2). A role, a system, a risk, a control, a
  process, a BPMN element or a map that needs a file refers to a `document` object by its id; none
  of them ever names an `attachments/` entry.
- **One attachment per document** (RM-01 § 6 stands). A document with several files is several
  document objects. This is also what ADONIS documents: one "Referenced document" per Document
  object (§ 17). The field name `attachments` (plural) is reserved on `document` objects so a later
  contract can add a list without colliding.
- A document without an attachment is metadata only, or a `url`. `url` and `attachment` may both be
  present: the link is where the living document is, the attachment is the copy that travels.
- The bytes live in one entry, `attachments/<sha256>[.<ext>]`, content-addressed and immutable
  (§ 2.2). The document's `attachment` field holds the metadata (§ 2.1).
- An attachment makes the repository **version 3**; no new version is needed (§ 12).
- **Kept entries** are what a container holds beside the document and writes back as it found
  them: in an archive, `LilaPreserved.entries` (`packages/engine/src/project/lila.ts`); in a folder,
  the list of § 9.1. Attachment entries are kept entries with a grammar and an owner.

## 2. Normative schema

### 2.1 The `attachment` field of a `document` object

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `file` | string | yes | The entry path. Must equal the path derived from `sha256` and `name` (§ 2.2). |
| `name` | string | yes | The original file name, shown and used when the file is opened or exported (§ 2.3). |
| `mediaType` | string | yes | From the extension of `name` when the file was added (§ 2.4). Never sniffed, never used to decide what the app does with the file. |
| `size` | integer ≥ 1 | yes | Bytes of the entry. No larger than 4,294,967,295. |
| `sha256` | string | yes | SHA-256 of the bytes, 64 lowercase hexadecimal characters. |

Members are written in that order; members this build does not know are kept after them, in their
order, as long as the attachment is not replaced. Replacing or removing the attachment replaces or
removes the whole field. The object's known fields stay in the order of `TYPE_FIELDS` in
`packages/engine/src/project/catalog.ts`: `ownerRef`, `url`, `attachment`.

```json
{
  "type": "document",
  "id": "document-x9d2k7m4q1wa",
  "name": "Check-in form",
  "description": "What the receptionist fills in when a guest arrives.",
  "revision": 2,
  "ownerRef": "role-7k2m9q4x1pzd",
  "attachment": {
    "file": "attachments/9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a.pdf",
    "name": "Check-in form.pdf",
    "mediaType": "application/pdf",
    "size": 48213,
    "sha256": "9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a"
  }
}
```

### 2.2 The entry

```
attachments/<sha256>[.<ext>]
```

- Grammar of the whole entry name: `^attachments/[0-9a-f]{64}(\.[a-z0-9]{1,10})?$`. One level deep;
  no sub-folders.
- `<ext>` is the **extension of `name`**: the characters after its last `.`, lowercased, when that
  dot is not the first character and they match `^[a-z0-9]{1,10}$`; otherwise there is none. It is
  not normalised (`jpeg` stays `jpeg`). It is there only so a person can open the file from a
  folder; the hash is the identity.
- **Deduplication is by entry name.** Two documents whose files have the same bytes and the same
  extension share one entry. The same bytes under another extension are another entry.
- **Immutable.** An entry is never rewritten. A different file is a different entry.
- In a `.lila` an attachment entry is **stored, not compressed** (level 0), with the fixed timestamp
  of every entry. Today `encodeLila` already does this for every name under `attachments/` (ran).
- A name under `attachments/` that does not match the grammar (`attachments/notes.txt`,
  `attachments/2026/x.pdf`) is **not an attachment**: it is kept byte for byte like any entry this
  build does not understand, reported (§ 2.6), never counted in the limits and never removed.
- **Names are compared exactly, as the listing gives them.** In a folder on a case-insensitive file
  system a file whose name differs from `file` only in case is not that entry: the document is
  `missing` and the file falls under V6 (uppercase is outside the grammar). The reader never opens
  a path it built to see whether the file system would resolve it.
- Operating-system litter and writers' leftovers under `attachments/` (`.DS_Store`, `Thumbs.db`,
  `*.tmp-*`, `*.prev-*`, `*.lock`; RM-01 § 1.4) are dropped without a report **before** any rule
  of § 2.6 looks at them.

### 2.3 The file name

`name` is what the user sees and what an exported copy is called.

- **When a file is added**, its base name is normalised to Unicode NFC and **stored in that
  form**, so the same file gives the same bytes in `catalog/document/<id>.json` whether the system
  hands the name out composed or decomposed (macOS gives NFD). The add is **refused** (`E-ADJUNTO`,
  reason `name`) when the normalised name is empty, is longer than 255 UTF-8 bytes, or contains `/`,
  `\`, a character below U+0020, U+007F–U+009F, or a bidirectional control (U+061C, U+200E, U+200F,
  U+202A–U+202E, U+2066–U+2069). Nothing else is refused: `CON.pdf` or `a:b.pdf` is a valid name
  in the repository, which never uses `name` as a path.
- **When a repository is read**, `name` is kept as found, whatever it contains, and **does not
  make the attachment invalid**: it only has to be a string. A received or hand-edited repository
  may carry any text there; the protection is not a refusal on read but the next rule.
- **Every use of `name` outside the repository goes through `safeExportName`** — a file written by
  open or export, a download's file name, a `title` or `download` attribute, a dialog's default
  path. It is a total function of the stored name and the **entry name** (§ 14):
  1. normalise to NFC;
  2. remove every character below U+0020, U+007F–U+009F and the bidirectional controls listed above;
  3. replace each of `< > : " / \ | ? *` by `_`;
  4. take the stem: the text up to the last `.` when what follows it equals the entry's extension
     ignoring case, otherwise the whole text; remove leading and trailing spaces and dots;
  5. if the stem, compared without case, is a reserved device name (`con`, `prn`, `aux`, `nul`,
     `com1`–`com9`, `lpt1`–`lpt9`), also when followed by `.` and more, prefix it with `_`;
  6. cut the stem to 150 UTF-16 code units without splitting a surrogate pair, and remove trailing
     spaces and dots again;
  7. if nothing is left, the stem is `attachment`;
  8. the result is the stem plus `.` and **the extension of the entry name**, or the stem alone
     when the entry has none.

  | Stored `name` | Entry extension | `safeExportName` |
  | --- | --- | --- |
  | `Check-in form.pdf` | `pdf` | `Check-in form.pdf` |
  | `Check-in form.PDF` | `pdf` | `Check-in form.pdf` |
  | `../../etc/passwd.txt` | `txt` | `_.._etc_passwd.txt` |
  | `con.pdf` | `pdf` | `_con.pdf` |
  | `invoice`, U+202E (a right-to-left override), `fdp.exe` | `pdf` | `invoicefdp.exe.pdf` |
  | U+0000 alone, or the empty string | `pdf` | `attachment.pdf` |
  | `notes` | none | `notes` |

  The stored `name` is never changed by this. Shown as text in the app, `name` goes through steps
  1 and 2 only.
- `name` cannot be edited in this version: to change it, replace the attachment.

### 2.4 Types

The allowlist of RM-01 § 6 stands (owner decision of 2026-10-14). It belongs to the app version, not
to the repository:

| Extensions | `mediaType` |
| --- | --- |
| `pdf` | `application/pdf` |
| `docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| `xlsx` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` |
| `pptx` | `application/vnd.openxmlformats-officedocument.presentationml.presentation` |
| `odt`, `ods`, `odp` | `application/vnd.oasis.opendocument.text`, `…spreadsheet`, `…presentation` |
| `txt`, `md`, `csv` | `text/plain`, `text/markdown`, `text/csv` |
| `png`, `jpg`/`jpeg`, `gif`, `webp` | `image/png`, `image/jpeg`, `image/gif`, `image/webp` |
| `svg` | `image/svg+xml` |

- A file is accepted when the extension of its name (§ 2.2) is on the list. No extension is refused
  (reason `no-extension`); any other extension is refused (reason `type-not-allowed`).
- The content is **never inspected** to decide the type: a `.pdf` that is not a PDF is stored as a
  `.pdf` and opened by whatever the operating system opens `.pdf` with.
- An attachment already in a repository whose extension is not on the list (a hand edit, a newer
  build with a longer list) is kept, listed and can be exported, but is not opened or previewed.
  Its `mediaType` is kept as written.
- Wherever the app acts on a type — open, preview — the extension it checks is that of the **entry
  name**, never of `name` and never `mediaType`.

### 2.5 Limits

The manifest's optional `limits` (RM-01 § 1.2) stands, with one change (the ceiling, § 10.1):

```json
{
  "version": 3,
  "id": "6f1c2d4e-0b7a-4c55-9a51-3e2f8d7b9c10",
  "name": "Hotel",
  "processes": [
    { "id": "process-4k9w2m7q1z8c", "slug": "front-desk", "name": "Front desk",
      "model": { "id": "Process_FrontDesk", "name": "model.bpmn", "revision": 2 },
      "scenarioRevisions": {} }
  ],
  "limits": { "attachmentBytes": 52428800, "repositoryBytes": 524288000 },
  "engine": "2.0.0"
}
```

- Defaults: 20 MB per attachment (20,971,520 bytes) and 200 MB of attachments per repository
  (209,715,200 bytes), in the folder and in the archive alike.
- **What counts.** The repository total is the sum of the sizes of the entries that match the
  grammar of § 2.2 and are present in the container or staged for it, each entry once however many
  documents share it, **referenced or not** (an unreferenced entry still occupies the file).
  Entries that are missing (§ 4.2) and names outside the grammar do not count.
- **What is checked.** Only adding: a file larger than `attachmentBytes` is refused (reason
  `too-large`); a file whose entry is not in the repository yet and would take the total above
  `repositoryBytes` is refused (reason `repository-full`). A file whose entry already exists adds
  nothing to the total.
- **Limits never remove anything** (RM-01 § 1.2 stands). A repository over its limits opens and
  saves in place normally; a folder too large to be an archive is refused only when it is written
  as a `.lila` (§ 10.1).
- **Ceiling of each member: 1,073,741,824 (1 GiB)**, not RM-01's 4,294,967,295: a `.lila` of 2 GiB
  or more cannot be read at all (§ 10.1; owner decision 1 of § 19). Today `checkLimits`
  (`packages/engine/src/project/lila.ts`) accepts up to 4,294,967,295 (ran: an invalid member is
  reported in `problems`, kept and written back).
- There is no screen to change `limits` today, and none is required by this contract: the member is
  edited by hand or with the CLI (§ 15). A settings screen is a later, optional slice (§ 21).

### 2.6 Validation and diagnostics

Reading never refuses a repository because of an attachment. Each rule has one stable outcome:

| # | Situation | Outcome | Where it shows |
| --- | --- | --- | --- |
| V1 | `attachment` is not an object, a member is missing or of the wrong type, `sha256` or `size` out of grammar, or `file` is not the path derived from `sha256` and `name`. The content of `name` is not part of this rule (§ 2.3). | The document **is loaded**; its attachment state is `invalid`; the field is kept as written. `problems`: `catalog/document/<id>.json` — `"attachment" is not valid: <why>. The document is loaded without a usable attachment; the field is kept as is.` | `problems` (the app's open report, `get_project`), the document's form |
| V2 | The field is valid and the entry is absent | State `missing`: "not included in this copy". **Not** a `problems` line and not a lint warning: it is a normal state (§ 9.3). | The document's form, `lila catalog show`, the attachment summary of `lila project show` |
| V3 | The entry is present and its length differs from `size` | State `damaged`. `problems`: `attachments/<name>` — `holds <n> bytes, not the <m> that document <id> declares; kept as is, not opened.` | `problems`, the document's form |
| V4 | The entry's hash differs from `sha256` when the bytes are read (§ 8) | State `damaged` for the session; the entry is kept as is. No `problems` line: it is found after open. **Open, export one, preview and extract are refused** (`E-ADJUNTO`, reason `hash-mismatch`). **A copy of the repository is never refused and never drops the entry**: it is copied as found and reported in the write report (`attachmentsDamaged`, § 9.1). | The operation, then the document's form; the write report of a copy |
| V5 | An entry of the grammar that nothing refers to (§ 4.3 defines "refers to") | Kept. `problems`: `attachments/<name>` — `no document refers to this attachment; kept as is.` | `problems`, the attachment summary |
| V6 | A name under `attachments/` outside the grammar | Kept. `problems`: `attachments/<name>` — `not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.` | `problems` |
| V7 | `attachment` on an object that is not a `document` | Kept as any field this build does not interpret; gives the object no attachment state and is not reported. It **does** refer to the entry it names (§ 4.3), so that entry is not V5 and is never removed. | — |
| V8 | An extension outside the allowlist on a valid field | State `present`; open and preview are refused (reason `not-openable`); export is allowed. | The document's form |

`<why>` in V1 is one of exactly these texts: `it is not an object.`; `"<member>" is missing.`;
`"<member>" must be text.`; `"size" must be an integer of at least 1.`; `"sha256" must be 64
lowercase hexadecimal characters.`; `"file" must be "<derived path>".` — the first that applies,
members in the order of § 2.1.

`problems` lines have no severity: they are the informative list every reader already returns
(`ProjectProblem` in `packages/engine/src/project/types.ts`). No new lint code is added:
`lintCatalog` (`catalog-lint.ts`) keeps its two warnings. **Today** none of V1–V6 exists: the field
is kept whatever its value — even `"attachment": 42` loads without a problem — and every name under
`attachments/` is kept without a report (ran).

Refusals of an operation use one public code, **`E-ADJUNTO`** (RM-01 § 8), whose engine counterpart
is a new error class with code `LILA-ATTACHMENT` and a stable `reason`:

| `reason` | When |
| --- | --- |
| `too-large` | The file is larger than `attachmentBytes`; or a preview of an entry above 20,971,520 bytes (§ 5.2). |
| `repository-full` | The new entry would take the total above `repositoryBytes`. |
| `type-not-allowed` | The extension is not on the allowlist. |
| `no-extension` | The name has no extension. |
| `empty` | The file has zero bytes (owner decision 3 of § 19). |
| `name` | The name of a file being added breaks § 2.3. |
| `not-a-document` | The target object is of a known type other than `document`. |
| `unreadable` | The source file could not be read (gone, a folder, no permission, a cloud placeholder that did not download). |
| `no-attachment` | Open, export, preview, extract or detach on a document that has no `attachment` field. |
| `invalid` | Open, export, preview or extract on state `invalid` (V1). Detach is allowed: it removes the field. |
| `missing` | Open, export, preview or extract on state `missing` (V2). |
| `hash-mismatch` | Open, export, preview or extract on state `damaged` (V3), or when the bytes read are not the ones `sha256` names (V4). |
| `not-openable` | Open or preview of an extension outside the allowlist (V8). |

An archive that cannot be written or read has its own code (§ 10.1): `LILA-ARCHIVE-LIMIT`, a
`ProjectFormatError` like the other container codes, shown as `E-LIMITE-ARCHIVO`. A copy to a
folder whose entry names would collide on a case-insensitive file system has another (§ 9.1):
`LILA-NAME-CLASH`, shown as `E-NOMBRE-DUPLICADO`. `LILA-NO-OBJECT`,
`LILA-REVISION`, `LILA-CATALOG` and their public codes keep their meaning for the object half of an
operation (`catalog-ops.ts`).

### 2.7 Canonical order

RM-01 § 1.5 stands and is what `encodeLila` writes today (ran): manifest, processes, catalog objects
by type then id, **attachments sorted by name**, then the other kept entries sorted by name. Names
under `attachments/` outside the grammar sort with the attachments, as today. Two saves of the same
repository give identical bytes (ran, with attachments present).

## 3. Valid ids

- **`sha256`**: `^[0-9a-f]{64}$`. Uppercase is invalid (V1), because the value is a file name on
  case-insensitive file systems.
- **Entry name**: § 2.2. A safe ZIP entry name and a safe file name on Windows by construction: 64
  hexadecimal characters can never be a reserved device name.
- **Document id**: the grammar of RM-01 § 2.3, unchanged. This contract introduces no other id.
- **Names equal to `Object.prototype` members** (#762):
  - No `sha256` and no entry name can equal one: the grammar excludes them all.
  - The extension grammar admits `tostring`, `valueof` and other lowercase look-alikes but not the
    members themselves (`toString`, `valueOf`, `hasOwnProperty` have capitals, `__proto__` has
    underscores, `constructor` has eleven characters). They are still what a user can put after the
    dot of a file name, **before** any grammar is applied. The allowlist lookup therefore **must
    not** be a plain-object lookup: with `TYPES[ext]`, a file named `notes.constructor` or
    `notes.__proto__` would find a truthy value and be accepted. Implementations use a `Map`, or
    `Object.hasOwn` on an object without a prototype.
  - RM-01 § 2.3 admits `constructor` as an object id (it excludes `__proto__`, `toString`,
    `hasOwnProperty` and `valueOf`). A document `document/constructor` with an attachment is valid.
    Every structure keyed by document id, by entry name or by `sha256` — the attachment index, the
    staging area, the reference counts — **must** be a `Map`, or an object created with
    `Object.create(null)` as `newExtras` in `lila.ts` already is.
- **The project id is not an id of this contract and must not be used as a path.** The manifest's
  `id` is free text (`readRepositoryManifest` only checks that it is a string). Anything stored
  outside the repository per project (§ 5) is keyed by the SHA-256 of the project id, in
  hexadecimal, never by the id itself.

## 4. Cycles, references to things that do not exist, and deletion

### 4.1 The one reference this contract adds

`document.attachment.file` → an entry. Nothing else points at an entry.

- **Cycles are impossible**: an entry is a leaf whose bytes are never parsed.
- **Other objects and maps** reach a file through the document: BPMN's `lila:documentRef`,
  `lila:input` and `lila:output` (RM-01 § 3.1), the evidence of a control (`control.evidenceRefs`,
  RM-03; a risk has none) and map nodes (RM-02) hold a document id under their own contracts'
  rules. Their unresolved-reference diagnostics (`W-REF-SIN-CATALOGO`, #761) are theirs; a resolved
  document whose attachment is missing is not an unresolved reference.
- The usage index (RM-01 § 4) does not list attachments: an entry has exactly the uses that
  `attachmentIndex` (§ 14) derives from the catalog, and they are never persisted.

### 4.2 A reference to bytes that are not there (#761)

| Case | Accepted? | Diagnostic |
| --- | --- | --- |
| A valid field whose entry is absent, on open | Accepted | V2: state `missing`, no `problems` line |
| Adding a file | Cannot produce a missing entry: the bytes are staged before the field is set (§ 6.1) | — |
| `create_catalog_object` or `update_catalog_object` with an `attachment` member in the request | **Always refused**, whatever the value: an object, `null`, or the stored field echoed back unchanged. Only `attach` and `detach` change the field (§ 15). An agent that edits what `get_catalog_object` returned leaves `attachment` out. Today the member is ignored silently (ran, also with `null`), and the MCP input schemas — non-strict `z.object` — strip it before the engine sees it (read), so the refusal needs the schema to declare the member, not only `catalog-ops.ts`. | `LILA-CATALOG`, `unknown-field`, with its own text: `"attachment" is set with attach and removed with detach; leave it out.` |
| Attaching to an id that is no object | Refused | `LILA-NO-OBJECT` |
| Attaching to an object of a type this build does not know | Refused; checked first | `LILA-CATALOG`, `read-only` |
| Attaching to an object of a known type that is not `document` | Refused | `E-ADJUNTO`, `not-a-document` |

### 4.3 Deleting, undoing, sharing an entry

The safe-delete rule of RM-01 § 3.4 is about references **to the document** and is unchanged: a
document in use is refused with its uses, and deleted only with *replace with* or *remove
references*. The attachment adds this:

- **The attachment goes with its document.** The delete confirmation names the file and its size
  when the entry will leave the repository. With *replace with*, the replacement keeps its own
  attachment; nothing is transferred.
- **"Refers to".** Something refers to an entry when:
  - a loaded object of any type has an `attachment` field — valid, V1-invalid or V7 — whose
    `sha256` is the entry's hash or whose `file` is the entry's name; or
  - a `catalog/**/*.json` file — under any type folder, `catalog/document/` or not — that was
    **not** loaded (excluded as broken, RM-01 § 2.4, RM-03 § 2.6) is JSON whose
    `attachment.sha256` or `attachment.file` names the entry that way; or
  - such a file is not JSON and its raw text contains the entry's 64 hexadecimal characters.

  This is deliberately wider than "has a usable attachment": a field with a typo, a newer build's
  field on another type and a file somebody is fixing by hand all keep their bytes.
- **What a save removes.** A save **in place** (§ 9.1) removes an entry only if all of these hold:
  1. a loaded document referred to it in the **baseline** — the document as last read from, or
     written to, this container;
  2. nothing refers to it now, under the definition above;
  3. in a folder, a fresh listing of `catalog/` — every type folder — made inside the commit,
     finds no file, loaded or not, including one added or changed by another program since the
     repository was read, that refers to it.

  Everything else is kept: an entry that nothing referred to on open (V5), a name outside the
  grammar (V6), an entry another document still shares. **In any doubt the entry is kept** — a
  document file that cannot be read during step 3, for instance: an unreferenced entry is reported
  and harmless, a lost file is not.
- **Two documents sharing one entry:** deleting one keeps the entry; deleting both removes it at
  the next save. Reference counts are derived at save time and never stored.
- **Undo before the next save** restores the field; the bytes never left the session (§ 5).
- **Undo after a save that removed the entry:** the bytes are still in the session byte store,
  which keeps every entry read or staged until the repository is closed (§ 5); on the desktop the
  removed copy is in the staging folder and recorded in its index under the document's id, so the
  restored document can still be opened, exported and previewed (§ 5.2). The document references
  the entry again and the next save writes it back. Once the repository is closed, an undo no
  longer exists and nothing is owed.
- **Explicit clean-up.** "Remove unreferenced attachments" (`pruneAttachments`, § 14) removes the
  entries of V5 — which, by the definition above, nothing loaded or broken refers to — under the
  same conditions 2 and 3, and nothing else. It never touches V6 names.
- **Agents:** `delete_catalog_object` on a document removes the entry in the same write when the
  rule says so, and reports it (`attachmentsRemoved`). Today it leaves the entry behind,
  unreferenced (ran).

## 5. Where the bytes are, at each moment

The rule common to every front end: **bytes never enter `ProjectDocument`**. The document crosses
the desktop IPC boundary (`structuredClone`) and goes into the browser's `localStorage` mirror
(`JSON.stringify`); it carries the `attachment` metadata and nothing more. Today this is already
true: the bytes travel in `LilaPreserved.entries`, beside the document (ran: a document with one
attachment serialises to about 1 KB).

Each front end has a **session byte store** for the open repository: **every kept entry** read from
its container — attachments, V6 names, `maps/` and the other reserved names, entries this build does
not understand, broken objects, unreadable scenarios and runs, and the bytes each catalog object
(and, under RM-02, each map) was read from (`LilaPreserved.objects`), from an archive or a folder
alike — plus every attachment staged in the session, by entry name, kept until the repository is
closed. It is what makes a later save able to write them wherever it writes (§ 9.1).

### 5.1 Engine, CLI and MCP

- An archive is read whole: `decodeLilaArchive` inflates every entry and returns the kept ones in
  `LilaPreserved.entries` (ran). This contract keeps that shape: an attachment entry **is** a kept
  entry with a name of § 2.2, so every writer that carries `preserved` — `writeLilaFile` reads it
  from the file it overwrites, inside the lock — carries attachments without knowing about them
  (ran: `create_catalog_object`, `update_catalog_object` and `delete_catalog_object` on a `.lila`
  with an attachment leave its bytes identical).
- The CLI and the MCP server work on a `.lila`, not on a folder (`LilaCatalogTarget.file`,
  `project-fs/catalog.ts`). They have no session: the baseline is the file as opened by the command.
- A reader that will never write (the phone viewer, § 9.2) may skip the bytes:
  `decodeLilaArchive(bytes, { attachments: 'skip' })` lists the entries with their sizes from the
  ZIP directory and does not copy their content. A document decoded that way **must not** be
  encoded.

### 5.2 Desktop

The main process holds the bytes; the renderer never does, except a raster image it previews.

| Moment | Where the bytes are | Mechanism |
| --- | --- | --- |
| Repository is a `.lila`, open | In the file, and in the main process's memory (`keptEntries` in `apps/desktop/src/main.ts`, by project id) | Exists today (#690), for the session only |
| Repository is a folder, open | On disk, in the folder; listed on open, read when a write to another container needs them | The reader lists the kept entries of § 9.1; **new** (§ 20) |
| After a restart, or a restored `recovery.lila` | In the source container, found again through `recovery-source.json` (§ 11) | **New** |
| Attachment added, not saved | Copied into `userData/attachments/<sha256 of project id>/<entry name>` when added, by the main process, from the path the native dialog returned; the **staging index** `index.json` there records it (below) | **New**: staging folder and channel |
| Saved | Written into the container; the staged copy and its index records stay until the repository is closed | **New** |
| Removed by a save | Copied to the staging folder before it leaves the container, and recorded in the staging index under each document id that referred to it at the baseline (for the undo of § 4.3) | **New** |
| Opened or exported | Verified, then written to a temporary file (open) or to the chosen path (export) by the main process | **New** channels |
| Repository closed, or app quit with nothing to recover | The staging folder of that repository is deleted | **New** |
| Launch | Every staging folder is deleted except the one `recovery-source.json` names (§ 11) | **New** |

IPC today (`apps/desktop/src/main.ts`, every channel through `guardedHandle`/`guardedOn`):
`lila:chooseFolder`, `lila:chooseSaveFile`, `lila:importBpmn`, `lila:readProject`,
`lila:writeProject`, `lila:forgetProject`, `lila:watchProject`, `lila:setDirty`,
`lila:setMenuState`, `lila:listRecents`, `lila:readSettings`, `lila:writeSettings`,
`lila:exportar`, `lila:writeRecovery`, `lila:takeRecovery`, `lila:openRecent`,
`lila:pendingOpenPath`. None can serve an attachment: `lila:exportar` takes a closed list of types
(`svg|png|pdf|docx|html|xlsx|csv|json`, `exportacion.ts`) and bytes built by the renderer, capped at
64 MB, and no channel reads a file the user picks other than a BPMN. `shell.openPath` is not used
anywhere today (only `shell.openExternal`, for `http`/`https` links).

**New channels** (names and shapes are part of this contract; the shapes are in § 14):

| Channel | Does |
| --- | --- |
| `lila:stageAttachment` | Shows the native open dialog filtered by the allowlist, checks § 2.3–2.5 with `stat` before reading, hashes while copying into the staging folder, returns the `attachment` metadata or `null` (cancelled). The bytes never cross IPC. |
| `lila:openAttachment` | Finds the entry and its name by the lookup below, verifies it (§ 8), writes it to a temporary folder under `safeExportName` and opens it with the operating system (§ 16). |
| `lila:exportAttachment` | Shows the save dialog with `safeExportName`, verifies and writes the bytes. |
| `lila:readAttachment` | Returns the verified bytes of a `png`, `jpg`/`jpeg`, `gif` or `webp` entry for the preview; any other extension is refused (`not-openable`), and so is an entry above 20,971,520 bytes (`too-large`), whatever `attachmentBytes` says. This is the "explicit attachment read" RM-01 § 9.3 exempts from the 8 MB IPC ceiling. |

**The renderer never sends a name or a path.** The three reading channels take the project and
a document id and `sha256`. The main process then, itself:

1. checks the id and the hash against their grammars;
2. finds the entry name and `name` by this **lookup, in this order** (normative):
   1. the open container's `catalog/document/<id>.json` — for an archive as the main process last
      read or wrote it, for a folder re-read from disk at the time of the call — when its
      `attachment` names an entry of § 2.2 with that hash;
   2. else the staging index record for (document id, `sha256`);
   3. else the operation is refused with reason `missing`.

   It takes `name` from the place that answered, never from the renderer. The bytes are those of
   that entry name in the container, the session byte store or the staging folder, whichever holds
   them; when the place that answered names the entry but none of them holds its bytes, the
   operation is refused with reason `missing`. They are verified anyway (§ 8). A document whose
   attachment was replaced in the session by the same bytes under another name keeps the container's
   `name` for these channels until it is saved;
3. takes the extension from the **entry name**, and checks it against the allowlist **in the main
   process** before `shell.openPath` and before returning preview bytes;
4. builds the file name with `safeExportName` (§ 2.3).

**The staging index** (`index.json` of the project's staging folder) is a JSON array of records
`{ "id": <document id>, "sha256": <hex>, "file": <entry name>, "name": <name> }`, **keyed by
(document id, `sha256`)**: at most one record, so one name, per pair. A shared entry therefore
never opens under another document's name: document B attaching, unsaved, the bytes that saved
document A holds under another name adds a record for B and leaves A's lookup untouched. A record
is written when an attachment is staged (§ 6.1), and when a save removes an entry from the container
(one per document id that referred to it at the baseline), so the undo of § 4.3 still resolves. The
renderer's undo history is not visible to the main process, so a record is kept as long as any undo
could need it: it is dropped, with the staging folder, when the repository is closed or the app
quits (§ 5.2 table), never earlier. In memory the index is a `Map` (§ 3).

**A repository never saved** sends `dir: null`. The handler then skips `requireAuthorizedDir` —
which today throws `E-ARGUMENTO` on anything that is not a non-empty string
(`requireAuthorizedPath`, `apps/desktop/src/authorizedPaths.ts`) — and uses the staging index only:
steps 2.2 and 2.3 of the lookup.

**Extended**, without a new channel:

- `lila:readProject` and `lila:openRecent` also return `attachments`: the entries under
  `attachments/` that are present, as `{ file, size }[]` — like `occupiedSlugs` today, never part of
  the saved document — so the renderer can tell `present` from `missing` and list V5/V6 without
  holding bytes.
- `lila:writeProject` applies § 9.1: in place, or a copy that carries every kept entry from the
  session byte store, the staging folder and the container the repository was opened from. It
  returns a report instead of nothing:
  `{ attachmentsWritten, attachmentsRemoved, attachmentsNotIncluded, attachmentsDamaged }`, entry
  names each. `attachmentsNotIncluded` is what lets the app say what a copy lacks instead of
  leaving it out silently.

Every handler keeps today's guards (`isTrustedSender`, and `requireAuthorizedDir` whenever `dir` is
not `null`). Drag and drop of a
file onto the window is **not** part of this contract on the desktop: it would hand the main
process a path the renderer chose, or push the bytes through IPC.

### 5.3 Browser

| Moment | Where the bytes are | Mechanism |
| --- | --- | --- |
| A `.lila` is open | In the tab's memory, in `conservadas` (`apps/web/src/project.ts`, by project id): every kept entry | Exists today |
| The same, mirrored for a reload | In IndexedDB: every kept entry of the project the mirror holds (the last one saved) | **New** — there is no IndexedDB code in the repository today |
| Attachment added, not saved | In memory, and written to IndexedDB before the field is set | **New** |
| Saved with the File System Access API | Written into the `.lila` through `createWritable` (the file is swapped on `close()`) | Exists today (`BrowserStore.escribir`) |
| Saved without it (Firefox, Safari) | In the downloaded `.lila` | Exists today |
| After a reload | Read back from IndexedDB; the next Save writes **all** of them | **New** |
| Opened or exported | A download of a `Blob` (§ 16) | **New**, small |

- **The session mirror stays in `localStorage`** (`lila.project.v1`) for the document. RM-01 § 5.3's
  replacement of the whole mirror by an IndexedDB working copy is **not** required by this contract;
  only the bytes need a place.
- **The IndexedDB byte store:** database `lila-kept-entries`, version 1, one object store `entries`
  keyed by `[<sha256 of project id>, <'entry' | 'object'>, <entry name>]`, value
  `{ bytes: Blob, size: number }`, plus one record keyed `[<sha256 of project id>, 'meta', '']`
  whose value is `{ token, slugs, models }`. It holds **the whole of `LilaPreserved`** for the mirrored
  project — `entries`, `objects`, `slugs` and `models` — not only attachments: after a reload, a
  Save that had the attachments but not `maps/` or an unreadable scenario would still destroy them,
  and without `slugs` and `models` `placeKept` could neither refuse deleting a process that holds
  unreadable entries nor fold version 1 (§ 9.1). The kept entries of a project
  are written there when a save writes it to the mirror (in the background, in one transaction
  that also deletes every other project's records); a project that is opened and never saved is
  not stored, since a reload does not restore it. A staged attachment is written there **before**
  the document's field is set.
- **It follows the mirror.** `lila.project.v1` is one session per browser profile, shared by every
  tab, last writer wins; the byte store is the same. Entries of other projects are deleted when the
  mirror is replaced by another repository, that is, when a save writes another project to it.
  `kept.v1` (the names of what the mirrored project kept, beside `lila.project.v1`) is written at
  the same moment, first, with a `token` new on every write; the same `token` goes into the `meta`
  record, in the transaction that writes the bytes. After a reload, what the store holds is used
  only when its `meta` token equals `kept.v1`'s: otherwise (a write that failed or never committed
  left another write's records) nothing of it is used and everything `kept.v1` names is missing.
  After a reload whose kept entries did not all come back, a Save writes neither the store nor
  `kept.v1`, so a later reload can still read them, until the file is opened again, another
  project is saved, or the user accepts saving without them. Two tabs, or two
  copies of one project, therefore share one store and can replace each other's kept entries, as
  they replace each other's document today. That is accepted.
- **A Save that cannot have the kept entries is not silent.** After a reload, if the mirror holds
  a repository whose kept entries could not be stored or read back (below), Save tells the user
  what the written file will lack, by name, and asks before writing.
- **When IndexedDB is not available** (private mode in some browsers, quota exceeded, storage
  blocked) nothing is refused: the bytes stay in memory, and the existing warning that automatic
  recovery will not include these files (`avisoEntradasSinRecuperacion`) is shown, as today.
- **Today, after a reload** (read: `BrowserStore` constructor, `leerSesion`, `conservadas`): the
  document comes back from `localStorage`, every kept entry is gone, the remembered file handle is
  gone too, and the next Save writes a `.lila` **without** them — into whichever file the user
  picks, the original included. The user was warned on open, but the loss is real, and it does not
  need attachments to happen. Until the byte store exists, a build **must not** offer to add
  attachments in the browser.
- **Memory (read, not measured in a tab).** With today's whole-archive codec the tab holds the
  kept bytes once while the repository is open (`unzipSync` copies each stored entry: `slc` in
  fflate 0.8.3), the picked file's buffer once more until it is collected, and a third copy — the
  encoded archive — during a save. For 200 MB of attachments that reading gives 200 MB at rest and
  about 400–600 MB at the peaks, which would not fit RM-01 § 9.3's 400 MB renderer budget. That is
  a **risk, not a measurement**: the budget stands, and the ticket that closes the performance
  acceptance measures it in a tab (RM-01 § 9.3's own rule; slice 14 of § 21).
- **Size of what a tab can read** — `File.arrayBuffer()` on a large file and the largest
  `ArrayBuffer` — was not verified. § 10.1's limits are set by what Node can read; the same ticket
  checks that the browser reads an archive at those limits.
- **Hashing:** `crypto.subtle.digest('SHA-256', bytes)`, which needs a secure context (`https` or
  `localhost`; the published app is `https`). The size is checked on `File.size` before the file is
  read.

## 6. Operations

Each is one undoable catalog change, as the catalog panel's edits are today (#93), and bumps the
document's `revision` by one (`baseRevision` is checked, RM-01 § 5.4).

### 6.1 Add

1. Pick the file: the native dialog on the desktop, the file picker in the browser.
2. Check, in this order and before reading the content: name (§ 2.3), extension (§ 2.4), size > 0,
   size ≤ `attachmentBytes`.
3. Read and hash. Desktop: Node's `crypto`, streaming, while copying into the staging folder.
   Browser: `crypto.subtle`. A read failure is `unreadable`.
4. Derive the entry name. If the entry is not already in the repository or staged, check the
   repository total (`repository-full`); if it is, nothing is added (deduplication).
5. Stage the bytes durably (§ 5), **then** set the field, with `name` in NFC.

Adding from the "new document" flow creates the object and attaches in one change; the object's
name defaults to the file name without its extension.

### 6.2 Replace and remove

Replace is add on a document that already has an attachment: the field is replaced whole. Remove
(detach) deletes the field; on a document that has none it is refused (`no-attachment`), and on
state `invalid` it is allowed. In both, the old entry is not touched until the save, where the rule
of § 4.3 decides.

### 6.3 Open, preview and export one

All read the bytes and verify them (§ 8). The outcome by state:

| State of the document's attachment | Open, preview | Export one, `lila catalog extract` |
| --- | --- | --- |
| No `attachment` field | `no-attachment` | `no-attachment` |
| `invalid` (V1) | `invalid` | `invalid` |
| `missing` (V2) | `missing` | `missing` |
| `damaged` (V3, V4) | `hash-mismatch` | `hash-mismatch` — a damaged file is never handed over as if it were the document |
| `present`, extension outside the allowlist (V8) | `not-openable` | Allowed |
| `present`, a raster image above 20,971,520 bytes | Open allowed; preview `too-large` | Allowed |
| `present` otherwise | Allowed (preview: raster images only, else `not-openable`) | Allowed |

The desktop mechanics are in § 16.

### 6.4 Failure modes

| Failure | Result |
| --- | --- |
| The source file disappears between the dialog and the read | `unreadable`; nothing staged, the document untouched |
| The staging write fails (disk full) | The operation fails with the system's error; the partial copy is removed; the document untouched |
| IndexedDB write fails in the browser | The attachment is added in memory; the recovery warning of § 5.3 is shown |
| The app crashes after staging and before the field is set | A staged file nobody references: removed at the next launch (§ 5.2) or with the next repository (§ 5.3) |
| The app crashes after the field is set and before Save | § 11 |

## 7. Changes that must not lose the field

This contract constrains the sessions that build tables, Excel import and typed objects:

- **Every editor writes through `updateCatalogObject` semantics**: a field left out stays. A table
  cell edit, a bulk edit or a paste **must not** rebuild a `document` object from its visible
  columns, and must not send `attachment` back (§ 4.2). Today `updateCatalogObject` keeps the field
  on every edit (ran: renaming a document with an attachment keeps it and bumps the revision).
- **Excel/CSV of documents:** the attachment appears as read-only columns (`attachment.name`,
  `attachment.size`); an import ignores them and never sets, changes or clears the field. An import
  that deletes rows goes through safe delete (§ 4.3).
- **Evidence of a control** (`control.evidenceRefs`, RM-03) is a list of document ids. Whether
  those documents have attachments is this contract's business, not the control's.

## 8. Integrity

- **The hash is computed once, when the file is added.**
- **Open is cheap, and lazy about hashes.** On open only V1, V3, V5 and V6 are checked: they need
  the entry names and sizes, which the ZIP directory or a directory listing give without reading
  content.
- **The hash is verified whenever the bytes are used:** open, preview, export one, extract, the
  explicit `lila catalog attachments --verify` (§ 15), and — for the entries a loaded document
  refers to — every copy of the repository to another container (§ 9.1). A save **in place** does
  not re-hash entries it did not add.
- **On a mismatch** (V4) the two kinds of use differ, and only in this: handing one file to the
  user is **refused**; copying the repository **never** is — the entry is copied byte for byte and
  reported (`attachmentsDamaged`). Dropping it would turn a possibly recoverable file into a lost
  one. A mismatch never deletes anything and never blocks a save.
- **Cost.** Measured on the machine of § 10.2: SHA-256 of 20 MB takes about 7 ms with `crypto.subtle`
  and with Node's `crypto`; of 200 MB in 100 entries, about 63 ms once the bytes are in memory. The
  cost that decides for laziness is not the hash but the read: a folder would have to read every
  attachment from disk on every open. That was not measured.

## 9. What every save, export and share path does

### 9.1 Paths that write a repository

**Two rules, and every writing path is one of them.**

- **In place.** The destination is the container the repository was last read from or written to
  — whatever the command is called. Everything already there that the session did not change or
  delete stays as it is; staged attachments are written; the entries § 4.3 allows are removed, and
  so is the file of a map loaded and then deleted in the session (RM-02 § 2.5). Nothing is
  re-hashed except what is new.
- **Copy.** Any other destination. The copy carries **every kept entry, byte for byte**:
  attachments a document refers to, unreferenced ones (V5), names outside the grammar (V6), the
  entries under `maps/` and the other reserved names that the reader did not load, entries this
  build does not understand, broken objects, unreadable scenarios and runs. Entries a loaded
  document refers to are hash-verified on the way; a mismatch never stops the copy and never drops
  the entry (V4, § 8). Nothing is removed by § 4.3 in a copy. A destination that already holds an
  archive or a project is **replaced whole**: its own old entries are not merged in, same project
  or not (the existing `E-CARPETA-OCUPADA` guard against another project's destination stays). The
  destination's baseline is what was written.
- **Original bytes travel with a copy.** A copy writes every catalog object, and under RM-02 every
  map, that was **not changed in the session with the bytes it was read from** — what
  `LilaPreserved.objects` and `sameObject` (`lila.ts`) do today within one container. Only an
  object or map changed in the session is written canonically. This holds on every copy path of
  the table below: folder → `.lila`, `.lila` → folder, folder → folder, `.lila` → `.lila` Save As,
  the browser after a reload (the byte store holds `objects`, § 5.3), the first Save of a restored
  `recovery.lila` elsewhere (the restore reads the source's `objects` into the session byte store,
  § 11) and `lila project copy`. It is the half of RM-02 § 9.3 rule 1 that this contract specifies.
  **Today** it does not hold: a hand-formatted, unchanged `catalog/role/role-7k2m9q4x1pzd.json` is
  rewritten canonically on folder → `.lila`, `.lila` → folder, folder → folder, and `.lila` →
  `.lila` Save As without `preserved` (ran by the reviewer of this contract, 2.0.0-alpha.2).
- **Kept entries of a folder** are, for this rule, **the files under the layout that the reader
  did not load**: under the reserved directories `attachments/`, `maps/`, `analysis/`,
  `dashboards/` and `records/`, every file the reader did not load — today all of them; under
  RM-02, in `maps/`, an excluded map (a newer `formatVersion`, a broken file, a name outside its
  grammar) and any foreign file; `processes/<slug>/process.json`; and the catalog and process files
  the reader excluded as broken or unreadable. **Not** "everything under `maps/`": a map that was
  loaded is part of the document, as it is in an archive, where a loaded map is not in
  `LilaPreserved.entries`. Deleted in the session, it is removed by the next save in place and not
  carried by a copy; unchanged, it is written with its original bytes (above). **Other foreign
  files of a folder — a `README.md`, `.git/`, anything else the writer does not own — are not
  carried into a `.lila` and are not copied to another folder**; they stay where they are,
  untouched. From a `.lila` to a folder every kept entry of the archive is written as a file,
  including the ones this build does not understand.
- **Litter is never a kept entry**, under any directory and in either container: operating-system
  litter and writers' leftovers (RM-01 § 1.4; `isLitter` in `lila.ts`) are not carried by a copy and
  not reported. `maps/.DS_Store` is not carried, as `isLitter` already drops it from an archive
  today.
- **Kept entries are placed as `placeKept` places them** (`lila.ts`), in both containers, and a
  folder writer does not invent a placement of its own: on a version fold an entry moves with its
  process; an entry the document now writes itself gives way to it; an entry held by a deleted
  process refuses the save (`LILA-ENTRY-PATH`), as today.
- **Names that collide in a folder.** Before a copy **into a folder** writes anything, every entry
  name it would write — document files and kept entries alike, as whole paths, with empty and `.`
  segments collapsed as the folder writer collapses them (`maps//x.json` is `maps/x.json`) — is
  compared after `normalize('NFC')`, then lower, upper and lower case, then `normalize('NFC')`
  (#815: lower case alone misses names macOS stores as one file, such as `ß`/`ss`, `ſ`/`s`,
  `ς`/`σ` and `ﬁ`/`fi`; the rule also folds dotless `ı` into `i`, which macOS keeps apart, a
  harmless refusal). A name also collides with every folder of another name (`maps/a` and
  `maps/A/b.json`). If two names collide (`maps/map-a.json` and `maps/Map-A.json`; `é` composed
  and decomposed; `maps/Straße.json` and `maps/Strasse.json`), the copy is **refused** and nothing is
  written: `LILA-NAME-CLASH`, a `ProjectFormatError` shown as `E-NOMBRE-DUPLICADO`, with the text
  `the copy to a folder was not written: "<first>" and "<second>" would be the same file on many
  systems (they differ only in letter case or Unicode form). Rename or remove one of them in the
  source, then save again.` — `<first>` and `<second>` the two entry names as found, the first
  colliding pair in the canonical order of § 2.7. Nothing is renamed automatically. The check runs
  on every platform, Linux included, so the same repository behaves the same everywhere. A copy
  from `.lila` to `.lila` is not affected: ZIP entry names are compared exactly. Today both names
  survive a decode, and writing both as files on a case-insensitive file system keeps one and loses
  the other with no error (ran by the reviewer of this contract, on macOS).
- **"Without attached files"** (§ 9.3) is the copy rule minus exactly the entries under
  `attachments/` — referenced, V5 and V6 alike — and nothing else.
- **A save in place that cannot get the kept entries refuses.** If reading the open archive being
  overwritten fails for any reason other than the file not existing, the save is refused and
  nothing is written (§ 10.1). An engine caller of `writeLilaFile` that passes no kept entries
  and writes over an archive of the same project is in place: that archive's entries are the kept
  entries, `saveAs` or not.
- **The one exception is the autosave copy.** `recovery.lila` is not a repository to open
  elsewhere; it holds the document only and records where the rest is (§ 11).

| Path | Rule | Referenced attachments | V5 | V6 | Other kept entries | Hash verified | On a mismatch |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Save a `.lila` in place — desktop, CLI, MCP | In place | Stay | Stay | Stay | Stay | New entries only | — |
| Save a folder in place | In place | Stay | Stay | Stay | Stay (untouched on disk) | New entries only | — |
| Browser Save to the remembered file handle | In place | Carried from memory | Carried | Carried | Carried | New entries only | — |
| Browser Save by download, or to a newly picked file | Copy | Carried | Carried | Carried | Carried | Yes | Copied as found, reported |
| Browser Save after a reload | Copy | Carried from IndexedDB | Carried | Carried | Carried | Yes | Copied as found, reported |
| Save As `.lila` → `.lila` | Copy | Carried | Carried | Carried | Carried | Yes | Copied as found, reported |
| Save As `.lila` → folder | Copy | Carried | Carried | Carried | Carried, as files | Yes | Copied as found, reported |
| Save As folder → folder | Copy | Carried | Carried | Carried | Kept entries of the folder carried; other foreign files left behind | Yes | Copied as found, reported |
| Save As folder → `.lila` | Copy | Carried | Carried | Carried | Kept entries of the folder carried; other foreign files left behind | Yes | Copied as found, reported |
| First Save of a restored `recovery.lila`, to the source path | In place | Stay; staged ones written | Stay | Stay | Stay | New entries only | — |
| First Save of a restored `recovery.lila`, elsewhere | Copy, from the source `recovery-source.json` names | Carried | Carried | Carried | Carried | Yes | Copied as found, reported |
| `lila project copy` | Copy | Carried | Carried | Carried | Carried | Yes | Copied as found, reported (`attachmentsDamaged`) |
| "Save a copy without attached files…", `lila project copy --without-attachments` | Copy minus `attachments/` | Omitted | Omitted | Omitted | Carried | — | — |
| Autosave (`recovery.lila`) | Exception | Not carried | Not carried | Not carried | Not carried | — | — |

A staged attachment reaches a container through whichever of these rows the save is; it was
hashed when it was staged and is verified again as it is written.

**Today (2.0.0-alpha.2)** only part of this holds:

| Path | Today |
| --- | --- |
| Save a `.lila` in place — desktop, CLI, MCP | Kept entries carried: read from the file inside its lock (ran) |
| Save a `.lila` in place — browser, same session | Carried from memory (read) |
| Save in the browser after a reload | **Every kept entry dropped** (read, § 5.3) |
| Save a folder in place | Untouched: the writer only touches its own files (ran) |
| Save As `.lila` → `.lila`, desktop, same session | Carried (#690, `writeLilaKeeping`) (ran at the engine: with `preserved` passed) |
| Save As `.lila` → `.lila` when the kept entries are not passed — after a restart, after restoring `recovery.lila`, or any engine caller | **Dropped, even over the same file** (ran: `writeLilaFile` with `saveAs` over the archive it was read from writes it back without its kept entries) |
| Save As `.lila` → folder | **Dropped silently**; the copied document still names the file (ran) |
| Save As folder → another folder | **Dropped silently** (ran) |
| Save As folder → `.lila` | **Dropped silently**: the folder reader never reads the bytes (ran) |
| Save over an archive that cannot be read back | **The archive is overwritten without its kept entries** (§ 10.1, ran by the reviewer of this contract) |
| Autosave copy (`recovery.lila`) | No kept entries for a repository the desktop opened (read: the renderer encodes it and holds none) |
| A `.lila.json` from the earlier demo | No bytes; a legacy input only: opens with every attachment `missing` |

Every "dropped" row loses `maps/`, unknown entries and unreadable scenarios exactly as it loses
attachments (ran with `notes.md`; the reviewer ran `maps/m.json`), and the same code is in 1.0.2
for the entries it keeps since #725.

### 9.2 Paths that write something else

None of these includes, links or lists an attachment, today or under this contract; their output
for a given input **must** stay byte for byte what it is (§ 13):

| Path | Code |
| --- | --- |
| Process document, Word and HTML — app, `lila export doc`, `export_document` | `packages/engine/src/process-document.ts`, `exportDocument` in `project-fs/exports.ts`, `exportarDocumento` in `apps/web/src/App.tsx` |
| Role report, Word and HTML | `buildRoleReport`, `exportarInformeRol` |
| RACI, CSV and XLSX — app, `lila process raci --csv`, `get_raci_matrix` | `raciCsv`, `exportarRaci` |
| Results: XLSX, CSV folder, JSON, event log — app, `lila export results`, `export_results`, `run --json`, `compare --xlsx` | `exportResults` |
| Diagram: SVG, PNG, PDF, print — app, `lila export diagram`, `export_diagram` | `exportDiagram`, `exportarImagen` |
| BPMN of a process, scenario JSON, scenario sheet template | `get_process_bpmn`, `export_scenario_template` |
| The phone and tablet viewer | `apps/web/src/Visor.tsx` |

- **The process document names documents by their catalog name** (#756) and that is all. It does
  not list file names, embed images or link to files: a link to a local path breaks as soon as the
  document is sent, and leaks the path. Whether it should list file names is owner decision 4.
- **The HTML export must never inline attachment content** — not as a data URL, not as an `<img>`,
  not as text. An attachment is user-supplied content of unknown origin; the HTML document is
  opened in a browser.
- **The viewer** reads the whole `.lila` into memory today (`readLila` in `Visor.tsx`, read), which
  on a phone means inflating every attachment it will never show. Under this contract it decodes
  with `attachments: 'skip'` (§ 5.1) and shows nothing about attachments.

### 9.3 Sharing, and "leave attachments out"

- **There is no sharing feature today**: no "share" command exists in the app (read: `App.tsx`, the
  strings catalogs). Sharing a repository is handing somebody its `.lila`, written by Save or
  Save As. Under § 9.1 that file **includes attachments by default** (owner decision of 2026-10-14,
  stands).
- **Leaving them out is a new, explicit command**, not an option of Save: "Save a copy without
  attached files…" writes a `.lila` to a path the user chooses and **does not** become the open
  repository (unlike Save As, which moves the desktop's watcher and the browser's file handle). It
  omits exactly the entries under `attachments/` (§ 9.1). In the copy every document keeps its
  `attachment` field and shows the file as not included. Opening such a copy is V2 for each
  document: no `problems`, no warning beyond the documents' own state.
- A copy without attachments that is later saved keeps its fields. Attaching the same file again
  restores the same entry, because the name is derived from the content.
- For agents: `lila project copy <in.lila> --out <out.lila> --without-attachments` (§ 15).

## 10. ZIP limits and performance

### 10.1 What the archive can hold

Two things bound a `.lila`, and today neither is checked:

- **The writer** is fflate's `zipSync` (`encodeLila`, `packages/engine/src/project/lila.ts`), which
  writes 32-bit sizes and offsets and a 16-bit entry count and has **no ZIP64**.
- **The reader** reads the file whole: `readLilaFile` and `existingProject`
  (`packages/engine/src/project-fs/lilaFile.ts`) use Node's `readFile`, which refuses a file of
  2,147,483,648 bytes or more (`ERR_FS_FILE_TOO_LARGE`). This is the smaller bound.

Run against both built engines (fflate 0.8.3, Node 24.16.0):

- **70,000 kept entries:** `encodeLila` succeeds; the entry count wraps (70,000 mod 65,536), and
  decoding the archive returns 4,464 kept entries. The rest are silently unreachable.
- **Three stored entries of 1.5 GiB (4.5 GiB):** `encodeLila` succeeds and returns about 4.83 GB;
  `decodeLilaArchive` of the result throws `LILA-ENTRY-PATH` (an entry name read from a wrapped
  offset), and fflate's own reader returns entries with empty names read from the wrapped offsets:
  `unzipSync` returns one entry named `""`, and offers three, all named `""`, to a filter (ran by
  the reviewer of this contract, 4,831,838,488 bytes).
- **Two stored entries of 1.1 GiB (2,362,233,056 bytes, under every ZIP limit):** `writeLilaFile`
  succeeds; `readLilaFile` then throws the raw `ERR_FS_FILE_TOO_LARGE`, with no `E-…` code. Worse,
  a later save in place over that file **succeeds and writes 572 bytes**: `existingProject` turns
  any read error into "no project there", so the save goes on without the kept entries. (This case
  was run by the reviewer of this contract, on 2.0.0-alpha.2 and on 1.0.2.)

So today a save can write an archive nobody can read, and a save over one destroys it. Both are
defects of the current code, with or without attachments. This contract requires:

- **Every archive writer refuses** (`LILA-ARCHIVE-LIMIT`, shown as `E-LIMITE-ARCHIVO`) when **the
  byte length of the encoded archive** would be 2,147,483,648 or more, or when **its entry count**
  — every entry of the archive, the manifest included — would be 65,535 or more. Both are measured
  on the archive as it would be written (local headers, entry data as stored or compressed, central
  directory and end record), after the entries are encoded and **before the output is assembled or
  anything touches the disk**; the file on disk is untouched. A writer may refuse earlier when the
  stored entries alone already reach a limit. Strictly below 65,535 and far below 4,294,967,295
  also keeps the archive clear of the values other tools read as "look for a ZIP64 record".
  When the refused save is in place, the message tells the user that a folder has no such limit:
  `This project would be too large for a .lila file (2 GiB and 65,535 entries at most); nothing
  was written. Saving it as a folder has no such limit.`
- **Every archive reader refuses a file of 2,147,483,648 bytes or more** with the same code, from
  its size, instead of a raw system error.
- **A save whose read of the existing archive fails refuses.** `existingProject` returns "nothing
  there" only when the file does not exist. Any other failure — too large, unreadable, not a ZIP,
  a manifest this build cannot interpret — refuses the save with that failure's code and writes
  nothing. Only a save **in place** of the open archive refuses this way: a Save As onto an
  existing file that cannot be read or is not a ZIP, once the user confirmed replacing it,
  **replaces** it — it is a destination, not this project's archive, and the copy carries the open
  repository's own kept entries (§ 9.1).
- **The ceiling of each `limits` member is 1 GiB** (§ 2.5): a repository at its own attachment limit
  then still leaves a gibibyte for its models, runs and other kept entries before the archive limit.
- No single entry can approach the limits while `attachmentBytes` ≤ 1 GiB.
- **The folder form has neither limit.** A folder whose content does not fit is refused, with
  `E-LIMITE-ARCHIVO`, only when it is written as a `.lila`.
- A reader that takes the archive in pieces would lift the 2 GiB bound; it is out of scope (§ 20).

### 10.2 What was measured

One machine, **not** the reference hardware of RM-01 § 9.2: Apple M4 Pro, 24 GB, macOS (Darwin
27.2.0), Node 24.16.0, the built engine of 2.0.0-alpha.2, fflate 0.8.3. A synthetic repository with
one process and 100 attachments of 2 MB of random bytes (200 MB, incompressible like real PDF, DOCX
or JPEG). Median of five runs:

| Operation | Median |
| --- | --- |
| `encodeLila`, in memory | 380 ms |
| `decodeLilaArchive`, whole archive | 16 ms |
| `readLilaFile`, from disk | 33 ms |
| `writeLilaFile`, save in place (re-reads the file for its kept entries, encodes, writes, renames) | 442 ms |
| An agent write of one object (`update_catalog_object`: open, lock, re-read, encode, write) | 449 ms |
| SHA-256 of 20 MB, `crypto.subtle` / Node `crypto` | 7 ms / 7 ms |
| SHA-256 of all 100 entries | 63 ms |

What these numbers do and do not say:

- **Every save re-encodes the whole archive today**, attachments included: the cost of a save grows
  with the attachments, not with the change. Stored entries are not compressed, but each one is
  copied and its CRC-32 computed again.
- RM-01 § 9.3's budget for "Save after changing one object" in a `.lila` — 3 s on hardware A, 5 s on
  B — is **plausible and unproven**: 0.44 s on a much faster machine, in Node. It was not measured
  on an M1 with 8 GB, on Windows, in Electron, or in a browser tab, and this contract does not
  promise it.
- **In the browser the encode runs on the main thread** (`encodeProject` in `BrowserStore`): about
  0.4 s of blocked input per save at 200 MB on this machine, more on the reference hardware. The
  desktop autosave is not affected: the renderer holds no attachment bytes, so `recovery.lila`
  stays small.
- **Memory was not measured per operation.** By reading `zipSync`: a save holds the entries and the
  whole output at once, so about twice the attachment total, plus the file's buffer when the kept
  entries are re-read from disk.
- If a budget fails on the reference hardware, the remedy is the one RM-01 § 5.3 already names —
  build the new archive from the changed entries plus the untouched ones copied as they are — which
  needs a ZIP writer that fflate's `zipSync` is not (§ 20). It is not part of this contract.

## 11. Autosave and recovery

- **Desktop.** RM-01 § 7 stands: `recovery.lila` holds the document without kept entries. What
  makes that safe is that every byte is somewhere else that survives a crash: a staged attachment
  in the staging folder (§ 5.2), every other kept entry in the container the repository was opened
  from.
- **The recovery copy must remember its source.** Today it does not (read: `restaurarCopia` in
  `App.tsx` — "the copy does not remember where the project came from"): a restored repository
  opens with no file behind it, its first Save is a Save As, and the main process, restarted, has
  no kept entries for it — so that Save As writes a `.lila` without them, **over the original
  if the user picks it** (§ 9.1, ran at the engine). Under this contract the main process writes,
  beside `recovery.lila`, `recovery-source.json`:
  `{ "version": 1, "project": <sha256 of project id>, "source": <absolute path or null> }`. On
  restore it re-authorizes that path, reads the kept entries from it, and the bytes its objects were
  read from (`objects`), into the session byte store (for a `.lila`) or lists them (for a folder),
  and treats a Save to that same path as in place. The staging folder of that project is not deleted
  at launch. `recovery-source.json` is written and removed with `recovery.lila`.
- **If the source is gone or is no longer that project** (moved, deleted, replaced, an unsaved
  repository), the restore says which kept entries it could not find, by name; attachments only
  the source held show as not included; staged ones are still there. The restore never fails
  because of a kept entry.
- **A `recovery.lila` written by an older build** is a whole project and restores as today.
- **Browser.** The `localStorage` mirror restores the document; the IndexedDB byte store restores
  every kept entry (§ 5.3). An attachment entry that is not there is `missing`.

## 12. Compatibility on open

Which `version` a file with attachments carries: **3**, always. A `document` object makes the
catalog non-empty, and any entry under `attachments/` is a reserved name; either forces version 3
(`formatVersionOf` in `upgrade.ts`, `readOtherEntry` in `lila.ts`, `readCatalog` in `projectIO.ts`).
No new version: a version 3 reader that does not interpret attachments keeps both the field and the
entries (below), which is the rule of RM-01 § 1.4.

| Input | 1.0.x (1.0.2) | 2.0.0-alpha.2 |
| --- | --- | --- |
| Version 3 `.lila` with a document and its attachment | Refused: `LILA-MANIFEST`, "declares version 3; this reader understands versions 1 and 2" (ran). Nothing is written. | Opens. The field is kept in its canonical place after `url` (it is in `TYPE_FIELDS`), with no validation at all; the entry is kept silently (ran). Save in place writes both back, the entry stored (level 0), after the catalog, identical bytes on a second save (ran). |
| Version 3 folder with the same | Refused: `E-MANIFEST` (ran) | Opens; `attachments/` is not read, only noticed. Save in place leaves it alone (ran). |
| Version 1 or 2 `.lila` with an `attachments/` entry added by hand | Opens as version 1 or 2; the entry is reported ("not understood by this version; kept as is") and written back, stored, at the same version (ran) | Opens **as version 3** without a report; the next save writes version 3 — a version 1 file moves its process into `processes/<slug>/` (ran) |
| Version 1 folder with an `attachments/` folder added by hand | Opens as version 1; the folder is ignored and left alone (ran) | Opens as version 3; a save rewrites the folder as version 3 and leaves `attachments/` alone (ran) |
| A document whose `attachment` is malformed (`42`) | — (version 3 is refused) | Loaded, no problem reported, the value written back (ran) |
| `limits` with an invalid member | — | Reported in `problems`, kept and written back (ran) |
| Then: a save that § 9.1 calls a copy | Kept entries of #725 dropped on the same paths (ran by the reviewer) | **The bytes are dropped silently** (§ 9.1, ran) |
| Then: delete the document | — | The object goes; the entry stays, unreferenced (ran) |
| Then: `update_catalog_object` with `attachment` | — | Ignored silently: `changed: false` (ran). `create_catalog_object` with it creates the object without the field (ran) |

What this means for the version (orchestrator decision 1): 2.0.0-alpha.2 does not **corrupt** an
attachment by editing around it — a save in place keeps field and entry byte for byte, and under
§ 4.3 a build that does not interpret a field still counts it as a reference — so version 3
stands. What 2.0.0-alpha.2 does is **lose kept entries from a copy**, and in three cases (the
browser after a reload, a restored recovery copy saved over its original, a save over an archive
too large to read back) from the original. It is not published, and no published build reads
version 3. This contract therefore requires that **no build that reads version 3 is published
until every kept entry survives every save path of § 9.1** (owner decision 5; slices 1–4 of § 21).
RM-02 depends on the same rule for `maps/`. A new format version would not help, since the same
build would be its first reader.

A repository written under this contract opens in 2.0.0-alpha.2 as the first row says, with the
losses of the last rows.

## 13. Byte-identical outputs

What must stay byte for byte what it is once this contract is built:

- **Repositories without attachments.** A version 1, 2 or 3 `.lila` or folder that has no
  `attachment` field and no name under `attachments/`, opened and saved in place without changes,
  gives the bytes it gives today — the guarantee of RM-01 § 8 and of the frozen archives in
  `packages/engine/test/fixtures/released-lila/`, which are not regenerated. Nothing of this
  contract is written into such a repository: no `limits`, no `attachments/` directory entry in an
  archive, no empty `attachments/` folder on disk. Its `problems` are the ones it has today.
- **Repositories with attachments, no attachment operation.** A save in place writes the bytes
  2.0.0-alpha.2 writes today (ran, § 2.7): the same entry order, attachment entries stored, an
  untouched document object with the bytes it was read from (`sameObject` in `lila.ts`), a field
  that is not valid (V1) and a name outside the grammar (V6) written back as found.
- **Every export of § 9.2**, for every input, with or without attachments.
- **Every CLI command and MCP tool that does not know attachments** (§ 15) leaves every entry it
  does not touch byte for byte. Acceptance: a version 3 fixture with two documents sharing one
  entry, one unreferenced entry, one name outside the grammar, one `maps/` entry and one unknown
  entry goes through each writing command and tool, and every non-touched entry is compared.
- **Reading outputs of agents.** `get_catalog_object` and `lila catalog show --json` gain
  `attachmentState` only on an object that has an `attachment` field; `get_project` and
  `lila project show` gain the attachment summary only when the repository has such a field or a
  name under `attachments/`. Otherwise their output is identical.

What changes on purpose, against 2.0.0-alpha.2:

- `problems` gains the lines of V1, V3, V5 and V6 for repositories that have those situations.
- Deleting a document removes its entry at that save when § 4.3 says so.
- `create_catalog_object` and `update_catalog_object` refuse an `attachment` member instead of
  ignoring it.
- A `limits` member above 1,073,741,824 is reported as invalid (and still written back as found).
- Every copy of § 9.1 carries every kept entry; the ones that dropped them no longer do. Every copy
  writes an unchanged object or map with the bytes it was read from, instead of canonically.
- A copy into a folder whose entry names collide case-folded and NFC-normalised is refused
  (`E-NOMBRE-DUPLICADO`) instead of losing one of them.
- An archive at or above the limits of § 10.1 is refused instead of written, and a save over an
  archive that cannot be read is refused instead of overwriting it.

## 14. Engine surface (sketch)

Names and shapes for the issues to state acceptance against; not code that exists. The format half
goes in `packages/engine/src/project/attachments.ts`, browser-safe; the disk half in
`packages/engine/src/project-fs/`.

```ts
/** extension → mediaType. A Map: never a plain-object lookup (§ 3). */
export const ATTACHMENT_TYPES: ReadonlyMap<string, string>;
export const PREVIEWABLE: ReadonlySet<string>;              // png, jpg, jpeg, gif, webp
export const PREVIEW_BYTES = 20_971_520;                     // § 5.2
export const DEFAULT_LIMITS: { readonly attachmentBytes: 20_971_520; readonly repositoryBytes: 209_715_200 };
export const MAX_LIMIT = 1_073_741_824;                      // of each `limits` member
export const ARCHIVE_BYTES = 2_147_483_648;                  // an archive must be smaller
export const ARCHIVE_ENTRIES = 65_535;                       // an archive must have fewer

export interface AttachmentRef {
  readonly file: string;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly sha256: string;
}
export type AttachmentState = 'present' | 'missing' | 'damaged' | 'invalid';
export type AttachmentRefusal =
  | 'too-large' | 'repository-full' | 'type-not-allowed' | 'no-extension' | 'empty' | 'name'
  | 'not-a-document' | 'unreadable' | 'no-attachment' | 'invalid' | 'missing' | 'hash-mismatch'
  | 'not-openable';
/** A new class, code 'LILA-ATTACHMENT'; `problem.reason` is an AttachmentRefusal. */
export class AttachmentError extends Error {}

export function attachmentExtension(name: string): string | null;
export function attachmentPath(sha256: string, name: string): string;
export function isAttachmentEntry(entryName: string): boolean;
export function attachmentProblem(value: unknown): string | null;            // V1: one of the texts of § 2.6
export function attachmentOf(object: CatalogObject): AttachmentRef | null;   // null: none, or invalid
/** Total (§ 2.3): never throws, never returns an empty or unsafe name. */
export function safeExportName(name: string, entryName: string): string;
export function limitsOf(document: ProjectDocument): { attachmentBytes: number; repositoryBytes: number };
export function sha256Hex(bytes: Uint8Array): Promise<string>;               // crypto.subtle, browser and Node

/** What is there: names and sizes only, from the ZIP directory or a directory listing. */
export interface AttachmentEntry { readonly file: string; readonly size: number }
/** A `catalog/**/*.json` file of any type folder that was not loaded, as text (§ 4.3). */
export interface UnloadedCatalogFile { readonly file: string; readonly text: string }

/** The entry names `text` refers to (§ 4.3): by its `attachment` field if it is JSON, by any 64-hex run if not. */
export function attachmentReferences(text: string, entries: Iterable<AttachmentEntry>): readonly string[];

export interface AttachmentIndex {
  /** By document id (a Map: `constructor` is a valid id). */
  readonly documents: ReadonlyMap<string, { readonly ref: AttachmentRef | null; readonly state: AttachmentState }>;
  /** Entry name → what refers to it: object keys (`<type>/<id>`) and unloaded file names. */
  readonly uses: ReadonlyMap<string, readonly string[]>;
  readonly unreferenced: readonly string[];   // V5
  readonly foreign: readonly string[];        // V6
  readonly bytes: number;                     // what counts against repositoryBytes (§ 2.5)
  readonly problems: readonly ProjectProblem[]; // V1, V3, V5, V6
}
export function attachmentIndex(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, unloaded?: Iterable<UnloadedCatalogFile>,
): AttachmentIndex;

/** Throws AttachmentError. Everything § 6.1 can check without the content. */
export function checkNewAttachment(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, file: { readonly name: string; readonly size: number },
): void;

/** Sets the field of document `id`; pure. `entry` says whether new bytes have to be stored. */
export function attachFile(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>,
  request: { readonly id: string; readonly baseRevision: number; readonly name: string; readonly size: number; readonly sha256: string },
): CatalogOperationResult & { readonly entry: { readonly file: string; readonly isNew: boolean } };
export function detachFile(document: ProjectDocument, request: { readonly id: string; readonly baseRevision: number }): CatalogOperationResult;

/**
 * § 4.3, conditions 1 and 2: which entries a save in place may remove. `unloaded` is every
 * `catalog/**/*.json` file, of any type folder, that was not loaded — for a folder, as listed from
 * `catalog/` inside the commit (condition 3). An entry in doubt is in `keep`.
 */
export function settleAttachments(
  baseline: ProjectDocument | null, document: ProjectDocument,
  entries: Iterable<AttachmentEntry>, unloaded: Iterable<UnloadedCatalogFile>,
): { readonly keep: readonly string[]; readonly remove: readonly string[]; readonly notIncluded: readonly string[] };
/** The explicit clean-up of § 4.3: the V5 entries, under the same definition. */
export function pruneAttachments(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, unloaded: Iterable<UnloadedCatalogFile>,
): { readonly remove: readonly string[] };

/** Bytes checked against `ref` (V3, V4). Throws AttachmentError. */
export function verifyAttachment(ref: AttachmentRef, bytes: Uint8Array): Promise<void>;

// Changes to what exists
export function decodeLilaArchive(bytes: Uint8Array, options?: { readonly attachments?: 'read' | 'skip' }): DecodedLila;
// encodeLila: throws ProjectFormatError('LILA-ARCHIVE-LIMIT') per § 10.1.
/** § 9.1: the first pair of names (canonical order) that collide after NFC and case folding, or null. */
export function folderNameClash(names: Iterable<string>): readonly [string, string] | null;
// createCatalogObject / updateCatalogObject: an `attachment` member in the request is `unknown-field` (§ 4.2).
// deleteCatalogObject: unchanged; the caller settles the entries with settleAttachments.
```

Disk half (Node only):

```ts
// project-fs/attachments.ts — a .lila, for the CLI and the MCP server
export function attachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; path: string; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function detachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function extractLilaAttachment(request: LilaCatalogTarget & { id: string; out: string; overwrite?: boolean }): Promise<{ file: string; bytes: number }>;
export function lilaAttachmentList(request: LilaCatalogTarget & { verify?: boolean }): Promise<AttachmentIndex & { damaged: readonly string[] }>;
export function copyLilaProject(request: { file: string; out: string; withoutAttachments?: boolean; overwrite?: boolean }):
  Promise<{ file: string; attachmentsNotIncluded: readonly string[]; attachmentsDamaged: readonly string[] }>;

// projectIO.ts — a folder, for the desktop
/**
 * The kept entries of a folder (§ 9.1): the files under the layout the reader did NOT load, names
 * and sizes; litter dropped under every directory; symlinks excluded and reported.
 */
export function listKeptEntries(dir: string): Promise<AttachmentEntry[]>;
export function readKeptEntry(dir: string, name: string): Promise<Uint8Array>;
/**
 * writeProjectFolder gains: the kept entries a copy carries, where their bytes come from, the
 * original bytes of loaded objects (and maps) to write when unchanged, and the baseline. A copy
 * calls folderNameClash on every name first and throws LILA-NAME-CLASH before writing anything.
 */
export interface WriteProjectOptions {
  readonly kept?: {
    readonly names: readonly string[];
    readonly source: (name: string) => Promise<Uint8Array | null>;
    /** As LilaPreserved.objects: entry name → the bytes it was read from, from either container. */
    readonly objects: ReadonlyMap<string, Uint8Array>;
    readonly baseline: ProjectDocument | null;
  };
}
export interface WriteReport {
  readonly attachmentsWritten: readonly string[];
  readonly attachmentsRemoved: readonly string[];
  readonly attachmentsNotIncluded: readonly string[];
  readonly attachmentsDamaged: readonly string[];
}
```

Desktop channels (`apps/desktop/src/bridge.ts`). No argument is a path or a file name:

```ts
/** `dir`: the already-authorized project path, or null for a repository never saved. */
interface AttachmentTarget { readonly project: string; readonly dir: string | null; readonly id: string; readonly sha256: string }

// lila:stageAttachment — the dialog, the checks and the copy happen in the main process
stageAttachment(request: { readonly project: string; readonly dir: string | null }): Promise<AttachmentRef | null>;
// lila:openAttachment — resolves once the file was handed to the operating system
openAttachment(target: AttachmentTarget): Promise<void>;
// lila:exportAttachment — the path written, or null when the dialog was cancelled
exportAttachment(target: AttachmentTarget): Promise<string | null>;
// lila:readAttachment — raster images up to PREVIEW_BYTES only
readAttachment(target: AttachmentTarget): Promise<Uint8Array>;
// lila:readProject / lila:openRecent — the answer gains
readonly attachments?: readonly AttachmentEntry[];
// lila:writeProject — resolves to a WriteReport instead of nothing
```

- `dir` is the project path the renderer already holds and the main process already authorized
  (`requireAuthorizedDir`), as in `lila:writeProject` today; it is not a path to a file. `null`
  skips that check and limits the lookup to the staging index (§ 5.2).
- The main process resolves `AttachmentTarget` by the lookup of § 5.2, in its order: the open
  container's `catalog/document/<id>.json` as last read or written, then the staging index record
  for (`id`, `sha256`), then refusal `missing`. The staging index is
  `{ id: string; sha256: string; file: string; name: string }[]` on disk, held as a `Map` keyed by
  the pair; records for entries a save removed are kept until the repository is closed.
- `LilaPreserved` keeps carrying the kept bytes of an archive (§ 5.1); no parallel structure is
  added. The folder reader fills the same shape — `entries` with the kept entries of § 9.1 (listed,
  read when a copy needs them), `objects` with the bytes each loaded catalog object, and under
  RM-02 each loaded map, was read from — so every writer, archive or folder, writes an unchanged
  object with its original bytes (`sameObject`) on every path of § 9.1. `writeLilaFile` changes as
  § 9.1 and § 10.1 say: the same project's archive is the source of the kept entries when none are
  passed, and a failed read of it refuses.
- **Folder commit order** (RM-01 § 7 stands): new files first — attachments and carried kept
  entries have names that overwrite nothing in an in-place save, so a crash leaves at most an
  unreferenced entry — then objects and process files, then the manifest, then the removals, after
  the fresh listing of § 4.3. `commitWithRollback` is used unchanged.
- A folder's kept entries are regular files: a symlink under a reserved directory is excluded and
  reported, like one under `catalog/` today (`readCatalog`).
- **The desktop's watcher** (`relevantProjectFile` in `apps/desktop/src/projectWatcher.ts`) counts
  only `catalog/<type>/*.json`, models, scenarios and the manifest today (read). Under this contract
  `attachments/<entry name>` is a project file too, so a `git pull` that brings an attachment offers
  the reload.

## 15. Agents: CLI and MCP

The minimum, decided:

| | CLI | MCP |
| --- | --- | --- |
| Preserve kept entries on every write | Yes — today (ran) | Yes — today (ran) |
| Read metadata | `lila catalog show` prints the field today; it gains the state | `get_catalog_object` returns the field today; it gains `attachmentState` |
| Repository summary | `lila project show`: count, bytes, missing, unreferenced | `get_project`: the same numbers |
| List and verify | `lila catalog attachments <project.lila> [--verify] [--prune]` | — |
| Attach a file | `lila catalog attach <project.lila> <id> --file <path> --base-revision n` | **No** (owner decision 2) |
| Detach | `lila catalog detach <project.lila> <id> --base-revision n` | **No** |
| Extract one | `lila catalog extract <project.lila> <id> --out <path>` | **No** |
| Copy, with or without attachments | `lila project copy <in.lila> --out <out.lila> [--without-attachments]` | **No** |
| Limits | `lila project limits <project.lila> [--attachment-bytes n] [--repository-bytes n]` | **No** |

- **The MCP server never returns or accepts bytes**, and in this version never reads a file from a
  path to attach it. A tool that takes any local path and puts that file into an archive made to be
  shared is the shape of an exfiltration: an agent steered by text it read could pull a file off the
  user's disk into a repository. The CLI is run by a person, or by an agent that already has a
  shell. Adding `attach_document_file` later is an additive change.
- `update_catalog_object` and `create_catalog_object` refuse an `attachment` member, whatever its
  value (§ 4.2); their MCP input schemas declare the member so the refusal is reached.
  `delete_catalog_object` settles the entry and reports `attachmentsRemoved`.
- Every other writing tool — `patch_scenario`, `run_simulation` with `saveRun`, `create_process`,
  `edit_process`, `annotate_element`, `import_scenario_sheet`, `put_process_bpmn`, the rename and
  delete of processes and scenarios, `define_attribute` — leaves fields and entries byte for byte,
  as RM-01 § 8 requires and as they do today through `writeLilaFile`.
- `--dry-run` on `attach`/`detach` reports what would change and writes nothing.
- **Codes.** `LILA-ARCHIVE-LIMIT` and `LILA-NAME-CLASH` are `ProjectFormatError`s and join `CODES`
  in `lilaFile.ts` as `E-LIMITE-ARCHIVO` and `E-NOMBRE-DUPLICADO`. `LILA-ATTACHMENT` is a new
  error class, mapped to `E-ADJUNTO` beside `CATALOG_CODES` (which is keyed by `CatalogErrorCode`
  and stays as it is).

## 16. Security

- **Never executed.** The app does not run, import, render as HTML, or evaluate an attachment.
- **Allowlist by extension**, checked when a file is added and again when it is opened (§ 2.4) —
  on the desktop **in the main process**, against the extension of the entry name. Content is never
  sniffed; `mediaType` and `name` never decide anything.
- **Preview: raster images only** — `png`, `jpg`/`jpeg`, `gif`, `webp` — up to 20,971,520 bytes,
  through an `<img>` whose source is a `Blob` URL with the media type of the allowlist. Nothing else
  is rendered inside the app: no PDF viewer, no text view, no Office preview.
- **SVG is opaque**: stored, exported, opened by the operating system, never drawn by the app (an
  SVG can carry script and external references).
- **Opening on the desktop** uses `shell.openPath`, which hands the file to whatever program the
  operating system associates with its extension. The risks and the rules that contain them:
  - only extensions of the allowlist are opened, so nothing the system would *run* is ever passed
    (the list has no executable, script, shortcut or archive format);
  - the renderer sends a document id and a hash, never a name or a path (§ 5.2); the main process
    builds the path itself: a fresh folder under the system's temporary directory, plus
    `safeExportName`, whose extension is always the entry's — so a `name` of `report.pdf.exe`, or
    one with a right-to-left override, cannot change which program opens the file;
  - the file is written read-only, after its hash is verified, and the temporary folder is removed
    when the app quits;
  - a macro-enabled or legacy Office format is not on the list (RM-01 § 6); a `docx` or `xlsx` can
    still carry external links and a `pdf` can carry script, which the program that opens them
    handles — the app shows the file's name, size and origin (the repository) and no more.
- **Opening in the browser is a download**: an `<a download>` on a `Blob` URL, with
  `safeExportName`. The app never navigates to an attachment and never opens it in a tab of its own
  origin, where an HTML or SVG file would run with the app's storage. The `Blob` of a download is
  typed `application/octet-stream`.
- **File names are data, and a received repository may hold any.** They are never refused on read
  (§ 2.3); `safeExportName` is total and is applied wherever a name leaves the repository. In the
  app a name is shown as text, with control and bidirectional characters removed.
- **Entry names** are safe by grammar, and `assertSafeEntryName` (`lila.ts`) still refuses `..`,
  absolute paths, drive letters and backslashes in any archive.
- **The staging folder** is named by a hash, never by the project id (§ 3).
- **Exports never inline attachment content** (§ 9.2).
- **No scanning.** Lila does not check attachments for malware; a repository received from somebody
  else carries whatever they put in it.

## 17. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-07 (base
`https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/`). *Documented* means the page states
it; *inferred* is our reading; "not found" means not found in the pages read.

| Capability | ADONIS 19.1 | Lila, and where it differs on purpose |
| --- | --- | --- |
| A file becomes a Document object | Documented ([condms-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/condms-00000/)): dragging a file onto the Object Catalogue creates a Document whose "Referenced document" attribute holds it; an existing Document gets one with "Attach file" | Same model: the bytes belong to a `document` object. The picker, not drag and drop, on the desktop (§ 5.2) |
| One file per Document | Documented (condms-00000): one "Referenced document", replaced with "Attach file", removed with "Remove attachment". Several files on one object: not found | Same: one attachment per document (§ 1) |
| Files on other objects | Not found: a Task opens a document through a relation to a Document object (condms-00000; relations in [adinf-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/adinf-00000/)) | Same (orchestrator decision 2) |
| Types and size | Documented (condms-00000): by default `doc, docx, ppt, pptx, xls, xlsx, csv, txt, pdf, rtf, png, jpg, gif, jpeg, bmp, zip, rar, 7z, axr, xml, bpmn`, up to 50 MB, both configurable by the administrator | **Differs:** a shorter list without legacy Office and archive formats, fixed per app version; 20 MB by default, configurable per repository (§ 2.4, § 2.5) |
| Deleting | Documented (condms-00000): deleting the Document deletes the file from the database; "Remove attachment" deletes the file and keeps the object | Same intent; the bytes leave at the next save, and an undo is honoured until the repository is closed (§ 4.3) |
| Open and download | Documented (condms-00000): the file is opened from the object's menu or downloaded from the properties. A preview inside the application: not found | Same; plus an in-app preview of raster images only (§ 16) |
| Link to an external document system | Not found in the pages read | The existing `url` field; no integration (§ 18) |
| Full-text search inside documents | Documented ([searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/)): the search covers the content of documents in the database | **Out of scope** (§ 18) |
| Versions and release of documents | Documented ([rwf-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/rwf-000000/)): a document release workflow, Enterprise Edition and licence only. The page was read in part; the details of versions come from a summary of its second half | **Out of scope**; `code`, `version` and `status` stay reserved (RM-01 § 2.5) |
| In backups and migration | Documented (condms-00000): documents are exported with the repository | Same: the `.lila` and the folder carry the bytes (§ 9.1) |
| In reports and publication | PDF/RTF reports: documents are not mentioned. The HTML publication opens a referenced document through a configured base URL and a login ([pubwc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/pubwc-000000/)); that it links rather than embeds is inferred | The process document names the document and neither links nor embeds (§ 9.2) |
| Translated files | Documented (condms-00000): one file per language | **Out of scope** |

## 18. Out of scope

- Versioned documents and document control: history of files, `code`, `version`, `status`, release
  and validity (reserved; governance phase).
- Search inside attachments, and any index of their content.
- Preview of PDF, Office, text or SVG; any viewer other than `<img>` for raster images.
- Attachments on anything that is not a `document` object: other catalog types, processes, BPMN
  elements, maps, scenarios, runs.
- Several files on one document; one file per language.
- External storage: links or sync with cloud drives or document systems, beyond the `url` field.
- Malware scanning, content inspection, type detection by content.
- Editing an attachment in place, renaming it, or tracking who added it and when.
- Drag and drop of files onto the desktop window.
- Attaching from the MCP server (owner decision 2).
- Carrying a folder's other foreign files (a `README.md`, `.git/`) into a copy (§ 9.1).
- Everything orchestrator decision 4 excludes from the whole plan: multi-user, accounts,
  permissions, portal, server, comments, release workflow. Nothing here blocks them: entries are
  content-addressed and immutable, which is what a server store wants.
- An archive reader that takes the file in pieces (which would lift the 2 GiB bound of § 10.1), a
  ZIP writer that copies untouched entries without re-encoding, lazy reading of an archive in the
  browser, and replacing the `localStorage` mirror (§ 20): designs for when a measured budget fails
  or a larger repository is wanted.

## 19. Owner decisions needed

Each has a recommended default; the contract is written with it.

1. **Ceiling of `limits`.** RM-01 allows up to 4,294,967,295 bytes per member. The evidence
   (§ 10.1): an archive of 2,147,483,648 bytes or more cannot be read by the engine, the CLI, the
   MCP server or the desktop — Node refuses the file — and a save over one destroys it today; an
   archive past 4 GiB or 65,535 entries is written unreadable. So the whole `.lila` must stay
   under 2 GiB, attachments, models, runs and other kept entries together. **Recommended: 1 GiB
   (1,073,741,824) for each member**, which leaves a gibibyte for everything that is not an
   attachment. The defaults (20 MB, 200 MB) do not change. Larger repositories need a reader that
   does not exist (§ 20, L).
2. **May an agent attach files through MCP?** **Recommended: no** in this version; the CLI can
   (§ 15).
3. **Empty files.** **Recommended: refused** (`empty`). A zero-byte file is almost always a failed
   download or a cloud placeholder.
4. **Should the process document (Word/HTML) list the names of attached files?** **Recommended:
   no** for now: the document stays byte for byte what it is, and a list of file names the reader
   cannot open is of little use. It can be added later as its own change.
5. **Gate on publishing.** **Recommended: no build that reads version 3 is published before every
   kept entry survives every save path** (§ 9.1; slices 1–4 of § 21) — attachments, the maps of
   RM-02 and every other kept entry alike, whether or not attachments can be added in that build.
6. **Leaving attachments out** is a separate "Save a copy without attached files…" command, not a
   checkbox of Save As (§ 9.3). **Recommended: yes**, after everything else.

The four decisions of RM-01 § 10 stand as they are.

## 20. Promises the current code cannot keep

What this contract requires that needs a mechanism that does not exist today. Sizes are S (hours),
M (a day or two), L (several days), for one author with tests.

**Kept entries survive every save path** (the prerequisite; § 9.1, § 10.1, § 11):

| Requirement | Missing mechanism | Size |
| --- | --- | --- |
| An archive at or past its limits is refused, on write and on read | The guard in `encodeLila` and in the readers; `LILA-ARCHIVE-LIMIT` in `CODES` and in the web app's wording | S |
| A save over an archive that cannot be read refuses | `existingProject` tells "no file" from every other failure | S |
| `writeLilaFile` over the same project's archive never drops its kept entries | A change in `writeLilaFileLocked` | S |
| A folder's kept entries are known and can be read | `listKeptEntries`, `readKeptEntry` | S–M |
| A copy to a folder writes every kept entry; a copy from a folder carries them | `writeProjectFolder` takes the kept entries and their byte source; the folder → `.lila` path builds `LilaPreserved` from the folder | M |
| A copy writes every unchanged object and map with its original bytes, on every copy path (§ 9.1) | The folder reader keeps the bytes each loaded object (and, under RM-02, map) was read from, as `LilaPreserved.objects`; the folder writer and the cross-container paths use them; the browser store keeps `objects` | S–M |
| A folder's kept entries are what the reader did not load, never litter | `listKeptEntries` excludes loaded maps (RM-02) and litter under every directory | S |
| A copy into a folder never loses a name to case or Unicode form | `folderNameClash` before anything is written; `LILA-NAME-CLASH` in `CODES` and in the web app's wording | S |
| The desktop still has the kept entries after a restart and after a restored recovery copy | `recovery-source.json`; re-authorizing and re-reading the source; treating a Save to it as in place; the main process remembers the source container per project | M |
| The browser still has them after a reload | An IndexedDB store of `LilaPreserved`, `slugs` and `models` included — **no IndexedDB code exists** — behind an interface so tests need no new dependency; the confirmation when they are missing | M–L |

**Attachments:**

| Requirement | Missing mechanism | Size |
| --- | --- | --- |
| The renderer knows which attachment entries are present (§ 5.2) | `attachments` in the answer of `lila:readProject`/`lila:openRecent` | S |
| A save in place removes only what § 4.3 allows | `settleAttachments`, the reading of unloaded catalog files, the fresh listing inside the folder commit | M |
| Adding a file on the desktop (§ 5.2) | A staging folder in `userData` with its staging index keyed by (document id, `sha256`), `lila:stageAttachment`, its preload and `DesktopStore` halves, clean-up at close and at launch | M |
| Open, export one and preview on the desktop | `lila:openAttachment`, `lila:exportAttachment`, `lila:readAttachment`, with the lookup of § 5.2 in the main process (`dir: null` skipping `requireAuthorizedDir`); the first use of `shell.openPath`; a temporary folder removed at quit | M |
| `lila:writeProject` reports what a copy lacks | Its result changes from nothing to a report; `DesktopStore.saveProject` and its callers | S |
| `create`/`update_catalog_object` refuse `attachment` through MCP | The MCP input schemas declare the member (they strip it today) | S |
| The viewer does not inflate attachments (§ 9.2) | The `attachments: 'skip'` option of `decodeLilaArchive` (fflate's `unzipSync` takes a filter) | S |
| Undo after a save that removed an entry (§ 4.3) | The session byte store keeps removed entries until close: a copy to staging before removal and a staging index record per document id (desktop), the memory map (browser) | S, inside the rows above |
| External changes to `attachments/` offer a reload | `relevantProjectFile` | S |
| "Save a copy without attached files…" (§ 9.3) | A write that does not become the open repository: a `copy` option of `lila:writeProject` (the renderer cannot build the copy: on the desktop it does not hold the kept entries), and a command | S–M |
| A screen to change `limits` | A repository settings surface, which does not exist | M; not required |

**Not in this contract:**

| Requirement | Missing mechanism | Size |
| --- | --- | --- |
| A `.lila` of 2 GiB or more | An archive reader that takes the file in pieces, and its browser counterpart | L |
| RM-01 § 9.3: 400 MB of renderer memory with the repository open, in the browser — at risk by reading, not measured (§ 5.3) | If the measurement fails: lazy reading of the archive (keep the `File`, read entries by slice) and a writer that reuses untouched entries | L |
| RM-01 § 9.3: Save in 3 s / 5 s with 200 MB of attachments | Nothing, if the measurement on the reference hardware holds; otherwise the same writer | Unknown until measured |

No new runtime dependency is needed: SHA-256 is `crypto.subtle` (browser and Node) or Node's
`crypto`, and ZIP stays fflate.

## 21. Suggested delivery slices (non-normative)

Hot files, where two slices must not run in parallel: `apps/web/src/App.tsx`,
`apps/web/src/PropertiesPanel.tsx`, `apps/web/src/strings.en.ts`, `apps/web/src/strings.es.ts`,
`apps/web/src/app.css`.

Slices 1–4 are the prerequisite — **kept entries survive every save path** — that owner decision 5
gates a publication on and that RM-02 depends on. They need no attachment code.

| # | Slice | Size | Where | Notes |
| --- | --- | --- | --- | --- |
| 1 | Archive safety: the limits of § 10.1 on write and read, `existingProject` refusing, `writeLilaFile` over the same project keeping its entries | S–M | Engine only | Parallel to the web series. Hot: `strings.*` for one message |
| 2 | Folder copies: `listKeptEntries` (what the reader did not load, no litter), `readKeptEntry`, the writer carrying kept entries placed as `placeKept` places them, the original bytes of every unchanged object (and map) on every copy path, `folderNameClash` and `LILA-NAME-CLASH`, every Save As direction at the engine | M | Engine only | After 1. Parallel to the web series. Acceptance includes: a hand-formatted unchanged object keeps its bytes on the four Save As copy paths (the browser after a reload is slice 4's, the restored recovery copy slice 3's, `lila project copy` slice 7's); an archive holding `maps/map-a.json` and `maps/Map-A.json` copied to a folder is refused naming both, nothing written, on Linux as on macOS |
| 3 | Desktop: the main process remembers the source container, passes the kept entries on every copy, `recovery-source.json` and its restore | M | **Needs desktop**: `main.ts`, `keptEntries.ts`, `recovery.ts`, `DesktopStore.ts` | After 2. Hot: `App.tsx` (`restaurarCopia`), `strings.*` |
| 4 | Browser: the IndexedDB store of `LilaPreserved`, Save after a reload, the confirmation when entries are missing | M–L | `apps/web/src/store/`, `project.ts` | After 1. Parallel to 2–3. Hot: `strings.*` |
| 5 | The attachment model: grammar, validation V1–V8, `attachmentIndex`, `limitsOf` and the 1 GiB ceiling, `safeExportName`, `attachments: 'skip'` | M | Engine only | Parallel to the web series. No hot file |
| 6 | Operations: `attachFile`, `detachFile`, `settleAttachments` with the folder's fresh listing, `pruneAttachments`, `verifyAttachment`; `attachment` refused by create/update | M | Engine only | After 2 and 5 |
| 7 | CLI and MCP: `catalog attach|detach|extract|attachments`, `project copy`, `project limits`, the summaries, `attachmentsRemoved`, the MCP schemas; `docs/CLI.md`, `docs/MCP.md` | M | Engine and `packages/mcp` | After 6 |
| 8 | Desktop attachments: staging folder, the four channels, `attachments` in `readProject`, the write report, the watcher rule | L | **Needs desktop**: `bridge.ts`, `main.ts`, `preload.cts`, `DesktopStore.ts`, `projectWatcher.ts` | After 3 and 6. Hot: `strings.*` |
| 9 | Browser attachments: staging in the byte store, download of one file | S–M | `apps/web/src/store/` | After 4 and 6 |
| 10 | The document form: add, replace, remove, open, export, states, the image preview | M | `CatalogPanel.tsx`, `catalogo.ts` | After 8 and 9. Hot: `App.tsx`, `strings.*`, `app.css` |
| 11 | A mark on documents that have a file, in the pickers | S | `SelectorCatalogo.tsx` | Hot: `PropertiesPanel.tsx`, `app.css`. Optional |
| 12 | The viewer skips attachments | S | `Visor.tsx` | After 5. Independent |
| 13 | "Save a copy without attached files…", "Remove unreferenced attachments" | S–M | **Needs desktop** for the copy | Hot: `App.tsx`, `strings.*` |
| 14 | Measure § 10.2, the browser's memory and the size a tab can read, on the reference hardware A and B, in the app | S | — | Closes the performance acceptance; may open the mechanisms of § 20 |

Attachments become usable with slice 10.

## 22. Proposed edits to shared documents

Applied by the orchestrator, not by this change. The exact text is in the pull request; in short:

- **RM-01 § 1.2:** the ceiling of each `limits` member is 1,073,741,824, and "the app changes it
  from the repository's settings" becomes "by hand or with the CLI".
- **RM-01 § 1.4:** kept entries survive every save path, by the rule of § 9.1 here.
- **RM-01 § 5.1** (the "Attachment bytes" row) and **§ 5.3** (Archive, Browser): an archive is read
  and written whole today, and the browser keeps its `localStorage` mirror and adds a byte store;
  on-demand inflation, the change-set commit and the IndexedDB working copy stay the fallback
  design.
- **RM-01 § 6:** stands, with pointers here; Metadata (state `invalid`, not "missing"), Integrity
  (no `problems` line for a hash mismatch; a copy is never refused), Before Save (the staged copy
  stays until the repository is closed), "Immutable and shared" (the rule of § 4.3), Types (an empty
  file is refused).
- **RM-01 § 7:** the recovery copy records its source (`recovery-source.json`); Browser and Browser
  recovery describe the mirror plus the byte store.
- **RM-01 § 8:** `E-LIMITE-ARCHIVO` and `E-NOMBRE-DUPLICADO` join the new codes; `E-ADJUNTO` has
  reasons.
- **RM-01 § 9.3:** no number changes. The memory budget stands; the browser's risk is recorded for
  the ticket that closes the performance acceptance.
- **`PROJECT_FORMAT.md`:** "Attachments are not part of this version" and the place of
  `attachments/` among the reserved names, once the code exists — never before; and the sentence on
  what Save As carries, which is incomplete today.
- **`DECISIONS.md`:** ADR-036.

## Where the code will be

Not built yet. `packages/engine/src/project/attachments.ts` (the model, the index, the operations;
browser-safe), `packages/engine/src/project/lila.ts` (the limits, the `skip` option),
`packages/engine/src/project-fs/attachments.ts`, `projectIO.ts` and `lilaFile.ts` (the disk half),
`packages/engine/src/cli-catalog.ts` (the commands), `apps/desktop/src/bridge.ts`, `main.ts`,
`keptEntries.ts`, `recovery.ts` and `projectWatcher.ts` (the channels, the staging folder, the
source of a recovery copy, the watcher), `apps/web/src/store/` and `project.ts` (the byte store),
`apps/web/src/CatalogPanel.tsx` (the form). Engine `core/` stays free of attachment code.
