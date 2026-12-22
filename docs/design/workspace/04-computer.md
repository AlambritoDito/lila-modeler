# 4. Computer: A · Studio in detail

Prototype: [a-studio.html](prototypes/a-studio.html). What it implements for real: docking by drag and by menu, resizing by pointer and keyboard, layouts and their memory, one selection, links and trail, history, search, problems with their fix, help, all states, seven themes, two languages. What it fakes: the file, the simulation (sample figures) and the drawing (an SVG, not bpmn-js). [`tools/check-studio.mjs`](tools/check-studio.mjs) exercises sections 4.2–4.4 on it and is a ready list of acceptance tests.

## 4.1 Key screens

| | |
|---|---|
| ![Model, light](img/computer/model-light-1440.webp) **Model**, 1440 | ![Model, dark](img/computer/model-dark-1440.webp) **Model**, dark |
| ![Diagram and table](img/computer/model-beside-1920.webp) **Diagram and table side by side**, one selection, 1920 | ![1280](img/computer/model-1280.webp) The same with the table docked below, 1280 × 720 |
| ![Simulate](img/computer/simulate-dark.webp) **Simulate**: the six steps | ![Compare](img/computer/results-compare-dark.webp) **Results**, comparing: both diagrams move together |
| ![Repository](img/computer/repository-light.webp) **Repository**: home, uses of the selected role | ![Object page](img/computer/object-page-dark.webp) **Page of an object** |
| ![Risks](img/computer/risks-light.webp) **Risks**: register and heatmap, one selection | ![Problems](img/computer/risks-dark.webp) **Problems** with the fix in the row |
| ![Read](img/computer/read-es.webp) **Read**, Spanish | ![Search](img/computer/search.webp) **Search** |

## 4.2 The frame

```
┌ top bar 44 ─ file · layouts · back/forward · search · Run ─────────┐
├ left dock ┬ document tabs 28 ───────────────────────┬ right dock ──┤
│ 200–420   │ document bar 34                          │ 260–480      │
│           │ centre, one or two halves, min 400       │              │
│           ├ bottom dock 120 – 60 % of the window ────┤              │
└ status bar 26 ─ problems · scenario · help line ───────────────────┘
```

| Region | Default | Limits | Closed |
|---|---|---|---|
| Left dock | 236 (260 in Simulate) | 200–420, and 40 % of the window | rail of 31 with the names of its panels |
| Right dock | 300 (330 in Results) | 260–480, and 40 % | same |
| Bottom dock | 190–230 | 120 to 60 % of the height | its tab strip, 29 |
| Centre | the rest | min 400 | — |

- The bottom dock spans the centre only, so the side docks keep their height.
- **Not enough width** (centre under 400): the left dock steps back to its rail; opening it swaps with the right one. This is computed, never remembered: widening the window brings both back. It is also what happens at 200 % zoom on a 1440 screen.

### Panels

| Panel | Contents today | Default dock | Open in |
|---|---|---|---|
| Repository | process tabs + Catalog list + File menu views; **new** as one tree | left | Model, Repository, Read |
| Shapes | `Paleta` | left, below | Model |
| Inspector | `PropertiesPanel` (three tabs) + object form of `CatalogPanel` | right | all but Read |
| Scenario | `ScenarioPanel`, `Paso*` | left | Simulate |
| Summary | `PanelResumen` | right, above | Results |
| Results | `ResultsView`, `DockSimular` | bottom | Results |
| Elements | `TablesView`, tab Elements, of this process | bottom | closed |
| Where used | `CatalogPanel`, uses | bottom | Repository, Risks |
| Problems | five places; **new** as one list | bottom | closed; the status bar opens it |
| Help | **new** | none | from the layout menu |

### Docking rules

1. A panel lives in one dock, once. A dock holds **at most two groups**; a group holds any number of panels as tabs.
2. **By pointer:** dragging a tab 6 px starts it. The target is drawn before letting go, with its outcome written: *Stack here* (the middle of a group), *Split here* (its last 30 %, or the first 18 % in a side dock; only when the dock has one group), *Dock here* (the edge of the window, when the dock is empty or closed). Anywhere else, nothing happens. Esc cancels.
3. **Without dragging** (WCAG 2.5.7): “…” in each group → Move to the left, right, bottom; Split from its group; Fill the window; Open in its own window; Close panel.
4. Nothing floats over the work. “Open in its own window” reuses `VentanaFlotante` and is offered for the panels it supports today (Scenario, Results); others later.
5. Documents and panels never mix: a panel cannot be dropped in the centre nor a document in a dock.
6. Closing the last panel of a dock closes the dock; its panel stays in the rail. The layout menu lists all ten panels with a check mark.
7. The centre splits in **two halves** at most, side by side (“Show beside it”). The half in use receives what is opened.

![Dragging Shapes to the right dock](img/computer/docking.webp)

### Resizing

A separator is 5 px wide over the 1 px line, invisible until hovered or focused, then in the accent colour. Pointer: drag; beyond 60 % of the minimum the dock closes; double click closes. Keyboard: it is focusable (`role=separator`, `aria-valuenow`), arrows move 12 px, with Shift 48 px, Enter closes. Resizing never animates.

### Layouts

Model, Simulate, Results, Repository, Risks, Read. A layout is **an arrangement, not a mode**: open documents and selection stay. Two exceptions, because the work is about a diagram: Model, Simulate and Results bring the current process to the front, and running opens Results. In Model the diagram is editable; in the others it is read-only (**new** rule; not enforced in the prototype beyond hiding the button that appends).

Changes to a layout are kept as they happen. **Reset this layout** returns it to its default; **Save as a new layout…** adds a tab after the six (up to four; renamed and deleted from the same menu). The six cannot be deleted.

### What is remembered, and where

| What | Where | Key |
|---|---|---|
| Which interface | `localStorage`; desktop `ajustes` | `lila.interfaz` = `clasica` (default) or `estudio` |
| Every layout: sizes, open docks, groups, active tabs, user layouts | same, through `recordar` | `lila.espacio` |
| Open documents, their view (zoom, scroll, sort, filter), selection | same, per project id; not in the file | `lila.espacio.docs` |
| Collapsed sections of the inspector, by type | same | inside `lila.espacio` |
| Theme, language, density, Advanced | as today | unchanged |

```ts
type Dock = { size: number; open: boolean; groups: { panels: PanelId[]; active: number; flex: number }[] };
type Layout = { v: 1; docks: Record<'left' | 'right' | 'bottom', Dock> };
```

Read with a sanitiser, as `sanearPaneles` does today: unknown panels are dropped, missing ones go to their default dock, sizes are clamped, anything unreadable returns the default. **Nothing of the layout enters the `.lila`**: two people sharing a file do not share furniture.

## 4.3 From each dialog to its place

| Today | Becomes | Default place |
|---|---|---|
| Catalog, the list | Repository panel, and a list document per type | left; centre |
| Catalog, the form | Inspector, and the page of the object | right; centre |
| Tables, ten tabs | list document per type; Elements also as a panel | centre; bottom |
| Import from Excel | document with its steps, over the same component | centre |
| RACI matrix, role report | view; page of the role | centre |
| Read as text | facet Text of the process | centre |
| Process tree, Organization chart | views | centre |
| Risk register, heatmap, risk–control matrix | views; the first two side by side in Risks | centre |
| Attribute definitions | section of the list document of its type | centre |
| Maps list | Repository panel | left |
| Map node panel | Inspector | right |
| Compare | state of the process document in Results | centre |
| ⌘K | dialog, as today, with more in it | over |
| Settings, About, confirmations | dialogs, unchanged | over |
| Welcome (desktop) | Home when there is no file | centre |

For the engineer: each view is a component that calls `showModal()` on its own `<dialog>` when mounted and takes `onCerrar`. The change is the same nine times: move what is inside the dialog to a component without frame, keep the dialog as a thin wrapper for the classic interface, mount the inside in a document for Studio. “Go to” no longer closes anything.

## 4.4 Behaviour

**Inspector.** Name (editable in place), type and where it lives, then sections. An element: General, Simulation, Responsibilities, Systems, Documents, Risks, Controls; later KPI (#911), Attachments (#913). A risk: Inherent, Residual, Controls, General, Where used. Label column 92 px, value to its right, so labels line up from section to section. Edits apply on Enter or on leaving the field, are undone with ⌘Z, and announce themselves with an Undo. Rules:

- Duration takes a number directly; the distribution is constant unless changed (**new**: today one chooses the distribution first). Figures of the last run keep the name of their scenario and, after an edit, say they are out of date (**new**; not in the prototype).
- “Add…” is a text field that filters the catalog: type, Enter. Creating an object that does not exist is the last row of its list.
- Several elements selected: the fields they share, “Mixed” where values differ (**new**, may wait).
- A section remembers whether it is folded, by type of object.

**Diagram and table.** Selecting a shape selects its row and brings it into view, and the reverse. The diagram moves only if the element is out of sight. Clicking a row does not take the focus from the table, so the arrows keep walking.

**Problems.** Level, what is wrong, object, where, fix. The fix is one of: a field to fill (“Give it a role…”), an action (“Create the role”), or Assess, which puts the focus on the right field. Fixed rows leave the list. It joins what the engine already reports (validation, simulation gate, unresolved references) with the gaps of #910.

**Large diagrams.** A diagram that would need less than 65 % zoom to fit opens at its start at 85 %, with the overview in the corner; *Fit* still shows all of it.

**States**

| Component | Empty | Loading | Error |
|---|---|---|---|
| Home | four ways to start | processes appear as they are read, with a count | names the process that failed; the others stay open |
| List, table | one sentence and its two actions: New, Import | the header is there from the start; `DataTable` already draws only the rows in view | the message in place of the rows, with Retry |
| Filter without results | “No row matches the filter” and Clear | — | — |
| Inspector | “Nothing selected” and what to click | — | “rol-legacy” in the error colour, with *Create it* |
| Where used | “Nothing uses it. It can be deleted safely.” | — | — |
| Results | “No run yet” and Run | a 3 px bar under the document bar, Run says *Running…*, Esc cancels | the problems that stop the run, in Problems |

| | | |
|---|---|---|
| ![Empty](img/computer/state-empty.webp) | ![Loading](img/computer/state-loading.webp) | ![Error](img/computer/state-error.webp) |
| ![Long names, Spanish, 1280](img/computer/state-long-es.webp) | ![200 processes](img/computer/state-large.webp) | ![70 elements](img/computer/state-large-diagram.webp) |

**Long names.** One line with an ellipsis and the full name as tooltip in lists, tabs and tables; up to three lines in the inspector's title; three lines in a shape. Never a smaller text.

## 4.5 Visual system

Everything comes from the 45 theme tokens. No new token, no new font.

**Type** (normal density; Archivo, figures in JetBrains Mono)

| Size | Weight | Use |
|---|---|---|
| 11 | 400, 600 | group headings in lists, secondary text of a two-line row, keys, zoom |
| 12 | 400, 600 | tables, tabs, field labels, Repository panel |
| 13 | 400, 500 | fields, buttons, text |
| 15 | 600 | name of the selected object, headings of a page |
| 20 | 600 | title of a page |

Compact: 11/12/12/15/20. Comfortable: 12/13/14/15/20. Nothing under 11 px (today, 47 texts at 9).

**Space:** steps of 2, 4, 8, 16, 28. Padding of a panel 8; rows 24, 26, 32 by density; buttons and fields 26 (24 in a row). **Corners:** panels 0, controls 3 px. **Lines:** 1 px `border` between regions; no shadow except menus, dialogs and what is being dragged.

**Colour by role**

| Role | Token |
|---|---|
| Frame, tab strips, inside of fields | `bg.base` |
| Panels, documents, active tab | `bg.surface` |
| Hover and selection | `bg.hover`; selection adds a 1 px edge and a 3 px bar in the accent |
| Text, secondary text | `fg.primary`, `fg.muted` |
| Main action (one per window: Run) | `accent.primary` with `fg.onAccent` |
| Active layout, dock in use, drop target | accent |

**Derived colours (new).** A theme only guarantees readable text. Measured as they are, some tokens fall short in roles this design needs: warning text 3.9 : 1 in Tieso and 2.9 in Montana, and in Montana the accent against a panel is 1.0. Themes stay as they are; `applyTheme` would also write seven variables: `--ok`, `--warn`, `--err` (4.6 : 1 on a panel and on a selected row), `--edge`, `--dia-sel`, `--dia-flow` and `--field-line` (3.1 : 1). Each starts at its token and moves towards `fg.primary` only as far as needed, so a theme that passes does not change, and one made by the user is corrected too. The function is about ten lines in [`prototypes/src/core.js`](prototypes/src/core.js) (`applyTheme`).

**Contrast**, measured on the prototype with [`tools/check-craft.mjs`](tools/check-craft.mjs), after deriving:

| Pair | Needs | lila-light | lila-dark | papel | tieso | eva-01 | akira | montana |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| text on a panel | 4.5 | 17.7 | 15.2 | 16.6 | 14.6 | 14.4 | 15.4 | 12.4 |
| text on the frame | 4.5 | 16.6 | 16.8 | 14.8 | 13.1 | 15.7 | 16.4 | 10.8 |
| text on a selected row | 4.5 | 12.8 | 11.7 | 12.1 | 10.7 | 11.3 | 12.6 | 8.6 |
| secondary text on a panel | 4.5 | 8.3 | 8.8 | 6.2 | 7.0 | 6.9 | 7.6 | 8.6 |
| secondary text on the frame | 4.5 | 7.8 | 9.7 | 5.6 | 6.3 | 7.5 | 8.1 | 7.5 |
| secondary text on a selected row | 4.5 | 6.0 | 6.8 | 4.6 | 5.1 | 5.4 | 6.2 | 5.9 |
| main button | 4.5 | 6.4 | 6.6 | 4.7 | 9.8 | 13.4 | 5.0 | 11.4 |
| field boundary | 3 | 4.0 | 5.2 | 3.5 | 3.6 | 4.2 | 4.4 | 4.3 |
| field boundary, inside | 3 | 3.7 | 5.7 | 3.2 | 3.2 | 4.5 | 4.7 | 3.7 |
| focus ring | 3 | 17.7 | 15.2 | 16.6 | 14.6 | 14.4 | 15.4 | 12.4 |
| selected edge | 3 | 6.4 | 6.1 | 4.2 | 9.8 | 12.2 | 3.6 | 3.7 |
| selection on the diagram | 3 | 6.4 | 6.1 | 4.2 | 9.8 | 11.8 | 3.5 | 5.8 |
| flow on the diagram | 3 | 8.3 | 8.8 | 9.5 | 7.0 | 8.1 | 8.1 | 3.4 |
| diagram label | 4.5 | 17.7 | 15.2 | 16.6 | 14.6 | 13.9 | 15.0 | 10.8 |
| error text | 4.5 | 6.4 | 6.0 | 6.6 | 6.7 | 5.8 | 5.8 | 6.8 |
| warning text | 4.5 | 6.6 | 9.5 | 6.7 | 6.5 | 9.4 | 10.1 | 6.8 |
| success text | 4.5 | 6.6 | 9.5 | 6.4 | 6.6 | 10.3 | 10.4 | 6.9 |
| success on a selected row | 4.5 | 4.8 | 7.3 | 4.7 | 4.8 | 8.1 | 8.5 | 4.7 |
| warning on a selected row | 4.5 | 4.8 | 7.3 | 4.9 | 4.8 | 7.4 | 8.3 | 4.7 |
| risk band 1 | 4.5 | 15.7 | 13.4 | 14.6 | 12.9 | 12.2 | 12.8 | 14.3 |
| risk band 2 | 4.5 | 12.4 | 10.4 | 11.6 | 10.2 | 9.9 | 10.1 | 11.4 |
| risk band 4 | 4.5 | 7.9 | 6.4 | 7.4 | 6.5 | 6.4 | 6.1 | 7.2 |
| risk band 5 | 4.5 | 6.3 | 5.0 | 5.9 | 5.2 | 5.1 | 4.7 | 5.8 |

The same script found no control under 24 × 24 px (inline links excepted, as WCAG 2.5.8 allows), none without a name, and no text under 11 px, on eight screens.

| Papel | Tieso | Eva-01 | Akira | Montana |
|---|---|---|---|---|
| ![](img/computer/theme-papel.webp) | ![](img/computer/theme-tieso.webp) | ![](img/computer/theme-eva-01.webp) | ![](img/computer/theme-akira.webp) | ![](img/computer/theme-montana.webp) |

**Component states**

| | Rest | Hover | Focus | Pressed / on | Disabled |
|---|---|---|---|---|---|
| Button | 1 px `--field-line` | `bg.hover` | 2 px `fg.primary`, 1 px away | `bg.elevated` / inverted | `fg.disabled`, `border` |
| Field | 1 px `--field-line` on `bg.base` | same | same ring | — | as plain text |
| Row | line below | 55 % `bg.hover` | ring inside | selection | — |
| Tab | `fg.muted` | `fg.primary` | ring inside | `bg.surface`, 600 | — |
| Link | thin underline | thicker | ring | — | — |

State is never colour alone: selection has a bar, problems have a word, change has a sign and “better” or “worse”, risk levels have number and name.

**Motion.** Only what explains a change: folding arrow 120 ms, progress of a run. Docking, resizing and changing layout are immediate. `prefers-reduced-motion` removes both.

**200 % zoom** (1440 × 900 screen):

![200 % zoom](img/computer/zoom-200.webp)

## 4.6 Keyboard

Added to the map in `atajos.ts`; everything not listed stays.

| Keys (macOS / others) | Does | Against today |
|---|---|---|
| F6 / ⇧F6 | next / previous region: layouts, each group, each document half | **changes**: today to the modes and to the panel |
| ⌘1…⌘6 | the six layouts (desktop only, like the modes today) | ⌘1–⌘3 the same three; ⌘4–⌘6 new |
| ⌘[ ⌘] / Alt+← Alt+→ | Back, Forward | new; the browser's own keys |
| ⌘K | search; Enter goes, ⌘↩ opens the page | wider |
| ⌘J | bottom dock | same |
| ⇧⌘L, ⇧⌘P | left, right dock | same |
| ⌥⇧F / Alt+Shift+F | fill the window with the panel in use; Esc returns | new |
| N, P on the diagram | next, previous element along the flow | new. While modelling the arrows move the shape, as bpmn-js does; in the other layouts the arrows walk the flow, up and down between branches |
| ↑ ↓ Home End, Enter in a table | walk the rows, open | rows select while walking |
| arrows on a separator | resize | new |
| F1 | Help panel | new; not in the prototype |

Focus: a redraw keeps it; closing a panel gives it to its neighbour; a dialog returns it. The group in use has a 2 px accent line on top. Live regions announce the result of an edit, a move or a run.

## 4.7 What exists, what is planned, what is new

| | |
|---|---|
| **Existing**, rearranged | the diagram and its tools, properties, documentation, catalog and its form, uses, element tables, RACI, tree, organization, risk views, text, maps, the six steps, results, comparison, exports, themes, densities, detached windows |
| **Planned**, marked on screen | card of a process or object and gaps (#910), indicators (#911), files on a document (#913), versions (#918) |
| **New** | docking, six layouts and their memory; tabs and addresses for objects and views; Back and Forward over everything; references as links with a trail; search over the repository; one list of problems with its fix in the row; Home; Help panel; object pages; diagram beside a table; duration without choosing a distribution; derived colours |

On screen only planned content and two new blocks carry a mark; marking the frame itself would hide it.

## 4.8 Building it on the code there is

- **No UI framework and no docking library.** The dock is a CSS grid with three variables and a reducer over the `Layout` above. In the prototype, docking, resizing and memory take about 90 lines without types or tests.
- **A second mode.** Settings → Appearance → Interface: *Classic* or *Studio*; the File menu of Studio has “Back to the classic interface”. The change applies without reloading and touches neither the document nor the undo stack.
- `App.tsx` (4,702 lines) holds the state that both interfaces need. The first task is to take the shell, the arrangement, out of it, leaving state and handlers. This is the main risk of the project.
- **The modeler must never be unmounted** when a layout changes or its dock moves: bpmn-js would lose its undo stack and selection. The centre is a stable node; panels move around it.
- With 200 processes, only the visible document is mounted; the others keep their view state.

| Piece | Depends on | Can be built in parallel after |
|---|---|---|
| 1. Shell out of `App.tsx`, `lila.interfaz` | — | — |
| 2. Dock: reducer, sanitiser, separators, drag, menu | 1 | 1 |
| 3. Documents: tabs, addresses, history | 1 | 1 |
| 4. Selection as a type `{ kind, id }` with its trail | 1 | 1 |
| 5. Nine views without their dialog | none; the classic wrapper stays | now |
| 6. Inspector for elements and objects | 4 | 4 |
| 7. Repository panel; search over the repository | 3, 4 | 3, 4 |
| 8. Problems | 4 | 4 |
| 9. Derived colours, type scale, states | none; only under Studio | now |

**Contracts between them:** `PanelId` and `Layout` (4.2), the document address (2.2), `Selection = { kind: 'element'; process: string; id: string } | { kind: ObjectType | 'process' | 'map'; id: string } | null`, and one function, `go(target, { open, page })`, that every link, row, pin and search result calls.
