# 6. Measurements and outline

## 6.1 The counting rule

- **Action:** one deliberate input: a click, a double click, a drag, a shortcut, or giving a value to one field (including the click that enters it, the typing and the Enter that accepts it). One more per page scrolled to reach something out of sight. Reading and moving the pointer count zero.
- **Change of surface:** the region acted on is not the one of the previous action.
- **Diagram covered:** times a modal covers it. ⌘K is one.
- **Start:** 1440 × 900, English, repository open, the process on screen, nothing selected, default arrangement. In B “the process on screen” is its page. T4 starts with a finished run.
- The shortest route is counted, for today and for the prototypes.

Every task is performed by a script that checks that it ended where it should: [`measure-today.mjs`](tools/measure-today.mjs) on the app, [`measure-prototypes.mjs`](tools/measure-prototypes.mjs) on the prototypes. Counts say how much one has to do, **not** how long it takes, how easy it is to find, or how often one errs. That needs people, and no one new has used these prototypes yet. Today's figures use the app's demo and the web tests' hotel; the prototypes an extended hotel with the same names.

## 6.2 The ten tasks

Actions / changes of surface / diagram covered.

| Task | Today | **A · Studio** | B · Library | C · Two rooms |
|---|---:|---:|---:|---:|
| T1 Add a task after another and name it | 3 / 0 / 0 | **3** / 1 / 0 | 4 / 2 / 0 | 3 / 1 / 0 |
| T2 Give an activity a duration and run | 5 / 1 / 0 | **3** / 1 / 0 | 4 / 2 / 0 | 3 / 1 / 0 |
| T3 Run and read where cases wait most | 1 / 0 / 0 | **1** / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| T4 Compare with another scenario, by activity | 3 / 2 / 0 | **2** / 1 / 0 | 2 / 1 / 0 | 2 / 1 / 0 |
| T5 See all a role does and open one activity | 4 / 2 / 1 | **3** / 2 / 1 | 3 / 2 / 1 | 3 / 2 / 1 |
| T6 Visit three places where a role is used | 12 / 6 / 3 | **5** / 3 / 1 | 7 / 6 / 1 | 7 / 2 / 1 |
| T7 Highest risk with no residual level: assess it | 6 / 3 / 1 | **4** / 3 / 0 | 4 / 3 / 0 | 5 / 4 / 0 |
| T8 Activity with nobody responsible: give it one | 8 / 3 / 1 | **2** / 2 / 0 | 2 / 2 / 0 | 2 / 2 / 0 |
| T9 Open one process of 200 by name | 6 / 2 / 1 | **2** / 1 / 1 | 2 / 1 / 1 | 2 / 1 / 1 |
| T10 From a task to its risk, its control, and back | 8 / 3 / 1 | **4** / 1 / 0 | 5 / 3 / 0 | 4 / 1 / 0 |
| **Total** | 56 / 22 / 8 | **29** / 15 / 3 | 34 / 22 / 3 | 32 / 15 / 3 |

**Worse or no better in A:**

- **T1** takes the same three actions and one more change of surface: the prototype names the new task in the inspector. The real one should keep typing on the shape, as bpmn-js does today; then it is 3 / 0 / 0.
- **T3** was already one action.
- **T5** and **T6** still cover the diagram once, with search. From the Repository panel they do not, at one or two actions more.
- **T7** changes surface as often as today.
- **A shape that is not among the frequent ones:** with a 720 px high window the Shapes panel shows six shapes, so it takes a scroll or typing in its filter; today the palette shows more at once.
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
| 0. Gate | an independent critic; the owner looks at the prototypes; one or two people who never saw Lila try T1, T5 and T8 | S | finding late that a newcomer gets lost | `Design gate: PASS` |
| 1. Foundations | shell out of `App.tsx`; `lila.interfaz`; `Selection` and `go`; nine views without their dialog; derived colours | L | regressions in the classic interface, with `App.tsx` at 4,702 lines | the classic interface passes all its tests and looks the same |
| 2. Studio frame | dock, documents, history, Model, Simulate and Results | L | unmounting bpmn-js; detached windows | [`check-studio.mjs`](tools/check-studio.mjs) translated to the app passes; T1–T4 as in 6.2 |
| 3. Repository in Studio | Repository panel, inspector for objects, pages, search, Problems, Repository, Risks and Read | L | search speed with 14,000 elements | T5–T10 as in 6.2 on the 200-process repository |
| 4. Finish | keyboard everywhere, Help, saved layouts, seven themes, Spanish, 200 % zoom, reader with VoiceOver | M | the details that make it feel finished are left for later | the tables of [part 4](04-computer.md) hold in the app |
| 5. Decide | Studio as default? | S | keeping two interfaces costs in every later epic | the owner decides |
| — Phone | not planned; Steps and Detail would come first | L | behaviour of installed web apps on iPhone | — |

After phase 1 one can stop and still have gained: its pieces are also direction C.
