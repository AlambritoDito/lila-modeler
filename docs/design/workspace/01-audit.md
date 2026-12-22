# 1. Audit of the app as it is

Commit `7ee7ff80` (2.0.0-alpha.8), browser build, Chrome headless, 1440 × 900, English, Lila Light, normal density. Three inputs: the demo the app opens with (simulation), the synthetic hotel of the web tests ([`tools/fixture.mts`](tools/fixture.mts)) and `npm run synthetic -- --size l` (200 processes, 5,000 catalog objects, 14,000 elements). The desktop app was not opened; its differences come from `apps/desktop/src/menu.ts`.

Since then the app has gained one more dialog, the process card (#980), and the engine a tenth catalog type, `kpi`. The counts below are of that commit; [part 7](07-coverage.md) covers both.

## 1.1 What the audit says

1. **The repository lives in a File menu.** Nine views (catalog, RACI, tables, text, process tree, organization chart, register, heatmap, risk–control matrix) sit between “Save as” and “Export”, in a list of 24 entries. ⌘K reaches them too.
2. **Every one of those views is a modal.** It covers the diagram, one at a time. Following a link closes it, and reopening it starts over: the catalog forgets the object, its scroll and its search. Visiting three uses of a role takes 12 actions.
3. **References are not links.** The Documentation tab names the risk of a task and the catalog names the control of a risk; neither opens it.
4. **There is no search across the repository.** ⌘K searches the elements of the process on screen, scenarios, modes and commands. It does not know the other processes nor any catalog object. With 200 processes there is a strip of 200 tabs, and a process tree without a filter.
5. **Problems are in five places:** counters in the status bar, chips on the canvas, marks on the steps, a panel in the scenario, and “Unresolved references” at the end of the catalog list.
6. **The simulation side is much better** than the repository side: six named steps, one shortcut to run, results on the same diagram with a table under it. It already is a docked layout, and the proposals keep it.
7. **Why it feels rough** (measured on Model with a task selected, Documentation tab): 142 visible controls with 11 different heights (13–52 px), 19 of them under 24 × 24 px; six text sizes, 47 texts at 9 px; the strong purple border on every button, field and card, so nothing stands out; labels centred over some fields and left-aligned over others in the same panel; the same purple fill for a field, a header and a surface; the shape palette (48 buttons) takes 236 px although most work uses the context pad.

| | |
|---|---|
| ![Model](img/audit/model.webp) | ![File menu](img/audit/file-menu.webp) |
| ![Catalog](img/audit/catalog.webp) | ![RACI](img/audit/raci.webp) |
| ![Inspector, Documentation](img/audit/inspector-documentation.webp) | ![Risk heatmap](img/audit/risk-heatmap.webp) |
| ![Simulate](img/audit/simulate.webp) | ![Results](img/audit/results.webp) |
| ![200 processes](img/audit/large-model.webp) | ![Process tree with 200](img/audit/large-process-tree.webp) |

More: [tables](img/audit/tables.webp), [risk register](img/audit/risk-register.webp), [command palette](img/audit/palette.webp), [compare](img/audit/compare.webp), [14,000 elements in a table](img/audit/large-elements.webp).

## 1.2 Commands: where each one lives today

**M** File menu · **K** ⌘K palette · **B** button on screen · keys in macOS notation (Ctrl on Windows and Linux). The palette shows at most 30 rows: with nothing typed, the ones marked K* are only found by typing.

| Command | Where | Key |
|---|---|---|
| New, Open, Save, Save as | M K | ⌘N (desktop), ⌘O, ⌘S, ⇧⌘S |
| Open project file, Open recent, Save as folder | M (desktop) | — |
| Import BPMN | M K* | — |
| Export .bpmn | M (browser) | — |
| Export SVG, PNG, Word, HTML | M K* | — |
| Export PDF | M K* (desktop); Print in the browser | — |
| Print | M K | ⌘P |
| Settings (language, density, Advanced, themes, shortcuts) | B K* | ⌘, (desktop) |
| About, Report a problem | M K* | — |
| Undo, Redo (two buttons in the top bar; one stack per process, lost when another process is opened) | B | ⌘Z, ⇧⌘Z |
| Undo last catalog change | M; K* when there is one; also inside the catalog | — |
| Catalog, RACI matrix, Tables, Read as text, Process tree, Organization chart, Risk register, Risk heatmap, Risk–control matrix | M K | — |
| Maps list | M B (tab strip) | — |
| Open the map; open one map by name | M (the map only) K* (each map directly) | — |
| Model, Simulate, Results | B K | ⌘1 ⌘2 ⌘3 (desktop) |
| Validate paths | B K | — |
| Run, Cancel | B K | ⌘↩, Esc |
| Steps 1–6 of Simulate | B | ⌥1…⌥6 |
| Choose, duplicate, create, rename or delete a scenario | B (scenario menu); choosing also K | — |
| Compare with… | B K | — |
| Heat map, Tokens, Play | B; Play also K | Space (Play) |
| Swap the sides of a comparison; close it | B | — |
| CSV and XLSX of the results; the four result tabs | B | — |
| Close the project or the file | B (tab strip) | — |
| Zoom in, out, fit | B K | ⌘+ ⌘− ⌘0 |
| Rename element, delete, copy, paste, select all | canvas; rename also K | F2 ⌫ ⌘C ⌘V ⌘A |
| Lasso, hand, connect, edit label, replace | canvas and context pad | L H C E R |
| Align (6), distribute (2) | B K | ⌥⇧ L C R T M B H V |
| Show or hide left column, right panel, tabs, status bar, results table | B K | ⇧⌘L ⇧⌘P ⇧⌘D ⇧⌘B ⌘J |
| Detach the scenario, detach Results | B | — |
| New, rename, delete, switch process | B (tab strip) | — |
| Viewer mode | “View” menu (browser) | — |
| Search commands | B | ⌘K |
| Cut, Copy, Paste, Select all, full screen, Documentation, window commands | native menu (desktop) | the system's |

The native menu repeats the File menu except **Organization chart**, which it lacks.

## 1.3 Views: what each one is today

| View | Kind | Opened from | Keeps the diagram visible |
|---|---|---|---|
| Canvas, minimap, shape palette | main window | always | — |
| Properties (name, type, id, size, colour, attributes, lanes), Documentation (description, version, responsibilities, systems, documents, risks, controls, KPIs, inputs, outputs), Simulation | right panel, three tabs | selection | yes |
| Quick view of the simulation | inside Properties and Documentation | selection | yes |
| Simulate steps 1–6, calendars, resource sheet | right panel or own window | Simulate | yes |
| Results summary; table with Tasks, Full results (with charts), Run log and Warnings; Heat map and Tokens layers; replay with its time bar | right and bottom panels, bar over the diagram, or own window | Results | yes |
| Progress of a run, with Cancel | in place of Run | Run | yes |
| Compare | takes the centre | Results | two maps |
| Map canvas, map as a list, node panel | takes the centre and the right panel | Maps | — |
| Catalog and object form, nine types: role, unit, system, document, position, person, risk scale, risk, control | modal 922 × 686 | M K, from other views | no |
| RACI matrix, role report | modal 922 × 686 | M K | no |
| Tables (10 tabs), import from Excel | modal 1282 × 686, second modal on top | M K | no |
| Read as text | modal 862 × 686 | M K, Tables | no |
| Process tree | modal 922 × 686 | M K | no |
| Organization chart | modal 922 × 686 | M K | no |
| Risk register, heatmap, risk–control matrix | modals 1202 × 686 | M K | no |
| Attribute definitions | modal | inspector | no |
| Settings, About | modal; About in its own window | B M | no |
| Confirmations (unsaved changes, losses on export, upgrade, missing files, delete a process, map or lane) | modals | the action | no |
| Welcome | overlay, desktop only | start | no |

Where each command, view and field goes is in [7. Coverage](07-coverage.md).

## 1.4 The ten tasks today

The counting rule is in [6. Measurements](06-measurements.md). [`tools/measure-today.mjs`](tools/measure-today.mjs) performs each task on the real app and checks that it ended where it should (since the review also which element T8 opens: it used to open the start event of the row above). Where two routes exist the shortest is counted: the File menu opens a repository view in two actions; ⌘K in three (⌘K, type, Enter) or two by clicking a visible row, so it never wins.

| Task | Actions | Changes of surface | Diagram covered |
|---|---:|---:|---:|
| T1 Add a task after another and name it | 3 | 0 | 0 |
| T2 Give an activity a duration and run | 4 | 1 | 0 |
| T3 Run and read where cases wait most | 1 | 0 | 0 |
| T4 Compare the run with another scenario, by activity | 2 | 1 | 0 |
| T5 See all a role does, in every process, and open one activity | 4 | 2 | 1 |
| T6 Visit three places where a role is used | 12 | 6 | 3 |
| T7 Find the highest risk with no residual level and assess it | 6 | 3 | 1 |
| T8 Find an activity with nobody responsible and give it one | 8 | 3 | 1 |
| T9 Open one process out of 200 by name | 6 | 2 | 1 |
| T10 From a task to its risk, to that risk's control, and back | 8 | 3 | 1 |

**Total: 54 actions, 21 changes of surface, the diagram covered 8 times.** In T2 the activity already has a constant duration, as in the prototypes; one that has none needs a fifth action, choosing the distribution. In T4 the second map already labels each activity with its change in waiting.

T9 takes the route through Tables → Elements → filter, which is shorter than the process tree (8). A person has to know that.

## 1.5 The phone viewer today (`Visor.tsx`)

A phone (short side under 600 CSS px) gets it by itself; a tablet by “View → Viewer mode” or `?visor`.

![The viewer at 360, 390, 390 with a 70-element process, 430 and 768 px](img/audit/phone-viewer.webp)

| | 360 | 390 | 430 | 768 |
|---|---|---|---|---|
| Height taken by the toolbar with a repository open | 3 rows | 3 rows | 3 rows | 2 rows |
| Reach of the toolbar with one hand | top, out of reach | same | same | same |

- **It allows:** open a `.lila` or an example; choose a process in a native list; pan and pinch; tap an element to read its type, description, duration, resource and wait; heat map and figures of the last saved run; go to the full editor.
- **It does not show** who is responsible, systems, documents, risks, controls, maps, the catalog, or any repository view, although the file has them and it opens a version 3 file without complaint.
- **A large diagram cannot be read.** A 70-element process fitted to 390 px draws its labels 2.4 px high. There is no list and no search inside it.
- A call activity does not open the process it calls.
- It ignores the chosen theme: it always paints the default tokens (Eva-01), with white native lists on a dark bar.
- Nothing opened is kept: after a reload it shows the editor's last session, or the demo.
- The first text it shows is an apology: “It is limited”.
