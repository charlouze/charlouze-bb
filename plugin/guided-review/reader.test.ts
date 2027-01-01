import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MetadataPatch, ThreadMessage } from "../thread";
import {
  composeExchange,
  itemsOf,
  postedReviewPatch,
  pullRequestUrlToRead,
  readGuidedReview,
  reviewEventPatch,
  unsentVerdictsPatch,
  verdictTextPatch,
  type FullItem,
  type GithubReading,
  type GuidedReviewInput,
  type GuidedReviewView,
  type ReviewEvent,
  type UnsentVerdict,
  type VerdictTextKind,
} from "./reader";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
/** Un thread : `agent:` ou `human:` devant chaque message. */
const thread = (...messages: [author: "agent" | "human", text: string][]) =>
  messages.map(([author, text], index): ThreadMessage => ({ id: String(index + 1), author, text, startedAt: (index + 1) * 1000 }));
const read = (...messages: Parameters<typeof thread>) => readGuidedReview({ messages: thread(...messages) });

const keys = (items: { key: string }[]) => items.map(({ key }) => key);
const lists = (view: GuidedReviewView) => ({
  changeRequests: keys(view.proposedChangeRequests),
  oks: keys(view.proposedOks),
  trivials: keys(view.otherTrivialItems),
  checks: keys(view.manualChecks),
});

const reviewLineIn = ({ stage }: GuidedReviewView) => (stage.kind === "judging" ? stage.reviewLine : null);
const submissionIn = ({ stage }: GuidedReviewView) => (stage.kind === "submission" ? stage.submission : null);

/** Un élément présenté en entier, au format du framework. */
const full = (key: string, { verdict = "ok", body = "", title = "Titre" } = {}) =>
  `🔎 **${key}** - **${title}** : [#214](https://github.com/r/issues/214) · \`src/a.ts:41-41\`\n\n${body}\n\n**Enjeu** : l'enjeu.\n\n**Avis** : l'avis.\n\n➡️ ${verdict}`;
const trivial = (key: string) => `- 🔎 **${key}** - **Titre** : [#214](https://github.com/r/issues/214) · \`src/a.ts:1-2\` ➡️ ok : rien à trancher.`;
const separated = (...items: string[]) => items.join("\n\n---\n\n");
const submission = "📤 **Soumission** - **Commenter** : [PR #222](https://github.com/r/pull/222)\n\n**Message** : Relu.\n\n- ✓ E1 · résolu";
/** L'extrait d'un élément, une ligne par ligne : son numéro, son signe et son texte, ou le nom des lignes d'une note. */
const excerptOf = (body: string) =>
  (read(["agent", full("E1", { body })]).proposedOks[0] as FullItem).excerpt.map((row) =>
    row.row === "note" ? `note ${row.lines}` : `${row.number ?? ""}${{ added: "+", removed: "-", context: " " }[row.kind]}${row.text}`,
  );

// thr_qntpmg6yb9 : la revue de charlouze/charlouze-skills#222 → #230, de la lecture à la review postée. Elle est convertie à la main au
// nouveau format : le texte de ses éléments est réel, pas leur en-tête, où une réponse à un commentaire et un élément sans ticket sont
// inventés, ni la soumission, qui réunit sur #222 les reviews d'alors.
const realGuidedReview = (
  [
    ["human", "01.human"],
    ["agent", "02.assistant"],
    ["human", "03.human"],
    ["agent", "04.assistant"],
    ["agent", "05.assistant"],
    ["human", "06.human"],
    ["agent", "07.assistant"],
  ] as const
).map(([author, name]) => [author, fixture(`review-thr_qntpmg6yb9-${name}.txt`)] as ["agent" | "human", string]);

const realTicket = (number: number) => ({ number, url: `https://github.com/charlouze/charlouze-skills/issues/${number}` });

describe("une vraie revue", () => {
  const view = read(...realGuidedReview.slice(0, 2));

  it("range ses 25 éléments par verdict proposé, sans élément illisible", () => {
    expect(lists(view)).toEqual({
      changeRequests: ["E1", "E22", "E23", "E25"],
      oks: ["E3", "E4", "E11", "E12", "E19", "E20"],
      trivials: ["E2", "E5", "E6", "E7", "E8", "E9", "E10", "E13", "E14", "E15", "E16", "E17", "E18", "E21", "E24"],
      checks: [],
    });
    expect(view.proposedChangeRequests.map(({ kind }) => kind)).toEqual(["full", "full", "full", "full"]);
    expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 10, trivialCount: 15, onHoldCount: 0 });
    expect(view.firstOpened).toBe("E1");
  });

  it("lit un élément en entier, avec le diff que cite sa note", () => {
    const e22 = view.proposedChangeRequests[1] as FullItem;

    expect(e22).toMatchObject({
      title: "ADR 0004 : la ligne code-review nomme le mauvais fichier",
      tickets: [219, 220].map(realTicket),
      commentReply: false,
      location: "docs/adr/0004-completer-matt-par-consignes.md:12-12",
      proposedVerdict: { kind: "changeRequest", text: "« D'accord avec l'amendement de l'ADR 0004 proposé ici, applique-le tel quel. »" },
    });
    expect(e22.texts.map(({ label }) => label)).toEqual(["Enjeu", "Avis"]);
    expect(e22.excerpt.map((row) => (row.row === "note" ? row.lines : row.kind))).toEqual(["added", "context", "context", "L12"]);
    const note = e22.excerpt[3]! as Extract<(typeof e22.excerpt)[number], { row: "note" }>;
    expect(note.parts.map((part) => (part.kind === "text" ? "text" : part.lines.map(({ kind }) => kind)))).toEqual(["text", ["removed", "added"]]);
  });

  it("lit un point libre, sans extrait, dont l'enjeu tient en deux paragraphes", () => {
    const e25 = view.proposedChangeRequests[3] as FullItem;

    expect(e25).toMatchObject({ tickets: [realTicket(221)], commentReply: true, location: null, excerpt: [] });
    expect(e25.texts[0]!.text).toMatch(/^🤖 2\/2 [^]*\n\nCes renvois ne se corrigeront/);
    expect(e25.proposedVerdict.text).not.toContain("À vous");
  });

  it("lit la raison et le fichier d'un trivial", () => {
    expect(view.otherTrivialItems[0]).toMatchObject({
      title: "Test jamais rouge sur Grids et Run",
      tickets: [realTicket(214)],
      location: "skills/setup-charlouze-skills/scripts/classify-instructions.bats:1010-1022",
      reason: "il fixe un comportement déjà en place, demandé par la spec #213.",
    });
  });

  it("est close par la soumission, même quand l'humain a jugé en texte libre", () => {
    expect(reviewLineIn(read(...realGuidedReview.slice(0, 4)))).toEqual({ verdictCount: 0, expectedCount: 10, trivialCount: 15, onHoldCount: 0 });

    const closed = read(...realGuidedReview);
    expect(reviewLineIn(closed)).toBeNull();
    expect(closed.firstOpened).toBeNull();
    expect(closed.proposedChangeRequests[0]).toMatchObject({ judged: true, sentVerdict: null });
  });
});

it("lit une revue avec des vérifications manuelles, à part", () => {
  const view = read(["agent", full("E1")], ["human", "E1 : oui"], ["agent", fixture("review-synthetique-verifications.assistant.txt")]);

  expect(lists(view)).toEqual({ changeRequests: [], oks: ["E1"], trivials: [], checks: ["V1", "V2", "V3"] });
  expect(view.manualChecks[0]).toMatchObject({
    title: "L'onglet se ferme après l'envoi",
    tickets: [{ number: 98, url: "https://github.com/charlouze/charlouze-bb/issues/98" }],
    texts: ["Environnement", "À faire", "À regarder", "Enjeu", "Avis"].map((label) => ({ label })),
  });
  expect((view.manualChecks as FullItem[]).map(({ proposedVerdict }) => proposedVerdict)).toEqual([
    { kind: "okIf", text: "l'onglet se ferme dès l'envoi." },
    { kind: "postponed", text: "la demande sur E3 touche ce champ." },
    { kind: "ok", text: "sans objet, #101 remplace ce comportement" },
  ]);
  expect((view.manualChecks[1] as FullItem).texts[1]!.text).toBe("1. Tape une réponse sans la valider.\n2. Recharge la page.");
  expect(reviewLineIn(view)).toEqual({ verdictCount: 1, expectedCount: 4, trivialCount: 0, onHoldCount: 0 });
  expect(view.firstOpened).toBe("V1");
});

describe("découpage", () => {
  it("n'est pas ouverte tant que l'agent n'y présente rien, et l'est dès le premier élément", () => {
    expect(read(["agent", "Je lis."]).stage).toEqual({ kind: "notOpened" });
    expect(read(["agent", full("E1")]).stage.kind).toBe("judging");
  });

  it("n'a ni ligne ni élément tant que l'agent n'en présente pas", () => {
    const view = read(["agent", "Je lis la pull request. L'élément 🔎 **E1** viendra."], ["human", full("E1")]);

    expect(lists(view)).toEqual({ changeRequests: [], oks: [], trivials: [], checks: [] });
    expect(reviewLineIn(view)).toBeNull();
  });

  it("ne coupe ni ne présente rien dans un bloc de code", () => {
    const body = "```diff\n+avant\n---\n+➡️ ok\n 🔎 **E9** - **Cité**\n📤 **Soumission** - **Commenter** : [PR #1](https://github.com/r/pull/1)\n+après\n```";
    const quoted = `\`\`\`markdown\n${full("E8")}\n\`\`\``;
    const view = read(["agent", separated(full("E1", { body }), quoted, full("E2"))]);

    expect(lists(view).oks).toEqual(["E1", "E2"]);
    expect(view.proposedOks[0]!.excerpt).toHaveLength(6);
    expect(reviewLineIn(view)?.expectedCount).toBe(2);
  });

  it("montre en texte brut, parmi les demandes proposées, un élément dont seul le numéro se lit", () => {
    const view = read([
      "agent",
      separated(full("E1"), "🔎 **E2** sans titre\n\nMais avec du **texte**.", "🔎 **E3** - **Sans verdict**\n\n**Enjeu** : x", "- 🔎 **E4** - **Coupé** : point\n\nAutre texte.", full("E5")),
    ]);

    expect(lists(view)).toEqual({ changeRequests: ["E2", "E3", "E4"], oks: ["E1", "E5"], trivials: [], checks: [] });
    expect(view.proposedChangeRequests[0]).toMatchObject({ kind: "unreadable", text: "🔎 **E2** sans titre\n\nMais avec du **texte**." });
    expect(view.proposedChangeRequests[2]).toMatchObject({ text: "- 🔎 **E4** - **Coupé** : point" });
    expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 5, trivialCount: 0, onHoldCount: 0 });
  });

  it("ne perd pas les éléments qui suivent un bloc de code jamais fermé", () => {
    expect(lists(read(["agent", separated(full("E1", { body: "```diff\n+a" }), full("E2"))])).oks).toEqual(["E1", "E2"]);
  });

  it("ne ferme pas un extrait sur une clôture que son diff cite", () => {
    const body = "```diff\n-old\n+new\n ```\n suite\n```";

    const { proposedOks } = read(["agent", separated(full("E1", { body }), full("E2", { body }), full("E3"))]);
    expect(proposedOks.map(({ key, excerpt }) => [key, excerpt.length])).toEqual([["E1", 4], ["E2", 4], ["E3", 0]]);
  });

  it("montre un élément dont l'en-tête s'écarte un peu du format", () => {
    const view = read(["agent", separated(`### ${full("E1", { verdict: "**ok**" })}`, "🔎 E2 - Titre")]);

    expect(lists(view)).toEqual({ changeRequests: ["E2"], oks: ["E1"], trivials: [], checks: [] });
  });

  it.each([
    ["*Setup version* sur un commit", "Setup version sur un commit"],
    ["La règle *Manual checks* gardée", "La règle Manual checks gardée"],
    ["Raison de la ligne `Git history`", "Raison de la ligne Git history"],
    ["Un **gras** au milieu", "Un gras au milieu"],
    ["Fichiers `*.md`", "Fichiers *.md"],
  ])("lit le titre mis en forme « %s »", (title, shown) => {
    expect(read(["agent", full("E1", { title })]).proposedOks[0]!.title).toBe(shown);
  });

  it("lit jusqu'à son dernier gras un titre qui contient un gras suivi de deux-points et un lien de ticket", () => {
    const header = "🔎 **E1** - **La règle **Manual checks** : gardée par [#9](https://github.com/r/issues/9)** : [#12](https://github.com/r/issues/12) · `a.ts:1-2`";

    expect(read(["agent", `${header}\n\n**Enjeu** : x\n\n➡️ ok`]).proposedOks[0]).toMatchObject({
      title: "La règle Manual checks : gardée par [#9](https://github.com/r/issues/9)",
      tickets: [{ number: 12, url: "https://github.com/r/issues/12" }],
      location: "a.ts:1-2",
    });
  });

  it("garde, sans étiquette, un texte que le format ne prévoit pas", () => {
    const { texts } = read(["agent", full("E1", { body: "Une remarque hors format." })]).proposedOks[0]!;

    expect(texts.map(({ label, text }) => [label, text])).toEqual([[null, "Une remarque hors format."], ["Enjeu", "l'enjeu."], ["Avis", "l'avis."]]);
  });

  it("range parmi les demandes un verdict proposé hors format", () => {
    expect(read(["agent", full("E1", { verdict: "À discuter" })]).proposedChangeRequests[0]).toMatchObject({
      proposedVerdict: { kind: "changeRequest", text: "À discuter" },
    });
  });
});

describe("en-tête", () => {
  const ticket = (number: number) => ({ number, url: `https://github.com/r/issues/${number}` });
  const link = (number: number) => `[#${number}](${ticket(number).url})`;

  it.each([
    ["", { tickets: [], commentReply: false, location: null }],
    [` : ${link(14)} · \`src/a.ts:10-18\``, { tickets: [ticket(14)], commentReply: false, location: "src/a.ts:10-18" }],
    [` : ${link(12)} ${link(14)}`, { tickets: [ticket(12), ticket(14)], commentReply: false, location: null }],
    [" : `src/a.ts:10-18`", { tickets: [], commentReply: false, location: "src/a.ts:10-18" }],
    [" : réponse à ton commentaire", { tickets: [], commentReply: true, location: null }],
    [` : réponse à ton commentaire · ${link(12)} ${link(14)} · \`src/a.ts:30-34\``, { tickets: [ticket(12), ticket(14)], commentReply: true, location: "src/a.ts:30-34" }],
  ])("lit « %s » après le titre d'un élément entier, d'un trivial et d'une vérification manuelle", (rest, expected) => {
    const view = read(["agent", `- 🔎 **E1** - **Titre**${rest} ➡️ ok : rien.\n\n🔎 **E2** - **Titre**${rest}\n\n**Enjeu** : x\n\n➡️ ok\n\n---\n\n🔎 **V1** - **Titre**${rest}\n\n➡️ ok si x`]);

    expect(view.otherTrivialItems).toMatchObject([{ key: "E1", kind: "trivial", title: "Titre", reason: "rien.", ...expected }]);
    expect(view.proposedOks).toMatchObject([{ key: "E2", kind: "full", title: "Titre", ...expected }]);
    expect(view.manualChecks).toMatchObject([{ key: "V1", kind: "full", title: "Titre", ...expected }]);
  });

  it.each([
    ["", null],
    [" : réponse à ton commentaire", null],
    [" : choix de conception", { adrs: [], validatedChoices: [] }],
    [" : choix de conception, ADR 0001", { adrs: ["ADR 0001"], validatedChoices: [] }],
    [" : choix de conception, ADR 0001, ADR 0007", { adrs: ["ADR 0001", "ADR 0007"], validatedChoices: [] }],
    [" : choix de conception, C3, C12", { adrs: [], validatedChoices: ["C3", "C12"] }],
    [` : choix de conception, ADR 0001, ADR 0007, C3 · ${link(14)} · \`src/a.ts:10-18\``, { adrs: ["ADR 0001", "ADR 0007"], validatedChoices: ["C3"] }],
    [` : réponse à ton commentaire · choix de conception, C3 · ${link(14)}`, { adrs: [], validatedChoices: ["C3"] }],
    [" : choix de conception, ADR 12, spec #142, D4, C3", { adrs: [], validatedChoices: ["C3"] }],
    [" : choix de conception, la règle du dépôt", { adrs: [], validatedChoices: [] }],
  ])("lit le choix de conception et ce qu'il applique dans « %s », sur un élément en entier comme sur un trivial", (rest, designChoice) => {
    const view = read(["agent", `- 🔎 **E1** - **Titre**${rest} ➡️ ok : rien.\n\n🔎 **E2** - **Titre**${rest}\n\n**Enjeu** : x\n\n➡️ ok`]);
    const expected = {
      designChoice,
      commentReply: rest.includes("réponse à ton commentaire"),
      tickets: rest.includes(link(14)) ? [ticket(14)] : [],
      location: rest.includes("src/a.ts") ? "src/a.ts:10-18" : null,
    };

    expect(itemIn(view, "E1")).toMatchObject({ kind: "trivial", ...expected });
    expect(itemIn(view, "E2")).toMatchObject({ kind: "full", ...expected });
  });

  it("ne prend pas pour la mention un choix de conception que cite le titre ou la raison", () => {
    const view = read(["agent", `- 🔎 **E1** - **Un choix de conception, C3** : ${link(12)} ➡️ ok : suit · choix de conception, C4.`]);

    expect(view.otherTrivialItems).toMatchObject([{ key: "E1", designChoice: null }]);
  });

  it("ne compte pas parmi les tickets de l'élément celui que cite son titre, un de ses textes ou la raison d'un trivial", () => {
    const view = read(["agent", `- 🔎 **E1** - **Titre** : ${link(12)} ➡️ ok : suit ${link(99)}.\n\n🔎 **E2** - **Suit ${link(98)}** : ${link(12)}\n\n**Enjeu** : ${link(99)}\n\n➡️ ok`]);

    expect(view.otherTrivialItems[0]).toMatchObject({ tickets: [ticket(12)] });
    expect(view.proposedOks[0]).toMatchObject({ tickets: [ticket(12)] });
  });

  it.each(["http://github.com/r/issues/14", "javascript:alert(1)"])("garde le numéro d'un ticket sans son lien « %s », qui n'est pas en https", (url) => {
    expect(read(["agent", `- 🔎 **E1** - **Titre** : [#14](${url}) ➡️ ok : rien.`]).otherTrivialItems[0]).toMatchObject({ tickets: [{ number: 14, url: null }] });
  });

  it("range une réponse à un commentaire dans le paquet de son verdict proposé", () => {
    const commentReply = (key: string, verdict: string) => `🔎 **${key}** - **Titre** : réponse à ton commentaire\n\n➡️ ${verdict}`;
    const view = read(["agent", separated(commentReply("E1", "ok"), commentReply("E2", "Demander : « x »"))]);

    expect(lists(view)).toEqual({ changeRequests: ["E2"], oks: ["E1"], trivials: [], checks: [] });
  });
});

describe("notes", () => {
  const notes = "- L41 : une\n- L41-42 : deux\n- L90 : ailleurs";

  it("se placent sous la dernière ligne qu'elles commentent quand l'extrait donne ses numéros", () => {
    const hunks = "```diff\n@@ -41,2 +41,2 @@ titre\n-ancien\n+nouveau\n suite\n@@ -50,1 +50,2 @@\n fin\n+ajout\n```";

    expect(excerptOf(`${hunks}\n\n${notes}`)).toEqual(["41-ancien", "41+nouveau", "note L41", "42 suite", "note L41-42", "50 fin", "51+ajout", "note L90"]);
  });

  it("se lisent avec leurs lignes en gras ou énumérées", () => {
    expect(excerptOf("```diff\n@@ -1,2 +1,2 @@\n un\n deux\n```\n\n- **L1** : une\n- L1, L2 : deux")).toEqual(["1 un", "note L1", "2 deux", "note L1-2"]);
  });

  it("se placent sous une ligne retirée quand elles ne commentent qu'elle", () => {
    expect(excerptOf("```diff\n@@ -41,2 +40,1 @@\n-ancien\n suite\n```\n\n- L41 : une")).toEqual(["41-ancien", "note L41", "40 suite"]);
  });

  it("se placent sous l'extrait quand il ne donne pas ses numéros", () => {
    expect(excerptOf(`\`\`\`diff\n-ancien\n+nouveau\n[…]\n suite\n\`\`\`\n\n${notes}`)).toEqual([
      "-ancien", "+nouveau", " […]", " suite", "note L41", "note L41-42", "note L90",
    ]);
  });

  it("ne numérote plus les lignes qui suivent un passage sauté", () => {
    expect(excerptOf("```diff\n@@ -1,9 +1,9 @@\n un\n[…]\n neuf\n```")).toEqual(["1 un", " […]", " neuf"]);
  });
});

describe("présentations répétées", () => {
  it("remplace l'ancienne, à sa place, et attend de nouveau un verdict", () => {
    const view = read(["agent", separated(full("E1"), full("E2"))], ["human", "E1 : non, renomme-le\nE2 : oui"], ["agent", full("E1", { title: "Nouveau titre" })]);

    expect(view.proposedOks).toMatchObject([
      { key: "E1", title: "Nouveau titre", judged: false, sentVerdict: null },
      { key: "E2", judged: true },
    ]);
    expect(reviewLineIn(view)).toMatchObject({ verdictCount: 1, expectedCount: 2 });
  });

  it("sort des triviaux un trivial présenté en entier", () => {
    const view = read(["agent", `${trivial("E1")}\n${trivial("E2")}`], ["human", "Je rouvre E2"], ["agent", full("E2", { verdict: "Demander : « x »" })]);

    expect(lists(view)).toEqual({ changeRequests: ["E2"], oks: [], trivials: ["E1"], checks: [] });
  });
});

describe("verdicts du composer", () => {
  const presented = separated(full("E1", { verdict: "Demander : « x »" }), full("E2"), full("V1", { verdict: "ok si ça marche" }), full("V2", { verdict: "reportée : E1" }));
  const sent = (text: string) => {
    const view = read(["agent", presented], ["human", text]);
    return Object.fromEntries(
      itemsOf(view).flatMap(({ key, sentVerdict }) => (sentVerdict === null ? [] : [[key, sentVerdict.kind]])),
    );
  };

  it.each([
    ["E1 : oui\nE2 : oui\nV1 : oui\nV2 : oui", { E1: "changeRequest", E2: "ok", V1: "ok", V2: "postponed" }],
    ["Merci.\nE1 : ok\n  E2: renomme-le\nV1 : rien ne se passe\nV2 : ok : la vérification passe", { E1: "ok", E2: "changeRequest", V1: "failed", V2: "ok" }],
    ["Je reviens sur E1 : ok\nJe reviens sur V1 : reportée, pas de téléphone", { E1: "ok", V1: "postponed" }],
    ["**E1** : ok", { E1: "ok" }],
    ["E1 : ok\nE1 : change-le", { E1: "changeRequest" }],
    ["E1 : en suspens\nE2 : ok\nJe reviens sur E2 : en suspens.", {}],
    ["OK pour E1 : très bien\nE1 ok; E2 ok\nE1 :\nSur E2, pas encore un verdict : pourquoi ?\nE12 : ok", {}],
  ])("lit « %s »", (text, expected) => {
    expect(sent(text)).toEqual(expected);
  });

  it("met un élément en suspens : il n'attend plus de verdict, jusqu'à ce que l'agent le présente de nouveau", () => {
    const messages: Parameters<typeof thread> = [["agent", presented], ["human", "V2 : oui\nE1 : en suspens\nV1 : ok"], ["human", "Je reviens sur V1 : en suspens"]];
    const held = read(...messages);

    expect(held.proposedChangeRequests).toMatchObject([{ key: "E1", onHold: true, judged: false, sentVerdict: null }]);
    expect(held.manualChecks).toMatchObject([{ key: "V1", onHold: true, judged: false, sentVerdict: null }, { key: "V2", onHold: false, judged: true }]);
    expect(reviewLineIn(held)).toEqual({ verdictCount: 1, expectedCount: 2, trivialCount: 0, onHoldCount: 2 });
    expect(held.firstOpened).toBeNull();

    const presentedAgain = read(...messages, ["agent", full("V1", { verdict: "ok si ça marche" })]);
    expect(presentedAgain.manualChecks[0]).toMatchObject({ key: "V1", onHold: false, judged: false });
    expect(reviewLineIn(presentedAgain)).toMatchObject({ verdictCount: 1, expectedCount: 3, onHoldCount: 1 });
    expect(presentedAgain.firstOpened).toBe("V1");

    expect(read(...messages, ["human", "E1 : ok"]).proposedChangeRequests).toMatchObject([{ key: "E1", onHold: false, judged: true }]);
  });

  it("met aussi en suspens un trivial, qui ne compte plus parmi eux", () => {
    const view = read(["agent", trivial("E1")], ["human", "E1 : en suspens"]);

    expect(view.otherTrivialItems).toMatchObject([{ key: "E1", onHold: true, judged: false }]);
    expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 0, trivialCount: 0, onHoldCount: 1 });
  });

  it("garde en suspens un élément que clôt une soumission", () => {
    const view = read(["agent", presented], ["human", "E1 : en suspens"], ["agent", submission]);

    expect(view.proposedChangeRequests).toMatchObject([{ key: "E1", onHold: true, sentVerdict: null }]);
    expect(reviewLineIn(view)).toBeNull();
  });

  it("ne compte pas un verdict écrit avant la présentation, ni celui d'un trivial", () => {
    const view = read(["human", "E1 : ok"], ["agent", `${trivial("E3")}\n\n${full("E1")}`], ["human", "E3 : oui"]);

    expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 1, trivialCount: 1, onHoldCount: 0 });
  });
});

it("revient avec l'élément présenté après une soumission, et ne compte que lui", () => {
  const view = read(["agent", separated(full("E1"), full("E2"), submission, full("E3"))]);

  expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 1, trivialCount: 0, onHoldCount: 0 });
  expect(view.proposedOks.map(({ judged }) => judged)).toEqual([true, true, false]);
});

const adopted: UnsentVerdict = { kind: "adopted" };
const ok: UnsentVerdict = { kind: "ok" };
const request = (text: string): UnsentVerdict => ({ kind: "changeRequest", text });
const passed: UnsentVerdict = { kind: "passed" };
const failed = (text: string): UnsentVerdict => ({ kind: "failed", text });
const postponed = (text = ""): UnsentVerdict => ({ kind: "postponed", text });
const itemIn = (view: GuidedReviewView, key: string) => itemsOf(view).find((item) => item.key === key)!;

/** Un thread où l'humain juge : `messages` peut grandir, et chaque valeur répond au message que la vue du moment désigne. */
function reviewOf(...first: Parameters<typeof thread>) {
  const messages = [...first];
  const metadata: Record<string, unknown> = {};
  const view = () => readGuidedReview({ messages: thread(...messages), metadata });
  const patch = ({ set = {}, remove = [] }: MetadataPatch) => {
    Object.assign(metadata, set);
    for (const key of remove) delete metadata[key];
  };
  const messageIdOf = (key: string) => itemIn(view(), key).judging!.messageId;
  return {
    view,
    say: (...more: Parameters<typeof thread>) => void messages.push(...more),
    judge: (verdicts: Record<string, UnsentVerdict>) =>
      patch(unsentVerdictsPatch(Object.entries(verdicts).map(([key, verdict]) => ({ key, messageId: messageIdOf(key), verdict })))),
    type: (key: string, text: string, kind: VerdictTextKind = "changeRequest") =>
      patch(verdictTextPatch(key, kind, itemIn(view(), key).judging!.verdictTextMessageId, text)),
    unsent: (key: string) => itemIn(view(), key).unsentVerdict?.text ?? null,
    textOf: (key: string, kind: VerdictTextKind = "changeRequest") => itemIn(view(), key).judging?.verdictTexts[kind] ?? null,
  };
}

const proposedRequest = (key: string, text = "« x »") => full(key, { verdict: `Demander : ${text}` });

describe("paquets des choix de conception", () => {
  const COVERED = "choix de conception, ADR 0001, C3";
  const marked = (source: string, mention = "choix de conception") => source.replace("** : ", `** : ${mention} · `);
  /** Les éléments de chaque paquet, puis les vérifications manuelles. */
  const packets = (view: GuidedReviewView) => [
    keys(view.fullDesignChoices),
    keys(view.proposedChangeRequests),
    keys(view.proposedOks),
    keys(view.coveredDesignChoices),
    keys(view.otherTrivialItems),
    keys(view.manualChecks),
  ];

  it("range un choix de conception présenté en entier dans le premier, quel que soit son verdict proposé, même couvert ou en réponse à un commentaire", () => {
    const view = read([
      "agent",
      separated(
        full("E1"),
        proposedRequest("E2"),
        marked(full("E3")),
        marked(proposedRequest("E4")),
        marked(full("E5"), COVERED),
        marked(full("E6"), "réponse à ton commentaire · choix de conception"),
        full("V1"),
      ),
    ]);

    expect(packets(view)).toEqual([["E3", "E4", "E5", "E6"], ["E2"], ["E1"], [], [], ["V1"]]);
    expect(keys(itemsOf(view))).toEqual(["E3", "E4", "E5", "E6", "E2", "E1", "V1"]);
  });

  it("range un trivial parmi les couverts quand il nomme une ADR ou un choix validé, et parmi les autres triviaux sinon", () => {
    const view = read([
      "agent",
      [
        trivial("E1"),
        marked(trivial("E2")),
        marked(trivial("E3"), "choix de conception, ADR 0001"),
        marked(trivial("E4"), "choix de conception, C3"),
        marked(trivial("E5"), "choix de conception, la règle du dépôt"),
      ].join("\n"),
    ]);

    expect(packets(view)).toEqual([[], [], [], ["E3", "E4"], ["E1", "E2", "E5"], []]);
    expect(keys(itemsOf(view))).toEqual(["E3", "E4", "E1", "E2", "E5"]);
  });

  const openedAfterIn = (review: ReturnType<typeof reviewOf>) => (key: string) => itemIn(review.view(), key).judging!.openedByVerdict;

  it("s'ouvre sur le premier choix de conception sans verdict, puis sur une demande proposée, puis sur une vérification manuelle", () => {
    const review = reviewOf(["agent", separated(full("V1"), proposedRequest("E1"), full("E2"), marked(full("E3")), marked(proposedRequest("E4")))]);
    const firstOpenedAfter = (verdicts: Record<string, UnsentVerdict>) => {
      review.judge(verdicts);
      return review.view().firstOpened;
    };

    expect(review.view().firstOpened).toBe("E3");
    expect(firstOpenedAfter({ E3: adopted })).toBe("E4");
    expect(firstOpenedAfter({ E4: ok })).toBe("E1");
    expect(firstOpenedAfter({ E1: adopted })).toBe("V1");
    expect(firstOpenedAfter({ V1: passed })).toBeNull();
  });

  it("ouvre après un verdict le choix de conception suivant, puis les demandes proposées, puis l'élément sauté, jamais une vérification", () => {
    const review = reviewOf(["agent", separated(proposedRequest("E1"), full("E2"), marked(full("E3")), marked(proposedRequest("E4")), proposedRequest("E5"), full("V1"))]);
    const openedAfter = openedAfterIn(review);

    expect(["E3", "E4", "E1", "E5", "E2", "V1"].map(openedAfter)).toEqual(["E4", "E1", "E5", "E3", null, null]);
    review.judge({ E4: ok, E1: adopted });
    expect(["E3", "E5"].map(openedAfter)).toEqual(["E5", "E3"]);
    review.judge({ E5: adopted });
    expect(openedAfter("E3")).toBeNull();
  });

  it("s'adoptent paquet par paquet, sans les demandes proposées ni les verdicts déjà donnés, puis ouvrent le suivant qui reste", () => {
    const review = reviewOf([
      "agent",
      separated(full("E1"), full("E2"), marked(full("E3")), marked(proposedRequest("E4")), marked(full("E5")), marked(full("E6")), marked(trivial("E7"), COVERED)),
    ]);
    review.judge({ E5: request("Renomme-le") });
    const { adoptableOks } = review.view();
    const openedByAdoption = (key: string) => itemIn(review.view(), key).judging!.openedByAdoption;

    expect([keys(adoptableOks.fullDesignChoices), keys(adoptableOks.proposedOks)]).toEqual([["E3", "E6"], ["E1", "E2"]]);
    expect(["E3", "E6", "E1"].map(openedByAdoption)).toEqual(["E4", "E4", null]);
    review.judge({ E4: ok });
    expect(openedByAdoption("E3")).toBeNull();
  });

  it("dit de chaque trivial si l'envoi l'accepte, et compte parmi eux tous les choix de conception, même sans rien de nommé", () => {
    const trivials = [trivial("E1"), marked(trivial("E2")), marked(trivial("E3"), COVERED), marked(trivial("E4"), COVERED), marked(trivial("E5"), COVERED)];
    const review = reviewOf(["agent", separated(trivials.join("\n"), marked(full("E6")))], ["human", "E4 : en suspens"], ["human", "Je rouvre E5"]);
    const accepted = () => {
      const { coveredDesignChoices, otherTrivialItems } = review.view();
      return [coveredDesignChoices, otherTrivialItems].map((items) => keys(items.filter(({ acceptedBySending }) => acceptedBySending)));
    };

    expect(accepted()).toEqual([["E3"], ["E1", "E2"]]);
    expect(review.view().sending).toMatchObject({ acceptedTrivialCount: 3, acceptedDesignChoiceCount: 2 });

    review.say(["human", "E6 : oui"]);
    expect(accepted()).toEqual([[], []]);
    expect(review.view().sending).toMatchObject({ acceptedTrivialCount: 0, acceptedDesignChoiceCount: 0 });
  });

  it("rejoint le premier une fois rouvert puis présenté en entier, et bloque l'envoi d'ici là", () => {
    const review = reviewOf(["agent", marked(trivial("E1"), COVERED)], ["human", "Je rouvre E1"]);
    expect(packets(review.view())[3]).toEqual(["E1"]);
    expect(review.view().sending).toMatchObject({ message: null, reopenedTrivialCount: 1 });

    review.say(["agent", marked(full("E1"), COVERED)]);
    expect(packets(review.view())).toEqual([["E1"], [], [], [], [], []]);
    expect(review.view()).toMatchObject({ firstOpened: "E1", sending: { missingCount: 1, reopenedTrivialCount: 0 } });
  });
});

describe("message des verdicts", () => {
  const presented = separated(proposedRequest("E1"), full("E2"), "🔎 **E3** illisible", proposedRequest("E4"), full("E5"));

  it("porte une ligne par élément, dans l'ordre où l'agent les a présentés", () => {
    const review = reviewOf(["agent", presented]);
    review.judge({ E5: request("Renomme-le\n\n  en `lireVue`.  "), E4: ok, E3: ok, E2: adopted, E1: adopted });

    expect(review.view().sending).toMatchObject({
      message: "E1 : oui\nE2 : oui\nE3 : ok\nE4 : ok\nE5 : Renomme-le en `lireVue`.",
      missingCount: 0,
      unsentCount: 5,
    });
  });

  it("laisse adopter ensemble les seuls ok proposés encore sans verdict", () => {
    const review = reviewOf(["agent", separated(presented, full("E6"), full("E7"))], ["human", "E2 : oui"]);
    review.judge({ E5: request("Renomme-le") });

    expect(keys(review.view().adoptableOks.proposedOks)).toEqual(["E6", "E7"]);
  });

  it.each<[string, UnsentVerdict]>([
    ["adopté", adopted],
    ["« ok »", ok],
    ["une demande", request("Renomme-le")],
    ["une demande sur plusieurs lignes, dont une a la forme d'un verdict", request("Fais ceci :\r\nE2 : ok\n- **cela**")],
    ["une demande en gras", request("**Renomme**-le")],
    ["une demande avec un séparateur de lignes Unicode", request("a\u2028b")],
    ...["ok", "OK !", "oui", "Oui.", "en suspens", "ok : renomme-le", "reportée", "reportée : plus tard"].map(
      (text): [string, UnsentVerdict] => [`une demande dont le texte est « ${text} »`, request(text)],
    ),
  ])("est relu comme les mêmes verdicts : %s", (_, verdict) => {
    for (const key of ["E1", "E2", ...(verdict.kind === "adopted" ? [] : ["E3"])]) {
      const review = reviewOf(["agent", key === "E3" ? "🔎 **E3** illisible" : separated(key === "E1" ? proposedRequest(key) : full(key))]);
      review.judge({ [key]: verdict });
      const { unsentVerdict } = itemIn(review.view(), key);
      review.say(["human", review.view().sending.message!]);

      const { sentVerdict, judged } = itemIn(review.view(), key);
      expect(judged).toBe(true);
      expect(sentVerdict).toEqual(unsentVerdict);
      expect(sentVerdict!.kind).toBe(verdict.kind === "adopted" ? (key === "E1" ? "changeRequest" : "ok") : verdict.kind);
      expect(review.view().sending).toMatchObject({ message: null, unsentCount: 0, missingCount: 0 });
    }
  });

  it("attend qu'aucun verdict ne manque, et compte ceux du composer", () => {
    const review = reviewOf(["agent", presented]);
    review.judge({ E1: adopted, E2: adopted });
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 3 });
    expect(reviewLineIn(review.view())).toMatchObject({ verdictCount: 2, expectedCount: 5 });

    review.say(["human", "E3 : ok\nE4 : non, laisse"]);
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1 });
    review.judge({ E5: adopted });

    expect(review.view().sending.message).toBe("E1 : oui\nE2 : oui\nE5 : oui");
    expect(reviewLineIn(review.view())).toMatchObject({ verdictCount: 5, expectedCount: 5 });
  });

  it("attend aussi le verdict d'une vérification manuelle, qui part avec les autres", () => {
    const review = reviewOf(["agent", separated(full("E1"), full("V1", { verdict: "ok si ça marche" }))]);
    review.judge({ E1: adopted });
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1 });
    expect(review.view().firstOpened).toBe("V1");

    review.judge({ V1: failed("Rien ne\nse passe") });
    expect(review.view().sending.message).toBe("E1 : oui\nV1 : Rien ne se passe");
  });

  it("n'adopte pas un verdict que l'agent ne propose pas", () => {
    const review = reviewOf(["agent", "🔎 **E1** illisible"]);
    review.judge({ E1: adopted });

    expect(review.unsent("E1")).toBeNull();
  });

  it("change d'identifiant quand un message de verdicts arrive, et lui seul", () => {
    const review = reviewOf(["agent", separated(full("E1"), full("E2"))]);
    const { sendingId } = review.view().sending;
    review.judge({ E1: adopted });
    review.say(["human", "Une question."], ["agent", full("E3")], ["human", "E2 : en suspens"]);
    expect(review.view().sending.sendingId).toBe(sendingId);

    review.say(["human", "E1 : oui"]);
    expect(review.view().sending.sendingId).not.toBe(sendingId);
  });

  it.each([
    [{}, false],
    [{ agentWorking: true }, true],
    [{ queuedMessages: ["Bonjour.\nE1 : oui"] }, true],
    [{ queuedMessages: ["Bonjour."] }, false],
  ])("dit s'il peut encore arriver : %j", (activity, canArrive) => {
    expect(readGuidedReview({ messages: thread(["agent", full("E1")]), ...activity }).sending.canArrive).toBe(canArrive);
  });
});

describe("élément en suspens et envoi", () => {
  const presentedOnHold = () => reviewOf(["agent", separated(proposedRequest("E1"), full("E2"), full("V1"))], ["human", "E1 : en suspens\nV1 : en suspens"]);

  it("ne bloque pas l'envoi des autres verdicts, et n'y a pas de ligne", () => {
    const review = presentedOnHold();
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1 });
    review.judge({ E2: adopted });

    expect(review.view().sending).toMatchObject({ message: "E2 : oui", missingCount: 0, unsentCount: 1 });
    expect(reviewLineIn(review.view())).toEqual({ verdictCount: 1, expectedCount: 1, trivialCount: 0, onHoldCount: 2 });
  });

  it("attend de nouveau un verdict quand l'agent le présente de nouveau", () => {
    const review = presentedOnHold();
    review.judge({ E2: adopted });
    review.say(["agent", proposedRequest("E1")]);

    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1 });
  });

  it("n'est plus en suspens dès que l'humain le juge dans l'app, et part avec les autres", () => {
    const review = presentedOnHold();
    review.judge({ E1: ok, E2: adopted });

    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: false, judged: false, unsentVerdict: { kind: "ok" } });
    expect(review.view().sending.message).toBe("E1 : ok\nE2 : oui");
    expect(reviewLineIn(review.view())).toEqual({ verdictCount: 2, expectedCount: 2, trivialCount: 0, onHoldCount: 1 });

    review.say(["human", "E1 : en suspens"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: true, unsentVerdict: null });
    expect(review.view().sending.message).toBe("E2 : oui");
  });

  it("ne s'adopte pas avec les ok proposés", () => {
    const review = reviewOf(["agent", separated(full("E1"), full("E2"))], ["human", "E1 : en suspens"]);

    expect(keys(review.view().adoptableOks.proposedOks)).toEqual(["E2"]);
  });

  it("n'est pas accepté par l'envoi quand il est trivial, et ne l'est plus une fois rouvert", () => {
    const review = reviewOf(["agent", `${trivial("E1")}\n${trivial("E2")}`], ["human", "E1 : en suspens"]);
    expect(review.view().sending).toMatchObject({ message: "E2 : oui", acceptedTrivialCount: 1 });

    review.say(["agent", full("E3")], ["human", "E3 : oui"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: true, judged: false });
    expect(itemIn(review.view(), "E2").judged).toBe(true);

    review.say(["human", "Je reviens sur E2 : en suspens"]);
    expect(itemIn(review.view(), "E2")).toMatchObject({ onHold: true, judged: false });

    review.say(["human", "Je rouvre E1"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: false, judged: false });
    expect(review.view().sending).toMatchObject({ message: null, acceptedTrivialCount: 0 });
  });
});

describe("triviaux acceptés par l'envoi", () => {
  const trivials = `${trivial("E1")}\n${trivial("E2")}`;

  it("se comptent avant l'envoi, sans ligne à eux, et n'attendent plus rien après", () => {
    const review = reviewOf(["agent", separated(trivials, full("E3"))]);
    review.judge({ E3: adopted });
    expect(review.view().sending).toMatchObject({ message: "E3 : oui", acceptedTrivialCount: 2 });

    review.say(["human", "E3 : oui"]);

    expect(review.view().sending).toMatchObject({ message: null, acceptedTrivialCount: 0 });
    expect(review.view().otherTrivialItems.map(({ judged }) => judged)).toEqual([true, true]);
  });

  it("ont chacun leur ligne quand il n'y a qu'eux", () => {
    const review = reviewOf(["agent", trivials]);
    expect(review.view().sending).toMatchObject({ message: "E1 : oui\nE2 : oui", acceptedTrivialCount: 2, unsentCount: 0 });

    review.say(["human", review.view().sending.message!]);
    expect(review.view().sending).toMatchObject({ message: null, acceptedTrivialCount: 0 });

    review.say(["agent", trivial("E3")]);
    expect(review.view().sending.message).toBe("E3 : oui");
  });

  it("ne comptent pas un trivial que l'humain a rouvert", () => {
    const review = reviewOf(["agent", trivials], ["human", "Je rouvre E2"]);
    expect(review.view().sending).toMatchObject({ message: null, acceptedTrivialCount: 1 });

    review.say(["human", "E1 : oui"]);
    expect(itemIn(review.view(), "E2").judged).toBe(false);
  });
});

describe("verdict et texte non envoyés", () => {
  it("se remplacent, et survivent à un autre message de l'humain comme à une présentation inchangée", () => {
    const review = reviewOf(["agent", proposedRequest("E1")]);
    review.judge({ E1: adopted });
    review.judge({ E1: request("Fais autrement") });
    review.type("E1", "Fais autrement, ou");
    review.say(["human", "Où en es-tu ?"], ["agent", proposedRequest("E1")]);

    expect(review.unsent("E1")).toBe("Fais autrement");
    expect(review.textOf("E1")).toBe("Fais autrement, ou");
    review.type("E1", "");
    expect(review.textOf("E1")).toBe("Fais autrement");
  });

  const lost = (review: ReturnType<typeof reviewOf>) => {
    expect(review.unsent("E1")).toBeNull();
    expect(review.textOf("E1") ?? "").toBe("");
  };
  const judged = () => {
    const review = reviewOf(["agent", proposedRequest("E1")]);
    review.judge({ E1: ok });
    review.type("E1", "Un texte");
    return review;
  };

  const onlyUnsentVerdictLost = (review: ReturnType<typeof reviewOf>) => {
    expect(review.unsent("E1")).toBeNull();
    expect(review.textOf("E1")).toBe("Un texte");
  };

  it("perdent le verdict, et lui seul, quand l'agent en propose un autre, même s'il revient ensuite au premier", () => {
    const review = judged();
    review.say(["agent", proposedRequest("E1", "« y »")]);
    onlyUnsentVerdictLost(review);

    review.say(["agent", proposedRequest("E1")]);
    onlyUnsentVerdictLost(review);
  });

  it("perdent le verdict, et lui seul, quand l'humain laisse l'élément en suspens par le composer", () => {
    const review = judged();
    review.say(["human", "E1 : en suspens"]);
    onlyUnsentVerdictLost(review);
    review.say(["agent", proposedRequest("E1")]);
    onlyUnsentVerdictLost(review);

    review.type("E1", "Un autre texte");
    review.judge({ E1: adopted });
    expect(review.textOf("E1")).toBe("Un autre texte");
    expect(review.unsent("E1")).toBe("oui");
  });

  it("sont perdus quand un envoi accepte l'élément devenu trivial, même s'il revient en entier", () => {
    const review = judged();
    review.say(["agent", separated(trivial("E1"), full("E2"))], ["human", "E2 : ok"], ["agent", proposedRequest("E1")]);

    lost(review);
  });

  it("sont perdus quand l'humain juge par le composer, même si l'élément revient inchangé ou est remis à plus tard", () => {
    const review = judged();
    review.say(["human", "E1 : oui"]);
    lost(review);
    review.say(["agent", proposedRequest("E1")]);
    lost(review);

    review.say(["human", "E1 : oui"], ["human", "Je reviens sur E1 : en suspens"]);
    lost(review);
    review.judge({ E1: adopted });
    expect(review.unsent("E1")).toBe("oui");
  });

  it("sont perdus quand une soumission clôt l'élément, même s'il revient", () => {
    const review = judged();
    review.say(["agent", submission], ["agent", proposedRequest("E1")]);

    lost(review);
  });

  it("ne valent rien sous une forme inconnue", () => {
    const messages = thread(["agent", full("E1")]);
    for (const value of ["ok", { messageId: "1", verdict: { kind: "autre" } }, { verdict: ok }])
      expect(readGuidedReview({ messages, metadata: { "unsentVerdict/E1": value } }).proposedOks[0]!.unsentVerdict).toBeNull();
  });
});

describe("verdict d'une vérification manuelle", () => {
  const PROPOSALS = { okIf: "ok si ça marche", ok: "ok : sans objet, #2 remplace ce comportement", postponed: "reportée : E1 y touche", failed: "Le bouton reste gris." };
  const PASSED = "ok : la vérification passe";
  const NO_REASON = "reportée : sans raison donnée";

  /** Le verdict écrit, puis relu dans le message que l'humain envoie. */
  const roundTrip = (presented: string, verdict: UnsentVerdict) => {
    const review = reviewOf(["agent", presented]);
    review.judge({ V1: verdict });
    const { unsentVerdict } = itemIn(review.view(), "V1");
    review.say(["human", review.view().sending.message!]);
    const { sentVerdict, judged } = itemIn(review.view(), "V1");
    expect(judged).toBe(true);
    expect(sentVerdict).toEqual(unsentVerdict);
    return [sentVerdict!.text, sentVerdict!.kind];
  };

  it.each<[keyof typeof PROPOSALS, UnsentVerdict, string, string]>([
    ["okIf", passed, "oui", "ok"],
    ["ok", passed, "oui", "ok"],
    ["postponed", passed, PASSED, "ok"],
    ["failed", passed, PASSED, "ok"],
    ["okIf", postponed(), NO_REASON, "postponed"],
    ["ok", postponed(" \n"), NO_REASON, "postponed"],
    ["failed", postponed(), NO_REASON, "postponed"],
    ["postponed", postponed(), "oui", "postponed"],
    ["okIf", postponed("pas de\ntéléphone"), "reportée : pas de téléphone", "postponed"],
    ["postponed", postponed("ok"), "reportée : ok", "postponed"],
    ["failed", adopted, "oui", "failed"],
  ])("sur « %s » proposé, %j s'écrit « %s » et se relit « %s »", (proposal, verdict, text, kind) => {
    expect(roundTrip(full("V1", { verdict: PROPOSALS[proposal] }), verdict)).toEqual([text, kind]);
  });

  it.each(["ok", "OK !", "ok : mais lent", "oui", "En suspens.", "reportée", "Reportée : plus tard", "reporté d'un jour"])(
    "l'échec « %s » se relit comme un échec, quel que soit le verdict proposé",
    (text) => {
      for (const verdict of Object.values(PROPOSALS))
        expect(roundTrip(full("V1", { verdict }), failed(text))).toEqual([`Échec : « ${text} »`, "failed"]);
    },
  );

  it("laisse tel quel un échec qui ne se lit que comme un échec", () => {
    for (const text of ["Reporter ne marche pas", "ok, mais le bouton reste gris", "Échec au second essai"])
      expect(roundTrip(full("V1", { verdict: PROPOSALS.okIf }), failed(text))).toEqual([text, "failed"]);
  });

  it("vaut aussi pour une vérification illisible", () => {
    expect(roundTrip("🔎 **V1** illisible", passed)).toEqual([PASSED, "ok"]);
    expect(roundTrip("🔎 **V1** illisible", postponed())).toEqual([NO_REASON, "postponed"]);
  });

  it.each([PROPOSALS.failed, "ok, mais le bouton reste gris", "OK ne répond pas", "reportée ne s'affiche pas", "Demander ne marche pas"])(
    "lit comme un échec proposé, en entier, « %s », que l'agent présente de nouveau après un échec",
    (verdict) => {
      const { manualChecks } = read(["agent", full("V1", { verdict })]);

      expect(manualChecks[0]).toMatchObject({ proposedVerdict: { kind: "failed", text: verdict } });
    },
  );

  it.each([
    ["**ok**", { kind: "ok", text: "" }],
    ["ok.", { kind: "ok", text: "" }],
    ["reportée", { kind: "postponed", text: "" }],
    ["**ok si** ça marche", { kind: "okIf", text: "ça marche" }],
  ])("lit le verdict proposé « %s »", (verdict, proposedVerdict) => {
    expect(read(["agent", full("V1", { verdict })]).manualChecks[0]).toMatchObject({ proposedVerdict });
  });

  it("garde à part le texte d'un échec et celui d'une raison", () => {
    const review = reviewOf(["agent", full("V1", { verdict: PROPOSALS.okIf })]);
    review.type("V1", "Rien ne se p", "failed");
    review.type("V1", "Pas de télé", "postponed");
    expect([review.textOf("V1", "failed"), review.textOf("V1", "postponed")]).toEqual(["Rien ne se p", "Pas de télé"]);

    review.type("V1", "", "failed");
    review.judge({ V1: failed("Rien") });
    expect([review.textOf("V1", "failed"), review.textOf("V1", "postponed")]).toEqual(["Rien", "Pas de télé"]);
  });

  it.each<[string, Parameters<typeof thread>[number]]>([
    ["quand l'agent propose un autre verdict", ["agent", full("V1", { verdict: PROPOSALS.postponed })]],
    ["quand l'humain la laisse en suspens", ["human", "V1 : en suspens"]],
  ])("perd son verdict, mais ni le texte d'un échec ni celui d'une raison, %s", (_, message) => {
    const review = reviewOf(["agent", full("V1", { verdict: PROPOSALS.okIf })]);
    review.type("V1", "Rien ne se p", "failed");
    review.type("V1", "Pas de télé", "postponed");
    review.judge({ V1: passed });
    review.say(message);

    expect(review.unsent("V1")).toBeNull();
    expect([review.textOf("V1", "failed"), review.textOf("V1", "postponed")]).toEqual(["Rien ne se p", "Pas de télé"]);
  });

  it("en suspens, ne bloque pas l'envoi des autres, n'est pas ouverte après elles, et se juge encore", () => {
    const review = reviewOf(["agent", separated(proposedRequest("E1"), full("V1"), full("V2"))], ["human", "E1 : en suspens\nV1 : en suspens"]);
    expect(itemIn(review.view(), "V2").judging!.openedByVerdict).toBeNull();
    review.judge({ V2: failed("Rien ne se passe") });
    expect(review.view().sending).toMatchObject({ message: "V2 : Rien ne se passe", missingCount: 0 });

    review.judge({ V1: postponed() });
    expect(itemIn(review.view(), "V1").onHold).toBe(false);
    expect(review.view().sending.message).toBe(`V1 : ${NO_REASON}\nV2 : Rien ne se passe`);
  });

  it("ouvre la vérification suivante sans verdict, puis la première laissée, jamais une demande", () => {
    const review = reviewOf(["agent", separated(proposedRequest("E1"), full("V1"), full("V2"), full("V3"))]);
    const openedAfter = (key: string) => itemIn(review.view(), key).judging!.openedByVerdict;

    expect(["E1", "V1", "V3"].map(openedAfter)).toEqual([null, "V2", "V1"]);
    review.judge({ V1: passed, V2: postponed() });
    expect(["V1", "V3"].map(openedAfter)).toEqual(["V3", null]);
  });
});

it("ouvre après une demande jugée la suivante sans verdict, puis la première laissée, puis aucune", () => {
  const review = reviewOf(["agent", separated(proposedRequest("E1"), full("E2"), proposedRequest("E3"), proposedRequest("E4"))]);
  const openedAfter = (key: string) => itemIn(review.view(), key).judging!.openedByVerdict;

  expect([openedAfter("E1"), openedAfter("E3"), openedAfter("E4"), openedAfter("E2")]).toEqual(["E3", "E4", "E1", null]);
  review.judge({ E1: ok, E3: adopted });
  expect([openedAfter("E1"), openedAfter("E4")]).toEqual(["E4", null]);
  expect(review.view().firstOpened).toBe("E4");
});

describe("soumission", () => {
  const url = "https://github.com/r/pull/7";
  /** Une soumission, au format du framework. */
  const shown = (event = "Commenter", ...lines: string[]) =>
    [`📤 **Soumission** - **${event}** : [PR #7](${url})`, "**Message** : Relu.", lines.map((line) => `- ${line}`).join("\n")].join("\n\n").trim();
  const resolved = "✓ E1 · résolu";
  const request = "↩ E1 · `src/a.ts:41-41` : « Renomme-le »";
  const refused = "✗ E1 · refusé : renomme-le";
  const failedCheck = "✗ V1 · échouée : rien ne se passe";
  const postponedCheck = "⏸ V1 · reportée : à l'usage réel";

  /** Une revue dont l'agent a montré cette soumission, et où l'humain choisit un événement. */
  function submissionOf(text: string) {
    const review = [["agent", full("E1")], ["human", "E1 : oui"], ["agent", text]] as Parameters<typeof thread>;
    const metadata: Record<string, unknown> = {};
    const input = () => ({ messages: thread(...review), metadata });
    const submission = (activity: Partial<GuidedReviewInput> = {}) => submissionIn(readGuidedReview({ ...input(), ...activity }));
    return {
      submission,
      view: () => readGuidedReview(input()),
      toRead: () => pullRequestUrlToRead(input()),
      /** Stocke ce que rend une lecture de GitHub, à l'arrêt de l'agent. */
      read: (reading: GithubReading) => void Object.assign(metadata, postedReviewPatch(input(), reading).set),
      posting: (activity: Partial<GuidedReviewInput> = {}) => submission(activity)?.posting,
      say: (...more: Parameters<typeof thread>) => void review.push(...more),
      choose: (event: ReviewEvent) => void Object.assign(metadata, reviewEventPatch({ messageId: submission()!.messageId, event }).set),
      event: () => submission()?.event,
      message: () => submission()?.sending.message,
    };
  }

  it("se lit dans une vraie revue, avec sa pull request, son message et ses demandes", () => {
    const submission = submissionIn(read(...realGuidedReview.slice(0, 5)));

    expect(submission).toMatchObject({
      pullRequest: { number: 222, url: "https://github.com/charlouze/charlouze-skills/pull/222" },
      event: "requestChanges",
      approvable: false,
      outcomes: [
        { kind: "requested", key: "E1", location: "skills/setup-charlouze-skills/claude-md-block.md:41-41" },
        {
          kind: "requested",
          key: "E22",
          location: "docs/adr/0004-completer-matt-par-consignes.md:12-12",
          text: "D'accord avec l'amendement de l'ADR 0004 proposé ici, applique-le tel quel.",
        },
        { kind: "requested", key: "E23", location: "docs/adr/0011-bloc-du-plugin-ne-porte-que-des-lignes.md:13-13" },
        { kind: "refused", key: "E25", location: null, text: "corriger les deux renvois, comme dans le message" },
      ],
      resolvedCount: 20,
      checkedCount: 1,
      posting: { kind: "toPost" },
    });
    expect(submission!.body).toMatch(/^Relu\. Il manque une phrase .*leurs fils\.\n\nSur le point .*`docs\/agents\/subagent-models\.md`\.$/s);
    expect(submission!.sending.message).toBe("Poste la review : Demander des changements");
  });

  it("ouvre la revue à elle seule, sans aucun élément, et se fait poster comme une autre", () => {
    const messages = thread(["agent", "Rien à juger."], ["agent", shown("Approuver")]);
    const view = readGuidedReview({ messages });

    expect(view.stage.kind).toBe("submission");
    expect(submissionIn(view)).toMatchObject({ body: "Relu.", event: "approve", approvable: true, posting: { kind: "toPost" }, sending: { message: "Poste la review : Approuver" } });
  });

  it("n'existe pas tant qu'un élément attend un verdict", () => {
    expect(submissionIn(read(["agent", full("E1")]))).toBeNull();

    const review = submissionOf(shown());
    review.say(["human", "Je reviens sur E1 : en suspens"], ["agent", full("E1")]);
    expect(review.submission()).toBeNull();
    review.say(["human", "E1 : oui"], ["agent", shown()]);
    expect(review.event()).toBe("comment");
  });

  it.each([
    ["sans lien", "📤 **Soumission** - **Commenter** : PR #7"],
    ["dont le lien n'est pas en https", "📤 **Soumission** - **Commenter** : [PR #7](http://github.com/r/pull/7)"],
    ["dont le lien exécute du code", "📤 **Soumission** - **Commenter** : [PR #7](javascript:alert(1))"],
    ["sans pull request", "📤 **Soumission** - **Commenter**"],
    ["à l'ancien format", "📤 **#7** - **Commenter**"],
    ["citée dans un bloc de code", `\`\`\`\n${shown()}\n\`\`\``],
  ])("reste un message ordinaire %s", (_, text) => {
    const view = read(["agent", full("E1")], ["human", "Sur E1, pas encore un verdict : pourquoi ?"], ["agent", text]);

    expect(submissionIn(view)).toBeNull();
    expect(view.proposedOks[0]).toMatchObject({ judged: false, agentReply: text });
  });

  it("remplace celle que l'agent montre de nouveau, et y perd l'événement choisi", () => {
    const review = submissionOf(shown("Commenter", resolved));
    review.choose("approve");
    expect(review.message()).toBe("Poste la review : Approuver");

    review.say(["agent", "Je peux la reprendre."]);
    expect(review.event()).toBe("approve");
    review.say(["agent", shown("Commenter", resolved, resolved.replace("E1", "E2"))]);

    expect(review.submission()).toMatchObject({ event: "comment", resolvedCount: 2 });
  });

  it.each([
    ["une demande", request, { kind: "requested", key: "E1", location: "src/a.ts:41-41", text: "Renomme-le" }],
    ["une demande sans fichier", "↩ E1 : « Renomme-le »", { kind: "requested", key: "E1", location: null, text: "Renomme-le" }],
    ["un point refusé", refused, { kind: "refused", key: "E1", location: null, text: "renomme-le" }],
    ["un point refusé avec son fichier", "✗ E1 · `src/a.ts:1-2` · refusé : renomme-le", { kind: "refused", key: "E1", location: "src/a.ts:1-2", text: "renomme-le" }],
    ["un échec", failedCheck, { kind: "failed", key: "V1", location: null, text: "rien ne se passe" }],
    ["un report", postponedCheck, { kind: "postponed", key: "V1", location: null, text: "à l'usage réel" }],
    ["un report sans raison", "⏸️ **V1** · reportée", { kind: "postponed", key: "V1", location: null, text: "" }],
    ["une ligne qui s'écarte du format", "↩ E1 — voir `a` : renomme-le", { kind: "requested", key: "E1", location: null, text: "— voir `a` : renomme-le" }],
    ["une demande qui en cite une autre", "↩ E1 : « Un « mot » à changer »", { kind: "requested", key: "E1", location: null, text: "Un « mot » à changer" }],
    ["une demande en deux citations", "↩ E1 : « Un » ou « deux »", { kind: "requested", key: "E1", location: null, text: "« Un » ou « deux »" }],
  ])("lit %s, avec son élément, son fichier et son texte", (_, line, outcome) => {
    expect(submissionOf(shown("Commenter", line)).submission()).toMatchObject({ outcomes: [outcome], resolvedCount: 0, checkedCount: 0 });
  });

  it("compte les points résolus et les cases cochées, sans les ranger parmi les demandes", () => {
    const review = submissionOf(shown("Commenter", resolved, "✓ E2 · résolu", "☑ V1 · cochée : le bouton répond"));
    expect(review.submission()).toMatchObject({ outcomes: [], resolvedCount: 2, checkedCount: 1 });
  });

  it.each([
    ["en retrait", "Un.\n\n  Deux.\n  ```ts\n  a\n\n  b\n  ```", "Un.\n\nDeux.\n```ts\na\n\nb\n```"],
    ["tant que sa citation n'est pas fermée", "« Un.\n\nDeux :\n- trois »", "Un.\n\nDeux :\n- trois"],
    ["jusqu'à la fin du paragraphe", "Un,\ndeux.", "Un,\ndeux."],
  ])("lit le texte entier d'une demande, sur plusieurs lignes, %s, sans ce que l'agent écrit ensuite", (_, written, text) => {
    const review = submissionOf(`${shown("Commenter", `↩ E1 : ${written}`, resolved)}\n`);
    expect(review.submission()).toMatchObject({ outcomes: [{ text }], resolvedCount: 1 });

    expect(submissionOf(`${shown("Commenter", `↩ E1 : ${written}`)}\n\nJe poste cette review ?`).submission()!.outcomes).toMatchObject([{ text }]);
  });

  it.each([
    ["de plusieurs paragraphes sans retrait ni guillemets", "Un.\n\nDeux :\n\n```ts\na\n```", "Un.\n\nDeux :\n\n```ts\na\n```"],
    ["dont le code a son propre retrait", "« Écris :\n```yaml\na:\n  b: 1\n``` »", "Écris :\n```yaml\na:\n  b: 1\n```"],
  ])("lit en entier un texte %s, jusqu'à la ligne suivante de la soumission", (_, written, text) => {
    const review = submissionOf(shown("Commenter", `✗ E1 · refusé : ${written}`, resolved));
    expect(review.submission()).toMatchObject({ outcomes: [{ text }], resolvedCount: 1 });
  });

  it("garde avec le dernier texte la liste qui le suit", () => {
    expect(submissionOf(`${shown("Commenter", "✗ E1 · refusé : corrige :")}\n- a\n- b\n\nJe poste ?`).submission()!.outcomes).toMatchObject([{ text: "corrige :\n- a\n- b" }]);
  });

  it("lit sous son élément une ligne sans tiret, et des lignes que termine un retour chariot", () => {
    const text = shown("Commenter", resolved).concat("\n↩ E2 : « Renomme-le »\n- ✗ E3 · refusé : non");
    for (const written of [text, text.replaceAll("\n", "\r\n")])
      expect(submissionOf(written).submission()).toMatchObject({ approvable: false, resolvedCount: 1, outcomes: [{ key: "E2", text: "Renomme-le" }, { key: "E3", text: "non" }] });
  });

  it.each([
    ["une demande", request],
    ["un point refusé", refused],
    ["un échec", failedCheck],
  ])("ne se laisse pas approuver quand elle porte %s, même proposée ou choisie ainsi", (_, line) => {
    const review = submissionOf(shown("Approuver", resolved, line));
    expect(review.submission()).toMatchObject({ event: "requestChanges", approvable: false });
    review.choose("approve");
    expect(review.submission()).toMatchObject({ event: "requestChanges", approvable: false });
    review.choose("comment");
    expect(review.event()).toBe("comment");
  });

  it("ne se laisse pas approuver quand l'agent demande des changements sans qu'aucune demande se lise", () => {
    expect(submissionOf(shown("Demander des changements")).submission()!.approvable).toBe(false);
  });

  it.each([
    ["↩ général : « Renomme-le »", { kind: "requested", key: null, location: null, text: "général : « Renomme-le »" }],
    ["✗ · échouée : rien ne se passe", { kind: "refused", key: null, location: null, text: "échouée : rien ne se passe" }],
  ])("garde « %s », sans numéro d'élément, après un point résolu, et ne se laisse pas approuver", (line, outcome) => {
    const review = submissionOf(shown("Approuver", resolved, line, "☑ V1 · cochée : le bouton répond"));

    expect(review.submission()).toMatchObject({ outcomes: [outcome], resolvedCount: 1, checkedCount: 1, event: "requestChanges", approvable: false });
  });

  it("garde après un report une demande sans numéro d'élément, qui empêche d'approuver", () => {
    const review = submissionOf(shown("Approuver", resolved, "⏸ plus tard", "↩ général : renomme-le"));

    expect(review.submission()).toMatchObject({ outcomes: [{ kind: "postponed", key: null, text: "plus tard" }, { kind: "requested", key: null }], approvable: false });
  });

  it("laisse au texte d'une demande et au message de la review leurs lignes qui commencent par une marque", () => {
    const marked = "✗ `a()`\n✓ `b()`\n⏸ plus tard";
    expect(submissionOf(shown("Commenter", `↩ E1 : écris :\n${marked}`, resolved)).submission()).toMatchObject({ outcomes: [{ key: "E1", text: `écris :\n${marked}` }], resolvedCount: 1 });

    const alone = submissionOf(`${shown("Approuver")}\n\n${marked}\n\nMerci.`).submission();
    expect(alone).toMatchObject({ body: `Relu.\n\n${marked}\n\nMerci.`, outcomes: [], approvable: true });
  });

  it("se laisse approuver avec des points résolus et des reports", () => {
    const review = submissionOf(shown("Commenter", resolved, postponedCheck));
    review.choose("approve");

    expect(review.submission()).toMatchObject({ event: "approve", approvable: true });
  });

  it("propose, quand l'événement ne se lit pas, de demander des changements pour une demande ou un échec et de commenter sinon, et ignore un choix de forme inconnue ou d'un ancien format", () => {
    expect(submissionOf(shown("Autre")).event()).toBe("comment");
    for (const event of ["", " -", " - ****"])
      expect(submissionOf(`📤 **Soumission**${event} : [PR #7](${url})`).event()).toBe("comment");
    expect(submissionOf(`📤 **Soumission** - Approuver : [PR #7](${url})`).event()).toBe("approve");
    expect(submissionOf(shown("Autre", request)).event()).toBe("requestChanges");
    expect(submissionOf(shown("Autre", failedCheck)).event()).toBe("requestChanges");
    expect(submissionOf(shown("Autre", postponedCheck)).event()).toBe("comment");
    const messages = thread(["agent", `${full("E1")}\n\n${shown()}`]);
    const approved = { messageId: "1", event: "approve" };
    for (const reviewEvent of ["approve", { messageId: "1", event: "autre" }, { messageId: "0", event: "approve" }, { event: "approve" }])
      expect(submissionIn(readGuidedReview({ messages, metadata: { reviewEvent, "reviewEvent/7": approved } }))!.event).toBe("comment");
  });

  it.each([
    ["Un.\n\n- Deux.\n\n- ✓ E1 · résolu\n\nJe poste cette review ?", "Un.\n\n- Deux."],
    ["Un.\n\n- Deux.\n\nJe poste cette review ?", "Un.\n\n- Deux.\n\nJe poste cette review ?"],
    ["Un.\n\n---\n\nDeux.\n\n---", "Un.\n\n---\n\nDeux."],
  ])("garde tout son message, sans ce que l'agent écrit après la dernière ligne d'élément, ou avec quand elle n'en a pas : %j", (text, body) => {
    expect(submissionOf(`📤 **Soumission** - **Commenter** : [PR #7](${url})\n\n**Message** : ${text}`).submission()!.body).toBe(body);
  });

  it.each<[ReviewEvent, string]>([
    ["comment", "Poste la review : Commenter"],
    ["requestChanges", "Poste la review : Demander des changements"],
    ["approve", "Poste la review : Approuver"],
  ])("relit le message qui la fait poster comme elle l'a écrit : %s", (event, message) => {
    const review = submissionOf(shown());
    review.choose(event);
    expect(review.message()).toBe(message);

    expect(review.submission({ queuedMessages: [message] })!.sending).toMatchObject({ canArrive: true, queued: true });
    review.say(["human", message]);
    expect(review.posting({ agentWorking: true })).toEqual({ kind: "awaited", agentIs: "posting" });
  });

  it.each([
    ["Poste la review", "posting"],
    ["poste la review.", "posting"],
    ["C'est bon.\nPoste la review : approuver", "posting"],
    ["Poste la review plus tard", "replying"],
    ["Poste la review : pas encore, corrige d'abord", "replying"],
    ["approuve", "replying"],
  ])("sait si « %s », écrit dans le composer, la fait poster", (message, agentIs) => {
    const review = submissionOf(shown());
    const { sendingId } = review.submission()!.sending;
    review.say(["human", message]);

    expect(review.posting({ agentWorking: true })).toEqual({ kind: "awaited", agentIs });
    // L'envoi du plugin, suivi par son identifiant, finit avec le message qui la fait poster, et lui seul.
    expect(review.submission()!.sending.sendingId !== sendingId).toBe(agentIs === "posting");
  });

  it("change l'identifiant de son envoi quand l'agent la montre de nouveau, et pas pour un autre message", () => {
    const review = submissionOf(shown());
    const { sendingId } = review.submission()!.sending;
    review.say(["human", "Corrige le message."], ["agent", "Je le reprends."]);
    expect(review.submission()!.sending.sendingId).toBe(sendingId);

    review.say(["agent", shown()]);
    expect(review.submission()!.sending.sendingId).not.toBe(sendingId);
  });

  describe("une fois l'humain passé après elle", () => {
    // Un message par seconde : la soumission est le troisième, l'accord de l'humain le quatrième.
    const by = (author: string | null, second: number, event: ReviewEvent | "dismissed" = "comment") => ({
      author,
      postedAt: second * 1000,
      event,
      url: `${url}/${second}`,
    });
    const reading = (...reviews: ReturnType<typeof by>[]): GithubReading => ({ kind: "read", account: "moi", reviews });

    it("ne se lit sur GitHub, par son lien, qu'après un message de l'humain et tant qu'elle n'est pas postée", () => {
      const review = submissionOf(shown());
      expect(review.toRead()).toBeNull();

      review.say(["human", "approuve"], ["agent", "Je poste."]);
      expect(review.toRead()).toBe(url);
      review.read(reading());
      expect(review.toRead()).toBe(url);
      review.read(reading(by("moi", 5)));
      expect(review.toRead()).toBeNull();
      expect(pullRequestUrlToRead({ messages: thread(["agent", shown()], ["human", "ok"]) })).toBe(url);
    });

    it("garde la première review de l'humain depuis que l'agent l'a montrée", () => {
      const review = submissionOf(shown());
      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 2), by("agent", 5), by(null, 5)));
      expect(review.posting()).toEqual({ kind: "toPost" });

      review.read(reading(by("moi", 9, "approve"), by("moi", 2), by("agent", 5), by("moi", 6, "requestChanges")));
      expect(review.posting()).toEqual({ kind: "posted", event: "requestChanges", url: `${url}/6` });
    });

    it("montre postée, avec son lien et sans événement, une review déjà révoquée à la lecture", () => {
      const review = submissionOf(shown());
      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 5, "dismissed")));

      expect(review.posting()).toEqual({ kind: "posted", event: null, url: `${url}/5` });
    });

    it("attend la lecture pendant que l'agent répond, puis pendant qu'elle a lieu", () => {
      const review = submissionOf(shown());
      review.say(["human", "approuve"]);
      for (const activity of [{ agentWorking: true }, { readingReviews: true }])
        expect(review.submission(activity)).toMatchObject({ posting: { kind: "awaited" }, sending: { message: null } });

      review.read(reading());
      expect(review.posting({ agentWorking: true })).toEqual({ kind: "toPost" });
    });

    it("ne se dit pas à poster quand GitHub n'est pas lu depuis le dernier message de l'humain, ou ne se lit pas", () => {
      const review = submissionOf(shown());
      review.say(["human", review.message()!], ["agent", "Postée."]);
      expect(review.submission()).toMatchObject({ posting: { kind: "unread", failure: "notRead" }, sending: { message: null } });

      review.read({ kind: "failed", failure: "pullRequestNotFound" });
      expect(review.submission()).toMatchObject({ posting: { kind: "unread", failure: "pullRequestNotFound" }, sending: { message: null } });

      review.read(reading());
      expect(review.submission()).toMatchObject({ posting: { kind: "toPost" }, sending: { message: "Poste la review : Commenter" } });
      review.say(["human", "continue"]);
      expect(review.posting()).toEqual({ kind: "unread", failure: "notRead" });
    });

    it("est de nouveau à poster quand l'agent la montre de nouveau après son envoi", () => {
      const review = submissionOf(shown());
      review.say(["human", review.message()!]);
      review.read(reading(by("moi", 5)));
      review.say(["agent", shown()]);

      expect(review.posting()).toEqual({ kind: "toPost" });
    });

    it("est finie au message qui suit la review postée, puis laisse la place à une autre revue", () => {
      const review = submissionOf(shown());
      review.say(["human", "approuve"], ["agent", "Postée."]);
      review.read(reading(by("moi", 5)));
      expect(review.submission()).toMatchObject({ posting: { kind: "posted" }, lineHidden: false });

      review.say(["human", "Merci"]);
      expect(review.submission()!.lineHidden).toBe(true);

      review.say(["agent", full("E1")]);
      expect(review.submission()).toBeNull();
      // Un verdict du composer ne clôt pas la revue : la soumission de la précédente ne revient pas.
      review.say(["human", "E1 : oui"]);
      expect(review.submission()).toBeNull();

      review.say(["agent", shown()], ["human", "approuve"]);
      review.read(reading(by("moi", 5), by("moi", 12)));
      expect(review.posting()).toMatchObject({ kind: "posted", url: `${url}/12` });
    });

    describe("puis une nouvelle revue", () => {
      /** Une revue de E1 et du trivial E2, dont la review est postée, puis ce que dit la suite du thread. */
      function afterPosted(...more: Parameters<typeof thread>) {
        const review = submissionOf(shown("Commenter", resolved));
        review.say(["agent", `${trivial("E2")}\n\n${shown("Commenter", resolved)}`]);
        review.choose("approve");
        review.say(["human", "Poste la review : Approuver"], ["agent", "Postée."]);
        review.read(reading(by("moi", 6)));
        review.say(...more);
        return review;
      }

      it("ne garde rien de la précédente quand un élément l'ouvre", () => {
        const view = afterPosted(["human", "/guided-review 7"], ["agent", full("E1")]).view();

        expect(lists(view)).toEqual({ changeRequests: [], oks: ["E1"], trivials: [], checks: [] });
        expect(view.proposedOks[0]).toMatchObject({ judged: false, sentVerdict: null, unsentVerdict: null, agentReply: null });
        expect(reviewLineIn(view)).toEqual({ verdictCount: 0, expectedCount: 1, trivialCount: 0, onHoldCount: 0 });
        expect(submissionIn(view)).toBeNull();
      });

      it("ne garde rien de la précédente quand une soumission l'ouvre", () => {
        const review = afterPosted(["human", "/guided-review 7"], ["agent", shown()]);

        expect(lists(review.view())).toEqual({ changeRequests: [], oks: [], trivials: [], checks: [] });
        expect(review.submission()).toMatchObject({ event: "comment", posting: { kind: "toPost" }, lineHidden: false });
        expect(review.toRead()).toBeNull();
      });

      it("ne prend pas pour une réponse ce qui accompagne l'élément qui l'ouvre", () => {
        const view = afterPosted(["human", "Sur E1, pas encore un verdict : pourquoi ?"], ["agent", `${full("E1")}\n\nParce que.`]).view();

        expect(view.proposedOks[0]!.agentReply).toBeNull();
      });

      it("ne reprend aucun identifiant d'envoi, dont l'état se montrerait encore", () => {
        const messages: Parameters<typeof thread> = [["agent", full("E1")]];
        const sendingIds = (view: GuidedReviewView) => [view.sending.sendingId, view.proposedOks[0]!.exchanges.details!.sendingId];
        const before = sendingIds(read(...messages));
        const review = submissionOf(shown());
        review.say(["human", "approuve"]);
        review.read(reading(by("moi", 5)));
        const closed = review.view().sending.sendingId;
        review.say(["agent", full("E1")]);

        const after = sendingIds(review.view());
        for (const id of [...before, closed]) expect(after).not.toContain(id);
      });

      it("de trois revues de suite dont deux postées, seule la dernière se voit", () => {
        const review = afterPosted(["human", "/guided-review 7"], ["agent", shown()], ["human", "Poste la review"], ["agent", "Postée."]);
        review.read(reading(by("moi", 6), by("moi", 11)));
        expect(review.posting()).toMatchObject({ kind: "posted", url: `${url}/11` });

        review.say(["human", "/guided-review 7"], ["agent", full("E3")]);
        expect(lists(review.view())).toEqual({ changeRequests: [], oks: ["E3"], trivials: [], checks: [] });
        expect(review.submission()).toBeNull();
      });

      it("ne commence pas tant que la review n'est pas connue comme postée : l'élément s'ajoute, la soumission remplace", () => {
        const review = submissionOf(shown());
        review.say(["human", review.message()!], ["agent", "Postée."]);
        review.read({ kind: "failed", failure: "noAnswer" });
        review.say(["human", "/guided-review 7"], ["agent", full("E2")]);
        expect(lists(review.view()).oks).toEqual(["E1", "E2"]);
        expect(reviewLineIn(review.view())).toMatchObject({ expectedCount: 1 });

        review.say(["human", "E2 : oui"], ["agent", shown("Approuver")]);
        expect(lists(review.view()).oks).toEqual(["E1", "E2"]);
        expect(review.submission()).toMatchObject({ event: "approve", posting: { kind: "toPost" } });
      });

      it("commence à l'élément présenté dès que la review qui le précède se lit enfin", () => {
        const review = submissionOf(shown());
        review.say(["human", review.message()!], ["agent", "Postée."]);
        review.read({ kind: "failed", failure: "noAnswer" });
        review.say(["human", "/guided-review 7"], ["agent", full("E2")]);
        review.read(reading(by("moi", 5)));

        expect(lists(review.view()).oks).toEqual(["E2"]);
      });
    });

    it("ignore une review et une lecture stockées sous une forme inconnue ou d'un ancien format", () => {
      const messages = thread(["agent", `${full("E1")}\n\n${shown()}`], ["human", "approuve"]);
      const metadata = { "postedReview/1": { url: 3 }, "postedReview/7/1": { event: "comment", url }, reviewReading: "x", reviewsReading: { messageId: "2", failures: {} } };
      expect(submissionIn(readGuidedReview({ messages, metadata }))!.posting).toEqual({ kind: "unread", failure: "notRead" });
    });
  });

  it.each([
    [{}, false, false],
    [{ agentWorking: true }, true, false],
    [{ queuedMessages: ["Poste la review"] }, true, true],
    [{ queuedMessages: ["Bonjour."] }, false, false],
  ])("dit si le message qui la fait poster peut encore arriver, et s'il est en file : %j", (activity, canArrive, queued) => {
    expect(submissionOf(shown()).submission(activity)!.sending).toMatchObject({ canArrive, queued });
  });
});

describe("échanges sur un élément", () => {
  const replyOn = (key: string, ...messages: Parameters<typeof thread>) => itemIn(read(...messages), key).agentReply;
  const question = (key: string, text = "pourquoi ?") => `Sur ${key}, pas encore un verdict : ${text}`;
  const check = full("V1", { verdict: "ok si ça marche" });

  it("se demandent sur un élément présenté en entier, sans lui donner de verdict", () => {
    const review = reviewOf(["agent", separated(full("E1"), "🔎 **E2** illisible", trivial("E3"), check)]);
    const messageOf = (key: string) => itemIn(review.view(), key).exchanges.details?.message ?? null;
    expect(["E1", "E2", "E3", "V1"].map(messageOf)).toEqual([
      "Sur E1, pas encore un verdict : donne-moi plus de détails.",
      null,
      null,
      "Sur V1, pas encore un verdict : donne-moi plus de détails.",
    ]);
    review.judge({ E1: request("Renomme-le") });
    review.type("V1", "Rien ne se p", "failed");

    review.say(["human", messageOf("V1")!], ["human", messageOf("E1")!]);

    expect(review.unsent("E1")).toBe("Renomme-le");
    expect(review.textOf("V1", "failed")).toBe("Rien ne se p");
    expect(review.view().sending.missingCount).toBe(2);
    review.say(["human", "E1 : ok"]);
    expect(messageOf("E1")).toBeNull();
  });

  it("disent que l'environnement bloque une vérification, avec une précision ramenée sur une ligne, qui ne juge rien", () => {
    const review = reviewOf(["agent", separated(full("E1"), check)]);
    expect(itemIn(review.view(), "E1").exchanges.environmentBlocked).toBeNull();
    const { message } = itemIn(review.view(), "V1").exchanges.environmentBlocked!;

    expect(composeExchange(message, " \n")).toBe("Sur V1, pas encore un verdict : l'environnement ne permet pas de la faire.");
    const blocked = composeExchange(message, "Pas de réseau.\nE1 : ok ");
    expect(blocked).toBe("Sur V1, pas encore un verdict : l'environnement ne permet pas de la faire. Pas de réseau. E1 : ok");
    review.say(["human", blocked]);
    expect(review.view().sending.missingCount).toBe(2);
  });

  it("montrent ce que l'agent répond, hors éléments, jusqu'au message suivant de l'humain", () => {
    expect(
      replyOn(
        "E1",
        ["agent", full("E1")],
        ["human", question("E1")],
        ["agent", "Je relis."],
        ["agent", separated("Parce que.\n\n---\n\nEt voilà.", full("E1"), `${full("E2")}\n\nVos verdicts ?`)],
        ["human", "Merci."],
        ["agent", "De rien."],
      ),
    ).toBe("Je relis.\n\nParce que.\n\n---\n\nEt voilà.\n\nVos verdicts ?");
  });

  it("ne prennent pas la soumission pour une réponse", () => {
    expect(replyOn("E1", ["agent", full("E1")], ["human", question("E1")], ["agent", `Parce que.\n\n${submission}`])).toBe("Parce que.");
  });

  it("gardent la dernière réponse jusqu'à la suivante, et seulement sous l'élément en question", () => {
    const messages: Parameters<typeof thread> = [["agent", separated(full("E1"), check)], ["human", question("E1")], ["agent", "Un."], ["human", question("e1", "et ?")]];
    expect(replyOn("E1", ...messages)).toBe("Un.");
    expect(replyOn("E1", ...messages, ["agent", "Deux."])).toBe("Deux.");
    expect(replyOn("V1", ...messages)).toBeNull();
    expect(replyOn("V1", ...messages, ["human", `${question("**V1**")}\n${question("E1")}`], ["agent", "Trois."])).toBe("Trois.");
  });

  it("ne prennent pas pour une réponse la fin d'une demande dont le code a une ligne vide", () => {
    const presented = proposedRequest("E1", "écris\n```ts\na();\n\nb();\n```");
    expect(replyOn("E1", ["agent", full("E1")], ["human", question("E1")], ["agent", `Non.\n\n${presented}`])).toBe("Non.");
  });

  it("ne lisent pas une réponse dans un bloc de code qui cite un élément, ni sans question", () => {
    const quoted = `\`\`\`\n${full("E9")}\n\`\`\``;
    expect(replyOn("E1", ["agent", full("E1")], ["human", question("E1")], ["agent", quoted])).toBe(quoted);
    expect(replyOn("E1", ["agent", full("E1")], ["human", "Sur E1, je me demande"], ["agent", "Oui ?"])).toBeNull();
  });

  it("changent d'identifiant quand le message arrive, et se suivent dans la file, au numéro près", () => {
    const messages = thread(["agent", `${full("E1")}\n\n---\n\n${full("E12")}`]);
    const detailsOf = (key: string, input: object) => itemIn(readGuidedReview({ messages, ...input }), key).exchanges.details!;
    const { message, sendingId } = detailsOf("E12", {});
    expect(detailsOf("E1", { queuedMessages: [message] })).toMatchObject({ queued: false, canArrive: false });
    expect(detailsOf("E12", { queuedMessages: [message] })).toMatchObject({ queued: true, canArrive: true, sendingId });
    expect(detailsOf("E12", { agentWorking: true })).toMatchObject({ queued: false, canArrive: true });

    messages.push({ id: "9", author: "human", text: message, startedAt: 0 });
    expect(detailsOf("E12", {}).sendingId).not.toBe(sendingId);
  });
});

describe("trivial rouvert", () => {
  const presented = separated(`${trivial("E1")}\n${trivial("E2")}`, full("E3"));
  const reopeningOf = (view: GuidedReviewView, key: string) => itemIn(view, key).exchanges.reopening?.message ?? null;

  it("bloque l'envoi jusqu'à ce que l'agent l'ait présenté en entier, puis se juge comme les autres", () => {
    const review = reviewOf(["agent", presented]);
    review.judge({ E3: adopted });
    expect(reopeningOf(review.view(), "E2")).toBe("Je rouvre E2");
    expect(reopeningOf(review.view(), "E3")).toBeNull();

    review.say(["human", "Je rouvre E2"]);
    const blocked = { message: null, missingCount: 0, reopenedTrivialCount: 1, acceptedTrivialCount: 1 };
    expect(review.view().sending).toMatchObject(blocked);
    expect(itemIn(review.view(), "E2")).toMatchObject({ reopened: true, exchanges: { reopening: null } });
    review.say(["agent", `Voici.\n\n${trivial("E2")}`]);
    expect(review.view().sending).toMatchObject(blocked);

    review.say(["agent", full("E2")]);
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1, reopenedTrivialCount: 0 });
    review.judge({ E2: adopted });
    expect(review.view().sending.message).toBe("E2 : oui\nE3 : oui");
  });

  it("l'est aussi par une question tapée dans le composer, et ne bloque plus une fois jugé ou clos", () => {
    const review = reviewOf(["agent", presented], ["human", "Sur E1, pas encore un verdict : pourquoi ?"]);
    expect(review.view().sending.reopenedTrivialCount).toBe(1);

    review.say(["human", "E1 : ok"]);
    expect(review.view().sending.reopenedTrivialCount).toBe(0);
    review.say(["human", "Je rouvre E1"]);
    expect(review.view().sending.reopenedTrivialCount).toBe(1);
    review.say(["agent", submission]);
    expect(review.view().sending.reopenedTrivialCount).toBe(0);
  });

  it.each(["Je rouvre E1", "je rouvre **E1**.", "Sur E1, pas encore un verdict : pourquoi ?"])("bloque dès que « %s » attend dans la file, puis plus s'il en sort", (text) => {
    const messages = thread(["agent", trivial("E1")]);

    expect(readGuidedReview({ messages, queuedMessages: [text] }).sending).toMatchObject({ message: null, reopenedTrivialCount: 1 });
    expect(readGuidedReview({ messages }).sending).toMatchObject({ message: "E1 : oui", reopenedTrivialCount: 0 });
  });

  it("en suspens, ne bloque plus l'envoi et se rouvre encore, ce qui lève la suspension", () => {
    const review = reviewOf(["agent", `${trivial("E1")}\n${trivial("E2")}`], ["human", "Je rouvre E1"], ["human", "E1 : en suspens"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: true, exchanges: { reopening: { message: "Je rouvre E1" } } });
    expect(review.view().sending).toMatchObject({ message: "E2 : oui", reopenedTrivialCount: 0, acceptedTrivialCount: 1 });

    review.say(["human", "Je rouvre E1"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: false, reopened: true, exchanges: { reopening: null } });
    expect(review.view().sending).toMatchObject({ message: null, reopenedTrivialCount: 1 });
  });

  it("reste en suspens quand l'humain en discute, jusqu'à ce que l'agent le présente de nouveau", () => {
    const review = reviewOf(["agent", trivial("E1")], ["human", "E1 : en suspens"], ["human", "Sur E1, pas encore un verdict : pourquoi ?"], ["agent", "Parce que."]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: true, agentReply: "Parce que." });
    expect(review.view().sending).toMatchObject({ message: null, reopenedTrivialCount: 0 });

    review.say(["agent", full("E1")]);
    expect(itemIn(review.view(), "E1").onHold).toBe(false);
    expect(review.view().sending.missingCount).toBe(1);
  });

  it.each([
    ["Je rouvre E1", { onHold: false, exchanges: { reopening: null } }, 1],
    ["Sur E1, pas encore un verdict : pourquoi ?", { onHold: true }, 0],
  ])("en suspens, avec « %s » dans la file, se lit comme une fois le message arrivé", (text, item, reopenedTrivialCount) => {
    const view = readGuidedReview({ messages: thread(["agent", trivial("E1")], ["human", "E1 : en suspens"]), queuedMessages: [text] });

    expect(itemIn(view, "E1")).toMatchObject(item);
    expect(view.sending).toMatchObject({ message: null, reopenedTrivialCount });
  });

  it("ne reste ni rouvert ni accompagné d'une réponse quand l'agent le présente de nouveau après une soumission", () => {
    const view = read(["agent", trivial("E1")], ["human", "Sur E1, pas encore un verdict : pourquoi ?"], ["agent", "Parce que."], ["agent", submission], ["agent", trivial("E1")]);

    expect(itemIn(view, "E1")).toMatchObject({ reopened: false, agentReply: null });
  });

  it("ne prend pas pour la réponse ce que l'agent écrit une fois la soumission montrée", () => {
    const view = read(["agent", full("E1")], ["human", "Sur E1, pas encore un verdict : pourquoi ?"], ["agent", submission], ["agent", "Dis-moi quand poster."]);

    expect(itemIn(view, "E1").agentReply).toBeNull();
  });

  it("le reste, avec la réponse, quand l'échange suit la soumission", () => {
    const after = (text: string) =>
      itemIn(read(["agent", trivial("E1")], ["agent", submission], ["human", text], ["agent", "Parce que."], ["agent", trivial("E1")]), "E1");

    expect(after("Je rouvre E1")).toMatchObject({ reopened: true });
    expect(after("Sur E1, pas encore un verdict : pourquoi ?")).toMatchObject({ reopened: true, agentReply: "Parce que." });
  });

  it("ne se rouvre plus une fois les triviaux acceptés", () => {
    const review = reviewOf(["agent", presented], ["human", "E3 : oui"]);

    expect(["E1", "E2"].map((key) => reopeningOf(review.view(), key))).toEqual([null, null]);
  });
});
