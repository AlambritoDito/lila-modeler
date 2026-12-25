# KPI measurements (RM-05): values, status and where they come from

> Read this in: [Español](es/KPI_MEASUREMENTS.md).

**Status:** proposed on 2026-12-22 (ADR-037); the contract for the KPI epic (#911, session 11).
Nothing in this document is implemented unless it says "today". It builds on
[the repository contract](REPOSITORY_CONTRACT.md) (RM-01) and completes the `kpi` type of
[the catalog types](CATALOG_TYPES.md) (RM-03 § 4.7), whose definition stays there.

The words **must**, **must not** and **may** are normative. "The app" means the web app and the
desktop app alike; "the engine" means `@lila-modeler/engine` (and through it the CLI and the MCP
server). "Today" means `origin/lote/a1-v2` at `7ee7ff80` (2.0.0-alpha.8); "1.0.x" means 1.0.2 on
`origin/main`. A claim marked **(ran)** was checked by running a built engine on hand-made files;
**(read)** means the code was read and not run.

## 1. What this contract adds

- **A measurement**: one number for one KPI on one date, with its unit, its source and, when it is
  about one place, the process or element it measures. Typed by hand or imported from Excel or CSV.
- **One file per KPI**, `records/kpi-observation/<KPI id>.json` (§ 2).
- **Three fields on the `kpi` object**: `tolerance`, `metric` and `scenario` (§ 3).
- **Simulated values**, read from a saved run and never stored (§ 5). Their date is the optional
  `savedAt` of a stored run (#924).
- **A status** of three levels from a target and one tolerance (§ 6), and a rule for when a value is
  **old** (§ 7).

Four rules hold everywhere, in every view, export and tool answer:

1. **Missing is not zero.** A KPI without a value says so and why (§ 6.4). It is never drawn at 0,
   never counted as missed and never counted as met.
2. **Every value says** whether it is manual, observed or simulated, with its date, its unit and,
   when known, its origin.
3. **An old value is shown as old**, next to its status, and is counted apart.
4. **Nothing is combined.** Lila never adds, averages or weighs measurements, places or KPIs.

## 2. Where measurements live

### 2.1 One file per KPI

```
records/kpi-observation/<KPI id>.json      every measurement of that KPI
```

- The file name is the id of the KPI, so nothing lists the files and nothing maps ids to paths:
  they are discovered by listing the folder, as catalog objects and maps are. The manifest does not
  change.
- Only a `.json` file directly under `records/kpi-observation/` is a measurement file. A deeper path
  or another extension is kept silently, as today for every entry under a reserved name.
- A KPI without measurements has no file. Removing the last measurement removes the file.

**Why one file per KPI.** Measured by running the built engine's ZIP library on synthetic
measurements of about 130 bytes each, on one Apple silicon machine (indicative, not the reference
hardware of RM-01 § 9.2):

| Measurements | One list per file: JSON text | Zipped | Parse | One file per measurement, zipped | Write the ZIP |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 133 KB | 7 KB | under 1 ms | 298 KB | 21 ms |
| 5,000 | 664 KB | 35 KB | 1 ms | 1.5 MB | 94 ms |
| 20,000 | 2.7 MB | 138 KB | 4 ms | 6.0 MB | 449 ms |
| 50,000 | 6.6 MB | 345 KB | 11 ms | 15 MB | 1,533 ms |

- One file per measurement costs about 40 times the space, and a `.lila` may hold fewer than 65,535
  entries ([RM-04](ATTACHMENTS.md) § 10.1), so a long history would stop the repository from saving.
- One file per KPI and period (a year, say) bounds the file but splits one history in pieces, needs
  a rule for the period and saves little: 13 years of daily values are 5,000 lines.
- One file for all KPIs would make every edit of any KPI touch the same file.

### 2.2 The file

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `formatVersion` | integer | yes | `1`. |
| `type` | string | yes | `kpi-observation`; must equal the folder. |
| `id` | string | yes | The id of the KPI; must equal the file name without `.json`. |
| `measurements` | array (§ 2.3) | yes | May be empty when read; a writer removes the file instead. |

There is **no `revision`**: two copies that each add a value would both change that line and
conflict on it for nothing. What protects a write is the identity rule of § 4.1 and the container's
own check for external changes (`E-CAMBIO-EXTERNO`), which exists today.

### 2.3 One measurement

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `process` | process id | no | The process measured. Absent: the KPI as a whole. | Text of the id grammar (RM-01 § 2.3). |
| `element` | BPMN id | no | The element of that process that was measured. | Non-empty text; only with `process`. |
| `date` | date | yes | The day the value stands for: the last day of the period it covers (§ 4.2). | `YYYY-MM-DD`, a real date. |
| `value` | number | yes | The value, in `unit`. Zero and negative values are ordinary values. | A finite JSON number. |
| `unit` | string | no | The unit the value was taken in (§ 4.4). | As `kpi.unit`: not empty after trimming, at most 32 characters. |
| `source` | enum | yes | `manual` (assessed by a person) or `observed` (measured in operation). | One of the two. `simulated` is never stored (§ 5). |
| `origin` | string | no | Where the number comes from: a report, a system, a survey. | Not empty after trimming; at most 200 characters; no line break. |

`{ process, element }` is the reference of RM-01 § 3.3, as two flat fields so that each one is a
column of a sheet.

A measurement of the process itself has **no `element`**, also when the usage index names the
`bpmn:process` (RM-01 § 3.3); a write whose `element` is a `bpmn:process` of that model stores none. The
several `bpmn:process` of a collaboration are one place. Found in a file, such an `element` is not one
of the model's elements: it is kept and reported (`W-MEDICION-AMBITO`).

**No person names.** There is no author, owner or "measured by" field and none is reserved. The role
that answers for the indicator is `kpi.ownerRef`, a **role** of the catalog and never a person
(RM-03 § 5.3). `origin` is free text, so the form and the import screen **must** say next to it that
it travels with every copy of the file and is not the place for a person's name.

```json
{
  "formatVersion": 1,
  "type": "kpi-observation",
  "id": "kpi-h2ch3ck1nt1m",
  "measurements": [
    {"date":"2026-10-31","value":5.2,"unit":"min","source":"observed","origin":"Front desk log"},
    {"date":"2026-11-30","value":4.6,"unit":"min","source":"observed","origin":"Front desk log"},
    {"process":"process-h1chk1n0a2b3","element":"Task_Verify","date":"2026-11-30","value":1.5,"unit":"min","source":"manual"}
  ]
}
```

### 2.4 Canonical write

- The members in the order of § 2.2, two-space indentation, a final newline, and **one measurement
  per line** in compact JSON, its fields in the order of § 2.3. One line per value is what lets git
  show and merge measurements one by one.
- Measurements are sorted by `process` (absent first), then `element` (absent first), then `date`,
  each by code unit; entries with the same identity keep their order. The order carries no meaning; a
  reader accepts any.
- Numbers are written as `JSON.stringify` writes them: `-0` becomes `0`, and `1e21` becomes `1e+21`.
- Fields this build does not know are kept after the known ones, in a measurement and in the file.
- A file nobody changed keeps the bytes it was read with, however it is formatted, as catalog
  objects and maps do today.
- In a `.lila`, measurement files are written among the kept entries, by name, exactly where they
  are written today. An untouched archive that already held them is therefore the same bytes.

### 2.5 Two copies edited apart

Lila has no server: two people can each work on a copy of the file. This contract does not solve
that; it keeps the damage small and visible.

- **Folders in git.** Different KPIs are different files. Within one KPI, each value is a line, and
  values that do not touch each other merge. Two values added at the same place conflict in git as
  any text does. A file left with conflict marks is not JSON: it is excluded and kept (§ 9), never
  half read.
- **Two `.lila` copies.** Export the measurements of one (§ 8) and import them into the other. The
  import is idempotent (§ 4.1): equal values are skipped, new ones are added and different ones are
  listed for the user to decide.
- A merge that leaves two values for the same date shows as a conflict and yields no value (§ 4.1).
- The measurement form and the import screen **must** say, in one line, that values live in this
  file and that two copies edited apart are not brought together on their own. This is ADR-029's
  warning about records in a file, and it applies here.

### 2.6 `records/`, and what this contract does not take

[ADR-029](DECISIONS.md) describes `records/` as optional quality records, off until the user turns
them on. **KPI measurements live under `records/` and are not behind that switch.** The switch belongs
to quality records alone (epic #919).

- **Why.** ADR-029 asks for the switch because audits, findings and corrective actions are workflow:
  assignment, due dates, notifications, an audit trail. A measurement is a dated number that the
  user typed or imported on purpose; it has no state and nobody to notify. A user who defines a KPI
  expects to write its value without first enabling something the app does not recommend.
- **What stays of ADR-029** is the warning about two people editing two copies (§ 2.5).
- This contract owns **only `records/kpi-observation/`**. Every other name under `records/` stays
  reserved for later contracts and is kept silently, as today.
- An operation on quality records (turn off, "save a copy without records", a filter) **must** name
  the types it covers and **must not** act on the whole `records/` folder.

## 3. The `kpi` object

RM-03 § 4.7 defines the object. This contract adds three fields, in the order `ownerRef`, `unit`,
`target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario`:

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `tolerance` | number | no | How far from the target is still near it, in `unit`; an amount, not a percentage (§ 6.1). | A finite number, 0 or more. |
| `metric` | enum | no | The result a `simulated` KPI reads (§ 5.1). | One of the tokens of § 5.1. |
| `scenario` | string | no | The scenario whose run it reads: the entry name, `as-is.scenario.json` (§ 5.2). | Non-empty text ending in `.scenario.json`, without `/`. |

- A field that breaks its validation makes the object read-only, by RM-03 § 2.6. An unknown `metric`
  is most likely a token of a newer build.
- `metric` and `scenario` are kept and ignored while `source` is not `simulated`.
- `current` and `thresholds`, reserved by RM-03, **stay reserved and unused**: a current value is
  derived, never written in the definition, and free thresholds are out (§ 15).

```json
{
  "type": "kpi",
  "id": "kpi-h5s1mch3ck1n",
  "name": "Check-in time, simulated",
  "revision": 1,
  "ownerRef": "role-h6sh3f8t2s7v",
  "unit": "min",
  "target": 4,
  "tolerance": 1,
  "direction": "lower",
  "source": "simulated",
  "metric": "process.cycleTime.mean",
  "scenario": "as-is.scenario.json"
}
```

**What `source` means now.** `simulated` means the value is read from a run and nothing is measured.
`manual` or `observed` is what a new measurement takes unless it says otherwise. Each measurement
stores its own `source`, so changing the KPI's never relabels the past. To compare what is measured
with what is simulated, define two KPIs.

## 4. Identity, dates, corrections and units

### 4.1 Identity and duplicates

**A measurement is identified by its KPI, its place (`process`, `element`) and its `date`.** There is
at most one value per KPI, place and day. It has no generated id: an id would make the same row
imported twice two measurements.

| A write brings | The file has | What happens |
| --- | --- | --- |
| A new identity | — | Added. |
| An identity it has, and every field given equals the stored one | The same | Nothing is written: `unchanged`. Importing the same sheet any number of times changes nothing (a conflict: § 8.2). |
| An identity it has, with another value, unit, source or origin | Something else | **Refused**, reason `exists`, showing both, unless the caller asks to **replace**. |

- **`unit` not given means `kpi.unit`**, always: the value is read in the KPI's unit of today, so
  against a value stored in another unit it is a different measurement. `source` or `origin` not given
  is not compared and, on a replace, keeps its stored value; for a new identity `source` is the KPI's.
  In a sheet, an absent column and an empty cell both mean "not given", except an empty `origin` cell
  in a present column, which removes it.
- Several values a day are out (§ 15): summarize them before writing.

**Found in a file** (a merge, a hand edit), more than one entry with the same identity:

- identical entries count once (`W-MEDICION-DUPLICADA`), and the next write of the file leaves one;
- entries that differ are a **conflict**: that date has no value, and when it is the newest one the
  KPI has none (reason `conflict`). Lila does not choose. Every entry is listed; replacing or
  deleting that date settles it, and until then other writes keep all of them.

### 4.2 Dates and time zones

- `date` is a **calendar date without time or zone**: the day as the people who measured call it. It
  is never converted, so it reads the same everywhere.
- For a value that covers a period it is the **last day** of the period: the November average is
  `2026-11-30`. The period itself is not stored; `kpi.frequency` says how long it is.
- "Today" is the calendar date where the reader is. The engine never reads a clock: every function
  that needs today takes it as an argument (`today: 'YYYY-MM-DD'`). The app passes the device's
  date; the CLI and the MCP server pass that of the machine they run on, and accept another.
- **A date after today** is accepted and kept (a plan, a time zone ahead, a typo). It is never the
  last value and never drawn on the line until its day comes; it is listed as `future`, and the form
  and the import preview point it out.

### 4.3 Corrections and deletion

- A correction **replaces** the stored value. A deletion removes it. Both are explicit, name the
  identity and are one undoable command.
- **The file keeps no history of corrections** and is not an audit trail. Whoever needs one keeps the
  folder in git.
- An import never deletes: a value missing from a sheet stays.

### 4.4 Units, and changing the unit of a KPI

- A measurement takes `kpi.unit` when it is written. A different unit is refused (reason
  `unit-mismatch`); nothing is converted. A KPI without a unit takes measurements without a unit.
- **Changing `kpi.unit` when there are measurements is allowed and changes none of them.** The form
  says how many are in the old unit, and that `target` and `tolerance` are now read in the new one.
- Two units are the same when their trimmed text is identical; `min` and `mins` are not. Both absent
  is the same; one absent is not.
- A measurement in another unit is kept, listed with its own unit, left out of the line and counted
  there. When it is the **last** one, it is shown as it is and there is **no status** (reason
  `other-unit`): the previous value is not used in its place, because it would look like the current
  one.
- **Relabel** is the one bulk operation: it changes the text of a unit in every measurement of the
  KPI that has it, and no number. It is for a correction of spelling (`mins` → `min`), or for giving
  a unit to values that had none, and the confirmation says that numbers are not converted. To
  change scale, export, convert in the spreadsheet and import with *replace*.

### 4.5 The place of a measurement

A KPI may be linked from several places: `lila:kpiRef` on a process or on elements, in one model or
several (RM-03 § 5.2). The link says **where the indicator applies** and stays in the BPMN. The place
of a measurement says **what that number measured**. It is a fact about the number, not a second copy
of the link.

- The measurements of one KPI with the same place are a **series**. Each series has its own last
  value, status and line; the target, tolerance and unit are the KPI's for all. Places that need
  different targets are different KPIs.
- **On a place** (the process card, an element), a KPI shows the series of exactly that place. When
  there is none, or it holds only values dated after today, it shows the series without a place,
  marked **"whole indicator"**. When there is none either, it has no value. It never shows the series of another place, nor adds elements up to
  their process.
- **In the list of KPIs** each KPI has one row per series, and one row without a value when it has
  none.
- A measurement for a place that the KPI is not linked from is accepted and shown in the KPI's list.

## 5. Simulated values

### 5.1 Which metrics

`metric` is one of these tokens. Each is a field of `RunResult` ([results format](RESULTS_FORMAT.md)
§ 2 and § 5); `element.` stands for `elements[<the linked element>]`.

| Token | Dimension | Has a value when `process.started` > 0 and |
| --- | --- | --- |
| `process.cycleTime.mean`, `.p50`, `.p90`, `.p95`, `.max` | time | `process.completed` > 0, and the scenario **has a duration** |
| `process.waitTime.mean`, `.p50`, `.p90`, `.p95`, `.max` | time | `process.completed` > 0, and the scenario **has a wait** |
| `process.completed` | count of cases | — |
| `process.throughputPerHour` | cases per hour | — |
| `process.costPerCase` | money | `process.completed` > 0, and the scenario **has a cost** |
| `process.totalCost` | money | the scenario **has a cost** |
| `process.withinServiceLevel` | fraction | `process.completed` > 0, the scenario declares `run.serviceLevel` and **has a duration** |
| `element.completed` | count | — |
| `element.processing.mean`, `.max` | time | the element's `completed` > 0, and it has a `processingTime` |
| `element.resourceWait.mean`, `.max` | time | the element's `completed` > 0, and it has `resources` |
| `element.offHoursWait.mean`, `.max` | time | the element's `completed` > 0, and it **has a calendar** |
| `element.queueLength.mean`, `.max` | count | it has `resources` or **has a calendar** |
| `element.fixedCostTotal` | money | it has a `fixedCost` |

A stored model (`inputs.xml`) that cannot be read gives no value to the metrics that need it
(`not-in-run`).

The conditions are read in the scenario the run used, `inputs.scenario`; an empty `resources` list
counts as none:

- An **activity** here is a task, a call activity, or an intermediate catch event that the engine
  simulates as a delay (a timer, or a message after an event-based gateway); never a boundary event. In
  the parsed model: a node of type `task`, or of type `timer` without `attachedTo`. The kinds are read
  from the model the run used, `inputs.xml`, never from the current one.
- It **has a cost** when some `resources[].costPerHour`, `resources[].fixedCost` or
  `elements[].fixedCost` is above 0. A resolved scenario fills the costs of resources with 0, so there
  a cost nobody entered cannot be told from one entered as 0.
- An element **has a calendar** when it, or a pool in its `resources`, has a `calendar`; when such a
  pool has its capacity by calendar; or when it has `resources` and there is a calendar named
  `default`.
- It **has a duration** when some activity has a `processingTime`. It **has a wait** when some activity
  has `resources` or has a calendar.

**Why.** The engine writes 0 both for what no case observed (the results format, § 2 "The empty set")
and for what nobody entered: the same model without costs, without resources or without durations gives
a cost, a wait or a cycle time of exactly 0 **(ran)**. "Cost per case, lower, target 50" would then
read as met. The KPI has **no value** instead:

- `no-cost`: the scenario of the run has no cost for the metric.
- `not-entered`: a duration, resources, a calendar or the service level that the metric needs is
  missing.
- `no-observation`: no case started, or none completed where the metric needs one.

When these conditions hold, a 0 is a real 0.

- The `element.` time metrics and `queueLength` apply to activities. On any other element they are
  always 0, which is not a measurement (reason `not-in-run`). An embedded sub-process has no entry in a
  run (`not-in-run` too).
- With several replications the value is the top-level one, the mean across replications.
- Metrics of resource pools, flows and outcomes (`byEndEvent`) are not in the list: no `lila:kpiRef`
  points at a pool, and the others can be added as tokens later. The prefixes `resource.` and
  `outcome.` are reserved.

**Units.** The engine reports seconds, fractions and the run's currency. `kpi.unit` decides the
conversion, and only these units are understood:

| Dimension | `unit` accepted | Conversion |
| --- | --- | --- |
| time | `s`, `min`, `h`, `d` | ÷ 1, 60, 3,600 or 86,400. `d` is 24 hours, not a working day. |
| fraction | `%` | × 100 |
| money | The run's `run.currency` (`MXN`) | None. A run without a currency never matches. |
| count, cases per hour | Any, or none | None: `unit` is a label. Throughput is always per hour. |

Any other unit gives **no value** (reason `unit-mismatch`). A value is never shown under a unit it is
not in.

### 5.2 Which run

A simulated KPI has **one value per place it is linked from**, and none when it is linked from
nowhere (`not-linked`).

1. **Level.** A `process.` metric needs a link on the `bpmn:process`; an `element.` metric needs a
   link on an element. Otherwise: `wrong-level`. In a collaboration a run covers
   the whole model, so its linked processes give one `process.` reading.
2. **Scenario.** The scenario named by `scenario` in that process; when it has none by that name,
   `no-scenario`. When the field is absent and the process has exactly one scenario, that one;
   otherwise `scenario-not-chosen`.
3. **Run.** `lastSavedRun` (#924, `project/runs.ts`) is the only rule that orders stored runs; this
   contract adds none. It is given the **current** runs of that scenario (`isCurrentRun`), exactly as
   Results does.
4. **No current run, but older ones:** `lastSavedRun` over all the runs of that scenario. The value is
   shown as **old** (§ 7): `model-changed` when it reports `modelChanged`, otherwise
   `scenario-changed`.
5. **No run at all:** no value (`no-run`).

A run that was stopped (`cancelled` in its result) holds only part of what it was to simulate: it
is never read, as if it were not there.

### 5.3 Derived, never stored

A simulated value is computed from the run each time and is written nowhere: not in the KPI and not
as a measurement. A copy would keep saying a number after the run that explains it is gone.

- **The run is deleted**, or its scenario is, or a shared copy was saved without runs: the KPI falls
  back to another run by § 5.2, or has no value. The old number is not remembered.
- **The model or the scenario changed:** the value stays, marked old, until it is simulated again.
  Reading a KPI never starts a simulation.
- **No history and no line.** Runs of different versions of a model are not measurements of one thing
  over time; comparing scenarios is what Results does.
- Writing a measurement to a KPI whose `source` is `simulated` is refused (reason `simulated`). The
  measurements it had before its source changed are kept and listed as past values; they never give
  the status.

### 5.4 The date of a simulated value: `savedAt`

A stored run has no date today: `StoredRun` is `id`, `scenarioName`, `result` and `inputs`
**(read)**, `inputs.scenario.run.start` is the simulated calendar and not when it ran, and an archive
writes the runs sorted by their random id, so their order says nothing either **(ran)**. Rule 2 of
§ 1 needs the optional `savedAt` of #924. Its form, and when a run counts as undated, are defined only
in [the project format](PROJECT_FORMAT.md), "When a run was saved". `storedRun` takes it as an
argument; its callers (the app, `lila run --save`, `run_simulation` with `saveRun`) read the clock.
Runs already stored are never given one.

- 1.0.0, 1.0.2 and 2.0.0-alpha.8 all open a run that has it, report nothing and write it back
  **(ran)**.
- **On screen**, the app shows the calendar date of that instant where the reader is.
- **In files and answers** (JSON, MCP, the text of the CLI, any export), the date is `savedAt` exactly
  as stored, an instant in UTC. The same file and the same `today` give the same output on every
  machine.
- When the run is undated, the value says **"date not recorded"** (`null` in JSON), and nothing is
  guessed.

## 6. Status

### 6.1 The formula

The status compares the value *v* with `target` *T* and `tolerance` *t*, all in the KPI's unit. There
are three levels: **`met`**, **`near`** and **`missed`**.

| `direction` | `met` | `near` | `missed` |
| --- | --- | --- | --- |
| `higher` | *v* ≥ *T* | *T* − *t* ≤ *v* < *T* | *v* < *T* − *t* |
| `lower` | *v* ≤ *T* | *T* < *v* ≤ *T* + *t* | *v* > *T* + *t* |
| `target` | *T* − *t* ≤ *v* ≤ *T* + *t* | not `met`, and *T* − 2*t* ≤ *v* ≤ *T* + 2*t* | otherwise |

- **`tolerance` is an amount in the unit, not a percentage**, so it works with a target of zero and
  with negative targets, where a percentage does not.
- With `higher` and `lower`, the target is a limit and the tolerance is the strip on its wrong side.
  With `target`, hitting the exact number is luck, so the tolerance is what counts as on target and
  the same width again is near.
- **Missing or zero tolerance.** With `higher` and `lower` both mean the same: there is no `near`.
  With `target`, 0 means only the exact value is `met` and there is no `near`; missing means there is
  no status (`no-tolerance`), because nobody said how close is close enough.
- **Missing target, direction or value:** no status, with the reason. A target of 0 is a target.
- **Decimal comparison.** The stored *v* is used, not the rounded one on screen. Each of *v*, *T*,
  *T* ± *t* and *T* ± 2*t* is rounded to 12 significant digits before it is compared
  (`Number(x.toPrecision(12))`). Without it, 0.7 against a target of 0.8 and a tolerance of 0.1 would
  be `missed`, since 0.8 − 0.1 is 0.7000000000000001 in binary. A difference *v* − *T* is never
  compared: subtracting close numbers loses the digits the rounding needs.

### 6.2 Worked examples

Every row was computed with the formula above **(ran)**. "—" is a missing field.

| Indicator | `direction` | `target` | `tolerance` | Value | Status |
| --- | --- | --- | --- | --- | --- |
| Check-in time, min | `lower` | 4 | 1 | 3.8 | `met` |
| | `lower` | 4 | 1 | 4 | `met` |
| | `lower` | 4 | 1 | 4.6 | `near` |
| | `lower` | 4 | 1 | 5 | `near` |
| | `lower` | 4 | 1 | 5.1 | `missed` |
| | `lower` | 4 | — | 4.6 | `missed` |
| Complaints | `lower` | 0 | 2 | 0 | `met` |
| | `lower` | 0 | 2 | 2 | `near` |
| Occupancy, % | `higher` | 95 | 5 | 92 | `near` |
| | `higher` | 95 | 5 | 0 | `missed` (a measured 0) |
| | `higher` | 95 | 5 | — | none: `no-measurement` |
| Share of direct bookings | `higher` | 0.8 | 0.1 | 0.7 | `near` |
| Margin change, points | `higher` | −5 | 1 | −3 | `met` |
| | `higher` | −5 | 1 | −5.5 | `near` |
| | `higher` | −5 | 1 | −7 | `missed` |
| Room temperature, °C | `target` | 21 | 1 | 21.5 | `met` |
| | `target` | 21 | 1 | 19 | `near` |
| | `target` | 21 | 1 | 24 | `missed` |
| | `target` | 21 | 0 | 21.1 | `missed` |
| | `target` | 21 | — | 21 | none: `no-tolerance` |
| Fill weight, g | `target` | 10000 | 0.01 | 10000.01 | `met` |
| | `target` | 10000 | 0.01 | 9999.98 | `near` |
| Any | `higher` | — | 1 | 5 | none: `no-target` |
| | — | 4 | 1 | 5 | none: `no-direction` |

### 6.3 The last value and the line

- The **last value** of a series is the one with the greatest `date` that is not after today.
- The **line** draws the values of one series, in the KPI's unit, up to today, placed by date and
  joined in order. Conflicts and values in another unit are left out, and the view says how many. It
  shows the target, and at most the newest 500 values, saying how many are older. A gap is never
  drawn as 0 and no value is made up between two dates. With one value there is a point and no line.
- **Never by colour alone.** A status always has its word (Met, Near, Missed; Cumple, Cerca, No
  cumple) and a shape of its own; "old" and "no value" are words too. The line has a text
  alternative with the last value and its date, and its values are available as a table.
- The status is that of the last value only. The line gives none to past values: the target may have
  been another one then, and nothing records it.

### 6.4 Why there is no value or no status

`kpiReadings` (§ 12) gives one stable reason; each front end words it. The first that applies wins.
A `kpi` object is read-only when a field breaks its validation (§ 3); for the status and the
readings such a field counts as absent (an unknown `metric` answers `no-metric`, `target: "4"`
`no-target`), so no status is ever computed from what is not a number. A broken `scenario` is the
exception: it answers `no-scenario`, so that the only scenario of a process is not read in place of
the one that was meant.

On a place, a series with only values dated after today does not count: the whole indicator answers
when it has a value, marked as such. A reading of a place without a value has that place as `place`.

| Reason | Applies to | Meaning |
| --- | --- | --- |
| `unreadable` | measured | The measurement file is excluded (§ 9.1). |
| `no-measurement` | measured | No measurement up to today. |
| `conflict` | measured | The last date holds values that differ (§ 4.1). |
| `no-metric` | simulated | `metric` is absent. |
| `process-unreadable` | simulated | No process or element that can be read has this KPI, and a process could not be read: it may be linked there. |
| `not-linked` | simulated | No process or element has this KPI. |
| `wrong-level` | simulated | § 5.2, rule 1. |
| `no-scenario`, `scenario-not-chosen` | simulated | § 5.2, rule 2. |
| `no-run` | simulated | § 5.2, rule 5. |
| `not-in-run` | simulated | The run has no such element, or the metric does not apply to its kind (§ 5.1). |
| `no-cost` | simulated | The scenario of the run has no costs, or the element has no `fixedCost` for `element.fixedCostTotal` (§ 5.1). |
| `not-entered` | simulated | The scenario lacks what the metric measures (§ 5.1). |
| `no-observation` | simulated | No case observed it (§ 5.1). |
| `unit-mismatch` | simulated | `unit` does not fit the metric (§ 5.1). |
| `other-unit` | status only | The last value is in another unit (§ 4.4). |
| `no-target`, `no-direction`, `no-tolerance` | status only | § 6.1. |

## 7. When a value is old

**Measured values** are old by age: when the days from `date` to today are **more than** this. Days
are whole calendar days, the difference of the two dates as UTC midnights; no time zone or clock change
enters.

| `frequency` | Days | Example |
| --- | --- | --- |
| `continuous`, `daily` | 4 | Friday 18 December's value is old on Wednesday the 23rd: a weekend does not make it old. |
| `weekly` | 14 | |
| `monthly` | 62 | `2026-10-31` is current on `2027-01-01` and old on `2027-01-02`: November was missed. |
| `quarterly` | 184 | |
| `yearly` | 731 | |
| `per-event`, `ad-hoc`, absent | never | There is no next value to expect. The date is always shown. |

Except for the first row, that is two of the longest periods: a value is old when a whole period went
by without a new one, not a few days after it ends, while the next is being prepared.

**Simulated values** are old when their run is not current (§ 5.2, rule 4), whatever their age. They
have no expected frequency.

- Old is **a mark next to the status, not a fourth level**: "Met, old (2026-08-31)". The status is
  still that of the value.
- Any count or summary of statuses **must** count old values and KPIs without a status apart. "12
  met" never includes an old one.

## 8. Excel and CSV

### 8.1 The sheet

One sheet named `kpi-observation`, for export and import alike; a CSV is the same table. Row 1 holds
these keys, exactly:

| Column | Cell | Import |
| --- | --- | --- |
| `kpi` | The KPI id. | Required. Never matched by name. |
| `kpi.name` | Its name. | Never read. |
| `process` | The process id, or empty. | |
| `process.name` | Its name. | Never read. |
| `element` | The BPMN id, or empty. | Only with `process`. |
| `element.name` | Its name. | Never read. |
| `date` | **Text** `YYYY-MM-DD`. | Required. Also a date cell (below). |
| `value` | Number. | Required. A cell shown as a percentage, a date or a time is refused (`cell-type`): its stored number is not the one on screen. Text is accepted when it is a number with a decimal point; `4,6` is refused, not guessed. |
| `unit` | Text. | Empty or absent: the KPI's. |
| `source` | `manual` or `observed`. | Empty or absent: not given (§ 4.1). |
| `origin` | Text. | Optional. |

- The smallest sheet that imports has `kpi`, `date` and `value`. Unknown columns are ignored and the
  import says which. A workbook is read from the sheet named `kpi-observation` or, when it has none
  and only one visible sheet, from that one.
- **Date cells are accepted here**, unlike in the catalog sheets (RM-03 § 10): people keep their
  measurements in spreadsheets with real dates, and refusing them would refuse almost every file. A
  numeric date cell becomes the calendar day the sheet shows, by the workbook's own date system (1900
  or 1904), its time dropped. A serial below 61 in the 1900 system is refused (`cell-type`): Excel
  counts a day there that never existed. A plain number in `date` is refused: nothing says it is a
  date.
- **Blank rows are the template.** The export adds, for each KPI that is not simulated, one row with
  empty `date` and `value` per place it is linked from that has no measurement, and one without a
  place when it has neither links nor measurements. The import skips a row whose `date` and `value`
  are both empty. A person can fill the export in and import it back.

### 8.2 The import

- It plans first and writes after, as the catalog import does: each row is `add`, `replace`,
  `unchanged` or refused with its row, column and reason. The preview shows the numbers of each and
  the old value next to the new one.
- **Replacing is a choice made once for the import**, off by default. While it is off, a row with
  another value is refused with `exists`. The rest of the accepted rows are still written.
- The export writes equal entries once and every entry of a conflict. On import, without *replace*, a
  row equal to **any** stored entry of its identity is `unchanged`; among the remaining rows, two with
  the same identity are both refused (`duplicate-row`).
- With *replace*, an identity with at most one stored value takes one row, or rows that all equal that
  value, which are `unchanged`. Any other set of several rows is refused whole, also the rows of it
  that equal the stored value (`duplicate-row`, or what is wrong with the row itself), and nothing is
  written for it. So two rows do not differ because one leaves out a `source`, `origin` or `unit` that
  the other gives, when both equal the stored value; for a new identity any two rows are refused.
  *Replace* thus never writes a value that the next import of the same sheet would undo.
- A conflict is settled by a write with *replace* that brings **one** row for its identity: that value
  stays as the only one, also when it equals one of the stored entries. `source` or `origin` not given
  is then taken from the entry it equals, if exactly one, and otherwise as for a new identity. The
  preview and the answer list **every** value that is discarded. Without *replace* nothing is
  discarded, and a sheet that brings back every entry of the conflict is `unchanged`. With *replace*,
  several rows for the identity of a conflict are all refused (`duplicate-row`), equal or not, and
  nothing of that conflict is written; the only exception is a sheet that brings each of its distinct
  entries exactly once and no other row for it, which is `unchanged`.
- Two stored elements that a sheet writes the same way (they differ only in what a cell drops, as
  spaces around them) cannot be told apart. A row equal to a stored value of either is `unchanged` and
  settles no conflict, also with *replace*; any other row for them is refused (`invalid`).
- "Equal" compares each cell given with the cell the export would write for that entry, as the catalog
  import does, and comes before any other check. So **an unmodified export is a no-op**: also for
  measurements in an old unit or without one, of a KPI that is now simulated, or whose process is gone,
  and for text a sheet changes on the way.
- One import is one undoable command. Applied to a document that changed since the plan, it is
  planned again.
- CSV uses the engine's CSV writer, with its formula-injection rule (#743), undone on import.

### 8.3 Other exports

Measurements are **not** part of `lila catalog export`, which keeps its sheets; its `kpi` sheet has
the definition, with the three new columns (RM-03 § 10). No existing document or export gains a KPI
section as a side effect.

## 9. Reading rules and diagnostics

Opening never refuses a repository because of a measurement.

### 9.1 A file is loaded whole or not at all

A file with anything invalid is **excluded, explained in `problems` and kept byte for byte**, like a
broken map. Loading the valid part would show a history with holes nobody is told about. The text is
`<detail> Not loaded; kept as is.`, with the first detail that applies:

| Situation | `<detail>` |
| --- | --- |
| Not JSON | The parser's message. |
| The file name is not an id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| A `formatVersion` other than 1 | `"formatVersion" <n> is not understood by this version.` |
| `type`, `id` or `measurements` missing or wrong | `"<field>" is not valid.` |
| An entry breaks § 2.3 | `measurements[<n>]: "<field>" is not valid.`, `<n>` from 0 |

While it is excluded, the KPI says its measurements cannot be read (`unreadable`), never that it has
none, and every write to it is refused: the app must not overwrite a file somebody has to fix.

A later build that adds an optional field needs no new `formatVersion`; one that changes what a field
means does.

### 9.2 Lint warnings

In `catalogWarnings` of `lila validate` and `validate_bpmn` and on the app's KPI board. The file
is loaded and the entry kept. Both texts are normative:

| Code | English | Spanish |
| --- | --- | --- |
| `W-MEDICION-SIN-KPI` | `<file>: no KPI <id> in the catalog; its <n> measurements are kept as they are.` | `<file>: no hay ningún KPI <id> en el catálogo; sus <n> mediciones se conservan tal cual.` |
| `W-MEDICION-DUPLICADA` | `<file>: <n> equal entries for <date>; they count once.` | `<file>: <n> entradas iguales para <date>; cuentan una vez.` |
| `W-MEDICION-CONFLICTO` | `<file>: <n> different values for <date>; none is used until one is chosen.` | `<file>: <n> valores distintos para <date>; no se usa ninguno hasta que se elija uno.` |
| `W-MEDICION-AMBITO` | `<file>: <n> measurements are of <place>, which is not in the repository; they are kept as they are.` | `<file>: <n> mediciones son de <place>, que no está en el repositorio; se conservan tal cual.` |
| `W-KPI-METRICA`, unit | `kpi/<id>: the unit "<unit>" does not fit the metric <metric>; it has no value.` | `kpi/<id>: la unidad "<unit>" no corresponde a la métrica <metric>; no tiene valor.` |
| `W-KPI-METRICA`, level | `kpi/<id>: the metric <metric> does not apply to <place>, where it is linked.` | `kpi/<id>: la métrica <metric> no aplica a <place>, donde está vinculado.` |

`W-MEDICION-AMBITO` is one warning per file and place. A currency is never a lint warning: it depends
on the run.

### 9.3 Refused writes

Engine code `LILA-MEASUREMENT`, shown as **`E-MEDICION`**, with a stable `reason`:

| Reason | When |
| --- | --- |
| `no-kpi` | The KPI does not exist. |
| `read-only` | The KPI object is read-only (RM-03 § 2.6). |
| `unreadable` | Its measurement file is excluded (§ 9.1). |
| `simulated` | The KPI's `source` is `simulated`. |
| `invalid`, `cell-type` | A field breaks § 2.3; a cell is of a kind its column does not take. |
| `no-source` | Neither the write nor the KPI says `manual` or `observed`. |
| `no-process` | `process` names no process of the repository. |
| `unit-mismatch` | § 4.4. |
| `exists` | § 4.1. |
| `duplicate-row` | § 8.2. |
| `not-found` | A deletion names a measurement that does not exist. |
| `limit` | § 13. |

Deleting measurements and relabelling need only a readable file: they work on a simulated, read-only
or missing KPI too, since that is how its past values are cleaned up.

## 10. Valid ids, cycles and references to what does not exist

### 10.1 Ids

- This contract introduces **no new id**. The file is keyed by a KPI id (RM-01 § 2.3) and a
  measurement holds a process id (RM-01 § 3.2) and a BPMN element id.
- **`Object.prototype` members** (#762). The KPI grammar excludes `__proto__`, `toString`,
  `hasOwnProperty` and `valueOf` and **admits `constructor`**: `records/kpi-observation/constructor.json`
  is a valid file, and 2.0.0-alpha.8 keeps it byte for byte **(ran)**. A BPMN element id may be any of
  them.
- Implementations **must not** look up a KPI, a process, an element, a scenario name, a date, a metric
  token or a unit in a plain object. Use `Map` and `Set`, and `Object.hasOwn` to read `elements[id]`
  of a run. The identity key joins its parts without ambiguity (`JSON.stringify([kpi, process, element,
  date])`), never with a separator an id may contain. Acceptance includes a KPI, a process and an
  element named `constructor`.

### 10.2 Cycles

None is possible: a measurement points at a KPI and a place, and nothing points at a measurement.

### 10.3 References (#761)

| Reference | On read, to something missing | Added by a write |
| --- | --- | --- |
| The file's `id` → a KPI | Accepted, kept, listed apart as measurements without a KPI. `W-MEDICION-SIN-KPI` | Refused: `no-kpi` |
| `process` | Accepted, kept, shown with the id marked unresolved. `W-MEDICION-AMBITO` | Refused: `no-process` |
| `element` | The same | **Accepted**, with the warning: checking it needs the parsed model, and the diagram may come later |
| `kpi.scenario` | Accepted; no value, `no-scenario` | Accepted: the same KPI may be linked from processes that do not have it yet |

Measurements are not uses in the usage index of RM-01 § 4.

### 10.4 Safe delete

- **Deleting a KPI that has measurements is refused**, `LILA-CATALOG` with the reason
  `has-measurements` and their number, unless the caller passes `deleteMeasurements`. Then the object
  and its file go in one undoable command. In the app, the confirmation says how many and is that
  option. An excluded file is never deleted, so with one the deletion is refused (`unreadable`), also
  when the document holds measurements of that KPI, as a recovery copy may (#1191). The desktop app
  looks at the file again at each deletion. A file with no measurements (`[]`) goes with its KPI and
  refuses nothing.
- The rule of RM-01 § 3.4 about links comes first and is unchanged (`E-OBJETO-EN-USO`).
  `replaceWith` and `removeReferences` rewrite the BPMN and **never move measurements** to the
  replacement: they measured another indicator.
- **Deleting a process or an element keeps its measurements**, which then show as unresolved. They are
  facts about the past, not links, so they are not what RM-01 § 3.4 means by references left behind.
  The confirmation of deleting a process says how many are kept and where to delete them. Deleting an
  element on the canvas asks nothing. Either way they stay listed, as unresolved, in the KPI board and in
  the detail of the KPI, where the user may delete them. The runs of a deleted process go with it, as
  today, and with them its simulated values.
- Renaming anything writes no measurement file: nothing here holds a name.
- **Importing a process or a KPI from another repository** does not bring measurements, since they
  belong to where they were taken; the import says so. The sheet of § 8 moves them.

## 11. Compatibility on open

### 11.1 What each build does

| Container | 1.0.x | 2.0.0-alpha.8 |
| --- | --- | --- |
| Version 3 `.lila` | Refuses, `LILA-MANIFEST`, "declares version 3" **(ran)**. Never writes. | Opens. The `kpi` is a read-only object of an unknown type; measurement files are kept silently, no `problems` **(ran)**. Saves both byte for byte, and two saves are identical **(ran)**. |
| Version 3 folder | Refuses, `E-MANIFEST` **(ran)**. | Opens with no `problems`; a save does not touch the measurement file **(ran)**. |
| Version 1 `.lila` with a `records/` added by hand | Opens and reports the entry; 1.0.0 does not write it back, 1.0.2 keeps it **(ran)**. | Opens as version 3 **(ran)** and saves version 3. |

- 2.0.0-alpha.8 refuses to edit or delete a `kpi`, with or without `removeReferences` **(ran)**. It can
  delete a process that measurements name; they show as unresolved in the first build that reads them.
- The rule of RM-04 § 9.1 (kept entries survive every save path) covers these files today. Once a
  build reads them they are part of the document, like maps, and travel with it.

### 11.2 Version

**The repository version stays 3.** RM-01 § 1.4 takes a new one only when an older reader would
corrupt a file by editing around it, and 2.0.0-alpha.8 does not. **A measurement file forces version
3**, as every entry under `records/` does today; `formatVersionOf` must answer 3 for a document that
holds one, and the first one asks the question the first catalog object asks.

A `kpi` file written by hand before this contract may hold `tolerance`, `metric` or `scenario` with
another meaning. RM-03 § 2.5 applies: nothing is migrated on open, and a value that breaks § 3 makes
the object read-only.

## 12. Engine surface (sketch)

A sketch: names and shapes for issues to state acceptance against, not code that exists. Pure
functions in `packages/engine/src/project/`, without `node:*` and without a clock; `core/` does not
change.

```ts
interface Measurement { readonly process?: string; readonly element?: string; readonly date: string;
  readonly value: number; readonly unit?: string; readonly source: 'manual' | 'observed';
  readonly origin?: string; readonly [field: string]: unknown }
interface MeasurementFile { readonly formatVersion: 1; readonly type: 'kpi-observation';
  readonly id: string; readonly measurements: readonly Measurement[]; readonly [field: string]: unknown }
interface ProjectDocument { /* as today, plus */ readonly measurements?: readonly MeasurementFile[] }

// The run: lastSavedRun of project/runs.ts (#924), called as § 5.2 says.

type KpiStatus = 'met' | 'near' | 'missed';
function kpiStatus(kpi: CatalogObject, value: number): { status: KpiStatus } | { reason: string }; // § 6.1
interface KpiReading {
  readonly kpi: string;
  readonly place: { readonly process: string; readonly element?: string } | null; // null: whole indicator
  // Only with `process`: the linked or measured place of that process the reading answers for, so
  // that a fallback to the whole indicator (`place: null`) still says for which element it is shown.
  // Without a value, `place` is that place too.
  readonly at?: { readonly process: string; readonly element?: string };
  // date — measured: the calendar date. Simulated: `savedAt` as stored (an instant), or null when
  // undated; only a screen turns it into a local date.
  readonly value: { readonly value: number; readonly unit?: string; readonly date: string | null;
    readonly source: 'manual' | 'observed' | 'simulated'; readonly origin?: string;
    readonly run?: { readonly id: string; readonly scenario: string } } | null;
  readonly status: KpiStatus | null;
  readonly reason?: string;                                   // § 6.4
  readonly old: 'age' | 'model-changed' | 'scenario-changed' | null;
}
// Asynchronous: it parses `inputs.xml` of the runs it shows (§ 5.1).
function kpiReadings(document, index: UsageIndex, options: { today: string; process?: string; kpi?: string }): Promise<KpiReading[]>;
function kpiSeries(document, request: { kpi: string; process?: string; element?: string; today: string }):
  { points: Measurement[]; older: number; otherUnit: number; conflicts: string[]; future: Measurement[];
    reason?: 'unreadable';   // the file is excluded: empty lists do not mean there are no values
    // every distinct entry, oldest first, with why it is not on the line
    entries: { measurement: Measurement; leftOut?: 'conflict' | 'other-unit' | 'future' }[] };
// The series a place of a process shows (§ 4.5): its own, else the whole indicator's (null).
function kpiSeriesPlace(document, request: { kpi: string; process: string; element?: string; today: string }): KpiPlace | null;

// Writes: one operation each, all or nothing. They take no usage index: `processIds(model.xml)`, which
// exists and is synchronous, is enough to drop a `bpmn:process` from `element` (§ 2.3).
function recordMeasurements(document, kpi: string, rows: readonly MeasurementInput[], options?: { replace?: boolean }): MeasurementResult;
function deleteMeasurements(document, kpi: string, keys: readonly MeasurementKey[] | 'all'): MeasurementResult;
function relabelMeasurements(document, kpi: string, from: string | null, to: string | null): MeasurementResult;

// Asynchronous: `element.name` is read from the parsed models.
function measurementTable(document, index: UsageIndex): Promise<{ type: 'kpi-observation'; columns: string[]; rows: CellValue[][] }>; // § 8.1
// It takes every sheet of the file: which one is read is part of the plan (§ 8.1).
function planMeasurementImport(document, sheets: readonly ReadSheet[], options?: { replace?: boolean }): MeasurementPlan;   // § 8.2
function applyMeasurementImport(document, plan: MeasurementPlan): MeasurementResult & { plan: MeasurementPlan };
```

`kpiReadings` returns, in the order of § 4.5 and by KPI name then id, the readings of a process and
its elements when `process` is given (the process card), or of every KPI.

**CLI and MCP.** The CLI takes the slug for `--process`, as everywhere. Spellings belong to the
issues:

| CLI | MCP | |
| --- | --- | --- |
| `lila kpi status <file> [--process slug] [--today date] [--json]` | `get_kpi_status` | `kpiReadings` |
| `lila kpi measurements <file> <kpi>` | `list_kpi_measurements` | One KPI's measurements, newest first; MCP returns 200 at most unless asked, and says how many there are |
| `lila kpi measure <file> <kpi> --date --value …` | `record_kpi_measurements` | One value, or a list in MCP; `replace`, `dryRun` |
| `lila kpi unmeasure <file> <kpi> --date …` | `delete_kpi_measurements` | By identity; `dryRun` |
| `lila kpi export`, `lila kpi import` | `export_kpi_sheet`, `import_kpi_sheet` | § 8 |

- An answer always carries `source`, `date`, `unit`, `old` and `reason`; a missing value is `null`,
  never 0 and never left out. It also states the `today` it used.
- What the MCP tools return reaches the agent's model provider. That includes `origin`, one more
  reason for keeping names out of it.

## 13. Bounds

- **Write limits: 5,000 measurements per KPI and 20,000 per repository** (`limit`). 5,000 is 13 years
  of daily values. 20,000 is about 2.6 million characters (§ 2.1), half of what the browser's
  `localStorage` mirror holds (about 5 MB); beyond that the mirror stops working and a reload loses
  the session.
- **A file over the limits opens, saves and can be reduced.** Limits only refuse adding.
- Budgets with 20,000 measurements in 100 KPIs, on the reference hardware A of RM-01 § 9.2 (targets to
  measure, not results): 50 ms more to open; `kpiReadings` of the repository in 100 ms with the usage
  index built, and in 1 s when 50 of the KPIs are simulated on 50 processes of `synthetic-org-l-1`
  with one stored run each, the parse of their models included (measured with `npm run bench:kpi`:
  142 ms, and 546 ms with 200 processes, on an Apple M4 Pro under load, not the reference hardware); the preview of a 5,000-row import in 1 s; a KPI's detail with its line in 100 ms.

## 14. Byte-identical outputs

These **must** stay identical, byte for byte:

- Version 1, 2 and 3 archives and folders without measurements, after opening and saving.
- Version 3 archives and folders **with** measurement files, after any operation that does not change
  one: every other catalog, map, process and scenario write, in the app, the CLI and the MCP server.
- `lila run`, `run_simulation`, `compare` and every export of results: nothing in this contract
  reaches the engine's `core/`, and the engine's `RunResult` does not change. A KPI never changes a
  scenario or its revision.
- The process document (Word, HTML), the RACI and risk exports, and the catalog sheets of every type
  other than `kpi`.
- Runs already stored. New ones gain `savedAt` by #924, not by this contract.

## 15. Out of scope

- Strategic goals, initiatives, scorecards, and maturity.
- An ingestion API, connectors, scheduled imports, or any reading of an outside system.
- Any aggregation: sums, averages or weights over dates, places or KPIs; targets that change over
  time; conversion between units of measured values.
- Free thresholds per KPI, more than three levels, and colours chosen by the user.
- Several values a day, times of day, and periods with their own start date.
- Simulated metrics of resource pools, flows and outcomes, confidence intervals on a KPI, and a
  history of simulated values.
- A history of corrections, approval of values, or an author.
- Alerts and notifications, forecasts and trend analysis.
- Quality records (epic #919) and their switch; the other names under `records/`.
- Several users, accounts, permissions, a server, a portal, comments and a release workflow: out for
  the whole plan. Nothing here blocks them.

## 16. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-22 (HTTP 200) and searched for indicators.
Nothing was observed in a running ADONIS.

| Capability | ADONIS 19.1 | Source | Lila |
| --- | --- | --- | --- |
| KPIs of a process | A widget lists the "Performance Indicators contained in the Business Process Diagram" with "State", "Current value", "Target value", "Unit" and "Periodicity". **Documented.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | The same on the process card, plus source, date and "old". |
| How the state is computed | **Not on the pages opened.** | — | An explicit formula (§ 6). Lila's own, not parity. |
| History of values, their source and date, staleness | **Not on the pages opened.** | — | Lila's own (§ 4, § 7). |
| A KPI fed by a simulation | **Not on the pages opened.** | — | Lila's own (§ 5). |
| Overviews of indicators | The search topic "KPIs & Initiatives" covers "Initiatives", "Performance Indicator Overviews" and "Performance Indicators". **Documented** as names only. | [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | A list of KPIs. Initiatives and overviews as models are out (§ 15). |
| Importing values | Objects and their attributes can be imported or updated from Excel (RM-03 § 13). That it is used for indicator values is **inferred**. | [impexpobj-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/impexpobj-00000/) | A sheet of dated measurements (§ 8). |

## 17. Promises the current code cannot keep

No new IPC channel, IndexedDB store or dependency. What does not exist:

| Needed | Today | Size |
| --- | --- | --- |
| `kpi` as a known type, with forms, table and pickers | An unknown, read-only type (`CATALOG_TYPES`, `packages/engine/src/project/catalog.ts`) | M; it comes first |
| Measurement files as part of the document | Kept entries. Maps show every place to touch: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, `projectWatcher.ts`, the app's dirty mark and undo | M |
| A file whose measurements are one per line | Every writer uses two-space JSON | S |
| The date system and percentage cells of a workbook | `readWorkbook` lists the date cells and does not say whether the workbook counts from 1904, nor which cells are shown as percentages | S |
| Element types for § 5.1 | `kpiReadings` parses `inputs.xml` of each chosen run with `parseBpmn`; nothing does it today for a KPI | S |

## 18. Owner decisions needed

The contract is written with each recommended default, so nothing blocks.

1. **The tolerance is an amount in the KPI's unit, not a percentage.** Recommended and written. A
   percentage is common in dashboards and means nothing when the target is 0.
2. **With `direction: target`, "near" reaches twice the tolerance.** Recommended and written. The
   alternative, one tolerance where only the exact number is met, would almost never be met.
3. **When a value becomes old** (§ 7). Recommended and written: after a whole period without a new
   one. The alternative is to mark it as soon as the period ends, which marks most monthly values
   every month.
4. **Deleting a process keeps its measurements** (§ 10.4). Recommended and written. The alternative
   deletes them with it, as its runs are.

Already decided: measurements are not behind the switch of quality records (§ 2.6), and the owner of a
KPI is a role.

## 19. Suggested delivery slices (not normative)

| # | Slice | Touches |
| --- | --- | --- |
| 1 | The `kpi` type in the engine, with § 3; its CLI, MCP and sheet columns | Engine, `packages/mcp` |
| 2 | Measurement files in the document: reading, writing, diagnostics, safe delete | Engine, desktop watcher |
| 3 | Done by #924: `savedAt` and `lastSavedRun`, used by Results | — |
| 4 | `kpiStatus`, `kpiReadings`, `kpiSeries` | Engine |
| 5 | The sheet: table, plan and apply | Engine |
| 6 | `lila kpi` and the MCP tools | Engine, `packages/mcp` |
| 7 | The KPI form and the picker for `lila:kpiRef` | `CatalogPanel.tsx`, `PropertiesPanel.tsx`, `strings.*` |
| 8 | A KPI's measurements: form, list, line, import preview | New view, `strings.*`, `app.css` |
| 9 | The KPI list, and KPIs on the process card (session 10) | New view, `strings.*`, `app.css` |

Slices 1–6 need no web work. 2, 4 and 5 depend on 1; 7 to 9 edit the string catalogs and go one after
another.
