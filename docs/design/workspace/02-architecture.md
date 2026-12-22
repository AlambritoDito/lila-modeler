# 2. Information architecture

Shared by the computer and the phone. Status of each thing: **existing**, **planned (#n)** or **new**.

## 2.1 Three kinds of thing

| Kind | What it is | Examples | Rule |
|---|---|---|---|
| **Document** | Something with an identity, or a view of the whole repository | a process, a role, a risk, a map, the RACI matrix, the risk register | Opens in a tab, has an address, is in the history |
| **Panel** | A lens on the selection, or a tool | Inspector, Repository, Elements, Where used, Problems, Shapes, Scenario, Results, Help | Docked, always about the same one selection, never covers the document |
| **Dialog** | A question that has to be answered before going on | unsaved changes, what an export loses, deleting an object in use, upgrading a file, missing files | Blocks; nothing else may |

Today nine repository views, the process card and the catalog are dialogs. In this architecture none is. Settings stays a dialog: it is visited rarely and concerns no document.

## 2.2 Documents and their addresses

A process has **facets**: the same document shown another way, not another place.

| Document | Address (new) | Facets | Status |
|---|---|---|---|
| Home | `#/` | — | new; “To fix” is the summary of the repository (#926, in the engine; its screen, #930) |
| Process | `#/process/<slug>` | Diagram, Text, Card | existing; Card (#928) as a dialog |
| Object, ten types: role, unit, position, person, system, document, risk, control, risk scale, KPI | `#/role/<id>`, `#/position/<id>`, `#/risk-scale/<id>`, `#/kpi/<id>` … | — | form existing for all but KPI (#967), as a page new; card of six types (#925, in the engine; its screen, #929) |
| List of one type | `#/list/role` | — | existing in Catalog and Tables |
| Views: elements, RACI, tree, organization, register, heatmap, risk–control matrix | `#/view/raci` | process or repository scope | existing, as dialogs |
| Map | `#/map/<id>` | Canvas, List | existing |
| Results of a process | `#/results/<slug>` | — | existing, as a dock |
| Coming: board of indicators (#911), SIPOC and impact (#912), document and application maps (#916), product and data maps (#917), versions and comparison (#918), quality records (#919) | `#/view/…`, facet or section | | planned |

An address names a document. What is selected in it is a second part, `#/process/check-in?sel=Task_Pay`, or `?sel=node:<id>` in a map, so a link can point at a step. The words are the types of the engine (`CATALOG_TYPES`), not translated.

New work has a place without a new menu: a KPI, an attachment (#913) or a version is a **section** in the inspector and in the page of its object; a new map or list is a **view**; the manual (#914) is an **export**.

## 2.3 Selection, opening and going back

1. **One selection** for the whole window. A shape, its row in a table, its cell in the matrix and its pin on the heatmap are the same object.
2. **A click selects, a double click or Enter opens.** In the Repository panel and in search, one step opens, because that is what those lists are for.
3. **Every reference is a link.** The risk of a task, the control of a risk, the owner of a system. Clicking one shows it in the inspector and leaves a trail above its name to return. ⌘-click opens its page.
4. **A list that sends you somewhere stays put.** “Uses of Receptionist” keeps its subject while you visit its rows; it changes when you select an object elsewhere.
5. **Back and Forward** move through documents and the selection each one had (50 steps, the limit `trail.ts` already has for maps). In the browser they are the browser's own Back and Forward, through the History API.

## 2.4 Where one lands

| Situation | Lands on |
|---|---|
| A file opened before | the document, layout and selection it had |
| A file with one process | its diagram, in Model |
| A file with many processes, first time | Home: what to continue, what to fix, the list of processes with its filter |
| 200 processes | the same Home; processes grouped by area in the Repository panel, never 200 tabs |
| Nothing | “Start the repository”: new process, import BPMN, import from Excel, open an example |

Areas come from the groups of the main map (maps and groups exist; using them here is new). A repository without a map lists its processes by name.

## 2.5 One place for each question

| Question | Place | Today |
|---|---|---|
| Where is…? How do I…? | **⌘K**: processes, catalog objects, elements of every process, views and commands, in that order | ⌘K knows commands and the elements on screen only |
| What is wrong? | **Problems**: one list for the repository, with the place and the fix in the row; the count is always in the status bar | five places |
| What is this for? | **Help**: names and explains what the pointer or the focus is on, in a panel or in the status bar | tooltips |
| What uses it? | **Where used** | end of the catalog form |

## 2.6 Words

| English | Spanish | Used for |
|---|---|---|
| Layout | Disposición | the arrangement of panels for a kind of work |
| Panel | Panel | — |
| Open, Go to | Abrir, Ir a | “Open” gives a document; “Go to” only appears in ⌘K |
| Uses | Usos | never “references” in the interface |
| Owner / Responsible | Dueño / Responsable | of an object / of an activity (the R of RACI) |
| Fix | Arreglo | the action in a problem's row |
