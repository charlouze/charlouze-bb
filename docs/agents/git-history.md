# Git history

How the agent shapes the git history of its pull requests, so that `main` tells the change, not its development.

## Whose history it is

The state of the pull request says who owns the history:

- **A branch without a pull request, or whose pull request is a draft**, is the agent's: rewrite it freely, pushed or already read. Reorder, split, squash, reword, fold a fix into the commit it fixes, then push with `--force-with-lease`.
- **A pull request ready for review** is the reviewer's: neither rewrite it nor add to it. To change it, make it a draft again (`gh pr ready <PR> --undo`) once the work is ready to push, push, then make it ready again (`gh pr ready <PR>`).
- **An approved pull request** already has its final history: it is merged as it stands, and its approval holds until the merge. Only a conflict with the **trunk**, the branch it targets, reopens it, as `A conflict with the trunk` says.

**The one exception is a run's integration branch**, the branch where a run lays the commits of its tickets one after the other: while implementers work on it, nobody rewrites it, draft or not. Each only adds commits, pushed without force, and a correction of a commit already there is a `fixup!` or an `amend!`, folded at the end of the run.

Before a pull request becomes ready for review, its history is tidy: one commit per distinct change, each with its own message, and no commit that fixes another commit of the same pull request.

## Naming the ticket

Every ordinary commit that works on a ticket ends with `Refs #<ticket>`, among its trailers, and with one such line per ticket when it works on several. A `fixup!` carries none: it takes the ticket of the commit it targets. An `amend!` replaces that commit's message, so its own message keeps the `Refs` line.

## Folding a correction

To **fold** is to join a correction and the commit it targets into a single commit, without changing the final content of any file. Only the history that is yours is folded:

1. Commit each correction as `fixup! <subject of the commit it targets>`, or as `amend! <subject of that commit>` when it also corrects its message, then have the corrections tested and reviewed.
2. Note the current top, `<before>` (`git rev-parse HEAD`), and the commit the remote branch holds, `<pushed>`, when it is pushed. Fold without moving the commit the branch starts from:

   ```bash
   GIT_SEQUENCE_EDITOR=true git rebase --interactive --autosquash --keep-base origin/<trunk>
   ```

   Resolve a conflict toward the final content, which you know: that of `<before>`.
3. Check that the tree of the new top is the one of `<before>`: `git diff --exit-code <before> HEAD` shows nothing. Otherwise go back to it (`git reset --hard <before>`) and fold again. Check also that no `fixup!` or `amend!` is left: git leaves in place one whose target it does not find. Give it the subject of the commit it corrects, then fold again.
4. Push with `git push --force-with-lease=<branch>:<pushed> origin HEAD:<branch>`.

## A conflict with the trunk

Settle it by a rebase onto the trunk, never by a merge into the pull request. Push the rebase on its own, before any correction, so that comparing the tops around a correction never shows what the trunk gained. A pull request approved before the rebase has to be approved again.

## The merge

The pull request is merged once the human agrees to it: by approving it in a guided review, which `/guided-review` then merges under their identity, or by running the merge command themselves. An approval given by hand on GitHub merges nothing, and the agent merges in no other case.

The merge is a merge commit, titled by the pull request: on `main`, `git log --first-parent` shows one line per pull request. Its title therefore sums up everything it delivers, from its opening.
