import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MetadataPatch, ThreadMessage } from "../thread";
import {
  composeExchange,
  layersToRead,
  postedReviewsPatch,
  readGuidedReview,
  reviewEventsPatch,
  unsentVerdictsPatch,
  verdictTextPatch,
  type FullItem,
  type GithubReading,
  type GuidedReviewInput,
  type GuidedReviewView,
  type ReviewEvent,
  type ReviewItem,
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
  trivials: keys(view.trivialItems),
  checks: keys(view.manualChecks),
});

/** Un élément présenté en entier, au format du framework. */
const full = (key: string, { verdict = "ok", body = "", title = "Titre" } = {}) =>
  `🔎 **${key}** - **${title}** : [#214](https://github.com/r/issues/214) · \`src/a.ts:41-41\`\n\n${body}\n\n**Enjeu** : l'enjeu.\n\n**Avis** : l'avis.\n\n➡️ ${verdict}`;
const trivial = (key: string) => `- 🔎 **${key}** - **Titre** : [#214](https://github.com/r/issues/214) · \`src/a.ts:1-2\` ➡️ ok : rien à trancher.`;
const separated = (...items: string[]) => items.join("\n\n---\n\n");
const submission = "📤 **#222** - **Commenter**\n\n**Message** : Relu.\n\n- ✓ E1 · résolu";
/** L'extrait d'un élément, une ligne par ligne : son numéro, son signe et son texte, ou le nom des lignes d'une note. */
const excerptOf = (body: string) =>
  (read(["agent", full("E1", { body })]).proposedOks[0] as FullItem).excerpt.map((row) =>
    row.row === "note" ? `note ${row.lines}` : `${row.number ?? ""}${{ added: "+", removed: "-", context: " " }[row.kind]}${row.text}`,
  );

// thr_qntpmg6yb9 : la pile charlouze/charlouze-skills#222 → #230, de la lecture aux reviews postées. Ses éléments sont convertis à la
// main au nouveau format : leur texte est réel, pas leur en-tête, où une réponse à un commentaire et un élément sans ticket sont inventés.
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
    expect(view.reviewLine).toEqual({ verdictCount: 0, expectedCount: 10, trivialCount: 15, onHoldCount: 0 });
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
    expect(view.trivialItems[0]).toMatchObject({
      title: "Test jamais rouge sur Grids et Run",
      tickets: [realTicket(214)],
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
    tickets: [{ number: 98, url: "https://github.com/charlouze/charlouze-bb/issues/98" }],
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
    const body = "```diff\n+avant\n---\n+➡️ ok\n 🔎 **E9** - **Cité**\n📤 **#1** - **Commenter**\n+après\n```";
    const quoted = `\`\`\`markdown\n${full("E8")}\n\`\`\``;
    const view = read(["agent", separated(full("E1", { body }), quoted, full("E2"))]);

    expect(lists(view).oks).toEqual(["E1", "E2"]);
    expect(view.proposedOks[0]!.excerpt).toHaveLength(6);
    expect(view.reviewLine?.expectedCount).toBe(2);
  });

  it("montre en texte brut, parmi les demandes proposées, un élément dont seul le numéro se lit", () => {
    const view = read([
      "agent",
      separated(full("E1"), "🔎 **E2** sans titre\n\nMais avec du **texte**.", "🔎 **E3** - **Sans verdict**\n\n**Enjeu** : x", "- 🔎 **E4** - **Coupé** : point\n\nAutre texte.", full("E5")),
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

    expect(view.trivialItems).toMatchObject([{ key: "E1", kind: "trivial", title: "Titre", reason: "rien.", ...expected }]);
    expect(view.proposedOks).toMatchObject([{ key: "E2", kind: "full", title: "Titre", ...expected }]);
    expect(view.manualChecks).toMatchObject([{ key: "V1", kind: "full", title: "Titre", ...expected }]);
  });

  it("ne compte pas parmi les tickets de l'élément celui que cite son titre, un de ses textes ou la raison d'un trivial", () => {
    const view = read(["agent", `- 🔎 **E1** - **Titre** : ${link(12)} ➡️ ok : suit ${link(99)}.\n\n🔎 **E2** - **Suit ${link(98)}** : ${link(12)}\n\n**Enjeu** : ${link(99)}\n\n➡️ ok`]);

    expect(view.trivialItems[0]).toMatchObject({ tickets: [ticket(12)] });
    expect(view.proposedOks[0]).toMatchObject({ tickets: [ticket(12)] });
  });

  it.each(["http://github.com/r/issues/14", "javascript:alert(1)"])("garde le numéro d'un ticket sans son lien « %s », qui n'est pas en https", (url) => {
    expect(read(["agent", `- 🔎 **E1** - **Titre** : [#14](${url}) ➡️ ok : rien.`]).trivialItems[0]).toMatchObject({ tickets: [{ number: 14, url: null }] });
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

const adopted: UnsentVerdict = { kind: "adopted" };
const ok: UnsentVerdict = { kind: "ok" };
const request = (text: string): UnsentVerdict => ({ kind: "changeRequest", text });
const passed: UnsentVerdict = { kind: "passed" };
const failed = (text: string): UnsentVerdict => ({ kind: "failed", text });
const postponed = (text = ""): UnsentVerdict => ({ kind: "postponed", text });
const itemsOf = (view: GuidedReviewView): ReviewItem[] => [
  ...view.proposedChangeRequests,
  ...view.proposedOks,
  ...view.trivialItems,
  ...view.manualChecks,
];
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

    expect(keys(review.view().adoptableOks)).toEqual(["E6", "E7"]);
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
    expect(review.view().reviewLine).toMatchObject({ verdictCount: 2, expectedCount: 5 });

    review.say(["human", "E3 : ok\nE4 : non, laisse"]);
    expect(review.view().sending).toMatchObject({ message: null, missingCount: 1 });
    review.judge({ E5: adopted });

    expect(review.view().sending.message).toBe("E1 : oui\nE2 : oui\nE5 : oui");
    expect(review.view().reviewLine).toMatchObject({ verdictCount: 5, expectedCount: 5 });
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
    expect(review.view().reviewLine).toEqual({ verdictCount: 1, expectedCount: 1, trivialCount: 0, onHoldCount: 2 });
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
    expect(review.view().reviewLine).toEqual({ verdictCount: 2, expectedCount: 2, trivialCount: 0, onHoldCount: 1 });

    review.say(["human", "E1 : en suspens"]);
    expect(itemIn(review.view(), "E1")).toMatchObject({ onHold: true, unsentVerdict: null });
    expect(review.view().sending.message).toBe("E2 : oui");
  });

  it("ne s'adopte pas avec les ok proposés", () => {
    const review = reviewOf(["agent", separated(full("E1"), full("E2"))], ["human", "E1 : en suspens"]);

    expect(keys(review.view().adoptableOks)).toEqual(["E2"]);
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
    expect(review.view().trivialItems.map(({ judged }) => judged)).toEqual([true, true]);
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
  /** La section d'une couche, au format du framework. */
  const section = (layer: number, event = "Commenter", ...lines: string[]) =>
    [`📤 **#${layer}** - **${event}**`, `**Message** : Relu #${layer}.`, lines.map((line) => `- ${line}`).join("\n")].join("\n\n").trim();
  const resolved = "✓ E1 · résolu";
  const request = "↩ E1 · `src/a.ts:41-41` : « Renomme-le »";
  const refused = "✗ E1 · refusé : renomme-le";
  const failedCheck = "✗ V1 · échouée : rien ne se passe";
  const postponedCheck = "⏸ V1 · reportée : à l'usage réel";

  /** Une revue dont l'agent a montré ces sections, et où l'humain choisit des événements. */
  function submissionOf(...sections: string[]) {
    const review = [["agent", full("E1")], ["human", "E1 : oui"], ["agent", sections.join("\n\n")]] as Parameters<typeof thread>;
    const metadata: Record<string, unknown> = {};
    const input = () => ({ messages: thread(...review), metadata });
    const submission = (activity: Partial<GuidedReviewInput> = {}) => readGuidedReview({ ...input(), ...activity }).submission;
    return {
      submission,
      toRead: () => layersToRead(input()),
      /** Stocke ce que rend une lecture de GitHub, à l'arrêt de l'agent. */
      read: (reading: GithubReading) => void Object.assign(metadata, postedReviewsPatch(input(), reading).set),
      postings: (activity: Partial<GuidedReviewInput> = {}) => submission(activity)?.layerReviews.map(({ layer, posting }) => [layer, posting.kind]),
      say: (...more: Parameters<typeof thread>) => void review.push(...more),
      choose: (events: Record<number, ReviewEvent>) => {
        const chosen = submission()!.layerReviews.filter(({ layer }) => layer in events);
        Object.assign(metadata, reviewEventsPatch(chosen.map(({ layer, messageId }) => ({ layer, messageId, event: events[layer]! }))).set);
      },
      events: () => submission()?.layerReviews.map(({ layer, event }) => [layer, event]),
      message: () => submission()?.sending.message,
    };
  }

  it("lit une section par couche dans une vraie revue, avec son message et son bilan", () => {
    const { submission } = read(...realGuidedReview.slice(0, 5));
    const none = { requested: 0, refused: 0, failed: 0, resolved: 0, checked: 0, postponed: 0 };

    expect(submission!.layerReviews.map(({ layer, event, outcomes }) => [layer, event, outcomes])).toEqual([
      [222, "requestChanges", { ...none, requested: 1, resolved: 1 }],
      [223, "comment", { ...none, resolved: 3 }],
      [225, "comment", none],
      [226, "comment", { ...none, resolved: 5 }],
      [227, "comment", { ...none, resolved: 4 }],
      [228, "comment", { ...none, resolved: 2, checked: 1 }],
      [229, "requestChanges", { ...none, requested: 2, resolved: 4 }],
      [230, "requestChanges", { ...none, refused: 1, resolved: 1 }],
    ]);
    expect(submission!.layerReviews[0]!.body).toBe(
      "Relu. Il manque une phrase dans `CONTRIBUTING.md`, demandée dans le fil de la ligne `Git history`.",
    );
    expect(submission!.layerReviews.filter(({ approvable }) => approvable).map(({ layer }) => layer)).toEqual([223, 225, 226, 227, 228]);
    expect(submission!.sending.message).toBe(
      "Poste les reviews : #222 Demander des changements · #223 Commenter · #225 Commenter · #226 Commenter · #227 Commenter · #228 Commenter · #229 Demander des changements · #230 Demander des changements",
    );
  });

  it("n'existe pas sans élément, ni tant qu'un élément attend un verdict", () => {
    expect(read(["agent", section(1)]).submission).toBeNull();
    expect(read(["agent", full("E1")]).submission).toBeNull();

    const review = submissionOf(section(1));
    review.say(["human", "Je reviens sur E1 : en suspens"], ["agent", full("E1")]);
    expect(review.submission()).toBeNull();
    review.say(["human", "E1 : oui"], ["agent", section(1)]);
    expect(review.events()).toEqual([[1, "comment"]]);
  });

  it("remplace, à sa place, la section d'une couche montrée de nouveau, et y perd l'événement choisi", () => {
    const review = submissionOf(section(1, "Commenter", resolved), section(2), section(3));
    review.choose({ 1: "approve", 2: "approve" });
    expect(review.message()).toBe("Poste les reviews : #1 Approuver · #2 Approuver · #3 Commenter");

    review.say(["human", "Corrige le message de #1."], ["agent", section(1, "Commenter", resolved, resolved.replace("E1", "E2"))]);

    expect(review.events()).toEqual([[1, "comment"], [2, "approve"], [3, "comment"]]);
    expect(review.submission()!.layerReviews[0]!.outcomes.resolved).toBe(2);
  });

  it.each([
    ["une demande", request],
    ["un point refusé", refused],
    ["un échec", failedCheck],
  ])("ne laisse pas approuver une couche qui porte %s, même proposée ou choisie ainsi", (_, line) => {
    const review = submissionOf(section(1, "Approuver", resolved, line));
    review.choose({ 1: "approve" });

    expect(review.submission()!.layerReviews[0]).toMatchObject({ event: "requestChanges", approvable: false, approvableTogether: false });
    review.choose({ 1: "comment" });
    expect(review.events()).toEqual([[1, "comment"]]);
  });

  it("ne laisse pas approuver une couche où l'agent demande des changements sans qu'aucune demande se lise", () => {
    expect(submissionOf(section(1, "Demander des changements")).submission()!.layerReviews[0]!.approvable).toBe(false);
  });

  it("n'approuve ensemble que les couches sans demande ni échec, reports compris, et pas encore approuvées", () => {
    const review = submissionOf(section(1), section(2, "Commenter", request), section(3, "Commenter", postponedCheck), section(4, "Approuver", resolved));
    const approvableTogether = () => review.submission()!.layerReviews.flatMap(({ layer, approvableTogether }) => (approvableTogether ? [layer] : []));
    expect(approvableTogether()).toEqual([1, 3]);

    review.choose({ 1: "approve", 3: "approve" });
    expect(approvableTogether()).toEqual([]);
    expect(review.events()).toEqual([[1, "approve"], [2, "comment"], [3, "approve"], [4, "approve"]]);
  });

  it("propose de commenter quand l'événement ne se lit pas, et ignore un choix de forme inconnue", () => {
    expect(submissionOf(section(1, "Autre")).events()).toEqual([[1, "comment"]]);
    const messages = thread(["agent", `${full("E1")}\n\n${section(1)}`]);
    for (const value of ["approve", { messageId: "1", event: "autre" }, { messageId: "0", event: "approve" }, { event: "approve" }])
      expect(readGuidedReview({ messages, metadata: { "reviewEvent/1": value } }).submission!.layerReviews[0]!.event).toBe("comment");
  });

  it("garde tout le message d'une couche, sans ce que l'agent écrit après la dernière", () => {
    const [first, second, last] = submissionOf(
      "📤 **#1** - **Commenter**\n\n**Message** : Un.\n\nDeux.",
      "📤 **#2** - **Commenter**\n\n**Message** : Un.\n\n- Deux.\n\n- ✓ E1 · résolu",
      "📤 **#3** - **Commenter**\n\n**Message** : Un.\n\nJe poste ces reviews ?",
    ).submission()!.layerReviews.map(({ body }) => body) as [string, string, string];

    expect([first, second, last]).toEqual(["Un.\n\nDeux.", "Un.\n\n- Deux.", "Un."]);
  });

  it("suit son envoi jusqu'à ce que le message qui fait poster arrive, et lui seul", () => {
    const review = submissionOf(section(1), section(2));
    const { sendingId, message } = review.submission()!.sending;
    review.say(["human", "approuve"]);
    expect(review.submission()!.sending.sendingId).toBe(sendingId);

    review.say(["human", message!]);
    expect(review.submission()!.sending.sendingId).not.toBe(sendingId);
  });

  it("change l'identifiant de son envoi quand l'agent montre une couche de nouveau, et pas pour un autre message", () => {
    const review = submissionOf(section(1), section(2));
    const { sendingId } = review.submission()!.sending;
    review.say(["human", "Corrige le message de #1."], ["agent", "Je le reprends."]);
    expect(review.submission()!.sending.sendingId).toBe(sendingId);

    review.say(["agent", section(1)]);
    expect(review.submission()!.sending.sendingId).not.toBe(sendingId);
  });

  describe("une fois l'humain passé après elle", () => {
    // Un message par seconde : la soumission est le troisième, l'accord de l'humain le quatrième.
    const by = (author: string | null, layer: number, second: number, event: ReviewEvent | "dismissed" = "comment") => ({
      layer,
      author,
      postedAt: second * 1000,
      event,
      url: `https://github.com/r/${layer}/${second}`,
    });
    const reading = (...reviews: ReturnType<typeof by>[]): GithubReading => ({ kind: "read", account: "moi", reviews, notFoundLayers: [] });

    it("ne se lit sur GitHub qu'après un message de l'humain, pour les couches pas encore postées", () => {
      const review = submissionOf(section(1), section(2));
      expect(review.toRead()).toBeNull();

      review.say(["human", "approuve"], ["agent", "Je poste."]);
      expect(review.toRead()).toEqual([1, 2]);
      review.read(reading(by("moi", 1, 5)));
      expect(review.toRead()).toEqual([2]);
      review.read(reading(by("moi", 2, 5)));
      expect(review.toRead()).toBeNull();
      expect(layersToRead({ messages: thread(["agent", section(1)], ["human", "ok"]) })).toBeNull();
    });

    it("garde pour chaque couche la première review de l'humain depuis sa section", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 1, 9, "approve"), by("moi", 1, 2), by("agent", 1, 5), by("moi", 1, 6, "requestChanges"), by(null, 2, 6), by("moi", 2, 2)));

      expect(review.submission()!.layerReviews.map(({ posting }) => posting)).toEqual([
        { kind: "posted", event: "requestChanges", url: "https://github.com/r/1/6" },
        { kind: "toPost" },
      ]);
    });

    it("montre postée, avec son lien et sans événement, une review déjà révoquée à la lecture", () => {
      const review = submissionOf(section(1));
      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 1, 5, "dismissed")));

      expect(review.submission()!.layerReviews[0]!.posting).toEqual({ kind: "posted", event: null, url: "https://github.com/r/1/5" });
    });

    it("attend la lecture pendant que l'agent répond, puis pendant qu'elle a lieu", () => {
      const review = submissionOf(section(1));
      review.say(["human", "approuve"]);
      for (const activity of [{ agentWorking: true }, { readingReviews: true }]) {
        expect(review.submission(activity)).toMatchObject({ state: { kind: "replying" }, sending: { message: null } });
        expect(review.postings(activity)).toEqual([[1, "awaited"]]);
      }
      review.say(["human", "Poste les reviews : #1 Commenter"]);
      expect(review.submission({ agentWorking: true })!.state).toEqual({ kind: "posting" });

      review.read(reading());
      expect(review.submission({ agentWorking: true })).toMatchObject({ state: { kind: "toPost" }, toPostCount: 1 });
    });

    it("ne la dit pas à poster quand GitHub n'est pas lu depuis le dernier message de l'humain", () => {
      const review = submissionOf(section(1));
      review.say(["human", review.message()!], ["agent", "Postée."]);
      expect(review.submission()).toMatchObject({ state: { kind: "unread", failure: "notRead" }, toPostCount: 0, sending: { message: null } });

      review.read(reading());
      expect(review.submission()).toMatchObject({ state: { kind: "toPost" }, toPostCount: 1 });
      review.say(["human", "continue"]);
      expect(review.submission()!.state).toEqual({ kind: "unread", failure: "notRead" });
    });

    it("ne fait poster après un arrêt que les couches qui restent, avec leur événement choisi", () => {
      const review = submissionOf(section(1), section(2, "Commenter", request), section(3));
      review.choose({ 3: "approve" });
      review.say(["human", review.message()!], ["agent", "Je m'arrête à #2."]);
      review.read(reading(by("moi", 1, 5)));

      expect(review.message()).toBe("Poste les reviews : #2 Commenter · #3 Approuver");
      expect(review.submission()).toMatchObject({ state: { kind: "partlyPosted" }, postedCount: 1, toPostCount: 2, lineHidden: false });
    });

    it("ne dit pas à poster une couche qui ne se lit pas, jusqu'à la lecture suivante", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", "approuve"]);
      review.read({ kind: "failed", failure: "notConnected" });
      expect(review.submission()).toMatchObject({ state: { kind: "unread", failure: "notConnected" }, toPostCount: 0, postedCount: 0, sending: { message: null } });

      review.read({ ...reading(by("moi", 1, 5)), notFoundLayers: [2] } as GithubReading);
      expect(review.submission()).toMatchObject({ state: { kind: "unread", failure: "pullRequestNotFound" }, postedCount: 1 });
      review.read(reading());
      expect(review.submission()).toMatchObject({ state: { kind: "partlyPosted" }, toPostCount: 1 });
    });

    it("ne fait rien poster tant qu'une couche reste à lire, même quand l'agent en a montré une autre de nouveau", () => {
      const review = submissionOf(section(5), section(6));
      review.say(["human", "Reformule le message de #5"], ["agent", section(5)]);

      expect(review.postings({ agentWorking: true })).toEqual([[5, "toPost"], [6, "awaited"]]);
      expect(review.submission({ agentWorking: true })).toMatchObject({ state: { kind: "replying" }, sending: { message: null } });
      expect(review.submission()).toMatchObject({ state: { kind: "unread", failure: "notRead" }, toPostCount: 1, sending: { message: null } });

      review.read(reading());
      expect(review.submission()!.state).toEqual({ kind: "toPost" });
      expect(review.message()).toBe("Poste les reviews : #5 Commenter · #6 Commenter");
    });

    it("fait poster les couches lues quand la pull request d'une autre est introuvable", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", "continue"]);
      review.read({ ...reading(), notFoundLayers: [2] } as GithubReading);

      expect(review.submission()).toMatchObject({ state: { kind: "unread", failure: "pullRequestNotFound" }, toPostCount: 1, postedCount: 0 });
      expect(review.message()).toBe("Poste les reviews : #1 Commenter");
    });

    it("remet à poster, à sa place, une couche montrée de nouveau après son envoi", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", review.message()!]);
      review.read(reading(by("moi", 1, 5), by("moi", 2, 5)));
      review.say(["agent", section(1)]);

      expect(review.postings()).toEqual([[1, "toPost"], [2, "posted"]]);
      expect(review.message()).toBe("Poste les reviews : #1 Commenter");
    });

    it("est finie au message qui suit la dernière review postée, puis laisse la place à une autre revue", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", "approuve"], ["agent", "Postées."]);
      review.read(reading(by("moi", 1, 5), by("moi", 2, 5)));
      expect(review.submission()).toMatchObject({ state: { kind: "posted" }, postedCount: 2, lineHidden: false });

      review.say(["human", "Merci"]);
      expect(review.submission()!.lineHidden).toBe(true);

      review.say(["agent", full("E1")]);
      expect(review.submission()).toBeNull();
      review.say(["human", "E1 : oui"], ["agent", `${section(2)}\n\n${section(3)}`]);
      expect(review.postings()).toEqual([[2, "toPost"], [3, "toPost"]]);

      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 1, 5), by("moi", 2, 5), by("moi", 2, 12)));
      expect(review.postings()).toEqual([[2, "posted"], [3, "toPost"]]);
    });

    it("garde les couches qui restent quand un élément revient avant qu'elles soient toutes postées", () => {
      const review = submissionOf(section(1), section(2));
      review.say(["human", "approuve"]);
      review.read(reading(by("moi", 1, 5)));
      review.say(["agent", full("E1")], ["human", "E1 : oui"], ["agent", section(2)]);

      expect(review.postings()).toEqual([[1, "posted"], [2, "toPost"]]);
    });

    it("ignore une review stockée sous une forme inconnue", () => {
      const messages = thread(["agent", `${full("E1")}\n\n${section(1)}`], ["human", "approuve"]);
      const metadata = { "postedReview/1/1": { url: 3 }, reviewsReading: "x" };
      expect(readGuidedReview({ messages, metadata }).submission!.layerReviews[0]!.posting).toEqual({ kind: "unread", failure: "notRead" });
    });
  });

  it.each([
    [{}, false, false],
    [{ agentWorking: true }, true, false],
    [{ queuedMessages: ["Poste les reviews : #1 Commenter"] }, true, true],
    [{ queuedMessages: ["Bonjour."] }, false, false],
  ])("dit si le message qui fait poster peut encore arriver, et s'il est en file : %j", (activity, canArrive, queued) => {
    const { submission } = readGuidedReview({ messages: thread(["agent", `${full("E1")}\n\n${section(1)}`]), ...activity });

    expect(submission!.sending).toMatchObject({ canArrive, queued });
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

  it("ne reste ni rouvert ni accompagné d'une réponse quand une autre revue reprend son numéro après une soumission", () => {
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
