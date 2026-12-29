# Domain docs through the change spec

The domain docs a grilling settles, the terms of the glossaries, functional specs and context map, and the ADRs, are born in a change spec only.

- **During a grilling**, whichever skill runs it (`/grill-with-docs`, a grilling ticket of `/wayfinder`), `domain-modeling` still challenges the terms, discusses scenarios and offers ADRs on its three criteria. What it settles stays in the conversation: this replaces its step that updates the glossary inline: the grilling leaves the repository as it found it, with no `GLOSSARY.md`, `GLOSSARY-MAP.md`, `SPEC.md` or ADR written.
- **At the end of a grilling**, list the terms and the ADRs it settled, and recall that only `/to-spec` writes them. A grilling ticket of `/wayfinder` carries this list in the comment that resolves it. After any other grilling, `/grill-with-docs` first among them, the list stays in the conversation.
- **Outside a change spec**, nothing changes: an adoption writes in its pull request the ADRs the human accepted, and a point of attention comes with an ADR proposal when it meets the criteria of one.
