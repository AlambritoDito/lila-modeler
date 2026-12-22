# 4. Computer: A · Studio in detail

Prototype: [a-studio.html](prototypes/a-studio.html). What it implements for real: docking by drag and by menu, resizing by pointer and keyboard, layouts and their memory, one selection, links and trail, one undo over several processes, search, problems with their fix, replay, progress and Cancel, help, all states, seven themes, two languages. What it fakes: the file, the simulation (sample figures, an invented replay) and the drawing (an SVG, not bpmn-js). [`tools/check-studio.mjs`](tools/check-studio.mjs) exercises sections 4.2–4.4 on it and is a ready list of acceptance tests.

## 4.1 Key screens

| | |
|---|---|
| ![Model, light](img/computer/model-light-1440.webp) **Model**, 1440 | ![Model, dark](img/computer/model-dark-1440.webp) **Model**, dark |
| ![Diagram and table](img/computer/model-beside-1920.webp) **Diagram and table side by side**, one selection, 1920 | ![1280](img/computer/model-1280.webp) The same with the table docked below, 1280 × 720 |
| ![Simulate](img/computer/simulate-dark.webp) **Simulate**: the six steps | ![Compare](img/computer/results-compare-dark.webp) **Results**, comparing: both diagrams move together |
| ![Replay](img/computer/results-replay.webp) **Results**: heat map, tokens and the time bar | ![Full results](img/computer/results-full-dark.webp) **Full results** as a document |
| ![Repository](img/computer/repository-light.webp) **Repository**: home, uses of the selected role | ![Object page](img/computer/object-page-dark.webp) **Page of an object** |
| ![Risks](img/computer/risks-light.webp) **Risks**: register and heatmap, one selection | ![Problems](img/computer/risks-dark.webp) **Problems** with the fix in the row |
| ![Read](img/computer/read-es.webp) **Read**, Spanish | ![Search](img/computer/search.webp) **Search** |

**The other views**

| | |
|---|---|
| ![Map](img/computer/view-map.webp) Map | ![Map of 200 processes](img/computer/view-map-200.webp) Map, 200 processes |
| ![Organization chart](img/computer/view-org.webp) Organization chart | ![Long names, Spanish](img/computer/view-org-long-es-dark.webp) The same, long names, Spanish, dark |
| ![RACI](img/computer/view-raci-200-dark.webp) RACI, 200 processes | ![Process tree](img/computer/view-tree-es-dark.webp) Process tree |
| ![Heatmap](img/computer/view-heatmap-200.webp) Register and heatmap, 200 processes | ![Risk–control matrix](img/computer/view-matrix.webp) Risk–control matrix |
| ![Card](img/computer/view-card.webp) Card | ![Text](img/computer/view-text-long-dark.webp) Text, long names |
| ![Position](img/computer/page-position-dark.webp) Page of a position | ![File menu](img/computer/file-menu.webp) File menu |

**The inspector by kind of selection**

| Task | Gateway | Lane | Process | Several | Position | Risk scale |
|---|---|---|---|---|---|---|
| ![](img/computer/inspector-task.webp) | ![](img/computer/inspector-gateway-es.webp) | ![](img/computer/inspector-lane.webp) | ![](img/computer/inspector-process.webp) | ![](img/computer/inspector-several.webp) | ![](img/computer/inspector-position-dark.webp) | ![](img/computer/inspector-scale-dark.webp) |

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
- **The bpmn.io mark** is on every diagram: both halves, comparison, results, every size. It stays bottom right with 9 px of margin and its own ground, 65 × 33 px in all, above everything on the canvas, and links to bpmn.io. **Nothing may cover it**: zoom stands to its left, the overview at the other corner, the replay in a strip outside the canvas, and a drawer moves it aside. Its licence asks for this. It is not hidden, recoloured beyond its own ink, or shrunk. Process maps are drawn with diagram-js by our own renderer and carry no mark, today or here.
- **What gives way when there is no room.** The diagram keeps at least 400 px of width. In this order, computed and never remembered, so a wider window brings all of it back:
  1. centre under 400: the left dock becomes its rail; with less still, the right one too;
  2. opening a panel from a rail then draws it as a drawer **over** the diagram; Esc, or choosing an element from it, closes it;
  3. window under 1100 px: the six layouts become one menu; under 820, search is a button;
  4. window under 480 px tall: the bottom dock is a drawer too, and the status bar and the overview go. Problems keeps its count in its tab.

  At 200 % on a 1440 × 900 screen the diagram has 401 × 320 px; on 1280 × 720, 578 × 230 (it was 353 × 153).

### Panels

| Panel | Contents today | Default dock | Open in |
|---|---|---|---|
| Repository | process tabs + Catalog list + File menu views; **new** as one tree | left | Model, Repository, Read |
| Shapes | `Paleta` | left, below | Model |
| Inspector | `PropertiesPanel` (three tabs) + object form of `CatalogPanel` | right | all but Read |
| Scenario | `ScenarioPanel`, `Paso*` | left | Simulate |
| Summary | `PanelResumen` | right, above | Results |
| Results | `ResultsView`, `DockSimular`: tabs Activities, Full results, Run log, Warnings; CSV, XLSX | bottom | Results |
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

The types are in [4.8](#48-building-it-on-the-code-there-is). Read with a sanitiser, as `sanearPaneles` does today: unknown panels are dropped, missing ones go to their default dock, sizes are clamped, a dock keeps two groups at most, a layout that is not one is replaced by its default, and anything unreadable returns all the defaults. The prototype does it (`sane()` in `studio.js`) and its check feeds it nine damaged values, `{"model":{}}` and an unknown panel among them: the window always opens. **Nothing of the layout enters the `.lila`**: two people sharing a file do not share furniture.

## 4.3 From each dialog to its place

The views that are dialogs today. The complete list, command by command and field by field, is [part 7](07-coverage.md).

| Today | Becomes | Default place |
|---|---|---|
| Catalog, the list | Repository panel, and a list document per type | left; centre |
| Catalog, the form | Inspector, and the page of the object | right; centre |
| Tables, ten tabs | list document per type; Elements also as a panel | centre; bottom |
| Import from Excel | document with its steps, over the same component | centre |
| RACI matrix, role report | view; page of the role | centre |
| Read as text | facet Text of the process | centre |
| Process card | facet Card of the process, with the same sections and its export | centre |
| Process tree, Organization chart | views | centre |
| Risk register, heatmap, risk–control matrix | views; the first two side by side in Risks | centre |
| Attribute definitions | section of the list document of its type | centre |
| Maps list | Repository panel | left |
| Map node panel | Inspector | right |
| Compare | state of the process document in Results: two halves, Swap, one replay for both | centre |
| Results in its own window | the Results panel, with its four tabs; diagram and replay stay in the main window | own window |
| Full results | tab of the Results panel, and a document (`#/results/<slug>`) | bottom; centre |
| ⌘K | dialog, as today, with more in it | over |
| Settings, About, confirmations | dialogs, unchanged | over |
| Welcome (desktop) | Home when there is no file | centre |

For the engineer: each view is a component that calls `showModal()` on its own `<dialog>` when mounted and takes `onCerrar`. The change is the same eleven times (nine views, the process card and, since #1010, the card of an object; the cards already take explicit props and read nothing of the app): move what is inside the dialog to a component without frame, keep the dialog as a thin wrapper for the classic interface, mount the inside in a document for Studio. “Go to” no longer closes anything.

## 4.4 Behaviour

**Inspector.** Name (editable in place), type and where it lives, then sections. An element: General, Simulation, Responsibilities, Systems, Documents, Risks, Controls, Inputs, Outputs, KPI, Appearance, Attributes. All of them exist today; #911 turns the indicator into a catalog object with its form (its type is already in the engine), and #913 adds Attachments. Gateway, flow, start event, call activity, lane, process, several elements and each of the ten catalog types have their own list ([7.3](07-coverage.md#73-inspector-field-by-field)). A risk: Inherent, Residual, Controls, General, Where used. Label column 92 px, value to its right, so labels line up from section to section. Edits apply on Enter or on leaving the field, are undone with ⌘Z, and announce themselves with an Undo. Rules:

- Duration takes a number directly; the distribution is constant unless changed (**new**: today one chooses the distribution first). Figures of the last run keep the name of their scenario and, after an edit, say they are out of date (**new**; not in the prototype).
- “Add…” is a text field that filters the catalog: type, Enter. A name that is not in it is **not** ignored: the text stays, says “No role is called ‘Archivist’” and offers *Create it*. The same in Problems.
- Several elements selected: the fields they share, “Mixed” where values differ (**new**, may wait).
- A section remembers whether it is folded, by type of object.

**Results.** Running opens the layout Results on the same diagram.

- **While it runs**, Run is replaced in its place by “Replication 12 of 30 · 40 %” with a bar and **Cancel** (Esc). Everything else keeps working, and what cancels a run today still does. A cancelled run leaves the previous results as they were.
- **Document bar:** two independent switches, **Heat map** and **Tokens** (`aria-pressed`), then Compare with… and, when comparing, **Swap**. Full results is one more document.
- **Replay strip**, under the diagram and outside it, there while either switch is on: back to start, play or pause (Space), position (arrows move it), clock, speed 1×, 10×, 60×, 600× or Instant, resources busy of capacity, legend of the heat map. With only Heat map on it keeps the legend and leaves the controls. It says “replication 1 of 30”, and says so instead of the controls when the run has no log.
- **Results panel:** **Activities, Full results, Run log, Warnings** with its count, then CSV and XLSX of what the workbook has today. Full results holds the charts (histogram, percentiles, utilization, cases), then process, activities, flows, resources. A row selects its activity on the diagram.
- **Comparing:** the reference on the left with its waits, the other on the right with the change of each activity; one position and one zoom for both; the strip gains a choice of which side its figures are of; Summary, Activities and Full results show both and the change, with sign and “better” or “worse” in words for a reader. A side that is being simulated, failed or was cancelled says it in its half, with Retry.
- **In its own window:** the Results panel leaves with its four tabs; selecting a row there selects in the main window, where diagram and replay stay.

| | |
|---|---|
| ![Running](img/computer/results-running.webp) A run in progress | ![Comparing, 1280](img/computer/results-compare-1280.webp) Comparing with the replay, 1280 × 720 |

**Typing on the shape.** Appending, inserting from Shapes, F2 and a double click put the cursor in the shape, as today. Enter accepts, Esc leaves the name it had. The pad stands in the gap above the shape, so it never covers the next one.

**Diagram and table.** Selecting a shape selects its row and brings it into view, and the reverse. The diagram moves only if the element is out of sight. Clicking a row does not take the focus from the table, so the arrows keep walking.

**Problems.** Level, what is wrong, object, where, fix. ![A name that does not exist](img/computer/unknown-name.webp)

The fix is one of: a field to fill (“Give it a role…”), an action (“Create the role”), or Assess, which puts the focus on the right field. Fixed rows leave the list. It joins what the engine already reports (validation, simulation gate, unresolved references) with the gaps of #910.

**Large diagrams.** A diagram that would need less than 65 % zoom to fit opens at its start at 85 %, with the overview in the corner; *Fit* still shows all of it.

**States**

| Component | Empty | Loading | Error |
|---|---|---|---|
| Home | four ways to start | processes appear as they are read, with a count | names the process that failed; the others stay open |
| List, table | one sentence and its two actions: New, Import | the header is there from the start; `DataTable` already draws only the rows in view | the message in place of the rows, with Retry |
| Filter without results | “No row matches the filter” and Clear | — | — |
| Inspector | “Nothing selected” and what to click | — | “rol-legacy” in the error colour, with *Create it* |
| Where used | “Nothing uses it. It can be deleted safely.” | — | — |
| Process | — | “Reading…” with its name | in its own tab: what could not be read and where, Read it again, Show the text; marked in the Repository panel and in Problems. The others stay open |
| Results | “No run yet” and Run | progress and Cancel in place of Run | the problems that stop the run, in Problems |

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

The same script goes over 49 screens, 38 of them secondary views, most with long names in Spanish or with 200 processes. It found no control under 24 × 24 px (inline links excepted, as WCAG 2.5.8 allows), none without a name, no text of the interface under 11 px, and no page wider than its window.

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

**200 % zoom**

| 1440 × 900 screen | 1280 × 720 screen | The same with the inspector open |
|---|---|---|
| ![](img/computer/zoom-200.webp) | ![](img/computer/zoom-200-1280.webp) | ![](img/computer/zoom-200-panel.webp) |

**A table that does not fit** says so: a shade at its edge and a button in the header, “4 more columns”, which takes you there. The first column stays in place.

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
| Tab | one stop per tree, list, table, tab strip and tool group. The Model screen has 32 (it had 179) | today every row is a stop |
| ↑ ↓ Home End, Enter in a table | walk the rows, open; → enters the links and fields of the row, ← returns | rows select while walking |
| ↑ ↓ Home End ← → in a tree | walk; fold and unfold | same as a system tree |
| ⌘Z, ⇧⌘Z | undo, redo in the whole project, without leaving the place; a held key stops before a change in another process | wider; inside a text field they are the field's |
| Space on the diagram, in Results | play, pause | same |
| F2, ⌫ on the diagram | type the name on the shape; delete | same |
| arrows on a separator | resize | new |
| F1 | Help panel | new; not in the prototype |

**Stops of the inspector.** Its headers are one stop: ↑ ↓ walk them, → ← unfold and fold. Each field is one. A list of references (systems, risks, roles…) is one, with its Add: ↑ ↓ walk it, Enter follows the link, ⌫ removes. The bar of the inspector (trail, open the page, “…”) is one. That makes about 20 for a task with everything unfolded, and 30 at most.

Focus: a redraw keeps it; closing a panel gives it to its neighbour; a dialog returns it; after an undo it stays on the same control or, if that is gone, goes to what the undo selected. It is never left on the body of the page. The group in use has a 2 px accent line on top. Live regions announce the result of an edit, a move or a run.

## 4.7 What exists, what is planned, what is new

| | |
|---|---|
| **Existing**, rearranged | the diagram and its tools, properties, documentation (KPIs, inputs and outputs included), nine catalog types and their form, the tenth (`kpi`) to read, the process card and the card of an object with their exports (the second since #1010), uses, element tables, RACI, tree, organization, risk views, text, maps, the six steps, results with heat map, tokens, replay, charts and four tables, progress and Cancel, comparison with Swap and with every simulated scenario, exports, themes, densities, detached windows |
| **In the engine**, CLI and MCP, without a screen | summary of the repository with its gaps and its export (#910, #930) |
| **Planned**, marked on screen | form, values and status of indicators (#911), files on a document (#913), versions (#918), suppliers and customers of a process and what follows from them (#912, ADR-039) |
| **New** | docking, six layouts and their memory; tabs and addresses for objects and views; Back and Forward over everything; references as links with a trail; search over the repository; one list of problems with its fix in the row; one undo across processes; editing a process that is not on the canvas; Home; Help panel; object pages; diagram beside a table; duration without choosing a distribution; derived colours |

On screen only planned content and two new blocks carry a mark; marking the frame itself would hide it.

## 4.8 Building it on the code there is

- **No UI framework and no docking library.** The dock is a CSS grid with three variables and a reducer over the `Layout` below. In the prototype, docking, resizing and memory take about 100 lines without types or tests.
- **A second mode.** Settings → Appearance → Interface: *Classic* or *Studio*; the File menu of Studio has “Go to the classic interface”. The change applies without reloading.
- `App.tsx` (4,745 lines, some 160 hooks) holds the state both interfaces need and the arrangement of one of them. Separating the two is phase 1 and the main risk of the project.

### Several open processes

Today there is one modeler. Opening another process creates a new one and destroys the old, with its undo. **Studio fixes this:**

| Question | Decision |
|---|---|
| What is alive | **One bpmn-js modeler per open process**, plus those that are closed but still have entries in the history. The rest is not mounted |
| Where it lives | In a registry above both shells. A document that shows a process attaches its modeler (`attachTo`, as `Modeler.tsx` does today when it changes diagram) and detaches it when hidden. Changing tab, half, dock or layout never destroys it |
| Hidden ones | detached, without overlays or replay; on showing, `canvas.resized()` and its own zoom and scroll |
| Limit | 12 modelers (about 11 MB of memory with 155 elements each), canvases of maps included. To make room, in this order: a hidden one that no entry names; the **oldest** entries, if forgetting them frees one; the **furthest to redo**, if that frees one; all the redo and then the oldest. What is on screen, what Classic left waiting and the change being undone are never touched, even if that passes the limit by a few. A tab whose modeler went is still a tab: showing it imports the process again |
| What a diagram holds | **what its current modeler holds**, while it has one. Save, the recovery copy, exports, runs, views and the “before” of an entry read it from there, exported once per version. Before a modeler is destroyed, for any reason, **or stops being the current one because its diagram is left**, its diagram is exported to the text of its file; it goes only when that has finished and nothing changed meanwhile. If the export would lose something, it stays, even over the limit, until the person answers the question of today. Accepting the loss is a change only when the text takes the place of the modeler, because it goes or is set aside: then the file takes a new version, and the entries that no longer meet the rule leave with the notice. On Save, an export or the recovery copy it is not: the modeler and its version stay as they are, as today. The export for the recovery copy, 5 s after a change as today, also updates the text of the file, so that a modeler that fails loses seconds and not the session |
| Two halves | two different processes, both editable; or one process and any view of it. **The same diagram never twice**: a modeler has one place. Its Card, Text or Elements can stand beside it |
| Comparing | two read-only viewers (`NavigatedViewer`, as `MapasComparados` today); the modeler waits, detached |
| Map | the same as a diagram: one canvas per open map, with its own `commandStack` (`MapCanvas` has it today), in the same registry. Below, “modeler” means either |

### Undo: one history for the project

In Studio there is one line of changes, in the order made, for diagrams, maps, catalog and scenarios. Undo and Redo name what they take back. It replaces “Undo last catalog change”.

- *Why not one per process:* deleting a role rewrites several processes. With separate stacks, undoing one of them could leave the catalog and the diagrams saying different things; today's app refuses that case with a notice. In a single order it cannot happen.
- A change that touches several places is **one** entry; its parts are undone in reverse. A new change discards what could be redone.
- Saving does not empty it. “Unsaved” is **not** read from the history: it is the one computation of today (`dirty` in `App.tsx`), shared by both interfaces, with all it counts: models, scenarios, runs, catalog, maps, measurements and a value being typed. As in Classic, undoing a change to a diagram back to what was saved still says “Unsaved”: it may ask once too often, it never shows work as saved when it is not. For that, whatever Studio can change and Classic cannot is added to it in the same PR: which scenarios there are, the name of the only process, the name of the project, its limits. In Classic the answer does not change, except in what it gets wrong today with one process left, which is a defect with its own issue (#1033). Opening another file empties the history; so do Reload after a change on disk and restoring a recovered copy. “Keep mine” does not.
- **One at a time.** Writes, undo and redo wait in one line, in the order they were asked for, because some have to import or export first. Crossing, saving and opening another file wait for that line, so Classic never finds a change half done.
- **A value being typed is never dropped by moving.** Crossing, changing tab, layout or selection, closing a panel, saving, and Undo or Redo from their buttons first write it, as leaving the field does, and it enters as one more change. If it is not valid, the move does not happen and the field says why. Only Esc drops it. A name in “Add…” that is not in the catalog is a value that is not valid; the text of a search or a filter is not a value. A shape being dragged goes back to its place, as with Esc.
- Runs are not in it. Undoing marks results as out of date, as editing does. Files attached to a document are not copied into it: the entry holds the object, and the file waits where #913 keeps removed files.
- The keys ⌘Z and ⇧⌘Z are taken from bpmn-js and given to the window.
- In Classic, Undo and Redo act only on the diagram or map on screen, and “Undo last catalog change” stays a separate command, whether or not Studio was used. Neither opens another process. Changes made in Studio are never lost by crossing: those Classic cannot undo stay in the history for the return to Studio. If something undone in Classic makes an entry impossible to undo exactly, that entry leaves the history with those beyond it, and Studio says so.

**It stays where the person is.** After an undo or a redo:

1. What changed is selected where it can already be seen, in this order: the half in use, the other half, a panel. A view that contains it scrolls to it. Nothing opens or closes. With the RACI matrix open, undoing a role given in Archive selects its cell and the matrix stays.
2. Only when no open view or panel shows it does its document open, in the half in use. Back returns.
3. The message names the change and the process, and offers the way back: “Undone: give File documents a role, in Archive. **Redo**”.
4. Focus follows the rule of [4.6](#46-keyboard).
5. A held key undoes one entry after another **in the same process**. When the next one is in another process, or in the catalog, it stops and says so: “Next: 2 changes in Billing. Press ⌘Z again”. Releasing and pressing continues.

**What an entry keeps.** Every place is a file of the project: a diagram, a scenario, a catalog object, a map, the manifest. Each one has a **version**, a number that changes with every change and comes back with every undo.

| Part of an entry | Keeps | Undone by |
|---|---|---|
| One command on a canvas | its two versions and **which modeler** has the command. Two modelers of one process can be at the same version; only that one is asked | `undo()` in that modeler. If it is not the one shown, it takes its place first |
| A change made in place on a live diagram or map, outside its `commandStack`: the references a catalog change rewrites, the name or description of a map | what changed and how to put it back, and which modeler | the same in-place change of today (`referencias`), in reverse. The commands before and after it stay in the `commandStack` |
| Any other change | the text of the file before and after, `null` when there was none | putting back the earlier text |

- Only the files that changed are kept, and equal texts are held once: the text after one change is the text before the next.
- **The rule that makes it exact:** a part is undone only when its file, and the modeler it names, are at the version the part left them at, and redone only when they are at the version it started from. One version is always one content. In Studio that is always so, because nothing else writes. Text is not compared: after undoing on the canvas bpmn-js can write the same model in another order (`flowNodeRef`).
- A text part never imports into, or destroys, a modeler that an entry names. It leaves it aside at its version, and when the file returns to that version that modeler is shown again; only when there is none is the text imported. This holds in both directions, and for deleting a process and undoing its creation, where the text is `null` and the tab closes.
- **Revisions are not content.** The text an entry keeps of the manifest, a map or an object is compared and put back without its revision. An undo or a redo raises the revision, as any change does, and for a scenario also those of every scenario that inherits from it (`nextScenarioRevisions`), when it is put back, removed or returned; none ever goes back, and a file that returns, **or a new one with a name used before**, takes a number above any it had. Saving changes revisions, not versions. Of the manifest the history holds only the name of the project, its limits, and which processes there are, their order, ids, slugs and names. The step to version 3 is never undone, as today, and is not a change of version of the manifest. The ids it gives are not content either: **a process keeps the id it was given for as long as the project is open. Reading the project again, or opening another, starts from the ids of what is read**, also when the text put back is from before it, and when it goes and returns. One deleted before that step and returned after it gets its id on returning.
- **Runs are not undone, but they are not lost either.** Those of a process or a scenario that goes, by deleting it or by undoing its creation, wait with the entry and return with it, marked as out of date. They count in its size.
- **Three things that other work has to respect.** #913 never purges a file that an entry names, to undo or to redo. Deleting an indicator with its measurements (#911) is one entry. An import from Excel is one entry, whatever number of types it writes.

**One value, one owner.** Where the same thing is held twice, this one is right and the other follows it:

| Value | Held in | Which one wins |
|---|---|---|
| A diagram | its current modeler, the text of its file, modelers set aside, the recovery copy, the disk | the current modeler; without one, the text. One set aside is never read, only shown again at its version. The disk and the recovery copy, only once the project is read again from them |
| A map | the document, its canvas | the document: the canvas hands over every change as it is made, and is drawn again when its boxes change from outside |
| A value being typed | the field, the project | the project, until it is written; then the field, over whatever is there. Another place that shows the same value shows the one in the project |
| Version and revision | the history, the file | the version says whether an entry is exact; the revision, whether a run is up to date and what is unsaved. Neither is worked out from the other |
| A run | the project, an entry | it is in one of them, never in both |
| The id of a process | the project, the texts of the entries, what was given since the project was read | what was given since the project was read |
| The catalog of before | the history, “Undo last catalog change” | the history; what it moves empties the other |
| The current process | the half in use, the address, the screen of Classic | in each interface its own; crossing hands it over once |
| The selection | `Selection`, each canvas, each table | `Selection`. A canvas or a table changes it only on a gesture of the person; one that is shown, drawn again or undone out of sight takes it |
| Zoom, scroll, order, filter | the view, what is stored | the view while it is mounted; it is stored on leaving |
| The layout | the window, `lila.espacio` | the window; what is stored is read on starting. With two windows, the last one that wrote stays |
| Lists worked out from the project (uses, problems, search, matrices) and the two viewers of a comparison | themselves, the project | the project. They keep the versions they were made from and are made again when those change. A fix is checked when it is written, not when the row was drawn |

**When a diagram has both kinds.** A catalog change rewrites Archive, closed, as text. Archive is opened and edited; then both are undone. The second undo needs the text from before the change, which the modeler never had. It is **not** imported into the same modeler, because that empties its `commandStack` and leaves the first redo with nothing to call. Instead:

1. That modeler, already back at the version it was opened at, is **set aside** with its commands to redo.
2. Another one imports the earlier text and takes its place, zoom and scroll.
3. Redoing the catalog change brings the first modeler back; redoing the edit calls its `redo()`. A new change discards the redo, and the modeler goes if no other entry names it.

The one set aside counts among the 12. [`check-history.mjs`](tools/check-history.mjs) runs this sequence on bpmn-js: set aside, the redo is exact; imported again, there is nothing to redo. [`history-model.mjs`](tools/history-model.mjs) is all of these rules as a small program, tried with random sequences; it is where `studio/historia/` starts.

**Limits, and what the person is told**

| Limit | Why |
|---|---|
| 100 entries | what a person can go back through |
| **256 MB of text**, counted at 2 bytes per character, waiting runs included | the 200 synthetic diagrams are 12.7 MB of characters. A change that rewrites them all costs 25 MB in the count, and the first one twice that. Measured with 100 of them: 9 stay, 123 MB of memory (244 MB with letters outside Latin). A change to one object costs a few KB and to one closed process about 250 KB, so the 100 come first |
| 12 modelers | above |

| An entry leaves when | What is said |
|---|---|
| one of the limits is passed: the **oldest**, never one in the middle | at the end of the history the button is disabled with “Lila keeps the last 100 changes” or “Earlier changes took too much memory to keep”. If one change pushes out others by its size, its message says so at once: “Deleted Auditor in 140 processes. 12 earlier changes can no longer be undone” |
| room is needed for a modeler, or for runs that start to wait, and forgetting older entries is not enough: the **furthest to redo** | in the message of what caused it: “3 changes can no longer be redone: too many diagrams are open” or “… there is no memory to keep them”. At the end, the disabled Redo gives the same reason |
| the project is read again: a change on disk with nothing unsaved, Reload, or a recovered copy | once, in the notice of the reading: “The file changed outside Lila and was read again. 12 changes can no longer be undone” |
| a modeler fails in the middle of a command. The command is taken back in it and its diagram exported: if that works, it is opened again at its last version, and every entry that names that modeler goes, with those beyond. If not, it is opened from the last text exported, as a **new** version, and every entry that touches that file goes, with those beyond | “Archive had to be opened again. 3 changes can no longer be undone”. In the second case also: “What was done in Archive in the last seconds was lost” |
| one change alone passes 256 MB | that one stays, by itself: Classic too keeps the whole project before the last catalog change |
| a new change is made after undoing | nothing, as in every program: Redo is disabled |
| something undone in Classic leaves it impossible to undo exactly | on returning to Studio, once: “Edit File documents was undone in Classic. It and the 40 changes before it can no longer be undone; they stay in the project”. For those that were to be redone: “… and the 3 changes after it can no longer be redone” |

**In Classic.** Its commands call what they call today, and never wait for the history.

- **Until Studio is used for the first time in a session there is no history**: nothing listens, nothing is kept, there is one modeler, and “Undo last catalog change” keeps what it keeps today. The history starts empty on the first visit, and its disabled button says “Lila keeps changes from the moment you open Studio”. What was done before is undone in Classic, as always.
- After that visit the history listens, so that the return works. Listening is synchronous and comes after the command. If it fails, the history is emptied and Studio says so; the command of Classic is already done.
- ⌘Z on the canvas takes back the last command of that diagram or map, whatever was done after it elsewhere. A catalog change is not one of those commands: ⌘Z passes over it, as today. If the command is the whole of the last entry, the position moves back. In any other case the diagram takes a **new** version, never the earlier one, and every entry, to undo or to redo, that no longer meets the rule of versions leaves, **and with it every entry beyond it**, with the notice. Those beyond can have their own files right and still be wrong: a process is created, a role is linked to it, and the entry of the role leaves; undoing the creation would leave the role linked to nothing. Redo in Classic enters as a new change.
- “Undo last catalog change” enters as a new change with its texts, so Studio can undo it too. Undoing or redoing in Studio a change that touches the catalog or the list of processes leaves that command with nothing to undo, as using it does: what it holds is the whole catalog of before, and it would put back something else.
- Opening another process, or the next one when the one on screen is deleted, still starts with an empty ⌘Z, as today, on a new modeler. The one an entry names is set aside, and returns when its diagram is again at its version. One that no entry names is destroyed, as today.
- **A visit to Studio is not leaving the canvas.** The diagram and the map that Classic had on screen wait whole, with their `commandStack`, and nothing takes their place for lack of room. Coming back to them, ⌘Z goes on where it was, for a map too. Coming back to another diagram or map is changing to it, as in Classic. A change made in Studio that redraws the map (a process deleted, whose boxes lose their link) starts its ⌘Z again, as today.

### Writing to a process that is not on the canvas

T8 needs it, and today's table answers “Open Archive to edit it”.

1. The registry gives the modeler of that process. If there is none it creates it hidden, outside the window, as `crearCandidato()` does today, and imports it (the row shows it is working after 200 ms).
2. The change goes through the same canvas commands as if the process were in front. There is **one way to write**, so names, references and lanes follow the same rules.
3. The process is marked as changed, its run becomes out of date, the entry enters the history, and the live region says “Auditor is now responsible for File documents, in Archive. Undo”.
4. Changes to the catalog that rewrite many processes keep the path they have (`cambiarCatalogoEnProcesos`): in place, outside the `commandStack`, on the current modeler of each process: in Studio those of the open ones, in Classic only the one of the diagram on screen. One set aside is never changed. For the rest, the text before and after, without opening 200 modelers. If one of these is opened later and the change undone, its modeler is set aside ([above](#undo-one-history-for-the-project)).

**When it cannot be done**, nothing is written, what was typed stays, and the row says why:

| Case | Message | Way out |
|---|---|---|
| the process cannot be read | “Archive could not be read” | Open it |
| the element no longer exists | “File documents is no longer in Archive” | the row leaves on Refresh |
| saving, exporting or opening (`ioLock`) | “Lila is saving” | the write waits, up to 5 s, then says so |
| the file is open only for reading | “This copy cannot be changed” | Save as |
| part of a paste of several rows | the good rows are written as one entry; the others are listed | as today |

### Types

The file `studio/contracts.ts`, types and one constant, is the first thing merged; `keyOf` and `refOf` are in `studio/refs.ts`. Everyone works against it; only its owner changes it.

```ts
import type { ElementEdit } from '@lila-modeler/engine/bpmn';
import type {
  CATALOG_TYPES, CatalogBatchResult, CatalogEditsResult, CatalogOperationResult, ProjectDocument,
} from '@lila-modeler/engine/project';
import type { ReferenceChanges } from '../catalogDelete';
import type { MapCanvasHandle } from '../mapa/MapCanvas';
import type { ScenarioPanelProps } from '../ScenarioPanel';

export type ObjectType = (typeof CATALOG_TYPES)[number];
// 'role' | 'unit' | 'system' | 'document' | 'position' | 'person' | 'risk-scale' | 'risk' | 'control' | 'kpi'
// Read from the engine: a new type reaches the addresses, the lists and the inspector without touching this file.

/** Something with an identity. */
export type Ref =
  | { readonly kind: 'process'; readonly process: string }                       // its slug
  | { readonly kind: 'element'; readonly process: string; readonly id: string }  // BPMN id
  | { readonly kind: 'map'; readonly map: string }
  | { readonly kind: 'map-node'; readonly map: string; readonly id: string }
  | { readonly kind: 'object'; readonly type: ObjectType; readonly id: string };

/** The same as text, to compare, to index and to store. Slugs and ids have no '/'. */
export type RefKey =
  | `process:${string}` | `element:${string}/${string}`
  | `map:${string}` | `map-node:${string}/${string}`
  | `${ObjectType}:${string}`;
// In `refs.ts`: keyOf(ref: Ref): RefKey, and refOf(key: string): Ref | null (null when it is not one).

/**
 * `items` has several only when all are elements of one process or nodes of one map.
 * `primary` is the last one chosen and is always in `items`; the inspector, Where used
 * and the trail follow it. Empty: { primary: null, items: [] }.
 */
export interface Selection { readonly primary: Ref | null; readonly items: readonly Ref[] }

export type ViewId = 'home' | 'elements' | 'raci' | 'process-tree' | 'org' | 'register'
  | 'heatmap' | 'risk-control' | 'import';
/** A document tab. Written as in 2.2; read back by `addressOf(hash)`, null when unknown: no tab, and a notice says why. */
export type Address =
  | { readonly doc: 'process'; readonly process: string; readonly facet: 'diagram' | 'text' | 'card' }
  | { readonly doc: 'results'; readonly process: string }
  | { readonly doc: 'map'; readonly map: string; readonly facet: 'canvas' | 'list' }
  | { readonly doc: 'object'; readonly type: ObjectType; readonly id: string }
  | { readonly doc: 'list'; readonly type: ObjectType | 'process' }
  | { readonly doc: 'view'; readonly view: ViewId };

/** Back and Forward: places, not changes. 50 at most. */
export interface Visit { readonly address: Address; readonly half: 0 | 1; readonly selection: Selection }

/** Undo and Redo: changes, not places. */
export interface HistoryEntry {
  readonly id: number;
  readonly label: string;            // already in the language of the interface: "Give File documents a role"
  readonly at: Ref | null;           // what undo selects, where it can be seen
  readonly parts: readonly Change[]; // undone from the last to the first
}
/** Path of a file inside the .lila: `processes/archive/model.bpmn`, `catalog/role/<id>.json`, `records/kpi-observation/<id>.json`, `lila-project.json`… Never a run. */
export type ProjectFile = string;
/** Grows with every change of that file; undo returns to the earlier one. Never reused. */
export type Version = number;
/** Undone only when `file`, and `modeler` where there is one, are at `to`; redone only when they are at `from`. */
export type Change =
  | { readonly on: 'canvas'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly modeler: number } // one command of that modeler, or canvas of a map; the number is never reused
  | { readonly on: 'in-place'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly modeler: number; readonly changes: InPlace; readonly revert: InPlace } // outside the commandStack
  | { readonly on: 'text'; readonly file: ProjectFile; readonly from: Version; readonly to: Version; readonly before: string | null; readonly after: string | null };
/** One of a map's own fields, as its panel writes it: an empty `description` removes it. */
export type MapOwnFields = { readonly name: string } | { readonly description: string };
/** The references of a diagram that a catalog change rewrites, or a field of a map: both keep the ⌘Z of their canvas. */
export type InPlace = ReferenceChanges | MapOwnFields;
export const HISTORY_LIMITS = { entries: 100, bytes: 268_435_456, modelers: 12 } as const; // bytes: 2 per character, equal texts once
/** Selects `ref` in this view and scrolls to it. False when the view does not contain it; it never opens anything. */
export type Reveal = (ref: Ref) => boolean;

export type PanelId = 'navigator' | 'shapes' | 'scenario' | 'inspector' | 'summary'
  | 'results' | 'elements' | 'uses' | 'problems' | 'help';
export type Side = 'left' | 'right' | 'bottom';
export interface Dock {
  readonly size: number; readonly open: boolean;
  readonly groups: readonly { readonly panels: readonly PanelId[]; readonly active: number; readonly flex: number }[]; // 0 to 2
}
export type BuiltIn = 'model' | 'simulate' | 'results' | 'repository' | 'risks' | 'read';
export interface Layout {
  readonly id: BuiltIn | `user-${string}`;
  readonly name?: string;            // only the user's; the six take theirs from the catalog of texts
  readonly docks: Readonly<Record<Side, Dock>>;
  readonly detached: readonly PanelId[];
}
/** `lila.espacio`. Another `v` or a damaged value: defaults. */
export interface StoredLayouts { readonly v: 1; readonly current: Layout['id']; readonly layouts: readonly Layout[]; readonly folded: readonly string[] }

/** The one way to move. A click selects; `open` opens its document; `beside` in the other half. */
export type Go = (target: Ref | Address, how?: { readonly open?: boolean; readonly beside?: boolean; readonly add?: boolean }) => void;

/** One element, as the `Elements` table and `annotateElements` write it: each key given replaces that part. */
export type ElementChange = Omit<ElementEdit, 'elementId'>;
/** One catalog operation: pure, from the document as it is when its turn comes. It throws the engine's `CatalogError`. */
export type CatalogOperation = (document: ProjectDocument) =>
  CatalogOperationResult | CatalogBatchResult | CatalogEditsResult | Promise<CatalogOperationResult>;
/** What the scenario panel and its steps hand up: the whole new content of the scenario file (its delta). */
export type ScenarioChange = Parameters<ScenarioPanelProps['onCambio']>[1];
/** The writes of the map editor's panel: one node, as `cambiarNodo` of its canvas takes it, or a field of the map. */
export type MapChange =
  | { readonly node: string; readonly change: Parameters<MapCanvasHandle['cambiarNodo']>[1] }
  | MapOwnFields;

/** The one way to write. False: refused, with the reason to show next to the field. */
export type Written = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly retry: boolean };
export interface Edit {
  element(ref: Ref & { kind: 'element' }, change: ElementChange): Promise<Written>;
  object(change: CatalogOperation): Promise<Written>;
  scenario(process: string, file: string, change: ScenarioChange): Promise<Written>;
  map(map: string, change: MapChange): Promise<Written>;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

/** What every panel receives. It takes nothing from App and shows no dialog of its own. */
export interface PanelProps {
  readonly project: ProjectDocument; readonly selection: Selection;
  readonly process: string | null;   // the current one: of the half in use, or the last one that was
  readonly go: Go; readonly edit: Edit; readonly readOnly: boolean;
  readonly onReveal: (reveal: Reveal) => () => void; // registers it while mounted; undo asks in order
}
/** A view in the centre: also where it is, and a state to keep (sort, filter, scroll), JSON, 4 KB at most. */
export interface ViewProps<S = unknown> extends PanelProps {
  readonly address: Address; readonly state: S | null; readonly onState: (state: S) => void;
}
```

`ProjectDocument` is the engine's; `ReferenceChanges` is the one of `catalogDelete.ts`. `ElementChange`, `CatalogOperation`, `ScenarioChange` and `MapChange` name what today's code already builds. The names do not cover every write of today. Without a value: an annotation's text, the version tag, the called process, the attribute definitions, adding, removing and moving lanes, the role of a lane (many elements at once), colour; and the canvas writer of the table (`escribirEdicion`) does not write `suppliers` or `customers` yet. Without a method in `Edit`: several elements as one entry (a paste or a bulk change of the table), creating or deleting a map, creating, renaming or deleting a process. The issue that moves one of those to Studio widens the contract.

### Who touches what

The rule of the handoff holds: **one chain of web PRs at a time touches `App.tsx`, `app.css` and `strings.*.ts`.** In phase 1 that chain is the *shell* piece and has one owner. The others work at the same time because they only add files.

**The order in which things leave `App.tsx`.** One PR each, none changes what is seen, each leaves Classic complete:

| # | Leaves | To | Why in this order |
|---|---|---|---|
| 1 | preferences, themes, `recordar` | `usePreferencias.ts` | depends on nothing |
| 2 | open, save, recent, recovery, `ioLock`, external changes | `useArchivo.ts` | everything that writes asks for the lock |
| 3 | project document, catalog, maps, their undo | `useProyecto.ts` | needs 2 |
| 4 | the modeler and its services; the registry, still with one modeler | `useLienzos.ts` | needs 3; the riskiest, so alone |
| 5 | scenarios, runs, comparison, replay | `useSimulacion.ts` | needs 3 and 4 |
| 6 | the list of commands shared by File, ⌘K, keys and the native menu | `comandos.ts` | needs all the handlers |
| 7 | the arrangement: bar, columns, dialogs | `ShellClasico.tsx` | what remains; `App.tsx` calls the hooks and chooses a shell |
| 8 | `lila.interfaz`, `<ShellStudio>` empty, loaded on demand | `studio/ShellStudio.tsx` | from here Studio adds without touching Classic |

| Piece | Files it may touch | Can start |
|---|---|---|
| 0. Contracts | `studio/contracts.ts` | first; one short PR |
| 1. Shell, steps 1–8; later, several modelers and the project history | `App.tsx` and the files above; the only one that edits `app.css`, `strings.*.ts`, `Modeler.tsx`, `menu.ts` | after 0 |
| 2. Dock: reducer, sanitiser, separators, drag, menu | `studio/dock/` | after 0 |
| 3. Documents: tabs, addresses, Back and Forward | `studio/docs/` | after 0 |
| 4. Selection, keys, `go`, trail | `studio/seleccion/` | after 0 |
| 5. Nine views, the two cards and the catalog without their dialog | each view's own file: the inside becomes `<Name>Body`, the dialog stays as its wrapper | after 0; two agents, by file |
| 6. Inspector | `studio/inspector/`; reads the fields of `PropertiesPanel` and `CatalogPanel` through components that piece 5 extracts | after 4 and 5 |
| 7. Repository panel; search | `studio/repositorio/` | after 0, joins with 3 and 4 |
| 8. Problems | `studio/problemas/`; its list is a pure function over the project, tested in Node | after 0 |
| 9. Derived colours, type scale, states | `studio/base.css`, `studio/colores.ts` | after 0 |
| 10. History: entries, versions, shared texts, limits, what leaves and why | `studio/historia/`, without React or bpmn-js, tested in Node; the shell connects it | after 0 |

**So that they do not collide:**

- **Texts:** each piece has `studio/<piece>/textos.ts` with `en` and `es` side by side, typed so that a missing one does not compile. The shell owner joins them in one line per piece. Nobody else opens `strings.*.ts`.
- **Styles:** each piece has its own CSS file, everything under `.studio`. Nothing in `app.css`, no selector without that class. Studio's CSS loads with its shell.
- **Mounting:** the shell owner registers each piece in `studio/registro.ts`, a map from `PanelId` or `Address['doc']` to a lazy import. A piece without its place yet is tested by itself with a fixed project.
- **Merging:** 0, then any piece when it is ready; those that need another wait for it to be merged, they do not build on its branch. Integration is a PR of the shell owner.
- At most the shell and four more at once: with the memory of the machine and one QA at a time, more only wait.

### Proof that Classic is untouched

**What is seen.** Every PR of phase 1, on its base and on its head, with the same Chrome, machine and data, clock fixed, animation and caret off, fonts loaded. **Zero different pixels.** A script takes them; the ones that differ are attached to the PR and explain a rejection, not an exception.

| What | Sizes | Theme, language |
|---|---|---|
| Model: nothing, a task (three tabs), a gateway, a lane, several elements, a map; File menu; ⌘K | 1280 × 720, 1440 × 900, 1920 × 1080, 820 × 900 | Lila Light and Lila Dark, English |
| Simulate, six steps; running; Results, four tabs, heat map, tokens; Compare | same | same |
| Catalog, the nine views and the process card, attribute definitions, Settings (three tabs), one confirmation | 1440 × 900 | same |
| All of the above | 1440 × 900 | Lila Light, Spanish |
| Model and Results | 1440 × 900 | the other five themes; compact and comfortable |

**What it does.** One script of keys and clicks, run on the base and on the head of the same PR; the two records must be equal. After each step it records the BPMN, the catalog and the scenarios as saved, the selection, the focused control, whether Undo, Redo and “Undo last catalog change” are enabled, “Saved” or “Unsaved”, and the text of the live regions.

| Part | Steps |
|---|---|
| Shortcuts | every entry of `atajos.ts`, in Model, Simulate and Results, with the focus on the canvas and in a text field |
| Undo in a diagram | name, move, append, delete, colour, a field of the panel; ⌘Z to the end, ⇧⌘Z to the end, by key and by button |
| Undo in a map | move, link, rename, delete a box; the same |
| Undo in the catalog | create, rename, delete with replacement in four processes, one of them on screen; ⌘Z, then “Undo last catalog change”; the same with one process edited afterwards, which today refuses |
| Changing process | edit A, open B, edit it, return to A, ⌘Z; by tab, by a call, from the tree and from a map |

From step 8 on, the same script also runs after a visit to Studio that changes nothing, and after one that edits A and gives a role in B: the record of what is done afterwards in Classic is the same. The visit that changes nothing is also made in the middle of the steps, with a map half edited: its ⌘Z goes on.

And: no existing test is edited (`git diff` over `*.test.*` that already existed is empty; a file that moves leaves a re-export at its old path); the desktop smoke test passes; Classic's first load does not download Studio's code.

## 4.9 Requirements for the build

Binding. They come from the two independent reviews of this proposal. “In the prototype” says what [`check-studio.mjs`](tools/check-studio.mjs) already proves here; the build has to prove all of it in the app.

| | Requirement | How it is tested | In the prototype |
|---|---|---|---|
| **B1** | Phase 1 changes nothing in Classic: neither what is seen nor what it does. | Existing tests pass **without edits**; in every PR the captures and the script of behaviour [above](#proof-that-classic-is-untouched), before and after, are equal. On the repository of 200 processes, ten catalog changes that rewrite them all take the same time and leave the same memory as on the base, within 5 %, in a session that has not opened Studio. With a listener that throws, the script of behaviour gives the same record. | — |
| **B2** | Project, selection, unsaved state and history survive both crossings. In Classic each command undoes what it undoes today. | Browser tests. (a) In Studio edit a diagram, the catalog and a scenario; select; undo one; cross to Classic: project, selection and “unsaved” are the same, ⌘Z acts only on the diagram on screen; return: every change made after the one that Classic undid can be undone; that one and those before it are gone, and the notice says how many. (b) The same sequence of edits and ⌘Z in Classic, with and without a visit to Studio before it, gives the same result. (c) In Studio, edit the diagram on screen and then delete a role it uses. ⌘Z in Classic takes back the edit and leaves the role deleted, as without Studio. Return: the entries that can no longer be exact have gone, the notice names them, and those that remain are undone exactly. (d) A run and nothing else, on a saved project: both interfaces say “Unsaved”. The same after only deleting a scenario that was never edited, and after only renaming the one process of a project. (e) With a text half typed, cross by keyboard, change layout and close the tab: the text is in the project. (f) Edit A, close its tab, make 100 changes in B, so that the modeler of A goes; save, close and open: the edit is there. (g) In a version 2 project rename a process, create a role and link it; undo all, redo all: every process has the id it was given and the link finds its process. All with two processes edited, and with a run in progress. | — |
| **B3** | A damaged stored layout always opens the default one. An address that no longer exists never leaves a blank window: its tab is dropped and a notice says why (“Archive is no longer in this project”); if it was the only one, Home opens. | Unit test of the sanitiser with a list of values: not JSON, `null`, `[]`, a string, `{"model":{}}`, unknown panel, panel twice, three groups, negative or huge size, another version, unknown layout; and 200 generated at random. In the browser: each one, reload, the diagram and a panel are visible, no error in the console. Addresses, both stored and typed: a deleted process, map and object, an unknown view, an unknown type, `#/process/constructor`; and undoing the creation of a process that is open. | nine values of the layout. **Not the addresses:** an unknown one still leaves the prototype blank |
| **B4** | On the repository of 200 processes, opening, searching, changing tab and typing are **no slower than Classic**, and within: search 150 ms after the last key, a tab already open 100 ms, a key typed 50 ms, first paint of a list 200 ms. | Script on `npm run synthetic -- --size l`, production build, median and 95th percentile of 20, Classic and Studio one after the other on the same machine. Fails if the median of Studio passes Classic's by more than 10 % or any limit is passed at the 95th. Where Classic has no equivalent, the limit alone. | — |
| **B5** | A tree, a list, a table, a tab strip or a tool group is **one** Tab stop; arrows move inside. In the inspector, as in [4.6](#46-keyboard). | Browser test, **with a task selected** and all its sections unfolded: at most 45 stops outside the inspector and 30 inside it, in each of the six layouts, with 8 and with 200 processes; in each tree ↑ ↓ ← → Home End; focus is never lost after an edit, a close, a change of layout or an undo that changes document. | Model with nothing selected: 32. **Not with a task:** 76 to 103, because each header, link, × and Add of its inspector is a stop |
| **B6** | At 200 % on a 1280 × 720 screen (640 × 360) the diagram keeps **at least 400 × 220 px** and everything can be reached. | Browser test at 640 × 360 and 720 × 450: size of the canvas, no horizontal scroll of the page, every panel opens and closes with the keyboard, the bpmn.io mark free with a drawer open. | 578 × 230 |
| **B7** | A table that is cut says that it continues and how much. | Browser test at 1280 with each table and with long names: when a column is out of sight the notice shows the right number, the button takes you there, and at the end it goes. | register, heatmap, RACI, elements, matrix, controls, at 1280 and 800 |
| **B8** | T1 keeps typing on the shape. | [`measure-today.mjs`](tools/measure-today.mjs) translated to Studio: T1 in 3 actions, 0 changes of surface, with the focus in the shape's editor. | 3 / 0 / 0 |
| **B9** | Before Studio stops being a *Preview*: a pass with a real screen reader, and **two or three people new to Lila** trying T1, T5 and T8. It is not optional and cannot be done by an agent. | VoiceOver with Safari or Chrome over the ten tasks, by keyboard alone, with written notes. The people: without help, noting whether they finish, how long, and where they stop. Anyone who does not finish a task is a defect to fix before going on. Until then Studio is labelled *Preview*, in Settings and in its own bar. | — |
| **B10** | Undo and Redo stay where the person is. | Browser tests. The RACI matrix open, a role given from Problems to a task of Archive; ⌘Z: the matrix is still there with that cell selected, the message names Archive and offers Redo, the focus is not on the body. The same with the changed object in no open view: its document opens and Back returns. Two edits in each of two processes and ⌘Z held: it stops after the second, and goes on when pressed again. | — (it opens the document of the change, and leaves the focus on the body) |
| **B11** | The history is exact and bounded in bytes. | In Node, the random sequences of [`history-model.mjs`](tools/history-model.mjs) on the real module: changes, undo, redo, opening, closing and crossing, creating, renaming and deleting processes, catalog changes on processes with and without a modeler, two modelers of one process at the same version, scenarios that inherit, the step to version 3, a modeler that fails, a value half typed, runs, saving and reloading, with limits lowered so that entries leave. Each rule, switched off, makes it fail; memory and lost entries are counted without the code of the history. Every undo and redo returns the files to those of that version, no revision ever goes down, the text of a file is never behind its modeler once that has gone, no process changes id, no link is left without its process, no run made before is shown as up to date for another content, none is lost, nothing is shown as saved that is not, and what cannot be exact is not offered and is said. In the browser: a catalog change rewrites a closed process, it is opened and edited, both undone, both redone; the model is the one before undoing. 100 catalog changes that rewrite 200 processes: the count never passes 256 MB, the memory of the page grows less than 10 % over that, and the button says why there is nothing earlier. | Outside the prototype: [`check-history.mjs`](tools/check-history.mjs), the sequence on bpmn-js and the memory; `history-model.mjs`, the rules |
