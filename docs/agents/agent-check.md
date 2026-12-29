# Agent check

The agent check is the pass where you run the product with your change, apart from the instance the human uses, and check there yourself what the tests do not prove. The human is left only what you could not check.

## When

Run it when the change alters what is observed in the running product (a screen, a command, an API response, a produced file) and the tests do not prove it. Otherwise there is no agent check. Nor is there one in a project whose instructions set manual checks aside.

It comes once the change is reviewed and the review's fixes are made, before the work is delivered: what you check is what you deliver.

## What to check

Everything you can judge, the fidelity to a mockup and the feel included. A ticket's criterion "to check by hand", however it is worded, is yours to check too.

Done when each observable effect of the change that the tests do not prove is either checked, and written in *Evidence*, or left in *Manual checks* with its reason.

## Running the product

- **How.** Follow what the project says of it in its `AGENTS.md`, wherever it says it. When it says nothing, find out yourself.
- **Apart from the human's.** Use an instance, data and ports of your own. When you cannot guarantee that the human's instance and data stay intact, run nothing: what you would have checked becomes a manual check, for want of a safe separation. The main repository, the checkout the worktrees hang from, and the editor open in it, such as Unity's, are entrusted to the agent while a flow uses them: they do not count as the human's instance.
- **Afterwards.** Stop what you started and delete what you created for the check, and nothing else.

## Taking turns

An agent check waits its turn when several running instances would get in each other's way, or when the change shows only in the main repository.

- **You are a subagent.** Before announcing your work ready, hand back with it committed, asking for a turn and saying whether you need the main repository. The session that launched you resumes you, your context kept, when the place is free.
- **You launched subagents.** Give the turns one at a time, resuming each subagent with its context kept.
- **You work alone**, neither launched nor launching. Wait yourself until the other instance has stopped. When you work in the main repository, check there: nothing is to borrow. When you work in a worktree, borrow the main repository only when it has no changes, and switch it back to its branch afterwards; with changes in it that are not yours, there is no safe separation.
- **A project script that takes a lock itself** is enough: wait for it, without handing back.
- **The main repository on loan.** Go to your work's commit there without taking its branch, which stays in your worktree (`git switch --detach <commit>`). Fix in your worktree, commit, then move the main repository to the new commit. Give it back with no changes of your own. Changes there that are not yours are the human's: neither commit nor discard them, and name them when you hand back.

## A defect found

Fix it, then rerun the tests and check again the points the fix touches. Stop after three attempts: the instructions of your flow say what becomes of a defect that remains; when they say nothing, tell the human about it. A defect foreign to the ticket becomes an issue, as the `Drift` section of `docs/agents/triage-labels.md` says.

After a conflict or a later fix, check again only the points that change touches. A rebase without conflict calls for no new agent check.

## What to write

Write these in the pull request when there is one, otherwise in your final message.

- ***Evidence*** holds what you checked and the method: what you ran, how, and what you observed, the feel included.
- ***Manual checks***, titled in the documents language, lists only what you could not check, for want of a means (a device, an account, a secret) or of a safe separation. Waiting for a turn, taking long or being in doubt is never a reason. One checkbox per check, on a single line, `- [ ] <text>`, its text ending with the reason; a checked box marks a check the human did. With no box, leave the section out.
- **A point of attention**, apart from both sections, for each real doubt about a feel: submit it to the human's judgement, with what you observed and your opinion.
