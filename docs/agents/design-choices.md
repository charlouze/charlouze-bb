# Design choices

What a design choice is, what each one gives, and what makes one a validated choice, for whoever writes, declares, looks for or judges one.

- **A design choice** is a choice of structure that a module other than the one that carries it must know or depends on, and to which there was another credible solution: a split into modules, an interface, the direction of a dependency, the shape of stored or exchanged data, a library, a pattern others will have to follow. A detail internal to one module is none. In instructions, a file or a skill counts as a module: the file a rule lives in, who reads it and when, and a format that another reads are design choices; a text moved without changing who reads it is none.
- **What each one gives**: the choice, the alternative set aside, the reason, and what the choice costs if it is wrong.
- **A validated choice** is a design choice listed in the `Validated choices` subsection of a change spec's `Implementation Decisions`, which the human accepted before the change spec was published. It is numbered `C<n>`, from `C1` through the change spec, and named by that number everywhere else. Only its original text is validated. A design choice written elsewhere in the change spec, or in a ticket that stands for one, never is.
- **A correction of a validated choice** is written under it, in the documents language, and leaves the validated text as it is. It names the ticket that makes it, and is not validated:

  ```markdown
  - **C4. <the choice>** <its validated text, unchanged>
    - Correction by #<ticket>, not validated: <what changes, and why>
  ```
