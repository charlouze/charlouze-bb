import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ThreadMessage } from "../thread";
import { readGuidedReview, type FullItem, type GuidedReviewView } from "./reader";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
/** Un thread : `agent:` ou `human:` devant chaque message. */
const thread = (...messages: [author: "agent" | "human", text: string][]) =>
  messages.map(([author, text], index): ThreadMessage => ({ id: String(index + 1), author, text }));
const read = (...messages: Parameters<typeof thread>) => readGuidedReview({ messages: thread(...messages) });

const keys = (items: { key: string }[]) => items.map(({ key }) => key);
const lists = (view: GuidedReviewView) => ({
  changeRequests: keys(view.proposedChangeRequests),
  oks: keys(view.proposedOks),
  trivials: keys(view.trivialItems),
  checks: keys(view.manualChecks),
});

/** Un élément présenté en entier, au format du framework. */
const full = (key: string, { verdict = "ok", body = "", title = "Titre" } = {}) =>
  `🔎 **${key}** - **${title}** : point ancré · #222 · \`src/a.ts:41-41\`\n\n${body}\n\n**Enjeu** : l'enjeu.\n\n**Avis** : l'avis.\n\n➡️ ${verdict}`;
const trivial = (key: string) => `- 🔎 **${key}** - **Titre** : point ancré · #222 · \`src/a.ts:1-2\` ➡️ ok : rien à trancher.`;
const separated = (...items: string[]) => items.join("\n\n---\n\n");
const submission = "📤 **#222** - **Commenter**\n\n**Message** : Relu.\n\n- ✓ E1 · résolu";
/** L'extrait d'un élément, une ligne par ligne : son numéro, son signe et son texte, ou le nom des lignes d'une note. */
const excerptOf = (body: string) =>
  (read(["agent", full("E1", { body })]).proposedOks[0] as FullItem).excerpt.map((row) =>
    row.row === "note" ? `note ${row.lines}` : `${row.number ?? ""}${{ added: "+", removed: "-", context: " " }[row.kind]}${row.text}`,
  );

// thr_qntpmg6yb9 : la pile charlouze/charlouze-skills#222 → #230, de la lecture aux reviews postées.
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
    expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 10, trivialCount: 15, onHoldCount: 0 });
    expect(view.firstOpened).toBe("E1");
  });

  it("lit un élément en entier, avec le diff que cite sa note", () => {
    const e22 = view.proposedChangeRequests[1] as FullItem;

    expect(e22).toMatchObject({
      title: "ADR 0004 : la ligne code-review nomme le mauvais fichier",
      layer: 229,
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

    expect(e25).toMatchObject({ layer: 230, location: null, excerpt: [] });
    expect(e25.texts[0]!.text).toMatch(/^🤖 2\/2 [^]*\n\nCes renvois ne se corrigeront/);
    expect(e25.proposedVerdict.text).not.toContain("À vous");
  });

  it("lit la raison et le fichier d'un trivial", () => {
    expect(view.trivialItems[0]).toMatchObject({
      title: "Test jamais rouge sur Grids et Run",
      layer: 222,
      location: "skills/setup-charlouze-skills/scripts/classify-instructions.bats:1010-1022",
      reason: "il fixe un comportement déjà en place, demandé par la spec #213.",
    });
  });

  it("est close par la soumission, même quand l'humain a jugé en texte libre", () => {
    expect(read(...realGuidedReview.slice(0, 4)).reviewLine).toEqual({ verdictCount: 0, expectedCount: 10, trivialCount: 15, onHoldCount: 0 });

    const closed = read(...realGuidedReview);
    expect(closed.reviewLine).toBeNull();
    expect(closed.firstOpened).toBeNull();
    expect(closed.proposedChangeRequests[0]).toMatchObject({ judged: true, sentVerdict: null });
  });
});

it("lit une revue avec des vérifications manuelles, à part", () => {
  const view = read(["agent", full("E1")], ["human", "E1 : oui"], ["agent", fixture("review-synthetique-verifications.assistant.txt")]);

  expect(lists(view)).toEqual({ changeRequests: [], oks: ["E1"], trivials: [], checks: ["V1", "V2", "V3"] });
  expect(view.manualChecks[0]).toMatchObject({
    title: "L'onglet se ferme après l'envoi",
    layer: 98,
    texts: ["Environnement", "À faire", "À regarder", "Enjeu", "Avis"].map((label) => ({ label })),
  });
  expect((view.manualChecks as FullItem[]).map(({ proposedVerdict }) => proposedVerdict)).toEqual([
    { kind: "okIf", text: "l'onglet se ferme dès l'envoi." },
    { kind: "postponed", text: "la demande sur E3 touche ce champ." },
    { kind: "ok", text: "sans objet, #101 remplace ce comportement" },
  ]);
  expect((view.manualChecks[1] as FullItem).texts[1]!.text).toBe("1. Tape une réponse sans la valider.\n2. Recharge la page.");
  expect(view.reviewLine).toEqual({ verdictCount: 1, expectedCount: 4, trivialCount: 0, onHoldCount: 0 });
  expect(view.firstOpened).toBe("V1");
});

describe("découpage", () => {
  it("n'a ni ligne ni élément tant que l'agent n'en présente pas", () => {
    const view = read(["agent", "Je lis la pile. L'élément 🔎 **E1** viendra."], ["human", full("E1")]);

    expect(lists(view)).toEqual({ changeRequests: [], oks: [], trivials: [], checks: [] });
    expect(view.reviewLine).toBeNull();
  });

  it("ne coupe ni ne présente rien dans un bloc de code", () => {
    const body = "```diff\n+avant\n---\n+➡️ ok\n 🔎 **E9** - **Cité** : point libre · #1\n📤 **#1** - **Commenter**\n+après\n```";
    const quoted = `\`\`\`markdown\n${full("E8")}\n\`\`\``;
    const view = read(["agent", separated(full("E1", { body }), quoted, full("E2"))]);

    expect(lists(view).oks).toEqual(["E1", "E2"]);
    expect(view.proposedOks[0]!.excerpt).toHaveLength(6);
    expect(view.reviewLine?.expectedCount).toBe(2);
  });

  it("montre en texte brut, parmi les demandes proposées, un élément dont seul le numéro se lit", () => {
    const view = read([
      "agent",
      separated(full("E1"), "🔎 **E2** sans titre\n\nMais avec du **texte**.", "🔎 **E3** - **Sans verdict** : point libre · #1\n\n**Enjeu** : x", "- 🔎 **E4** - **Coupé** : point\n\nAutre texte.", full("E5")),
    ]);

    expect(lists(view)).toEqual({ changeRequests: ["E2", "E3", "E4"], oks: ["E1", "E5"], trivials: [], checks: [] });
    expect(view.proposedChangeRequests[0]).toMatchObject({ kind: "unreadable", text: "🔎 **E2** sans titre\n\nMais avec du **texte**." });
    expect(view.proposedChangeRequests[2]).toMatchObject({ text: "- 🔎 **E4** - **Coupé** : point" });
    expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 5, trivialCount: 0, onHoldCount: 0 });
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
    expect(view.reviewLine).toMatchObject({ verdictCount: 1, expectedCount: 2 });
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
      [...view.proposedChangeRequests, ...view.proposedOks, ...view.manualChecks].flatMap(({ key, sentVerdict }) => (sentVerdict === null ? [] : [[key, sentVerdict.kind]])),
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
    expect(held.reviewLine).toEqual({ verdictCount: 1, expectedCount: 2, trivialCount: 0, onHoldCount: 2 });
    expect(held.firstOpened).toBeNull();

    const presentedAgain = read(...messages, ["agent", full("V1", { verdict: "ok si ça marche" })]);
    expect(presentedAgain.manualChecks[0]).toMatchObject({ key: "V1", onHold: false, judged: false });
    expect(presentedAgain.reviewLine).toMatchObject({ verdictCount: 1, expectedCount: 3, onHoldCount: 1 });
    expect(presentedAgain.firstOpened).toBe("V1");

    expect(read(...messages, ["human", "E1 : ok"]).proposedChangeRequests).toMatchObject([{ key: "E1", onHold: false, judged: true }]);
  });

  it("met aussi en suspens un trivial, qui ne compte plus parmi eux", () => {
    const view = read(["agent", trivial("E1")], ["human", "E1 : en suspens"]);

    expect(view.trivialItems).toMatchObject([{ key: "E1", onHold: true, judged: false }]);
    expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 0, trivialCount: 0, onHoldCount: 1 });
  });

  it("garde en suspens un élément que clôt une soumission", () => {
    const view = read(["agent", presented], ["human", "E1 : en suspens"], ["agent", submission]);

    expect(view.proposedChangeRequests).toMatchObject([{ key: "E1", onHold: true, sentVerdict: null }]);
    expect(view.reviewLine).toBeNull();
  });

  it("ne compte pas un verdict écrit avant la présentation, ni celui d'un trivial", () => {
    const view = read(["human", "E1 : ok"], ["agent", `${trivial("E3")}\n\n${full("E1")}`], ["human", "E3 : oui"]);

    expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 1, trivialCount: 1, onHoldCount: 0 });
  });
});

it("revient avec l'élément présenté après une soumission, et ne compte que lui", () => {
  const view = read(["agent", separated(full("E1"), full("E2"), submission, full("E3"))]);

  expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 1, trivialCount: 0, onHoldCount: 0 });
  expect(view.proposedOks.map(({ judged }) => judged)).toEqual([true, true, false]);
});
