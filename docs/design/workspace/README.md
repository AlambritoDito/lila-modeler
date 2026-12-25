# Interface proposals: computer and phone (#915)

**Proposals, not product.** Nothing in the app changed. Every screen here is a prototype with invented content and sample figures; planned content is marked on screen with its issue, and [part 4](04-computer.md#47-what-exists-what-is-planned-what-is-new) lists what is new.

## In three minutes

**The problem.** Lila has a good simulator and a good repository, but the repository lives in a File menu: nine views, each a dialog that covers the diagram, closes when a link is followed and starts over. Search does not know the other processes. Ten frequent tasks take **54 actions** and cover the diagram 8 times. [Audit →](01-audit.md) (At the audit's commit; [today's count is lower](06-measurements.md#62-the-ten-tasks).)

**The proposal for the computer: A · Studio.** A workbench in the way of Ableton Live or Premiere. The document in the centre; docked, resizable panels around it; a layout for each kind of work; one selection shared by everything. In the prototype the same ten tasks take **29 actions**; that is the target for the build, not yet a result. [Prototype](prototypes/a-studio.html) · [Detail →](04-computer.md)

![Model](img/computer/model-light-1440.webp)

| | |
|---|---|
| ![Results, comparing two scenarios](img/computer/results-compare-dark.webp) | ![Risks: register and heatmap](img/computer/risks-light.webp) |
| Results: two scenarios on the same diagram, with the replay | Risks: register, heatmap and inspector on one selection |
| ![Repository](img/computer/repository-light.webp) | ![Diagram and table](img/computer/model-beside-1920.webp) |
| Repository: who uses a role, while working | Diagram and table side by side |

**Why this one.** Three directions were built and measured. B, page by page, is best for someone who only reads. C, today's modeler with a repository room, is the cheapest and gets most of the saving (32 actions). A is recommended because it is the only one that shows modeler and repository **at the same time**, which is what replacing two products with one means; it takes B's object pages and a reading layout. [Comparison →](03-directions.md)

**What it costs.** The most code of the three; 2–3 points less canvas than today with both side docks open (a key closes them); more regions for a newcomer. No new UI framework. The classic interface stays intact and default; Studio is a second mode one can leave.

**The proposal for the phone.** Not a small desktop: for reading, checking and leaving notes for a colleague or an agent. A process is read as steps, or walked on the diagram one readable step at a time, even with 70 elements. No diagram editing. [Prototype](prototypes/phone.html) · [Detail →](05-phone.md)

| | | | |
|---|---|---|---|
| ![Continue](img/phone/home.webp) | ![Steps](img/phone/steps.webp) | ![Walking the diagram](img/phone/diagram.webp) | ![Notes](img/phone/notes-offline-dark.webp) |

**Not known yet.** No person new to Lila has tried this (two or three must before it leaves preview); the counts say how much one does, not how easy it is. The phone was tried in an emulated browser, not in a real one. No screen reader was used.

## Parts

1. [Audit of the app as it is](01-audit.md)
2. [Information architecture](02-architecture.md)
3. [Three directions](03-directions.md): [A · Studio](prototypes/a-studio.html), [B · Library](prototypes/b-library.html), [C · Two rooms](prototypes/c-two-rooms.html)
4. [Computer, in detail](04-computer.md): panels, sizes, docking, memory, dialog by dialog, states, scales, contrast, keyboard, how to build it, eleven binding requirements
5. [Phone, in detail](05-phone.md)
6. [Measurements and phased outline](06-measurements.md), not started
7. [Coverage](07-coverage.md): where every command, view, field and dialog of today goes

## Opening the prototypes

Download the file and open it in a browser; each is self-contained and works offline. GitHub shows its source, not the page. **Prototype** (bottom right; on the phone, at the end of the first screen) switches between the hotel, 200 processes and an empty repository, English and Spanish, seven themes, three densities, long names, loading and error.

They are generated: edit `prototypes/src/`, then run `node docs/design/workspace/tools/assemble.mjs`. The other scripts in `tools/` need `PLAYWRIGHT_CORE` and `CHROME`: `measure-*.mjs` (tasks), `check-studio.mjs` (behaviour), `check-craft.mjs` (contrast, targets, text), `check-history.mjs` (the undo of part 4, on bpmn-js and 200 processes), `history-model.mjs` (its rules are now `apps/web/src/studio/historia/`, with their random sequences; it only says where), `shots.mjs` (images).
