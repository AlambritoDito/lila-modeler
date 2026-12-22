# Catalog types (RM-03): positions, persons, risks, controls and KPIs

> Read this in: [Español](es/CATALOG_TYPES.md).

**Status:** accepted on 2026-12-08 (ADR-035; proposed on 2026-12-07); the contract for the catalog objects of sessions 4
and 6 (tables, Excel), 7 (organization chart) and 8–9 (risks and controls), and the definition
half of session 11 (KPIs). Nothing in this document is implemented unless it says "today". It
extends [the repository contract](REPOSITORY_CONTRACT.md) (RM-01), which stays as it is except for
the sentences listed in the pull request that adds this file. Sibling contracts: maps are RM-02
(`docs/MAPS_FORMAT.md`), attachments are RM-04 (`docs/ATTACHMENTS.md`), KPI measurements are RM-05
([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md)), and suppliers, customers and `unit.external` are RM-06
([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md)); this document never specifies their part. Nor that of
RM-07 ([MAP_KINDS.md](MAP_KINDS.md)): `system.dependsOnRefs`; nor that of RM-08
([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md)): the types `product` and `data-entity`, which follow the rules of the six
types here except where it says otherwise.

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
| `kpi` | The definition of an indicator | `ownerRef`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |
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
2. Decide the state of each object with the table of § 2.6, and with nothing else.
3. Keep fields it does not know (a hand-written `"inherent": { … }` member, for example) in their
   place and ignore them. No field name is guessed into another.
4. On the first edit of an editable object, write it canonically (§ 4.1), unknown fields after the
   known ones, as RM-01 § 2.1 says.

### 2.6 Excluded, read-only or editable

This table is the only rule for what a reader does with what it finds; every other section follows
it. There are three states:

- **Excluded** (RM-01 § 2.4, unchanged): not loaded, explained in `problems`, the file kept byte
  for byte. References to it are unresolved.
- **Read-only**: loaded with every field. It appears in the explorer, references to it resolve, and
  its reference fields that are text count as uses. Every write to it is refused with
  `LILA-CATALOG` (reason `read-only`) until the file is fixed by hand; its bytes are kept.
- **Editable**: loaded. What is odd is kept as found and reported by a lint warning (§ 8.2).

| Found in a file | `role`, `unit`, `system`, `document` | The six types of this contract | Diagnostic |
| --- | --- | --- | --- |
| The envelope is invalid: not JSON; `type`, `id`, `name` or `revision` missing or invalid; `description` or `attributes` of the wrong shape; `type` or `id` disagreeing with the path | Excluded | Excluded | `problems`: `<detail> Not loaded; kept as is.` (today's text) |
| An existing A1 type field of the wrong JSON type (`unitRef`, `parentRef` or `ownerRef` that is not text), or a `url` that is not an `http`/`https` URL | Excluded, exactly as today (`catalogObjectProblem`) | — | The same |
| `role.poolLinks` malformed: not an array; an entry that is not an object with a text `process` and a non-empty text `pool`; a repeated pair | **Editable.** The value is kept as found until someone edits the links; an edit replaces the whole field with a valid one | — | Lint `W-ENLACE-POOL` |
| `unit.external` that is neither `true` nor `false` | **Editable.** Counts as not marked; the value is kept as found until someone sets the field ([RM-06](SIPOC_AND_IMPACT.md) § 3.1) | — | Lint `W-UNIDAD-EXTERNA` |
| `system.dependsOnRefs` that is not a list of texts, or that lists the system itself | **Editable.** Kept as found until someone edits it ([RM-07](MAP_KINDS.md) § 5) | — | Lint `W-SISTEMA-DEPENDENCIA` |
| A type field that is invalid on its own, whatever else the repository holds: the wrong JSON type (a reference or a list entry that is not text, a list that is not an array, a level that is not an integer or is below 1, `head` or `key` that is not a boolean, `target` that is not a number); an enum value that is not one of the tokens; a date that is not `YYYY-MM-DD`; a `unit` that is empty or longer than 32 characters; a `risk-scale` without `likelihoodLevels` or `impactLevels`, or breaking a rule of § 4.4 | — | **Read-only.** Never excluded for a type-field reason | One `problems` entry per object: `<detail> Loaded read-only; kept as is.`, the detail naming the first invalid field in the order of § 4 |
| A reference whose text is outside the id grammar (`"ownerRef": "Night manager"`) | Editable; unresolved (as today) | Editable; unresolved | Lint `W-REF-SIN-CATALOGO` |
| A reference to no object of the type it expects, an excluded object included | Editable; unresolved | Editable; unresolved | Lint `W-REF-SIN-CATALOGO` |
| An id repeated in a list | Editable; counts once (`dependsOnRefs`) | Editable; counts once | Lint `W-REF-DUPLICADA` |
| An empty list, or a boolean `false` | Editable; an empty `dependsOnRefs` means the same as absent | Editable; means the same as absent | None |
| A level above the number of levels of the risk's scale | — | Editable; not placeable (§ 6.5) | Lint `W-RIESGO-FUERA-DE-ESCALA` |
| One value of a pair without its partner, or any of the four values without `scaleRef` | — | Editable; not placeable | Lint `W-RIESGO-EVALUACION-INCOMPLETA` |
| A `scaleRef` that matches no `risk-scale`, with or without values | — | Editable; listed in `unresolvedScale` (§ 6.5) | Lint `W-REF-SIN-CATALOGO`, and only that one |
| A `scaleRef` to a read-only `risk-scale` | — | Editable; it resolves. When the scale's two level lists are not each 2 to 10 non-empty labels it has no grid, and its assessed risks are not placeable | None beyond the scale's own `problems` entry |
| A field this build does not know | Kept, ignored | Kept, ignored | None |

- The two columns differ on purpose. What the four A1 types do with their existing fields is
  shipped behaviour and does not change; `poolLinks` must not make a role that loads today stop
  loading. The six new types have no shipped behaviour, and excluding one would turn every
  `lila:riskRef` that resolves today into an unresolved one.
- The line between read-only and editable: a value that is wrong **by itself** makes the object
  read-only; a value that is only wrong **against something else** (another object, the scale, its
  partner field) leaves it editable, because the repair is an ordinary edit in the app. The three
  fields added to types already shipped, `role.poolLinks`, `unit.external` and
  `system.dependsOnRefs`, are the exceptions:
  wrong by themselves they still leave the object editable, as the table says.
- An unknown enum token is on the read-only side: it is most likely a token of a newer build, and
  an older build must not offer a form that would overwrite it.

## 3. Valid ids

- Object ids follow RM-01 § 2.3 unchanged: `^[a-z0-9][a-z0-9-]{0,63}$`, generated as
  `<type>-<12 characters of [0-9a-z]>` (`newCatalogId`), so `risk-scale-h5sc4l35x5a1` is a generated
  id. Type tokens follow RM-01 § 2.4: `^[a-z][a-z0-9-]{0,31}$`; `risk-scale` is one.
- This contract keys by nothing else. Scale levels are positions in a list (integers from 1), enum
  values are fixed tokens, and `poolLinks` holds a process id (RM-01 § 3.2) and a scenario resource
  pool key, which is any string (`z.record(z.string(), …)` in `packages/engine/src/scenario.ts`).
- **`Object.prototype` members** (#762). The grammar already excludes `__proto__` (underscore) and
  `toString`, `hasOwnProperty`, `valueOf`, `isPrototypeOf`, `propertyIsEnumerable` and
  `toLocaleString` (uppercase). It **admits `constructor`**, which is therefore a valid object id:
  `catalog/risk/constructor.json` loads, lists and saves in 2.0.0-alpha.2 **(ran)**, and
  `catalog/risk/__proto__.json` is reported (`the file name is not an object id …`) and kept
  **(ran)**. A resource pool key may be any of those names.
- Implementations **must not** look ids, type tokens, field names or resource pool keys up in a
  plain object. Use `Map`/`Set`, `Object.create(null)` with `Object.hasOwn`, or arrays, as `usageIndex` and
  `canonicalCatalogObject` do today. Acceptance for every slice of § 17 includes an object with the
  id `constructor` in each new type and in each list field.

## 4. The types

### 4.1 Rules common to all of them

- **Canonical write order:** the envelope in the order of RM-01 § 2.1, then the type fields in the
  order of the tables below, then unknown fields in their original order. Two-space indentation and
  a final newline.
- **Every type field is optional.** An object with only the envelope is valid.
- **Reference fields** hold a bare id of the type the field expects (RM-01 § 3.1). **List fields**
  (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`) are JSON arrays of ids: order is kept
  and has no meaning, an id appears at most once, and an **empty list is not written** (the field
  is removed). A reader accepts an empty list and a repeated id (§ 8.2).
- **Enum fields** hold one of the listed lowercase tokens. The UI translates them; the file never
  holds a translated label.
- **Booleans:** only `true` is written; `false` and absent mean the same, and a writer removes the
  field instead of writing `false`. A reader accepts `false`.
- **Dates** are `YYYY-MM-DD` text, a calendar date without time or zone. The engine never fills one
  in from a clock: operations stay pure and two equal edits produce equal bytes.
- **Invalid values** are refused on write with `LILA-CATALOG` (reason `invalid`, the detail naming
  the field) and are never coerced. What a reader does with one found in a file is the table of
  § 2.6. A write is checked for the fields it changes; the rules that span fields (§ 6.3) are
  checked on the object as it would be after the operation, whenever the operation changes one of
  the six assessment fields — so a risk with an incomplete assessment can still be renamed. In
  the same way, a change of `likelihoodLevels` or `impactLevels` checks the `bands` of the scale
  again, also when the write does not name them. The validity of the fields is checked before
  `scale-in-use` (§ 6.2).

### 4.2 `position`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `unitRef` | unit id | no | The unit the position sits in. | Text; a writer only writes an id of the grammar (§ 2.6). |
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
  "roleRefs": [
    "role-h5rc9p4t1n6s",
    "role-h6sh3f8t2s7v"
  ],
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
  "positionRefs": [
    "position-h3fr0ntd3skl"
  ]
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
- Persons travel wherever the catalog travels: the `.lila`, the folder, the desktop recovery copy
  (`userData/recovery.lila`) and the browser's `localStorage` mirror (`lila.project.v1`); the output
  of `lila catalog list|show` and of the MCP tools `list_catalog` and `get_catalog_object`, which an
  agent's model provider receives; the table of persons and its Excel and CSV export (§ 10); and
  the organization chart (§ 11) with anything exported from it. No export in this contract removes
  them; a "share without persons" option is owner decision 2.

### 4.4 `risk-scale`

A new type token, not in RM-01 § 2.5. It makes the scale of an assessment explicit data instead of
a constant of the app version.

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `likelihoodLevels` | array of strings | yes | The labels of the likelihood levels, lowest first. Level *n* is the *n*-th label, counted from 1. | 2 to 10 labels, each not empty after trimming. |
| `impactLevels` | array of strings | yes | The same for impact. | As above. |
| `bands` | array of `{ "name": string, "from": integer }` | no | Bands of the score `likelihood × impact`: a score belongs to the last band whose `from` is ≤ it. | `from` strictly ascending; the first is 1; each ≤ the largest score; `name` not empty. |

These two fields are the exception to "every type field is optional": a `risk-scale` without them
is invalid — refused on write, and read-only when found in a file (§ 2.6), never excluded. The default scale, which the app offers when a repository has none (§ 6.2):

```json
{
  "type": "risk-scale",
  "id": "risk-scale-h5sc4l35x5a1",
  "name": "5 × 5",
  "revision": 1,
  "likelihoodLevels": [
    "Rare",
    "Unlikely",
    "Possible",
    "Likely",
    "Almost certain"
  ],
  "impactLevels": [
    "Insignificant",
    "Minor",
    "Moderate",
    "Major",
    "Severe"
  ],
  "bands": [
    {
      "name": "Low",
      "from": 1
    },
    {
      "name": "Medium",
      "from": 5
    },
    {
      "name": "High",
      "from": 12
    },
    {
      "name": "Critical",
      "from": 20
    }
  ]
}
```

Colors are not stored: a view colors bands by their order, with the theme's ramp. A repository may
hold several scales; each risk names the one its numbers are on.

### 4.5 `risk`

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role accountable for the risk. | Text; a writer only writes an id of the grammar (§ 2.6). |
| `controlRefs` | array of control ids | no | The controls that address the risk (§ 5.4). | List rules of § 4.1. |
| `scaleRef` | risk-scale id | when any of the four values is present | The scale the values are on. | Text; a writer only writes an id of the grammar (§ 2.6). |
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
  "controlRefs": [
    "control-h0d41lyr3c0n"
  ],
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
| `ownerRef` | role id | no | The role that performs or answers for the control. | Text; a writer only writes an id of the grammar (§ 2.6). |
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
  "evidenceRefs": [
    "document-h6n1ght4ud1t"
  ]
}
```

**Reserved, not written:** `objectiveRefs` and `requirementRefs` (control objectives and
requirements, RM-01 § 2.5 types of a later contract), `effectiveness`, `testedOn` and `testResult`
(control testing). A control has no field that says it works: its presence proves nothing (§ 6.4).

**Evidence is stored here and nowhere else.** A `risk` has no evidence field; the evidence of a risk
is the evidence of its controls, derived.

### 4.7 `kpi`

The **definition** of an indicator. Measurements are not part of it: they are
[RM-05](KPI_MEASUREMENTS.md), which also defines the fields `tolerance`, `metric` and `scenario`.

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `ownerRef` | role id | no | The role that answers for the indicator. | Text; a writer only writes an id of the grammar (§ 2.6). |
| `unit` | string | no | The unit of the value, as text: `min`, `%`, `bookings`. | Not empty after trimming; at most 32 characters. |
| `target` | number | no | The value aimed for, in `unit`. | A finite JSON number. |
| `tolerance` | number | no | How far from the target is still near it, in `unit` (RM-05 § 6.1). | A finite JSON number, 0 or more. |
| `direction` | enum | no | `higher` (higher is better), `lower`, or `target` (closest to `target` is better). | One of the tokens. |
| `frequency` | enum | no | How often it is measured: the tokens of § 4.6. | One of the tokens. |
| `source` | enum | no | How the indicator gets its values: `manual` (assessed by a person), `simulated` (read from a simulation run) or `observed` (measured in operation). Each measurement keeps its own (RM-05 § 3). | One of the tokens. |
| `metric` | enum | no | The result a `simulated` indicator reads. | One of the tokens of RM-05 § 5.1. |
| `scenario` | string | no | The scenario whose run it reads: the entry name (RM-05 § 5.2). | Not empty, ends in `.scenario.json`, no `/`. |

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
- **Measurements are RM-05**, in `records/kpi-observation/<id>.json` (under `records/`, a name RM-01
  § 1.1 already reserves, so every version 3 build keeps them silently). The field names
  `thresholds` and `current` stay reserved and no build writes them.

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
| system depends on system ([RM-07](MAP_KINDS.md) § 5) | `system` | `dependsOnRefs` | `system` |
| owner of a product or a data entity; product contains product; entity relates to entity | `product`, `data-entity` | [RM-08](PRODUCTS_AND_DATA.md) §§ 2 and 3 | `role`; `product`; `data-entity` |
| element or process makes or uses a product or a data entity | the BPMN | `lilaobjects:makes`, `lilaobjects:uses` ([RM-08](PRODUCTS_AND_DATA.md) § 5) | `product`, `data-entity` |
| role ↔ simulation resource pool | `role` | `poolLinks` | a process id and a resource pool key (§ 7) |

### 5.2 From BPMN: elements and whole processes

The `lila:` extension does not change (orchestrator decision 3; RM-01 § 3.1). `lila:riskRef`,
`lila:controlRef` and `lila:kpiRef` on an element hold the id of a `risk`, `control` or `kpi`.

**A risk, control or KPI of a whole process** is the same element on the `bpmn:process` itself.
`annotateElement(xml, <BPMN process id>, { refs: { riskRef: [...] } })` writes it there today,
`readCatalogReferences` reads it, and `usageIndex` lists it with `element` equal to the BPMN process
id **(ran)**. Consequences:

- No risk, control or KPI file holds a process or element reference, so the relation cannot be
  stored twice. "The risks of a process" is the usage index filtered by process (§ 11).
- A use whose `element` is the id of a `bpmn:process` of that model is a **process-level** use;
  views say "the process", not the id.
- In a collaboration, each participant's process carries its own. Lila does not put these references on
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
- A pair is whole or absent. A writer never writes half a pair; one found in a file is kept, not
  placed, and reported (`W-RIESGO-EVALUACION-INCOMPLETA`).
- Residual without inherent is valid (a team may only judge residual). Residual above inherent is
  valid and not reported: it is a judgement, and the file records it.
- Any of the four values requires `scaleRef`: a writer never writes values without it, and values
  found without it are kept, not placed, and reported (`W-RIESGO-EVALUACION-INCOMPLETA`).
  `scaleRef` without values is valid (the scale chosen, not yet assessed).
- A level above the scale's number of levels is kept as it is, **not placeable**, and reported
  (`W-RIESGO-FUERA-DE-ESCALA`). It is never clamped.
- Values whose `scaleRef` matches no scale are kept as they are and listed in `unresolvedScale`
  (§ 6.5); the one warning is the unresolved reference (`W-REF-SIN-CATALOGO`).
- In all four cases the risk stays editable (§ 2.6): the repair is an ordinary edit.
- `assessedOn` absent is shown as "undated". Every value of this contract is of kind **manually
  assessed** by construction (roadmap § 3, Insights rule).

### 6.4 Controls never lower exposure by themselves

- `residualLikelihood` and `residualImpact` change **only** when someone writes them. No operation,
  import, view or lint derives, suggests into the file, or adjusts a residual value.
- **The one exception removes, and never adjusts:** deleting a `risk-scale` with `removeReferences`
  removes the assessment of the risks on it (§ 8.4), after a refusal that lists them. No operation
  ever writes a likelihood or impact number that a person did not give.
- Adding, removing, replacing or deleting a control (or changing its `kind`, `key` or anything
  else) never changes any assessment field. `replaceWith` and `removeReferences` on a control edit
  `controlRefs` only.
- A risk with controls and no residual pair is "residual not assessed". It is **not** shown at its
  inherent position, and not at a reduced one.
- No view may present "has controls" as "mitigated". Counts of controls are counts.

### 6.5 What the heatmap is computed from

For one scale and one **basis** (`inherent` or `residual`), the heatmap of sessions 8–9 is a pure
function of the catalog. It returns four sets:

- **`cells`**: a grid `likelihoodLevels.length × impactLevels.length`; the cell (*l*, *i*) lists the
  ids of the risks with `scaleRef` = that scale whose pair for the basis is whole and is (*l*, *i*),
  with its score and band;
- **`notAssessed`**: the risks on that scale with neither value of the pair for the basis, and the
  risks without `scaleRef` that have neither value for the basis (shown in every scale's view as
  unassigned);
- **`notPlaceable`**: the risks on that scale whose pair for the basis is half present or outside
  the grid, every assessed risk of a scale that has no grid (§ 2.6), and the risks without
  `scaleRef` that have a value for the basis;
- **`unresolvedScale`**: the risks whose `scaleRef` matches no `risk-scale`. This set does **not**
  depend on the scale asked for: every call returns the same one, so a risk that points at a scale
  that does not exist is in every risk view and never disappears.

For any one call, every risk of the catalog is in exactly one of the four sets, or its `scaleRef`
resolves to another scale — and then it is in exactly one of the first three in the call for that
scale. Nothing else enters: not controls, not BPMN uses, not simulation results. Filters (by owner,
unit, process) restrict the set of risks first and then apply the same rule.

A call with a scale id that names no `risk-scale` in the catalog is refused (`LILA-CATALOG`, reason
`no-reference`). A read-only scale (§ 2.6) whose two level lists are valid but whose `bands` are
broken has a grid and no bands.

## 7. Role ↔ simulation resource pool (#96, LILA-096)

RACI roles and simulation resource pools stay different things (roadmap § 3, "Resource linkage").
"Resource pool" here always means an entry of a scenario's `resources`, never a BPMN participant.
The explicit link is stored **on the catalog side**, in the role:

| Field | Type | Required | Meaning | Validation |
| --- | --- | --- | --- | --- |
| `poolLinks` | array of `{ "process": process id, "pool": string }` | no | The scenario resource pools of a process that stand for this role in simulation. | `process` text; `pool` a non-empty string; no repeated pair; an empty list is not written. |

```json
{
  "type": "role",
  "id": "role-h5rc9p4t1n6s",
  "name": "Receptionist",
  "revision": 3,
  "unitRef": "unit-h3rc6p1d5k8e",
  "poolLinks": [
    {
      "process": "process-h1chk1n0a2b3",
      "pool": "receptionist"
    }
  ]
}
```

- `process` is the process id of RM-01 § 3.2; `pool` is a key of `resources`
  (`docs/SCENARIO_FORMAT.md` § 2.4). The link names no scenario: it holds for every scenario of
  the process that has a resource with that key **once `extends` is resolved** — the scenario the
  simulator runs, not the file's own `resources` member — which is how AS-IS and TO-BE scenarios
  share resource pools.
- **Any kind of resource may be linked.** `ResourceSchema.type` (`role` or `equipment`) is not
  looked at: the link is the modeller's statement, and no diagnostic depends on the kind.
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
  resource pool, and changes no `capacity`, `costPerHour`, `fixedCost` or `calendar`. Creating a
  role, assigning RACI, adding a position (`head` or not) or a person, or counting the persons of a
  role never creates or changes a resource pool. No field of `position` or `person` expresses
  capacity, and none is reserved.
- The link is for **reading**: showing a resource pool's utilization and cost next to its role, and
  showing which roles of a RACI have none. Any command that copies in either direction (a resource
  pool from a role, a role from a resource pool) is explicit, undoable and belongs to its own issue.
- **Unresolved links** are kept and reported (§ 8.2, `W-ENLACE-POOL`): the process does not exist,
  or no resolved scenario of it has that resource. Renaming a resource key in a scenario does not
  rewrite links.
- **Importing** (RM-01 § 3.5). A process imported from another repository gets a new process id.
  When a role comes with it, the role's links that name the imported process are rewritten to the
  new id **before** the role is compared with this repository's role of the same id, so a link
  alone never makes the two differ. Links to processes that were not imported are kept and reported
  as unresolved. When the role does not come with it (this repository's object is kept), the
  incoming links are not merged in: the import says so.
- **Deleting a process** removes the `poolLinks` entries that name it in the same command, with
  each such role one revision up. A role is never read-only (§ 2.6); a role file that was excluded
  on read is not loaded and is never rewritten, so its links stay in the file and show as
  unresolved once the file is fixed.
- A malformed `poolLinks` value never stops the role from loading or from being edited (§ 2.6).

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

`system.dependsOnRefs`, which [RM-07](MAP_KINDS.md) § 5 adds, does point at its own type. It is not a
hierarchy: its cycles are accepted, and only a system that depends on itself is refused on write.
Two fields of [RM-08](PRODUCTS_AND_DATA.md) also point at their own type: a cycle of `product.componentRefs` is
**refused** on write, and one of `data-entity.relatesTo` is accepted (§§ 2 and 3.3 there).

### 8.2 References to objects that do not exist (#761)

For every reference field of § 5.1 and for `poolLinks`:

| Situation | On read | Added by a checked write (below) | Where it shows |
| --- | --- | --- | --- |
| The id matches no object of the expected type, or is text outside the id grammar | Accepted, kept as it is, shown as unresolved with the text (RM-01 § 3.4); the object stays editable | **Refused**: `LILA-CATALOG`, reason `no-reference` (`field`, `type`, `id`); text outside the id grammar is refused with reason `invalid`, as today (§ 4.1) | `usageIndex().unresolved`; lint `W-REF-SIN-CATALOGO`; the form and the table cell show the id marked unresolved |
| The id exists under another type | The same: unresolved for this field (RM-01 § 2.3: a reference resolves by the type it expects) | Refused, same reason, with `found: <type>` | The same warning, its message naming the type found |
| An id repeated in a list | Accepted; counts as one use | Refused: reason `duplicate-reference` | Lint `W-REF-DUPLICADA` |
| A level above the scale | Accepted, kept, not placeable (§ 6.3) | Refused: reason `scale-range` | Lint `W-RIESGO-FUERA-DE-ESCALA`; heatmap `notPlaceable` |
| Half a pair, or values without `scaleRef` | Accepted, kept, not placeable | Refused: reason `invalid` | Lint `W-RIESGO-EVALUACION-INCOMPLETA`; heatmap `notPlaceable` |
| A `scaleRef` that matches no scale | Accepted, kept | Refused: `no-reference` | Lint `W-REF-SIN-CATALOGO` only; heatmap `unresolvedScale` |
| A `poolLinks` entry whose process or resource does not exist | Accepted, kept | Process missing: refused (`no-reference`). Resource missing in every resolved scenario of the process: **accepted** (scenarios are edited separately) | Lint `W-ENLACE-POOL` |
| BPMN `lila:riskRef`/`controlRef`/`kpiRef` to a missing object | As today: kept, `W-REF-SIN-CATALOGO` | As today: `annotate_element` writes ids as given (RM-01 § 8) | As today |

**Which writes are checked, and what they check.** The check applies to `createCatalogObject`,
`updateCatalogObject`, the batch of § 10 and `assessRisk`, and to **the ids the operation adds to a
field**: the ids that are not in the stored value of that field (for a new object, every id it is
given). An added id must be of the id grammar and name an object of the expected type in the
document **as it is after the operation**, so a batch may create an object and reference it in one
command. Ids already in the stored value of the field are never re-checked: a list that holds an
unresolved id can still grow, shrink and be reordered, and an object with an unresolved `ownerRef`
can still be renamed. `poolLinks` follows the same rule: only a `{ process, pool }` pair that is not
in the stored value is checked. **Not checked at all**, because they carry references by design:
reading; the import or copy of a process, an object or a repository (RM-01 § 3.5), which keeps every
reference of its source and reports the unresolved ones; `adoptReference`; the rewrites of a safe
delete (`replaceWith`, `removeReferences`); and the restore of an undo or redo snapshot. BPMN
references stay free: the catalog can be filled in after the diagram.

- This is new. Today `applyFields` checks the grammar of `unitRef`, `parentRef` and `ownerRef` and
  not that the object exists **(read)**, which is the item of #761 "a `parentRef` to a missing unit
  is accepted by `updateCatalogObject`". The paragraph above settles it for every catalog reference
  field, old and new.
- **Lint today reports unresolved references of the BPMN only** (`lintCatalog` skips uses that are
  not process uses) **(read)**. Under this contract every unresolved reference of the usage index
  is a warning. All of them are warnings, never errors, and only in a version 3 repository.
- **One warning per cause.** A risk whose `scaleRef` is unresolved gets `W-REF-SIN-CATALOGO` and no
  assessment warning for the same cause.

Diagnostics, all severity **warning**, in `catalogWarnings` of `lila validate` and `validate_bpmn`
and in the app's problems list. Both texts are normative, as in `docs/SEMANTICS.md` § 17:

| Code | English | Spanish |
| --- | --- | --- |
| `W-REF-SIN-CATALOGO` (existing, extended to object fields) | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog; it is kept as it is.` | `<type>/<id>: la referencia <field> "<ref>" no coincide con ningún objeto <expected> del catálogo; se conserva tal cual.` |
| — the same, when another type has the id | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog (a <found> has that id); it is kept as it is.` | `<type>/<id>: la referencia <field> "<ref>" no coincide con ningún objeto <expected> del catálogo (un <found> tiene ese id); se conserva tal cual.` |
| `W-REF-DUPLICADA` | `<type>/<id>: <field> lists "<ref>" more than once; it counts once.` | `<type>/<id>: <field> lista "<ref>" más de una vez; cuenta una vez.` |
| `W-RIESGO-FUERA-DE-ESCALA` | `risk/<id>: the <inherent\|residual> assessment (<l>, <i>) is outside the scale <scale>; it is kept as it is and not placed.` | `risk/<id>: la evaluación <inherent\|residual> (<l>, <i>) está fuera de la escala <scale>; se conserva tal cual y no se ubica.` |
| `W-RIESGO-EVALUACION-INCOMPLETA`, half a pair | `risk/<id>: the <inherent\|residual> assessment has <field> without <partner>; it is kept as it is and not placed.` | `risk/<id>: la evaluación <inherent\|residual> tiene <field> sin <partner>; se conserva tal cual y no se ubica.` |
| `W-RIESGO-EVALUACION-INCOMPLETA`, no scale | `risk/<id>: the assessment has values and no scaleRef; it is kept as it is and not placed.` | `risk/<id>: la evaluación tiene valores y no tiene scaleRef; se conserva tal cual y no se ubica.` |
| `W-ENLACE-POOL`, process | `role/<id>: the resource pool link "<pool>" names process <process>, which is not in the repository; it is kept as it is.` | `role/<id>: el vínculo con el pool de recursos "<pool>" nombra el proceso <process>, que no está en el repositorio; se conserva tal cual.` |
| `W-ENLACE-POOL`, resource | `role/<id>: no scenario of process <process> has a resource "<pool>"; the link is kept as it is.` | `role/<id>: ningún escenario del proceso <process> tiene un recurso "<pool>"; el vínculo se conserva tal cual.` |
| `W-ENLACE-POOL`, malformed | `role/<id>: poolLinks is not a list of { "process", "pool" } pairs without repeats; it is kept as it is.` | `role/<id>: poolLinks no es una lista de pares { "process", "pool" } sin repetidos; se conserva tal cual.` |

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
- Objects loaded read-only (§ 2.6) contribute their reference fields that are text.

### 8.4 Safe delete

RM-01 § 3.4 applies to all six types: deleting an object in use is refused (`E-OBJETO-EN-USO`,
engine `LILA-OBJECT-IN-USE`) with its uses, unless `replaceWith` or `removeReferences` is given.
One undoable command; every object it changes goes one revision up, once.

| Field | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Scalar (`unitRef`, `ownerRef`) | The field is removed. | The field takes the new id. |
| List (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`; the last also [RM-07](MAP_KINDS.md) § 10.3) | The id is removed from the list; a list left empty is removed. | The id is replaced **in place**. If the replacement is already in the list, the replaced entry is dropped and the existing one stays where it is: no duplicate is ever written. |
| `scaleRef` | The field is removed **together with** the four assessment values and `assessedOn` of each risk: numbers without a scale mean nothing. The refusal that precedes it lists those risks. | Allowed only when the replacement has the same number of likelihood levels and of impact levels; otherwise refused (`LILA-CATALOG`, reason `replace-scale`). Values are not touched. |
| BPMN `lila:riskRef`, `controlRef`, `kpiRef` | As today (`rewriteCatalogReferences`): removed. | As today: rewritten; a reference that would repeat one the element already has is dropped. |

- Deleting a `risk` or a `control` never changes an assessment field of any other object (§ 6.4).
- Deleting a `person` is never refused for use: nothing references a person.
- Map nodes that show an object are uses for its delete too ([RM-07](MAP_KINDS.md) § 10.3).
- `product.componentRefs` and `data-entity.relatesTo`: [RM-08](PRODUCTS_AND_DATA.md) § 6.
- Deleting a `kpi` that has measurements is refused unless the caller also deletes them
  ([RM-05](KPI_MEASUREMENTS.md) § 10.4). `replaceWith` never moves them.
- Deleting a `document` that a control lists in `evidenceRefs` is refused like any other use; what
  happens to its bytes is RM-04's. One that is, or may be, evidence of a quality record is refused
  unless the caller says `dropEvidence`; no other delete is refused by a quality record
  ([RM-10](QUALITY_RECORDS.md) § 5.3).
- Uses in objects loaded read-only (§ 2.6) count for the refusal. `replaceWith` and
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
This section is normative so that an export imports back as a no-op; the import workflow (preview,
conflicts, what happens to the other rows when one is refused) belongs to its issue.

**Sheets.** One sheet per known type, named by the type token, which is fixed and at most 31
characters for all of them, the two of [RM-08](PRODUCTS_AND_DATA.md) § 11 included (`role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`,
`risk`, `control`, `kpi`). Objects of types the build does not know, and excluded files, are not
exported; the export's report says how many. Row 1 holds the column keys below, exactly; a
localized header may sit in a cell comment or a second header row, never instead of the key.

**Columns**, in this order: `id`, `name`, `description`, `revision`, the type columns of the table
below, then `attributes`. Each reference or id-list column is followed by its companion
`<field>.name`.

| Sheet | Type columns, in order |
| --- | --- |
| `role` | `unitRef`, `unitRef.name`, `poolLinks` |
| `unit` | `parentRef`, `parentRef.name`, `external` ([RM-06](SIPOC_AND_IMPACT.md) § 3.4) |
| `system` | `ownerRef`, `ownerRef.name`, `url`, `dependsOnRefs`, `dependsOnRefs.name` ([RM-07](MAP_KINDS.md) § 12) |
| `document` | `ownerRef`, `ownerRef.name`, `url`, `attachment.name`, `attachment.size` |
| `position` | `unitRef`, `unitRef.name`, `roleRefs`, `roleRefs.name`, `head` |
| `person` | `positionRefs`, `positionRefs.name` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `ownerRef.name`, `controlRefs`, `controlRefs.name`, `scaleRef`, `scaleRef.name`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `ownerRef.name`, `kind`, `method`, `frequency`, `key`, `evidenceRefs`, `evidenceRefs.name` |
| `kpi` | `ownerRef`, `ownerRef.name`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |
| `product`, `data-entity` | [RM-08](PRODUCTS_AND_DATA.md) § 11 |

**Cells.**

| Field kind | Column | Cell | Import |
| --- | --- | --- | --- |
| `id` | `id` | Text. | The key of the row. Empty: a new object, id generated. Never matched by name. An id the repository does not have: see below. |
| `revision` | `revision` | Number. | Read as `baseRevision` (RM-01 § 5.4) for a row that changes something; a stale one refuses the row (`E-REVISION`), never merged. Never written from the sheet. |
| Text (`name`, `description`, `unit`, `url`, `scenario`) | the field | Text. | Empty cell: the field is absent (`name` may not be). A numeric or boolean cell is taken as its canonical text (`7`, `0.5`, `TRUE`). A date-typed cell refuses the row (`cell-type`). |
| Enum (`kind`, `method`, `frequency`, `direction`, `source`, `metric`) | the field | The token (`detective`), not a translated label. | An unknown token refuses the row. |
| Boolean (`head`, `key`, `external`) | the field | `TRUE`, or empty. A malformed `external`: its compact JSON text ([RM-06](SIPOC_AND_IMPACT.md) § 3.4). | `TRUE`/`true`/`1` is true; empty, `FALSE`/`false`/`0` is false. |
| Integer, number (`inherentLikelihood`…, `target`, `tolerance`) | the field | Numeric cell. | Empty: absent. Text that is not a number refuses the row. Never rounded. |
| Date (`assessedOn`) | the field | **Text** `YYYY-MM-DD`, never a spreadsheet date. | Text that is not `YYYY-MM-DD`, and a date-typed cell, refuse the row (`cell-type`): a spreadsheet date is a serial number whose day depends on the workbook's date system. |
| Reference (`unitRef`, `parentRef`, `ownerRef`, `scaleRef`) | the field | The stored text: the id. | Empty: absent. |
| List of ids (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`) | the field | When every entry is of the id grammar: the ids joined by `; ` (semicolon, space); ids cannot contain `;` or spaces, so there is **no escaping**. When any entry is not (§ 2.6): the JSON text of the array. | A cell that starts with `[` is parsed as JSON; any other is split on `;`, each part trimmed, empty parts dropped. Empty cell: absent. |
| Companion of a reference or list | `<field>.name` | The names of the referenced objects, in the same order, joined by `; `; an unresolved reference shows as its text in square brackets. | **Read-only: never parsed.** A changed companion is ignored and the import says so. |
| Attachment (`attachment.name`, `attachment.size`) | as named | The original file name and the size in bytes, or empty. Owned by RM-04. | **Read-only: never parsed.** An import never creates, changes or removes `attachment`. |
| Lists that are not ids (`likelihoodLevels`, `impactLevels`, `bands`, `poolLinks`, `attributes`) | the field | The JSON text of the stored value, compact (`["Rare","Unlikely"]`). Labels, resource keys and attribute values may contain any character, so a separator cannot be safe. | Parsed as JSON; text that is not valid for the field refuses the row. Empty: absent. |
| Lists of entries (`dataFields`, `relatesTo`) | the field | One line per entry, or JSON: [RM-08](PRODUCTS_AND_DATA.md) § 4. | The same section. |

**Rules.**

- **An unmodified export is a no-op.** For each column the import parses the cell and compares it
  with the parse of the cell the export writes for the stored value. Equal: the field is not
  touched, whatever its stored form. A row with no touched field writes nothing: the object keeps
  its bytes and its revision, and its `revision` cell is not even checked.
- **Normalization happens only to a field that is otherwise changed.** `"head": false`, an empty
  list and a repeated id are stored forms a reader accepts (§ 2.6); each compares equal to its own
  export, so the import leaves it alone. When the user does change that field, the new value is
  written canonically (§ 4.1) and checked like any write (§ 8.2).
- **Text the sheet cannot carry.** The XLSX writer drops control characters (U+0000–U+0008, U+000B,
  U+000C, U+000E–U+001F), U+FFFE, U+FFFF and lone surrogates (`escapeXml`,
  `packages/engine/src/xlsx.ts`). The export of such a value is lossy and the export's report names
  the object and the column. On import the rule above already covers it: a cell equal to the
  exported, lossy form of the stored value is unchanged, and the stored characters are kept.
- **A cell over 32,767 characters** (the limit of a spreadsheet cell): that object's row is not
  exported, and the export's report lists it. It is not truncated.
- **A non-empty `id` the repository does not have** refuses the row (`unknown-id`). With the
  import's explicit option "create with given ids", a row whose id is adoptable (RM-01 § 2.3:
  `isAdoptableId`) and is not used by any object of any type creates the object with that id and
  revision 1, its `revision` cell ignored; any other id still refuses the row. This is what lets a
  sheet move between repositories without ever matching by name.
- **Numeric and boolean cells in id columns.** Unlike the text row, a numeric or boolean cell in the
  `id`, reference and id-list columns is taken as its displayed text when the workbook has it, else
  its canonical number text (ids such as `007` or `2024` are valid).
- **A read-only object** (§ 2.6) is exported like any other, and an import never writes its row: an
  unchanged row is a no-op, and a row that would change it is refused (reason `read-only`).
- **Columns the list does not have** are ignored, and the import says which.
- A refused row changes nothing and is reported with its sheet, row, column and reason: the
  reasons of § 12, plus `cell-type` (a cell of a kind the column does not take) and `unknown-id`,
  both `LILA-CATALOG`. **One import is one undoable command.**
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
| `unit` | `parentRef`, `external` ([RM-06](SIPOC_AND_IMPACT.md) § 3) |
| `position` | `unitRef`, `roleRefs`, `head` |
| `person` | `positionRefs` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | `ownerRef`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |

`CatalogFields` becomes a map of field name to value (`null` removes), checked against the table;
a list field is replaced whole, as scenario arrays are. New `CatalogProblem` reasons, all
`LILA-CATALOG`: `no-reference`, `duplicate-reference`, `scale-range`, `scale-in-use`,
`replace-scale`, and for the import of § 10 `cell-type` and `unknown-id`. `read-only` also covers an
object of the six types with an invalid type field (§ 2.6). New operations:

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
  { cells: HeatmapCell[][]; notAssessed: string[]; notPlaceable: string[]; unresolvedScale: string[] };
// The risks, controls and KPIs of a process, from the usage index: process-level and per element.
function processRegister(document, index, processId: string): ProcessRegister;
// RM-06 § 3.2. Unit id -> the nearest unit marked `external`, itself included.
function externalUnits(catalog): ReadonlyMap<string, string>;
// § 7. For each link, the resource pool as each scenario of the process resolves it (capacity, costs), read-only.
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
| Read: envelope invalid, or an existing A1 field invalid | `problems` | `<file>: <detail> Not loaded; kept as is.` (unchanged) |
| Read: a type field of the six types invalid on its own (§ 2.6) | `problems` | `<file>: <detail> Loaded read-only; kept as is.` |
| Write: invalid value, half a pair, values without `scaleRef` | `LILA-CATALOG` | `invalid` |
| Write: an added reference to nothing, or to another type | `LILA-CATALOG` | `no-reference` |
| Write: repeated id in a list | `LILA-CATALOG` | `duplicate-reference` |
| Write: level above the scale | `LILA-CATALOG` | `scale-range` |
| Write: scale shrunk under values in use | `LILA-CATALOG` | `scale-in-use` |
| Delete: scale replaced by one of another size | `LILA-CATALOG` | `replace-scale` |
| Write to a read-only object, or a delete that would have to rewrite one | `LILA-CATALOG` | `read-only` |
| Import: a cell of a kind its column does not take; an id the repository does not have | `LILA-CATALOG` | `cell-type`; `unknown-id` |
| Delete in use | `LILA-OBJECT-IN-USE` (`E-OBJETO-EN-USO`) | as RM-01 § 3.4 |
| Stale revision | `LILA-REVISION` (`E-REVISION`) | as RM-01 § 5.4 |
| Lint | `W-REF-SIN-CATALOGO`, `W-REF-DUPLICADA`, `W-RIESGO-FUERA-DE-ESCALA`, `W-RIESGO-EVALUACION-INCOMPLETA`, `W-ENLACE-POOL` | § 8.2 |

No new public `E-` code is introduced: every refusal is a reason of the existing `LILA-CATALOG`,
worded by each front end. The reason `read-only` has one wording today, for a type the build does
not know (`… is of a type this build does not know; it is read-only.`). It gains a second, for an
object of a known type with an invalid field: `<type>/<id> has a field this build cannot read (see
the project's problems); it is read-only until the file is fixed.` / `<type>/<id> tiene un campo que
esta versión no puede leer (mira los problemas del proyecto); es de solo lectura hasta que se
arregle el archivo.`

## 13. ADONIS evidence

Pages of the ADONIS 19.1 user manual opened on 2026-12-07 through a fetch agent (all returned).
Two of them were long and only their first part was read verbatim; facts taken from the summarized
rest are marked **summary**. Nothing was observed in a running ADONIS.

| Capability | ADONIS 19.1 | Source | Lila |
| --- | --- | --- | --- |
| Organization chart | "Working Environment Models describe the structure of an organisation (organisation chart)"; they nest through subordinated models. **Documented.** | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | The chart is derived from catalog objects (§ 11); a drawn chart is out of scope of RM-02 too. |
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
| Existence check of the ids a write adds (§ 8.2) | `applyFields` checks the grammar only (#761) | S |
| Read-only objects of a **known** type (the six new types with an invalid type field, § 2.6; the four A1 types keep excluding) | `catalogObjectProblem` excludes a known-type object with a bad field ("Not loaded; kept as is"); read-only is decided by type alone | S–M: a second check, and every caller of `isKnownCatalogType` as "editable" (engine, `CatalogPanel.tsx`, `catalogo.ts`) |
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
- Control testing and effectiveness, incident records; audits, findings,
  nonconformities and CAPA are [RM-10](QUALITY_RECORDS.md).
- KPI measurements, current values and states, and reading a KPI from a simulation result
  ([RM-05](KPI_MEASUREMENTS.md)); free thresholds and KPI dashboards.
- Permissions, user accounts and login: a `person` is not a user and owns nothing in the app.
  Multi-user editing, a server, a portal, comments, approval and release workflow (out for the
  whole ADONIS plan; nothing here blocks them).
- A drawn organization chart or risk map as a diagram type (out of scope of RM-02 too; here both are
  derived views, § 11 and § 6.5), and attachment bytes (RM-04).
- Headcount, FTE, cost, availability or calendars of positions and persons, and any automatic
  creation or sizing of simulation resource pools.
- Typed extended attributes and a registry of types and relations (roadmap phase 6).
- The Excel import workflow and the table UI themselves (sessions 4 and 6); only the cell
  representation is fixed here.
- Changing the four A1 types. Their existing fields are read exactly as today (§ 2.6); what this
  contract adds to them is `role.poolLinks`, which never changes whether a role loads or can be
  edited, and the check of the ids a write adds (§ 8.2).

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
| 12 | Resource pool link in the role form and in Results | `CatalogPanel.tsx`, `ResultsView.tsx` | `strings.*` |

Slices 1–6 can run in parallel with any web work. Slices 7–12 each edit the string catalogs and
should be serialized among themselves or given disjoint key blocks up front. Slice 1 precedes all.
