## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on charlouze/charlouze-bb, via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels are used as-is: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `GLOSSARY-MAP.md` at the repo root from the first context, each context's `SPEC.md` and `GLOSSARY.md` in `docs/contexts/<context>/`, one `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Trying the plugin

Before pushing a change that shows on screen, try it yourself in a throwaway bb, never in the running one. See `docs/agents/bb-jetable.md`.

## charlouze-skills

Language of produced documents: French

Grids: declared in `docs/agents/grids.md`, applied by `grid-review`.

Code review: whenever you run `code-review`, whoever asked for it, give its Standards axis the ADRs and the glossaries of the contexts the diff touches among its sources, and this text in its prompt, as it stands: "Names: list every name the diff introduces or renames, then hold each one, one by one, against the `_Code_:` and `_Avoid_` lines of the glossaries of the contexts it touches. A shortened name fails when what remains is, or reads as, another term of the glossary or of the code. Report only the names that fail." Then, unless the instruction or skill that runs the review asks for it without grids, also call the Skill tool with `grid-review` on the same fixed point, and report its `## Grids` section beside `## Standards` and `## Spec`.

Change spec: whenever you run `/to-spec`, also follow `docs/agents/change-spec.md`.

Git history: tidy your commits freely until a branch's first push; after it, rewrite nothing (no `rebase`, `commit --amend` or `push --force`) until the whole stack is approved, and correct with `fixup!` or `amend!` commits, propagated by merge. Follow `docs/agents/git-history.md`.

Stacked delivery: whenever you run `/implement-spec`, or `/implement` with two or more ticket references, also follow `docs/agents/stacked-delivery.md`.

Run: reserved zones declared in `docs/agents/run.md`, applied by `docs/agents/stacked-delivery.md`.

Slicing: whenever you run `/to-tickets` on a change spec, also follow `docs/agents/slicing.md`.

Triage: whenever you run `/triage`, however the request is worded, also follow `docs/agents/autonomous-triage.md`.

Domain docs in change specs: during any grilling, whichever skill runs it, and whenever you run `/to-spec`, `/to-tickets` or `/implement-spec`, also follow `docs/agents/domain-docs.md`.

Models: the model and effort of the subagent roles declared in `docs/agents/models.md` follow `docs/agents/subagent-models.md`. Every other subagent keeps the session's model and effort.

Commands: write each skill or plugin command you give the human in the form of the harness you run in. The plugin's texts give Claude Code's form (`/guided-review <PR>`, `claude plugin install …`, `/reload-plugins`): translate it when you run in another harness. `gh` and `git` commands stay as they are.

Setup version: 5f8484f8387b44a32e2cdd698559753495625a48
