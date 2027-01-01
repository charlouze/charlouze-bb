# Roadmap

The **roadmap** is the project's reminder of what to do next: one GitHub issue, always open, that gives the **objective** and the **path** to it, the issues that lead there, in order. It is a reminder, not an inventory: an issue that does not serve the objective stays off it, and the human may take any other issue without changing it.

## The issue

- **Its label** is `roadmap`, fixed, and its only one: no triage role, no category. An open issue that carries it is the roadmap.
- **Its title** is "Roadmap" in the documents language (in French: "Feuille de route").
- **Who writes what.** `/roadmap` alone writes the objective, `Next` and the order of the path, with the human. `/triage` writes only in `Path` and `To discuss`, alone, as **Upkeep by the triage** says. Whoever else writes in this issue leaves the objective, `Next` and the order as they stand.

## The body

Tools read this form: keep the headings, `Done when:`, `Why:`, `After:`, `After framing:` and `none` in English, as they are, and write the rest in the documents language.

```markdown
## Objective

<one or two sentences>

Done when: <what shows that it is reached>

## Path

1. #527 <title>
   - Why: <reason>
2. #523 <title>
   - Why: <reason>
   - After: #526
   - After framing: #527, #531

## Next

- <a later objective, in one line>

## To discuss

- <a point to call into question, with its issues>
```

- **`Objective` and `Path`** are always there; an empty path says `none`. **`Next` and `To discuss`** are there only when they hold something.
- **`Why`** is on every line of the path.
- **`After`** waits for the delivery of the issues it cites, **`After framing`** for their framing: that they carry the `ready-for-agent` role's label (`docs/agents/triage-labels.md`). Each is there only when there is such a wait, and stays in this body: declare no native blocker for it.

## What the path cites

Each parent already orders what it holds, so a line cites the parent:

- a change spec, a lot, a ticket without a parent, or an open `/wayfinder` map, whose single line stands for all it holds, its change specs included;
- never a sub-ticket, with one exception: a change spec, planned or written, of a closed map.

## The order

An issue comes after what it waits for. Then, from the first criterion to the last:

1. it leads to the objective;
2. it unblocks other issues;
3. it is a bug that gets in the way of use, or the continuation of recent work;
4. it is the oldest.

A path of more than ten lines or so means an objective too wide: tighten it, or split it and move the rest to `Next`. The human may keep the long path.

## Upkeep by the triage

`/triage` keeps the roadmap up to date without asking anything. The objective, `Next`, the reasons already written and the points already in `To discuss` stay word for word, and the lines that remain keep their order: whatever you would change there is a point of `To discuss`.

When several open issues carry the `roadmap` label, leave them all as they are, and give the `/roadmap` command in the report, in a code block of its own.

Read the roadmap, then the state of each issue it cites, and its closing reason when it is closed (the `## Closing reasons` section of `docs/agents/triage-labels.md`): on GitHub, `gh issue view --json stateReason`, and the GraphQL field `duplicateOf` for the issue that carries a duplicate. Then, in this order:

1. **Follow the duplicates.** Where a line or a wait cites an issue closed as a duplicate, it cites the issue that carries it instead. A line whose carrier is an open sub-ticket cites the parent that **What the path cites** gives. A line whose new issue already has one goes.
2. **Replace by the lot.** A ticket that joined a lot in this session gives its line to the lot, at the first rank that the lot or one of its tickets held. The lot has a single line, which takes the reasons and the waits of those it replaces. The waits on the ticket now cite the lot.
3. **Remove** each line whose issue is closed, done or not. One exception: a closed map keeps its line while one of its change specs, planned or written, is open, since their order is agreed with the human.
4. **Clear the waits**, by the state of each issue waited for. A line never waits for itself, nor twice for the same issue.

   | Issue waited for | `After` | `After framing` |
   |---|---|---|
   | open, with the `ready-for-agent` role's label | stays | cleared |
   | open otherwise | stays | stays |
   | a map, closed as completed | stays, until `/roadmap` moves it to the map's change specs | cleared |
   | any other, closed as completed | cleared | cleared |
   | closed as not planned | stays, for step 6 | stays, for step 6 |

5. **Insert** what serves the objective among the tickets triaged in this session, ready or still to be framed, and the lots they formed or joined, when the path does not cite it yet. **What the path cites** holds: a ticket in a lot enters by its lot, and one in `needs-info` stays out. Each new line comes after what it waits for, at the rank **The order** gives it, with its reason and its waits.
6. **Put to discussion** in `To discuss`, each in one line with its issues, unless a point there already says it:
   - a wait on an issue closed as not planned;
   - a closed map that a line or an `After` still cites;
   - a disagreement with the objective or the order;
   - a serious bug triaged in this session that is foreign to the objective;
   - an empty path;
   - an objective that seems reached;
   - a path longer than **The order** allows, when this pass inserted a line: otherwise the human already chose to keep it long.

Read the issue again just before writing. When it changed since you read it, start again from its new text. When nothing is to change, write nothing.

Done when every issue the path cites, in a line or a wait, has been held against these six steps, and every ticket triaged and lot formed or grown in this session against steps 2, 5 and 6.
