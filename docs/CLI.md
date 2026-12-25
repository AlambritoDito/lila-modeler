# CLI (LILA-045/046/047/053, #450)

> Read this in: [Español](es/CLI.md)

`lila` is the command-line front end of `@lila-modeler/engine`: the same validation and simulation
pipeline used by the web app, the desktop app and the MCP server, driven from a terminal. This
page is the reference an agent or a script needs: every command with one real example, its exit
codes, what `--json`/`--csv`/`--xlsx` write, and how to read the result.

Every example below runs from the repository root, against the committed
[`examples/pedido`](../examples/pedido) benchmark. Requires Node.js **22 or later**.

## Install

The CLI ships in the engine package, [`@lila-modeler/engine`](https://www.npmjs.com/package/@lila-modeler/engine)
on npm, under the `latest` tag. Install it, or run it without installing:

```bash
npm install -g @lila-modeler/engine      # puts `lila` on your PATH
npx -p @lila-modeler/engine lila validate model.bpmn
npx @lila-modeler/engine validate model.bpmn
```

The examples below use `npx lila …` from a checkout of the repository, which also has the
`examples/pedido` benchmark they run against:

```bash
git clone https://github.com/AlambritoDito/lila-modeler.git
cd lila-modeler
npm ci
npm run build
```

`npx lila` then resolves the workspace's own binary (`packages/engine/bin/lila.js`), with no
registry lookup.

`npx lila` only finds this CLI inside the checkout (after `npm ci`). Anywhere else it would fetch
the unrelated `lila` package from npm, so from another directory use one of the
`@lila-modeler/engine` commands above, call the bin directly (`node
<checkout>/packages/engine/bin/lila.js …`) or use `npx --no lila …`, which refuses to install.

## `validate`

Parses a `.bpmn` file (or one process of a `.lila`, see [below](#a-lila-as-input-466)), prints its IR (nodes, flows, lanes) and the full validation
(`docs/SEMANTICS.md` §17 error/warning codes). Warnings alone still exit `0`; any error exits `1`.

```bash
npx lila validate examples/pedido/model.bpmn
```
Exit code: `0`.

A model outside the supported profile — here, a boundary event, which the engine does not
simulate (`docs/SEMANTICS.md` §2) — exits `1` and names every problem:

```bash
npx lila validate packages/engine/test/fixtures/boundary-event.bpmn
```
Exit code: `1`.

`--json` prints the same report (`{ ir, ignoredProcessIds, errors, warnings }`, plus
`catalogWarnings` for a version 3 `.lila`, see [Catalog warnings](#a-lila-as-input-466)) as one JSON
document instead of the text above; the exit code rule is the same.

## `run`

Validates model and scenario, simulates with replications, and prints the Bizagi-style tables
(process elements, sequence flows, resources) plus Lila's extras: bottleneck ranking, process
summary, per-outcome breakdown. Exits `1` if the model or the scenario has a validation error, or
if the scenario's `model` does not match the file given on the command line; `0` otherwise.

```bash
npx lila run \
  examples/pedido/model.bpmn examples/pedido/as-is.scenario.json \
  --seed 42 --replications 3 \
  --json results/run.json --csv results/csv --xlsx results/as-is.xlsx
```
Exit code: `0`.

- `--json <file>` writes the deterministic `RunResult` (`docs/RESULTS_FORMAT.md`) as one JSON
  document. Its shape is `runResultSchema`, exported from `@lila-modeler/engine/result-schema` — validate
  against it before trusting a parsed file.
- `--csv <directory>` writes `elements.csv`, `flows.csv`, `resources.csv`, `process.csv` (RFC
  4180) and `log.csv` (the event log, streamed while the run executes, ISO timestamps from
  `run.start`). It is the only flag that writes the event log; `--json` and `--xlsx` do not
  carry it. The MCP `run_simulation` writes the same `log.csv` bytes with `logTo` (`docs/MCP.md`).
- `--xlsx <file>` writes one workbook with the Summary, Elements, Flows, Resources and Parameters
  sheets. No event log sheet — use `--csv` for that.
- All three create missing directories, write to a temporary path and rename atomically, and
  refuse to overwrite a path that is a directory.
- `--save` (with a `.lila` and a scenario of it) stores the run in the project, as the app does;
  see «Storing a run» under [`export`](#export-538).

## `compare`

Simulates two or more scenarios against the same model and prints them side by side: value plus
relative delta against the first (base) scenario, with a `*` marking a statistically significant
difference at the 95% confidence level.

```bash
npx lila compare \
  examples/pedido/model.bpmn \
  examples/pedido/as-is.scenario.json examples/pedido/to-be-3-cajeros.scenario.json \
  --seed 42 --replications 3 \
  --json results/compare.json
```
Exit code: `0`.

The default table is a curated KPI subset; `--all` prints every metric `compare()` produces for
every element, resource, flow and outcome. `--json <file>` writes the `CompareResult`; `--xlsx
<file>` writes one workbook with one tab per scenario plus a Comparison tab (the MCP
`compare_scenarios` writes the same bytes with `format: "xlsx"` and `saveTo`). `compare` has no
`--csv` — it compares finished runs, it does not replay one.

## `export` (#538)

Produces the deliverables without the app — no window, no browser — from the same engine code
the app uses:

- `lila export diagram <model.bpmn|project.lila|folder>` draws the diagram with the engine's own SVG
  renderer (the BPMN DI geometry, Lila Light colours on white). Without `--out` it prints the SVG
  on stdout. With `--overlay bottlenecks|heatmap` (#669) it colours the diagram with a stored run
  of the `.lila` or project folder on the app's scale and Lila Light's `sim.bottleneck` colours: `bottlenecks` tints
  the canvas's bottleneck cut, each with its mean wait and utilization; `heatmap` tints every
  measured task as the Results heat map does, with its wait, and marks the cut. The run is drawn
  on the model it ran on. An overlay on a `.bpmn`, or with no stored run, is an error; so is
  `--run` or `--scenario` without `--overlay`.
- `lila export doc <project.lila|folder> --out file.docx|file.html` writes the process document, as the
  app's «Export document»: diagram, descriptions in flow order (with each element's text
  annotations as `Note` lines; those on a flow, a lane or nothing under the process description),
  the scenario and the results of a stored run. The HTML embeds the SVG diagram and the run's charts as SVG, the same as the app's
  Results charts, except the cycle time histogram (a stored run keeps no per-case times). The
  Word file has **no diagram and no charts**: Word needs a PNG and the engine has no rasteriser.
  A note on stderr says what was left out.
- `lila export results <project.lila|folder> --out book.xlsx|directory` writes the results of a stored
  run: one `.xlsx` (Summary, Elements, Flows, Resources, Parameters), or with `--format csv`
  `elements.csv`, `flows.csv`, `resources.csv` and `process.csv` in the directory, the same files
  `lila run` writes (a stored run keeps no event log, so there is no `log.csv`). It adds the
  resource-wait p50/p90/p95 per element, a `Percentiles` sheet or `percentiles.csv`, from
  simulating the run's stored inputs again; when that re-run does not reproduce the stored KPIs
  (another engine version or platform), they are left out and a note on stderr says why
  (`docs/RESULTS_FORMAT.md` § 12).

`lila export map <project.lila|folder> <map id>` draws a map; see [`map`](#map-1161).

**A project folder** (#745, `docs/PROJECT_FORMAT.md`) is taken by `diagram`, `doc` and `results` in place of
the `.lila`, named by itself or by its `lila-project.json`, and gives the same files as the `.lila`
of those contents, byte order marks included (`docs/PROJECT_FORMAT.md`). A folder without that manifest is refused, and so is one whose manifest is broken
or that lacks a model. A scenario or run that cannot be read is left out, as in a `.lila`. No file of
the folder's project layout is ever a destination, `--force` or not; a new file in the folder is
written as anywhere else.

**A saved version** (RM-09, [`docs/VERSIONS.md`](VERSIONS.md) § 11): `diagram`, `doc` and `process
export-bpmn` take `--version <id>` and export what that version froze instead of the working draft.
The names of roles, systems and documents are those of today's catalog, the document has no results,
and the process may no longer be in the project. `--process` is not needed; one that is not the
version's own exits `1`, as do `--run`, `--scenario` and `--overlay`, and a version whose content is
missing (`E-VERSION`). A content that changed after the version was created is said: in the document,
and on stderr for the diagram and the `.bpmn`. Once a repository has versions, its documents also say
which version and state they come from (`docs/VERSIONS.md` § 8).

`--format` defaults to the extension of `--out` (`.docx`, `.html`, `.xlsx`). `--process` picks
the process of a repository, as elsewhere. **Runs** are the ones the app saved in the `.lila`:
`--run latest` (the default) is the run of the current model and scenario, `--scenario <name>`
narrows it to one scenario (needed when several scenarios have a current run), and `--run <id>`
picks one by id — an error lists the ids; `--run <id>` and `--scenario` together are an error. The document only takes a current run and, without one,
goes without results; `results` without a run is an error saying so. An older run's results are
exported against the model it ran on.

### `export manual` and `export risk-report` (#988)

The two reports of the whole repository, from a `.lila` only:

```text
lila export manual <repo.lila> --out f.docx|f.html [--format docx|html] [--process <slug>]… [--persons] [--force] [--locale en|es]
lila export risk-report <repo.lila> --out f.docx|f.html [--format docx|html] [--persons] [--force] [--locale en|es]
```

- `manual` writes a chapter per process (diagram, element descriptions, risks and controls) and
  annexes of the catalog objects they use and of every KPI that has a value, whether or not anything
  uses it; entries in conflict count as values, only future ones do not, and a KPI whose measurement
  file cannot be read is listed too. `--process`, repeatable, chooses the chapters; they stay in the
  project's order, and an unknown slug is an error naming it.
- `risk-report` writes the risk register, the risk × control matrix, the controls and what is not
  covered. It needs a version 3 repository.
- The HTML has the diagrams. The Word file of the manual has **none** (no rasteriser).
- Names and ids of persons kept in the catalog are **left out** unless `--persons`; they are
  personal data. **Text written by users** (names, descriptions, notes, attributes, diagram labels)
  is printed as written, whatever it says.
- The path written goes to stdout; what was left out or could not be read goes to stderr. The rules
  below about overwriting apply.

**Nothing is overwritten**: an existing output file is an error and nothing is written, unless
`--force`. The file being exported (the `.lila` or `.bpmn`) is never a destination, `--force` or
not, by any path that reaches it. Every file is written to a temporary file next to it and then
published at once, so an error never leaves half a file. With `--force` or without it, a
destination that is there and is not a regular file (a folder, a device, a pipe, a socket) is
refused and left as it is, and so is a path with a parent that is not a folder. A symbolic link at
`--out` is replaced, not written through; one that leads to a device, a pipe or a socket, or that
is directly in `/dev` (`/dev/stdout`), is refused.

```bash
npx lila export diagram examples/pedido.lila --out results/pedido.svg
```
Exit code: `0`.

```bash
npx lila export doc examples/pedido.lila --out results/pedido.html
```
Exit code: `0`.

**Storing a run**: `lila run <project.lila> <scenario> --save` simulates a scenario of the archive
and stores the run in the `.lila` exactly as the app does (same shape, the model and scenario
revisions it ran on, built by the same engine function), so the app opens it as the current run
and `lila export` uses it. The write is atomic and under the file's lock; concurrent saves all
land, and a save after the model or that scenario changed is refused. A `.bpmn` or a scenario file
on disk cannot be saved. The app keeps every run, and so does `--save`:

```text
npx lila run project.lila as-is --seed 42 --replications 5 --save
npx lila export results project.lila --out results/as-is.xlsx
```

`examples/pedido.lila` stores no run, so its results cannot be exported until one is saved (the
message says how):

```bash
npx lila export results examples/pedido.lila --out results/pedido.xlsx
```
Exit code: `1`.

## `process annotate` and `process raci` (#99)

Document a process from the terminal, the way the app's properties panel does, and read back its
RACI matrix:

- `lila process annotate <project.lila> <elementId>` writes into the element with that BPMN id:
  `--documentation <text>` replaces its description (`""` removes it); `--responsibility TYPE:role`
  (repeatable, `TYPE` one of `R`, `A`, `C`, `I`) replaces its whole RACI list, and
  `--clear-responsibilities` empties it; `--ref kind=id` (repeatable; `systemRef`, `documentRef`,
  `riskRef`, `controlRef`, `kpiRef`, `input`, `output`) replaces the lists of the kinds given
  (`kind=` empties one); `--attribute id=value` (repeatable, by attribute id or name) sets an
  extended attribute, checked against the project's attribute definitions (`id=` removes the
  value; the attributes not given stay). It prints the element as it ends up; `--json` prints
  `{ file, process, elementId, dryRun, changed, written, before, after }`.
- `--supplier unit=<id>|role=<id>` and `--customer unit=<id>|role=<id>` (repeatable) replace the
  suppliers or the customers of a process ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 2);
  `--clear-suppliers` and `--clear-customers` empty them. Together with the option of the same list
  they are a usage error. The element is the process or a pool that has one. The text is split at
  the first `=`, and an id the catalog does not have is written as `--ref` writes one (`lila
  validate` reports it). A `type` other than `role` or `unit` is refused unless the process already
  has that same entry. Entries written by hand on the pool of the process are removed from it, and
  the answer says how many (`removedFromPools` in `--json`, where `before` and `after` list the
  suppliers and customers of the process).
- `--uses product=<id>|data-entity=<id>` and `--makes …` (repeatable) replace the products and data
  entities the element uses or makes ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 5);
  `--clear-uses` and `--clear-makes` empty them. Together with the option of the same list they are
  a usage error. Any element that takes `--ref` takes them, the process and a pool included, and
  they are written on the element named; on a process inside a pool they are refused, as `--ref`
  is. The text is split at the first `=`; an empty id is refused, and one the catalog does not have
  is written (`lila validate` reports it). Another type is refused unless the element already has
  that entry in that list. The answer lists `Uses` and `Makes` only for the lists the call writes;
  `before` and `after` of `--json` hold the element's `uses` and `makes`.
- `lila process raci <project.lila>` prints the RACI matrix: a row per element with
  responsibilities, in the order of the process document (`lila export doc`), a column per role.
  `--json` prints `{ file, process, roles, rows }`; `--csv` prints `id,name,lane,<roles>` as CSV.

`--dry-run` shows the result and writes nothing. A write saves the `.lila` atomically, under its
lock, with every other process unchanged (see [A `.lila` as input](#a-lila-as-input-466)); the
model's revision goes up by one, as when the app saves. An unknown element, a type that is not
RACI or an attribute value that does not fit its definition is an error, and nothing is written.

```bash
npx lila process annotate examples/pedido.lila Task_TomarPedido --responsibility R:cajero --responsibility A:gerente --ref systemRef=POS --dry-run
```
Exit code: `0`.

```bash
npx lila process raci examples/pedido.lila --json
```
Exit code: `0`.

## `process attribute` (#633)

Define the extended attributes an element can then have (`--attribute` above), as the app's
attribute dialog does, and list them:

- `lila process attribute define <project.lila> --name <name> --type text|number|list|date
  --applies-to task|gateway|event|subProcess|lane|process` defines one, with `--option <value>`
  (repeatable) for a list and `--default <value>`. Pass the whole definition every time. It
  changes the definition with `--id`; without it, the one with that name (any case) for that
  element type; else it creates one with a deterministic id, `Attr_` and the name in lowercase
  ASCII (`SLA (h)` → `Attr_sla_h`), so running it again changes nothing. The rules are the
  dialog's: a name unique per element type, a list with at least one option, options only on a
  list, a default that fits. `--remove` (with `--id`, or `--name` and `--applies-to`) removes the
  definition and its values; retyping it, changing `--applies-to` or dropping options removes the
  values that no longer fit. It prints the definition and each value removed; `--json` prints
  `{ file, process, dryRun, changed, written, before, after, removedValues, definitions }`.
- `lila process attribute list <project.lila>` prints the definitions of the process; `--json`
  prints `{ file, process, definitions }`.

`--dry-run` shows the result, values to remove included, and writes nothing. A write saves the
`.lila` as `process annotate` does.

```bash
npx lila process attribute define examples/pedido.lila --name SLA --type number --applies-to task --default 24 --dry-run
```
Exit code: `0`.

```bash
npx lila process attribute list examples/pedido.lila --json
```
Exit code: `0`.

## `scenario import` and `scenario template` (#514)

The app's «Download template» and «Import Excel/CSV…» (`docs/SCENARIO_SHEETS.md`) on a scenario
of a `.lila`:

- `lila scenario template <project.lila> <scenario> --out sheet.xlsx` writes the scenario sheet
  (Elements, Arrivals, Resources, Assignments, Calendars), filled in with the scenario's values,
  for a person to fill in. An existing file is refused unless `--force`.
- `lila scenario import <project.lila> <scenario> <sheet.xlsx|sheet.csv>` plans the sheet against
  the resolved scenario and prints each change (`Cashier (cajero) · capacity: 2 → 3`), the rows not
  applied and the notes, then writes the changes into the scenario's own file — its delta when it
  `extends` another, exactly as the app does. A plan that would leave the scenario with errors is
  refused and nothing is written. `--dry-run` prints the plan and writes nothing; `--json` prints
  `{ file, process, scenario, sheet, dryRun, written, tables, changes, issues }`.

```bash
npx lila scenario template examples/pedido.lila as-is --out results/as-is.xlsx
```
Exit code: `0`.

```text
npx lila scenario template project.lila as-is --out as-is.xlsx
# … a person fills in as-is.xlsx …
npx lila scenario import project.lila as-is as-is.xlsx --dry-run
npx lila scenario import project.lila as-is as-is.xlsx
```

## `project show` and `scenario show` (#628)

What a `.lila` holds, read without writing anything — no write, no revision change:

- With a saved version, `project show` also gives `versions` per process, and in text says how many are of
  deleted processes, which are in no count.
- `lila project show <project.lila>` prints the project's name and format version (2 for a
  repository of several processes, 1 otherwise), its [attached files](#attached-files-936) when it
  has any, and, per process, its slug, name, `bpmn:process`
  id, model revision and number of flow nodes, its scenarios (entry, name, revision, `extends`)
  and its saved runs (id, scenario, replications, simulated start, and whether the run is
  **current** or **stale**: stale when the model or the scenario changed after it). A `.lila`
  keeps no date of when a run was taken; `start` is the `run.start` of the scenario it ran.
  `--json` prints `{ file, name, formatVersion, processes: [{ slug, name, processId,
  modelRevision, elements, scenarios: [{ entry, name, revision, extends }], runs: [{ id,
  scenario, start, replications, current }], attributes }] }`, where `attributes` are the
  extended attribute definitions of the process (see `process attribute`), `null` when the model
  cannot be read back whole.
- `lila scenario show <project.lila> <scenario>` prints the scenario as stored (with its
  `extends`), or with `--resolved` merged through `extends` with the engine's defaults — the
  object `patch_scenario` patches, `model` relative to the scenario. Then the validator's notes
  against the process model (errors `E-…` first, then warnings `W-…`), the checks `run` makes
  before it simulates, so it doubles as a scenario lint; it still exits `0` when there are errors.
  `--json` prints `{ file, process, entry, revision, resolved, scenario, runnable, notes }`.

```bash
npx lila project show examples/pedido.lila --json
```
Exit code: `0`.

```bash
npx lila scenario show examples/pedido.lila to-be-3-cajeros --resolved
```
Exit code: `0`.

## `scenario patch` and `project create` (#635)

The CLI side of the MCP tools `patch_scenario` (for a `.lila`) and `create_project`
([`docs/MCP.md`](MCP.md#mcp-and-cli-side-by-side)), over the same engine functions:

- `lila scenario patch <project.lila> <scenario> --patch <ops.json>` applies a
  [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902) (`add`, `replace`, `remove` and `test`;
  no `move` or `copy`) to a scenario of the `.lila`, validates the result against the process
  model and writes it only when it validates. Without `--save-to` it patches the scenario in
  place: the patch applies to the resolved scenario, which is written whole, without `extends`.
  With `--save-to name` it creates (or replaces) the scenario `name`, which `extends` the scenario
  given (or `--extends-from name`) and holds only the keys the patch touched. `--name` and
  `--description` set those of the result. An invalid patch, or a result that does not validate,
  exits `1` and writes nothing. A patch that changes nothing writes nothing and says so: the
  scenario keeps its revision and its saved runs stay current. `--dry-run` validates everything
  and writes nothing; `--json` prints `{ scenario, file, process, entry, written, dryRun, notes }`.
  Patching a loose `.json` scenario is MCP only: from the CLI, edit the file.
- `lila project create <path.lila> --name name --bpmn <file.bpmn>` creates a new `.lila` with one
  process. A model with validation errors exits `1`, unless `--allow-unsimulatable`: then it is
  kept as a diagram that does not simulate, its errors printed as notes. `--scenario name=file.json`
  (repeatable) adds a scenario saved as `name.scenario.json`; a scenario that cannot run yet is
  kept as a draft and listed with what it lacks. A model without a diagram gets one. The file is
  written whole or not at all, and an existing file exits `1` unless `--force`. Over a
  symbolic link, `--force` writes the file the link points to, whatever its name. `--json` prints
  `{ file, name, processId, laidOut, warnings, notes, scenarios }`.

```bash
npx lila scenario patch examples/pedido.lila as-is --patch examples/outline/pedido-patch.json --save-to to-be-4-cocineros --dry-run
```
Exit code: `0`.

```text
Dry run: the result validates and would be written to to-be-4-cocineros.scenario.json; nothing was written.
warning W-ELEMENTO-SIN-PARAMETROS: the element exists in the model and has no parameters; it takes its default values (elements.Task_Empacar).
```

The file already exists, so `project create` refuses it without `--force`:

```bash
npx lila project create examples/pedido.lila --name Orders --bpmn examples/pedido/model.bpmn
```
Exit code: `1`.

```text
lila project create: /…/examples/pedido.lila already exists; nothing was written. Pass --force (`overwrite` in MCP) to replace it.
```

A full round trip, in a folder of your own: create a project, derive a scenario, compare the two.

```text
npx lila project create orders.lila --name Orders --bpmn examples/pedido/model.bpmn --scenario as-is=examples/pedido/as-is.scenario.json
npx lila scenario patch orders.lila as-is --patch examples/outline/pedido-patch.json --save-to to-be-4-cocineros
npx lila compare orders.lila as-is to-be-4-cocineros
```

## `process export-bpmn` and `process import` (#632)

The raw BPMN of one process of a `.lila`, out and in — the MCP tools `get_process_bpmn` and
`put_process_bpmn` ([`docs/MCP.md`](MCP.md#raw-bpmn-of-a-process)):

- `lila process export-bpmn -p <project.lila>` prints the model of the process as stored, or
  writes it to `--out file.bpmn` (an existing file is refused unless `--force`). It writes nothing
  into the `.lila`. With `--version <id>`, the model of that [saved version](#export-538).
- `lila process import -p <project.lila> --bpmn <file.bpmn>` adds the BPMN (a Bizagi export, say)
  as a new process of the `.lila`, which must exist; a version 1 project becomes a repository.
  The slug is `--process`, or comes from `--name`, else from the pool's, the process's or the
  file's name; one already in the file exits `1`. The new process gets an `as-is.scenario.json`
  with the app's defaults (20 arrivals a minute apart, a minute per task). With `--replace` it
  replaces the model of the process `--process` instead: the revision goes up (saved runs go
  stale), the annotations are the new model's, scenario entries that no longer apply are removed
  and printed as notes, and a scenario error the old model did not have exits `1`.

A model with validation errors exits `1` and writes nothing, unless `--allow-unsimulatable`: then
it is kept as a diagram that does not simulate, its errors printed as notes. A file that is not
BPMN is always refused. A model whose simulated process has no diagram is laid out unless
`--no-layout`; one that cannot be (bpmn-moddle cannot read it whole, it is only partly drawn, or
the layouter fails) is kept as given, with a note saying why. The write is
the `.lila`'s atomic, locked write (see [A `.lila` as input](#a-lila-as-input-466)), every other
process unchanged; `--dry-run` writes nothing; `--json` prints the result object of
`put_process_bpmn`: `{ file, mode, slug, name, processId, revision, dryRun, laidOut, summary,
scenarioRemovals, notes, warnings, slugs }`.

Both take the project as `-p/--project <project.lila>` or as a positional `<project.lila>`, and so
do `process raci` and `process attribute` (#645): either convention works, giving both is refused.

```bash
npx lila process export-bpmn -p examples/pedido.lila --out results/pedido.bpmn
```
Exit code: `0`.

```bash
npx lila process import -p examples/pedido.lila --bpmn examples/bizagi-exports/bizagi-miwg-A.1.0-roundtrip.bpmn --dry-run
```
Exit code: `0`.

```text
Dry run: would add process "bizagi-miwg-A.1.0-roundtrip" (bizagi-miwg-a-1-0-roundtrip) to /…/examples/pedido.lila. Nothing was written.
```

A.3.0 has boundary events the simulator does not support, so it is refused unless
`--allow-unsimulatable`:

```bash
npx lila process import -p examples/pedido.lila --bpmn examples/bizagi-exports/bizagi-miwg-A.3.0-roundtrip.bpmn --dry-run
```
Exit code: `1`.

## `process rename|delete` and `scenario rename|delete` (#634)

Tidying up a `.lila` — the MCP tools `rename_process`, `delete_process`, `rename_scenario` and
`delete_scenario` ([`docs/MCP.md`](MCP.md#renaming-and-deleting)), with the same rules:

- `lila process rename <project.lila> <slug> --name <name>` renames a process; its slug stays. A
  project with a single process exits `1`.
- The versions of a deleted process stay; `--delete-versions` deletes them too, released ones included. With a
  saved version in the project, the answer has `keptVersions` or `deletedVersions` (ids), and, only when there
  are some, `unreadableVersions`: cards that could not be read, which stay and may be of the process. A refusal
  deletes none.
- A delete of a process, a saved version or a catalog object, `--dry-run` included, says how many quality
  records name what goes ([quality records](QUALITY_RECORDS.md) § 5.3): `qualityUses` in `--json`, each
  record once, and `unreadableRecords`, the record files that could not be read and are not in that number.
  Each only when it is not 0, also with the records turned off. No name or id of a record is given, and no
  record changes. For a process, records that name one of its saved versions count only with
  `--delete-versions`.
- `lila process delete <project.lila> <slug>` deletes a process with its scenarios and saved runs.
  The last process, or one a call activity of another process names in its `calledElement`, exits
  `1` (the refusal lists those call activities). Down to one process, that one keeps its
  name and slug; if it is named as the project, the project is written as a version 1 archive, where
  the slug follows the name. A process that nodes of a map target (RM-02 § 7.3) exits `1` with
  `E-PROCESO-EN-USO` and those nodes as `<map id>/<node id>`, and a hint naming
  `--remove-references`; with `--remove-references` the process is deleted and those nodes become
  placeholders named after it, in the same write (`detached` in `--json`). It never overrides the
  call-activity refusal. When no map targets the process, the output and every `maps/` entry are
  as before. The `poolLinks` of catalog roles that name the process (`docs/CATALOG_TYPES.md` § 7)
  are removed in the same write, each such role one revision up; the output says how many roles
  (`updatedRoles` in `--json`, absent when none). A refused delete removes no link.
- `lila scenario rename <project.lila> <scenario> --name <name>` renames a scenario; its file stays,
  its revision and those of the scenarios that extend it go up. A name another scenario of the
  process already answers to exits `1`.
- `lila scenario delete <project.lila> <scenario>` deletes a scenario with its saved runs. The last
  scenario of the process, or one other scenarios extend, exits `1`.

`<scenario>` is a scenario of the process (its file name, with or without `.scenario.json`, or its
`"name"`); `--process slug` picks the process of a `.lila` with several. A refusal writes nothing.
The write is the `.lila`'s atomic, locked write (see [A `.lila` as input](#a-lila-as-input-466)),
every other process unchanged; `--dry-run` writes nothing; `--json` prints the result object of the
MCP tool, and without it the CLI prints its `summary` and `notes`.

```bash
npx lila scenario rename examples/pedido.lila to-be-3-cajeros --name TO-BE --dry-run
```
Exit code: `0`.

```text
Dry run: would rename scenario to-be-3-cajeros.scenario.json of process pedido to "TO-BE" in /…/examples/pedido.lila. Nothing was written.
```

The AS-IS cannot go while the TO-BE extends it:

```bash
npx lila scenario delete examples/pedido.lila as-is --dry-run
```
Exit code: `1`.

```bash
npx lila scenario delete examples/pedido.lila to-be-3-cajeros --dry-run --json
```
Exit code: `0`.

pedido is a one-process project, so its process can neither be renamed nor deleted:

```bash
npx lila process delete examples/pedido.lila pedido --dry-run
```
Exit code: `1`.

## `process version` (#1231)

Saved versions of a process ([`docs/VERSIONS.md`](VERSIONS.md)): a frozen copy of its model and
scenarios, inside the `.lila`. They take a `.lila`, not a folder.

```sh
lila process version list <project.lila> [--process slug] [--today YYYY-MM-DD] [--check] [--json]
lila process version show <project.lila> <id> [--today YYYY-MM-DD] [--json]
lila process version create <project.lila> --name name [--process slug] [--note text] [--dry-run] [--json]
lila process version set <project.lila> <id> [--name name] [--note text] [--state draft|in-review|released|archived]
    [--released-on date] [--valid-until date|--clear-valid-until] [--archive-previous] [--today date] [--dry-run] [--json]
lila process version delete <project.lila> <id> [--dry-run] [--json]
lila process version recover <project.lila> <id> --as draft|process [--save-draft-as name|--discard-draft] [--dry-run] [--json]
lila process version compare <project.lila> <before|draft> <after|draft> [--visual] [--results] [--persons] [--json]
```

- `list` prints the cards, newest first, with `expired`, `bytes` and the day used (`--today`, default the
  local date); the integrity is `unchecked` unless `--check`, which reads every frozen file. A version of
  a deleted process is listed under the name it was saved with. A card that cannot be read is in `problems`.
- `create` saves the current draft as a `draft` version. It is refused when nothing changed. `--dry-run`
  gives the size and no id. The first version of a version 1 or 2 project makes it version 3.
- `set` changes name, note (`--note ""` removes it), state and dates. A state is a label that anyone with
  the file can change; it does not prove an approval (the answer says so in `notice`). One released version
  per process: `--archive-previous` archives the other in the same write.
- `delete` cannot be undone. A released version is refused: archive it first. It answers `qualityUses` and
  `unreadableRecords` as the other deletes do ([above](#process-renamedelete-and-scenario-renamedelete-634)).
- `recover --as draft` overwrites the working draft of the process: when no version holds it, say
  `--save-draft-as name` or `--discard-draft`. `--as process` creates a new process. `leftOut` names the
  scenarios that could not be read; `draftLeftOut` those the saved draft lacks.
- A model or a scenario that was not UTF-8 is frozen with replacement characters, not its original bytes;
  the answer warns. `recover` warns about each scenario file it writes with them.
- `compare` says what changed from `before` to `after`, two versions of one process; `draft` is the working
  draft, and a version whose id is `draft` is written `version:draft`. Items are added, removed, changed or
  only moved or redrawn (`visual`: counted, and listed with `--visual`); scenarios are compared apart. A side
  that cannot be read is named with why, and there are no lists. `--results` adds a row per scenario on both
  sides with the saved run of each, `No saved run` when it has none. A saved run counts for a version only
  when it ran exactly that diagram and that scenario, names included. Ids of persons are left out of
  references and values without `--persons`; names, notes and documentation are printed as written. Nothing
  is cut (#1232).
- Refusals are `E-VERSION`, exit `1`, and write nothing. A name that starts with `-` is written `--name=-x`.

```sh
npx lila process version create examples/pedido.lila --name "Before the audit" --dry-run
```

## `catalog` (#673)

The roles, units, systems and documents of a repository's catalog, from the terminal — the MCP
catalog tools ([`docs/MCP.md`](MCP.md#the-catalog)), over the same engine functions and with the
same rules. Every subcommand takes the `.lila` as its first positional:

- `lila catalog list <project.lila>` lists the objects, by type then id (`--type t` for one type),
  with the file's format version. `--json` prints `list_catalog`'s `{ file, formatVersion, objects }`.
  Catalog files that could not be loaded are not listed: a warning on stderr says how many, and
  `--json` adds `filesNotLoaded` (`lila project show` says which and why).
- `lila catalog show <project.lila> <id>` prints one object whole, with its revision (pass it as
  `--base-revision` to `update`). `--json` prints `get_catalog_object`'s `{ file, object }`. When the
  object's file could not be loaded, the command says so, names the file and exits `1`.
- `lila catalog create <project.lila> --type role|unit|system|document|position|person|risk-scale|risk|control|kpi|product|data-entity --name <name>` creates an
  object with a generated id (`<type>-` and 12 characters) and revision 1. `--description text`,
  `--attribute name=value` (repeatable, in order), `--unit-ref id` (a role or a position),
  `--parent-ref id` (a unit), `--external`/`--no-external` (a unit that is outside the organization, and
  with it every unit under it), `--owner-ref id` and `--url url` (a system or a document),
  `--depends-on-ref id` (a system it needs to work; repeatable, never itself),
  `--role-ref id` (a position; repeatable, in order), `--head`/`--no-head` (a position),
  `--position-ref id` (a person; repeatable, in order) and `--pool-link process=pool` (a role;
  repeatable; the pool is everything after the first `=`) set its fields. A `person` is personal
  data that travels with every copy of the file.
  For a risk: `--owner-ref` and `--control-ref id` (repeatable, in order). For a control:
  `--owner-ref`, `--kind preventive|detective|corrective`, `--method manual|semi-automated|automated`,
  `--frequency continuous|per-event|daily|weekly|monthly|quarterly|yearly|ad-hoc`, `--key`/`--no-key`
  (a key control) and `--evidence-ref id` (a document; repeatable, in order). For a KPI:
  `--owner-ref` (a role), `--unit text` (at most 32 characters), `--target n`, `--tolerance n` (0 or
  more), `--direction higher|lower|target`, `--frequency` (as for a control),
  `--source manual|simulated|observed`, `--metric token`
  ([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md) § 5.1) and `--scenario name.scenario.json`; write a
  negative number as `--target=-1`. For a product: `--owner-ref` (a role) and `--component-ref id`
  (a product it is made of; repeatable, in order). For a data entity: `--owner-ref` and `--data-field "name: description"`
  (what is known about each one, never a value; repeatable, in order), and `--relation "id: label"` (an entity it is
  related to, itself allowed, and the words on the line, which may be left out; repeatable). Each option is one entry, cut at its first colon
  that a space or the end follows, never read as JSON; a line break in it is an error, and a name with a colon and a
  space needs MCP or a sheet ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 4). For a risk scale:
  `--likelihood-level label` and `--impact-level label` (repeatable, lowest first, 2 to 10 of
  each, both required) and `--band from=name` (repeatable; `from` is the lowest score, likelihood
  times impact, of the band, the first `1`, ascending; the name is everything after the first `=`).
  The assessment of a risk is not set here: see `assess`.
- `lila catalog update <project.lila> <id> --base-revision n` renames it (`--name`) or changes the
  fields given, with the options of `create`. An option left out keeps its field; `""` removes an
  optional field (MCP's `null`; in `create`, `""` is stored as given, as MCP stores it);
  `--attribute` replaces the whole list and `--clear-attributes` removes it. So do `--role-ref`,
  `--position-ref` and `--pool-link` with their lists, removed by `--clear-role-refs`,
  `--clear-position-refs` and `--clear-pool-links`; `--depends-on-ref` replaces its list too, removed by `--clear-depends-on-refs`; `--no-head` removes `head` and `--no-external` removes `external`. Likewise
  `--control-ref`/`--clear-control-refs`, `--evidence-ref`/`--clear-evidence-refs`, `--component-ref`/`--clear-component-refs`, `--data-field`/`--clear-data-fields`, `--relation`/`--clear-relations`, `--band`/`--clear-bands`
  and `--no-key`; the two level lists of a scale are required, so clearing them is refused. A revision other than the object's exits `1` with `E-REVISION`: read it again.
  `create` and `update` refuse (exit `1`) a reference they add to an id that names no object of
  the expected type, or a component that would make a product contain itself; ids already stored
  are not re-checked.
- `lila catalog assess <project.lila> <risk id> --base-revision n` sets or clears the assessment of
  a risk (`assess_risk`): `--inherent L,I` and `--residual L,I` (likelihood then impact, level
  numbers of the scale, `1` the first), `--clear-inherent`, `--clear-residual`, `--assessed-on
  YYYY-MM-DD`, `--clear-assessed-on` and `--scale id`. Without `--scale` the risk's own scale is
  used, else the only one; a file with none gets a default 5 × 5, labelled in `--locale`, in the
  same write. `--type risk` only disambiguates an id. A level above the scale's is refused.
  `--json` and `--dry-run` work as in `create`.
- `lila catalog delete <project.lila> <id>` deletes an object nothing uses. One in use exits `1`
  with `E-OBJETO-EN-USO` and the list of its uses, unless `--replace-with <id>` (another object of
  the same type takes over every reference) or `--remove-references`. `--base-revision n` is
  checked when given. A `kpi` with measurements also needs `--delete-measurements`, which deletes
  its measurement file with it. A system or document that nodes of maps show is in use too: the
  refusal lists each as `map <map id>/<node id>`, after the other uses. `--remove-references` turns
  those nodes into placeholders with the object's name and `--replace-with` makes them show the other
  object (a name typed on a node stays), in the same write; one line per map, `map <id>: N nodes
  became placeholders` or `map <id>: N nodes now show <type>/<id>`, and `maps` in `--json`, only when
  there are any.
- A document that is **evidence of a quality record** ([quality records](QUALITY_RECORDS.md) § 5.3)
  is not lost in silence: `catalog delete`, `detach`, and `attach` of other bytes over its file are
  refused with `document/<id>: nothing was changed.` and why, unless `--drop-evidence`, also with
  `--dry-run` and with the records turned off. While a record file could not be read, the same holds
  for every document with a file. No record changes.
- `lila catalog usages <project.lila> [<id>]` is "where used" (`find_usages`): the uses of that
  object, each `slug element relation` or `object field`, or, when no object has that id, the
  references to it that do not resolve. Without `<id>`: the uses of every object, every unresolved
  reference and the BPMN process ids declared by more than one process. The nodes of maps that show
  an object come apart, after its uses (`mapUses` in `--json`, only when there are any): a map is not
  a use in the usage index. With an id no object has, they are the broken nodes that name it.
- Saved versions are apart: `usages <id> --versions` adds `versions` (`uses`, and `unreadable`, the versions
  that could not be read) when the project has a version. It needs an id. A use there never refuses a delete:
  with a saved version, `delete` answers `versionUses`, how many versions use the object (not how many uses),
  and `unreadableVersions`, only when there are some, which are not in that count.
- `delete` also answers `qualityUses` and `unreadableRecords`, only when not 0: how many quality records name
  the object and how many record files could not be read ([quality records](QUALITY_RECORDS.md) § 5.3).
- `lila catalog adopt <project.lila> <ref> --type t` turns a reference typed by hand
  (`roleRef="cajero"`, `systemRef="POS"`) into an object (`adopt_reference`): a value that is a
  valid id becomes the object's id; any other gets a generated one, and every reference to it is
  rewritten. `--name` defaults to the value.

`--type` also picks the object when objects of several types share an id. A write saves the
`.lila` atomically, under its lock (see [A `.lila` as input](#a-lila-as-input-466)); a rewritten
model gets a new revision, so its saved runs go stale. `--dry-run` checks everything and writes
nothing; an update that changes nothing writes nothing. A write prints what it did, the object (not
for a delete), the other objects whose reference fields it changed, and one line
per model it rewrote; `--json` prints the tool's result,
`{ file, dryRun, changed, written, object, created, updated, deleted, processes, wouldUpgrade, note? }`.
`--locale en|es` is the tools' `locale`, the same as the global `--lang`.

**Version 3.** The first object created or adopted in a version 1 or 2 file saves it as repository
version 3. The output, a dry run's too, ends with a warning: Lila 1.0.0-beta.15 to beta.28 and older
builds cannot open the upgraded file. `--json` says `wouldUpgrade: true` and carries that `note`.

```bash
npx lila catalog list examples/pedido.lila --json
```
Exit code: `0`.

```bash
npx lila catalog create examples/pedido.lila --type role --name Cashier --dry-run
```
Exit code: `0`.

```text
Dry run: would create role/role-1do2zmmcwzfi in /…/examples/pedido.lila. Nothing was written.
role/role-1do2zmmcwzfi  "Cashier"  revision 1
warning This change saves the file as repository version 3 (it adds a catalog). Lila 1.0.0-beta.15 to 1.0.0-beta.28 and older builds cannot open it; the upgrade cannot be undone.
```

```bash
npx lila catalog create examples/pedido.lila --type control --name Reconciliation --kind detective --method manual --frequency daily --key --dry-run
```
Exit code: `0`.

On a repository with the risk `risk-h2n0sh0wd3p0`, rate it on its scale (in a file with no scale,
this also creates the default one):

```text
npx lila catalog assess hotel.lila risk-h2n0sh0wd3p0 --base-revision 1 --inherent 3,4 --assessed-on 2026-12-01
```

`show` prints the lists of a risk, control or risk scale one entry per line, with the name of each
referenced object, and each band as `Name ≥ from`.

```bash
npx lila catalog adopt examples/pedido.lila cajero --type role --dry-run --json
```
Exit code: `0`.

```bash
npx lila catalog usages examples/pedido.lila
```
Exit code: `0`.

pedido has no catalog yet, so there is nothing to delete:

```bash
npx lila catalog delete examples/pedido.lila cajero
```
Exit code: `1`.

The Receptionist of [`docs/MCP.md`](MCP.md#the-catalog), in a repository of your own (`hotel.lila`,
three processes with a task `Task_1` each): create the role, use it, rename it, and delete it in
favour of another.

```text
npx lila catalog create hotel.lila --type role --name Receptionist
npx lila process annotate hotel.lila Task_1 --process check-in --responsibility R:role-4k9w2m7q1z8c
npx lila catalog usages hotel.lila role-4k9w2m7q1z8c
npx lila catalog update hotel.lila role-4k9w2m7q1z8c --base-revision 1 --name "Front desk agent"
npx lila catalog delete hotel.lila role-4k9w2m7q1z8c
npx lila catalog delete hotel.lila role-4k9w2m7q1z8c --replace-with role-p0x3n8d2r5ta
```

The first delete is refused while the role is in use:

```text
lila catalog delete: E-OBJETO-EN-USO: role/role-4k9w2m7q1z8c is in use (1 use: check-in Task_1 responsibility:R). Nothing was written; delete it with replaceWith (another object of the same type) or removeReferences.
From the CLI: --replace-with <id> (an object of the same type) or --remove-references.
```

### Attached files (#936)

A `document` object may carry one file ([attachments](ATTACHMENTS.md)). The MCP server cannot
attach, extract or read one: these are CLI commands only.

- `lila catalog attach <project.lila> <id> --file <path> --base-revision n` stores the file under
  `attachments/` and sets the document's `attachment`, replacing one it had. Accepted: `pdf`,
  `docx`, `xlsx`, `pptx`, `odt`, `ods`, `odp`, `txt`, `md`, `csv`, `png`, `jpg`, `jpeg`, `gif`,
  `webp` and `svg`, up to 20 MB each and 200 MB together unless the project's `limits` say
  otherwise. A symbolic link is followed; the name stored is the link's own.
- `lila catalog detach <project.lila> <id> --base-revision n` removes the field. An entry that
  nothing else refers to leaves the file in the same write.
- `lila catalog extract <project.lila> <id> --out <path>` checks the file against its hash and
  writes it. A folder as `--out` gets a safe version of the stored name inside it. An existing file
  needs `--force`; the `.lila` itself is never written over. `--json` prints `{ file, bytes }`.
- `lila catalog attachments <project.lila>` lists the documents with an `attachment` field and their
  state (`present`, `missing`, `damaged`, `invalid`), the entries nothing refers to and the names
  under `attachments/` that are not entries. `--verify` also hashes each file, `--prune` removes the
  unreferenced entries and nothing else. `--json` prints `{ file, entries, bytes, documents,
  missing, damaged, unreferenced, foreign, removed? }` (`missing` and `damaged` are document ids).

`attach` and `detach` take `--dry-run` and `--json` (`create`'s result plus `attachmentsWritten` and
`attachmentsRemoved`). A refusal exits `1` with `E-ADJUNTO: <reason>` and writes nothing.

`show` adds `attachmentState` for a document with a file, `delete` of such a document removes the
entry when nothing else refers to it and reports `attachmentsRemoved` (with `--dry-run`, what it
would remove), and `project show` adds a line (`attachments: { count, bytes, missing, unreferenced }`
in `--json`) when the repository has attachments.

```bash
npx lila catalog attach hotel.lila document-x9d2k7m4q1wa --file "Check-in form.pdf" --base-revision 1
npx lila catalog extract hotel.lila document-x9d2k7m4q1wa --out .
npx lila catalog attachments hotel.lila --verify
```

## `project copy` and `project limits` (#937)

- `lila project copy <project.lila> --out <copy.lila>` writes a copy that carries every entry with
  its content byte for byte: saved versions, maps, attached files, unreferenced ones and entries
  this version does not understand. Operating-system litter and writers' leftovers stay behind, as
  in every save. The input is only read. `--without-attachments` leaves out everything under
  `attachments/` and nothing else: each document keeps its `attachment` field and shows the file as
  `missing`; attaching the same file again restores it.
- `--out` must be named `.lila`. An existing file needs `--force` and is replaced whole, never
  merged. The project itself is refused even with `--force`, under any name (another spelling, a hard
  link, a symbolic link). A symbolic link at `--out` is replaced, not written through. A folder, a
  read-only file and a `.lila` of a newer format are not replaced.
- Each attached file a document refers to is checked against its hash. One that does not match is
  copied as found and printed (by the warning about damaged entries instead, when its bytes do not
  match the archive's checksum either). `--json` prints `{ file, attachmentsNotIncluded, attachmentsDamaged }`
  (entry names): the files a document names that the copy does not hold, and those that are not what
  their document says.
- `--without-records` leaves out the [quality records](QUALITY_RECORDS.md) (§ 8.2) and their switch:
  every entry under `records/quality-audit/`, `records/quality-finding/` and `records/quality-action/`
  at any depth, and `records/quality.json`, in any letter case, so the copy has them turned off.
  Measurements, versions, maps, the catalog, runs and attached files stay. A document that a record
  names as evidence stays too, unless `--without-evidence` (only with `--without-records`): it leaves
  out the documents that are only evidence, with the files no other document refers to. A document is
  only evidence when no process, catalog object, map or saved version holds its id, whatever the
  member or the element; when one of those, or a file in their places, could not be read, none is
  left out.
- With `--without-records` the answer also has `recordsLeftOut` (a count of entries) and, each only
  when not empty or 0, `evidenceLeftOut` (a count of documents), `evidenceOnly` (ids, left out or
  not), `evidenceKept` (`[{ id, reason }]`, `used` or `unknown`), `recordsUnreadable` (record files
  whose evidence is therefore not listed) and `unreferencedAttachments` (how many attached files in
  the copy no document refers to). No name or text of a record is given.
- `lila project limits <project.lila>` prints the limits in effect, in bytes: `attachmentBytes` (one
  file, 20 MiB unless set) and `repositoryBytes` (all files, 200 MiB). `--attachment-bytes n` and
  `--repository-bytes n` write them into the manifest; each is a whole number from 1 to 1073741824
  (1 GiB). A limit only applies to what is attached afterwards: it removes nothing. `--dry-run`
  writes nothing. `--json` prints `{ file, limits, dryRun, changed, written, wouldUpgrade }`.
- Only repository version 3 has limits, so setting one in a version 1 or 2 file upgrades it (the
  output says so; `wouldUpgrade` in `--json`), and Lila 1.0.0-beta.28 and older cannot open it.
  Printing changes nothing.

```bash
npx lila project copy hotel.lila --out to-send.lila --without-attachments
npx lila project limits hotel.lila --attachment-bytes 52428800
```

## `catalog export|import` and `process elements` (#823)

The catalog as a spreadsheet and back ([`docs/CATALOG_SHEETS.md`](CATALOG_SHEETS.md), RM-03 § 10),
and the element table of the processes — the MCP tools `export_catalog_sheet` and
`import_catalog_sheet` ([`docs/MCP.md`](MCP.md#the-catalog)) over the same engine functions:

- `lila catalog export <project.lila> --out <file.xlsx|file.csv>` writes the catalog: a workbook
  with one sheet per type (`role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`, `risk`, `control`, `kpi`, `product`, `data-entity`), or only `--type t`; a `.csv` is
  one type, so it needs `--type`. It prints the file and the report: `unknown types: 0`, or, when objects are left out,
  `types without a sheet` (types this build does not know, not exported), `excluded files` (catalog files that could not be
  read: a count of files), each cell that lost characters a workbook cannot hold (`lossy cell:
  <type>/<id> <column>`) and each row left out for a cell over 32,767 characters. It never writes
  the `.lila`. An existing file is not replaced without `--force`, and the `.lila` never is.
- `lila catalog import <project.lila> <sheet.xlsx|sheet.csv>` reads the sheet and plans it: one line
  per row, `create <type>/<id> <fields>`, `update <type>/<id> <fields>` or `nothing <type>/<id>`
  (a row with an empty id is `create <type> (<sheet> row <n>)`); each refused row on stderr as
  `<sheet> row <n> column <c>: <reason>: <message>`; the ignored columns, sheets and companion
  edits; and a summary. Without `--dry-run` it applies the accepted rows as one change and saves
  the `.lila` once, atomically and under its lock (the archive's other entries are kept); nothing
  is written when no row applies, so an unchanged sheet leaves the file untouched. A `.csv` needs
  `--type`; with a workbook, `--type` reads only that sheet. `--create-with-ids` creates a row
  whose id no object has, with that id (without it the row is refused, `unknown-id`). The exit
  code is `1` when any row was refused, on a dry run too — the other rows are applied all the same, and the summary
  says how many of each. The first object created in a version 1 or 2 file prints the version 3
  warning of `catalog create`, on a dry run too. `--json` prints `import_catalog_sheet`'s result:
  `{ file, sheet, format, dryRun, rows, refused, ignoredColumns, ignoredSheets, companionEdits,
  wouldUpgrade, written, applied, created, updated, note? }`.
- `lila process elements <project.lila>` prints the element table (one row per element, the
  columns of RM-03 § 10) of every process, or of `--process slug`, as CSV on stdout; `--out
  file.csv|file.xlsx` writes it instead (`--force` to replace a file). When some row uses or makes
  a product or a data entity, the columns `uses`, `uses.name`, `makes` and `makes.name` follow
  `output.name` ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 11). A process whose model
  cannot be read is named on stderr with the reason and the command exits `1`; the rows of the
  other processes are still printed. `--json` prints `{ file, columns, rows, unreadable }`.

The reasons (`unknown-id`, `no-reference`, `revision`…) are the engine's and its messages are in
English; `--locale es` translates the rest of the output. An agent gets the facts of the element
table per process from `get_process_outline`, `get_raci_matrix` and `find_usages`; there is no MCP
tool for it.

```bash
npx lila catalog export examples/pedido.lila --out catalog.xlsx
```
Exit code: `0`.

```text
Catalog: /…/catalog.xlsx
unknown types: 0; excluded files: 0
```

```bash
npx lila process elements examples/pedido.lila
```
Exit code: `0`.

```text
process,id,name,type,lane,subprocess,documentation,R,R.name,A,A.name,C,C.name,I,I.name,systemRef,systemRef.name,documentRef,documentRef.name,riskRef,riskRef.name,controlRef,controlRef.name,kpiRef,kpiRef.name,input,input.name,output,output.name,calls,next,attributes
pedido,StartEvent_Pedido,Order received,startEvent,,,,,,,,,,,,,,,,,,,,,,,,,,,Take order,
pedido,Task_TomarPedido,Take order,task,,,,,,,,,,,,,,,,,,,,,,,,,,,Prepare and pack,
…
```

On a repository of your own (`hotel.lila`, synthetic): a sheet where the Auditor role gets a unit
and the Billing clerk a unit that does not exist. The dry run writes nothing; the import applies
the first row, refuses the second and exits `1`:

```text
npx lila catalog import hotel.lila roles.csv --type role --dry-run
update role/role-h8ad7t0r3x5q unitRef
roles row 3 column unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.
Dry run: 0 to create, 1 to update, 0 unchanged, 1 refused. Nothing was written.

npx lila catalog import hotel.lila roles.csv --type role
update role/role-h8ad7t0r3x5q unitRef
roles row 3 column unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.
Applied 1 row to /…/hotel.lila, 1 refused.
```

## `risk` (#777)

Read-only views of the risks and controls of a `.lila` ([`docs/CATALOG_TYPES.md`](CATALOG_TYPES.md)
§ 6.5 and § 11), the same answers as the app and as the MCP tools `get_risk_heatmap`,
`get_risk_control_matrix` and `get_process_risks`. No command writes the `.lila`. Every one takes
`--locale en|es`; `--json` prints what its tool returns, with `names` (id → catalog name). A project
folder is refused.

- `lila risk heatmap <project.lila> [--scale id] [--basis inherent|residual] [--json|--csv]`: the
  grid of one scale (likelihood rows highest first, risk names in the cells, `·` when empty), then
  the risks not assessed, not placeable and on a scale that is not in the catalog. `--basis` is
  `inherent` by default. `--scale` is implicit when the catalog has one scale; with several it is
  required (the refusal names them); with none there is no grid (`"scale": null`) and the lists
  still hold the risks.
- `lila risk matrix <project.lila> [--json|--csv]`: per risk its controls, the risks without
  controls, the controls without risks, the control ids that match no control, and the elements
  with a risk and no control on that same element (`coverage` in `--json`; a pool and the process it
  refers to are one element here, listed as the process). Past 1,000,000 cells the
  matrix is not evaluated: the text and `note` say so, `truncated` is `true`, the lists are whole,
  and `--csv` is refused.
- `lila risk register <project.lila> [--process slug] [--json]`: without `--process`, every risk
  (owner, controls, both assessments, date and processes; `columns` and `rows` in `--json`). With
  it, the risks and controls of the process and of each of its elements. An element without an id
  is not listed.
- `lila risk register <project.lila> --xlsx book.xlsx [--force]` writes the register workbook of the
  whole project (the sheets `risk`, `control`, `risk-scale` and a summary), atomically. An existing
  file is not replaced without `--force`, and the `.lila` never is. It takes neither `--process` nor
  `--json`.

A summary value over 32,767 characters is replaced by a note, as in the workbook, and an output that
would repeat names past 50,000,000 characters is refused.

A project without a catalog (version 1 or 2) answers with empty results, says so, and exits `0`. A
refusal (unknown or ambiguous scale, unknown process, a basis that is not one) exits `1`.

```bash
npx lila risk matrix examples/pedido.lila
```
Exit code: `0`.

## `insights` (#927)

Read-only views of a `.lila`: what one process involves, where an object is used and what is
missing. The same figures as the app, and the same answers as the MCP tools `get_process_card`,
`get_object_card`, `get_repository_summary`, `get_process_sipoc` and `get_impact_report`. No command writes the `.lila`,
and a project folder is refused.

- `lila insights process <project.lila> [--process slug]`: the roles (with RACI letters), systems,
  documents, inputs, outputs, risks and controls of a process with the elements that use each, what
  it calls, who calls it and its last saved run. `--process` is implicit when the project holds one.
  What it uses and makes (products and data entities, [PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md)
  § 10) follows the controls as `Uses` and `Makes`, each only when it has an entry, with the type in
  front; `--xlsx` then has a sheet for each, before `Calls`.
- `lila insights object <project.lila> --id id [--type type]`: the card of a role, unit, system,
  document, risk, control, product or data entity: its fields and references, the processes and objects that use it and,
  for a role, its holders and pool links; for a risk, both assessments. `--type` is needed when
  objects of several types have the id. An object that maps show also lists those nodes (map, node,
  name and the group it is in), and its workbook has a `Maps` sheet. A row
  of a relation between data entities (`relatesTo`) ends with its words, after ` · ` and joined by
  `; ` (`labels` in `--json`; in the workbook a last column `Labels`, only in a sheet where some row
  has them).
- `lila insights summary <project.lila>`: activities without a responsible, unresolved references,
  calls, pool links and map targets, unused objects, risks without a control or an assessment and
  elements with an uncontrolled risk. Each section says how much it examined, whether it was not
  checked and why, and whether it is partial because a process could not be read. A map node whose
  object is missing is a map target with its type and id, and an unused object that maps show says on
  how many (`onMaps` in `--json`; the `On maps` column, only when a row has it). Without `--persons`,
  a person's id a map node names is left out, also as the name of a box that has none of its own.

- `lila insights sipoc <project.lila> [--process slug] [--csv out.csv]`: the SIPOC table of one
  process ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 4): a block per `bpmn:process` of its model
  with suppliers, inputs, tasks (in reading order), outputs and customers. The columns are not
  related by row. Inputs also lists the products and data entities the process uses, and Outputs
  those it makes, each with its type in front ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 5.4). `--process` also takes the process id, and when the slug of one process is the id
  of another, the id wins. It says how many data objects are drawn and not listed, how many
  references are on no process and, for a project without a catalog (version 1 or 2), that ids were
  not looked up. An unreadable model prints the reason instead of a table and exits `0`, as
  `insights process` does. `--json` prints what `get_process_sipoc` returns. `--xlsx` and `--csv`
  (each, or both at once) write the exports of § 4.7; neither file is written when one of them
  exists and `--force` is not given. The CSV does not hold the two counts, so the command prints
  them.
- `lila insights impact <project.lila> --id id [--type type] [--csv out.csv]`: "if this changes, what
  does it reach?" ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 6), for a catalog object other than
  a person or a position, or a process (`--type process`, by its id or slug; when the slug of one
  process is the id of another, the id wins). `--type` is needed only when the id belongs to objects
  of two types, processes included, and the error names them. It lists the objects, elements,
  processes and map nodes reached, direct and indirect apart. A system reaches the systems that
  depend on it (`dependsOnRefs`), never the ones it depends on. A product reaches the products that
  contain it (`componentRefs`), never its components; the entities that relate to a data entity
  (`relatesTo`), and the products and entities a role owns, are listed and not followed
  ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 10). A map node shows a reached process or
  an object ([MAP_KINDS.md](MAP_KINDS.md) § 11.3): the subject, or a system, document or product the
  report follows, not one that is only listed because a role owns it. In `--json` such a row has `object`
  (`{ type, id }`) instead of `process`; in the CSV and the workbook its `process` is empty and
  `through` holds `<type>/<id>`. Then come the loops, of calls, units, systems or products, and how many processes
  were read, how many calls resolve to no process and how many ambiguous ones could also reach the
  report. With an unreadable process it says first that the report is partial and names it; with
  nothing reached, `Nothing found in N processes.` `--json` prints the report, which is also what
  `get_impact_report` pages. `--xlsx` and `--csv` write the exports of § 6.8, with the same rules as
  `sipoc`. There is no `--persons`: the report never names a person, and a person's id or name
  typed where a relation or a reason quotes it reads `a person (name left out)`: a RACI type other
  than R, A, C or I that holds a person's id or name, or `person-`, anywhere and in any letter case
  is replaced whole; in the reason of an unreadable process, a person's id is replaced, and a name
  written as in the catalog and as a whole word.

Every one takes `[--json] [--xlsx out.xlsx [--force]] [--locale en|es]` and, except `impact`,
`[--persons]`. Without flags it prints text. `--json` prints the whole answer. `--xlsx` writes the same workbook as the app's engine,
atomically: an existing file is not replaced without `--force`, and the `.lila` never is; with
`--json`, stdout holds only the JSON. A figure with no data says `no data` in the text and is
absent from the JSON. Scenarios or runs that could not be read are warnings on stderr; without
`--persons` their reasons carry no person id and not the text the parser quotes.

**Persons.** By default the output (text, JSON and workbook) carries no person's name: the holders
of a role are its positions and how many persons hold them, and a summary row about a person has
neither name nor id. A person's id written where something else is expected (a risk owned by a
person, say) reads `a person (name left out)`. In the cards and the summary, in the references of products and data (`uses`,
`makes`, and the fields of a product or data entity), one that resolves to nothing, and an unknown
type, read so with a person's id or name, or `person-`, anywhere in it and in any letter case.
`--persons` adds them. They are personal data: an agent that reads this output
sends them to its model provider ([`docs/CATALOG_TYPES.md`](CATALOG_TYPES.md) § 4.3).

A refusal (not a `.lila`, unknown process or id, an id of several types, a type without a card or
without an impact report) exits `1`.

```bash
npx lila insights summary examples/pedido.lila
```
Exit code: `0`.

## `map` (#1161)

Read-only views of the maps of a `.lila` or a project folder (named by itself or by its
`lila-project.json`): the same answers as the MCP tools `list_maps`, `get_map` and `export_map`
([MAP_KINDS.md](MAP_KINDS.md) § 14). Maps are created and edited in the app. No command writes the
project.

- `lila map list <project.lila> [--json]`: the maps by name, then id, each with its `id`, `name`,
  `kind` (absent for a process map), `description`, `revision` and how many `nodes`, `links` and
  `warnings` it has. The map files that were not loaded are warnings on stderr, or `problems` in
  `--json`. A project without maps prints `No maps.` and exits `0`.
- `lila map show <project.lila> <map id> [--json]`: one map. `--json` prints `{ file, map,
  unreadable, notListed, nodes, links, relations, warnings }`: `nodes` in file order, without
  geometry, with `name` as the box shows it, `parent`, `target` (`type`, `id`, `slug` for a
  process, `resolved`) and, for an object, `usedBy`, the number of processes that use it, after
  `madeBy`, the number that make it, on a product or a data entity only ([RM-08](PRODUCTS_AND_DATA.md) § 8);
  `relations` (`depends-on`, `uses`, `has-component`, `makes`, `relates-to`) are read from the catalog and the processes, never from the
  map, and name node ids. At most 4000 are listed; `notListed` counts the rest, and the text says
  `N relations are left out (limit 4,000).` A process that cannot be read is in `unreadable`, and
  then `madeBy`, `usedBy` and `relations` are a minimum.
- `lila export map <project.lila> <map id> [--out file.svg] [--force]`: the map as SVG, paper look,
  with its relations and uses. Without `--out` it prints the SVG on stdout, with nothing added.
  With it, an existing file is not replaced without `--force`, and no file of the project ever is.

Each takes `--locale en|es`, the language of the warnings and texts. A map is named by its id,
never by its name: an unknown id exits `1` with `LILA-NO-MAP`. In a box, its target or a warning, a
person's id written where a process, a map or an object is expected reads
`a person (name left out)`; no option prints it.

```bash
npx lila map list examples/pedido.lila
```
Exit code: `0`.

The example project has no maps, so these two refuse the id:

```bash
npx lila map show examples/pedido.lila map-app1icat10n1
```
Exit code: `1`.

```bash
npx lila export map examples/pedido.lila map-app1icat10n1
```
Exit code: `1`.

`lila map show hotel.lila map-app1icat10n1 --json`, shortened:

```text
{
  "file": "/work/hotel.lila",
  "map": { "id": "map-app1icat10n1", "name": "Applications", "kind": "applications", "revision": 1 },
  "unreadable": [],
  "notListed": 0,
  "nodes": [
    { "id": "node-pms000000001", "kind": "object", "name": "Property system",
      "target": { "type": "system", "id": "system-h0pms00000a1", "resolved": true }, "usedBy": 1 },
    …
  ],
  "links": [],
  "relations": [
    { "relation": "depends-on", "from": "node-pms000000001", "to": "node-pay000000001", "drawn": true },
    …
  ],
  "warnings": []
}
```

## `kpi` (#965, #966)

What every KPI is worth and whether it meets its target, and its measurements
([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md)). Every subcommand takes `--json` (what the MCP tool
returns), `--locale en|es` and `--persons`; ids of persons are left out without the last one.

- `lila kpi status <project.lila> [--process slug] [--today YYYY-MM-DD]`: one line per series, or
  per place of a process, with the value, its date and source, the status and whether it is old.
  Without a value or a status it says why. `--today` defaults to the local date, which is printed.
  Processes, measurement files and runs that could not be read are listed.
- `lila kpi measurements <project.lila> <kpi id>`: every measurement, newest first.
- `lila kpi measure <project.lila> <kpi id> --date YYYY-MM-DD --value n`, with `--process slug`
  (and `--element id`) for a value of one process or element (a negative value is `--value=-5`), `--unit`, `--source manual|observed`
  and `--origin text` (`""` removes it; no person names). There is one value per place and date: a
  different one exits `1` with `E-MEDICION` and both values, unless `--replace`.
- `lila kpi unmeasure <project.lila> <kpi id> --date YYYY-MM-DD` (repeatable), with the same
  `--process` and `--element`; a date with no measurement is refused (`not-found`). For a process
  that is gone, `--process` takes the id the list shows.

- `lila kpi export <project.lila> --out <file.xlsx|file.csv>` writes every measurement as one sheet,
  `kpi-observation` (KPI_MEASUREMENTS.md § 8.1), with blank rows to fill in where there is no
  measurement yet. An existing file needs `--force`; the `.lila` itself is never written over. Cells a
  workbook cannot hold and processes that could not be read are warnings, and so is each KPI left
  out because its measurement file could not be read. The
  sheet holds names, ids and `origin` as stored; `--persons` is only about what is printed.
- `lila kpi import <project.lila> <sheet.xlsx|sheet.csv>` reads such a sheet (§ 8.2) and writes the
  accepted rows as one change. It prints each measurement added or replaced, with every value
  discarded, each refusal with its row, column and reason, the ignored columns, the warnings and the
  counts (`unchanged` rows are only counted). A row with another value than the stored one is refused
  (`exists`) unless `--replace`, which counts for the whole import. `--dry-run` writes nothing, nor
  does a sheet that changes nothing. It exits `1` when any row is refused, the other rows written all
  the same.

`measure`, `unmeasure` and `import` write nothing with `--dry-run`, and refuse a file changed
since it was read (`E-CAMBIO-EXTERNO`).

```bash
lila kpi status hotel.lila --today 2026-12-22
lila kpi measure hotel.lila kpi-h1ch3ck1nm1n --date 2026-12-31 --value 4.2 --origin "Front desk log"
lila kpi export hotel.lila --out kpi.xlsx
lila kpi import hotel.lila kpi.xlsx --dry-run
```

## `quality` (#1297, #1298)

The [quality records](QUALITY_RECORDS.md) of a `.lila` (audits, findings and actions, § 7.4): the
same answers as the MCP tools `list_quality_records` and `get_quality_record`. The subcommands only
read the project; records and their switch are not written by any command. A project folder or its
`lila-project.json` is refused. They are notes of your own work and
do not show that a standard is met.

- `lila quality list <project.lila>`: every record, pending ones first by due date, then the others by
  their newest date. Filters, which combine: `--type quality-audit|quality-finding|quality-action`,
  `--kind k`, `--state s` (`pending` is the pending state of each type), `--overdue`,
  `--process slug` (or the id of a process that is gone), with it `--element id` and `--version id`,
  `--object type/id` (what concerns a risk or a control, what a role owns, what a document is evidence
  of), `--audit id` and `--finding id` (an id no record has is refused). `--json` prints
  `{ file, enabled, today, counts, total, records, unreadable }`, every row.
- `lila quality show <project.lila> <id>`, or `<type>/<id>` when records of several types have the id:
  one record with its `description`, `cause` and, for an action, what it concerns through its
  findings, then `linked`: the findings of an audit or the actions of a finding.

- `lila quality export <project.lila> --out <file.xlsx> [--force]`: every record as a workbook, the
  records of § 7.3, which nothing imports. An existing file needs `--force`,
  and the `.lila` itself is never written over. Sheets, in this order: `summary` (`key`, `value`:
  `today`, `audits`, `findings`, `actions`, `overdue`, `unreadable`, `note`), `quality-audit`,
  `quality-finding`, `quality-action` (one row per record, in id order; each reference column is
  followed by `<field>.name`, and `about` is its compact JSON) and, only with a record file that could
  not be read, `unreadable` (`file`, `message`). Every cell is text or a number, never a formula. A
  record with a cell over 32,767 characters has no row; the command names it. An export of more than
  50,000,000 characters is refused. Characters a workbook cannot hold are dropped from their cell
  ([RM-03](CATALOG_TYPES.md) § 10); the command names the record and the column, and `--json` gains
  `lossy` (`[{ type, id, column }]`, 100 at most, with `lossyNotListed`), only when there is one. On the
  `unreadable` sheet the `id` is the name of the file, 200 characters at most. `--json` prints `{ file, project, today, rows, leftOut, unreadable }`: `leftOut` is
  `[{ type, id, field }]`, 100 at most, with `leftOutNotListed`, and `unreadable` is a number.

All three take `--today YYYY-MM-DD` (default the local date, which the answer carries), `--persons`,
`--locale en|es` and `--json`. Without `--persons`, a person's id written where something else is
expected reads `a person (name left out)`; `name`, `description` and `cause` are printed as written,
in the workbook too. An element of a saved version is named from its frozen model; while a file of the
version is missing it is not read (`resolved: null`), and the workbook writes its id.
One answer holds at most 50,000 references; a list that is cut says how many are left
(`aboutNotListed` and the like). Refusals exit `1` with `E-REGISTRO`.

While the records are turned off, `list` gives only numbers (`counts`, `overdue` being `null`),
prints that the records are hidden and exits `0`; `show` and `export` are refused.

The example project has no records and no switch, so the first command prints that line, with 0, and
the second refuses:

```bash
npx lila quality list examples/pedido.lila
```
Exit code: `0`.

```bash
npx lila quality show examples/pedido.lila quality-finding-b7x1n5t9c3ld
```
Exit code: `1`.

## `mcp`

Starts the MCP server (`@lila-modeler/mcp`) over stdio, for an MCP client to launch — not something you
run directly in a terminal and read from. Details, tool contracts and client registration are in
[`docs/MCP.md`](MCP.md); the underlying command is:

```text
node packages/engine/bin/lila.js mcp
```

`lila mcp` needs `@lila-modeler/mcp` installed next to the engine; the CLI alone stops with
`lila mcp: the package @lila-modeler/mcp is missing`. Outside a checkout, the usual way to start
the server is the package's own command, `npx -y @lila-modeler/mcp`.

## `process`

Creates a process from an **outline**, reads one back (#97) and edits one (#98). An outline is the process as data —
lanes plus an ordered list of steps with branches — and is the same JSON the MCP tool
`create_process` takes; its format and rules are in [`docs/MCP.md`](MCP.md#creating-a-process-from-an-outline).

```text
lila process create --outline <file.json> -p <file.lila> [--name name] [--process slug] [--dry-run] [--json]
lila process show -p <file.lila> [--process slug] [--json]
lila process edit -p <file.lila> --ops <ops.json> [--process slug] [--dry-run] [--no-layout] [--json]
```

`process create` builds the BPMN, lays it out (pool, lanes, flows), validates it and adds it to the
`.lila` as a new `processes/<slug>/` with a base scenario `as-is.scenario.json`; a `.lila` that does
not exist is created. `--name` overrides the outline's name, `--process` picks the slug (derived
from the name otherwise). It never replaces a process: a slug already in the file exits `1` and
writes nothing, and so does an outline with problems (all of them are listed, each with its path).
`--dry-run` builds and checks everything and writes nothing. It prints a one-line summary and the
validator warnings and Lila's notes; `--json` prints the result object of `create_process`
instead, and on a failure `{ "error", "issues" }` (each issue with its `path` and `message`) before
exiting `1`. With a new `.lila`, `--process` must be the slug the name gives.

```bash
npx lila process create --outline examples/outline/credit-application.json -p credit.lila --dry-run
```
Exit code: `0`.

```text
Dry run: would create process "Credit application" (credit-application) in the new file /…/credit.lila: 5 steps, 2 lanes. Nothing was written.
```

The slug `pedido` is taken in `examples/pedido.lila`, so this is refused:

```bash
npx lila process create --outline examples/outline/credit-application.json -p examples/pedido.lila --process pedido --dry-run
```
Exit code: `1`.

`examples/outline/claim-escalation.json` is the 48-hour escalation of the
[agent guide](AGENT_GUIDE.md#example-escalate-after-48-hours): a non-interrupting boundary timer
on «Assess claim» that sends the claim to a supervisor after 48 hours, a default flow, task
variants, and an event gateway where the customer's confirmation races a five-day timer that ends
the case with a terminate end event:

```bash
npx lila process create --outline examples/outline/claim-escalation.json -p claims.lila --dry-run
```
Exit code: `0`.

```text
Dry run: would create process "Claim handling" (claim-handling) in the new file /…/claims.lila: 10 steps, 3 lanes. Nothing was written.
```

Its base scenario runs for one hour, like every created process: lengthen `run.duration` (in the
app, or with the MCP tool `patch_scenario`) before running it, or no case reaches the 48-hour
deadline.

`process show` prints the outline of one process, one step per line with its type, name, lane,
duration, resources and where it goes (`end`, `terminate`, or the branches with their probability
and `default`); the starts come first when the outline lists them (`start` or `timer start`, and the
step each one leads to), and each boundary timer gets a line under its step (`boundary <id>  timer`
or `timer (non-interrupting)`, its name, its delay and where it leads), and so do its data objects
(`data in` or `data out` and the name) and its notes (`note` and the text). `--json` prints `{ slug, outline, warnings }`, the outline in
normal form (the form `create_process` returns). Durations, resources and branch probabilities
come from the process's `as-is.scenario.json`. What an outline cannot carry is reported on stderr.

```bash
npx lila process show -p examples/pedido.lila
```
Exit code: `0`.

```text
Process "Restaurant" (pedido)
  Task_TomarPedido  task  "Take order"  triangular(min=60, mode=120, max=300)  Cashier
  Gateway_ANDFork  and  "Prepare and pack" → Task_Preparar | Task_Empacar
  …
  Gateway_Aprobacion  xor  "Approved?" → Approved: Timer_Reposo (0.78) | Rejected: end (0.22)
  Timer_Reposo  timer  "Rest"  constant(value=600) → end
```

`process edit` applies a list of operations to one process, all or none: the JSON array the MCP
tool `edit_process` takes as `operations` (`add`, `connect`, `remove`, `rename`, `setType`,
`moveToLane`, `addLane`, `removeLane`, `moveLane`, `addBoundary`, `annotate`, `addDataObject`, `setCalledProcess`…; format and rules in
[`docs/MCP.md`](MCP.md#editing-a-process)). Every
operation is checked, the result is validated, and the `.lila` is written only if all of it is fine;
otherwise it exits `1`, writes nothing and lists every problem with the index of its operation. The
process is laid out again unless `--no-layout`, which keeps every position and only places the new
shapes. It prints a summary, one line per operation, notes (each scenario entry removed because it no
longer applies, with its previous values, so the process still simulates; branch probabilities that
no longer add up) and the validator warnings; `--json`
prints the result object of `edit_process`. `--dry-run` writes nothing.

`examples/outline/pedido-edit.json` adds a "Charge" step with a duration and the cashier, renames
and retypes two steps, adds two lanes and moves the cooking to the kitchen lane:

```bash
npx lila process edit -p examples/pedido.lila --ops examples/outline/pedido-edit.json --dry-run
```
Exit code: `0`.

```text
Dry run: would edit process "pedido" (pedido) in /…/examples/pedido.lila: 6 operations, 0 elements removed. Nothing was written.
  0: added task "Task_Cobrar" after "Task_TomarPedido"
  1: renamed "Task_Preparar": "Prepare food" → "Cook"
  2: "Task_Revisar": task → userTask
  3: added lane "Counter" (Lane_1)
  4: added lane "Kitchen" (Lane_2)
  5: moved "Task_Preparar" to lane "Kitchen"
warning W-MSGFLOW Process_Restaurante: Process_Restaurante: 2 message flows (bpmn:messageFlow) were ignored.
```

Removing the parallel split is ambiguous (one flow in, two out), so the whole edit is refused,
the rename included:

```bash
npx lila process edit -p examples/pedido.lila --ops examples/outline/pedido-edit-ambiguous.json --dry-run
```
Exit code: `1`.

```text
lila process: the edit was refused; nothing was changed:
  operations[1].id: cannot remove "Gateway_ANDFork": with 1 incoming and 2 outgoing flows it is not clear how to reconnect them. Remove or reconnect its flows first.
```

## What a write of a model keeps

This holds for the commands and MCP tools that write a BPMN model. The output is written anew from
what the reader took from the file, not edited as text.

- A tab or carriage return written as a reference (`&#9;`, `&#13;`, `&#xD;`) in an attribute or in
  the text of an element stays a reference, also when the change moves or copies the value. A value
  the change sets anew is written with the characters, unless the file has that same text with
  references. Where a file has one text both ways, each is told by its place, and a copy of it to
  another place is written with the characters. White space around an id is not part of the id and goes.
- A write is refused, naming the element, when a BPMN element has twice a child of which only one is
  read (two conditions on a flow, two `targetRef` in a data association) and the one that would be
  left out has an attribute or content. Two `conversationAssociation` are the exception: the format
  allows them, one is read, and the other is lost without a refusal.

These are not kept, and nothing warns of it:

- XML comments (one inside another tool's element may survive) and processing instructions.
- The order of mixed text in another tool's element: in `<a>one<b/>two</a>`, `one` and `two` come out
  together, before `<b/>`.
- Text that is only white space, references included, also next to a CDATA section:
  `<documentation>&#9;</documentation>` comes out empty.
- The layout: indentation, the order of attributes and declarations, and CDATA sections, which may
  come out as escaped text.

## General options

Apply to every subcommand, in any position on the command line:

- `--lang en|es` — language of the output (messages, not column names or BPMN IDs, which are a
  stable contract). Default: `LILA_LANG`, then `LANG`, English if neither is set.
- `-h`, `--help` — usage for `lila` or `lila <command> --help`.
- `-v`, `--version`, or the `version` subcommand — prints the installed `@lila-modeler/engine` version
  and exits `0`.

```bash
npx lila --version
```
Exit code: `0`.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The command ran; `validate` may still have printed warnings. |
| `1` | Usage error, unknown command, a model/scenario validation error, an outline with problems or a process that already exists (`process create`), an edit that is refused (`process edit`), a scenario whose `model` does not match the file given, a `.lila` that cannot be opened or whose process or scenario cannot be found, an export with no run or over an existing file, a catalog refusal (`E-OBJETO-EN-USO`, `E-REVISION`, an unknown id or bad fields), a `catalog import` with a refused row (the other rows still applied), a `process elements` with a process it could not read, or an uncaught error from the command (message on stderr). |

## For agents

A model change is safe to hand back only after this loop, all against `--json` output so a script
can decide without parsing prose:

1. **Validate first.** `lila validate model.bpmn --json`; check the exit code, then `errors`
   (`code`, `id`, `message`). Stop here if it is not `0` — nothing downstream is trustworthy.
2. **Run with a fixed seed and enough replications** for a narrow confidence interval:
   `lila run model.bpmn scenario.json --seed 1 --replications 30 --json results/run.json`.
3. **Read `results/run.json`** with any JSON tool. Its shape matches `docs/RESULTS_FORMAT.md`
   and validates against `runResultSchema` (`@lila-modeler/engine/result-schema`); column names are the
   Bizagi-parity contract in `docs/BIZAGI_PARITY.md`, not renamed per language.
4. **To evaluate a change**, write a second scenario that `extends` the first with only the
   changed keys (`docs/SCENARIO_FORMAT.md`), then `lila compare model.bpmn base.json
   changed.json --seed 1 --replications 30 --json results/compare.json`. Read each row's
   `deltaRel` and `significant`; a metric can move without `significant` being true at low
   replication counts.

The text tables on stdout carry the same numbers; they exist for a human at a terminal, not for
parsing.

## A `.lila` as input (#466)

A command that writes a `.lila` keeps, byte for byte, an entry it cannot use that does not match
its checksum (CRC-32), and stores it under a valid one, so opening the project never reports it
again. That command says so once (#1367): a warning on stderr with the first twenty entry
names and how many more there are and, in a `--json` answer, `damagedCarried` with all of them. An archive without damage prints nothing new.

A `.lila` file is a **zip** of a Lila project folder (`docs/PROJECT_FORMAT.md`). `validate`, `run`
and `compare` take it wherever they take a `.bpmn`; nothing has to be unzipped first. The
committed [`examples/pedido.lila`](../examples/pedido.lila) is the `examples/pedido` folder in one
file:

```bash
npx lila validate examples/pedido.lila
```
Exit code: `0`.

With a `.lila` model, a **scenario argument** is resolved in this order:

1. **An existing file** at that path (relative to the current directory) is that file, as with a
   `.bpmn`. It is simulated against the process in the archive; its own `model` field is not
   compared with the archive, and `validateScenario` still rejects an element id that the
   process does not have.
2. **Otherwise it names a scenario of the process**, by its entry name
   (`to-be-3-cajeros.scenario.json`), the same name without `.scenario.json`
   (`to-be-3-cajeros`), or the scenario's `"name"` (`"TO-BE 3 cashiers"`, which must then be
   unique in the process). Its `model` and `extends` resolve inside the archive, exactly as in
   the project folder. A name that matches nothing lists the scenarios that exist.

```bash
npx lila run examples/pedido.lila as-is --seed 42 --replications 3 --json results/run.json
```
Exit code: `0`.

```bash
npx lila compare examples/pedido.lila as-is to-be-3-cajeros --seed 42 --replications 3
```
Exit code: `0`.

Both print, and write, exactly what the same commands print on `examples/pedido/model.bpmn` and
its scenario files. Output paths (`--json`, `--csv`, `--xlsx`) are unchanged: relative to the
current directory, never inside the archive — the CLI does not write to a `.lila`.

**Several processes.** A version 2 project (a *repository*, `docs/PROJECT_FORMAT.md`) holds more
than one process, each with its own model and scenarios. `--process <slug>` picks one; with a
single process it is implicit, and with several and no `--process` the command stops with an
error that lists the slugs. A slug that is not in the project is an error too, and so is
`--process` with a `.bpmn`:

```bash
npx lila validate examples/pedido.lila --process facturacion
```
Exit code: `1`.

```text
lila run project.lila as-is --process pedido --seed 1 --replications 30 --json results/run.json
```

**Catalog warnings (#95).** For a version 3 `.lila` (a repository with a catalog), `validate` also
lists the process's references that match no catalog object (`W-REF-SIN-CATALOGO`) and its
activities without a Responsible role (`W-ACTIVIDAD-SIN-RESPONSABLE`), plus, for the whole
repository, the reference fields of catalog objects that match nothing (`W-REF-SIN-CATALOGO`) or
repeat an id in a list (`W-REF-DUPLICADA`): in a `Catalog warnings (N):`
section of the text output, when there are any, and in `catalogWarnings` with `--json`. They never
change the exit code; a `.bpmn` and a version 1 or 2 project print exactly what they printed before,
and they are also left out when the process's model cannot be read without losing content
([SEMANTICS.md § 17](SEMANTICS.md#17-error-and-warning-catalog)).

**Saved versions (#1224).** For a repository with [saved versions](VERSIONS.md), `catalogWarnings` also
says which frozen files changed or are missing (`W-VERSION-CAMBIADA`, `W-VERSION-INCOMPLETA`) and which
processes have more than one released version (`W-VERSION-LIBERADAS`), for the whole repository and
whatever `--process` says; these stay when the process's model cannot be read. The folder of a saved
version, `records/process-version/<id>/`, is not a project: opening or saving it as one is refused
(`E-VERSION`). `validate`, `run` and `export diagram` still take its `model.bpmn`.

**Quality records (#1293).** While the [quality records](QUALITY_RECORDS.md) of the repository are on,
`validate` also lists their warnings, after every other one and whatever `--process` says: a reference
that does not resolve (`W-REGISTRO-AUSENTE`), a date that does not fit the state or a finding that is
not open with an open action (`W-REGISTRO-ESTADO`), dates out of order (`W-REGISTRO-FECHAS`) and, past
1,000, how many are left out (`W-REGISTRO-LIMITE`). Each entry is `{ code, file, field, message }`, the
last one `{ code, count, message }`. An element of a saved version is looked for in its frozen
model, a changed one included; while a file of the version is missing, it gives no warning.

The MCP tools accept a `.lila` the same way, and `patch_scenario` can write a scenario back into
one (`docs/MCP.md`).
