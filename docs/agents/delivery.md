# Delivering a run

This file is for the orchestrator, the session that runs the delivery. A **run** delivers its tickets in a single pull request, carried by one **integration branch**, where each ticket's commits are pushed in turn. What whoever writes the code of a ticket does is in `docs/agents/ticket-work.md`, whose clauses are cited below by their titles. `Git history` is `docs/agents/git-history.md`.

The subagents you launch for the run do not inherit this conversation. Give each one the paths its role needs, and only those, with the order to read them before anything else:

- **An implementer**: `docs/agents/ticket-work.md`; `docs/agents/design-choices.md`; `docs/agents/git-history.md`, to read before its first commit; `docs/agents/agent-check.md`, to read before its agent check; the names of the integration branch and of the trunk; and the name of the skill that runs, `/implement-spec` or `/implement`, on which the variants of `docs/agents/ticket-work.md` depend.
- **The run fixer**: the same, and the `Run corrections` and `Main repository` clauses of this file, to read alone, with the stash name of the run and what you have noted of the main repository, if anything.
- **The survey subagent**: `docs/agents/design-choices.md`; the `Points of attention` clause of `docs/agents/ticket-work.md`, to read alone; and the name of the skill that runs, on which its variants depend. Its prompt says the rest, as `Design survey` gives it.
- **The exploration subagent**: none of these files. Its prompt says what it must hand back.

## Delivery with `implement-spec`

When you run `/implement-spec`, deliver the change spec in one pull request, as this section says. This replaces the skill's steps 3, 4, 5, 7 and 8: no merger subagent, no merge per ticket, and no final commit of corrections. The rest holds: the task graph, the frontier, `tdd`, and implementer subagents in parallel in their own worktrees, each launched with a fresh context, never forked from this conversation.

- **Models.** Launch each implementer and each run fixer with the model and effort `docs/agents/subagent-models.md` gives the `Implementer` role, at a relaunch too.
- **Launch.** One change spec per run. Its tickets are its open tickets labelled with the `ready-for-agent` role's label, or those the human names. Do not assign a ticket when it starts.
- **Integration branch.** One per run, even with a single ticket. At launch, `git fetch`, then create it from the top of the trunk, the repository's default branch, under a name not yet taken that gives the change spec's number, and push it. Nobody rewrites it while implementers work on it (`Git history`).
- **One pull request.** One per run, from the integration branch to the trunk, whatever its size. The implementer of the first ticket pushed opens it, as a draft; give it its title, which sums up the whole run: the merge commit takes it. It stays a draft until `End of the run`.
- **Reserved tickets.** A ticket is reserved when it touches a reserved zone, a path that only the main repository touches, the checkout the worktrees hang from. `docs/agents/run.md` declares the zones as globs. At launch, classify each ticket by matching against them the paths where the modules the change spec assigns it live in the code. A reserved ticket relaunched runs in the main repository too.
- **Main repository.** The checkout the worktrees hang from. You need it only when something in the run requires it: a reserved ticket about to start, an agent check or a correction that needs it. A reserved zone declared in `docs/agents/run.md` is not enough. The first time, once its changes are set aside, bring its branch up to date by fast-forwarding it to its upstream (`git merge --ff-only`), and leave it as it is when it cannot be. **Return** comes just before the report, when you used it.
  - **Note.** The first time you need the main repository, note its branch, or its commit when no branch is checked out. Note also any stash already named exactly `implement-spec #<change spec>`: an interrupted session left it there. Leave it as it is, and tell the human about it.
  - **Set aside.** Each time you are about to use it, or to have a subagent use it, and once more before the return, look for changes in it. When there are any, set them aside without asking, untracked files included, and say so: `git stash push --include-untracked -m "implement-spec #<change spec>"`. Note the stash's commit, the first in `git stash list --format='%H %gs'` whose message, after `On <branch>: `, is exactly that name, and find the stash again by that commit, never by its position: the worktrees share one list of stashes.
  - **Return.** At the end, an early stop included, switch back to what you noted, then apply the stashes you set aside, from the oldest to the newest, each by its commit (`git stash apply <commit>`), with `git add --all` after each one so that the next can touch the same files. Once they have all had their turn, unstage everything (`git reset`), then drop each one that applied, looking up its current `stash@{n}` from its commit just before each drop.
  - **A return in conflict.** When a stash does not apply cleanly, undo it before the next one: `git reset --hard`, delete the files still untracked among those it put back (`git stash show --only-untracked --name-only <commit>`), then apply again those that had applied, as **Return** says. Keep the stash, and give the human its name and its commit.
- **Start.** A ticket starts once all its blockers are pushed, in its own worktree, on a branch of its own from the top of the integration branch. A reserved ticket starts in the main repository instead, one at a time, holding it until its commits are pushed or its ticket stopped.
- **A reserved zone found late.** When an implementer in a worktree hands back because it must touch a reserved zone, its ticket becomes reserved and resumes in the main repository on the same branch, once its worktree is removed: the ticket goes on.
- **One push at a time.** You give the turn to push. Resume the implementers that announced their ticket ready to push, each with its context kept, one at a time, in the order of the announcements, which never puts a ticket before one of its blockers. Give each one the current top of the integration branch, and resume the next once that ticket's commits are pushed and the pull request's body completed, or the ticket stopped. The turn covers the body: nobody else edits it meanwhile.
- **A defect in a pushed ticket.** When an implementer hands back with a defect it found in a ticket already pushed, name a single implementer to fix it, that one in general, and give it the next turn to push, for this correction alone. Tell the other implementers under way that this code concerns, at once, or at their next resumption when your harness cannot reach a running subagent: they rebase onto the correction instead of fixing the defect too. Do not wait for the end of the run.
- **Turns for the agent checks.** Agent checks run in parallel, except those whose implementer hands back asking for a turn: `Taking turns` of `docs/agents/agent-check.md`, to read alone, says when. You give these turns, each ending at the implementer's next hand-back, whatever its reason.
  - **Lending the main repository.** It goes to one ticket at a time, a reserved one or one whose agent check borrows it. Lend it as `Main repository` says; an agent check that waits for it goes before a reserved ticket not yet started. Borrowing it does not make a ticket reserved.
  - **A turn asked for during the rebase.** When you cannot give it at once, take back the ticket's turn to push and let the others push meanwhile: a reserved ticket keeps the main repository until its own commits are pushed. Then resume the implementer with both turns and the current top of the integration branch, onto which it rebases again.
- **How to run the product.** When a subagent hands back how it ran the product, give it to every subagent you launch or resume afterwards.
- **Stopping a ticket.** An implementer stops its ticket, and hands back, in the cases `Stopping a ticket` of `docs/agents/ticket-work.md` gives. Its partial work waits on its own branch, out of the pull request. Its descendants wait; the other tickets go on.
- **End of the run.** Once every ticket the run starts is pushed or stopped (the descendants of a stopped ticket do not count), do these in order, each once the one before is done:
  1. the run review (`Run review`);
  2. the corrections (`Run corrections`), when the review returned a remark or the branch holds a `fixup!` or an `amend!`;
  3. the design survey, on the corrected top (`Design survey`);
  4. the final body of the pull request (`Final body`);
  5. the points of attention, posted at once (`Posting the points`);
  6. `gh pr ready <PR>`, then the report (`Report`).

  With no ticket delivered, there is no pull request: delete the integration branch, which holds nothing, and go straight to the report.
- **Fixed point.** The commit where the diff the end of the run judges starts, by its hash: at the first launch, the merge base of the integration branch and the trunk. `Relaunch` gives the other cases.
- **Run review.** Run `grid-review` once, at the review hook point, on the diff of the tickets the run delivered, from the fixed point to the top of the integration branch, naming it as a run's diff. You launch it and receive its report. It is not run again after the corrections.
- **Run corrections.** Launch a single run fixer, a subagent with a fresh context, never forked from this conversation, with the report, the integration branch and the fixed point. Launch it even without a remark, as soon as the branch holds a `fixup!` or an `amend!`: it then goes straight to step 4. Do not fix the remarks yourself, nor resume the implementers: their context is long, and their cache most often expired. Locally, pushing nothing before step 4, the run fixer:
  1. finds, for each remark, the commit that wrote the code it targets, and splits a remark that touches several;
  2. commits each fix as a `fixup!` or an `amend!` of that commit, and a fix that is a change of its own as an ordinary commit, as `Git history` says, then runs the tests;
  3. runs `code-review` once, without grids, on the diff between the old top and the new one, its axes launched with the model and effort `docs/agents/subagent-models.md` gives the `Review` role, and fixes what it raises by going through step 2 again, without a second review; then runs one agent check, as `docs/agents/agent-check.md` says, on what its corrections change, and fixes what it finds the same way. It runs alone, so it takes no turn, even for the main repository;
  4. folds its corrections and every `fixup!` and `amend!` the implementers pushed into the commits they target, then pushes, by `Folding a correction` of `Git history`;
  5. adds to the pull request's body its evidence, its manual checks and its points of attention, as `Pull request body` says, each naming the ticket it concerns.

  What the run fixer does not fix becomes a free point of attention, with the remark, what fixing it would cost and what leaving it costs:
  - a remark whose fix would contradict a functional spec or an ADR;
  - a fix whose tests still fail, or that the agent check still shows to bring a defect, after three attempts: it withdraws it, since nothing is pushed.

  A fix that departs from the change spec's design is made, and becomes a point of attention, as `Departing from the design` says.

  A run fixer running short of context stops during step 2, after a finished fix, pushing nothing and having nothing reviewed: it hands back its local branch, the remarks left, those it fixed or leaves as points of attention, and the design choices its fixes made, and a fresh run fixer goes on, given all of it; the one that finishes the last remark alone runs steps 3 to 5.

  The run fixer works in a worktree of its own, on a local branch from the top of the integration branch, and in the main repository for a fix that touches a reserved zone or an agent check that shows only there. There it follows `Note` of `Main repository`, when you had noted nothing yet, and `Set aside`, and leaves the return to you: it hands the main repository back with no changes, and gives you what it noted and the commit of each stash it set aside.

  When done, the run fixer hands back the new top; for each grid, the remarks fixed and those turned into points of attention, an earlier run fixer's included; any other point of attention it added; and which points are design choices.
- **Design survey.** Look once for the design choices that no point of attention declares. Launch the survey subagent, with a fresh context, never forked from this conversation, with the model and effort `docs/agents/subagent-models.md` gives the `Review` role. It covers the run review's diff, from the same fixed point to the corrected top.
  - **What its prompt gives it to read**: the pull request, for its commit messages and the points of attention in its body and, at a relaunch, in its review threads; the diff, file by file (`git diff <fixed point> <top> -- <file>`, with two commits and no dots, since folding may have rewritten the fixed point), since a whole diff soon overflows a command's output; the ADRs; the change spec, when there is one, and the tickets.
  - **What it does**: it takes stock of the design choices, as `docs/agents/design-choices.md` defines them, without judging how good they are, and changes nothing, in the code or on GitHub.
  - **What it hands back**, for each undeclared choice: its tickets, by the `Refs` of the commits that make it; its range, if it has one, with line numbers at the top; and what `The point of a design choice`, in the `Points of attention` clause of `docs/agents/ticket-work.md`, asks for. With the reason, it says where it found it: the commits, the change spec or the tickets. When the reason is written nowhere, it says so and offers none. Last, what it did not read.
- **Final body.** Rewrite the pull request's body for the run as a whole, as `Pull request body` of `docs/agents/ticket-work.md` lays it out:
  - its *Summary* and its *Merge Danger*, for the whole run, and its *Evidence*, still naming each ticket;
  - its *Manual checks*, less each check whose behaviour another ticket replaced;
  - its *Points of attention*, as the implementers and the run fixer left them, for the next step to post;
  - last, one `Closes #<ticket>` per ticket delivered, each on a line of its own, then `Closes #<parent>` for each parent, a change spec or a lot, whose open sub-tickets are all delivered by this pull request (`gh api --paginate repos/<owner>/<repo>/issues/<parent>/sub_issues --jq '.[] | select(.state == "open") | .number'`).

  Then check that GitHub read these links: `gh pr view <PR> --json closingIssuesReferences --jq '.closingIssuesReferences[].number'` gives every one of them. When one is missing, write the body again without its line, then with it, since GitHub reads the keywords when the body is written, and check again. One still missing goes in the report: the human closes that ticket as completed after the merge.
- **Posting the points.** Read the `Points of attention` clause of `docs/agents/ticket-work.md` alone, then:
  1. gather every point: those the body holds, and those of the design survey. The text of a survey point says, in the documents language, that it comes from the design survey; a reason written nowhere is given as such;
  2. move each anchor to where its lines are at the final top, and refresh its permalink; a point whose lines are gone becomes free, or goes when what it says no longer holds;
  3. rank them all in one ranking, `🤖 1/<m>` to `🤖 <m>/<m>`;
  4. post the anchored ones in a single review, take them out of the body, and write in it those that remain, the points GitHub refuses to anchor included, as `Posting` of that clause says.
- **Relaunch.** Before anything else, look for the pull request of an earlier run: the open one, carried by an integration branch, whose branch name gives the change spec's number or whose body closes a ticket of the change spec (`gh pr list --state open --limit 200 --json number,headRefName,isDraft,closingIssuesReferences`). Either is enough: an interruption between the opening of the pull request and the writing of its body leaves it without a `Closes`.
  - **It is open**: the run goes on in it. Note its top and whether it is a draft, then make it one (`gh pr ready <PR> --undo`) before anything is pushed. Its delivered tickets, those its body closes, are not started again, and count as pushed for the tickets they block; a ticket that has commits on the branch but no `Closes` line first gets what its body lacks. Then start the stopped tickets and those a rework took out of the pull request, whatever their label, each by an implementer, as `Relaunch` of `docs/agents/ticket-work.md` says, and the tickets not yet started. The end of the run is played again on the added commits alone: its fixed point is the top you noted, and with no commit added, it is step 6 alone. When the pull request was still a draft, an interruption kept the earlier end from finishing: the end is then played in full, its fixed point that of a first launch. The points already posted in review threads stay as they are, as do those of the body whose ranking they share, and the new ones get a ranking of their own.
  - **There is none**, since the human merged it or no ticket was delivered: start a new integration branch and a new pull request. When an interruption left an integration branch that holds commits but never had a pull request, go on from it instead: the next push opens the pull request. A stopped ticket, or one taken out, still starts from its own branch.
- **Report.** End the run with one comment on the change spec, in two parts, each under its own heading in the documents language. First, what happened:
  - the pull request, by its link, and the title of each ticket it delivers;
  - each point of attention, with its tickets;
  - each ticket with many points of attention, beyond about five, design choices not counted: it was likely too big, or underspecified;
  - the lines `docs/agents/subagent-models.md` asks for, about the subagents you launched, those the implementers and the run fixer handed back included;
  - for each grid of the run review: the remarks fixed, those turned into points of attention, the number discarded, and what its subagent says it did not read;
  - for the design survey: the number of choices it found, and what its subagent says it did not read;
  - the stopped tickets: each one's question, the link to its branch and the model its implementer ran on;
  - what became of the changes set aside in the main repository: put back, or the name and commit of each stash kept; and any stash an interrupted session left.

  Then, what comes next:
  - what holds back the merge: each half-delivered behaviour, as "do not merge without <ticket>"; or that nothing does;
  - each stopped ticket whose question awaits its answer, to relaunch once answered;
  - each closing link GitHub did not read, for the human to close the ticket as completed after the merge;
  - the manual checks to make, each with its ticket;
  - when a subagent found out how to run the product, the text you propose to write about it in the project's `AGENTS.md`, for the human to accept;
  - last, the next command to run, `/guided-review <PR>`, in a new session.

  Your final message points at that comment.

## Delivery with `implement`

When you run `/implement` with two or more ticket references, a lot counting for its open sub-tickets, deliver those tickets in one pull request, as ``Delivery with `implement-spec` `` says, instead of working them in the session and committing them to the current branch. This replaces `/implement`'s last step and its single agent; the rest of `/implement` holds: each ticket's title stated before starting, `tdd`, `code-review` as the ticket cycle runs it. With a single ticket so counted, a spec or a description, this section does not apply, and `/implement` runs as it is, once `A lot that waits` is settled when the human named a lot. One exception: a single ticket that a comment says was stopped, or taken out of a pull request by a rework, with the link to its branch, is a relaunch, and this section applies to it alone.

- **A lot.** A ticket labelled `lot` (`docs/agents/triage-labels.md`, `## Kinds`) that the human names stands for its open sub-tickets, named in its place in the order of its body's numbered list, and counts for as many references: a lot of two open sub-tickets or more, named alone, starts a run; with a single open sub-ticket, `/implement` runs as it is, on that sub-ticket. That order is their naming order, the one the "same code" blocker reads. A sub-ticket named both alone and through its lot counts once, at the first place it appears. The lot is not a ticket of the run: the pull request closes it, as `Final body` says, once all its open sub-tickets are delivered.
- **A lot that waits.** At launch, before the exploration, read in the body of each lot the human names, one with a single open sub-ticket included, what it waits for, and check whether that wait is over. When it is over, or the body gives none, start. When it is not, or you cannot check it, show the human the wait and what you found, and ask whether to start the lot anyway, before anything starts. On a no, no sub-ticket named only through that lot starts. This is the only question this launch asks.
- **One implementer per ticket.** Each ticket is built by its own implementer subagent, launched with a fresh context, never forked from this conversation, which runs the whole ticket cycle in its own worktree; you implement nothing in the session. A reserved ticket, one that touches a zone `docs/agents/run.md` declares, runs in the main repository instead, as ``Delivery with `implement-spec` `` says.
- **Launch.** The run's tickets are those the human names, whatever their label. Do not assign a ticket when it starts. Not taken, each with its reason, given in the documents language:
  - a closed ticket;
  - a ticket named only through a lot that waits, when the human answers not to start it: reason, what the lot waits for;
  - a ticket whose parent carries the `change-spec` label: reason "`/implement-spec`";
  - a ticket that needs a change spec, because its fix would change a rule of a functional spec, a glossary or the context map, which only the blocks of a change spec change: reason "needs a change spec". A violation, whose fix brings the code back to its functional spec, is taken;
  - a ticket natively blocked by an open ticket outside the run, unless the pull request the run goes on in (`Relaunch`) delivers that blocker, and the descendants of every ticket not taken.
- **Exploration.** At launch, an exploration subagent, the optional step of `/implement-spec`, mandatory here, launched with a fresh context, never forked from this conversation, on the session's model as `docs/agents/subagent-models.md` says, reads each ticket and the code it targets, and gives for each one the modules it will touch, what its fix needs, and whether it needs a change spec, by the definition `Launch` gives, which you put in its prompt.
- **Task graph.** Build the run's task graph so:
  - the native blockers between the run's tickets hold;
  - a "needs" blocker, inferred: A blocks B when B's fix builds on A's, without which B does not build or its tests fail;
  - a "same code" blocker, inferred: of two tickets that touch the same module, the one the human named first blocks the other, which lies on top of it instead of rebasing in conflict;
  - an inferred blocker that would contradict a native one, or close a cycle, is dropped.

  Do not write the graph on GitHub: the order of the commits keeps its result, and a stopped ticket's comment what waits on it.
- **Show it, without waiting.** At launch, show the graph, each inferred blocker with its kind and its reason, and the tickets not taken, then start the frontier, the tickets with no blocker left, without waiting for an answer. A human who wants another order interrupts you, or declares native blockers and relaunches.
- **Read otherwise.** These clauses of ``Delivery with `implement-spec` `` read otherwise, each named by its title; every other clause holds as it stands, and `docs/agents/ticket-work.md` gives beside its own clauses what `/implement` changes in them:
  - **`Launch`**: replaced by this section's `Launch` and `Task graph`;
  - **`Integration branch`**: its name gives the lot's number, or the first ticket's;
  - **`Reserved tickets`**: the modules the exploration gives a ticket stand for those the change spec assigns it;
  - **`Main repository`**: the stashes are named `implement #<ticket> #<ticket>…`, after the run's tickets, since there is no change spec to name them after;
  - **`Stopping a ticket`**: the stopped ticket's comment also lists each descendant waiting on it, with its blocker's kind and reason, and, once there is one, the run's pull request: add them to it, since you alone hold them;
  - **`Relaunch`**: the pull request of an earlier run is the open one, carried by an integration branch whose name gives the number of a ticket the human names, or of its lot, or that closes such a ticket, or that the comment of a stopped one, or of one taken out, links. Only the tickets the human names start;
  - **`Report`**: your final message in the session, since no change spec can carry it, in the same two parts, the first also giving the inferred blockers and their reasons, and each ticket not taken, with its reason. The points of attention and the manual checks stay in the pull request too, and a stopped ticket's question in its comment.
