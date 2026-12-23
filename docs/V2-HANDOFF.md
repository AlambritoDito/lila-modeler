# Handoff: finishing Lila Modeler 2.0 — 2026-12-22

For whoever orchestrates the rest of the 2.0 line. The work itself lives in GitHub issues, indexed
by [#921](https://github.com/AlambritoDito/lila-modeler/issues/921); this page holds what the
issues do not say: where things stand, in what order to go, and what has gone wrong before.

## 1. Where things stand

- Integration branch: `lote/a1-v2`, version 2.0.0-alpha.8 (`7ee7ff80`). `main` is the 1.0.x line
  and receives fixes only; when this was written it had nothing that `lote/a1-v2` lacked.
- Sessions 1–9 of 18 are merged: catalog, RACI, unit and process trees, macroprocess maps, editable
  tables with Excel in and out, organization chart, positions and persons, risks and controls with
  assessment, register, heatmap and matrix. Engine, app, CLI and MCP.
- Nothing of 2.0 has been published, tagged or installed.
- A repository with a catalog is a version 3 `.lila`; 1.0.x refuses it.
- Never tested: real Excel and Word, a screen reader, Safari, Firefox, Windows, Linux, the packaged
  desktop app.
- Open defects that lose data or break a run, to fix early and not at the closing: #845 (an archive
  with more than 65,535 entries is read truncated and a save drops the rest), #802 (a resource pool
  named `constructor` is dropped and can crash `lila run`) and #762 (ids of that kind make a process
  unreadable).
- Other open follow-ups on 2026-12-22: #517, #645, #706, #709, #719, #726, #745, #747, #757, #758,
  #759, #760, #761, #764, #827, #839, #843, #844, #851, #862, #874, #897, #907, #908. The list of
  open issues on GitHub is what counts, not this one.

## 2. Order

| Step | Epic | Version | Can overlap with |
|---|---|---|---|
| False coverage gap, first item of #908 | #908 | — | — |
| Insights | #910 | alpha.9 | Attachments (engine), interface proposal |
| KPIs | #911 | alpha.10 | Same |
| SIPOC and impact | #912 | alpha.11 | Same |
| Attachments | #913 | alpha.12 | Interface proposal |
| Repository manual and risk report | #914 | alpha.13 | Interface proposal |
| New interface: foundation, then surfaces | #915 | alpha.14, alpha.15 | Engine and contracts of #916 and #918 |
| Document and application maps | #916 | alpha.16 | Engine of #918 |
| Product and data maps | #917 | alpha.17 | Engine of #918 |
| Versions, comparison, single-user release | #918 | alpha.18 | — |
| Quality records | #919 | alpha.19 | — |
| Parity audit and closing | #920 | alpha.20 | — |

Why the interface sits in the middle: built earlier, it would lack Insights, KPIs and reports to
arrange; built last, every view of #916–#919 would be made for the old one and moved later. Its
**proposal** touches no code and should start on day one.

Only one chain of web PRs at a time, across sessions too: they all touch `App.tsx`,
`strings.*.ts` and `app.css`. Splitting `App.tsx` (#915, foundation) needs that chain empty.

If time runs out, cut #917 first and then #916.

## 3. Contracts

Read before writing issues or code. New formats get a contract in `docs/` and an ADR (040 to 043
are assigned to RM-07 to RM-10; the next free number is 044) before their implementation.

| Topic | Document |
|---|---|
| Repository, identity, revisions, reserved names | [REPOSITORY_CONTRACT.md](REPOSITORY_CONTRACT.md) (RM-01) |
| Maps | [MAPS_FORMAT.md](MAPS_FORMAT.md) (RM-02) |
| Catalog types, KPI definition | [CATALOG_TYPES.md](CATALOG_TYPES.md) (RM-03) |
| Attachments (kept entries are built, attachments are not) | [ATTACHMENTS.md](ATTACHMENTS.md) (RM-04) |
| KPI measurements | [KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md) (RM-05) |
| Suppliers, customers, external units, SIPOC and impact | [SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) (RM-06) |
| Map kinds, document and application maps | [MAP_KINDS.md](MAP_KINDS.md) (RM-07) |
| Products, data entities, product and data maps | [PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) (RM-08) |
| Versions of a process, states, recovery, comparison | [VERSIONS.md](VERSIONS.md) (RM-09) |
| Quality records: audits, findings, actions | [QUALITY_RECORDS.md](QUALITY_RECORDS.md) (RM-10) |
| BPMN extension | [BPMN_EXTENSION.md](BPMN_EXTENSION.md) |
| Phases and rules of the product | [ROADMAP.md](ROADMAP.md) |
| Themes and branding | [THEMES.md](THEMES.md), [branding decision](design/branding/DECISION.md) |

All the contracts planned for these epics are written.

## 4. How each change is made

1. An issue with acceptance criteria, reviewed by someone other than its author. Performance bounds
   are fixed in the issue: adversarial performance QA without a bound does not converge.
2. One author, one worktree, one PR against `lote/a1-v2`, with `Refs #n` and never `Closes`.
3. CI green: `build`, `test (22)`, `test (24)`.
4. Adversarial QA by someone who did not write it, in the real app when there is an interface. One
   comment that ends in `QA: OK` or `QA: FAIL`, naming the commit tested.
5. On FAIL, one more commit, without amending, and QA checks the difference.
6. Squash merge only with CI green and `QA: OK` on the head commit.
7. After four failed rounds, leave the PR open with the blocker written down and go on.

Each step in the table with a version closes with a bump (every `package.json`, the lockfile,
`version.ts`, the MCP server, the changelog and the hashes pinned in tests), one issue with the
findings that did not block, and an entry in #290, the orchestrator's log.

## 5. Decisions already taken

The epics list the defaults of each session, open to change by the owner with a comment. Besides:

- The current interface stays unchanged and default; the new one is a setting.
  It is built only after an independent critic passes the proposal (#915), and the current one is
  kept so that going back is always possible.
- The two reports of #914 and the exports that #910 and #912 add leave out names of persons unless a box, off by
  default, is ticked. This does not change what already exists: the `.lila`, the folder, the catalog
  tables, the existing CLI and MCP commands and the organization chart keep carrying persons, with their notice, as
  [CATALOG_TYPES.md](CATALOG_TYPES.md) § 4.3 says.
- Missing is not zero, and every indicator says where its value comes from.
- A local "released" state is a label, not an approval.
- Quality records (#919) never change the model and are off until turned on. KPI measurements (#911)
  also live under `records/`, but are not behind that switch.
- Several users, server, portal, DMN and process mining are out.

## 6. What has gone wrong before

- **A stored entry lost on save.** Anything the app does not understand has to survive opening and
  saving in archive, folder and browser. Every new entry type is tested on all three.
- **Ids named like object members** (`constructor`, `__proto__`) break lookups on plain objects.
- **Tests that pass while the real app refuses.** The catalog panel wrote through a document without
  processes and jsdom did not notice (#888). Writes that validate against processes need an
  `App.test.tsx` case and a check in the real app.
- **Round trip with default settings.** Try export and import with Advanced turned off as well.
- **Text typed and lost** when a dialog closes, a tab changes or a filter hides the row.
- **Version bumps** change the hashes pinned in the catalog import tests.
- **A stacked branch** after its base is squashed: merge `origin/lote/a1-v2` into it and run the
  affected tests before asking for QA again. No force push.
- **CI noise:** timing tests in `test (22)` and a macOS job cancelled without steps are re-run once
  before being investigated.
- **Secrets:** commands that print the environment of processes are forbidden (`pgrep -fl` did).
- **Electron QA:** intercept every native dialog before the first start, with its own data folder.
- **Disk:** each worktree takes hundreds of MB. Check free space at every bump.

## 7. When it is finished

#920 leaves a "Ready for 2.0" list. Integrating into `main`, publishing and installing are the
owner's decisions and are not part of this work.
