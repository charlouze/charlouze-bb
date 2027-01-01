# Change spec

These instructions complete `/to-spec`. Its steps and its template hold; this file adds the origin ticket, which the change spec is written in, four sections, `Contexts`, `Spec delta`, `ADRs` and `Risks`, a `Validated choices` subsection, a flag by exception, the grids, and the human's review of the blocks, the ADRs, the design choices and the place of publication before publishing. Section headings stay in English, like the template's.

Take up the terms and the ADRs a grilling settled: reread the list a grilling ticket of `/wayfinder` carries in the comment that resolves it, even in another session; after any other grilling, take up the list from the conversation. The terms become blocks of the `Spec delta`, on the glossary of their context; the ADRs go to the `ADRs` section.

## The origin ticket

An **origin ticket** is a ticket the work of a change spec started from. The change spec is written in the first one named, so that one ticket goes from the idea to the delivery and the links to it stay good.

- **Which one.** The ticket the human gives (`/to-spec <ticket>`), which always wins over the session; otherwise the one this session's grilling started from. Several given, or several behind the grilling, are all origin tickets: the first one named becomes the change spec, and the others on the same subject close as its duplicates.
- **What is never one.** An issue labelled `lot`, or with a `wayfinder:` label: a map or one of its decision tickets. It informs the change spec, and is never rewritten as one. For a map or a decision ticket, the origin ticket is the map's planned change spec that covers the subject; ask the human which when several could. When the human gives an issue that leads to no origin ticket, there is none: the session's grilling does not supply another.
- **A new issue** is created in two cases only: there is no origin ticket, or the subject is distinct from every origin ticket's. A grilling that gives two change specs rewrites the ticket for the first and creates an issue for the second, unless another origin ticket carries that second subject: it is then rewritten for it.

Before you explore:

1. **Read** each origin ticket and its comments, together with this session's conversation.
2. **Check** that none is already a written change spec, labelled `change-spec`. When one is, tell the human which, and what would become of it, rewritten or closed as a duplicate, and ask whether to go on. Write nothing before the answer.

### From a planned change spec

An origin ticket whose parent is a `/wayfinder` map, labelled `wayfinder:map`, is a **planned change spec**, as `The change specs of the map` in `docs/agents/wayfinder.md` defines it: read that section, which also says when each of its waits is over. One can be written while the map goes on, and in the same way once it is closed. Add to the two steps above:

1. **Read** its map with the decisions it lists, and the resolution of each ticket that blocked it. With the ticket and its comments, they stand for the conversation `/to-spec` starts from.
2. **Check** that no blocker is still open, and that no wait its body gives remains. Otherwise tell the human and ask, as for a written change spec.

## Contexts

A section added to the template, right before `Spec delta`. While you explore, name every context the change touches, with its boundary (what it covers and what it leaves to whom) and its state:

- **with a functional spec**: `docs/contexts/<context>/SPEC.md` exists;
- **new**: no functional spec, and no code within its boundary yet;
- **existing, not adopted**: no functional spec, and code within its boundary.

Search the code within each boundary to check its state, and put every contradiction to the human before writing the draft: code within a context said new, none within one said existing.

The section lists each context with its boundary and its state, and says whether the change creates it, moves its boundary, or adds a term it borrows from another context. A change that touches no context says `none`, and why.

## Spec delta

A section added to the template, right after `User Stories`. It holds the **delta**: the exact text the change writes into the functional specs, the glossaries and the context map, as **blocks**. A block, from a game project:

````md
### D6 — `docs/contexts/expedition/SPEC.md`, `Combat > Melee`

```diff
 L'ouverture de l'arc de frappe, la portée, le sens du balayage et les dégâts
 sont propres au coup.
+
+Un combattant qui a un pouvoir de mêlée porte une arme, que voient tous les
+joueurs. Quand aucun coup ne l'occupe, il tient son arme au repos.
```
````

- **One block, one paragraph.** A block `D<n>`, numbered from `D1` through the change spec, changes one paragraph. Its heading names the file and the section; its `diff` fence gives the exact text: unchanged lines, prefixed with a space, place it; `+` lines add, `-` lines remove.
- **Its file** is a context's `SPEC.md` or `GLOSSARY.md`, in `docs/contexts/<context>/`, or `GLOSSARY-MAP.md` at the repo root. Glossary and map blocks follow the formats of `docs/agents/domain.md`.
- **A block lives here only.** The rest of the change spec, and later its tickets, name it by its number: `D2`. Blocks carry paths: the template's rule against file paths holds for `Implementation Decisions`, not for this section.
- **Write the blocks** after calling the Skill tool with `writing-functional-specs`: every line of a `SPEC.md` block is a line of a functional spec, and its rules apply.
- **The context map.** Creating a context, moving a boundary or adding a borrowed term each gives a block on `GLOSSARY-MAP.md`.
- **A context without a functional spec**, new or existing: its blocks open its `SPEC.md`, with its `Boundary` and only the rules the change touches, its `GLOSSARY.md`, and its line on `GLOSSARY-MAP.md`, creating the map when it is missing.
- **No block**: the section says `none`, and why the change leaves every functional spec, glossary and the map as they are.

## ADRs

A section added to the template, right after `Spec delta`: for each new ADR, its title and its full text in the format of `domain-modeling`, without a number; for each amended ADR, its number, its file, and the exact change of its text in a `diff` fence, like a block. With no ADR, the section says `none`, and why.

## Validated choices

A subsection added to the template's `Implementation Decisions`: the design choices the human validates before publishing. Read `docs/agents/design-choices.md` first.

While you write the draft, hold each decision of the `Implementation Decisions` against its definition of a design choice, and gather here every design choice, one the human settled during the grilling included. The one exception is a choice that an ADR, accepted or in the `ADRs` section, covers whole: it stays in the `Implementation Decisions`, outside this subsection and without a number, and names the ADR.

With no choice to put here, the subsection says `none`, and why.

## Risks

A section added to the template, right after `Out of Scope`: what could go wrong with the change, while it is delivered or once it ships. One item per risk, saying what would reveal it and the fallback when there is one.

## Flag

A **flag** keeps a delivered but incomplete behaviour out of the users' reach until its lift ticket. The change spec gives it no section of its own: the `Implementation Decisions` declare it, the `Spec delta` gates the behaviour in the functional spec, the `Testing Decisions` cover it. It is the exception, for a change whose user stories cannot be delivered by tickets that each, merged alone after their blockers, leave no user facing a half-delivered behaviour.

- **Propose it** to the human before writing the draft: name the parts it would gate and why no slicing delivers them without it. Write the draft with the flag once the human agrees.
- **Declare it** in the `Implementation Decisions`: its name, its default, the parts it gates, and its lift. One flag per change spec; several only when gated parts lift at different times. How the flag is built is a decision of the `Implementation Decisions`, or of a project ADR.
- **Its gating sentence** is the rule that puts the gated behaviour behind the flag, with its default, in that behaviour's functional spec. One block of the `Spec delta` adds it; another, transcribed by the lift ticket, removes it.
- **A flag that outlives its change spec**, lifted on a condition rather than by the change's last ticket: its declared lift is that condition, and its gating sentence states it too.
- **Test both values.** The `Testing Decisions` cover each gated part with the flag on and with it off, so that `main` works either way.

## Before publishing

`/to-spec` writes the spec, then publishes it. Write it as a draft, with the additions above, and take these steps before publishing. Whenever a step changes the draft, bring `Validated choices` up to date with it.

1. **Grids.** Call the Skill tool with `grid-review` on the draft, at the spec hook point, then at the design hook point. Fix in the draft each remark you accept. For each other remark, write the justification that keeps the draft as it is. Done when every remark is fixed or justified.
2. **Review.** Show the human every block of the `Spec delta` together, in full (or its `none` and the reason), then the `ADRs` section in full, then the design choices, then each flag's declaration, then each grid remark left unfixed with its justification, then where the change spec will be published. A justification the human accepts becomes a constraint of the `Implementation Decisions`, stated with its reason, so that no later review raises the remark again; a remark the human upholds is fixed in the draft. Show again what any answer changed. Done when the human has validated the blocks and every flag, accepted the ADRs, ruled on every remark, and seen where the change spec will be published, as it now stands, and when each design choice of the draft either is in `Validated choices` and validated, or names the ADR that covers it whole.
   - **The design choices**: show each choice of `Validated choices` in full, with its number, or the subsection's `none` and the reason. Two kinds take one line, with their source: a choice an answer of the human settled during the grilling, as long as its text still says what that answer settled, and a choice an ADR covers whole.
   - **What validates a choice**: an agreement on the whole validates every choice the human does not contest. An answer that speaks only of some choices validates none of the others: ask about them. A choice that an answer adds or changes is validated once shown as it now stands and accepted.
   - **Where it will be published**, as **Publish** below says: the origin ticket you will rewrite, and each issue you will close as its duplicate, another origin ticket or a lot left without an open sub-ticket; or that you will create a new issue, and why. Give each issue's title and link.
3. **Publish**, as `/to-spec` says, with the `change-spec` label (`docs/agents/triage-labels.md`, `## Kinds`), which you create on the issue tracker when it is missing.
   - **Where**: in the origin ticket, or in a new issue in the two cases `The origin ticket` gives.
   - **In the origin ticket**, in this order:
     1. Reread every origin ticket, and the blockers and the map of a planned change spec: other sessions may have changed them since. When one has become a written change spec, ask the human as at the start. When a change bears on the draft, or on where you told the human it will be published, correct it and take the steps above again on what changed.
     2. Take each origin ticket on the change spec's subject that is a sub-ticket of a lot out of that lot: remove it from the lot's sub-issues (`gh issue edit <lot> --remove-sub-issue <ticket>` on GitHub, or undo the fallback of `docs/agents/issue-tracker.md`) and from its body, where you renumber the list and bring up to date the reason for the order and what the lot waits for. Then bring the lot's labels and native blockers up to date, as the `Lots` clause of `docs/agents/autonomous-triage.md` sets them, unless the lot has no open sub-ticket left.
     3. Keep the old body of the ticket to rewrite in a comment on it, word for word, unless the change spec takes up everything it says.
     4. Rewrite its title and its body. Put the `ready-for-agent` role's label in place of its state role's, if any, and add `change-spec`; its category and its other labels stay. A planned change spec stays a child of its map: keep the line of its body that says so when the issue tracker has no sub-issues.
     5. Before you close the issues of the next step, make the change spec a native blocker of each other open issue they natively block (`gh api --paginate repos/<owner>/<repo>/issues/<n>/dependencies/blocking --jq '.[] | select(.state == "open") | .number'` on GitHub, or the open issues whose `Blocked by` line names them), by the **Blocking** operation of `docs/agents/issue-tracker.md`, or by its fallback. When the blocked issue is a lot, its body, which `/implement` reads, now waits for the change spec instead of the duplicate. Closing a duplicate would otherwise unblock work whose base is not delivered.
     6. Close each other origin ticket on the same subject, and each lot its tickets left without an open sub-ticket, as a duplicate of the change spec, as the `## Closing reasons` section of `docs/agents/triage-labels.md` says, with a comment that links the change spec.

   Done when the change spec is published with its labels, in its origin ticket or its new issue; every other origin ticket is closed as its duplicate or carries a distinct subject; and, when it is published in the origin ticket, no lot still holds an origin ticket on its subject, in its sub-issues or its body, each lot this left without an open sub-ticket is closed as its duplicate, and the change spec blocks each other open issue that one of these duplicates blocked, in the body of a blocked lot too.
