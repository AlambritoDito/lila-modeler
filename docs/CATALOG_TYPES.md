# Catalog types (RM-03): positions, persons, risks, controls and KPIs

> Read this in: [Español](es/CATALOG_TYPES.md).

**Status:** proposed on 2026-12-07 (ADR-035); the contract for the catalog objects of sessions 4
and 6 (tables, Excel), 7 (organization chart) and 8–9 (risks and controls), and the definition
half of session 11 (KPIs). Nothing in this document is implemented unless it says "today". It
extends [the repository contract](REPOSITORY_CONTRACT.md) (RM-01), which stays as it is except for
the sentences listed in the pull request that adds this file. Sibling contracts: maps are RM-02
(`docs/MAPS_FORMAT.md`), attachments are RM-04 (`docs/ATTACHMENTS.md`); this document never
specifies their part.

The words **must**, **must not** and **may** are normative. "Today" and "2.0.0-alpha.2" mean
`origin/lote/a1-v2` at `59db7d91`; "1.0.x" means 1.0.2 on `origin/main`. A claim marked **(ran)**
was checked by running the built engine on a hand-made archive or folder; **(read)** means the
code was read and not run.

## 1. What this contract adds

Five types whose names RM-01 § 2.5 reserved, one new type, and one field on an existing type:

| Type | What it is | Type fields |
| --- | --- | --- |
| `position` | A post in the organization chart: sits in a unit, performs roles | `unitRef`, `roleRefs`, `head` |
| `person` | A named individual who holds positions. Not a user account | `positionRefs` |
| `risk-scale` | An explicit likelihood × impact scale (new type token) | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | Something that can go wrong | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | An action that prevents, detects or corrects a risk | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | The definition of an indicator | `ownerRef`, `unit`, `target`, `direction`, `frequency`, `source` |
| `role` (existing) | — | adds `poolLinks` (§ 7) |

Everything is a catalog object of RM-01 § 2: one file `catalog/<type>/<id>.json`, the envelope of
RM-01 § 2.1 (`type`, `id`, `name`, `description`, `revision`, `attributes`), unknown fields
preserved. **No new file kind, no new directory, no manifest member, no BPMN extension and no
scenario field.** The repository version stays **3** (§ 2.4).

## 2. Compatibility on open

### 2.1 1.0.x

- A repository that holds any object of this contract is version 3 (RM-01 § 1.3: any catalog
  object). 1.0.2 refuses it and never writes: `decodeLila` throws `LILA-MANIFEST`,
  `"lila-project.json" declares version 3; this reader understands versions 1 and 2.` **(ran)**, and
  the folder reader `readRepositoryManifestOf` (`packages/engine/src/project-fs/projectIO.ts`)
  throws `E-MANIFEST` **(ran)**. Nothing of this contract can be lost through 1.0.x.
- A version 1 or 2 file never holds these objects when Lila wrote it. If someone adds
  `catalog/risk/<id>.json` by hand to a version 1 archive, 1.0.2 reports it as
  `not understood by this version; kept as is.` **(ran)** and does not interpret it. Writers under
  this contract never produce that state: the first object forces a version 3 save.

### 2.2 2.0.0-alpha.2, verified

Run on a hand-made version 3 archive and folder holding `catalog/risk/<id>.json` (with `ownerRef`,
`controlRefs` and a nested member, written with four-space indentation and `id` before `type`),
`catalog/control/<id>.json`, `catalog/person/<id>.json`, and a task with `lila:riskRef` and
`lila:controlRef`. Scripts and outputs are in the author's `.evidence/` and are not committed.

| Question | What 2.0.0-alpha.2 does |
| --- | --- |
| Is the object loaded? | Yes, with every field, in `document.catalog` (`decodeLilaArchive`, `readProjectFolder`), silently: no entry in `problems` **(ran)**. |
| Is it read-only? | Yes. `updateCatalogObject`, `deleteCatalogObject` (with or without `removeReferences`), `createCatalogObject` and `adoptReference` refuse with `LILA-CATALOG` (`assertEditable`, `isKnownCatalogType` in `packages/engine/src/project/catalog-ops.ts`) **(ran)**. |
| Do the CLI and MCP refuse to edit it? | `lila catalog update\|delete` exit 1 with `risk/<id> is of a type this build does not know: it is read-only.`; `lila catalog create --type risk` exits 1 with `"risk" is not a catalog type this build can create; accepted: role, unit, system, document.` **(ran)**. `lila catalog list\|show\|usages` work **(ran)**. The MCP catalog tools call the same `project-fs` functions (`packages/mcp/src/agent-tools.ts`) **(read)**. |
| Are its bytes kept on save? | Byte for byte, formatting included, when the holder keeps the archive's preserved entries: `encodeLila(document, preserved)`, the CLI write `lila catalog update` of another object, and `writeProjectFolder` **(ran)**. On the path without preserved entries (`encodeLila(document, null)`: a browser reload from the `localStorage` mirror) the object is rewritten **canonically** — same fields and values, `type` and `id` first, two-space indentation **(ran)**. No field is lost on either path. |
| Does `lila:riskRef` resolve to it? | Yes. `usageIndex` lists the use under `risk/<id>` with relation `riskRef`; a `lila:riskRef` that matches no risk is `unresolved` and `lintCatalog` reports `W-REF-SIN-CATALOGO` **(ran)**. |
| Does the usage index see its reference fields? | **No.** `usageIndex` skips objects of unknown types (`if (!isKnownCatalogType(object.type)) continue`, `packages/engine/src/project/usage.ts`) **(ran)**: the risk's `ownerRef` is not a use of the role, and its `controlRefs` are not uses of the control. |
| So does safe delete miss a use from a risk? | **Yes.** A role referenced only by a risk's `ownerRef` is deleted without a refusal, and the risk keeps the id of a role that no longer exists. `deleteCatalogObject` with `replaceWith` rewrites the BPMN and leaves the risk's `ownerRef` pointing at the deleted role **(ran)**. |
| Does the web app edit it? | No: `CatalogPanel.tsx` shows unknown types in their own group without edit controls (`isKnownCatalogType`), and the properties panel takes `riskRef`, `controlRef` and `kpiRef` as typed ids, not through the selector **(read, not run)**. |
| A non-object file under `catalog/` (`catalog/settings.json`) | Kept byte for byte; reported as `not understood by this version; kept as is.` in an archive, not reported in a folder **(ran)**. |
| An unknown manifest member | **Dropped** on the next save: `version3ManifestOf` writes only the members it knows **(ran)**. This is why the scale of § 4.4 is a catalog object and not a manifest member. |

### 2.3 What that means

- Opening and saving a repository of this contract with 2.0.0-alpha.2 loses nothing.
- Editing the catalog with 2.0.0-alpha.2 can leave **unresolved references** inside objects of these
  types (the two "No/Yes" rows above). That is the state RM-01 § 3.4 already accepts for entries a
  build does not understand, and it is never silent afterwards: the first build that knows the types
  shows each one as unresolved and lints it (§ 8.2). Nothing is misread and no bytes are damaged.
- 2.0.0-alpha.2 was never published; the builds that follow it on the same branch know the types.

### 2.4 Version

**The repository version stays 3.** RM-01 § 1.4 takes a new version only when an older reader
editing around an entry would corrupt it. The worst a version 3 reader does here is leave a
reference unresolved, which the format represents and reports. Every object of this contract is a
catalog object, and `poolLinks` lives inside one, so each of them already forces a version 3 save
(RM-01 § 1.3).

### 2.5 Files written under these names before this contract

A `catalog/risk/…`, `control`, `kpi`, `position` or `person` file may exist already, written by hand
or by a tool, with any fields. The first build that knows the types **must**:

1. Load every file whose envelope is valid, as today. It **must not** rewrite, reorder or
   "migrate" any file on open; an untouched object keeps its bytes (RM-01 § 2.4).
2. Check the type fields of § 4. An object with an invalid type field is **loaded read-only**:
   it appears in the explorer, references to it resolve, its valid reference fields count as uses,
   and `problems` gets `<file>: <detail> Loaded read-only; kept as is.` Every write to it is refused
   with `LILA-CATALOG` (reason `read-only`) until the file is fixed by hand. It is not excluded:
   excluding it would turn every `lila:riskRef` that resolves today into an unresolved one.
3. Keep fields it does not know (a hand-written `"inherent": { … }` member, for example) in their
   place and ignore them. No field name is guessed into another.
4. On the first edit of a valid object, write it canonically (§ 4.1), unknown fields after the
   known ones, as RM-01 § 2.1 says.

## 3. Valid ids

- Object ids follow RM-01 § 2.3 unchanged: `^[a-z0-9][a-z0-9-]{0,63}$`, generated as
  `<type>-<12 characters of [0-9a-z]>` (`newCatalogId`), so `risk-scale-h5sc4l35x5a1` is a generated
  id. Type tokens follow RM-01 § 2.4: `^[a-z][a-z0-9-]{0,31}$`; `risk-scale` is one.
- This contract keys by nothing else. Scale levels are positions in a list (integers from 1), enum
  values are fixed tokens, and `poolLinks` holds a process id (RM-01 § 3.2) and a scenario pool key,
  which is any string (`z.record(z.string(), …)` in `packages/engine/src/scenario.ts`).
- **`Object.prototype` members** (#762). The grammar already excludes `__proto__` (underscore) and
  `toString`, `hasOwnProperty`, `valueOf`, `isPrototypeOf`, `propertyIsEnumerable` and
  `toLocaleString` (uppercase). It **admits `constructor`**, which is therefore a valid object id:
  `catalog/risk/constructor.json` loads, lists and saves in 2.0.0-alpha.2 **(ran)**, and
  `catalog/risk/__proto__.json` is reported (`the file name is not an object id …`) and kept
  **(ran)**. A pool key may be any of those names.
- Implementations **must not** look ids, type tokens, field names or pool keys up in a plain
  object. Use `Map`/`Set`, `Object.create(null)` with `Object.hasOwn`, or arrays, as `usageIndex` and
  `canonicalCatalogObject` do today. Acceptance for every slice of § 17 includes an object with the
  id `constructor` in each new type and in each list field.

## 4. The types

### 4.1 Rules common to all of them

- **Canonical write order:** the envelope in the order of RM-01 § 2.1, then the type fields in the
  order of the tables below, then unknown fields in their original order. Two-space indentation and
  a final newline.
- **Every type field is optional.** An object with only the envelope is valid.
- **Reference fields** hold a bare id of the type the field expects (RM-01 § 3.1). **List fields**
  (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) are JSON arrays of ids: order is kept
  and has no meaning, an id appears at most once, and an **empty list is not written** (the field
  is removed). A reader accepts an empty list and a repeated id (§ 8.2).
- **Enum fields** hold one of the listed lowercase tokens. The UI translates them; the file never
  holds a translated label.
- **Booleans:** only `true` is written; `false` and absent mean the same, and a writer removes the
  field instead of writing `false`. A reader accepts `false`.
- **Dates** are `YYYY-MM-DD` text, a calendar date without time or zone. The engine never fills one
  in from a clock: operations stay pure and two equal edits produce equal bytes.
- **Invalid values** (wrong JSON type, unknown enum token, a number out of its range) are refused on
  write with `LILA-CATALOG` (reason `invalid`, the detail naming the field) and, when found in a
  file, make the object read-only as § 2.5 says. They are never coerced.

### 4.2 `position`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `unitRef` | unit id | no | The unit the position sits in. | Text of the id grammar. |
| `roleRefs` | array of role ids | no | The roles whoever holds the position performs. | List rules of § 4.1. |
| `head` | boolean | no | `true`: the position heads its unit. | `true` or `false`. |

```json
{
  "type": "position",
  "id": "position-h3fr0ntd3skl",
  "name": "Front desk lead",
  "description": "Runs the reception desk on the day shift.",
  "revision": 1,
  "unitRef": "unit-h3rc6p1d5k8e",
  "roleRefs": ["role-h5rc9p4t1n6s", "role-h6sh3f8t2s7v"],
  "head": true
}
```

A position carries no headcount, FTE, cost or calendar (§ 7). There is no `reportsTo`: the
reporting line is derived from the unit tree and `head` (§ 5.3), so positions add no cycle rule.
Several positions of one unit may be `head` (co-heads); it is not reported.

### 4.3 `person`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `positionRefs` | array of position ids | no | The positions the person holds. | List rules of § 4.1. |

```json
{
  "type": "person",
  "id": "person-h4an4r1v3r4s",
  "name": "Ana Rivera",
  "revision": 1,
  "positionRefs": ["position-h3fr0ntd3skl"]
}
```

**This is personal data in a file people share** (owner decision 1, § 15). The type stores a name
and the positions held, nothing else:

- **Deliberately not stored:** e-mail, phone, employee or national id, photo, birth date, address,
  salary or grade, contract dates, login or account, and any availability or capacity. No field for
  them is reserved, and a writer never creates one.
- A person is **not a user**: it grants nothing and identifies nobody to the app (§ 16).
- The free `attributes` of the envelope can hold anything a user types. The app **must** show, on
  the person form and in the table of persons, one line saying that this information travels with
  every copy of the file.
- Persons travel wherever the catalog travels today: the `.lila`, the folder, the desktop recovery
  copy (`userData/recovery.lila`) and the browser's `localStorage` mirror (`lila.project.v1`). No
  export in this contract removes them; a "share without persons" option is owner decision 2.

### 4.4 `risk-scale`

A new type token, not in RM-01 § 2.5. It makes the scale of an assessment explicit data instead of
a constant of the app version.

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `likelihoodLevels` | array of strings | yes | The labels of the likelihood levels, lowest first. Level *n* is the *n*-th label, counted from 1. | 2 to 10 labels, each not empty after trimming. |
| `impactLevels` | array of strings | yes | The same for impact. | As above. |
| `bands` | array of `{ "name": string, "from": integer }` | no | Bands of the score `likelihood × impact`: a score belongs to the last band whose `from` is ≤ it. | `from` strictly ascending; the first is 1; each ≤ the largest score; `name` not empty. |

These two fields are the exception to "every type field is optional": a `risk-scale` without them
is invalid. The default scale, which the app offers when a repository has none (§ 6.2):

```json
{
  "type": "risk-scale",
  "id": "risk-scale-h5sc4l35x5a1",
  "name": "5 × 5",
  "revision": 1,
  "likelihoodLevels": ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"],
  "impactLevels": ["Insignificant", "Minor", "Moderate", "Major", "Severe"],
  "bands": [
    { "name": "Low", "from": 1 },
    { "name": "Medium", "from": 5 },
    { "name": "High", "from": 12 },
    { "name": "Critical", "from": 20 }
  ]
}
```

Colors are not stored: a view colors bands by their order, with the theme's ramp. A repository may
hold several scales; each risk names the one its numbers are on.

### 4.5 `risk`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role accountable for the risk. | Text of the id grammar. |
| `controlRefs` | array of control ids | no | The controls that address the risk (§ 5.4). | List rules of § 4.1. |
| `scaleRef` | risk-scale id | when any of the four values is present | The scale the values are on. | Text of the id grammar. |
| `inherentLikelihood` | integer ≥ 1 | no | Likelihood before controls. | With `inherentImpact` or not at all; ≤ the scale's levels (§ 6.3). |
| `inherentImpact` | integer ≥ 1 | no | Impact before controls. | With `inherentLikelihood`. |
| `residualLikelihood` | integer ≥ 1 | no | Likelihood with the controls as they work today. | With `residualImpact`. |
| `residualImpact` | integer ≥ 1 | no | Impact with the controls as they work today. | With `residualLikelihood`. |
| `assessedOn` | date | no | The day the values were last judged. | `YYYY-MM-DD`. |

```json
{
  "type": "risk",
  "id": "risk-h9ov3rb00k1n",
  "name": "Overbooking",
  "description": "More bookings are confirmed than rooms are free.",
  "revision": 4,
  "ownerRef": "role-h6sh3f8t2s7v",
  "controlRefs": ["control-h0d41lyr3c0n"],
  "scaleRef": "risk-scale-h5sc4l35x5a1",
  "inherentLikelihood": 4,
  "inherentImpact": 3,
  "residualLikelihood": 2,
  "residualImpact": 3,
  "assessedOn": "2026-11-30"
}
```

The values are flat fields, not a nested object, so that a table cell, an Excel column and a
`null` in an update (`CatalogFields`) each address exactly one of them. Risk category, cause,
consequence and treatment are not fields (§ 16); `attributes` holds what a team wants meanwhile.

### 4.6 `control`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role that performs or answers for the control. | Text of the id grammar. |
| `kind` | enum | no | `preventive`, `detective` or `corrective`. | One of the tokens. |
| `method` | enum | no | `manual`, `semi-automated` or `automated`. | One of the tokens. |
| `frequency` | enum | no | How often it runs: `continuous`, `per-event`, `daily`, `weekly`, `monthly`, `quarterly`, `yearly`, `ad-hoc`. | One of the tokens. |
| `key` | boolean | no | `true`: a key control. | `true` or `false`. |
| `evidenceRefs` | array of document ids | no | The `document` objects that evidence the control. Their bytes are RM-04's. | List rules of § 4.1. |

```json
{
  "type": "control",
  "id": "control-h0d41lyr3c0n",
  "name": "Daily booking reconciliation",
  "revision": 2,
  "ownerRef": "role-h8ad7t0r3x5q",
  "kind": "detective",
  "method": "manual",
  "frequency": "daily",
  "key": true,
  "evidenceRefs": ["document-h6n1ght4ud1t"]
}
```

**Reserved, not written:** `objectiveRefs` and `requirementRefs` (control objectives and
requirements, RM-01 § 2.5 types of a later contract), `effectiveness`, `testedOn` and `testResult`
(control testing). A control has no field that says it works: its presence proves nothing (§ 6.4).

### 4.7 `kpi`

The **definition** of an indicator. Measurements are not part of it.

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role that answers for the indicator. | Text of the id grammar. |
| `unit` | string | no | The unit of the value, as text: `min`, `%`, `bookings`. | Not empty after trimming; at most 32 characters. |
| `target` | number | no | The value aimed for, in `unit`. | A finite JSON number. |
| `direction` | enum | no | `higher` (higher is better), `lower`, or `target` (closest to `target` is better). | One of the tokens. |
| `frequency` | enum | no | How often it is measured: the tokens of § 4.6. | One of the tokens. |
| `source` | enum | no | The kind of every value of this indicator: `manual` (assessed by a person), `simulated` (from a simulation run) or `observed` (measured in operation). | One of the tokens. |

```json
{
  "type": "kpi",
  "id": "kpi-h2ch3ck1nt1m",
  "name": "Check-in time",
  "description": "From the guest's arrival at the desk to the key handover.",
  "revision": 1,
  "ownerRef": "role-h6sh3f8t2s7v",
  "unit": "min",
  "target": 4,
  "direction": "lower",
  "frequency": "monthly",
  "source": "observed"
}
```

- **No current value, no state.** A `kpi` object never holds a measurement, so nothing can be read
  as "0" or "on target" when nobody measured it. Missing is not zero ([roadmap](ROADMAP.md) § 3).
- **Measurements are deferred to the KPI contract (session 11).** Reserved for it: the entries
  `records/kpi-observation/…` (under `records/`, a name RM-01 § 1.1 already reserves, so every
  version 3 build keeps them silently) and the `kpi` fields `metric` (which simulation metric a
  `simulated` indicator reads), `thresholds` and `current`. No build under this contract writes them.

### 4.8 `role`: `poolLinks`

One field is added to the existing `role` type, after `unitRef`. It is specified in § 7.

## 5. References

### 5.1 Where each relation is stored

Each relation is stored on **one side only**; the other side is derived from the usage index.

| Relation | Stored in | Field | Expects |
| --- | --- | --- | --- |
| person holds position | `person` | `positionRefs` | `position` |
| position sits in unit | `position` | `unitRef` | `unit` |
| position performs role | `position` | `roleRefs` | `role` |
| role belongs to unit (RM-01) | `role` | `unitRef` | `unit` |
| unit under unit (RM-01) | `unit` | `parentRef` | `unit` |
| owner of a risk, control or KPI | `risk`, `control`, `kpi` | `ownerRef` | `role` |
| risk addressed by control | `risk` | `controlRefs` | `control` |
| risk assessed on a scale | `risk` | `scaleRef` | `risk-scale` |
| control evidenced by document | `control` | `evidenceRefs` | `document` |
| element or process has risk, control, KPI | the BPMN | `lila:riskRef`, `lila:controlRef`, `lila:kpiRef` | `risk`, `control`, `kpi` |
| role ↔ simulation pool | `role` | `poolLinks` | a process id and a pool key (§ 7) |

### 5.2 From BPMN: elements and whole processes

The BPMN extension does not change (orchestrator decision 3; RM-01 § 3.1). `lila:riskRef`,
`lila:controlRef` and `lila:kpiRef` on an element hold the id of a `risk`, `control` or `kpi`.

**A risk, control or KPI of a whole process** is the same element on the `bpmn:process` itself.
`annotateElement(xml, <BPMN process id>, { refs: { riskRef: [...] } })` writes it there today,
`readCatalogReferences` reads it, and `usageIndex` lists it with `element` equal to the BPMN process
id **(ran)**. Consequences:

- No risk, control or KPI file holds a process or element reference, so the relation cannot be
  stored twice. "The risks of a process" is the usage index filtered by process (§ 11).
- A use whose `element` is the id of a `bpmn:process` of that model is a **process-level** use;
  views say "the process", not the id.
- In a collaboration, each pool's process carries its own. Lila does not put these references on
  `bpmn:collaboration` or `bpmn:participant`.

`lila:controlRef` on an element says where the control is performed; `risk.controlRefs` says which
risks it addresses. They are different relations and neither implies the other.

### 5.3 Organization: person → position → unit and roles

ADONIS's organization chart (§ 13) has organizational units, roles and performers. Lila keeps the
role as the thing processes talk to, and adds the position as the joint between the chart and the
roles:

- A **person** holds zero or more **positions**. A person never references a role or a unit
  directly: one path, so "who performs this role" has one answer.
- A **position** sits in at most one **unit** and performs zero or more **roles**.
- A **role** keeps its own `unitRef` (RM-01 § 2.2): the unit that owns the responsibility. It may
  differ from the unit of a position that performs it (a Billing clerk role owned by Finance,
  performed by a position at the Reception desk). That is not reported.
- **Reporting line (derived, never stored):** a position reports to the `head` positions of its
  unit; a `head` position reports to the `head` positions of the nearest ancestor unit that has
  any. A position without a unit is listed apart.
- **Holders of a role (derived):** the persons whose positions list it.

**Ownership still points at a role.** RM-01 § 2.2's rule is kept and extended: `ownerRef` of a
`system`, `document`, `risk`, `control` and `kpi` is a role id, never a position, a person or a
unit. The people behind an owner are derived (role → positions → persons), so a change of staff
edits one `person` file and no owner field.

### 5.4 Risk ↔ control

Stored on the risk (`controlRefs`), as ADONIS shows it ("Required controls" is an attribute of the
risk, § 13). A control's risks are the uses of the control with `field: "controlRefs"`. A control
may address several risks and a risk may have several controls. The link says that the control is
meant for the risk; it says nothing about whether it works (§ 6.4).

## 6. Risk assessment

### 6.1 Values

An assessment is up to two pairs on one scale: **inherent** (before controls) and **residual**
(with the controls as they work today). Each pair is a likelihood level and an impact level,
integers from 1 to the number of levels of the scale. The **score** of a pair is
`likelihood × impact`; it is derived and never stored.

### 6.2 The scale

- The scale lives in the repository as a `risk-scale` object (§ 4.4) and the risk names it
  (`scaleRef`). There is **no built-in scale applied silently**: a number in a file always says
  which scale it is on, so a later change of the app's default never reinterprets a stored value.
- When a user first assesses a risk in a repository that has no scale, the app creates the default
  5 × 5 scale of § 4.4 (labels in the UI language at that moment; afterwards they are data) **in
  the same undoable command** as the assessment. Agents get the same as one operation (§ 11).
- With exactly one scale the UI does not ask which; with several it does.
- **Editing a scale.** Renaming a level or a band, or changing bands, is a normal update. Changing
  the **number** of levels is refused while a risk on the scale holds a value above the new number
  (`LILA-CATALOG`, reason `scale-in-use`, with the risks). Inserting or reordering levels changes
  what stored numbers mean; the app warns before it, and nothing is renumbered automatically.

### 6.3 Not assessed

- **Missing is not zero.** A risk without `inherentLikelihood`/`inherentImpact` has no inherent
  assessment; likewise residual. There is no `0`, no `null` and no "N/A" level in a file.
- A pair is whole or absent: one value without its partner is invalid (§ 4.1).
- Residual without inherent is valid (a team may only judge residual). Residual above inherent is
  valid and not reported: it is a judgement, and the file records it.
- Any of the four values requires `scaleRef`; `scaleRef` without values is valid (the scale chosen,
  not yet assessed).
- A value above the scale's number of levels, or values whose `scaleRef` is unresolved, are kept as
  they are and shown as **not placeable** (§ 8.2, `W-RIESGO-FUERA-DE-ESCALA`). They are never clamped.
- `assessedOn` absent is shown as "undated". Every value of this contract is of kind **manually
  assessed** by construction (roadmap § 3, Insights rule).

### 6.4 Controls never lower exposure by themselves

- `residualLikelihood` and `residualImpact` change **only** when someone writes them. No operation,
  import, view or lint derives, suggests into the file, or adjusts a residual value.
- Adding, removing, replacing or deleting a control (or changing its `kind`, `key` or anything
  else) never changes any assessment field. `replaceWith` and `removeReferences` on a control edit
  `controlRefs` only.
- A risk with controls and no residual pair is "residual not assessed". It is **not** shown at its
  inherent position, and not at a reduced one.
- No view may present "has controls" as "mitigated". Counts of controls are counts.

### 6.5 What the heatmap is computed from

For one scale and one **basis** (`inherent` or `residual`), the heatmap of sessions 8–9 is a pure
function of the catalog:

- a grid `likelihoodLevels.length × impactLevels.length`; the cell (*l*, *i*) lists the ids of the
  risks with `scaleRef` = that scale whose pair for the basis is (*l*, *i*), with its score and band;
- **`notAssessed`**: the risks on that scale without a pair for the basis, and the risks without
  `scaleRef` (listed under every scale's view as unassigned);
- **`notPlaceable`**: the risks whose pair is outside the grid.

Every risk of the catalog appears in exactly one of the three for a given scale and basis, or
belongs to another scale. Nothing else enters: not controls, not BPMN uses, not simulation results.
Filters (by owner, unit, process) restrict the set of risks first and then apply the same rule.

## 7. Role ↔ simulation pool (#96, LILA-096)

RACI roles and simulation pools stay different things (roadmap § 3, "Resource linkage"). The
explicit link is stored **on the catalog side**, in the role:

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `poolLinks` | array of `{ "process": process id, "pool": string }` | no | The scenario resource pools of a process that stand for this role in simulation. | `process` of the process-id grammar; `pool` a non-empty string; no repeated pair; an empty list is not written. |

```json
{
  "type": "role",
  "id": "role-h5rc9p4t1n6s",
  "name": "Receptionist",
  "revision": 3,
  "unitRef": "unit-h3rc6p1d5k8e",
  "poolLinks": [{ "process": "process-h1chk1n0a2b3", "pool": "receptionist" }]
}
```

- `process` is the process id of RM-01 § 3.2; `pool` is a key of `resources` in the scenarios of
  that process (`docs/SCENARIO_FORMAT.md` § 2.4). The link names no scenario: it holds for every
  scenario of the process that has a pool with that key, which is how AS-IS and TO-BE scenarios
  share pools through `extends`.
- **Why the catalog side.** The scenario's `ResourceSchema` is a strict object
  (`packages/engine/src/scenario.ts`): a new member would be rejected by every engine that does
  not know it and would change the scenario's bytes, its revision in the manifest
  (`scenarioRevisions`) and with it the staleness of its runs (`isCurrentRun`). A field on the role
  touches none of that.
- **Results stay byte-identical.** Adding, changing or removing a `poolLinks` entry writes the role
  file and nothing else: no scenario file, no `scenarioRevisions`, no model revision, no stored
  run. `lila run` and `run_simulation` on the same model, scenario and seed give the same bytes
  before and after. Acceptance for the slice that adds it compares them.
- **Never automatic capacity.** The engine `core/` does not read the catalog. A link creates no
  pool, and changes no `capacity`, `costPerHour`, `fixedCost` or `calendar`. Creating a role,
  assigning RACI, adding a position (`head` or not) or a person, or counting the persons of a role
  never creates or changes a pool. No field of `position` or `person` expresses capacity, and
  none is reserved.
- The link is for **reading**: showing a pool's utilization and cost next to its role, and showing
  which roles of a RACI have no pool. Any command that copies in either direction (a pool from a
  role, a role from a pool) is explicit, undoable and belongs to its own issue.
- **Unresolved links** are kept and reported (§ 8.2, `W-ENLACE-POOL`): the process does not exist,
  or no scenario of it has that pool. Renaming a pool key in a scenario does not rewrite links.
  Deleting a process removes the `poolLinks` entries that name it in the same command, with each
  such role one revision up.

## 8. Cycles and references to objects that do not exist

### 8.1 Cycles

No relation of this contract is hierarchical over one type: there is no `reportsTo`, risks and
controls do not nest, and every reference field points at a different type from its own. **No new
cycle can be written, and no new cycle rule exists.** The one existing hierarchy, `unit.parentRef`,
keeps its rule unchanged: a write that would close a cycle is refused (`LILA-CATALOG`, reason
`parent-cycle`, `updateCatalogObject` and `deleteCatalogObject`), and a cycle found in a file is
shown broken at the repeated unit, which `unitTree` lists as a root flagged `cycle: true`
(`packages/engine/src/project/raci-view.ts`). The organization chart (§ 11) is built on `unitTree`
and inherits that display. The derived reporting line of § 5.3 walks up `parentRef` and **must**
stop at a unit it has already visited.

### 8.2 References to objects that do not exist (#761)

For every reference field of § 5.1 and for `poolLinks`:

| Situation | On read | On write through the engine | Where it shows |
| --- | --- | --- | --- |
| The id matches no object of the expected type | Accepted, kept as it is, shown as unresolved with the id (RM-01 § 3.4) | **Refused**: `LILA-CATALOG`, reason `no-reference` (`field`, `type`, `id`) | `usageIndex().unresolved`; lint `W-REF-SIN-CATALOGO`; the form and the table cell show the id marked unresolved |
| The id exists under another type | The same: unresolved for this field (RM-01 § 2.3: a reference resolves by the type it expects) | Refused, same reason, with `found: <type>` | The same warning, its message naming the type found |
| An id repeated in a list | Accepted; counts as one use | Refused: reason `duplicate-reference` | Lint `W-REF-DUPLICADA` |
| A value outside the scale, or values with an unresolved `scaleRef` | Accepted, kept, not placeable (§ 6.3) | Refused: reason `scale-range` | Lint `W-RIESGO-FUERA-DE-ESCALA`; heatmap `notPlaceable` |
| A `poolLinks` entry whose process or pool does not exist | Accepted, kept | Process missing: refused (`no-reference`). Pool missing in every scenario of the process: **accepted** (scenarios are edited separately) | Lint `W-ENLACE-POOL` |
| BPMN `lila:riskRef`/`controlRef`/`kpiRef` to a missing object | As today: kept, `W-REF-SIN-CATALOGO` | As today: `annotate_element` writes ids as given (RM-01 § 8) | As today |

- **Write refusal is new and applies to catalog reference fields only.** Today `applyFields`
  checks the grammar of `unitRef`, `parentRef` and `ownerRef` and not that the object exists
  **(read)**, which is the item of #761 "a `parentRef` to a missing unit is accepted by
  `updateCatalogObject`". This contract settles it for every catalog reference field, old and new:
  a field is checked against the document **as it is after the operation**, so a batch (an Excel
  import, § 10) may create an object and reference it in one command. BPMN references stay free:
  the catalog can be filled in after the diagram.
- An unchanged field is never re-checked: an object whose `ownerRef` is already unresolved can
  still be renamed.
- **Lint today reports unresolved references of the BPMN only** (`lintCatalog` skips uses that are
  not process uses) **(read)**. Under this contract every unresolved reference of the usage index
  is a warning. All of them are warnings, never errors, and only in a version 3 repository.

Diagnostics, all severity **warning**, in `catalogWarnings` of `lila validate` and `validate_bpmn`
and in the app's problems list. Messages are localized like the existing ones; the English text is:

| Code | Text |
| --- | --- |
| `W-REF-SIN-CATALOGO` (existing, extended) | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog; it is kept as it is.` With another type found: `… matches no <expected> object in the catalog (a <found> has that id); it is kept as it is.` |
| `W-REF-DUPLICADA` | `<type>/<id>: <field> lists "<ref>" more than once; it counts once.` |
| `W-RIESGO-FUERA-DE-ESCALA` | `risk/<id>: the <inherent\|residual> assessment (<l>, <i>) is outside the scale <scale>; it is kept as it is and not placed.` |
| `W-ENLACE-POOL` | `role/<id>: the pool link "<pool>" of process <process> matches no <process\|resource pool of its scenarios>; it is kept as it is.` |

### 8.3 The usage index

RM-01 § 4's shapes stay; the lists of tokens grow.

- Process uses: **no new relation token**. `riskRef`, `controlRef` and `kpiRef` exist; `element` may
  be the BPMN process id (§ 5.2).
- Object uses, `{ "object": <type>/<id>, "field": … }`: `field` gains `roleRefs`, `positionRefs`,
  `controlRefs`, `evidenceRefs` and `scaleRef`; `unitRef` and `ownerRef` now also come from
  `position`, `risk`, `control` and `kpi`. A list field gives **one use per distinct id**; the
  position in the list is not part of a use.
- `unresolved` gains the same fields, plus `found: <type>` when the id exists under another type.
- `poolLinks` are not catalog uses (a process and a pool are not catalog objects). The index gains
  `poolLinks`: `{ "role": <id>, "process": <process id>, "pool": <key>, "resolved": boolean }`, in
  catalog order.
- Objects loaded read-only (§ 2.5) contribute their valid reference fields.

### 8.4 Safe delete

RM-01 § 3.4 applies to all six types: deleting an object in use is refused (`E-OBJETO-EN-USO`,
engine `LILA-OBJECT-IN-USE`) with its uses, unless `replaceWith` or `removeReferences` is given.
One undoable command; every object it changes goes one revision up, once.

| Field | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Scalar (`unitRef`, `ownerRef`) | The field is removed. | The field takes the new id. |
| List (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) | The id is removed from the list; a list left empty is removed. | The id is replaced **in place**. If the replacement is already in the list, the replaced entry is dropped and the existing one stays where it is: no duplicate is ever written. |
| `scaleRef` | The field is removed **together with** the four assessment values and `assessedOn` of each risk: numbers without a scale mean nothing. The refusal that precedes it lists those risks. | Allowed only when the replacement has the same number of likelihood levels and of impact levels; otherwise refused (`LILA-CATALOG`, reason `replace-scale`). Values are not touched. |
| BPMN `lila:riskRef`, `controlRef`, `kpiRef` | As today (`rewriteCatalogReferences`): removed. | As today: rewritten; a reference that would repeat one the element already has is dropped. |

- Deleting a `risk` or a `control` never changes an assessment field of any other object (§ 6.4).
- Deleting a `person` is never refused for use: nothing references a person.
- Deleting a `document` that a control lists in `evidenceRefs` is refused like any other use; what
  happens to its bytes is RM-04's.
- Uses in objects loaded read-only (§ 2.5) count for the refusal. `replaceWith` and
  `removeReferences` are refused while such an object holds a use (`LILA-CATALOG`, reason
  `read-only`, naming it): the command cannot rewrite a file it must not touch, and it never leaves
  a reference behind on purpose.

## 9. Byte-identical outputs

After this contract is implemented, these **must** stay identical byte for byte:

- **Version 1 and 2 archives and folders** without these objects, after open and save: unchanged
  from RM-01 § 8.
- **Version 3 archives and folders that hold none of the six types and no `poolLinks`**, after open
  and save, and after any catalog operation on `role`, `unit`, `system` or `document`: the same
  bytes 2.0.0-alpha.2 writes. Canonical order of the four existing types does not change;
  `poolLinks` is written only when present.
- **An object nobody changed** keeps the bytes it was read with (RM-01 § 2.4), whatever its
  formatting, for all six types, including one loaded read-only.
- **Simulation**: `lila run`, `run_simulation`, stored runs and every results export (CSV, XLSX,
  event log, charts) for the same model, scenario and seed, before and after any object of this
  contract or any `poolLinks` entry is added, changed or removed (§ 7).
- **Scenario files and `scenarioRevisions`**: never written by a catalog operation.
- **Existing exports**: the process document (Word and HTML), the per-process RACI matrix and the
  RACI view's CSV and XLSX, and the role report, for a repository without objects of the six types.
  With such objects present they also stay identical **until** an issue explicitly adds a section
  for them; an export never grows a section as a side effect of a catalog slice.
- **CLI and MCP writes that do not know these types** (`patch_scenario`, `run_simulation` with
  `saveRun`, `create_process`, `edit_process`, `import_scenario_sheet`, process rename): every object
  file of the six types byte for byte, as RM-01 § 8 requires for the catalog. `annotate_element`
  writes `riskRef`/`controlRef`/`kpiRef` ids exactly as given.
- **Process delete** is the one process-level write that touches the catalog: it rewrites the roles
  whose `poolLinks` named the process (§ 7) and nothing else.

## 10. Table and Excel representation

Sessions 4 and 6 build tables, Excel export, catalog import from Excel and an in-table editor.
This table is normative so that an export imports back unchanged; the import workflow (preview,
conflicts, creation of new rows) belongs to its issue.

**One sheet per type**, named by the type token. Row 1 holds the column keys below, exactly; a
localized header may sit in a cell comment or a second header row, never instead of the key.
Columns in this order: `id`, `name`, `description`, `revision`, the type fields in the order of
§ 4, then `attributes`. Each reference column is followed by its companion.

| Field kind | Column | Cell | Import |
| --- | --- | --- | --- |
| `id` | `id` | Text. | The key of the row. Empty: a new object, id generated. Never matched by name. |
| `revision` | `revision` | Number. | Read as `baseRevision` (RM-01 § 5.4); a row whose revision is stale is refused (`E-REVISION`), not merged. Never written from the sheet. |
| Text (`name`, `description`, `unit`) | the field | Text. | Empty cell: the field is removed (`name` may not be empty). |
| Enum (`kind`, `method`, `frequency`, `direction`, `source`) | the field | The token (`detective`), not a translated label. | An unknown token refuses the row. |
| Boolean (`head`, `key`) | the field | `TRUE`, or empty. | `TRUE`/`true`/`1` is true; empty, `FALSE`/`false`/`0` is false. |
| Integer, number (`inherentLikelihood`…, `target`) | the field | Numeric cell. | Empty: removed. Text that is not a number refuses the row. Never rounded. |
| Date (`assessedOn`) | the field | **Text** `YYYY-MM-DD`, not a spreadsheet date. | A spreadsheet date cell is accepted and read as its calendar date; anything else refuses the row. |
| Reference (`unitRef`, `ownerRef`, `scaleRef`) | the field | The id. | Empty: removed. |
| List of ids (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) | the field | Ids joined by `; ` (semicolon, space). Ids cannot contain `;` or spaces, so there is **no escaping**. | Split on `;`, each part trimmed, empty parts dropped. Empty cell: removed. |
| Companion of a reference or list | `<field>.name` | The names of the referenced objects, in the same order, joined by `; `; an unresolved id shows as the id in square brackets. | **Read-only: never parsed.** A changed companion is ignored and the import says so. |
| Lists that are not ids (`likelihoodLevels`, `impactLevels`, `bands`, `poolLinks`, `attributes`) | the field | The JSON text of the array, compact (`["Rare","Unlikely"]`). Labels, pool keys and attribute values may contain any character, so a separator cannot be safe. | Parsed as JSON; text that is not valid for the field refuses the row. Empty: removed. |

- A refused row changes nothing and is reported with its sheet, row and the field's diagnostic of
  § 4.1 or § 8.2; whether the other rows apply is the issue's decision, but **one import is one
  undoable command**.
- CSV export of the same table uses the same cells; the formula-injection rule of the existing
  CSV writer (#743) applies to it unchanged.
- The in-table editor writes through the same catalog operations as the forms (roadmap § 3,
  "Shared editing"): a cell edit is an `updateCatalogObject` with the row's `revision`.

## 11. Engine surface sketch

A sketch: names and shapes for issues to state acceptance against, not code that exists. All pure,
in `packages/engine/src/project/`, free of `node:*`; `core/` stays free of catalog code.

**`catalog.ts`**

```ts
const CATALOG_TYPES = ['role', 'unit', 'system', 'document',
  'position', 'person', 'risk-scale', 'risk', 'control', 'kpi'] as const;
// TYPE_FIELDS gains the six types in the order of § 4, and role: ['unitRef', 'poolLinks'].
// catalogObjectProblem(value) keeps checking the envelope; new:
function catalogFieldProblems(object: CatalogObject): string[]; // § 4 rules; [] when valid
```

**`catalog-ops.ts`** — today `SETTABLE` allows `role: ['unitRef']`, `unit: ['parentRef']`,
`system: ['ownerRef', 'url']`, `document: ['ownerRef', 'url']`, and `CatalogFields` types those four
names. It must accept, per type:

| Type | Settable fields |
| --- | --- |
| `role` | `unitRef`, `poolLinks` |
| `position` | `unitRef`, `roleRefs`, `head` |
| `person` | `positionRefs` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | `ownerRef`, `unit`, `target`, `direction`, `frequency`, `source` |

`CatalogFields` becomes a map of field name to value (`null` removes), checked against the table;
a list field is replaced whole, as scenario arrays are. New `CatalogProblem` reasons, all
`LILA-CATALOG`: `no-reference`, `duplicate-reference`, `scale-range`, `scale-in-use`,
`replace-scale`. `read-only` also covers an object with invalid type fields. New operations:

```ts
// § 6.2: sets the assessment; creates the default scale first when the repository has none.
function assessRisk(document, request: { id: string; baseRevision: number; scaleRef?: string;
  inherent?: { likelihood: number; impact: number } | null;
  residual?: { likelihood: number; impact: number } | null;
  assessedOn?: string | null; defaultScaleLabels?: DefaultScaleLabels }): CatalogOperationResult;
// § 10: several creates and updates as one operation, references checked at the end.
function applyCatalogBatch(document, rows: readonly CatalogBatchRow[]): CatalogBatchResult;
```

**`usage.ts`**

```ts
const REFERENCE_FIELDS: Record<string, Record<string, { type: string; many?: true }>>;
interface UsageIndex { /* as today, plus */ poolLinks: readonly PoolLinkUse[]; }
```

**Derived views** (each `readonly`, deterministic order: by name with the `en` collation, then id,
as `unitTree` does):

```ts
// Session 7. unitTree plus, per unit, its positions (head first) with their roles and persons;
// positions without a unit and persons without a position are listed apart.
function orgChart(catalog): { units: OrgUnitNode[]; unplacedPositions: OrgPosition[]; unplacedPersons: CatalogObject[] };
// The positions and persons behind a role (§ 5.3).
function roleHolders(catalog, roleId: string): { positions: CatalogObject[]; persons: CatalogObject[] };
// Sessions 8–9. Rows = risks, columns = controls, a cell is true when the risk lists the control;
// plus risks without controls and controls without risks. Unresolved ids are listed, not dropped.
function riskControlMatrix(catalog): RiskControlMatrix;
// § 6.5.
function riskHeatmap(catalog, options: { scale: string; basis: 'inherent' | 'residual'; risks?: readonly string[] }):
  { cells: HeatmapCell[][]; notAssessed: string[]; notPlaceable: string[] };
// The risks, controls and KPIs of a process, from the usage index: process-level and per element.
function processRegister(document, index, processId: string): ProcessRegister;
// § 7. For each link, the pool as each scenario of the process resolves it (capacity, costs), read-only.
function rolePools(document, roleId: string): RolePool[];
// § 10. Header keys and cells of one type's sheet; the import is its inverse.
function catalogTable(document, type: string): { columns: string[]; rows: CellValue[][] };
```

**`catalog-lint.ts`** — `CatalogWarning` today requires `slug` and `element`. It becomes a union:
the existing process shape, and `{ code, object: <type>/<id>, field?, ref?, message }` for the
warnings of § 8.2.

**CLI and MCP** — `lila catalog create|update` and `create_catalog_object`/`update_catalog_object`
accept the fields of the table above; their names and option spellings belong to the issues.

## 12. Diagnostics, in one place

| When | Code | Reason / text |
| --- | --- | --- |
| Read: invalid type field | `problems` | `<file>: <detail> Loaded read-only; kept as is.` |
| Write: invalid value | `LILA-CATALOG` | `invalid` |
| Write: reference to nothing, or to another type | `LILA-CATALOG` | `no-reference` |
| Write: repeated id in a list | `LILA-CATALOG` | `duplicate-reference` |
| Write: value outside the scale | `LILA-CATALOG` | `scale-range` |
| Write: scale shrunk under values in use | `LILA-CATALOG` | `scale-in-use` |
| Delete: scale replaced by one of another size | `LILA-CATALOG` | `replace-scale` |
| Write to a read-only object, or a delete that would have to rewrite one | `LILA-CATALOG` | `read-only` |
| Delete in use | `LILA-OBJECT-IN-USE` (`E-OBJETO-EN-USO`) | as RM-01 § 3.4 |
| Stale revision | `LILA-REVISION` (`E-REVISION`) | as RM-01 § 5.4 |
| Lint | `W-REF-SIN-CATALOGO`, `W-REF-DUPLICADA`, `W-RIESGO-FUERA-DE-ESCALA`, `W-ENLACE-POOL` | § 8.2 |

No new public `E-` code is introduced: every refusal is a reason of the existing `LILA-CATALOG`,
worded by each front end.

## 13. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-07 through a fetch agent (all returned).
Two of them were long and only their first part was read verbatim; facts taken from the summarized
rest are marked **summary**. Nothing was observed in a running ADONIS.

| Capability | ADONIS 19.1 | Source | Lila |
| --- | --- | --- | --- |
| Organization chart | "Working Environment Models describe the structure of an organisation (organisation chart)"; they nest through subordinated models. **Documented.** | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | The chart is derived from catalog objects (§ 11); a drawn chart is RM-02's. |
| Units, roles, performers | The search topic "Organisation" lists "Working Environment Models, Performers, Users, Organisational Units and Roles". **Documented.** A "Position" object is **not** on any page read. | [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | **Differs on purpose:** Lila adds `position` between person and role (§ 5.3). `person` is the performer; there is no user object. |
| Role and unit relations | Insights shows "Belongs to" for a role and a unit, a manager, "Assigned Roles" and the number of assigned performers/users (**summary**). Which side stores the relation is not stated: **inferred**. | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | `role.unitRef` (RM-01); manager as `position.head`; counts derived. |
| Risk attributes | The "Risk and Control Overview" shows "Likelihood", "Impact", "Detection", "Value at risk", "Responsible person", "Required controls". **Documented.** Inherent vs residual, scale sizes and labels: **not on the pages read**. | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | **Differs on purpose:** inherent and residual pairs on an explicit scale (roadmap § 3). No detection level and no monetary value at risk (§ 16). |
| Risk → control | "Required controls" is an attribute of the risk. **Documented.** | same | `risk.controlRefs`: the same side. |
| Risk on a process or task | Widgets list the risks of a process and of its tasks (**summary**); the relation's name is not given: **inferred**. | same | `lila:riskRef` on the element or the `bpmn:process` (§ 5.2). |
| Risk matrix | A bubble chart with two attributes as axes, "evaluation of Risks" as a use case. **Documented** as a chart; a heatmap by that name is **not** on the pages read. | [modwv-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/modwv-00000/) | A grid defined in § 6.5, with explicit not-assessed and not-placeable sets. |
| Control attributes | "Control Pools describe the actions that have to be carried out to avoid or prevent the occurrence of risks"; a "Control method" attribute with the value "Automatically". **Documented.** Kind, frequency, key control, evidence: **not on the pages read** — Lila's own fields, common GRC practice, not vendor parity. | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/), [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | `method` matches; the rest is Lila's. |
| Control objectives | "Assigned control objectives" with as-is and to-be maturity. **Documented.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | Out of scope; names reserved (§ 4.6). |
| KPI attributes | The KPI widget shows "State", "Current value", "Target value", "Unit", "Periodicity". **Documented.** Direction, thresholds, measurement history: **not on the pages read**. | same | `target`, `unit`, `frequency`. **Differs on purpose:** no current value or state in the definition; `source` is Lila's (roadmap § 3). |
| Excel import | "you can import or update objects and their attributes from an Excel spreadsheet", through an XML configuration imported by an administrator, with an import preview. **Documented.** Multi-valued cells: **not documented**. | [impexpobj-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/impexpobj-00000/) | No configuration file: fixed column keys (§ 10). |
| Table export, paste | The tabular editor exports visible properties as XLSX; paste from Excel is "best effort" and ignores what does not fit. **Documented.** | [tab-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/tab-000000/) | **Differs on purpose:** a row that does not fit is refused and reported, never partly applied (§ 10). |

## 14. Promises the current code cannot keep

No new IPC channel, no IndexedDB and no new dependency: the catalog is part of `ProjectDocument`
and already crosses IPC, autosave and the browser mirror whole. What does not exist:

| Needed | Today | Size |
| --- | --- | --- |
| List-valued reference fields in the usage index and in safe delete | `REFERENCE_FIELDS` maps a field to a type and `usageIndex`/`rewriteObjectFields` handle a single string | M (engine) |
| Existence check of references on write | `applyFields` checks the grammar only (#761) | S |
| Read-only objects of a **known** type (invalid type fields) | `catalogObjectProblem` excludes a known-type object with a bad field ("Not loaded; kept as is"); read-only is decided by type alone | S–M: a second check, and every caller of `isKnownCatalogType` as "editable" (engine, `CatalogPanel.tsx`, `catalogo.ts`) |
| Object-level lint warnings | `CatalogWarning` requires `slug` and `element`; the CLI and MCP print that shape | S |
| A compound operation (scale + assessment) and a batch | Operations are one object at a time | M |
| Fields per type in the CLI and MCP | `FIELDS` in `cli-catalog.ts` and the MCP zod schemas hard-code `unit-ref`, `parent-ref`, `owner-ref`, `url` | M |
| Forms for six types, with list pickers | `CatalogPanel.tsx` has one form with `unitRef`/`parentRef`/`ownerRef`/`url` | M per group of types (hot files) |
| Selectors for `riskRef`, `controlRef`, `kpiRef`, and on the process itself | The properties panel takes them as typed ids; whether it shows references for the `bpmn:process` was **not verified** | M (hot files) |
| Removing `poolLinks` on process delete | `deleteLilaProcess` (`project-fs/manage.ts`) and the app's delete do not touch the catalog | S |
| Excel **reading** of catalog sheets | `xlsx-read.ts` reads workbooks for scenario sheets (`scenario-sheets.ts`); whether it returns what § 10 needs (date cells, booleans, cell types) was **not verified** | S–M: size it in the session 6 issue |

## 15. Owner decisions needed

The contract is written with each recommended default, so nothing blocks.

1. **What a `person` stores.** Recommended and written: the name and the positions held, nothing
   else (§ 4.3). The alternative is an optional `email`; it makes every shared copy a contact list.
2. **Sharing without persons.** Recommended: not now. A shared copy includes persons, and the app
   says so on the person form. An "exclude persons" option when sharing can be added later without
   a format change (it writes a copy without `catalog/person/` and with `positionRefs` gone).
3. **The risk scale.** Recommended and written: one or more explicit scales per repository, the
   default 5 × 5 of § 4.4 created on first use, score = likelihood × impact, bands by score. The
   alternative is a fixed 5 × 5 built into the app: simpler, but every organization with a 3 × 3 or
   4 × 4 matrix would have to translate.
4. **Positions are required to link people to roles.** Recommended and written: yes, one path
   (§ 5.3). The alternative, `person.roleRefs`, is quicker for a five-person team and gives two
   answers to "who performs this role".
5. **Control vocabulary.** Recommended and written: the fixed tokens of § 4.6. The alternative is
   free text, which cannot be filtered or translated.
6. **`assessedOn` optional.** Recommended and written: optional, shown as "undated". Making it
   required would refuse most first imports from spreadsheets.

## 16. Out of scope

- Control objectives and requirements (types reserved in RM-01 § 2.5; `objectiveRefs` and
  `requirementRefs` reserved here), and compliance coverage.
- Risk treatments and action plans, risk categories and taxonomies, causes and consequences,
  detection levels, monetary value at risk, risk appetite.
- Control testing and effectiveness, audit findings, incident records, nonconformities and CAPA.
- KPI measurements, current values, thresholds and states, KPI dashboards, and reading a KPI from a
  simulation result (session 11's contract).
- Permissions, user accounts and login: a `person` is not a user and owns nothing in the app.
  Multi-user editing, a server, a portal, comments, approval and release workflow (out for the
  whole ADONIS plan; nothing here blocks them).
- A drawn organization chart or risk map as a diagram type (RM-02), and attachment bytes (RM-04).
- Headcount, FTE, cost, availability or calendars of positions and persons, and any automatic
  creation or sizing of simulation pools.
- Typed extended attributes and a registry of types and relations (roadmap phase 6).
- The Excel import workflow and the table UI themselves (sessions 4 and 6); only the cell
  representation is fixed here.
- Changing the four A1 types beyond `role.poolLinks` and the existence check of § 8.2.

## 17. Suggested delivery slices (non-normative)

Hot files: `App.tsx`, `PropertiesPanel.tsx`, `strings.en.ts`, `strings.es.ts`, `app.css`.

| # | Slice | Touches | Hot files |
| --- | --- | --- | --- |
| 1 | Types, field rules, canonical order, read-only on invalid fields; list-valued references in the usage index and safe delete; existence check; object-level lint | Engine only | No — parallel to the web series |
| 2 | CLI and MCP fields for the six types; `docs/CLI.md`, `docs/MCP.md` | Engine, `packages/mcp` | No |
| 3 | `catalogTable` and the batch operation (sessions 4 and 6, engine half) | Engine only | No |
| 4 | `orgChart`, `roleHolders` (session 7, engine half) | Engine only | No |
| 5 | Scales, `assessRisk`, `riskControlMatrix`, `riskHeatmap`, `processRegister` (sessions 8–9, engine half) | Engine only | No |
| 6 | `role.poolLinks`, `rolePools`, cleanup on process delete, byte-identity test (#96) | Engine; `project-fs/manage.ts` | No |
| 7 | Catalog panel: forms for `position` and `person`, list pickers, the personal-data line | `CatalogPanel.tsx`, `catalogo.ts` | `strings.*`, `app.css` |
| 8 | Catalog panel: forms for `risk-scale`, `risk`, `control`, `kpi` | `CatalogPanel.tsx` | `strings.*`, `app.css` |
| 9 | Selectors for `riskRef`/`controlRef`/`kpiRef` on elements and on the process | `SelectorCatalogo.tsx`, `catalogLive.ts` | `PropertiesPanel.tsx`, `strings.*` |
| 10 | Organization chart view (session 7) | New view | `App.tsx`, `strings.*`, `app.css` |
| 11 | Risk–control matrix and heatmap views (sessions 8–9) | New views | `App.tsx`, `strings.*`, `app.css` |
| 12 | Pool link in the role form and in Results | `CatalogPanel.tsx`, `ResultsView.tsx` | `strings.*` |

Slices 1–6 can run in parallel with any web work. Slices 7–12 each edit the string catalogs and
should be serialized among themselves or given disjoint key blocks up front. Slice 1 precedes all.
