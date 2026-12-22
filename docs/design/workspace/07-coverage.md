# 7. Coverage: where everything of today goes in Studio

Read from the code at `7ee7ff80` and again at `c385baf3`, with the app running (what changed up to `f869cdbc` was read in its diff): `App.tsx`, `apps/desktop/src/menu.ts`, `atajos.ts`, the command palette, `Paleta`, `Modeler`, `PropertiesPanel`, `ScenarioPanel` and its steps, `ResultsView`, `CatalogPanel`, the nine views, the process card, Settings and the dialogs. English and Spanish have the same entries: both catalogs are checked by one test, so one table serves both.

**Rule: nothing is lost.** What is dropped or merged says so in bold. Shortcuts stay as they are unless [4.6](04-computer.md#46-keyboard) says otherwise, and every command below is also in ⌘K.

| Mark | Means |
|---|---|
| ● | in the prototype and answers there (its data is invented) |
| ◐ | drawn in its place; its command does nothing |
| ○ | written here only |

## 7.1 Window and file

| Today | In Studio | |
|---|---|---|
| Logo, project name, file or process name, Saved / Unsaved | top bar, left: project and state; the process is its tab, with a dot when it has changes | ◐ |
| Model, Simulate, Results | the first three layouts; the dot on Results when there is a run stays | ● |
| File: New, Open, Save, Save as | File, first column | ◐ |
| Open project (folder), Open project file, Save as folder (desktop) | File; desktop entries **merged**: Open… accepts both, Save as… offers `.lila` or folder | ○ |
| Open recent (desktop) | File, second column, and Home | ◐ |
| Import BPMN | File; Home of an empty repository; also ⌘K | ◐ |
| Import from Excel (inside Tables) | File, and the list document of each type | ◐ |
| Export .bpmn (browser), SVG, PNG, PDF (desktop) | File → Export the diagram. **The prototype shows the browser menu**, without PDF | ◐ |
| Export process document, Word and HTML | File → Export the process document | ◐ |
| Print | File → Print or save as PDF | ◐ |
| Settings | File, and ⌘, ; the button in the top bar is **dropped** | ◐ |
| Viewer mode (browser) | File | ◐ |
| About, Report a problem | File; About keeps its own window and its Easter egg | ◐ |
| Catalog, Tables, RACI, Read as text, Process tree, Organization chart, Risk register, Risk heatmap, Risk–control matrix | Repository panel, not File ([7.5](#75-catalog-and-repository-views)) | ● |
| Undo, Redo buttons | top bar; the tooltip names what they take back, and they do not change place | ● |
| Process card (File, ⌘K) | facet Card of the process; ⌘K opens it for the current one ([7.5](#75-catalog-and-repository-views)) | ● |
| Undo last catalog change (File, ⌘K, inside the catalog) | **merged** into Undo: one history for diagrams and catalog ([4.8](04-computer.md#undo-one-history-for-the-project)) | ● |
| Maps list, Open the map, Open map: name | Repository panel, Views → each map; ⌘K by name | ● |
| Close project or file | File → Close | ○ |
| Search, ⌘K | top bar | ● |
| Run with its count of problems; progress; Cancel, Esc | top bar, right end, same place and same key. The count is always in the status bar; what stops a run opens Problems | ● |
| Detach the scenario, detach Results; Show, Dock | “…” of the panel → Open in its own window; the panel leaves a line with Show and Dock back | ● / ◐ the window itself |
| Toggles for left column, right panel, tabs, status bar, results table; “View” menu of a narrow window | layout menu “…”: one check per panel; same keys ⇧⌘L, ⇧⌘P, ⌘J. Diagram tabs (⇧⌘D) are document tabs and **cannot be hidden**; the status bar (⇧⌘B) hides from the same menu | ● / ○ status bar |
| Loose diagram (a `.bpmn` without project) | the same window; Repository panel shows that one process and “Turn it into a repository”; repository layouts stay disabled with that reason | ○ |

**Status bar.** Errors and warnings ● (one click opens Problems); scenario ●; seed ○ and I/O notices ○ in the same bar. Zoom moves to the canvas ●, where today it also is. Density: **dropped** from the bar, it lives in Settings. Notices that need an answer (the file changed on disk: Reload / Keep mine; a failed run; values of deleted elements; losses of an export; import warnings; elements not drawn on the canvas; a theme that cannot be read) show their button in the bar and stay in Problems until resolved ○.

**Native menu of the desktop app** ○. The same entries as today, with the names of the table above:

| Menu | Change |
|---|---|
| Lila Modeler | none (About, Settings ⌘, , Services, Hide, Quit) |
| File | the nine views leave it and go to View; Organization chart and the process card, which today are missing from the native menu, come with them (#994) |
| Edit | none (Undo, Redo, Cut, Copy, Paste, Delete, Select all) |
| View | search ⌘K; six layouts ⌘1–⌘6; the views of the repository; panels; full screen |
| Simulation | Run ⌘↩; Cancel; Compare with |
| Window, Help | none; “Help panel” joins Help |

## 7.2 The diagram

| Today | In Studio | |
|---|---|---|
| Shapes: nine groups, filter, compact and resizable, drag or Enter, a lane asks for its pool | Shapes panel: the frequent ones, then the nine groups; same filter, drag and Enter. Compact is **dropped**: the panel resizes, closes or stacks with Repository | ● frequent ones, ○ groups |
| Context pad, replace, connect, lasso, hand, direct editing, copy and paste, select all, delete | the ones of bpmn-js, unchanged, with their keys | ● append, name, delete; ○ rest |
| Align (6), distribute (2) | document bar → Align; also in the inspector with several elements | ◐ |
| Validate paths, with its instances and speeds | document bar; its controls take the strip of the replay | ◐ |
| Zoom, fit | on the canvas, left of the bpmn.io mark | ● |
| Minimap, collapsible | bottom left of the canvas, only when the diagram does not fit; the user can fold it | ● / ○ fold |
| Validation chips: errors, warnings, go to the first | **merged** into the status bar and Problems; the mark on the shape stays | ● |
| Marker on a shape, with rename and panel actions | mark on the shape; its actions are the fix in Problems and the inspector | ● |
| Lanes on the canvas: add here, drag or Alt+↑↓ | unchanged; also in the inspector of the process and of the lane | ○ / ◐ inspector |
| Collapsed sub-process: double click enters | same; the document bar shows the path back | ○ |
| Call activity: double click opens the process; “Back to …” | same; back is ⌘[ and the path in the document bar | ● |
| Hint of the active simulation step: the times, resources and calendar of each shape; “Pick a task or the name of a lane” | badges on the shapes for that step; the hint is the first line of the step | ● times, ○ rest |
| **Percentages of the routes on the canvas:** in Routes, a field on the label of each flow out of an exclusive or inclusive gateway (type, ↑ ↓ by 5, Enter, Esc; red when they do not add up); in the other steps, the figure alone | unchanged, on the canvas of the Simulate layout. It is the same value as the split in the Scenario panel and in the inspector: writing in one changes the other two | ○ on the canvas, ● in the inspector |
| **Assign a lane:** in Resources, a click on the name of a lane chooses it | unchanged: the click selects the lane and the step offers “Lane … · n tasks → resource, Assign” ([7.4](#74-simulate-and-results)) | ○ |
| A process the canvas refuses because of its ids (`constructor`, `toString`…): the message names them and the project opens on the first process that can be drawn | its tab shows that message instead of the diagram; Text and Card still open when they can be read, and it is a row in Problems | ○ |
| Notice of a call that calls nothing here | problem with its fix: choose the process | ○ |
| Process tabs: new, rename, delete, switch | open processes are document tabs; new, rename and delete in the menu of the process in the Repository panel, F2 to rename. The confirmation of delete names map nodes and roles that lose links, as today | ● switch, ○ rest |
| Map canvas: palette (group, process box, label), pad (link, delete, front, back), outline, read-only drawing | the map as a document; its palette is the Shapes panel; the pad is the same; the outline is the facet List | ● reading, ○ editing |
| Map node: name, opens, detach, colour, category, problems | Inspector, with the node as selection | ○ |
| Maps: new, rename, delete | menu of the map in the Repository panel | ○ |

## 7.3 Inspector, field by field

Today: tabs Properties, Documentation, Simulation. In Studio: one list of sections that fold, and nothing else to open.

| Field today | Section in Studio | |
|---|---|---|
| Name; text of an annotation | title, editable in place, F2 | ● |
| Type | under the title; a click changes it, like Replace on the canvas | ● shown, ○ change |
| Id, Copy (Advanced) | General, only with Advanced on | ○ |
| Description | General | ● |
| Lane of the element | General, as a link | ● |
| Quick view: time, resource, wait p95 and mean, “Edit in …” | Simulation: the values themselves, editable; Last run ends the section | ● |
| Loop, multi-instance (times or probability) | Simulation → Repeats | ● |
| Responsibilities, type and role | Responsibilities | ● |
| Systems, Documents, Risks, Controls | one section each, references as links | ● |
| **KPIs, Inputs, Outputs** | one section each. They exist today; #911 makes the indicator an object chosen from the catalog | ● |
| “Not in the catalog” + Adopt | the value in the error colour + Create it, here and in Problems | ● |
| Colour, none and eight | Appearance | ● |
| Width | Appearance | ● |
| Extended attributes, Define attributes, values without a definition | Attributes | ● / ○ orphans |
| Documentation of the pool, Move to the process | General → “Written on the pool. Move it to the process” | ○ |

| Selection | What the inspector shows | |
|---|---|---|
| Task, sub-process | all of the above | ● |
| Call activity | Calls: the process, as a link; None or a value that does not resolve, with its fix | ● |
| Gateway | Route split with its sum, default flow, condition | ● / ○ default, condition |
| Sequence flow | name, from and to as links, probability or condition | ● |
| Start event | Arrivals: time between, pattern, calendar, maximum | ● / ○ maximum |
| Other events; boundary error | description, delay or probability | ○ |
| Lane | elements, height, order, delete, role of the lane | ● / ◐ order, delete |
| Process (nothing selected on the canvas; pool) | description, version, owner (#910), lanes and Add a lane, risks and controls of the whole process, attributes, where used | ● |
| Several elements | how many; colour, align; the list. **New:** shared fields | ● / ◐ align, ○ shared |
| Annotation, group, data object | text, colour, attributes; adding one is in Shapes, group Artifacts | ○ |
| Nothing at all | what to click. Today's counts of the process go to the process; the list of shortcuts goes to Help | ● |
| Role | unit, simulated as (resource pool), used in | ● |
| Unit | parent, head, positions, used in | ● |
| Position | unit, head, reports to, roles it performs | ● |
| Person | positions it holds | ● |
| System, document | owner, URL; attachment of a document | ● / ○ attachment |
| Risk | inherent, residual, controls, owner, scale, assessed on | ● |
| Control | owner, type, method, frequency, key control, evidence | ● / ○ method, key |
| KPI | owner, unit, target, tolerance, direction, frequency, source, metric and scenario of the simulation. Today it is only read, name and id, as an object “from a newer version”; its form is #967, its values #970 and #972 | ○ |
| Risk scale | levels of both axes, bands; editing 2–10 levels and the limits of the bands on its page | ● reading, ○ editing |

## 7.4 Simulate and Results

| Today | In Studio | |
|---|---|---|
| Scenario menu: choose, duplicate, rename, what it extends, save. **Create and delete do not exist today**; they are new | Scenario panel, first line and its “…” | ● choose, ◐ rest |
| Import Excel or CSV, template, undo the import, Advanced JSON | same “…”; undoing the import is Undo | ◐ |
| Six steps, with their state and problems; ⌥1–⌥6 | Scenario panel, always in sight as an index over the form of the active step | ● |
| Arrivals, Times (14 distributions, fixed cost, loop), Routes, Resources (capacity, shifts, costs, calendar, type, tasks, role of the catalog), Calendars (templates, week, holidays, repetitions), Run (length, warm-up, replications, seed, units, currency, service level, time zone) | the forms of today, moved whole: `Paso*` components. The prototype draws the first fields of each | ● first fields, ○ rest |
| Priority, preemption, batches, resources in alternative or together, quantity | same forms, group More | ○ |
| **Assign a whole lane to a resource:** lane, resource, “Assign lane → resource”; from the list, from the sheet of a resource, or by clicking the name of the lane | the same three ways: in the step Resources, in the sheet, and on the canvas. In the inspector of a lane, “Assign its tasks to…” | ○ |
| Values inherited from another scenario, and restoring them; values of deleted elements | mark beside the value; the orphans in Problems, with Remove | ○ |
| Heat map, Tokens | document bar of the process in Results: two independent switches | ● |
| Replay: play, pause, back to start, position, clock, speeds 1× to 600× and instant, resources busy of capacity, legend, counters | strip under the diagram, there while either switch is on; Space plays | ● |
| “Replication 1 of N”, log cut short, run without a log | text of the strip; the notice replaces the controls when there is no log | ◐ / ○ notices |
| Table: Tasks, Full results, Run log, Warnings; CSV, XLSX | Results panel, the same four tabs and both exports | ● / ◐ exports |
| Charts: utilization, cases by activity, percentiles, histogram | Full results; “Open as a document” gives them the centre | ● |
| Summary with intervals, bottlenecks, selected activity | Summary panel | ● |
| Compare with…, choose, close | document bar of the process | ● |
| Simulating a second scenario opens the comparison with the base | same | ○ |
| **Swap** sides | next to Compare | ● |
| Two maps, differences, tables and charts, significance, every indicator | two halves; the change per activity in Results and per figure in Summary; Full results with both sides | ● / ○ significance |
| **Comparing more than two scenarios:** the tables have a column for every scenario with a run that is up to date, the reference first; the charts take up to eight and say how many are left out; a legend hides each one; “Show every KPI”; warnings of each; XLSX | Full results as a document (`#/results/<slug>`), the same component, whole. The two halves keep comparing two; “Compare all (n)” in the menu of Compare opens it. Not cut to two anywhere | ○ (the prototype compares two) |
| Side being simulated, cancelled, failed, no second scenario | text in that half, with Retry or Create scenario | ○ |
| No run yet, failed run (“Go to the first one”, Retry) | Results panel with Run; the causes in Problems | ● / ○ failed |
| Results in their own window | the panel keeps its tabs there; the map and its replay stay in the main window | ◐ |

## 7.5 Catalog and repository views

| Today | In Studio | |
|---|---|---|
| Catalog: the list, its search, New | Repository panel, **ten types**: roles, units, positions, persons, systems, documents, risks, controls, risk scales and KPIs; each opens its list document. KPIs appear when there is one, as today, until they can be created (#967). A type this version does not know is listed under its own name, to read only | ● nine / ○ KPIs / ◐ New |
| Object form | Inspector, and the page of the object | ● |
| Where used | Where used panel; last section of the inspector | ● |
| Unresolved references, adopt | Problems | ● |
| Delete: replace with, or remove the references | “…” of the object; the same dialog | ○ |
| Tables: Elements and ten types (KPIs when there is one); scope, filter, columns | list documents; Elements also as a panel of the process | ● / ○ choosing columns |
| Editing in cells, paste blocks, fill, refused cells, CSV and XLSX | the same `DataTable`, moved whole; the refused cells stay on screen until dismissed | ○ / ◐ exports |
| “Open Archive to edit it” | **dropped**: the cell can be edited ([4.8](04-computer.md#writing-to-a-process-that-is-not-on-the-canvas)) | ● in Problems |
| RACI: scope, unit, role report, exports | view; the report also from the page of the role | ● / ◐ |
| Read as text, show details | facet Text of the process | ● |
| **Process card:** last run (scenario as a link, date, figures; “the model has changed since”, “the scenario has changed since”, “stopped before it finished”, or not simulated) | facet Card, first block; the link opens Results, or Simulate when the run is out of date | ● figures, ○ notices |
| Process card: roles with their letters, systems, documents, **inputs, outputs**, risks, controls, calls and called by, each with its elements as links | facet Card, one block each, all ten even when empty (“None”) | ● / ○ the elements of each |
| Process card: “not in the catalog”, “no such process”, a process that cannot be read, more than the rows shown | the same marks in the block; the reference also in Problems. The block grows, without another scroll | ○ |
| Process card: choose the process; **export XLSX**, and what the export leaves out | the selector is **dropped**: the card is of the process of its tab. Export XLSX goes in the bar of the facet, with the same notice | ◐ |
| **Card of an object** (a dialog since #1010; also `lila insights object` and MCP): fields, uses in processes and in objects, processes it could not read, holders and linked resources of a role, inherent, residual and controls of a risk; XLSX. For role, unit, system, document, risk and control | the page of the object: the same blocks under its form, with Export XLSX. The other four types have the page without the card | ● uses / ○ export |
| **Suppliers and customers** of a process, external units, SIPOC table and impact report (#912, contract ADR-039; no screen today) | Suppliers and Customers, two lists in the inspector of the process, beside Inputs and Outputs; External in the form of a unit. The table and the report are worked out, never written: a block of the card of the process, and a tab of the page of the object. Undo needs nothing more: the references are in the diagram, the mark in the unit | ○ planned |
| **Summary of the repository** (`lila insights summary` and MCP; screen #930): activities without a responsible, unresolved references, calls, linked resources and map targets, objects without use, risks without control or assessment, elements with an uncontrolled risk, processes it could not read; each section checked or not, and why; XLSX | Home, “To fix”: one line per section with its count, and Export XLSX. A line opens Problems with that filter, where each row has its fix. A section not checked says so, it is not a zero | ● “To fix” / ○ sections, export |
| Process tree: called by, used in, unresolved, on maps, Open | view; unresolved calls in Problems | ● |
| Organization chart; positions without unit, persons without position | view; both lists under the chart | ● / ○ both lists |
| Risk register: scope, uses, show more, exports | view; the list draws only visible rows, so “show more” is **dropped** | ● |
| Risk heatmap: scale, inherent or residual, not assessed, not placeable | view | ● / ○ choosing scale |
| Risk–control matrix, coverage, pages | view with the same two tabs | ● |
| Attribute definitions | list document of its type → Attributes; also from the inspector | ◐ |

## 7.6 Dialogs, start and settings

They stay what they are: a question to answer before going on ○ (none is in the prototype).

| Today | In Studio |
|---|---|
| Unsaved changes; what a save or an export loses; upgrade to version 3; missing files; delete a process, map, object in use, or lane with elements | the same dialogs, the same components |
| Theme changed by the system (Keep, Turn off), beta notice, viewer notice, blocked window notice, recovered copy | the same notices, over the status bar |
| Settings: General (language, Advanced), Appearance (density, themes, follow the system, theme editor, fonts, size), Shortcuts | the same dialog; Appearance gains **Interface: Classic or Studio (Preview)** |
| Welcome (desktop): open, new, seven examples, recents, documentation, what is new, theme and density | Home when there is no file |
