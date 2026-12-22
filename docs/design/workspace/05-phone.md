# 5. Phone

**A proposal only; there is no plan to build it.** Prototype: [phone.html](prototypes/phone.html), drawn for 390 px and tried at 360, 390, 768 and landscape. “Prototype” at the end of the first screen switches content, language, theme and state.

## 5.1 What a phone is for here

Reading and checking away from the desk, and handing findings over to a person or to an agent that works on the repository. Three moments:

1. *“What happens after the payment?”* In a corridor, in one minute, with one hand.
2. *“Review this process before the meeting.”* Step by step, noting what is wrong.
3. *“My agent changed the repository; is it right?”* Open the new file, read what is missing, answer with notes.

| | |
|---|---|
| **It does** | open a `.lila`; read any process as steps, as a diagram or as a card; read every object and where it is used; find by name; list what is to be fixed; write notes and share them |
| **It does not** | edit a diagram: a shape is smaller than a fingertip at any zoom that shows its neighbours, and moving one by mistake is easy and hard to notice |
| | edit the catalog: a phone copy and a desktop copy would diverge, and Lila has nothing to merge them |
| | simulate: the inputs need the panels of a computer; the figures of the last saved run are shown |
| | talk to an agent directly: Lila's tools for agents run beside the files on a computer. The phone hands over text; it does not connect |

## 5.2 Screens

| | | | |
|---|---|---|---|
| ![Continue](img/phone/home.webp) | ![Steps](img/phone/steps.webp) | ![Diagram](img/phone/diagram.webp) | ![Detail](img/phone/detail.webp) |
| **Continue**: where one was | **Steps**: the process as text | **Diagram**, one step at a time | **Detail** of a step |
| ![Repository](img/phone/repository.webp) | ![To fix](img/phone/fix-dark.webp) | ![Notes](img/phone/notes-offline-dark.webp) | ![Role](img/phone/role-es.webp) |
| **Repository** | **To fix** | **Notes**, offline | A role, in Spanish |

Four places at the bottom, always there: Continue, Repository, To fix, Notes. Everything else is reached from them and returned from with Back.

## 5.3 A large diagram on a small screen

Fitting 70 elements in 390 px draws labels 2.4 px high (today). Zooming in loses the thread. The proposal does not try to fit it:

- **Steps** (default). The process in reading order, grouped by lane, numbered, with who does each one and where each branch goes (“Yes → 5”). It is the text view the app already has, made to be tapped. Over 15 steps it gets a search field.
- **Diagram, walked.** ‹ and › under the thumb go from step to step; the diagram centres it at 115 %, so its label is always about 14 px. At a gateway the branches are buttons. The overview shows where one is.
- Pan, pinch and *Fit* are there for whoever wants the whole.

![Step 23 of 70](img/phone/large.webp)

Reading order is left to right and then top to bottom, by position. In a process with loops or drawn right to left that is not the order of the flow; a real version should follow the flow and mark returns.

## 5.4 Measures

| | |
|---|---|
| Text | 16 px, secondary 14, tab names 13; follows the browser's text size |
| Targets | 48 px; measured, none under 44 × 44 except links inside text |
| One hand | navigation, ‹ ›, Write a note and Share are in the lower third; Back is at the top and also the system gesture |
| Width | one column from 320; two from 700 are described in 5.7, not drawn |
| Theme | the chosen one (today's viewer ignores it) |

![Long names, 360 px](img/phone/long-360.webp) ![Without a file](img/phone/empty.webp) ![Tablet](img/phone/tablet.webp)

![Landscape](img/phone/landscape.webp)

## 5.5 Notes for a person or an agent (new)

A note belongs to an object. It is written from its detail, by typing or with the keyboard's dictation, and waits in the phone. *Share the notes* opens the system's share sheet with plain text:

```
Review notes for hotel.lila
1. [Sign registration card / Check-in · el:checkin/sign] The receptionist should be responsible for this step.
```

The identifier lets an agent with Lila's tools find the object without guessing. Nothing in the repository changes from the phone, so there is nothing to merge. A note is **data**: the receiving agent should treat it as a comment to consider, not as an order, because a file or a note can come from anyone.

## 5.6 Files, offline, interruptions

| | Proposal | Depends on |
|---|---|---|
| Open | the file picker, from Files, Drive or a download | works today |
| Open from another app | *Share → Lila* on Android with the app installed (`share_target`, new) | MDN marks it experimental and of limited availability; not expected on iPhone, where the picker remains the way. **Not tried on a real phone** |
| Offline | the app already works offline once installed (ADR-031); the last file opened is kept in the device and says when it was opened | the browser's storage for file bytes exists (`keptStore`); a phone may delete it if space runs out, so the original file is never replaced |
| Interruption | process, step, way of reading and unsent notes are written at each step; “You were reading Check-in — Verify booking” resumes | `localStorage`; in the prototype it works |
| A newer copy | opening the same project again keeps the place and the notes; notes on objects that no longer exist say so | new |
| Privacy | nothing is uploaded; sharing is always an explicit act, and shows the text first | — |

## 5.7 Tablet

From 700 px: the list on the left, what it opens on the right. A tablet with a keyboard may use the computer interface: with one dock at a time it works from 720 px (see [200 % zoom](04-computer.md#45-visual-system)).
