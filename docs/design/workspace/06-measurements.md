# 6. Measurements and outline

## 6.1 The counting rule

- **Action:** one deliberate input: a click, a double click, a drag, a shortcut, or giving a value to one field (including the click that enters it, the typing and the Enter that accepts it). One more per page scrolled to reach something out of sight. Reading and moving the pointer count zero.
- **Change of surface:** the region acted on is not the one of the previous action.
- **Diagram covered:** times a modal covers it. ⌘K is one.
- **Start:** 1440 × 900, English, repository open, the process on screen, nothing selected, default arrangement. In B “the process on screen” is its page. T4 starts with a finished run.
- The shortest route is counted, for today and for the prototypes.
- **Ties:** of the routes with the fewest actions, the one with the fewest changes of surface; then, the one that covers the diagram least. Ties were looked for in today's figures as counted again below, and in A for T5 and T6, where its script has two routes. The other figures of the prototypes, and those at `7ee7ff80`, come from one route each: no tie was looked for.
- **What a person knows beforehand:** how the interface works, and the names the task gives: the role in T5, T6 and T8, the process in T9, the task that T10 starts from. Any other name may be used once the screen has shown it **as what the task asks for**: an activity as a use of that role or as one with nobody responsible, a risk as a risk of that task or as one with no residual level, a control as a control of that risk. “Greet guest” on the diagram does not say that the Receptionist does it.
- **Equal points:** in T2 the activity has a constant duration in every version; in T4 the task ends when the second diagram shows the change of each activity; in T10 the first action is to click the task, and its risk is opened before the control, as its words say.

Every task is performed by a script that checks that it ended where it should, T8 also that it opened the task and not its neighbour: [`measure-today.mjs`](tools/measure-today.mjs) on the app, [`measure-prototypes.mjs`](tools/measure-prototypes.mjs) on the prototypes. Counts say how much one has to do, **not** how long it takes, how easy it is to find, or how often one errs. That needs people, and no one new has used these prototypes yet. Today's figures use the app's demo and the web tests' hotel; the prototypes an extended hotel with the same names.

## 6.2 The ten tasks

Actions / changes of surface / diagram covered. The figures of the proposal: today's are of commit `7ee7ff80` ([audit](01-audit.md)).

| Task | Today at `7ee7ff80` | **A · Studio** | B · Library | C · Two rooms |
|---|---:|---:|---:|---:|
| T1 Add a task after another and name it | 3 / 0 / 0 | **3** / 0 / 0 | 4 / 1 / 0 | 3 / 0 / 0 |
| T2 Give an activity a duration and run | 4 / 1 / 0 | **3** / 1 / 0 | 4 / 2 / 0 | 3 / 1 / 0 |
| T3 Run and read where cases wait most | 1 / 0 / 0 | **1** / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| T4 Compare with another scenario, by activity | 2 / 1 / 0 | **2** / 1 / 0 | 2 / 1 / 0 | 2 / 1 / 0 |
| T5 See all a role does and open one activity | 4 / 2 / 1 | **3** / 2 / 0 | 3 / 2 / 1 | 3 / 2 / 1 |
| T6 Visit three places where a role is used | 12 / 6 / 3 | **5** / 2 / 0 | 7 / 6 / 1 | 7 / 2 / 1 |
| T7 Highest risk with no residual level: assess it | 6 / 3 / 1 | **4** / 3 / 0 | 4 / 3 / 0 | 5 / 4 / 0 |
| T8 Activity with nobody responsible: give it one | 8 / 3 / 1 | **2** / 2 / 0 | 2 / 2 / 0 | 2 / 2 / 0 |
| T9 Open one process of 200 by name | 6 / 2 / 1 | **2** / 1 / 1 | 2 / 1 / 1 | 2 / 1 / 1 |
| T10 From a task to its risk, its control, and back | 8 / 3 / 1 | **4** / 1 / 0 | 5 / 3 / 0 | 4 / 1 / 0 |
| **Total** | 54 / 21 / 8 | **29** / 13 / 1 | 34 / 21 / 3 | 32 / 14 / 3 |

**Today, counted again** at `39d11667` with `measure-today.mjs`. Classic has gained shorter routes since `7ee7ff80`, so there is less for Studio to save:

| Task | Today | What made the difference | A saves (at `7ee7ff80`) |
|---|---:|---|---:|
| T1 | 3 / 0 / 0 | — | 0 (0) |
| T2 | 4 / 1 / 0 | — | 1 (1) |
| T3 | 1 / 0 / 0 | — | 0 (0) |
| T4 | 2 / 1 / 0 | — | 0 (0) |
| T5 | 3 / 2 / 1 | the object card, from ⌘K (#1010) | 0 (1) |
| T6 | 6 / 4 / 1 | the object card (#1010) says where the three uses are and opens the one in Check-out; the other two are on the diagram behind the Check-in tab, which the script of the proposal did not use | 1 (7) |
| T7 | 6 / 3 / 1 | — | 2 (2) |
| T8 | 7 / 3 / 1 | the repository summary lists the activities without a responsible (#1026) | 5 (6) |
| T9 | 4 / 2 / 1 | the process card opens any process by name (#980) | 2 (4) |
| T10 | 6 / 3 / 1 | the object card, where the control of a risk is a link (#1010); the name of the risk is read in the task | 2 (4) |
| **Total** | **42 / 19 / 6** | | **13 (25)** |

The prototype scripts were not searched again for shorter routes. In B and C, clicks on the diagram may shorten T6.

**These gains are targets, not results.** The prototypes have their data ready, search answers at once, and no real modeler or engine is behind them. The app proves them, or not, at the end of phases 2 and 3 with the same script.

**Worse or no better in A:**

- **T1, T3, T4 and T5** take what they take today (T5 took one more at `7ee7ff80`); T2 saves one action, the click on “Edit in Times”. The saving is in the repository, T5 to T10: 32 actions to 20 (44 to 20 at `7ee7ff80`).
- **T5 is a tie although it is a repository task.** The epic (#915) asks that those take fewer actions than today; against today's object card, T5 does not in any of the three prototypes.
- **T5** and **T6** in A are counted with the mouse, from the Repository panel. With search they take the same 3 and 5 actions, but cover the diagram once, as today, and T6 changes surface once more (3 / 2 / 1 and 5 / 3 / 1); the script measures both ways.
- **T7** changes surface as often as today.
- **In all,** against today A takes 29 actions for 42, changes surface 13 times for 19 and covers the diagram once for 6.
- **A shape that is not among the frequent ones:** with a 720 px high window the Shapes panel shows about six shapes, so it takes a scroll or typing in its filter; today the palette shows more at once.
- **Two docks open leave less diagram** than today at 1280 and 1440:

| Share of the window for the diagram | 1280 × 720 | 1440 × 900 | 1920 × 1080 |
|---|---:|---:|---:|
| Today, Model | 48 % (723 × 608) | 54 % (883 × 788) | 64 % (1363 × 968) |
| A, both side docks | 45 % (744 × 559) | 52 % (904 × 739) | 61 % (1384 × 919) |
| A, side docks closed | 74 % | 79 % | 82 % |
| B, editing | 51 % | 57 % | 66 % |
| C, modeler | 53 % | 59 % | 68 % |

It is slightly wider and 49 px shorter: tabs, document bar and the closed bottom dock.

## 6.3 On the phone

There is nothing to compare for most tasks, because today's viewer does not show the data. In the prototype, counted by hand with the same rule: reading who does a step, none once in the process (**impossible today**); going from a step to its risk, 2; opening one process of 200 by name, 3; continuing after an interruption, 1 (today the file has to be opened again).

## 6.4 Phased outline — NOT STARTED

Nothing below exists. Size is relative: **S** one issue, **M** two to four, **L** five or more. The classic interface stays whole and default until the owner says otherwise.

| Phase | Contents | Size | Main risk | Done when |
|---|---|---|---|---|
| 0. Gate | an independent critic; the owner looks at the prototypes | S | building the wrong thing | `Design gate: PASS` |
| 1. Foundations | shell out of `App.tsx`; `lila.interfaz`; `Selection` and `go`; nine views and the process card without their dialog; derived colours | L | regressions in the classic interface, with `App.tsx` at 4,745 lines | B1 and B2 of [4.9](04-computer.md#49-requirements-for-the-build) |
| 2. Studio frame | dock, documents, one undo, Model, Simulate and Results | L | unmounting bpmn-js; detached windows | [`check-studio.mjs`](tools/check-studio.mjs) translated to the app passes; T1–T4 as in 6.2; B3, B5, B6, B8, B10, B11 |
| 3. Repository in Studio | Repository panel, inspector for objects, pages, search, Problems, Repository, Risks and Read | L | search speed with 14,000 elements | T5–T10 as in 6.2 on the 200-process repository; B4, B7; every row of [part 7](07-coverage.md) |
| 4. Finish | keyboard everywhere, Help, saved layouts, seven themes, Spanish, 200 % zoom, reader with VoiceOver | M | the details that make it feel finished are left for later | the tables of [part 4](04-computer.md) hold in the app; B9, before Studio is offered beyond preview |
| 5. Decide | Studio as default? | S | keeping two interfaces costs in every later epic | the owner decides |
| — Phone | not planned; Steps and Detail would come first | L | behaviour of installed web apps on iPhone | — |

After phase 1 one can stop and still have gained: its pieces are also direction C.
