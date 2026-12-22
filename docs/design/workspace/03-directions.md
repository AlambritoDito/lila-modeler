# 3. Three directions

They differ in structure: what is a place, what surrounds it, and what stays on screen when one moves. All three use the same content, the same architecture ([part 2](02-architecture.md)) and the same visual rules, so a comparison is about structure only. Each is one HTML file that opens by itself; “Prototype” in the bottom right corner switches content, language, theme and state.

| | A · Studio | B · Library | C · Two rooms |
|---|---|---|---|
| | ![A](img/directions/a.webp) | ![B](img/directions/b.webp) | ![C](img/directions/c-model.webp) |
| Prototype | [a-studio.html](prototypes/a-studio.html) | [b-library.html](prototypes/b-library.html) | [c-two-rooms.html](prototypes/c-two-rooms.html) |
| The idea | A workbench: documents in the centre, panels docked around, one layout per kind of work | A book: everything is a page, the diagram is a section of its process | Two rooms: today's modeler, and a repository room beside it |
| Diagram and repository at once | yes | no, one page at a time | no, one room at a time |
| Closest to | Ableton Live, Premiere | ADONIS, a wiki | today's app |

More: [B, editing](img/directions/b-edit.webp), [C, repository](img/directions/c-repository.webp).

## 3.1 What the studied tools do, and what is taken

Read in public documentation; nothing of their look or assets is used.

| In the tool | Why it works | Here |
|---|---|---|
| Premiere: panels dock, group and resize; dropping on an edge splits, on the middle groups [1] | the drop target says the result before letting go | the same two outcomes, with their name on the target |
| Premiere: a workspace per task, and “Reset to Saved Layout” [1] | one may rearrange without fear | six layouts, Reset, and Save as |
| Premiere: one key fills the window with the panel in use [1] | a small panel is acceptable if it can be large for a moment | ⌥⇧F. Premiere's `` ` `` is a dead key on Spanish keyboards |
| Live: two main views of one set, switched with a key; the browser and detail views show and hide [2] | the work does not change, only the angle | changing layout keeps document and selection |
| Live: detail views at the bottom follow what is selected [2] | depth without opening anything | Inspector and bottom panels follow the one selection |
| Live: Info View explains whatever the pointer is over [3] | learning happens in place | Help panel; the status bar carries it when the panel is closed. It also follows the keyboard focus |
| Live: a menu and keys to move the focus between views [4] | the tool is usable without a mouse | F6 visits every region |

**Not taken:** free floating panels inside the window (they cover the work), more than two groups per dock, and an interface of unlabelled icons. Lila's readers are not all full-time operators.

[1] Adobe, *Workspaces in Premiere*, learn.adobe.com/premiere-pro/using/workspaces.html (the page refused an automated reader; read through the extract of a search engine). [2] Ableton Live 12 manual, *Live Concepts*. [3] *First Steps*. [4] *Accessibility and Keyboard Navigation*, all at ableton.com/en/live-manual/12/.

## 3.2 Compared

The ten tasks, in actions, measured on the prototypes ([part 6](06-measurements.md)).

| | Today | A | B | C |
|---|---:|---:|---:|---:|
| Modelling and simulation (T1–T4) | 10 | 9 | 11 | 9 |
| Repository (T5–T10) | 44 | 20 | 23 | 23 |
| Total | 54 | **29** | 34 | 32 |
| Canvas at 1280 × 720 | 48 % | 45 % | 51 % | 53 % |
| Canvas at 1440 × 900 | 54 % | 52 % | 57 % | 59 % |

Most of the gain, in all three, comes from the architecture: links, search and a list of problems with its fix. Modelling and simulation hardly change (10 to 9). **C gets 22 of the 25 actions that A saves.** The case for A is therefore not the count. The judgements below are ours, not measured with people:

| For whom | Best | Why |
|---|---|---|
| Someone who only reads the repository | **B** | one thing on screen, words before tools |
| Someone new to modelling | **C** | nothing moves; fewest regions |
| Someone who models, documents and simulates the same process | **A** | sees the diagram, its table, its uses and its problems together; in B and C each one replaces another |
| Whoever builds the next nine epics | **A** | each has a place that exists already: a panel, a section, a view |

## 3.3 Recommendation: A, with two things from B

**Build A · Studio.** Reasons, in order:

1. The product promises to be modeler, simulator and repository **in one**. Only A shows two of them at the same time with one selection. B and C make the user switch, which is what today's dialogs do, more gently.
2. It is where the app was already going. Simulate and Results are docks today and are its best part; A extends that to the rest instead of adding a second model.
3. It is what the owner asked for, and the structure supports it on its own merits.

Taken from B: **object pages** as documents, and a **Read** layout that opens on the card of the process with a single panel. A reader never needs to learn docking.

**What it costs**

- The most code of the three: a dock manager with its keyboard and its memory. Estimated in [part 6](06-measurements.md#64-phased-outline--not-started).
- The canvas loses 2–3 points at 1280 and 1440 against today with both docks open. Closing them gives 74–82 %, a key each.
- A newcomer meets more regions than in C. Answered by six ready-made layouts, Reset, and Help; not proven until someone new uses it.
- Panels can be lost by moving them. Hence no floating, at most two groups per dock, and Reset one click away.

**When to choose otherwise:** if only one session can be spent on the interface, C is the better use of it, and it is also the first phase of A: turning each dialog into content that can live anywhere is the same work.
