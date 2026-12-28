import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  finishedPatch,
  readGrilling,
  stateFileSchemaText,
  unsentAnswerPatch,
  unvalidatedTextPatch,
  type GrillingView,
} from "./reader";
import type { MetadataPatch, ThreadMessage } from "../thread";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

// thr_ghjixak8c6 : une série Q1–Q4, puis, dans le même tour, une série Q5 seule.
const ghj1 = fixture("series-thr_ghjixak8c6-1.assistant.txt");
const ghj2 = fixture("series-thr_ghjixak8c6-2.assistant.txt");

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text, startedAt: 0 });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text, startedAt: 0 });
/** Les métadonnées où chaque série a ces réponses non envoyées, par clé de question. */
const stored = (bySeries: Record<string, Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(bySeries).flatMap(([seriesId, answers]) =>
      Object.entries(answers).map(([key, answer]) => [`unsentAnswer/${seriesId}/${key}`, answer]),
    ),
  );
/** Les questions passées qui ont une réponse, dans l'ordre où elles sont posées. */
const pastAnsweredOf = (messages: ThreadMessage[]) =>
  readGrilling({ messages }).past.flatMap(({ sentAnswer, ...q }) => (sentAnswer === null ? [] : [{ ...q, sentAnswer }])).reverse();

describe("découpage des séries", () => {
  it("découpe une vraie série, préambule et texte final compris", () => {
    const view = readGrilling({ messages: [agent("333", fixture("series-1.assistant.txt"))] });

    expect(view.currentSeries?.seriesId).toBe("333");
    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => q.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(questions[0]).toMatchObject({
      number: 1,
      title: "Ordre par rapport à #12",
      recommendation:
        "Oui. On grille maintenant et on rédige la spec après celle de #12. Ce qui touche la base est noté ici comme hypothèse, à vérifier quand on écrira la spec.",
    });
    expect(questions[0]!.bodyBeforeChoices).toMatch(/^#13 reprend « le plugin.*\(plugin, panneau\)\.$/);
    expect(questions[7]!.recommendation).toBe(
      "Oui, le panneau est une aide pour l'humain, et `/to-spec` ignore le fichier d'état.",
    );
  });

  it("arrête la dernière recommandation à son paragraphe, même sans --- avant le texte final", () => {
    const view = readGrilling({ messages: [agent("927", fixture("series-4.assistant.txt"))] });

    expect(view.currentSeries?.questions).toEqual([
      expect.objectContaining({
        number: 19,
        title: "Les termes du glossaire de Plugin",
        recommendation: "Oui, on les garde tels quels.",
      }),
    ]);
  });

  it("accepte le titre suivi de deux-points sans espace, `**titre**:`", () => {
    const view = readGrilling({ messages: [agent("1", fixture("series-thr_gye3guj85e.assistant.txt"))] });

    expect(view.currentSeries?.questions.map((q) => q.title)).toEqual([
      "Le contrat entre la skill et le plugin",
      "Qui mène le déroulé",
      "Le lancement",
    ]);
  });

  it("garde en tête du corps une annotation en italique après le numéro, `**Q14** *(sans réponse)*`", () => {
    const view = readGrilling({ messages: [agent("1239", fixture("series-thr_gye3guj85e-1239.assistant.txt"))] });

    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => q.number)).toEqual([16, 17, 18, 14]);
    expect(questions[3]).toMatchObject({ title: "L'écran du verdict", recommendation: "Oui." });
    expect(questions[3]!.bodyBeforeChoices).toMatch(/^\*\(sans réponse\)\* chat de l'élément ouvert ;/);
  });

  it("garde en tête du corps une annotation dans le gras du numéro, et ignore le texte entre --- et la question suivante", () => {
    const view = readGrilling({ messages: [agent("1", fixture("series-annotation-gras.assistant.txt"))] });

    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => [q.number, q.title])).toEqual([
      [2, "Le sens de « uniquement le contexte »"],
      [1, "Le contenu"],
      [7, "Quand le dernier snapshot n'a pas de catégories"],
      [8, "La jauge dans l'onglet"],
    ]);
    expect(questions[0]!.bodyBeforeChoices).toMatch(/^\(à préciser\) je lis \*\*seulement/);
    expect(questions[0]!.recommendation).toBe("Oui aux deux : le remplissage seul, et le thread sélectionné seul.");
    expect(questions[1]!.bodyBeforeChoices).toMatch(/^\(à préciser, toujours ouverte\) tu as accepté/);
    expect(questions[3]!.recommendation).toBe("On la reprend");
  });

  it("accepte un titre sans deux-points, le corps commençant à la ligne suivante", () => {
    const view = readGrilling({ messages: [agent("1", fixture("series-thr_kpb73z8jdp.assistant.txt"))] });

    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => q.title)).toEqual(["Qui pilote le débogueur ?", "Quels programmes déboguer ?", "Lancer ou rejoindre ?"]);
    expect(questions[0]!.bodyBeforeChoices).toMatch(/^- \(a\) \*\*L'agent seul\*\*/);
    expect(questions[0]!.bodyBeforeChoices).toMatch(/C'est la question qui décide de presque tout le reste\.$/);
    expect(questions[0]!.recommendation).toBe("(a), l'agent seul.");
    expect(questions[2]!.recommendation).toBe("(a), l'agent lance.");
  });

  it("accepte un tiret demi-cadratin ou cadratin entre le numéro et le titre", () => {
    const text = fixture("series-thr_kpb73z8jdp.assistant.txt").replace("**Q1** -", "**Q1** –").replace("**Q2** -", "**Q2** —");

    const view = readGrilling({ messages: [agent("1", text)] });

    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3]);
  });

  it("ne lit pas de série dans un message sans question", () => {
    const view = readGrilling({ messages: [agent("966", fixture("final-no-series.assistant.txt"))] });

    expect(view).toEqual({ series: [], currentSeries: null, grillingLine: null, decisions: [], pending: [], past: [], terms: [], adrs: [], agentWorking: false, answerMessageQueued: false });
  });

  it.each([
    ["sans recommandation", (text: string) => text.replace("➡️ Oui, un contexte", "Oui, un contexte")],
    ["sans titre", (text: string) => text.replace("**Q3** - **« Question », pas « élément »** :", "**Q3** :")],
    ["sans corps", (text: string) => text.replace(/(❓ \*\*Q4\*\* - \*\*Quand un grilling commence\*\* :)[^\n]*/, "$1")],
    ["ouverte en milieu de ligne", (text: string) => text.replace("Pas encore vérifié :", "Voir ❓ **Q9** plus tard. Pas encore vérifié :")],
    ["sans --- avant la question suivante", (text: string) => text.replace(/\n---\n\n(❓ \*\*Q4\*\*)/, "\n\n$1")],
    [
      "sans corps, annotation seule",
      (text: string) =>
        text.replace(/❓ \*\*Q4\*\* - \*\*Quand un grilling commence\*\* :[^\n]*/, "❓ **Q4 (à préciser)** - **Quand un grilling commence** :"),
    ],
  ])("ne lit aucune série dans un message dont une question est incomplète : %s", (_, damage) => {
    const text = damage(fixture("series-1.assistant.txt"));
    expect(text).not.toBe(fixture("series-1.assistant.txt"));

    const view = readGrilling({ messages: [agent("333", text)] });

    expect(view).toEqual({ series: [], currentSeries: null, grillingLine: null, decisions: [], pending: [], past: [], terms: [], adrs: [], agentWorking: false, answerMessageQueued: false });
  });
});

/** Les réponses envoyées, dans l'ordre des questions : numéro et réponse. */
const sentAnswersOf = (messages: ThreadMessage[]) => [
  ...pastAnsweredOf(messages).map((q) => [q.number, q.sentAnswer.text]),
  ...(readGrilling({ messages }).currentSeries?.questions ?? []).flatMap(({ number, answerState }) =>
    answerState.kind === "sent" ? [[number, answerState.sentAnswer]] : [],
  ),
];

describe("texte autour de la série en cours", () => {
  const question = "❓ **Q1** - **Un titre** : le corps.\n\n➡️ Oui.";
  const textsOf = (text: string) => {
    const { textBefore, textAfter } = readGrilling({ messages: [agent("1", text)] }).currentSeries!;
    return [textBefore, textAfter];
  };

  it("est celui d'une vraie série, avant sa première question et après sa dernière recommandation, sans les --- qui l'en séparent", () => {
    expect(textsOf(fixture("series-3.assistant.txt"))).toEqual([
      "Q15 : c'est noté, la série en cours survivra au rechargement.\n\nSur la discussion en side agent (Q10 et Q14), j'ai un avis, que je défends en Q18.",
      "Pas encore vérifié : si bb sait dupliquer un thread avec son contexte, ce qui n'aurait d'importance que pour un futur bouton « Discuter à part ».",
    ]);
  });

  it("suit la dernière recommandation après une simple ligne vide, et garde ses propres ---", () => {
    expect(textsOf(`Un.\n\n---\n\nDeux.\n\n${question}\n\nTrois.\n\n---\n\nQuatre.`)).toEqual([
      "Un.\n\n---\n\nDeux.",
      "Trois.\n\n---\n\nQuatre.",
    ]);
  });

  it("est vide quand le message n'a que ses questions, avec ou sans --- autour", () => {
    expect(textsOf(question)).toEqual(["", ""]);
    expect(textsOf(`---\n\n${question}\n\n---\n`)).toEqual(["", ""]);
  });
});

describe("choix d'une question", () => {
  const questionsOf = (text: string) => readGrilling({ messages: [agent("1", text)] }).currentSeries!.questions;
  /** La seule question d'une série dont voici le corps et la recommandation. */
  const question = (body: string, recommendation = "Aucun.") => questionsOf(`❓ **Q1** - **Titre** : ${body}\n\n➡️ ${recommendation}`)[0]!;
  const labels = (body: string) => question(body).choices.map((choice) => choice.label);

  it("lit les choix d'une vraie série, `- A. …`, et leur recommandation", () => {
    const [desktop, mobile, tracking] = questionsOf(fixture("series-choix-73.assistant.txt"));

    expect(desktop).toMatchObject({
      bodyBeforeChoices: "où répond-on à une série ?",
      choices: [
        { label: "A", text: "Dans la bannière dépliée" },
        { label: "B", text: "Dans l'onglet du panneau" },
        { label: "C", text: "Dans une fenêtre par-dessus" },
      ],
      recommendedChoiceLabel: "A",
      recommendationReason: "Le panneau reste libre pour le suivi, un diff ou une maquette pendant qu'on répond.",
    });
    expect(mobile!.recommendedChoiceLabel).toBe("B");
    expect(tracking).toMatchObject({
      choices: [],
      recommendedChoiceLabel: null,
      recommendationReason: expect.stringMatching(/^On les consulte sans y répondre/),
    });
    expect(tracking!.bodyBeforeChoices).toMatch(/restent-ils dans l'onglet Grilling, sur les deux formats \?$/);
  });

  it("lit les choix d'une vraie série aux étiquettes en gras, séparés par des lignes vides ou non", () => {
    const questions = questionsOf(fixture("series-choix-84.assistant.txt"));

    expect(questions.map((q) => [q.choices.map((choice) => choice.label), q.recommendedChoiceLabel])).toEqual([
      [["A", "B"], "B"],
      [["A", "B"], "A"],
      [["A", "B"], "A"],
    ]);
    expect(questions[1]!.choices[1]!.text).toBe("Toi : l'agent propose la décision, et tu la confirmes avant qu'elle soit « réglée ».");
    expect(questions[0]!.recommendationReason).toMatch(/^Avec A, la vue Décisions répéterait/);
  });

  it("laisse dans le corps d'une vraie série une liste que suit un autre texte, avec toute la recommandation", () => {
    const [first, second] = questionsOf(fixture("series-choix-regles.assistant.txt"));

    expect(first).toMatchObject({ choices: [], recommendedChoiceLabel: null });
    expect(first!.bodyBeforeChoices).toMatch(/- \*\*A\.\*\* Une liste à lettres[^]*Dans les deux cas/);
    expect(first!.recommendationReason).toMatch(/^A\. Tout reste dans le transcript/);
    expect(second!.choices).toHaveLength(2);
  });

  it("garde le gras d'un libellé qui s'ouvre avant l'étiquette", () => {
    const [contract] = questionsOf(fixture("series-thr_gye3guj85e.assistant.txt"));

    expect(contract!.choices.map((choice) => choice.text.slice(0, 27))).toEqual([
      "**Des outils du plugin** (`",
      "**Des blocs de code** (````",
      "**Observation passive** : l",
    ]);
  });

  it("lit la forme que demande la consigne : une ligne vide avant chaque choix et avant la recommandation", () => {
    const [asked] = questionsOf("❓ **Q1** - **Ordre** : lequel d'abord ?\n\nA. Le lecteur\n\nB. L'écran\n\n➡️ B. C'est ce qu'on voit.");

    expect(asked).toMatchObject({
      bodyBeforeChoices: "lequel d'abord ?",
      choices: [{ label: "A", text: "Le lecteur" }, { label: "B", text: "L'écran" }],
      recommendedChoiceLabel: "B",
      recommendationReason: "C'est ce qu'on voit.",
    });
  });

  it.each([
    ["A. un\nB. deux", ["A", "B"]],
    ["A) un\nB) deux", ["A", "B"]],
    ["1. un\n2. deux\n3. trois", ["1", "2", "3"]],
    ["1) un\n\n2) deux", ["1", "2"]],
    ["**A.** un\n**B.** deux", ["A", "B"]],
    ["- **A**) un\n- **B**) deux", ["A", "B"]],
    ["  * A. un\n  * B. deux", ["A", "B"]],
    ["- un fait\n- un autre\n\nA. un\nB. deux", ["A", "B"]],
    ["1. un fait\n2. un autre\n\nLequel ?\n\nA. un\nB. deux", ["A", "B"]],
  ])("accepte la forme %j", (list, expected) => {
    expect(labels(`Lequel ?\n\n${list}`)).toEqual(expected);
  });

  it("lit les choix d'un corps qui n'est fait que d'eux, en retrait ou non", () => {
    expect(question("\n  - A. un\n  - B. deux")).toMatchObject({ bodyBeforeChoices: "", choices: [{ label: "A" }, { label: "B" }] });
  });

  it("garde dans son choix la suite en retrait, sous-liste comprise", () => {
    expect(question("Lequel ?\n- A. un\n  1. détail\n  suite\n- B. deux").choices).toEqual([
      { label: "A", text: "un\n  1. détail\n  suite" },
      { label: "B", text: "deux" },
    ]);
  });

  it.each([
    ["d'un seul élément", "A. un"],
    ["qui ne commence pas à A", "B. un\nC. deux"],
    ["qui ne commence pas à 1", "2. un\n3. deux"],
    ["dans le désordre", "B. un\nA. deux\nB. trois"],
    ["qui saute une étiquette", "A. un\nC. deux"],
    ["qui répète ses étiquettes", "A. un\nB. deux\nA. trois\nB. quatre"],
    ["qui mêle lettres et chiffres", "A. un\n2. deux"],
    ["dont un élément n'a pas d'étiquette", "- A. un\n- autre\n- B. deux"],
    ["qui s'ouvre sur un élément sans étiquette", "- autre\n- A. un\n- B. deux"],
    ["d'un seul élément, sous-liste étiquetée comprise", "A. un\n   1. détail\n   2. détail"],
    ["mal formée, sous-liste étiquetée comprise", "A. un\nC. trois\n   1. détail\n   2. détail"],
    ["étiquetée sous un élément qui ne l'est pas", "- autre\n  suite\n  1. détail\n  2. détail"],
    ["qui s'ouvre sur un élément sans étiquette, de plusieurs lignes", "- autre\n  suite\n- A. un\n- B. deux"],
    ["qui s'ouvre sur une autre étiquette, de plusieurs lignes", "B. zéro\n   suite\nA. un\nB. deux"],
    ["aux étiquettes en minuscules", "a. un\nb. deux"],
    ["aux étiquettes sans point ni parenthèse", "A un\nB deux"],
  ])("laisse dans le corps, sans rien perdre, une liste %s", (_, list) => {
    expect(question(`Lequel ?\n${list}`)).toMatchObject({ bodyBeforeChoices: `Lequel ?\n${list}`, choices: [] });
  });

  it.each([
    ["A. Parce que.", "A", "Parce que."],
    ["**B** : parce que.", "B", "Parce que."],
    ["**A. Un**, parce que.", "A", "**Un**, parce que."],
    ["A, puis on verra.", "A", "Puis on verra."],
    ["B", "B", ""],
    ["C. Parce que.", null, "C. Parce que."],
    ["A priori, aucun.", null, "A priori, aucun."],
    ["A et B, ensemble.", null, "A et B, ensemble."],
    ["Oui, les deux.", null, "Oui, les deux."],
  ])("lit la recommandation %j face aux choix A et B", (recommendation, recommendedChoiceLabel, recommendationReason) => {
    expect(question("Lequel ?\nA. un\nB. deux", recommendation)).toMatchObject({ recommendedChoiceLabel, recommendationReason });
  });

  it.each([
    ["Oui : un fichier par surface.", "Un fichier par surface."],
    ["Oui.", ""],
    ["Oui pour **Flux**.", "Oui pour **Flux**."],
    ["On la reprend.", "On la reprend."],
  ])("ne répète pas « Oui » dans la raison de %j, sans choix", (recommendation, reason) => {
    expect(question("On y va ?", recommendation).recommendationReason).toBe(reason);
  });

  describe("comme réponse", () => {
    const series = agent("816", fixture("series-choix-73.assistant.txt"));
    const currentOf = (answers: Record<string, unknown>) =>
      readGrilling({ messages: [series], metadata: stored({ "816": answers }) }).currentSeries!;

    it("part par son étiquette, et le message envoyé est relu comme les mêmes réponses", () => {
      const answerMessage = currentOf({
        Q1: { kind: "choice", label: "B" },
        Q2: { kind: "free", text: "A, mais\nsans clavier" },
        Q3: { kind: "yes" },
      }).answerMessage!;

      expect(answerMessage).toBe("Q1 : B\nQ2 : A, mais sans clavier\nQ3 : oui");
      expect(sentAnswersOf([series, human("817", answerMessage)])).toEqual([[1, "B"], [2, "A, mais sans clavier"], [3, "oui"]]);
    });

    it("n'est pas lu quand la question n'a pas ce choix, ni « Oui » quand elle a des choix", () => {
      const { questions } = currentOf({ Q1: { kind: "choice", label: "D" }, Q2: { kind: "yes" }, Q3: { kind: "choice", label: "A" } });

      expect(questions.map((q) => q.answerState.kind)).toEqual(["none", "none", "none"]);
    });
  });
});

describe("série en cours", () => {
  it("prend fin au message de l'humain qui répond à toutes ses questions", () => {
    const view = readGrilling({
      messages: [
        human("1", "/mattpocock-skills:grill-with-docs 13"),
        agent("333", fixture("series-1.assistant.txt")),
        human("338", fixture("answers-1.human.txt")),
      ],
    });

    expect(view.series.map((s) => s.id)).toEqual(["333"]);
    expect(view.currentSeries).toBeNull();
  });

  it("reste en cours après un message de l'agent qui n'est pas une série", () => {
    const view = readGrilling({
      messages: [agent("333", fixture("series-1.assistant.txt")), agent("334", fixture("final-no-series.assistant.txt"))],
    });

    expect(view.currentSeries?.seriesId).toBe("333");
  });

  it("est la dernière série, seule, même posée avant la fin de la précédente", () => {
    const view = readGrilling({ messages: [agent("10", ghj1), agent("20", ghj2)], metadata: stored({ "10": { Q2: { kind: "yes" } } }) });

    expect(view.series.map((s) => s.id)).toEqual(["10", "20"]);
    expect(view.currentSeries).toMatchObject({ seriesId: "20", answeredCount: 0 });
    expect(view.currentSeries?.questions.map((q) => [q.number, q.title])).toEqual([[5, "Construire ou installer"]]);
  });

  it("garde les deux questions d'un même message qui portent le même numéro", () => {
    const text = ghj1.replace("**Q4**", "**Q3**");

    const view = readGrilling({ messages: [agent("10", text)] });

    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3, 3]);
  });

  it("garde ses réponses non envoyées après un message de l'humain qui ne répond à aucune de ses questions", () => {
    const view = readGrilling({
      messages: [agent("816", fixture("series-3.assistant.txt")), human("817", "Fais-moi un résumé, avec Q4 en tête.")],
      metadata: stored({ "816": { Q17: { kind: "yes" } } }),
    });

    expect(view.currentSeries?.seriesId).toBe("816");
    expect(view.currentSeries?.questions[0]?.answerState).toEqual({ kind: "unsent", unsentAnswer: { kind: "yes" } });
  });

  it("est la dernière série du thread", () => {
    const view = readGrilling({
      messages: [
        agent("333", fixture("series-1.assistant.txt")),
        human("338", fixture("answers-1.human.txt")),
        agent("620", fixture("series-2.assistant.txt")),
      ],
    });

    expect(view.series.map((s) => s.id)).toEqual(["333", "620"]);
    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
  });
});

describe("réponses non envoyées et message de la série", () => {
  const thread = [agent("816", fixture("series-3.assistant.txt"))];

  it("rattache les réponses non envoyées aux questions de la série en cours, sans message à envoyer tant qu'il en manque", () => {
    const current = readGrilling({
      messages: thread,
      metadata: stored({ "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin, tout court." } } }),
    }).currentSeries!;

    expect(current.questions.map((q) => [q.number, q.answerState])).toEqual([
      [17, { kind: "unsent", unsentAnswer: { kind: "yes" } }],
      [18, { kind: "none" }],
      [19, { kind: "unsent", unsentAnswer: { kind: "free", text: "Plugin, tout court." } }],
    ]);
    expect(current).toMatchObject({ answeredCount: 2, unansweredCount: 1, answerMessage: null });
  });

  it("compose le message d'une série complète, une réponse libre de plusieurs lignes ramenée sur une seule", () => {
    const view = readGrilling({
      messages: thread,
      metadata: stored({
        "816": { Q17: { kind: "yes" }, Q18: { kind: "free", text: "  non :\n\nun seul contexte  \n" }, Q19: { kind: "yes" } },
      }),
    });

    expect(view.currentSeries?.answerMessage).toBe("Q17 : oui\nQ18 : non : un seul contexte\nQ19 : oui");
  });

  it.each([
    ["une autre série", stored({ "333": { Q17: { kind: "yes" } } })],
    ["une question absente de la série", stored({ "816": { Q4: { kind: "yes" } } })],
    ["une clé qui n'est pas un numéro", stored({ "816": { "17": { kind: "yes" } } })],
    ["une réponse d'un genre inconnu", stored({ "816": { Q17: { kind: "maybe" } } })],
    ["une réponse libre vide", stored({ "816": { Q17: { kind: "free", text: "  " } } })],
    ["une réponse libre sans texte", stored({ "816": { Q17: { kind: "free" } } })],
    ["des réponses rangées par série, comme avant #91", { "816": { Q17: { kind: "yes" } } }],
    ["un texte pas encore validé qui n'est pas un texte", { "unvalidatedText/816/Q17": 4 }],
    ["des métadonnées qui ne sont pas un objet", "oui"],
    ["des métadonnées absentes", null],
  ])("ignore %s", (_, metadata) => {
    const view = readGrilling({ messages: thread, metadata });

    expect(view.currentSeries?.answeredCount).toBe(0);
    expect(view.currentSeries?.questions.every((q) => q.answerState.kind === "none" && q.freeAnswerText === "")).toBe(true);
  });

  it("garde les réponses valides à côté d'une réponse invalide", () => {
    const view = readGrilling({
      messages: thread,
      metadata: stored({ "816": { Q17: { kind: "yes" }, Q18: { kind: "maybe" } } }),
    });

    expect(view.currentSeries?.questions.map((q) => q.answerState.kind)).toEqual(["unsent", "none", "none"]);
  });
});

describe("question à ouvrir", () => {
  const thread = [agent("816", fixture("series-3.assistant.txt"))];
  const yes = { kind: "yes" } as const;
  const current = (answers: Record<string, unknown>) => readGrilling({ messages: thread, metadata: stored({ "816": answers }) }).currentSeries!;
  const openedByAnswer = (answers: Record<string, unknown>) => current(answers).questions.map((q) => [q.number, q.openedByAnswer]);

  it("est, après une réponse, la première question sans réponse qui la suit", () => {
    expect(openedByAnswer({ Q18: yes })).toEqual([
      [17, 19],
      [18, 19],
      [19, 17],
    ]);
  });

  it("est, quand aucune question sans réponse ne la suit, la première laissée sans réponse", () => {
    expect(openedByAnswer({ Q19: yes })).toEqual([
      [17, 18],
      [18, 17],
      [19, 17],
    ]);
  });

  it("n'existe plus après la dernière réponse", () => {
    expect(openedByAnswer({ Q17: yes, Q18: yes })).toEqual([
      [17, 19],
      [18, 19],
      [19, null],
    ]);
  });

  it("est d'abord la première question sans réponse, et aucune quand toutes en ont une", () => {
    expect(current({}).firstUnanswered).toBe(17);
    expect(current({ Q17: yes, Q19: yes }).firstUnanswered).toBe(18);
    expect(current({ Q17: yes, Q18: yes, Q19: yes }).firstUnanswered).toBeNull();
  });
});

describe("enregistrer une réponse ou un texte pas encore validé", () => {
  const thread = [agent("816", fixture("series-3.assistant.txt"))];
  const yes = { kind: "yes" } as const;
  /** Les métadonnées après ces écritures, appliquées comme bb le fait : `set` fusionne, `remove` efface. */
  const after = (...patches: MetadataPatch[]) => {
    const metadata: Record<string, unknown> = {};
    for (const { set = {}, remove = [] } of patches) {
      Object.assign(metadata, set);
      for (const key of remove) delete metadata[key];
    }
    return metadata;
  };
  const q18 = (...patches: MetadataPatch[]) => readGrilling({ messages: thread, metadata: after(...patches) }).currentSeries!.questions[1]!;

  it("n'écrit que ce qui touche la question : deux réponses données en même temps sont gardées toutes deux", () => {
    const first = unsentAnswerPatch("816", 17, yes);
    const second = unsentAnswerPatch("816", 18, { kind: "free", text: "non" });

    for (const patches of [[first, second], [second, first]])
      expect(readGrilling({ messages: thread, metadata: after(...patches) }).currentSeries!.answeredCount).toBe(2);
  });

  it("remplace la réponse déjà donnée à la question", () => {
    expect(q18(unsentAnswerPatch("816", 18, yes), unsentAnswerPatch("816", 18, { kind: "free", text: "non" })).answerState).toEqual({
      kind: "unsent",
      unsentAnswer: { kind: "free", text: "non" },
    });
  });

  it("garde un texte pas encore validé, qui n'est pas une réponse", () => {
    expect(q18(unvalidatedTextPatch("816", 18, "non,\nmais"))).toMatchObject({ freeAnswerText: "non,\nmais", answerState: { kind: "none" } });
  });

  it("oublie un texte pas encore validé que l'humain a effacé", () => {
    const metadata = after(unvalidatedTextPatch("816", 18, "non"), unvalidatedTextPatch("816", 18, ""));

    expect(metadata).toEqual({});
  });

  it("efface le texte pas encore validé quand la question reçoit une réponse", () => {
    expect(q18(unvalidatedTextPatch("816", 18, "non"), unsentAnswerPatch("816", 18, yes)).freeAnswerText).toBe("");
  });

  it("rend le texte d'une réponse libre, puis celui que l'humain écrit par-dessus", () => {
    const answer = unsentAnswerPatch("816", 18, { kind: "free", text: "non\nmerci" });

    expect(q18(answer).freeAnswerText).toBe("non\nmerci");
    expect(q18(answer, unvalidatedTextPatch("816", 18, "non\nmerci bien")).freeAnswerText).toBe("non\nmerci bien");
  });
});

describe("réponses envoyées", () => {
  const series = agent("816", fixture("series-3.assistant.txt")); // Q17, Q18 et Q19.
  const currentOf = (messages: ThreadMessage[]) => readGrilling({ messages }).currentSeries;

  it("garde la série en cours jusqu'à la dernière réponse, envoyées en plusieurs messages entre lesquels l'humain discute", () => {
    const messages = [
      series,
      human("817", "Q18 : ok"),
      agent("818", "Noté."),
      human("819", "Pourquoi écarter Cockpit ?"),
      agent("820", "Le mot ne décrit pas le domaine."),
      human("821", "Q17 : Plugin"),
    ];

    expect(currentOf(messages)?.questions.map((q) => q.answerState)).toEqual([
      { kind: "sent", sentAnswer: "Plugin" },
      { kind: "sent", sentAnswer: "ok" },
      { kind: "none" },
    ]);
    expect(currentOf([...messages, human("822", "Q19 : oui")])).toBeNull();
  });

  it.each([
    ["un numéro au milieu d'une ligne", "Sur Q18, je ne sais pas."],
    ["un numéro que ne suit aucun texte", "Q18"],
    ["un numéro et ses deux-points seuls", "> **Q18** :\n\n"],
    ["un numéro et ses deux-points en gras seuls", "**Q18 :**"],
    ["un numéro suivi d'une seule ponctuation", "Q18."],
    ["le numéro d'aucune question", "Q4 : oui"],
    ["un ancien retour sur une décision", "Je reviens sur Q18 : non"],
  ])("ne lit aucune réponse dans %s", (_, text) => {
    expect(sentAnswersOf([series, human("817", text)])).toEqual([]);
    expect(currentOf([series, human("817", text)])?.seriesId).toBe("816");
  });

  it("ne répond qu'aux questions numérotées que suit un texte, dans un même message", () => {
    expect(sentAnswersOf([series, human("817", "Un mot d'abord, sur Q19.\nQ17\nQ18 : non")])).toEqual([[18, "non"]]);
  });

  it("ne change plus une réponse envoyée, quel que soit son texte", () => {
    const messages = [series, human("817", "Q17 : en suspens"), human("818", "Q17 : Flux\nQ18 : ok")];

    expect(sentAnswersOf(messages)).toEqual([[17, "en suspens"], [18, "ok"]]);
  });

  it("ne lit pas de réponse dans un message de l'agent, ni avant que la question soit posée", () => {
    expect(sentAnswersOf([human("815", "Q17 : oui"), series, agent("817", "Q18 : oui, je pense.")])).toEqual([]);
  });

  it("n'envoie plus une question répondue depuis le composer, dont la réponse non envoyée est perdue", () => {
    const yes = { kind: "yes" };
    const { questions, answeredCount, answerMessage } = readGrilling({
      messages: [series, human("817", "Q18 : non")],
      metadata: stored({ "816": { Q17: yes, Q18: yes, Q19: yes } }),
    }).currentSeries!;

    expect(questions[1]!.answerState).toEqual({ kind: "sent", sentAnswer: "non" });
    expect(answeredCount).toBe(3);
    expect(answerMessage).toBe("Q17 : oui\nQ19 : oui");
  });

  it("répond encore, par une ligne `Qn`, à une question laissée sans réponse par une série dépassée", () => {
    const messages = [agent("10", ghj1), human("15", "Q1 : oui"), agent("20", ghj2), human("30", "Q3 : Issue")];

    expect(sentAnswersOf(messages)).toEqual([[1, "oui"], [3, "Issue"]]);
    expect(currentOf(messages)?.seriesId).toBe("20");
  });

  it("répond à toutes les questions encore sans réponse d'un numéro qui sert plusieurs fois dans un ancien thread", () => {
    // thr_tnzi8hzx62 : Q1 à Q5, puis Q1 reposée deux fois, chaque fois avec du texte autour.
    const messages = [
      agent("11", fixture("series-thr_tnzi8hzx62.assistant.txt")),
      agent("79", fixture("series-thr_tnzi8hzx62-reposee-1.assistant.txt")),
      agent("103", fixture("series-thr_tnzi8hzx62-reposee-2.assistant.txt")),
    ];
    expect(currentOf(messages)).toMatchObject({ seriesId: "103", questions: [{ number: 1 }] });

    const answered = [...messages, human("120", "Q1 : oui")];

    expect(pastAnsweredOf(answered).map((q) => [q.number, q.sentAnswer.text])).toEqual([[1, "oui"], [1, "oui"], [1, "oui"]]);
    expect(currentOf(answered)).toBeNull();
  });

  it("garde la réponse envoyée d'une question que l'agent repose sous le même numéro et le même titre", () => {
    // thr_kpb73z8jdp : « Je ne comprend pas » à Q3, que l'agent repose avec Q4.
    const messages = [
      agent("1", fixture("series-thr_kpb73z8jdp-1.assistant.txt")),
      human("2", "Q1 : oui\nQ2 : oui\nQ3 : Je ne comprend pas"),
      agent("3", fixture("series-thr_kpb73z8jdp-2.assistant.txt")),
      human("4", "Q3 : oui"),
    ];

    expect(pastAnsweredOf(messages).map((q) => [q.number, q.sentAnswer.text])).toEqual([
      [1, "oui"],
      [2, "oui"],
      [3, "Je ne comprend pas"],
    ]);
    expect(currentOf(messages)?.questions.map((q) => [q.number, q.answerState.kind])).toEqual([[3, "sent"], [4, "none"]]);
  });
});

describe("formes d'une réponse envoyée", () => {
  it("lit les réponses citées, `> **Qn**` puis le texte aux lignes suivantes", () => {
    const sentAnswers = sentAnswersOf([agent("333", fixture("series-1.assistant.txt")), human("338", fixture("answers-1.human.txt"))]);

    expect(sentAnswers.map(([number]) => number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sentAnswers[1]).toEqual([2, "c'est pas un seul context ce plugin ?"]);
    expect(sentAnswers[0]![1]).toMatch(/^on récupère ici .* rien à ajouter dans le framework !$/);
    expect(sentAnswers[7]).toEqual([8, "ok"]);
  });

  it("lit les réponses citées sous un titre, `> **Qn** - **titre**`", () => {
    const sentAnswers = sentAnswersOf([
      agent("1", fixture("series-thr_p4ft46x3vf.assistant.txt")),
      human("2", fixture("answers-thr_p4ft46x3vf.human.txt")),
    ]);

    expect(sentAnswers.map(([number]) => number)).toEqual([1, 2, 3, 4, 5]);
    expect(sentAnswers[3]).toEqual([4, "yes"]);
    expect(sentAnswers[4]).toEqual([5, "pour le moment ouais !"]);
  });

  it("lit une réponse de plusieurs phrases jusqu'au numéro suivant", () => {
    const sentAnswers = sentAnswersOf([
      agent("1", fixture("series-thr_gye3guj85e.assistant.txt")),
      human("2", fixture("answers-thr_gye3guj85e.human.txt")),
    ]);

    expect(sentAnswers.map(([number]) => number)).toEqual([1, 2, 3]);
    expect(sentAnswers[1]![1]).toMatch(/^dans le déroulé, .* vers un point d'attention différent$/);
  });

  it("ne prend pour numéro qu'un `Qn` en début de ligne, `Q1` ne valant pas `Q10`", () => {
    const sentAnswers = sentAnswersOf([agent("620", fixture("series-2.assistant.txt")), human("625", fixture("answers-2.human.txt"))]);

    expect(sentAnswers.map(([number]) => number)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(sentAnswers[5]).toEqual([14, expect.stringMatching(/^ah bah sur Q10, je proposais/)]);
    expect(sentAnswers[1]![1]).toMatch(/^ok sinon je me demande/);
  });

  it.each([
    ["`Q4 : oui.`", "Q4 : oui."],
    ["`Q4 oui`", "Q4 oui"],
    ["`Q4: oui.`", "Q4: oui."],
    ["`**Q4 :** oui`", "**Q4 :** oui"],
    ["`**Q4 :**` puis la réponse à la ligne", "**Q4 :**\noui"],
    ["`**Q4**` puis la réponse à la ligne", "**Q4**\noui."],
    ["`> **Q4**` puis la réponse citée", "> **Q4**\n> oui."],
  ])("lit la forme %s", (_, line) => {
    const sentAnswers = sentAnswersOf([agent("1", fixture("series-1.assistant.txt")), human("2", line)]);

    expect(sentAnswers).toEqual([[4, expect.stringMatching(/^oui\.?$/)]]);
  });

  it("ne prend pas pour numéro une puce `* Qn` dans le texte d'une réponse", () => {
    const sentAnswers = sentAnswersOf([
      agent("1", fixture("series-1.assistant.txt")),
      human("2", "> **Q1**\n\nvoilà :\n* Q3 me gêne aussi\n> **Q2**\n\nok"),
    ]);

    expect(sentAnswers).toEqual([
      [1, "voilà :\n* Q3 me gêne aussi"],
      [2, "ok"],
    ]);
  });

  it("garde les réponses des séries précédentes, dans l'ordre des questions", () => {
    const sentAnswers = sentAnswersOf([
      agent("816", fixture("series-3.assistant.txt")),
      human("821", fixture("answers-3.human.txt")),
      agent("927", fixture("series-4.assistant.txt")),
      human("932", fixture("answers-4.human.txt")),
    ]);

    // series-4 repose Q19, restée sans réponse dans series-3 : la réponse vaut pour les deux.
    expect(sentAnswers).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "ok"],
      [19, "ok"],
      [19, "ok"],
    ]);
  });

  it("relit comme les mêmes réponses le message composé par l'envoi", () => {
    const series = agent("816", fixture("series-3.assistant.txt"));
    const composed = readGrilling({
      messages: [series],
      metadata: stored({ "816": { Q17: { kind: "yes" }, Q18: { kind: "free", text: "en suspens" }, Q19: { kind: "free", text: "Plugin,\ntout court." } } }),
    }).currentSeries!.answerMessage!;

    expect(sentAnswersOf([series, human("821", composed)])).toEqual([
      [17, "oui"],
      [18, "en suspens"],
      [19, "Plugin, tout court."],
    ]);
  });

});

describe("questions à venir et passées", () => {
  const series3 = agent("816", fixture("series-3.assistant.txt"));
  const numbers = (view: GrillingView) => view.past.map((q) => q.number);

  it("range parmi les passées, la plus récente d'abord, les questions des séries qui ne sont plus en cours", () => {
    const view = readGrilling({
      messages: [series3, human("821", "Q17 : oui\nQ18 : non\nQ19 : oui"), agent("900", "❓ **Q20** - **Suite** : Laquelle ?\n➡️ La première.")],
    });

    expect(numbers(view)).toEqual([19, 18, 17]);
    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([20]);
  });

  it("garde en cours, et non parmi les passées, une question de la série en cours déjà répondue depuis le composer", () => {
    const view = readGrilling({ messages: [series3, human("817", "Q18 : non")] });

    expect(numbers(view)).toEqual([]);
  });

  it("range parmi les passées, sans réponse, la question qu'une série dépassée a laissée, et lui trouve encore une réponse", () => {
    const messages = [series3, human("817", "Q17 : oui\nQ18 : non"), agent("900", "❓ **Q20** - **Suite** : Laquelle ?\n➡️ La première.")];

    expect(readGrilling({ messages }).past[0]).toMatchObject({ number: 19, sentAnswer: null });
    expect(readGrilling({ messages: [...messages, human("901", "Q19 : garde-les")] }).past[0]).toMatchObject({
      number: 19,
      sentAnswer: { text: "garde-les" },
    });
  });
});

describe("réponse passée", () => {
  const choices = "\n\nA. Dans la bannière\n\nB. Dans l'**onglet**";
  /** Ce que montre la réponse `sent` à une question de ce corps et de cette recommandation. */
  const shown = (sent: string, recommendation: string, body = "") => {
    const { past } = readGrilling({
      messages: [agent("1", `❓ **Q1** - **Titre** : Le corps.${body}\n\n➡️ ${recommendation}`), human("2", `Q1 : ${sent}`)],
    });
    return past[0]!.sentAnswer!.selfContained;
  };

  it.each([
    ["oui", "Oui : un fichier par surface", "Oui · un fichier par surface"],
    ["Oui.", "**Oui**, on les garde", "Oui · on les garde"],
    ["oui", "Oui pour le moment", "Oui pour le moment"],
    ["oui", "**Oui** pour le moment", "**Oui** pour le moment"],
    ["oui", "oui, pour le moment", "oui, pour le moment"],
    ["oui", "Un fichier par surface", "Oui · Un fichier par surface"],
    ["**oui**", "Oui", "Oui"],
  ])("suit « %s » de la recommandation acceptée « %s »", (sent, recommendation, expected) => {
    expect(shown(sent, recommendation)).toBe(expected);
  });

  it.each([
    ["B", "B · Dans l'**onglet**"],
    ["(b),", "B · Dans l'**onglet**"],
    ["**A)**", "A · Dans la bannière"],
  ])("suit l'étiquette « %s » du texte de son choix", (sent, expected) => {
    expect(shown(sent, "A. Le panneau reste libre.", choices)).toBe(expected);
  });

  it("suit « oui » du choix recommandé, ou de la recommandation qui n'en désigne aucun", () => {
    expect(shown("oui", "B. On y lit mieux.", choices)).toBe("Oui · B. Dans l'**onglet**");
    expect(shown("oui", "Les deux se valent.", choices)).toBe("Oui · Les deux se valent.");
  });

  it.each(["oui, mais plus tard", "A, mais sans clavier", "C", "non"])("laisse telle quelle la réponse « %s »", (sent) => {
    expect(shown(sent, "A. Le panneau reste libre.", choices)).toBe(sent);
  });

  it("laisse telle quelle une étiquette que la question n'a pas, faute de choix", () => {
    expect(shown("A", "Oui.")).toBe("A");
  });
});

describe("décisions", () => {
  const q = (number: number, title = `Titre ${number}`) => `❓ **Q${number}** - **${title}** : Le corps.\n➡️ Oui : la recommandation.`;
  const series = (id: string, ...questions: string[]) => agent(id, questions.join("\n\n---\n\n"));
  const decision = (subject: string, questions: number[], status = "discussed") => ({ subject, text: `Texte de ${subject}`, status, questions });
  const read = (messages: ThreadMessage[], decisions: unknown[]) =>
    readGrilling({ messages, stateFileContent: JSON.stringify({ version: 1, decisions }) });

  it("viennent du fichier d'état, statut compris, chacune avec ses questions dans l'ordre et leur réponse envoyée", () => {
    const messages = [series("1", q(1), q(2)), human("2", "Q1 : oui\nQ2 : non"), series("3", q(3), q(4)), human("4", "Q3 : plus tard")];
    const view = read(messages, [decision("Le fichier", [4, 1, 3])]);

    expect(view.decisions).toMatchObject([{ subject: "Le fichier", text: "Texte de Le fichier", status: "discussed" }]);
    expect(view.decisions[0]!.questions.map(({ number, sentAnswer }) => [number, sentAnswer?.selfContained])).toEqual([
      [1, "Oui · la recommandation."],
      [3, "plus tard"],
      [4, undefined],
    ]);
  });

  it("distinguent une réponse pas encore envoyée d'une question sans réponse", () => {
    const { decisions } = readGrilling({
      messages: [series("1", q(1), q(2))],
      metadata: stored({ "1": { Q1: { kind: "yes" } } }),
      stateFileContent: JSON.stringify({ version: 1, decisions: [decision("Le fichier", [1, 2])] }),
    });

    expect(decisions[0]!.questions).toMatchObject([
      { number: 1, sentAnswer: null, hasUnsentAnswer: true },
      { number: 2, sentAnswer: null, hasUnsentAnswer: false },
    ]);
  });

  it("se rangent de la question la plus récente à la plus ancienne, les abandonnées après les autres", () => {
    const messages = [series("1", q(1), q(2), q(3), q(4))];
    const { decisions } = read(messages, [
      decision("Abandonnée", [4], "abandoned"),
      decision("Ancienne", [1], "settled"),
      decision("Remise en discussion", [1, 3]),
      decision("Récente", [2], "settled"),
    ]);

    expect(decisions.map(({ subject }) => subject)).toEqual(["Remise en discussion", "Récente", "Ancienne", "Abandonnée"]);
  });

  it("se montrent sans leurs questions quand aucune n'est encore posée", () => {
    expect(read([series("1", q(1))], [decision("Le fichier", [2])]).decisions).toMatchObject([{ subject: "Le fichier", questions: [] }]);
  });

  it("se trouvent depuis chacune de leurs questions passées, dans l'ordre de la vue", () => {
    const messages = [series("1", q(1), q(2), q(3)), human("2", "Q1 : oui\nQ2 : oui\nQ3 : oui")];
    const { past } = read(messages, [decision("Un", [1]), decision("Deux", [1, 2])]);

    expect(past.map(({ number, decisionSubjects }) => [number, decisionSubjects])).toEqual([
      [3, []],
      [2, ["Deux"]],
      [1, ["Deux", "Un"]],
    ]);
  });

  it("mènent à la dernière question d'un numéro qui sert deux fois dans un ancien thread, et elle seule y mène", () => {
    const messages = [series("1", q(1, "Avant")), human("2", "Q1 : oui"), series("3", q(1, "Après")), human("4", "Q1 : non")];
    const { decisions, past } = read(messages, [decision("Le fichier", [1])]);

    expect(decisions[0]!.questions.map(({ title }) => title)).toEqual(["Après"]);
    expect(past.map(({ title, decisionSubjects }) => [title, decisionSubjects])).toEqual([
      ["Après", ["Le fichier"]],
      ["Avant", []],
    ]);
  });
});

describe("ligne du grilling", () => {
  const q = (number: number) => `❓ **Q${number}** - **Titre ${number}** : Le corps.\n➡️ Oui.`;
  const series = (id: string, ...numbers: number[]) => agent(id, numbers.map(q).join("\n\n---\n\n"));
  const decisions = ["settled", "settled", "abandoned"].map((status, index) => ({ subject: `D${index}`, text: "Texte.", status, questions: [1] }));
  const finishedAfter = (number: number | null) => JSON.stringify({ version: 1, decisions, finishedAfter: number });
  const lineOf = (messages: ThreadMessage[], stateFileContent?: string, metadata: unknown = {}) =>
    readGrilling({ messages, stateFileContent, metadata }).grillingLine;
  /** Les métadonnées une fois l'agent arrêté : la note de la fin s'y ajoute, s'il y en a une. */
  const stopped = (messages: ThreadMessage[], stateFileContent: string, metadata: Record<string, unknown> = {}) => ({
    ...metadata,
    ...finishedPatch({ messages, stateFileContent, metadata })?.set,
  });
  const answered = [human("1", "/grilling"), series("2", 1, 2), human("3", "Q1 : oui\nQ2 : non")];

  it("n'existe pas avant la première série, même si le fichier d'état dit le grilling fini", () => {
    expect(lineOf([human("1", "Bonjour"), agent("2", "Bonjour.")], finishedAfter(1))).toBeNull();
  });

  it("dit pendant une série en cours combien de ses questions ont une réponse, envoyée ou non", () => {
    const messages = [series("2", 1, 2, 3), human("3", "Q1 : oui")];

    expect(lineOf(messages, undefined, stored({ "2": { Q2: { kind: "yes" } } }))).toMatchObject({
      kind: "currentSeries",
      series: { seriesId: "2", answeredCount: 2, questions: [{ number: 1 }, { number: 2 }, { number: 3 }] },
    });
  });

  it("dit ensuite combien de réponses la dernière série a reçues", () => {
    expect(lineOf([...answered, series("4", 3), human("5", "Q3 : oui")])).toEqual({ kind: "answersSent", sentCount: 1 });
    expect(lineOf(answered, finishedAfter(null))).toEqual({ kind: "answersSent", sentCount: 2 });
  });

  it("dit à la fin du grilling combien de décisions sont réglées", () => {
    expect(lineOf(answered, finishedAfter(2))).toEqual({ kind: "finished", settledCount: 2 });
  });

  it("dit le grilling terminé quand l'humain l'arrête sans répondre à la série", () => {
    const messages = [series("2", 1, 2), human("3", "On arrête là.")];

    expect(lineOf(messages, finishedAfter(2))).toMatchObject({ kind: "finished" });
  });

  it("ne tient compte d'une fin que si elle désigne la dernière question posée", () => {
    expect(lineOf(answered, finishedAfter(1))).toMatchObject({ kind: "answersSent" });
    expect(lineOf([...answered, series("4", 3)], finishedAfter(2))).toMatchObject({ kind: "currentSeries" });
  });

  it("disparaît au message suivant de l'humain, et une réécriture du fichier d'état ne la fait pas revenir", () => {
    const metadata = stopped(answered, finishedAfter(2));
    const said = [...answered, agent("4", "Nous avons fait le tour.")];
    expect(lineOf(said, finishedAfter(2), metadata)).toMatchObject({ kind: "finished" });

    const resumed = [...said, human("5", "Merci !"), agent("6", "De rien.")];
    expect(lineOf(resumed, finishedAfter(2), metadata)).toBeNull();
    expect(lineOf(resumed, finishedAfter(2), stopped(resumed, finishedAfter(2), metadata))).toBeNull();
  });

  it("revient avec une nouvelle série, puis à la fin suivante", () => {
    const metadata = stopped(answered, finishedAfter(2));
    const again = [...answered, human("5", "Je change d'avis."), series("6", 3)];
    expect(lineOf(again, finishedAfter(2), metadata)).toMatchObject({ kind: "currentSeries" });

    const finished = [...again, human("7", "Q3 : oui")];
    expect(lineOf(finished, finishedAfter(3), stopped(finished, finishedAfter(3), metadata))).toMatchObject({ kind: "finished" });
  });

  it("disparaît au premier message de l'humain dans un thread qu'un agent a lancé", () => {
    const messages = [series("2", 1)];
    const metadata = stopped(messages, finishedAfter(1));

    expect(lineOf(messages, finishedAfter(1), metadata)).toMatchObject({ kind: "finished" });
    expect(lineOf([...messages, human("3", "Merci !")], finishedAfter(1), metadata)).toBeNull();
  });

  it("ne note la fin qu'une fois, et seulement si elle vaut", () => {
    const note = finishedPatch({ messages: answered, stateFileContent: finishedAfter(2) });
    expect(note).not.toBeNull();

    expect(finishedPatch({ messages: [...answered, human("5", "Merci !")], stateFileContent: finishedAfter(2), metadata: note!.set })).toBeNull();
    expect(finishedPatch({ messages: answered, stateFileContent: finishedAfter(1) })).toBeNull();
    expect(finishedPatch({ messages: answered, stateFileContent: finishedAfter(null) })).toBeNull();
    expect(finishedPatch({ messages: [], stateFileContent: finishedAfter(2) })).toBeNull();
  });
});

describe("fichier d'état", () => {
  const series = agent("816", fixture("series-3.assistant.txt"));
  const stateFileContent = JSON.stringify({
    version: 1,
    pending: [{ title: "Le nom de l'onglet", waitsFor: "Q18" }],
    terms: [
      { name: "Série", definition: "Les questions posées en un message.", avoid: ["round"], status: "agreed" },
      { name: "Palier", definition: "Une étape du branchement.", status: "discussed" },
    ],
    adrs: [{ title: "Le plugin se branche par ses instructions", summary: "Sans outil ni changement du framework." }],
    // Un ancien fichier porte encore des sous-questions suggérées, que le lecteur ne connaît plus.
    suggestedSubQuestions: { Q18: ["Pourquoi un seul contexte ?"] },
  });
  /** Ce que la vue tire du fichier d'état. */
  const fromStateFile = ({ decisions, pending, terms, adrs }: GrillingView) => ({ decisions, pending, terms, adrs });

  it("donne les questions à venir, les termes et les ADR d'un ancien fichier", () => {
    const view = readGrilling({ messages: [series], stateFileContent });

    expect(fromStateFile(view)).toEqual({
      decisions: [],
      pending: [{ title: "Le nom de l'onglet", waitsFor: "Q18" }],
      terms: [
        { name: "Série", definition: "Les questions posées en un message.", avoid: ["round"], status: "agreed" },
        { name: "Palier", definition: "Une étape du branchement.", avoid: [], status: "discussed" },
      ],
      adrs: [{ title: "Le plugin se branche par ses instructions", summary: "Sans outil ni changement du framework." }],
    });
  });

  it("lit un fichier qui peut omettre ses champs vides et en ajouter d'inconnus", () => {
    const view = readGrilling({
      messages: [series],
      stateFileContent: JSON.stringify({ version: 1, adrs: [{ title: "A", summary: "B", status: "proposée" }], notes: "…" }),
    });

    expect(fromStateFile(view)).toEqual({ decisions: [], pending: [], terms: [], adrs: [{ title: "A", summary: "B" }] });
  });

  it.each([9, null])("lit un fichier qui dit après quelle question le grilling est fini : %s", (finishedAfter) => {
    const adrs = [{ title: "A", summary: "B" }];

    expect(readGrilling({ messages: [series], stateFileContent: JSON.stringify({ version: 1, adrs, finishedAfter }) }).adrs).toEqual(adrs);
  });

  it.each([
    ["absent", undefined],
    ["vide", null],
    ["qui n'est pas du JSON", "{ version: 1,"],
    ["d'une version inconnue", JSON.stringify({ version: 2, pending: [{ title: "T", waitsFor: "Q1" }] })],
    ["sans version", JSON.stringify({ pending: [{ title: "T", waitsFor: "Q1" }] })],
    ["de forme invalide", JSON.stringify({ version: 1, pending: "Q1" })],
  ])("traite comme absent un fichier %s", (_, file) => {
    const view = readGrilling({ messages: [series], stateFileContent: file });

    expect(fromStateFile(view)).toEqual({ decisions: [], pending: [], terms: [], adrs: [] });
  });

  it("décrit son schéma en JSON Schema, la version seule requise", () => {
    const schema = JSON.parse(stateFileSchemaText);

    expect(schema.properties.version).toMatchObject({ const: 1 });
    expect(Object.keys(schema.properties)).toEqual(["version", "decisions", "pending", "terms", "adrs", "finishedAfter"]);
    expect(schema.required).toEqual(["version"]);
  });
});
