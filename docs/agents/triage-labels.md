# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## Drift

<!-- charlouze-skills -->

A **drift** is code on `main` that contradicts its context's functional spec (a **violation**), or what no functional spec describes (a **gap**): a behaviour of the code, or an intention, wanted or still to decide. Every drift is corrective work, recorded as an issue.

- **One issue per violation and per gap**, labelled with the `needs-triage` role's label from the table above and with `context:<context>`, the context it concerns.
- **The issue names the section of the functional spec it targets**, and cites its source document when there is one (a brief, a change spec, a ticket).
- **Category.** A violation is a `bug`; an intention no functional spec describes is an `enhancement`. A behaviour of the code that no functional spec describes stays without a category until triage: the human decides whether it is wanted.
- **A part not yet audited against its functional spec** gets one issue, titled "Audit <part> against the functional spec" in the documents language.
- **The issue is the whole record**, kept in no other file. Its labels are ones the project already has, such as the triage role, `bug` or `enhancement`, plus `context:<context>`.
- **`context:<context>` exists from the context's birth**: the change that creates a context creates its label.

## Kinds

<!-- charlouze-skills -->

These labels mark a parent ticket, beside its state and its category. Unlike the roles above, their strings are fixed: the plugin creates them itself.

- **`change-spec`**: a change spec, published by `/to-spec`; `/to-tickets` draws its sub-tickets from it.
- **`lot`**: a parent ticket that groups tickets outside any change spec, on a single theme, made by the triage and delivered in a single pull request by `/implement`. Its body is the only interface between the triage that writes it and `/implement` that reads it. It gives what the lot is for, its target when it has one (a measure, a behaviour to feel), what it waits for when it must not start yet, then its sub-tickets as a numbered list in delivery order, one line per sub-ticket, `<n>. #<ticket> <title>`, followed by the reason for that order. A ticket it waits for is also its native blocker, only for the issue tracker to show the wait.

A sub-ticket of a change spec or of a lot carries none of these labels. A change spec may itself be a sub-ticket, of a `/wayfinder` map.

## Closing reasons

<!-- charlouze-skills -->

Every issue closes with the reason that says what became of it, one of three. What waits for the issue reads it: an abandoned issue closed as completed would pass for delivered.

- **Completed**: it is done: delivered, decided, or already in the code. On GitHub, `--reason completed`, which is also what a close without a reason and a merged pull request's `Closes #<issue>` record.
- **Not planned**: it closes without being done, rejected or left without a purpose, such as a planned change spec its map drops. On GitHub, `--reason "not planned"`.
- **Duplicate**: another issue carries it, and the closing names that one. On GitHub, `--duplicate-of <other issue>`, which records the `duplicate` reason.

On an issue tracker that has no such reason, the closing comment says the reason, and links the other issue of a duplicate.
