# The Lila project format: the folder and the `.lila` file

> Read this in: [Español](es/PROJECT_FORMAT.md)

A Lila project is a **folder** (ADR-018). A `.lila` file is that same folder **zipped**, with the
same layout and the same file names (ADR-027). The two are the same project in two containers:

```bash
cd pedido && zip -r ../pedido.lila .   # a valid .lila
unzip pedido.lila -d pedido            # a valid project folder
```

Nothing converts, migrates or rewrites in between. The folder is what you keep in git — it diffs
and merges, which is the whole reason it is the primary form. The `.lila` is what you hand to
somebody: one file to attach, download or double-click.

A project can hold **several processes** (ADR-029, #498). With one named as the
project, it is the version 1 layout below, unchanged; with two or more, or with one that has a name
of its own, it is a version 2 *repository* where each process keeps that
same layout under `processes/<slug>/` (see [Version 2](#version-2-the-repository)). A repository
with catalog objects — roles, units, systems and documents, and those of [the catalog
types](CATALOG_TYPES.md) contract — is version 3 (see [Version 3](#version-3-the-catalog)), as [the
repository contract](REPOSITORY_CONTRACT.md) defines it. Maps are specified in [the map
format](MAPS_FORMAT.md) (RM-02) and attached files in [attachments](ATTACHMENTS.md) (RM-04): a
`document` object may carry one file, stored under `attachments/`, which `lila catalog
attach|detach|extract` handle ([CLI](CLI.md#attached-files-936)); the app has no screen for it yet.
The rest of ADR-029, a per-object store, is not part of the format; the [organizational
roadmap](ROADMAP.md) says in what order it is planned.

## Layout

| Entry | What it is |
| --- | --- |
| `lila-project.json` | The manifest (below). Required in a `.lila`; optional in a folder, where it is reconstructed if missing. |
| `model.bpmn` | The BPMN XML, byte for byte. Required. |
| `<name>.scenario.json` | One raw scenario document per scenario, `extends` untouched — never resolved on the way in or out. The file name is the scenario's identity: that is what `extends` points at. |
| `runs/<id>.result.json` | One stored run: the engine's `RunResult` plus the inputs that produced it (`docs/RESULTS_FORMAT.md`). |

Entries are written in a canonical order — manifest, model, scenarios sorted by name, runs sorted
by id — with a fixed timestamp, so saving the same project twice produces identical bytes.

**A removed scenario.** A save in place deletes a scenario that the project no longer has, from a
`.lila` or from a folder, only when the session held it; a doubt keeps it. One changed on disk since
the last read is `E-CAMBIO-EXTERNO` and nothing is written, unless the save overwrites.

- **In a `.lila`**, what the last successful read or write of the file found is what may be deleted:
  a scenario, a stored run or a whole process (which leaves with its scenarios and runs).
- **In a folder**, its `*.scenario.json` (#1359) is deleted when the session wrote it, or found it the
  first time it read the folder. A later read does not add to that, so a scenario another program adds
  stays until a save writes it. A symbolic link, a file that could not be read, one whose name is now
  spelled otherwise (letter case, Unicode form) and one that a later read found changed or missing
  stay too. «Save as», a new project, a save of a single `.bpmn` and deleting a process delete none (a
  deleted process's folder stays, [below](#version-2-the-repository)), and the stored runs of a
  removed scenario stay in `runs/`. After a recovery copy is restored, the first save onto the source
  folder is a «Save as», so the file of a scenario removed before the crash stays and is read again at
  the next opening (#1402). To delete it, close the app, open the folder, remove the scenario and save
  in place.
- **A folder that another program made a repository** (#1506). A scenario the session may delete at
  the root of an open version 1 folder, and that the project no longer has, is deleted in the
  `processes/<slug>/` of the process with that `model.id`, and in no other. A save that does not
  overwrite names it, since the session never read it there; changed meanwhile or not, it goes with
  overwrite. After the folder has been read again it stays.

**A replaced process** (#1399). A version 1 folder holds one process at its root. When a save in
place of the same project writes none with the `model.id` of its manifest, what the old process
leaves there and the new one does not hold moves to `processes/<slug>-old/` (then `-old-2`, …), byte
for byte and in the same all-or-nothing commit: each scenario the session may delete (above) and each
stored run that it wrote, or found the first time it read the folder; a later read does not add to
that. The side folder is never read back, and «Save as» and other copies do not carry it.

- **What the new process writes under the same name is written over**, as `model.bpmn` is: its own
  `as-is.scenario.json` replaces the old one, which the person deleted with its process.
- **Nothing else moves.** A diagram drawn again, whatever ids it gets, still holds its scenarios and
  runs. A file the session never knew (one another program added), a file that does not read, a
  symbolic link and a name too long for the writer stay at the root, and the new process reads or
  reports them. So does everything when the manifest is missing or does not read, when the new
  process has the same `model.id`, and after a recovery whose record says nothing of a file.
- **Not in a save that is not in place:** «Save as», a copy, a save of a single `.bpmn`, a `.lila`.
- A save cut off by a killed process can leave old files at the root; their copies are already in the
  side folder.

**A read that does not open.** A read that is refused changes nothing of what the next save compares
with or may delete, and in the desktop app neither does an Open that does not open (a BPMN that does
not parse, for instance): a change another program made is still `E-CAMBIO-EXTERNO`. The reload after
an outside change is not covered yet: one that does not open still counts, so a save that follows it
writes over that change without asking
([#1471](https://github.com/AlambritoDito/lila-modeler/issues/1471)).

A `model.bpmn` is UTF-8. One that is not (an archive made by hand or by another tool) opens with
U+FFFD in place of what cannot be read, and every `lila` command that opens its process says so on
stderr. While its text is unchanged, a CLI or MCP write of the `.lila` writes back the bytes it had. The
CLI and MCP tools that would edit that model refuse (`E-MODELO-NO-UTF8`): convert it to UTF-8 and
import it again (`lila process import --replace`).

The app does not keep them for the diagram it has open: it writes that diagram again, so a save, even
with no edit, replaces the bytes with UTF-8 holding the replacement characters. Only the processes
that were not opened keep them. «Save as» to a project folder writes the replacement characters of the
open diagram too; the `.lila` it came from is not touched.

A `*.scenario.json` is UTF-8 too. One that is not, in a `.lila` or in a project folder, is warned about
in the same way, naming the file. A save that does not change what the scenario says (the JSON value,
whatever its formatting or the order of its keys) writes back the bytes it had: a CLI, MCP or app save,
in place or as a copy to a `.lila` or a folder, also when the project goes from one process to a
repository or back.

A scenario takes the bytes of its own file and of no other: the file of that name in the folder of its
process, found by the `slug` (in a version 1 project, the root, which is the first process when the
project becomes a repository). When a version 2 repository goes back to one process and the program that
saves it does not say which one stayed, the model id tells, if only one process has it. Two files that
read the same may hold different bytes, so what a scenario says never decides. One that did not come
from a file of its own (a process copied under a new slug, a version recovered as a process, a scenario
under a new file name) is written as UTF-8, with the U+FFFD, and the file it was copied from keeps its bytes. A
version recovered with U+FFFD in a scenario, and `patch_scenario` or `lila scenario patch` when what
they write takes U+FFFD from a scenario that is not UTF-8, say so, naming the file.

The CLI and MCP tools refuse a change that would leave U+FFFD in such a scenario
(`E-ESCENARIO-NO-UTF8`): replace every unreadable character in that change, or convert the file to UTF-8
(in a `.lila`, unzip it, convert the file and zip it again). A scenario with no U+FFFD written over it,
and deleting it, are accepted. The app writes a scenario you edit as UTF-8, with the U+FFFD still in it.

A `*.scenario.json` given to a command by its path (`lila run`, `lila project create --scenario`,
`patch_scenario`) that is not UTF-8 is warned about too; what is written from it (a new project, a
stored run) holds U+FFFD.

The other text files of a project follow the same rules: `lila-project.json`, the stored runs, the
catalog objects, the maps and the `model.bpmn` of a project folder. One that is not UTF-8 is warned
about by name, and a save that does not change what it says writes back its bytes, taken from its own
place only: in place, in a copy between a `.lila` and a folder, and when the layout moves it. A stored
run is never written over: a save leaves a run file that holds the same JSON value as it is, however it
is formatted or encoded, and refuses one that holds another (`E-RUN-DUPLICADO`).

- For the manifest, what it says is its project, processes, limits and revisions: formatting, `engine`
  and fields this version does not know do not count. A change that would write it with U+FFFD is
  refused (`E-ARCHIVO-NO-UTF8`; `E-ESCENARIO-NO-UTF8` is what a scenario gives). Most edits raise a
  revision there, so a damaged manifest usually has to be converted to UTF-8 first. A write that only
  adds a stored run leaves it as it is.
- A change to a damaged catalog object or map that would leave U+FFFD in it is refused too
  (`E-ARCHIVO-NO-UTF8`).
- The app, which warns on opening, writes what you edit as UTF-8, with the U+FFFD still in it.
- A `model.bpmn` of a folder that is read as Windows-1252 keeps its bytes on a save in place; a copy to a
  `.lila`, which is UTF-8, holds the same characters converted.
- A measurement, version card or quality file that is not UTF-8 is not loaded, and is kept as it is.

### When a run was saved

A run may carry `savedAt`, the moment it was saved, as JavaScript's `toISOString()` writes it: UTC,
ending in `Z` (`2026-12-02T09:30:00.000Z`; the fraction of a second is optional). It is optional and
informational: nothing else in the file depends on it. A run is **undated** when the value is
missing or has any other form (not a string, no `Z`, an offset, a bare date); it stays valid and the
value is kept as stored. Runs saved before 2.0 are undated.

The last saved run of a process is the dated run with the latest instant. With no dated run, a run
of the current model and scenario revisions beats an older one. Remaining ties go to the largest id.
Two limits: a model edited and then undone counts as changed since the run (the revision only goes
up), and a `model.bpmn` edited by hand in a folder project without raising the revision is not
detected.

## The manifest

```json
{
  "version": 1,
  "id": "e2a1…",
  "name": "pedido",
  "model": { "id": "Process_Pedido", "name": "model.bpmn", "revision": 3 },
  "scenarioRevisions": { "as-is.scenario.json": 2, "to-be-3-cajeros.scenario.json": 1 },
  "engine": "1.0.0-beta.1"
}
```

`engine` is the only field the folder layout does not have: the version of `@lila-modeler/engine` that
wrote the runs in this archive. It is informational — readers record it and move on — and it is
deliberately not part of the in-memory document, so an open/save round-trip re-stamps it rather
than carrying somebody else's version forward.

## Version 2: the repository

A project with more than one process, or whose only process has a name of its own (#1175), is
written as version 2 (ADR-029). The manifest keeps its
name, `lila-project.json`, and lists the processes; each process is exactly the version 1 layout,
without a manifest of its own, in its folder:

```
lila-project.json              manifest, "version": 2
processes/<slug>/model.bpmn
processes/<slug>/<name>.scenario.json
processes/<slug>/runs/<id>.result.json
```

```json
{
  "version": 2,
  "id": "e2a1…",
  "name": "pedido",
  "processes": [
    { "slug": "pedido", "name": "Pedido",
      "model": { "id": "Process_Pedido", "name": "model.bpmn", "revision": 3 },
      "scenarioRevisions": { "as-is.scenario.json": 2 } },
    { "slug": "facturacion", "name": "Facturación",
      "model": { "id": "Process_Facturacion", "name": "model.bpmn", "revision": 1 },
      "scenarioRevisions": {} }
  ],
  "engine": "1.0.0"
}
```

- **The slug is the folder**: lowercase `a-z`, digits and hyphens, unique in the project, derived
  from the name when the process is created and never changed by a rename. `name` is what the
  canvas tab shows. The order of `processes` is the order of the tabs.
- **Version 2 is written only when it is needed.** While the only process of a project is named as the
  project it is saved as version 1, byte for byte, so the builds that only read version 1 keep
  opening it. Adding a second process writes version 2, and so does an only process whose name is
  not the project's (#1175): version 1 has no place for that name, and gives the process the
  project's. So deleting back to one process writes version 1 only when the one left is named as the
  project; otherwise the project stays version 2, and that process keeps its name, its slug and its
  folder on every save, from the app, the CLI and the MCP server alike.
  A version 2 manifest that lists a single process with the project's name (written by another tool,
  or edited by hand) is still read as a repository: that process keeps its slug, and a process added
  later goes next to it instead of moving it to a new folder — until it is saved with that one
  process (version 1). From then on its slug comes from the project's name again, so it can change,
  and an agent that still passes the old slug as `--process` (`process` in the MCP tools) gets «has
  no process». With a single process, leave `--process` out. Builds from before #1175 that read
  version 2 (1.0.x included) open a version 2 project with a single process, but they save it as version 1 and its
  name is lost there.
- **A version 1 project reads as a one-process repository**, folder and `.lila` alike. Nothing
  migrates: opening and saving it without changes gives back the same bytes.
- **The folder moves, it does not copy.** The first version 2 save of a version 1 *folder* moves
  the first process's `model.bpmn`, scenarios and runs from the root into `processes/<slug>/`, in
  the same all-or-nothing commit as the rest of the save. Going back to version 1 writes the root
  files again and leaves `processes/` on disk for you to remove. A deleted process's folder stays
  too, orphaned, and it never comes back: a new process never takes a slug that is listed on disk,
  that has a folder under `processes/`, or that was deleted in the session — «Cobro» becomes
  `cobro-2` — and the writer refuses (`E-CARPETA-OCUPADA`, deleting nothing) a new process whose
  folder already holds another one's scenarios or runs (files that hold byte for byte what the save
  would write there do not count: a save cut short leaves those, and saving the same document again
  takes them). A manifest edited by hand since the app
  read it (one that drops an open process, say) is refused as `E-CAMBIO-EXTERNO` first. The
  manifest is written after the process files, so a crash in the middle of that first save leaves
  the version 1 project intact.
- **Scenarios and runs are per process.** The simulation runs one process at a time — the one on
  the canvas — and a call activity is still a task with a time of its own; double-clicking one opens
  the process whose BPMN process id is its `calledElement`.
- **In the `.lila`**, anything outside the listed `processes/<slug>/` folders is reported and kept,
  exactly like a stray file in a version 1 archive (see [What is tolerated](#what-is-tolerated-and-what-is-not));
  a listed process without its `model.bpmn` is fatal (`LILA-NO-MODEL`).

## Version 3: the catalog

A repository with catalog objects is written as version 3 ([the repository
contract](REPOSITORY_CONTRACT.md) § 1–2, ADR-032). It is the version 2 layout plus one JSON file per
object, and an id for each process in the manifest:

```
lila-project.json              manifest, "version": 3
processes/<slug>/…             as in version 2
catalog/<type>/<id>.json       one file per catalog object
```

```json
{
  "version": 3,
  "id": "e2a1…",
  "name": "Hotel",
  "processes": [
    { "id": "process-4k9w2m7q1z8c", "slug": "front-desk", "name": "Front desk",
      "model": { "id": "Process_FrontDesk", "name": "model.bpmn", "revision": 2 },
      "scenarioRevisions": { "as-is.scenario.json": 1 } }
  ],
  "engine": "1.0.0"
}
```

```json
{
  "type": "role",
  "id": "role-7k2m9q4x1pzd",
  "name": "Receptionist",
  "description": "Welcomes guests.",
  "revision": 2,
  "unitRef": "unit-b3r8w1c6k0qe"
}
```

- **Objects.** Every object has `type`, `id`, `name` (not empty), `revision` (an integer, at least 1)
  and optionally `description` and `attributes` (a list of `{ "name", "value" }` text pairs). The
  types of this version are `role` (`unitRef`), `unit` (`parentRef`), `system` (`ownerRef`, `url`)
  and `document` (`ownerRef`, `url`); a `url` is an `http`/`https` address that is shown as a link
  and never fetched. A `document`'s `attachment` is read and checked ([attachments](ATTACHMENTS.md)
  § 2.6: what is wrong with one is reported in `problems`, and the file is always kept); no
  operation adds, opens or removes one yet. Fields this version does not know are kept, in their
  order. Objects of a type it does not know (`risk`, `control`, `kpi`…) are read with their envelope
  checked and every field kept, as read-only objects; [the catalog types](CATALOG_TYPES.md) (RM-03)
  specify `position`, `person`, `risk-scale`, `risk`, `control` and `kpi`, which are read this way
  until that contract is built. A file is written with two-space indentation and a final newline; an
  object nobody changed keeps the bytes it was read with wherever those bytes travel (every save of
  the engine, the CLI, the MCP server and the desktop, and the web app until a reload), and is
  otherwise rewritten with the same fields.
- **Ids.** A new object's id is `<type>-<12 characters of [0-9a-z]>`, random; every id matches
  `^[a-z0-9][a-z0-9-]{0,63}$`, never changes and never comes from the name. A reference typed by
  hand before the catalog existed (`rol-1`) can become an object with that very id when it matches
  the grammar and is not a name Windows refuses (`con`, `nul`…). Ids are unique across the whole
  catalog; the same id under two types (a hand edit, a merge) loads both and is reported.
- **Process ids.** Each process of a version 3 manifest has an `id`, `process-<12 characters of
  [0-9a-z]>`: its storage identity in the repository. A version 1 or 2 project gets fresh ones when
  it becomes version 3; they are written only in a version 3 manifest. `--process` (`process` in the
  MCP tools) still takes the slug.
- **Version 3 is written when it is needed, and then it stays.** The first catalog object makes the
  project version 3; removing the last one keeps it version 3, with its process ids. A version 3
  project with a single process stays in `processes/<slug>/` instead of going back to version 1, so
  its slug never changes under an agent. A catalog object or a reserved name (below) found in a
  version 1 or 2 archive — added by hand or by another tool — is read, and the next save writes
  version 3.
- **A broken object** — not JSON, a required field missing, or a `type`/`id` that disagrees with
  its path — is excluded and explained in `problems`, and kept byte for byte: other objects may
  point at it, and fixing it by hand must not cost it.
- **`limits`**, the manifest's optional attachment limits, are written back as found; an invalid
  member (1 GiB, 1,073,741,824, is the largest) is reported in `problems`.
- **Older builds refuse to open it cleanly**: 1.0.0-beta.15 up to 1.0.2 with `LILA-MANIFEST`
  («declares version 3»; a folder with `E-MANIFEST`), and the builds that only read version 1 with
  «no model.bpmn». Opening changes no file. Saving *over* it is not as safe: in those builds «Save As» onto a
  version 3 `.lila` replaces it, like any file they cannot read, and 1.0.x also saves over the
  version 3 folder of the same project when it has one process (#1056).
- **Saving a project never writes over a newer version** (#1056). No save, creation or edit of a
  project by this version replaces a `.lila` whose manifest declares a version it cannot read (a
  number other than 1, 2 and 3): «Save As», «overwrite» and `create_project` /
  `lila project create --force` included. A path you name for an export or a result file (`--out`,
  `--json`, `saveTo`) is not checked, and the browser build's «Save as» does not check either. The refusal is
  `E-MANIFEST`, and nothing is written. It is decided by the manifest alone, so it holds even when
  this version would refuse something else in the archive first. A file whose manifest cannot be
  read (not a ZIP, truncated, damaged, 2 GiB or more) is treated as any unreadable file.
- **In a folder** (#671) version 3 is the same files, unzipped; the folder manifest has no `engine`,
  as in versions 1 and 2. The first version 3 save of a version 1 folder moves its files into
  `processes/<slug>/` in the same all-or-nothing commit version 2 uses, together with the catalog
  objects: objects and process files first, then the manifest, then the files that leave the root.
  A failure half-way restores the version 1 folder ([the repository contract](REPOSITORY_CONTRACT.md)
  § 7). A save writes only the object files that changed: an object a file already holds, however
  formatted, is not rewritten. The file of an object removed in the session is deleted, but only one
  this build read as an object; a file someone else added meanwhile, or a broken one, stays. An
  object file changed on disk since it was read is `E-CAMBIO-EXTERNO`, like a model or a scenario,
  and the desktop reloads when another program changes a `catalog/` file. A KPI measurement file
  (`records/kpi-observation/<KPI id>.json`) follows the same rules, and one more: measurements are
  never written over a file at that path this build could not read, whatever the save (`E-DOCUMENTO`
  in a folder, `LILA-DOCUMENT` in a `.lila`, both naming the file). As in the archive, a
  catalog or a non-empty folder of a reserved name (`maps/`…) found in a version 1 or 2 folder is
  read as version 3, and the next save writes it.
- The cards of saved versions, `records/process-version/<id>.json` ([versions](VERSIONS.md) § 2), are
  part of the document: a repository with one is version 3. A card with anything invalid is explained
  in `problems`, kept byte for byte and never written over (`E-DOCUMENTO` in a folder, `LILA-DOCUMENT`
  in a `.lila`, both naming the file). An unchanged card keeps the bytes it was read with; a changed
  one is written with its fields in the order of § 2.2, the unknown ones after them, two-space
  indentation and a final newline. In a folder a save treats a card file as it does a measurement
  file. The frozen files, `records/process-version/<id>/`, are kept entries (below); a folder of
  them whose card file does not exist gives one line in `problems`. A writer writes the files of a
  new version from the document (`versionContents`), as its card names them. A save in place leaves
  out (in a folder, deletes) the files a card names when that card was read or written in the session
  and the document no longer has it, and a copy does not carry them. Every other file stays: one the
  card does not name, and every file of a card the session never read, which is kept too.
- The quality records, `records/quality-audit/`, `records/quality-finding/` and
  `records/quality-action/` with one `<id>.json` per record, and their switch, `records/quality.json`,
  are part of the document ([their contract](QUALITY_RECORDS.md) § 2): a repository with one is
  version 3. A file with anything invalid is explained in `problems`, kept byte for byte and never
  written over (`E-DOCUMENTO` in a folder, `LILA-DOCUMENT` in a `.lila`, both naming the file). An unchanged file
  keeps the bytes it was read with. In a folder a save treats each as it does a measurement file.

Entries are written manifest, processes (as in version 2), catalog objects sorted by type and then
id, and last the files of maps, measurements, version cards and quality records with the entries kept as they were (below), all sorted by name, with the same fixed timestamp:
two saves of the same repository are still the same bytes.

## Versioning

`version` is `1`, `2` or `3`. Changes to this format may only **add optional fields**; anything that
would make a reader misread a file takes a new `version`, and the reader refuses it instead of
guessing — the current reader refuses a version 4 with `LILA-MANIFEST` (`E-MANIFEST` for a folder,
whose writer also refuses to save over a manifest version it does not read, so nothing is written).
Opening never rewrites a file: the files are on the user's disk, not in a database anybody
controls, so a reader takes each released shape as it is and a save writes the current one. A
change that needs a migration ships with it ([Compatibility](#compatibility)).

A build that only reads version 1 (up to 1.0.0-beta.14) refuses a version 2 repository cleanly: it
looks for the root `model.bpmn` before it reads the manifest's version, so the refusal it gives is
«no model.bpmn» (`E-NO-MODEL` for a `.lila`, `E-SIN-MODELO` for a folder) — never a half-read project.

## Compatibility

From 1.0.0 on, Lila promises:

- **Every `.lila` written by a released version opens in every later version**, and its scenarios
  run. That covers the pre-1.0 betas too. Frozen archives in
  `packages/engine/test/fixtures/released-lila/` stand for them, and a test opens, runs, saves and
  reopens each one on every build. They are never regenerated.
- **A format change ships with a migration and a frozen fixture.** A new `version` comes with a
  reader for every older one: an old file is migrated in memory when it opens, and nothing is
  written until you save. It also adds an archive written by the last release before the change to
  the frozen fixtures.
- **Unknown entries are kept.** Since 1.0.1 (#725, § 1.4 of [the repository
  contract](REPOSITORY_CONTRACT.md)) versions 1 and 2 report the entries they cannot use and write
  them back unchanged ([below](#what-is-tolerated-and-what-is-not)). Up to 1.0.0 they were
  reported and dropped on save.
- **A shape a released writer got wrong is repaired on read**, not refused. There is one so far:

**The loose-diagram project (#613, #699).** Up to 1.0.0-beta.23, «Save As» of a loose diagram
(`ventas.bpmn`) as a project wrote the diagram as `model.bpmn`, but kept `ventas.bpmn` in the
manifest's `model.name` and in the scenarios' `model`. Reopened, every run stopped with «The
scenario points at ventas.bpmn, but the active model is model.bpmn». The reader now repairs it:

- An archive's model is always its `model.bpmn`, so a version 1 manifest, or a process of a
  version 2 one, that names another file is read as `model.bpmn`.
- If the archive does not hold the file the manifest named, every scenario whose `model` is exactly
  that name is pointed at `model.bpmn`. A scenario that `extends` it inherits the fix.
- Nothing else changes, revisions included, so stored runs stay current. The next save writes the
  repaired names.
- A scenario that names any other file is left as it is. So is one that names an entry the archive
  does hold: that entry is outside the layout and is kept as is. «Run» still refuses a genuinely
  different model, now and after a save.

The engine's `.lila` reader does this, so the browser, the desktop app, the CLI and the MCP server
open such a file the same way. Project folders are read as they are.

## What is tolerated, and what is not

Opening is tolerant where the format is loose and strict where it is not:

- A `*.scenario.json` may hold a **draft that does not validate yet** — that is the point of
  editing one. It only has to be a JSON object.
- An unreadable scenario or an invalid run is **excluded and explained** in the project's
  `problems`; it never aborts the opening. Losing a broken run should not cost you the project.
  Its entry is **kept byte for byte** in the `.lila` (#725), so a save never deletes what you may
  still fix by hand, nor leaves the scenarios that extend it pointing at nothing. It moves with its
  process when the project becomes a repository or goes back to one process. Deleting the process
  that holds it is refused until you fix or remove it by hand, and so is any save that would put it
  where the project already writes an entry.
- **No save writes over or deletes a file that could not be read** (#1441). A scenario or run whose
  name a save needs (also in another letter case) stays as `<name>.unreadable.scenario.json` or
  `<name>.unreadable.result.json` (`.unreadable-2`, … when taken), with its bytes, and the next open
  reports it there; the saved one takes the name. When a version 1 folder becomes a repository, every
  unreadable scenario and run at its root moves to `processes/<slug>/` of the first process; a
  symbolic link among them, the `runs` folder included, refuses that save and is named. A tool that
  names its target refuses instead: `patch_scenario` with `saveTo` and `lila scenario patch`. So does
  a save that would write a catalog object or a map over a file that already could not be read when
  the project was opened (one broken after that is replaced if you choose to overwrite), and, in a
  folder that stays as it is, a save of a run with the id of an unreadable one (`E-RUN-DUPLICADO`). A
  copy into another folder that holds a project still replaces it whole, what it cannot read included.
- **«Save as» removes nothing from a folder that holds no project** (#1562): one with no `model.bpmn`
  and no manifest with an id. Its files stay, whatever their names, and those where the layout reads
  them are part of the project from the next opening on. A scenario the save writes over is replaced,
  and one that does not read is kept as `<name>.unreadable.scenario.json`.
- **A copy takes nothing unseen from a folder the session knows** (#1401). In a folder whose project
  this session has read, or written with a copy or «Save as», a copy removes, or writes over, only
  the files it saw there as they are now.
  One that another program added or changed since refuses the copy (`E-CAMBIO-EXTERNO`, naming it)
  and nothing is written, unless it already holds what the copy writes, or the save overwrites. This
  covers the files of the layout: the process files at the root and under `processes/`,
  `catalog/<type>/*.json` and the reserved folders. Any other folder that holds a project is replaced whole, one known
  only through a loose diagram, or through a recovery record of an earlier build, included.
- A missing `lila-project.json` or a missing `model.bpmn` is **fatal**: there is no project.
- A **byte order mark** at the start of a file (one, and only there) is not part of its text, in a
  `.lila` and in a folder alike (#1070). A save of a folder leaves a marked file that already says
  what would be written as it is, mark and formatting included; one that changes is written without
  the mark.
- Entries with `..` segments, absolute paths, drive letters or backslashes are **refused
  outright** — a zip that carries one is not a project that lost a file.

**Anything not in the layout above is kept, not dropped**, in every version ([the repository
contract](REPOSITORY_CONTRACT.md) § 1.4):

- A `notes.md` inside a `.lila` shows up in `problems` as «not understood by this version; kept as
  is», and every save writes it back byte for byte — the app's, the CLI's and the MCP server's. So
  does a scenario or a run that could not be read (#725).
- The names reserved for later phases — `maps/`, `analysis/`, `dashboards/`, `records/`,
  `attachments/` and `processes/<slug>/process.json` — are kept without a report, and make the
  repository version 3. Under `attachments/`, a file no document refers to, one whose size is not
  the one its document declares, and a name that is not an attachment's are kept and reported. `maps/` is specified by [the map format](MAPS_FORMAT.md), `attachments/`
  by [attachments](ATTACHMENTS.md), `records/kpi-observation/` by [KPI
  measurements](KPI_MEASUREMENTS.md), the cards of `records/process-version/` by
  [versions](VERSIONS.md) and the quality records by [their contract](QUALITY_RECORDS.md). The files of
  maps and measurements, the version cards, and the quality records and their switch that this build can
  read are part of the document; every other file of those folders, one it could not read included, is kept.
- Operating-system litter (`__MACOSX/`, `.DS_Store`, `Thumbs.db`) and the writers' own leftovers
  (`*.tmp-*`, `*.prev-*`, `*.lock`) are dropped without a report.
- An unreadable scenario or run belongs to its process and moves with it when the project goes
  from one process to several or back. Deleting a process that still holds one is refused
  (`LILA-ENTRY-PATH`) rather than losing it: fix or remove the entry by hand first (#725). Entries
  under a `processes/<slug>/` the manifest does not list are an orphaned folder, and are kept; a
  save that would give its slug to a process while it holds a `model.bpmn`, a scenario or a run is
  refused (`LILA-ENTRY-PATH`) rather than reading them back as that process's.

They are kept **beside** the document, never inside it: the document is what crosses the desktop
IPC boundary (`structuredClone`) and goes into the browser's `localStorage` mirror
(`JSON.stringify`), and neither carries bytes honestly. The rule is [attachments](ATTACHMENTS.md)
§ 9.1 (RM-04):

- **A save in place leaves them where they are.** The engine, the CLI and the MCP server write back
  the entries of the `.lila` they overwrite, read inside its `.lila.lock` (`writeLilaFile`), so
  every agent write carries them. Over the same project's archive they are carried whatever
  `saveAs` says: a write there that is not given them is in place and takes them from the file. A
  save in place over an archive that cannot be read (2 GiB or more, not a ZIP, truncated, a
  manifest this build cannot interpret) is refused with that failure's code and writes nothing; a
  «Save as» onto such a file replaces it (#814), except one of a newer version (#1056). In a folder the writer only touches the files it
  owns, so they stay on disk untouched and are not reported (except a symlink, or what a copy could not carry: see below).
- **So are the records another program added.** A save that overwrites a `.lila` keeps each catalog
  object, map, measurement file, quality record (and the switch) and version card in it that the
  session never read or wrote, as a folder keeps its file. One the session read or wrote and the
  document no longer has is deleted, also when another program changed it meanwhile; one both changed
  is written as the document has it. Without «overwrite» the changed file is still refused with
  `E-CAMBIO-EXTERNO`. A record that another program changed into one this build cannot read is
  not deleted: it is a kept entry.
- **And the scenarios, runs and processes another program added** (#1392). A save that overwrites
  keeps a scenario or a run added to a process the project still has, and a whole process, with its
  files and its entry in the manifest (listed after the project's own), byte for byte in a `.lila`
  and untouched in a folder. A project with one process becomes a repository on disk. What may be
  deleted is what the last read or write found, as in [a removed scenario](#layout) for a `.lila`: a
  process another program added can be deleted as soon as the project has been read again. A kept
  scenario keeps its revision in the manifest, so its stored runs stay as current as they were. A scenario or
  run of a name that the project also writes is the same one: the project's is written. A process is
  its id (version 3) or its slug. When another program's process has the slug of one the project
  adds, or of one the session never read that differs from the project's, both cannot be written:
  nothing is (`E-CARPETA-OCUPADA`), and «Save as» to another destination keeps yours. Not covered: a
  process whose `model.bpmn` is missing, a «Save as» to a destination this session never read or
  wrote, and, in a folder that the save turns from version 1 into a repository, a scenario added at
  the root, which stays there unused.
- **Every copy carries them, byte for byte, in both directions**: `.lila` → `.lila`, `.lila` →
  folder, folder → folder and folder → `.lila`. A copy also writes every catalog object that was not
  changed in the session with the bytes it was read from. The engine is given them: `preserved`
  (from `readLilaFile`, or `preservedFromFolder` for a folder) to `writeLilaFile`, and `kept` (from
  `keptFromPreserved`, or `keptFromFolder` for a folder) to `writeProjectFolder`. A copy into a
  folder replaces a project there whole, and refuses names that would be the same file on many
  systems (`LILA-NAME-CLASH`, shown as `E-NOMBRE-DUPLICADO`) before writing anything. An engine
  caller that writes a new destination without them writes it without them.
- **On Windows, names it cannot hold are refused.** A write to a folder (a copy, a save in place,
  a scenario `patch_scenario` creates) that would create a reserved device name (`con`, `nul`,
  `com1`…, also with an extension), a name ending in a dot or a space, or one with `< > : " | ? *`
  or a control character, writes nothing and lists the names (`LILA-ENTRY-PATH`, [attachments](ATTACHMENTS.md)
  § 9.1). Saving as `.lila` works. A name the folder already holds is not refused; macOS and Linux
  are not affected.
- **A folder's kept entries** are the files under the layout that the reader did not load
  (`listKeptEntries`, `readKeptEntry`): every file under `attachments/`, `analysis/`,
  `dashboards/` and `records/`, in `maps/` only an excluded map and any foreign file (a valid map is
  loaded), `processes/<slug>/process.json`, and the catalog objects,
  scenarios and runs it excluded. Litter is never one, and a symlink among them is excluded and
  reported, never followed. **A folder's other foreign files** (a `README.md`, `.git/`, a root
  `notes.md`) are not carried into a `.lila` and not copied to another folder: they stay where they
  are, untouched. A folder under the layout that cannot be listed, or a file name holding
  `\`, is reported on opening, and a copy is refused (`LILA-ENTRY-PATH`) rather than leave it out;
  a file that cannot be read is refused when a copy reaches it (`E-CAMBIO-EXTERNO`), and so is an
  entry that changes while a copy reads it. A save in place leaves them alone. From a `.lila`,
  every kept entry becomes a file, one this build does not understand included; but files under
  `catalog/` that are not `catalog/<type>/<name>.json` with a valid type name, files under a
  `processes/<slug>/` the manifest does not list, and files that are not Lila's inside a listed one
  are not kept entries of a folder yet, so a copy of that folder leaves them behind without a
  message.
- **The desktop** remembers, for the open project, the `.lila` or folder it was last read from or
  written to (#817). A save there is in place, whatever the command is called; a save anywhere else
  is a copy that carries them, in every direction (`.lila` or folder to `.lila` or folder). Its
  autosave copy (`recovery.lila`) does not hold them: they stay in that file or folder, which
  `recovery-source.json` beside the copy names, so a restored project carries them again and a save
  to that same path is in place. If that source is gone or is now another project, the restore says
  so and the restored project holds the document only.
  The record also lists what the session knew about the files of that source, so a restore removes
  no file added since, and reports a file changed or removed since as an external change (#1002).
- **The web app** keeps them in memory for the file it opened and writes them on every save to a
  file. The `localStorage` copy that brings the session back after a reload cannot hold them, so
  opening such a file shows a warning that automatic recovery will not include them. After a reload
  the next save writes the file without them, into whichever file the user picks, the original
  included (browser: #818/#819).
- **The catalog** is part of the document, so it always travels: saves, autosave, recovery and every
  agent write.

**Limits.** A `.lila` holds fewer than 65,535 entries, the manifest included, and is smaller than
2 GiB (2,147,483,648 bytes): the writer has no ZIP64, and Node reads no larger file whole. A save
that would reach either limit is refused (`LILA-ARCHIVE-LIMIT`, shown as `E-LIMITE-ARCHIVO`) before
anything is written, and every reader refuses a file of 2 GiB or more, from its size, with the same
code. A folder → `.lila` copy is refused the same way before any kept entry is read when their
listed sizes already decide: one entry of 2 GiB or more, the files under `attachments/` (stored
uncompressed) reaching 2 GiB together, or too many entries. The folder form has neither limit: a
folder → folder copy copies each kept entry file to file, whatever its size
([attachments](ATTACHMENTS.md) § 2.5, § 10.1).

What a `.lila` takes once unpacked must also be under 2 GiB (#933): over every record of the
directory, the larger of its compressed and its uncompressed size. Every reader refuses the rest
before inflating anything, with the same code (`reason: 'inflated'` in the engine) and a message
that says that the file was not changed, that it says it would take that much, and that it can be
unzipped and the folder opened as a project;
the writer refuses to write one.

A catalog object, scenario, run, measurement file or version card that nests arrays and objects more
than 100 levels deep is not parsed, however short it is (#1414): a save indents it, and a short deep
file would grow until the next open refused it. A JSON file of a project longer than 1,000,000
characters, the manifest included, is not parsed when it is that deep, or holds both more than
2,000,000 values and more than one per 8 characters (#1080): a small archive can inflate to such a
text, which would cost gigabytes. A manifest is refused with `LILA-MANIFEST` (`E-MANIFEST`, also in
a folder); any other file is left out, reported in `problems` and kept as every file that could not
be read ([above](#what-is-tolerated-and-what-is-not)). A shorter manifest is read at any depth:
where a save would indent it past these bounds it is written compact, and where that is not possible
either, the save is refused before anything is written. A map is bounded by its own 2 MiB
([maps](MAPS_FORMAT.md) § 8.1). The bounds are per file, not over the project.

A writer asks the same of each catalog object, scenario, run, measurement file or version card it
composes, before writing anything (#1414, #1440). One that has too many values for the length of its
text (a save lays a file out again, so a long file that was read thanks to its padding comes out
shorter, and a document from a `.lila.json` has no text at all) is written with spaces at its end
until it has 8 characters per value: the next open reads it, and nothing else in it changes. A
scenario frozen in a saved version gets the same spaces. Two cases are refused, naming the file,
with nothing written and nothing dropped: an entry nested too deeply (a draft scenario, or a run
that came in a `.lila.json` or in browser storage), and one with more than about 67 million values,
which no text a reader takes can hold. Take that content out, or remove the file, and save again.

A non-empty folder of a reserved name still makes the repository version 3, as above. No build that
reads version 3 is published before the apps follow this rule (recommended default, owner decision
pending: RM-04 § 19, decision 5).

## MIME type and extension

The MIME type is `application/vnd.lila-modeler+zip`. It is not registered with IANA; it follows
the `+zip` structured-suffix convention (RFC 8081), so a client that knows nothing about Lila can
still tell it is a ZIP.

The `.lila` extension is not registered either. The only other use found is **LARSIM "LiLa"**, a
hydrological modelling format from the German water agencies, which has no registered MIME type
and no desktop file association — the collision is nominal and no tooling of ours or theirs can
mistake one for the other, since a Lila project starts with the ZIP magic `PK`.

## Where the code is

`packages/engine/src/project/` — `types.ts` (the document contract), `document.ts` (structural
validation, with stable error codes), `lila.ts` (`encodeLila`/`decodeLila` over `fflate`, the
version 2 and 3 manifests, and `decodeLilaArchive`, which also returns the entries kept beside the
document), `repository.ts` (`processesOf`/`withProcesses`, which fold the list of processes
into the document: its top-level fields are the first process, and `process`/`processes` carry the
rest), `catalog.ts` (catalog objects and ids: `newCatalogId`, `newProcessId`, `isCatalogId`,
`isAdoptableId`) and `upgrade.ts` (`formatVersionOf`, `upgradesToVersion3`, `asVersion3`,
`withCatalog`: which version a document is written as, and the one-way step to version 3).
Published as `@lila-modeler/engine/project`, which stays browser-safe. The disk half is
`packages/engine/src/project-fs/`, published as `@lila-modeler/engine/project-fs` (Node only, #466):
the folder reader/writer `projectIO.ts`, the `.lila` file `lilaFile.ts`, and `input.ts`, which opens
one process of a `.lila` for the CLI and the MCP server and writes a scenario back. The desktop, the
CLI and the MCP server all use it.

A reader believes no record it can check (#845): the central directory must be where, and as long
as, the end record says, and hold that many entries; a deflated entry must inflate to its declared
size; a stored entry must declare the same two sizes and end where the next record starts, or at its
data descriptor. Two records may not overlap or have the same name, and the name in the local header
of an entry must be, byte for byte, the one in the directory, because no checksum covers it (#933).
Otherwise the archive is refused whole with `LILA-ARCHIVE-DAMAGED`
(`E-ARCHIVO-DANADO`) and the file is left as it was. Every entry is also checked against the CRC-32
of the central directory (#951), and damaged content is never taken as good. A mismatch in a
scenario, run, measurement, map or catalog file that no longer reads is treated as any unreadable
one: excluded, kept byte for byte and reported in `problems`, with the checksum, and the rest of the
project opens (after a save it has a valid checksum and still does not read, so it stays excluded).
A mismatch in an attachment entry (`attachments/<sha256>[.<ext>]`) is kept and reported in the same
way. A write that keeps such an entry never stops for it: it stores the bytes as found under a valid
checksum, and because opening reports nothing afterwards, the engine names the entry in that
write's report (`damagedCarried`, #1367), which the CLI and the MCP server say once. Any other mismatch (the manifest, a model, content that still reads, an entry this version does
not read) refuses the archive, naming the entry. Litter and folder records are not checked. An entry
whose name only one of its two headers marks as UTF-8 is read as the directory says, and a folder
record (a name that ends in `/`) that holds bytes is ignored; `problems` names both.

To rescue the files of a refused archive, unzip a copy with a tool that reports damaged files, such
as Info-ZIP `unzip` (some stop at the first one, others say nothing), remove from the folder the
entry the message names and any other the tool reports, and open the folder as a project in the
desktop app. A folder keeps no checksum, so a damaged file left in it is read as good. A folder
without a project's `model.bpmn` does not open; in a repository, each folder inside `processes/` can
still be opened on its own.

The engine's codes are `LILA-ZIP`, `LILA-ARCHIVE-DAMAGED`, `LILA-NO-MANIFEST`, `LILA-MANIFEST`, `LILA-NO-MODEL`,
`LILA-ENTRY-PATH` (the container) and `LILA-DOCUMENT`, `LILA-PROBLEMS`, `LILA-RUN`,
`LILA-RUN-INPUTS` (the document). Each front end words them itself: the desktop maps them to its
own `E-ZIP`, `E-ARCHIVO-DANADO`, `E-NO-MANIFEST`, `E-MANIFEST`, `E-NO-MODEL`, `E-ENTRY-PATH`, `E-DOCUMENTO`,
`E-DIAGNOSTICO`, `E-CORRIDA`, `E-ENTRADAS-CORRIDA` at the IPC boundary (an explicit map in
`lilaFile.ts`, listed in the `bridge.ts` header); the web app localises them in
`apps/web/src/project.ts`. A `.lila` save runs the same `E-CARPETA-OCUPADA`/`E-CAMBIO-EXTERNO`
guards as a folder save, holding a `<file>.lila.lock` next to the archive while it checks and
writes, so writers in different processes (the desktop, the CLI, MCP servers) take turns; a writer
that cannot get the lock within 3 seconds refuses with `E-ARCHIVO-OCUPADO` (nothing is written). The
holder touches the lock every 2 seconds, so a lock untouched for 10 seconds is removed as left by a
crash; a writer only removes a lock whose token (a random id written into it) it has checked.

Before it removes such a lock of a `.lila`, the writer removes the temporary files of that file
(`<file>.lila.tmp-<random id>`, and no other file). A writer that was suspended for more than 10
seconds (a computer that sleeps) then cannot replace a newer save when it resumes: its save is refused
with `E-ARCHIVO-OCUPADO`. If they cannot be removed (or the folder cannot be listed), nothing is
written, and the answer is `E-DESTINO-INVALIDO`, naming the file or the folder in the way. The lock
stays: saves are refused until it is 10 seconds old again, and then the removal is tried again. A temporary removed this way is of a save that never finished, so the `.lila` still
holds the last one that did.

A save of a `.lila` that is a symbolic link writes the file the link points to, so the link stays
one; the temporary file and the lock are beside that file, the same for both names. A link that leads
to no file is refused with `E-ENLACE-ROTO`. A file with no write permission (the read-only attribute
on Windows) is refused with `E-SOLO-LECTURA`, also when the caller asked to overwrite. Neither
writes anything.

### Only regular files are read

A file of a folder, a `.lila`, a lock and a path a scenario names are read only when they are regular
files, directly or through a symbolic link that is otherwise accepted. Anything else (a named pipe, a
socket, a folder, a device) is not opened. A read that needs it is refused with `E-NO-REGULAR`, naming
it; a manifest that is a link to one is refused the same way. A pipe, a socket or a device where a
folder's files are only listed (a scenario, a run, `process.json`, a catalog object, a map, a file
under `records/` or `attachments/`) is passed over and reported in the problems with `E-NO-REGULAR`; no
save replaces or removes it, and a copy does not carry it. A folder under such a name is passed over in
silence, as before.

The one exception is what the user types for `lila`: a path on its command line, however the argument
holds it (`path`, `--option=path`, `name=path`), and `/dev/stdin` or `/dev/fd/N` wherever it is
written, `extends` included, may be a pipe, so that `lila run model.bpmn <(…)` and `--ops /dev/stdin`
keep working. A `.lila`, the files of a folder that is opened, an attachment and the sheets of a
catalog or of measurements must be regular files.

### More than one writer of a folder

Every writer of a project folder (the desktop's save, `patch_scenario`) holds
`lila-project.json.lock` in the folder, under the same rules, from its checks until it has recorded
what it wrote. The name does not depend on the manifest: a version 1 folder that holds only a
`model.bpmn` uses the same lock, and so does a save of one `.bpmn` of the folder. A process folder of
a repository is written under the lock of the repository.

- **No file goes missing.** Each previous file is kept beside the new one as `*.prev-*` (a hard link,
  or a copy where the disk has none) and the new one is renamed over it. Only a file that the save
  removes is moved aside. The `*.prev-*` files are deleted when every file is in place.
- **A lost lock.** A writer suspended for more than 10 seconds (a computer that sleeps) can lose its
  lock to another one. It reads its token again before each file: if it is not there, it stops,
  deletes its own temporary files and undoes nothing, because undoing could erase the other's save.
  When nothing had been written the answer is `E-ARCHIVO-OCUPADO`, otherwise `E-GUARDADO-CORTADO`.
  If the folder itself is gone (moved or deleted during the save), the answer is
  `E-DESTINO-INVALIDO` instead (`patch_scenario` says it in words): nobody took over. The folder is
  not created again at its old path; if it was moved, what had been written went with it. While a
  large folder is still being deleted file by file it is not gone yet, and the save can answer with
  whatever failed first.
- **Taking a lock over.** A lock is removed, by its owner or by another writer, only while holding
  a claim file for that very lock (`*.lock.stale-*`, exclusive create), so of several writers that
  find a crash's lock none removes the one another has just taken. A crash at that moment can leave
  an empty claim file behind, which does nothing and may be deleted.
- **A folder left half written**, by a lost lock or by a crash, still has its `*.prev-*` files. The
  next time it is opened, the project's problems say that a save was cut short and name them. They
  are never deleted for the user.
- **Opening during a save.** What opens is one save, never the files of two. Opening waits for the
  save to end, or for its lock to count as a crash's, and reads the folder again if a save ran while
  it was being read. A save still running after 11 seconds is reported in the project's problems.
  The process folder of a repository, opened alone, waits for the saves of the repository in the same
  way and reports its cut saves. A program that saves again and again with no pause can keep a reader
  waiting until it reports that the project was still being saved.
- `patch_scenario` refuses, as changed on disk, when a file it worked out its result from was saved by
  another writer before it got the lock.
