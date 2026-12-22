# Subagent models

The model and effort of two subagent roles, declared in `docs/agents/models.md`, one line per role, `- <role>: <value>`; launch each subagent of a role with a fresh context, never forked from this conversation, with that role's model and effort.

The roles, a closed list: `Grid review`, each grid subagent that `grid-review` launches, at every hook point; `Run exploration`, the optional exploration subagent of `/implement-spec`, launched with a subagent type that can write files, since it saves its notes. A role is added when a skill reads it, not before. Every other subagent, implementers, `code-review`'s axes and `/rework-stack`'s included, has no role.

A value is `session`, or one or more model names in order of preference, optionally followed by an effort (`low`, `medium`, `high`, `xhigh` or `max`), all separated by commas: `sonnet, gpt-5.5-mini, low`. One of these words is always an effort, since no model bears that name, and it comes last: `sonnet, low` is one model and its effort. A model name is written as a harness knows it; an alias, such as `sonnet`, `opus`, `haiku` or `fable`, follows its model's latest version.

Whoever launches the subagent takes the first model of the list that its harness lists for a subagent launch, without counting on a refusal; when it lists none of them, or lists no models, the subagent runs on the session's model. The effort applies to the model taken, when the harness lets a launch set it; a model without an effort keeps the session's effort. A missing file, a missing role or `session` leave the subagent the session's model and effort. An unreadable line, with an unknown role, no model name, or a word after the effort, counts as missing; an unknown model name does not make a line unreadable, it is only never taken.

Whoever reads the file says in one line of its final report each unreadable line, quoted, and in one line each role whose subagent did not run on the first model of its list, with the model that ran: `grid-review` at the end of its report, `/implement-spec` in its end-of-run report.
