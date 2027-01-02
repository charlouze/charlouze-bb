# Subagent models

The model and effort of four subagent roles, declared in `docs/agents/models.md`, one line per role, `- <role>: <value>`; launch each subagent of a role with a fresh context, never forked from this conversation, with that role's model and effort. This holds for whoever launches the subagent, orchestrator or implementer alike: each reads the file itself, and no prompt passes a model on.

The roles, a closed list:

- `Implementer`: each implementer of a run and each run fixer, a fresh one that takes over included, under `/implement-spec` as in a run of `/implement`. A resumed implementer keeps its model.
- `Review`: the Standards and Spec axes of every `code-review`, whichever agent launches them, the reviewer an implementer launches after a rebase with conflicts, and the design survey of a run, which takes stock of choices without judging them and is no review.
- `Grid review`: each grid subagent that `grid-review` launches, at every hook point.
- `Run exploration`: the optional exploration subagent of `/implement-spec`, launched with a subagent type that can write files, since it saves its notes.

A role is added when a skill reads it, not before. Every other subagent, `/rework-pr`'s included, has no role. Nor has the exploration subagent of `/implement`, which keeps the session's model and effort: it judges whether a ticket needs a change spec and feeds the task graph, where a mistake skews the whole run.

A value is `session`, or one or more model names in order of preference, optionally followed by an effort (`low`, `medium`, `high`, `xhigh` or `max`), all separated by commas: `sonnet, gpt-5.5-mini, low`. One of these words is always an effort, since no model bears that name, and it comes last: `sonnet, low` is one model and its effort. A model name is written as a harness knows it; an alias, such as `sonnet`, `opus`, `haiku` or `fable`, follows its model's latest version.

Whoever launches the subagent takes the first model of the list that its harness lists for a subagent launch, without counting on a refusal; when it lists none of them, or lists no models, the subagent runs on the model of the agent that launches it. The effort applies to the model taken, when the harness lets a launch set it; a model without an effort keeps the effort of the agent that launches it. A missing file, a missing role or `session` leave the subagent the model and effort of the agent that launches it: `session` means that agent's session, so a reviewer that an implementer launches takes the implementer's, not the human's. An unreadable line, with an unknown role, no model name, or a word after the effort, counts as missing; an unknown model name does not make a line unreadable, it is only never taken.

Whoever launches a subagent of a role says in one line of its final report each unreadable line, quoted, and in one line each role whose subagent did not run on the first model of its list, with the model that ran.
