# Stacked delivery

When you run the stacked delivery, give the path of this file to every subagent you launch for the run, the implementers, the stack fixer and the exploration subagent, with the order to read it before anything else: they do not inherit this conversation. Give the implementers the path of `docs/agents/domain-docs.md` too: they apply its rule on the ADR a ticket writes in its layer.

## Stacked delivery with `implement-spec`

When you run `/implement-spec`, deliver the change spec as one stack of pull requests, one layer per ticket, instead of its integration branch. This replaces its steps 3, 4, 5, 7 and 8. The rest holds: the task graph, the frontier, `tdd`, and implementer subagents in parallel in their own worktrees, each launched with a fresh context, never forked from this conversation.

- **Launch.** One change spec per run. Its tickets are its open tickets labelled with the `ready-for-agent` role's label, or those the human names. Do not assign a ticket when it starts.
- **One stack.** One native stack per change spec: no integration branch, no merger subagent, no pull request for the whole change spec. Of `gh stack`, use `link` only, never `submit`, `sync`, `rebase` or `merge`. Create branches and push with `git`.
- **Reserved tickets.** A ticket is reserved when it touches a reserved zone, a path that only the main repository touches, the checkout the worktrees hang from. `docs/agents/run.md` declares the zones as globs. At launch, classify each ticket by matching against them the paths where the modules the change spec assigns it live in the code. A reserved ticket's implementer leaves the main repository with no changes when it hands back, pushed or stopped: its work is committed on its branch. A reserved ticket's draft layer is finished in the main repository too.
- **Main repository at launch.** When `docs/agents/run.md` declares a reserved zone, note the main repository's branch. If it has changes, show its changed files and ask the human what to do with them: discard them (offer this first), set them aside in a stash named after the change spec, or keep them and take no reserved ticket. Then, when it has no changes, bring its branch up to date: fast-forward it to its upstream (`git merge --ff-only`), and leave it as it is when it cannot be.
- **Start.** A ticket starts once all its blockers are pushed, in its own worktree, on a branch from the top of the stack (for the first layer, `origin/main`, fetched at launch). A reserved ticket starts in the main repository instead, one at a time, and only when the main repository has no changes: during the run, never touch a main repository with changes, and the reserved tickets are then not taken, nor their descendants.
- **A reserved zone found late.** An implementer in a worktree that finds it must touch a reserved zone hands back before touching it, with its work committed. Its ticket becomes reserved and resumes in the main repository on the same branch, once its worktree is removed: the ticket goes on, since this is none of the cases of `Stopping a ticket`.
- **Layer cycle.** Each implementer subagent runs its layer's whole cycle:
  1. build the ticket with `tdd`;
  2. review the layer alone, its diff against the layer below, with `code-review` without grids: the layer review. No grid runs before the stack review;
  3. fix in the layer what the review raises, then tidy its commits as the git history policy says before the first push. Then wait for this layer's turn to push;
  4. rebase onto the current top of the stack: nothing of the layer is pushed yet, so `Git history` allows it. Rerun the tests, and the layer review too, without grids, when the rebase had conflicts;
  5. push, check with `git ls-remote` that the remote branch points at your local tip, then open a ready-for-review pull request whose base is the layer below (`main` for the first), and give it its points of attention;
  6. from the second layer on, link the stack with `gh stack link`, giving the pull request numbers from bottom to top so that it pushes nothing.
- **One push at a time.** Layers are pushed one at a time, in the order their tickets reach the end of step 3, which never puts a layer below one of its blockers. A pushed layer is never rewritten (`Git history`).
- **A single ticket** gives an ordinary pull request to `main`: the stack is born with the second layer.
- **Stopping a ticket.** Stop a ticket in four cases only:
  1. a block of the change spec cannot be transcribed as it stands, or the code shows that the change spec is wrong;
  2. an ADR or a constraint of the change spec cannot be held;
  3. the tests still fail after three attempts at fixing them;
  4. a human action is needed: an access, an account, a secret.

  Comment on the stopped ticket with the question and what was tried, and swap its `ready-for-agent` role's label, if it has one, for the `needs-info` role's. Its descendants wait; the other tickets go on.
- **Stack review.** Once every ticket the run starts is pushed or stopped (the descendants of a stopped ticket do not count), and before any draft layer is laid, so that it lies on a top already corrected, run `grid-review` once, at the review hook point, on the diff of the ready-for-review layers the run delivered, naming it as the diff of a stack. Its fixed point is the base of the lowest of these layers: `main` at the first launch; at a relaunch, what lies under the first layer finished or added. This alone keeps a layer from being judged twice. You launch it and receive its report, a run of a single layer included. With no ready-for-review layer, there is no stack review; with no remark returned, go straight to the draft layers, then to the report. The stack review is not run again after the corrections.
- **Stack corrections.** When the stack review returns remarks, launch a single stack fixer, a subagent with a fresh context, never forked from this conversation, with the report and the stack. Do not fix them yourself, nor resume the implementers: their context is long, and their cache most often expired. From the bottom up, locally and pushing nothing before step 4, the stack fixer:
  1. finds each remark's layer by the commit that wrote the code it targets, and splits by layer a remark that touches several;
  2. fixes each faulty layer by `fixup!` or `amend!` commits, as `Git history` says, and merges each layer into the one above it, up to the top, running the tests in each;
  3. runs `code-review` once, without grids, on the diff between the old top and the new one, and fixes what it raises by going through step 2 again, without a second review;
  4. pushes from the bottom up, without force, each layer the corrections or the merges changed, as `Git history` allows for a stack review's corrections, checking with `git ls-remote` that each remote branch points at its local tip;
  5. gives each layer the points of attention of its added commits, as a relaunch does.

  What the stack fixer does not fix becomes a free point of attention of the layer it targets, with the remark, what fixing it would cost and what leaving it costs:
  - a remark whose fix would contradict a functional spec or an ADR;
  - a fix whose tests still fail after three attempts: it withdraws it, since nothing is pushed;
  - a remark that needs a reserved zone touched while the main repository has changes.

  A fix that departs from the change spec's design is made, and becomes a point of attention, as `Departing from the design` says.

  A stack fixer running short of context stops during step 2, after a finished layer, pushing nothing and having nothing reviewed: it hands back its local branches and the remarks left, and a fresh stack fixer goes on; the one that finishes the last layer alone runs steps 3 to 5.

  The stack fixer works in a worktree of its own, and in the main repository for a layer that touches a reserved zone, when the main repository has no changes.
- **Draft layer.** A stopped ticket's partial work comes last. It waits until every other ticket the run starts is pushed or stopped, and until the stack corrections are done, then tidies its commits, then runs steps 4 to 6 of the layer cycle, opening a draft pull request without `Closes`; its review waits for the relaunch. Several stopped tickets give as many draft layers, one above the other. Only a draft layer stacks above a draft layer, so merging the stack stops below the lowest one.
- **Relaunch.** On a change spec whose stack is still open, first finish each draft layer, from the bottom up, whatever its ticket's label. The layer is pushed, so it changes by added commits only (`Git history`):
  1. when the layers below it have moved, merge its parent into it: `main` once the human has merged them, since the finalization rewrote them, or the lower draft layer once that one has gained commits;
  2. run steps 1 to 3 of the layer cycle, without tidying;
  3. push, check with `git ls-remote` that the remote branch points at your local tip, mark its pull request ready for review, give it the points of attention of the added commits, complete its *Manual checks*, and add `Closes #<ticket>` to its body.

  The following tickets then stack on top. When the whole stack has been merged, start a new stack from `main`.
- **Pull request body.** The template of `pr`, plus a *Points of attention* section, when `Points of attention` puts any point in the body, and a *Manual checks* section, each titled in the documents language. *Manual checks* lists what the human checks by hand: what neither the tests nor the review prove, as checkboxes, `- [ ] <text>`, one per check: a checked box marks a check done. The body ends with `Closes #<ticket>`, except in a draft layer: from the start in the first layer, and in the others only once `gh stack link` has run, since GitHub ignores closing keywords in a pull request based on another branch than `main` outside a stack.
- **Points of attention.** A point of attention is what the implementer submits to the reviewer's judgement: a place where the reviewer, reading the diff alone, could miss something or disagree (a non-obvious choice, a fragile spot, a departure from the change spec's design, an assumption made for want of information), or a decision the implementer took without the human. A routine decision, or what the tests prove, is none. A point is **anchored** when it bears on a range of one or more lines of a file of the diff, **free** otherwise. Approving the pull request settles it.
  - **A decision** comes with its reason and what it costs if it is wrong, and with an ADR proposal when it would meet the criteria of an ADR (`domain-modeling`). A decision that is not a point of attention is recorded in its commit message alone.
  - **A half-delivered behaviour** found during the run is a free point, ranked first, as "do not merge without <ticket>", and the ticket carries on.
  - **One ranking.** Rank all the points, anchored and free, from the most to the least important, without a cap. Each opens with the mark `🤖` and its rank (`🤖 3/5`), the mark by which the agent's skills tell its messages from those of the humans.
  - When your instructions have you act on GitHub under an identity of your own, distinct from the human's, post the anchored points under it: one review with the `COMMENT` event, one comment per point on its range, a multi-line comment when the range spans several lines. The pull request's author is then you, which tells your comments from those of its reviewers. The free points go in the body's *Points of attention* section.
  - Otherwise, all the points go in the body's *Points of attention* section, in rank order, an anchored point with a permalink to its range at the layer's tip.
  - **In the body**, each point is one checkbox on a single line, in the format `/guided-review` reads: `- [ ] 🤖 <n>/<m> <text>` for a free point, `- [ ] 🤖 <n>/<m> [<path>:<start>-<end>](<permalink>) <text>` for an anchored one. Write each box unchecked: a checked box marks a point the human accepted.
- **Departing from the design.** An implementer may depart from the change spec's design, as a point of attention. When the departure touches what a later ticket depends on, it also corrects the design in the change spec, where later implementers read it.
- **Off the ticket.** A drift spotted outside the ticket becomes at once an issue, as the `Drift` section of `docs/agents/triage-labels.md` says, and the pull request cites it. The layer keeps to its ticket: the issue is worked after the run.
- **Main repository at the end.** When you noted its branch at launch, switch it back to that branch, and apply the stash set aside then, if any, dropping it once applied. When it has changes by then, touch nothing.
- **Report.** Once the stack corrections are done, end the run with one comment on the change spec, in two parts, each under its own heading in the documents language. First, what happened:
  - the stack, by the link `gh stack link` prints (a single ticket's pull request, by its own link), and each layer: its ticket's title and its pull request's link;
  - each point of attention, with its layer;
  - each layer with many points of attention, beyond about five: its ticket was likely too big, or underspecified;
  - the lines `docs/agents/subagent-models.md` asks of the end-of-run report;
  - for each grid of the stack review: the remarks fixed, those turned into points of attention, the number discarded, and what its subagent says it did not read;
  - the stopped tickets: each one's question and its draft layer's link;
  - each ticket not taken, with its reason, and its branch when it holds work;
  - when the main repository was left with changes at the end: the branch it is on, and the stash that holds the changes set aside at launch, if any.

  Then, what comes next:
  - what holds back the merge: each half-delivered behaviour, as "do not merge without <ticket>", and each draft layer, with the stopped ticket whose question awaits its answer; or that nothing does;
  - the manual checks to make, each with its layer;
  - last, the next command to run, `/guided-review <top pull request>`, in a new session.

  Your final message points at that comment.

## Stacked delivery with `implement`

When you run `/implement` with two or more ticket references, deliver those tickets as one stack of pull requests, one layer per ticket, as ``Stacked delivery with `implement-spec` `` says, instead of working them in the session and committing them to the current branch. This replaces `/implement`'s last step and its single agent; the rest of `/implement` holds: each ticket's title stated before starting, `tdd`, `code-review` as the layer cycle runs it. With a single ticket, a spec or a description, this section does not apply, and `/implement` runs as it is.

- **One implementer per ticket.** Each ticket is built by its own implementer subagent, launched with a fresh context, never forked from this conversation, which runs the whole layer cycle in its own worktree; you implement nothing in the session. A reserved ticket, one that touches a zone `docs/agents/run.md` declares, runs in the main repository instead, as ``Stacked delivery with `implement-spec` `` says. A stash set aside at launch is named after the run's ticket numbers, since there is no change spec to name it after.
- **Launch.** The run's tickets are those the human names, whatever their label. Do not assign a ticket when it starts. Not taken, each with its reason, given in the documents language:
  - a closed ticket;
  - a ticket whose parent is a change spec: reason "`/implement-spec`";
  - a ticket that needs a change spec, because its fix would change a rule of a functional spec, a glossary or the context map, which only the blocks of a change spec change: reason "needs a change spec". A violation, whose fix brings the code back to its functional spec, is taken;
  - a ticket natively blocked by an open ticket outside the run, and the descendants of every ticket not taken.
- **Exploration.** At launch, an exploration subagent, the optional step of `/implement-spec`, mandatory here, launched with a fresh context, never forked from this conversation, reads each ticket and the code it targets, and gives for each one the modules it will touch, what its fix needs, and whether it needs a change spec.
- **Task graph.** Build the run's task graph so:
  - the native blockers between the run's tickets hold;
  - a "needs" blocker, inferred: A blocks B when B's fix builds on A's, without which B does not build or its tests fail;
  - a "same code" blocker, inferred: of two tickets that touch the same module, the one the human named first blocks the other, which lies on top of it instead of rebasing in conflict;
  - an inferred blocker that would contradict a native one, or close a cycle, is dropped.

  Do not write the graph on GitHub: the stack's order keeps its result, and a stopped ticket's comment what waits on it.
- **Show it, without waiting.** At launch, show the graph, each inferred blocker with its kind and its reason, and the tickets not taken, then start the frontier, the tickets with no blocker left, without waiting for an answer. A human who wants another order interrupts you, or declares native blockers and relaunches.
- **Read otherwise.** These clauses of ``Stacked delivery with `implement-spec` `` read otherwise, each named by its title; every other clause holds as it stands:
  - **`Launch`**: replaced by this section's `Launch` and `Task graph`;
  - **`One stack`**: one native stack per run;
  - **`Reserved tickets`**: the modules the exploration gives a ticket stand for those the change spec assigns it;
  - **`Stopping a ticket`**: case 1, the change spec's, reads: the ticket cannot be done as it is written, the code or a functional spec shows it wrong, or it turns out to need a change spec; case 2, the ADR's, reads: an ADR cannot be held. The stopped ticket's comment also lists each descendant waiting on it, with its blocker's kind and reason;
  - **`Departing from the design`**: depart from the ticket's text, as a point of attention; there is no design to correct;
  - **`Draft layer`**: its body names its ticket without a closing keyword, and once it is open, comment its link on the stopped ticket: that is how the relaunch finds it;
  - **`Relaunch`**: when a ticket the human names has an open draft layer, finish that layer first, as the clause says, then stack the other tickets on top; otherwise, start a new stack from `main`;
  - **`Report`**: your final message in the session, since no change spec can carry it, in the same two parts, the first also giving the inferred blockers and their reasons. The points of attention and the manual checks stay in the pull requests too, and a stopped ticket's question in its comment.
