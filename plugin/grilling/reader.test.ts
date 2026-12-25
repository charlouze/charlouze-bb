import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { discussionMessage, questionFor, readGrilling, revisitMessage, stateFileSchemaText, withUnsentAnswer, type GrillingView, type ThreadMessage } from "./reader";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

// thr_ghjixak8c6 : une série Q1–Q4, puis, dans le même tour, une série Q5 seule.
const ghj1 = fixture("series-thr_ghjixak8c6-1.assistant.txt");
const ghj2 = fixture("series-thr_ghjixak8c6-2.assistant.txt");

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text });
/** Une entrée « message » de la discussion d'une question. */
const said = {
  human: (id: string, text: string) => ({ kind: "message", ...human(id, text) }),
  agent: (id: string, text: string) => ({ kind: "message", ...agent(id, text) }),
};

describe("découpage des séries", () => {
  it("découpe une vraie série, préambule et texte final compris", () => {
    const view = readGrilling({ messages: [agent("333", fixture("series-1.assistant.txt"))] });

    expect(view.currentSeries?.seriesIds).toEqual(["333"]);
    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => q.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(questions[0]).toMatchObject({
      number: 1,
      title: "Ordre par rapport à #12",
      recommendation:
        "Oui. On grille maintenant et on rédige la spec après celle de #12. Ce qui touche la base est noté ici comme hypothèse, à vérifier quand on écrira la spec.",
    });
    expect(questions[0]!.body).toMatch(/^#13 reprend « le plugin.*\(plugin, panneau\)\.$/);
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
    expect(questions[3]!.body).toMatch(/^\*\(sans réponse\)\* chat de l'élément ouvert ;/);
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
    expect(questions[0]!.body).toMatch(/^\(à préciser\) je lis \*\*seulement/);
    expect(questions[0]!.recommendation).toBe("Oui aux deux : le remplissage seul, et le thread sélectionné seul.");
    expect(questions[1]!.body).toMatch(/^\(à préciser, toujours ouverte\) tu as accepté/);
    expect(questions[3]!.recommendation).toBe("On la reprend");
  });

  it("accepte un titre sans deux-points, le corps commençant à la ligne suivante", () => {
    const view = readGrilling({ messages: [agent("1", fixture("series-thr_kpb73z8jdp.assistant.txt"))] });

    const questions = view.currentSeries!.questions;
    expect(questions.map((q) => q.title)).toEqual(["Qui pilote le débogueur ?", "Quels programmes déboguer ?", "Lancer ou rejoindre ?"]);
    expect(questions[0]!.body).toMatch(/^- \(a\) \*\*L'agent seul\*\*/);
    expect(questions[0]!.body).toMatch(/C'est la question qui décide de presque tout le reste\.$/);
    expect(questions[0]!.recommendation).toBe("(a), l'agent seul.");
    expect(questions[2]!.recommendation).toBe("(a), l'agent lance.");
  });

  it("accepte un tiret demi-cadratin ou cadratin entre le numéro et le titre", () => {
    const text = fixture("series-thr_kpb73z8jdp.assistant.txt").replace("**Q1** -", "**Q1** –").replace("**Q2** -", "**Q2** —");

    const view = readGrilling({ messages: [agent("1", text)] });

    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3]);
  });

  it("laisse en texte brut un message sans question", () => {
    const view = readGrilling({ messages: [agent("966", fixture("final-no-series.assistant.txt"))] });

    expect(view).toEqual({ series: [], currentSeries: null, tab: [], agentWorking: false });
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
  ])("laisse tout le message en texte brut quand une question est incomplète : %s", (_, damage) => {
    const text = damage(fixture("series-1.assistant.txt"));
    expect(text).not.toBe(fixture("series-1.assistant.txt"));

    const view = readGrilling({ messages: [agent("333", text)] });

    expect(view).toEqual({ series: [], currentSeries: null, tab: [], agentWorking: false });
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
    expect(tracking!.bodyBeforeChoices).toBe(tracking!.body);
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
      readGrilling({ messages: [series], metadata: { "816": answers } }).currentSeries!;

    it("part par son étiquette, et le message envoyé est relu comme les mêmes réponses", () => {
      const { answerMessage } = currentOf({
        Q1: { kind: "choice", label: "B" },
        Q2: { kind: "free", text: "A, mais\nsans clavier" },
        Q3: { kind: "yes" },
      });

      expect(answerMessage).toBe("Q1 : B\nQ2 : A, mais sans clavier\nQ3 : oui");
      const tab = readGrilling({ messages: [series, human("817", answerMessage)] }).tab;
      expect(tab).toMatchObject([
        { kind: "settled", decisions: [{ number: 1, answer: "B" }, { number: 2, answer: "A, mais sans clavier" }, { number: 3, answer: "oui" }] },
      ]);
    });

    it("n'est pas lu quand la question n'a pas ce choix, ni « Oui » quand elle a des choix", () => {
      const { questions } = currentOf({ Q1: { kind: "choice", label: "D" }, Q2: { kind: "yes" }, Q3: { kind: "choice", label: "A" } });

      expect(questions.map((q) => q.unsentAnswer)).toEqual([null, null, null]);
    });
  });
});

describe("série en cours", () => {
  it("prend fin au premier message de l'humain qui suit la série", () => {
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

    expect(view.currentSeries?.seriesIds).toEqual(["333"]);
  });

  it("réunit les séries qui se suivent sans message de l'humain entre elles", () => {
    const view = readGrilling({
      messages: [
        human("1", "On va ajouter une fonctionnalité pour voir les ticket github /mattpocock-skills:grill-with-docs"),
        agent("10", ghj1),
        agent("20", ghj2),
      ],
      metadata: { "10": { Q2: { kind: "yes" } } },
    });

    expect(view.series.map((s) => s.id)).toEqual(["10", "20"]);
    const current = view.currentSeries!;
    expect(current.questions.map((q) => [q.number, q.seriesId])).toEqual([
      [1, "10"],
      [2, "10"],
      [3, "10"],
      [4, "10"],
      [5, "20"],
    ]);
    expect(current.questions[4]!.title).toBe("Construire ou installer");
    expect(current.seriesIds).toEqual(["10", "20"]);
    expect(current.answerMessage).toBe("Q1 : en suspens\nQ2 : oui\nQ3 : en suspens\nQ4 : en suspens\nQ5 : en suspens");
  });

  it.each([
    ["le même numéro", (text: string) => text.replace("**Q5** - **Construire ou installer**", "**Q3** - **Construire ou installer**")],
    ["le même titre", (text: string) => text.replace("**Construire ou installer**", "**Terme : Ticket ou Issue**")],
  ])("remplace à sa place, sans sa réponse, la question d'une série précédente qui a %s", (_, repose) => {
    const reposed = repose(ghj2);
    expect(reposed).not.toBe(ghj2);

    const view = readGrilling({
      messages: [agent("10", ghj1), agent("20", reposed)],
      metadata: { "10": { Q1: { kind: "yes" }, Q3: { kind: "yes" } } },
    });

    const questions = view.currentSeries!.questions;
    expect(questions).toHaveLength(4);
    expect(questions[2]).toMatchObject({ seriesId: "20", unsentAnswer: null });
    expect(questions[2]!.body).toMatch(/^Le plugin « GitHub » du marketplace/);
    expect(questions[0]!.unsentAnswer).toEqual({ kind: "yes" });
  });

  describe("question reposée à l'identique ou reformulée", () => {
    // Q3 de thr_ghjixak8c6, reposée seule dans une série suivante.
    const q3Start = ghj1.indexOf("❓ **Q3**");
    const q3 = ghj1.slice(q3Start, ghj1.indexOf("\n---", q3Start));
    const reposedQ3 = (repose: (text: string) => string, metadata: unknown = { "10": { Q3: { kind: "yes" } } }) =>
      readGrilling({ messages: [agent("10", ghj1), agent("20", repose(q3))], metadata }).currentSeries!.questions[2]!;

    it("garde la réponse non envoyée d'une question reposée à l'identique", () => {
      expect(reposedQ3((text) => text)).toMatchObject({ seriesId: "20", unsentAnswer: { kind: "yes" } });
    });

    it.each([
      ["le titre", (text: string) => text.replace("Terme : Ticket ou Issue", "Terme : Ticket")],
      ["le corps", (text: string) => text.replace("Tu dis « ticket »", "Tu dis souvent « ticket »")],
      ["la recommandation", (text: string) => text.replace("➡️ Oui : on dit", "➡️ Non : on dit")],
    ])("perd la réponse non envoyée d'une question reposée dont change %s", (_, reformulate) => {
      expect(reformulate(q3)).not.toBe(q3);

      expect(reposedQ3(reformulate).unsentAnswer).toBeNull();
    });

    it("préfère à la réponse de la question remplacée celle donnée sous la série de la question reposée", () => {
      const unsent = { "10": { Q3: { kind: "yes" } }, "20": { Q3: { kind: "free", text: "Issue" } } };

      expect(reposedQ3((text) => text, unsent).unsentAnswer).toEqual({ kind: "free", text: "Issue" });
    });
  });

  it("remplace d'un coup les deux questions dont une question reposée prend le titre de l'une et le numéro de l'autre", () => {
    const reposed = ghj2.replace(
      "**Q5** - **Construire ou installer**",
      "**Q2** - **Nature du produit**",
    );

    const view = readGrilling({ messages: [agent("10", ghj1), agent("20", reposed)] });

    expect(view.currentSeries?.questions.map((q) => [q.number, q.seriesId])).toEqual([
      [2, "20"],
      [3, "10"],
      [4, "10"],
    ]);
  });

  it("ne remplace pas une question par une autre du même message", () => {
    const text = ghj1.replace("**Q4**", "**Q3**");

    const view = readGrilling({ messages: [agent("10", text)] });

    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3, 3]);
  });

  it("ne réunit pas une série avec celles qui précèdent un message de l'humain", () => {
    const view = readGrilling({
      messages: [
        agent("10", ghj1),
        human("15", "Q1 : oui"),
        agent("20", ghj2),
      ],
    });

    expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([5]);
    expect(view.currentSeries?.seriesIds).toEqual(["20"]);
  });

  it("reste en cours après un message de l'humain qui ne répond à aucune de ses questions, avec ses réponses non envoyées", () => {
    const view = readGrilling({
      messages: [agent("816", fixture("series-3.assistant.txt")), human("817", "Fais-moi un résumé, avec Q4 en tête.")],
      metadata: { "816": { Q17: { kind: "yes" } } },
    });

    expect(view.currentSeries?.seriesIds).toEqual(["816"]);
    expect(view.currentSeries?.questions[0]?.unsentAnswer).toEqual({ kind: "yes" });
  });

  it("prend fin sur une ligne `Qn` tapée à la main", () => {
    const view = readGrilling({
      messages: [agent("816", fixture("series-3.assistant.txt")), human("817", "Un mot d'abord.\nQ18 : non")],
    });

    expect(view.currentSeries).toBeNull();
  });

  it("réunit à la série en cours une série posée après un message de l'humain qui n'y répond pas", () => {
    const view = readGrilling({
      messages: [agent("10", ghj1), human("15", "Fais-moi un résumé."), agent("16", "Voici le résumé."), agent("20", ghj2)],
    });

    expect(view.currentSeries?.seriesIds).toEqual(["10", "20"]);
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

  it("rattache les réponses non envoyées aux questions de la série en cours et compose le message", () => {
    const view = readGrilling({
      messages: thread,
      metadata: { "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin, tout court." } } },
    });

    const current = view.currentSeries!;
    expect(current.questions.map((q) => [q.number, q.unsentAnswer])).toEqual([
      [17, { kind: "yes" }],
      [18, null],
      [19, { kind: "free", text: "Plugin, tout court." }],
    ]);
    expect(current.answeredCount).toBe(2);
    expect(current.answerMessage).toBe("Q17 : oui\nQ18 : en suspens\nQ19 : Plugin, tout court.");
  });

  it("compose sans réponse une série toute en suspens", () => {
    const view = readGrilling({ messages: thread });

    expect(view.currentSeries).toMatchObject({
      answeredCount: 0,
      answerMessage: "Q17 : en suspens\nQ18 : en suspens\nQ19 : en suspens",
    });
  });

  it("écrit une réponse libre de plusieurs lignes sur la ligne de sa question", () => {
    const view = readGrilling({
      messages: thread,
      metadata: { "816": { Q18: { kind: "free", text: "  non :\n\nun seul contexte  \n" } } },
    });

    expect(view.currentSeries?.answerMessage).toBe("Q17 : en suspens\nQ18 : non : un seul contexte\nQ19 : en suspens");
  });

  it.each([
    ["une autre série", { "333": { Q17: { kind: "yes" } } }],
    ["une question absente de la série", { "816": { Q4: { kind: "yes" } } }],
    ["une clé qui n'est pas un numéro", { "816": { "17": { kind: "yes" } } }],
    ["une réponse d'un genre inconnu", { "816": { Q17: { kind: "maybe" } } }],
    ["une réponse libre vide", { "816": { Q17: { kind: "free", text: "  " } } }],
    ["une réponse libre sans texte", { "816": { Q17: { kind: "free" } } }],
    ["des réponses qui ne sont pas un objet", { "816": ["oui"] }],
    ["des métadonnées qui ne sont pas un objet", "oui"],
    ["des métadonnées absentes", null],
  ])("ignore %s", (_, metadata) => {
    const view = readGrilling({ messages: thread, metadata });

    expect(view.currentSeries?.answeredCount).toBe(0);
    expect(view.currentSeries?.questions.every((q) => q.unsentAnswer === null)).toBe(true);
  });

  it("garde les réponses valides à côté d'une réponse invalide", () => {
    const view = readGrilling({
      messages: thread,
      metadata: { "816": { Q17: { kind: "yes" }, Q18: { kind: "maybe" } } },
    });

    expect(view.currentSeries?.answerMessage).toBe("Q17 : oui\nQ18 : en suspens\nQ19 : en suspens");
  });
});

describe("navigation et envoi depuis l'écran d'une question", () => {
  const thread = [agent("816", fixture("series-3.assistant.txt"))];
  const openedByAnswer = (answers: Record<string, unknown>) =>
    readGrilling({ messages: thread, metadata: { "816": answers } }).currentSeries!.questions.map((q) => [
      q.number,
      q.openedByAnswer,
    ]);

  it("ouvre après une réponse la première question sans réponse qui la suit", () => {
    expect(openedByAnswer({ Q18: { kind: "yes" } })).toEqual([
      [17, 19],
      [18, 19],
      [19, 19],
    ]);
  });

  it("reste sur la question répondue quand aucune question sans réponse ne la suit, même si une la précède", () => {
    expect(openedByAnswer({ Q19: { kind: "yes" } })).toEqual([
      [17, 18],
      [18, 18],
      [19, 19],
    ]);
  });

  const openedFromBanner = (answers: Record<string, unknown>) =>
    readGrilling({ messages: thread, metadata: { "816": answers } }).currentSeries!.openedFromBanner;

  it("ouvre depuis la bannière la première question sans réponse", () => {
    expect(openedFromBanner({})).toBe(17);
    expect(openedFromBanner({ Q17: { kind: "yes" }, Q19: { kind: "yes" } })).toBe(18);
  });

  it("ouvre depuis la bannière la première question quand toutes ont une réponse", () => {
    expect(openedFromBanner({ Q17: { kind: "yes" }, Q18: { kind: "yes" }, Q19: { kind: "yes" } })).toBe(17);
  });

  it("ne permet pas d'envoyer une série sans réponse", () => {
    expect(readGrilling({ messages: thread }).currentSeries?.canSend).toBe(false);
  });

  it("permet d'envoyer dès qu'une question a une réponse", () => {
    expect(readGrilling({ messages: thread, metadata: { "816": { Q18: { kind: "yes" } } } }).currentSeries?.canSend).toBe(
      true,
    );
  });
});

describe("enregistrer une réponse non envoyée", () => {
  it("ajoute la réponse à celles de la série, sans toucher aux autres séries", () => {
    const stored = { "816": { Q17: { kind: "yes" } }, "333": { Q1: { kind: "yes" } } };

    expect(withUnsentAnswer(stored, "816", 19, { kind: "free", text: "Plugin" })).toEqual({
      "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin" } },
    });
  });

  it("remplace la réponse déjà donnée à la question", () => {
    expect(withUnsentAnswer({ "816": { Q17: { kind: "yes" } } }, "816", 17, { kind: "free", text: "non" })).toEqual({
      "816": { Q17: { kind: "free", text: "non" } },
    });
  });

  it("laisse tomber les réponses stockées invalides", () => {
    expect(withUnsentAnswer({ "816": { Q17: { kind: "maybe" }, Q18: { kind: "yes" } } }, "816", 19, { kind: "yes" })).toEqual({
      "816": { Q18: { kind: "yes" }, Q19: { kind: "yes" } },
    });
  });

  it.each([
    ["des métadonnées absentes", null],
    ["des métadonnées qui ne sont pas un objet", "oui"],
    ["des réponses de la série qui ne sont pas un objet", { "816": ["oui"] }],
  ])("repart de zéro sur %s", (_, stored) => {
    expect(withUnsentAnswer(stored, "816", 17, { kind: "yes" })).toEqual({ "816": { Q17: { kind: "yes" } } });
  });
});

describe("discussion d'une question", () => {
  const series = agent("816", fixture("series-3.assistant.txt"));
  /** Le message que l'humain envoie depuis le champ de discussion de `number`, dans l'écran de la question. */
  const discussing = (id: string, number: number, text: string) => human(id, discussionMessage(number, text));
  const discussionOf = (messages: ThreadMessage[], number: number) =>
    readGrilling({ messages }).currentSeries?.questions.find((q) => q.number === number)?.discussion;

  it("compose le message « Sur Qn, pas encore une réponse : » suivi du texte du champ", () => {
    expect(discussionMessage(18, "pourquoi un seul contexte ?")).toBe("Sur Q18, pas encore une réponse : pourquoi un seul contexte ?");
  });

  it("relit le message composé comme un message de discussion de sa question, avec le texte du champ", () => {
    expect(discussionOf([series, discussing("817", 18, "pourquoi un seul contexte ?")], 18)).toEqual([
      said.human("817", "pourquoi un seul contexte ?"),
    ]);
  });

  describe("« L'agent répond… »", () => {
    const replying = (messages: ThreadMessage[], agentWorking: boolean) =>
      readGrilling({ messages, agentWorking }).currentSeries?.questions.map((q) => [q.number, q.agentReplying]);

    it("est vrai pour la question dont la discussion finit sur un message de l'humain pendant que l'agent travaille", () => {
      expect(replying([series, discussing("817", 18, "pourquoi ?")], true)).toEqual([
        [17, false],
        [18, true],
        [19, false],
      ]);
    });

    it("est faux une fois que l'agent ne travaille plus", () => {
      expect(replying([series, discussing("817", 18, "pourquoi ?")], false)).toEqual([
        [17, false],
        [18, false],
        [19, false],
      ]);
    });

    it("est faux quand le dernier message de la discussion vient de l'agent", () => {
      expect(replying([series, discussing("817", 18, "pourquoi ?"), agent("818", "Parce que.")], true)).toEqual([
        [17, false],
        [18, false],
        [19, false],
      ]);
    });

    it("est faux sans discussion, même quand l'agent travaille", () => {
      expect(replying([series], true)).toEqual([
        [17, false],
        [18, false],
        [19, false],
      ]);
    });
  });

  it("ne met pas fin à la série en cours", () => {
    const view = readGrilling({
      messages: [series, discussing("817", 18, "pourquoi un seul contexte ?"), agent("818", "Parce que…")],
    });

    expect(view.currentSeries?.seriesIds).toEqual(["816"]);
  });

  it("rattache à la question discutée les messages de l'agent qui suivent, dans l'ordre", () => {
    const messages = [
      series,
      discussing("817", 18, "pourquoi un seul contexte ?"),
      agent("818", "Parce que le plugin n'a qu'une frontière."),
      agent("819", "Et le framework reste à part."),
    ];

    expect(discussionOf(messages, 18)).toEqual([
      said.human("817", "pourquoi un seul contexte ?"),
      said.agent("818", "Parce que le plugin n'a qu'une frontière."),
      said.agent("819", "Et le framework reste à part."),
    ]);
    expect(discussionOf(messages, 17)).toEqual([]);
  });

  it("garde la discussion de chaque question quand l'humain en discute plusieurs", () => {
    const messages = [
      series,
      discussing("817", 18, "pourquoi ?"),
      agent("818", "Parce que."),
      discussing("819", 17, "et ici ?"),
      agent("820", "Pareil."),
      discussing("821", 18, "d'accord, mais encore ?"),
      agent("822", "Rien de plus."),
    ];

    expect(discussionOf(messages, 18)).toEqual([
      said.human("817", "pourquoi ?"),
      said.agent("818", "Parce que."),
      said.human("821", "d'accord, mais encore ?"),
      said.agent("822", "Rien de plus."),
    ]);
    expect(discussionOf(messages, 17)).toEqual([said.human("819", "et ici ?"), said.agent("820", "Pareil.")]);
  });

  it("n'y rattache pas les messages de l'agent qui précèdent la discussion", () => {
    const messages = [series, agent("817", "Une précision."), discussing("818", 19, "lequel ?"), agent("819", "Celui-ci.")];

    expect(discussionOf(messages, 19)).toEqual([said.human("818", "lequel ?"), said.agent("819", "Celui-ci.")]);
  });

  it("prend fin au premier message de l'humain qui n'est pas un message de discussion", () => {
    const view = readGrilling({
      messages: [series, discussing("817", 18, "pourquoi ?"), agent("818", "Parce que."), human("819", "Q18 : oui")],
    });

    expect(view.currentSeries).toBeNull();
  });

  it("prend fin, sans fermer la série, sur un message de l'humain qui ne répond à aucune question", () => {
    const messages = [
      series,
      discussing("817", 18, "pourquoi ?"),
      agent("818", "Parce que."),
      human("819", "Fais-moi un résumé."),
      agent("820", "Voici le résumé."),
    ];

    expect(readGrilling({ messages }).currentSeries?.seriesIds).toEqual(["816"]);
    expect(discussionOf(messages, 18)).toEqual([said.human("817", "pourquoi ?"), said.agent("818", "Parce que.")]);
  });

  it("repart de zéro avec une nouvelle série", () => {
    const messages = [
      agent("333", fixture("series-1.assistant.txt")),
      human("334", "Sur Q1, pas encore une réponse : pourquoi ?"),
      agent("335", "Parce que."),
      human("338", fixture("answers-1.human.txt")),
      agent("620", fixture("series-2.assistant.txt")),
    ];

    expect(readGrilling({ messages }).currentSeries?.questions.every((q) => q.discussion.length === 0)).toBe(true);
  });

  it("réunit à la série en cours une série qui suit la discussion, la question reposée gardant sa discussion", () => {
    // series-4 repose Q19 après sa discussion : elle remplace Q19, à sa place, sans fermer la série.
    const messages = [series, discussing("817", 19, "et Flux ?"), agent("927", fixture("series-4.assistant.txt"))];
    const view = readGrilling({ messages });

    expect(view.series.map((s) => s.id)).toEqual(["816", "927"]);
    expect(view.currentSeries?.seriesIds).toEqual(["816", "927"]);
    expect(view.currentSeries?.questions.map((q) => [q.number, q.seriesId])).toEqual([
      [17, "816"],
      [18, "816"],
      [19, "927"],
    ]);
    expect(discussionOf(messages, 19)).toEqual([
      said.human("817", "et Flux ?"),
      expect.objectContaining({
        kind: "askingAgain",
        id: "927",
        author: "agent",
        number: 19,
        replaced: expect.objectContaining({ title: "Les termes du glossaire de Flux" }),
      }),
    ]);
  });

  it("cherche la question discutée dans toute la série en cours, séries réunies comprises", () => {
    // thr_ghjixak8c6 : Q5 vient de la seconde série réunie, Q1 de la première.
    const messages = [
      agent("71", ghj1),
      agent("72", ghj2),
      human("73", "Sur Q5, pas encore une réponse : pourquoi ?"),
      agent("74", "Parce que."),
      human("75", "Sur Q1, pas encore une réponse : et ici ?"),
    ];

    expect(readGrilling({ messages }).currentSeries?.seriesIds).toEqual(["71", "72"]);
    expect(discussionOf(messages, 5)).toEqual([said.human("73", "pourquoi ?"), said.agent("74", "Parce que.")]);
    expect(discussionOf(messages, 1)).toEqual([said.human("75", "et ici ?")]);
  });

  it("donne à la question reposée sous un autre numéro, par son titre, la discussion de celle qu'elle remplace", () => {
    // Q5 reprend le titre de Q3 : elle la remplace, et un « Sur Q3 » ne trouve plus de question.
    const reposed = ghj2.replace("**Construire ou installer**", "**Terme : Ticket ou Issue**");
    const messages = [
      agent("71", ghj1),
      human("72", "Sur Q3, pas encore une réponse : pourquoi ?"),
      agent("73", reposed),
      human("74", "Sur Q3, pas encore une réponse : et encore ?"),
      agent("75", "Q3 n'est plus."),
    ];

    expect(readGrilling({ messages }).currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 5, 4]);
    expect(discussionOf(messages, 5)).toEqual([
      said.human("72", "pourquoi ?"),
      expect.objectContaining({ kind: "askingAgain", id: "73", number: 5, replaced: expect.objectContaining({ title: "Terme : Ticket ou Issue" }) }),
    ]);
  });

  it("ne ferme pas la série sur un « Sur Qn » dont Qn est absente de la série, sans le rattacher à aucune question", () => {
    const view = readGrilling({
      messages: [series, human("817", "Sur Q4, pas encore une réponse : pourquoi ?"), agent("818", "Parce que.")],
      metadata: { "816": { Q17: { kind: "yes" } } },
    });

    expect(view.currentSeries?.seriesIds).toEqual(["816"]);
    expect(view.currentSeries?.questions[0]?.unsentAnswer).toEqual({ kind: "yes" });
    expect(view.currentSeries?.questions.every((q) => q.discussion.length === 0)).toBe(true);
  });

  describe("série qui repose la question discutée", () => {
    // thr_tnzi8hzx62 : deux discussions de Q1, chacune suivie d'un message qui la repose avec du texte autour, puis d'un résumé.
    const tnzi = agent("11", fixture("series-thr_tnzi8hzx62.assistant.txt"));
    const reposed1 = fixture("series-thr_tnzi8hzx62-reposee-1.assistant.txt");
    const reposed2 = fixture("series-thr_tnzi8hzx62-reposee-2.assistant.txt");
    const versionOf = (messages: ThreadMessage[], number: number) => {
      const { title, body, recommendation } = readGrilling({ messages }).currentSeries!.questions.find((q) => q.number === number)!;
      return { title, body, recommendation };
    };
    const textBefore = (text: string) => text.slice(0, text.indexOf("❓")).trim();
    const tnziThread = [
      tnzi,
      discussing("49", 1, "j'ai du mal à me décider sur ce point"),
      agent("57", "Je garde ma recommandation."),
      discussing("71", 1, "je me servirais du panel aussi pour la navigation"),
      agent("79", reposed1),
      agent("90", "Ta proposition m'a convaincu, et Q1 est reposée dans ce sens."),
      discussing("95", 1, "titre + recommandation sans le corps, c'est inutile !"),
      agent("103", reposed2),
      agent("117", "Tu m'as convaincu : sans le corps, la bannière ne permet pas de répondre."),
    ];

    it("entre dans la discussion avec son texte autour, la version qu'elle remplace et la sienne, suivie du résumé, chaque fois", () => {
      expect(discussionOf(tnziThread, 1)).toEqual([
        said.human("49", "j'ai du mal à me décider sur ce point"),
        said.agent("57", "Je garde ma recommandation."),
        said.human("71", "je me servirais du panel aussi pour la navigation"),
        {
          kind: "askingAgain",
          id: "79",
          author: "agent",
          textBefore: textBefore(reposed1),
          number: 1,
          replaced: versionOf([tnzi], 1),
          askedAgain: versionOf(tnziThread.slice(0, 5), 1),
          textAfter: "",
        },
        said.agent("90", "Ta proposition m'a convaincu, et Q1 est reposée dans ce sens."),
        said.human("95", "titre + recommandation sans le corps, c'est inutile !"),
        {
          kind: "askingAgain",
          id: "103",
          author: "agent",
          textBefore: textBefore(reposed2),
          number: 1,
          replaced: versionOf(tnziThread.slice(0, 5), 1),
          askedAgain: versionOf(tnziThread, 1),
          textAfter: "",
        },
        said.agent("117", "Tu m'as convaincu : sans le corps, la bannière ne permet pas de répondre."),
      ]);
      expect(readGrilling({ messages: tnziThread }).currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3, 4, 5]);
    });

    it("trouve, par chaque version qu'elle remplace, la question qui la repose en dernier", () => {
      const current = readGrilling({ messages: tnziThread }).currentSeries!;
      for (const seriesId of ["11", "79", "103"]) {
        expect(questionFor(current, { seriesId, number: 1 })).toBe(current.questions[0]);
      }
      expect(current.questions[0]?.seriesId).toBe("103");
      expect(questionFor(current, { seriesId: "11", number: 9 })).toBeUndefined();
    });

    it("garde son texte après la dernière recommandation", () => {
      const messages = [...tnziThread.slice(0, 4), agent("79", `${reposed1}\n\nQ2 à Q5 n'ont pas changé.`)];

      expect(discussionOf(messages, 1)?.at(-1)).toMatchObject({ kind: "askingAgain", textAfter: "Q2 à Q5 n'ont pas changé." });
    });

    it("ne garde pas dans son texte après la dernière recommandation le --- qui l'en sépare", () => {
      const messages = [...tnziThread.slice(0, 4), agent("79", `${reposed1}\n\n---\n\nQ2 à Q5 n'ont pas changé.`)];

      expect(discussionOf(messages, 1)?.at(-1)).toMatchObject({ kind: "askingAgain", textAfter: "Q2 à Q5 n'ont pas changé." });
    });

    it("donne des textes avant et après vides à un message qui ne contient que la question reposée", () => {
      const messages = [...tnziThread.slice(0, 4), agent("79", reposed1.slice(reposed1.indexOf("❓")))];

      expect(discussionOf(messages, 1)?.at(-1)).toMatchObject({ kind: "askingAgain", textBefore: "", textAfter: "" });
    });

    it("laisse rejoindre la série en cours, sans discussion, une question nouvelle de la même série", () => {
      const added = `${reposed1}\n\n---\n\n❓ **Q6** - **Place de l'envoi** : où va « Envoyer la série » ?\n\n➡️ Aux deux endroits.\n\nVoilà.`;
      const messages = [...tnziThread.slice(0, 4), agent("79", added), agent("80", "Une précision.")];
      const view = readGrilling({ messages });

      expect(view.currentSeries?.questions.map((q) => q.number)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(view.currentSeries?.questions.find((q) => q.number === 6)?.discussion).toEqual([]);
      expect(discussionOf(messages, 1)?.slice(-2)).toEqual([
        expect.objectContaining({ kind: "askingAgain", id: "79", number: 1, textAfter: "Voilà." }),
        said.agent("80", "Une précision."),
      ]);
    });

    it("clôt la discussion quand la série ne repose pas la question discutée", () => {
      const other = "❓ **Q6** - **Place de l'envoi** : où va « Envoyer la série » ?\n\n➡️ Aux deux endroits.";
      const messages = [...tnziThread.slice(0, 4), agent("79", other), agent("80", "Une précision.")];

      expect(discussionOf(messages, 1)).toEqual([
        said.human("49", "j'ai du mal à me décider sur ce point"),
        said.agent("57", "Je garde ma recommandation."),
        said.human("71", "je me servirais du panel aussi pour la navigation"),
      ]);
      expect(discussionOf(messages, 6)).toEqual([]);
    });

    it("fait disparaître « L'agent répond… » dès que la question est reposée", () => {
      const view = readGrilling({ messages: tnziThread.slice(0, 5), agentWorking: true });

      expect(view.currentSeries?.questions[0]?.agentReplying).toBe(false);
    });
  });

  it("lit comme un message de réponse un message dont le préfixe n'ouvre pas le message", () => {
    const view = readGrilling({
      messages: [series, human("817", "Q17 : oui. Sur Q18, pas encore une réponse : pourquoi ?")],
    });

    expect(view.currentSeries).toBeNull();
  });
});

describe("décisions réglées", () => {
  /** Les décisions réglées de l'onglet : numéro et réponse, dans l'ordre. */
  const settledOf = (messages: ThreadMessage[]) =>
    readGrilling({ messages }).tab.flatMap((section) =>
      section.kind === "settled" ? section.decisions.map((d) => [d.number, d.answer]) : [],
    );

  it("lit les réponses citées, `> **Qn**` puis le texte aux lignes suivantes", () => {
    const settled = settledOf([agent("333", fixture("series-1.assistant.txt")), human("338", fixture("answers-1.human.txt"))]);

    expect(settled.map(([number]) => number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(settled[1]).toEqual([2, "c'est pas un seul context ce plugin ?"]);
    expect(settled[0]![1]).toMatch(/^on récupère ici .* rien à ajouter dans le framework !$/);
    expect(settled[7]).toEqual([8, "ok"]);
  });

  it("lit les réponses citées sous un titre, `> **Qn** - **titre**`", () => {
    const settled = settledOf([
      agent("1", fixture("series-thr_p4ft46x3vf.assistant.txt")),
      human("2", fixture("answers-thr_p4ft46x3vf.human.txt")),
    ]);

    expect(settled.map(([number]) => number)).toEqual([1, 2, 3, 4, 5]);
    expect(settled[3]).toEqual([4, "yes"]);
    expect(settled[4]).toEqual([5, "pour le moment ouais !"]);
  });

  it("lit une réponse de plusieurs phrases jusqu'au numéro suivant", () => {
    const settled = settledOf([
      agent("1", fixture("series-thr_gye3guj85e.assistant.txt")),
      human("2", fixture("answers-thr_gye3guj85e.human.txt")),
    ]);

    expect(settled.map(([number]) => number)).toEqual([1, 2, 3]);
    expect(settled[1]![1]).toMatch(/^dans le déroulé, .* vers un point d'attention différent$/);
  });

  it("ne prend pour numéro qu'un `Qn` en début de ligne, `Q1` ne valant pas `Q10`", () => {
    const settled = settledOf([agent("620", fixture("series-2.assistant.txt")), human("625", fixture("answers-2.human.txt"))]);

    expect(settled.map(([number]) => number)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(settled[5]).toEqual([14, expect.stringMatching(/^ah bah sur Q10, je proposais/)]);
    expect(settled[1]![1]).toMatch(/^ok sinon je me demande/);
  });

  it.each([
    ["`Q4 : oui.`", "Q4 : oui."],
    ["`Q4 oui`", "Q4 oui"],
    ["`Q4: oui.`", "Q4: oui."],
    ["`**Q4**` puis la réponse à la ligne", "**Q4**\noui."],
    ["`> **Q4**` puis la réponse citée", "> **Q4**\n> oui."],
  ])("lit la forme %s", (_, line) => {
    const settled = settledOf([agent("1", fixture("series-1.assistant.txt")), human("2", line)]);

    expect(settled).toEqual([[4, expect.stringMatching(/^oui\.?$/)]]);
  });

  it("ne prend pas pour numéro une puce `* Qn` dans le texte d'une réponse", () => {
    const settled = settledOf([
      agent("1", fixture("series-1.assistant.txt")),
      human("2", "> **Q1**\n\nvoilà :\n* Q3 me gêne aussi\n> **Q2**\n\nok"),
    ]);

    expect(settled).toEqual([
      [1, "voilà :\n* Q3 me gêne aussi"],
      [2, "ok"],
    ]);
  });

  it("laisse hors de Réglé une question sans ligne ou « en suspens », quelle que soit la casse", () => {
    const settled = settledOf([
      agent("816", fixture("series-3.assistant.txt")),
      human("821", "Q17 : En suspens, j'y réfléchis\nQ18 : ok"),
    ]);

    expect(settled).toEqual([[18, "ok"]]);
  });

  it("garde les décisions réglées des séries précédentes, dans l'ordre", () => {
    const settled = settledOf([
      agent("816", fixture("series-3.assistant.txt")),
      human("821", fixture("answers-3.human.txt")),
      agent("927", fixture("series-4.assistant.txt")),
      human("932", fixture("answers-4.human.txt")),
    ]);

    expect(settled).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "ok"],
      [19, "ok"],
    ]);
  });

  it("ne lit pas de réponse dans un message de discussion, ni dans un message de l'agent", () => {
    const series = agent("816", fixture("series-3.assistant.txt"));
    const settled = settledOf([
      series,
      human("817", "Sur Q18, pas encore une réponse : \nQ18 : oui ?"),
      agent("818", "Q18 : oui, je pense."),
      human("819", "Q17 : oui"),
    ]);

    expect(settled).toEqual([[17, "oui"]]);
  });

  it("ne lit pas de réponse dans un message de discussion d'une question absente de la série", () => {
    const settled = settledOf([
      agent("816", fixture("series-3.assistant.txt")),
      human("817", "Sur Q4, pas encore une réponse : \nQ18 : oui ?"),
      human("819", "Q17 : oui"),
    ]);

    expect(settled).toEqual([[17, "oui"]]);
  });

  it("ne lit que le message de réponse de la série, pas les messages suivants", () => {
    const settled = settledOf([agent("816", fixture("series-3.assistant.txt")), human("821", "Q17 : oui"), human("822", "Q18 : oui")]);

    expect(settled).toEqual([[17, "oui"]]);
  });

  it("relit en réponses le message composé par « Envoyer la série »", () => {
    const series = agent("816", fixture("series-3.assistant.txt"));
    const composed = readGrilling({
      messages: [series],
      metadata: { "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin,\ntout court." } } },
    }).currentSeries!.answerMessage;

    expect(settledOf([series, human("821", composed)])).toEqual([
      [17, "oui"],
      [19, "Plugin, tout court."],
    ]);
  });

  it("règle les questions de toutes les séries réunies dans la série en cours, chacune sous sa série", () => {
    // thr_ghjixak8c6 : Q1–Q4 puis Q5, réunies ; le message de réponse les règle ensemble.
    const decisions = readGrilling({ messages: [agent("10", ghj1), agent("20", ghj2), human("30", "Q1 : oui\nQ5 : non")] })
      .tab.flatMap((section) => (section.kind === "settled" ? section.decisions : []));

    expect(decisions.map((d) => [d.seriesId, d.number, d.answer])).toEqual([
      ["10", 1, "oui"],
      ["20", 5, "non"],
    ]);
  });

  it("ne règle que la question qui en remplace une dans la série en cours", () => {
    // Q5 reprend le titre de Q3 et la remplace, à sa place : « Q3 » ne règle plus rien.
    const reposed = ghj2.replace("**Construire ou installer**", "**Terme : Ticket ou Issue**");
    const settled = settledOf([agent("10", ghj1), agent("20", reposed), human("30", "Q3 : oui\nQ5 : Issue")]);

    expect(settled).toEqual([[5, "Issue"]]);
  });
});

describe("revenir sur une décision réglée", () => {
  const answered = [agent("816", fixture("series-3.assistant.txt")), human("821", fixture("answers-3.human.txt"))];
  const settledOf = (messages: ThreadMessage[]) =>
    readGrilling({ messages }).tab.flatMap((section) => (section.kind === "settled" ? section.decisions : []));

  it("compose le message « Je reviens sur Qn : » suivi du texte du champ", () => {
    expect(revisitMessage(18, "non, deux contextes")).toBe("Je reviens sur Q18 : non, deux contextes");
  });

  it("remplace la réponse par celle du message composé", () => {
    const { number } = settledOf(answered)[1]!;

    const settled = settledOf([...answered, agent("822", "Noté."), human("823", `Un mot d'abord.\n${revisitMessage(number, "non, deux contextes")}`)]);

    expect(settled.map((d) => [d.number, d.answer])).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "non, deux contextes"],
    ]);
  });

  it("retire de Réglé la décision sur laquelle on revient « en suspens »", () => {
    const settled = settledOf([...answered, human("823", "Je reviens sur Q18 : en suspens")]);

    expect(settled.map((d) => d.number)).toEqual([17]);
  });

  it("remplace la réponse sans fermer la série en cours, avec un message fait de la seule ligne « Je reviens sur Qn »", () => {
    const messages = [...answered, agent("927", fixture("series-4.assistant.txt")), human("930", "Je reviens sur Q18 : non")];
    const view = readGrilling({ messages, metadata: { "927": { Q19: { kind: "yes" } } } });

    expect(view.currentSeries?.seriesIds).toEqual(["927"]);
    expect(view.currentSeries?.questions[0]?.unsentAnswer).toEqual({ kind: "yes" });
    expect(settledOf(messages).map((d) => [d.number, d.answer])).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "non"],
    ]);
  });

  // series-4 ne pose que Q19 : la discussion de Q4 vise une question absente de la série en cours.
  it.each([
    ["présente dans", "Sur Q19, pas encore une réponse : pourquoi ?"],
    ["absente de", "Sur Q4, pas encore une réponse : pourquoi ?"],
  ])("remplace la réponse par une ligne d'un message de discussion d'une question %s la série en cours", (_, opening) => {
    const messages = [...answered, agent("927", fixture("series-4.assistant.txt")), human("930", `${opening}\nJe reviens sur Q18 : non`)];

    expect(readGrilling({ messages }).currentSeries).not.toBeNull();
    expect(settledOf(messages).map((d) => [d.number, d.answer])).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "non"],
    ]);
  });

  it.each([
    ["une question sans décision réglée", "Je reviens sur Q19 : oui"],
    ["une ligne sans réponse", "Je reviens sur Q18 :"],
    ["une mention en milieu de ligne", "Bon, je reviens sur Q18 : non"],
  ])("ignore %s", (_, text) => {
    expect(settledOf([...answered, human("823", text)])).toEqual(settledOf(answered));
  });
});

describe("question reposée", () => {
  const retitled = (text: string) => text.replace("Les termes du glossaire de Plugin", "Les termes du glossaire de Flux");

  it("remplace une question sans décision réglée qui porte le même titre", () => {
    const view = readGrilling({
      messages: [
        agent("816", fixture("series-3.assistant.txt")),
        human("821", fixture("answers-3.human.txt")),
        agent("927", retitled(fixture("series-4.assistant.txt"))),
      ],
    });

    expect(view.series.map((s) => [s.id, s.questions.map((q) => q.number)])).toEqual([
      ["816", [17, 18]],
      ["927", [19]],
    ]);
  });

  it("ne remplace pas une question d'un autre titre", () => {
    const view = readGrilling({
      messages: [
        agent("816", fixture("series-3.assistant.txt")),
        human("821", "Q19 : ok"),
        agent("927", retitled(fixture("series-4.assistant.txt"))),
        human("932", "Q19 : ok"),
        agent("1000", fixture("series-4.assistant.txt")),
      ],
    });

    expect(view.series.map((s) => s.questions.map((q) => q.number))).toEqual([[17, 18], [19], [19]]);
  });

  // thr_kpb73z8jdp, tel quel (series-thr_kpb73z8jdp.assistant.txt en est une version abrégée) : « Je ne comprend pas »
  // à Q3, que l'agent repose sous le même titre avec Q4.
  const kpb = [
    agent("1", fixture("series-thr_kpb73z8jdp-1.assistant.txt")),
    human("2", "Q1 : oui\nQ2 : oui\nQ3 : Je ne comprend pas"),
    agent("3", fixture("series-thr_kpb73z8jdp-2.assistant.txt")),
  ];
  const settledOf = (messages: ThreadMessage[]) =>
    readGrilling({ messages }).tab.flatMap((s) => (s.kind === "settled" ? s.decisions : []));

  it("remplace une décision réglée que l'agent repose sous le même titre, et la retire de Réglé", () => {
    const view = readGrilling({ messages: kpb });

    expect(view.series.map((s) => [s.id, s.questions.map((q) => q.number)])).toEqual([
      ["1", [1, 2]],
      ["3", [3, 4]],
    ]);
    expect(settledOf(kpb).map((d) => [d.seriesId, d.number, d.answer])).toEqual([
      ["1", 1, "oui"],
      ["1", 2, "oui"],
    ]);
  });

  it("ne garde dans Réglé qu'une décision par question une fois la question reposée répondue", () => {
    const settled = settledOf([...kpb, human("4", "Q3 : oui\nQ4 : oui")]);

    expect(settled.map((d) => [d.seriesId, d.number, d.answer])).toEqual([
      ["1", 1, "oui"],
      ["1", 2, "oui"],
      ["3", 3, "oui"],
      ["3", 4, "oui"],
    ]);
  });
});

describe("sections de l'onglet", () => {
  it("n'a aucune section sans série", () => {
    expect(readGrilling({ messages: [human("1", "Bonjour")] }).tab).toEqual([]);
  });

  it("masque Réglé sans décision réglée et Série en cours sans série en cours", () => {
    const view = readGrilling({ messages: [agent("816", fixture("series-3.assistant.txt")), human("821", "Q17 : en suspens")] });

    expect(view.tab).toEqual([]);
  });

  it("montre Série en cours après Réglé, avec la réponse non envoyée", () => {
    const view = readGrilling({
      messages: [
        agent("816", fixture("series-3.assistant.txt")),
        human("821", fixture("answers-3.human.txt")),
        agent("927", fixture("series-4.assistant.txt")),
      ],
      metadata: { "927": { Q19: { kind: "free", text: "Plugin" } } },
    });

    expect(view.tab.map((section) => section.kind)).toEqual(["settled", "currentSeries"]);
    const current = view.tab[1]!;
    expect(current.kind === "currentSeries" && current.questions.map((q) => [q.number, q.unsentAnswer])).toEqual([
      [19, { kind: "free", text: "Plugin" }],
    ]);
  });

  it("montre dans Série en cours toutes les questions de la série en cours, celles sans réponse comprises", () => {
    const view = readGrilling({
      messages: [agent("816", fixture("series-3.assistant.txt"))],
      metadata: { "816": { Q18: { kind: "yes" } } },
    });

    expect(view.tab.map((section) => section.kind)).toEqual(["currentSeries"]);
    const current = view.tab[0]!;
    expect(current.kind === "currentSeries" && current.questions.map((q) => [q.number, q.unsentAnswer])).toEqual([
      [17, null],
      [18, { kind: "yes" }],
      [19, null],
    ]);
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
    suggestedSubQuestions: { Q18: ["Pourquoi un seul contexte ?"], Q99: ["Hors série"] },
  });
  /** Les sections de l'onglet tirées du fichier d'état, sans Série en cours, qui accompagne toujours `series`. */
  const stateFileSections = (view: GrillingView) =>
    view.tab.filter((section) => ["pending", "terms", "adrs"].includes(section.kind));

  it("ajoute En attente, Termes et ADR, dans cet ordre, après les sections du transcript", () => {
    const view = readGrilling({ messages: [series], metadata: { "816": { Q17: { kind: "yes" } } }, stateFileContent });

    expect(view.tab).toEqual([
      expect.objectContaining({ kind: "currentSeries" }),
      { kind: "pending", questions: [{ title: "Le nom de l'onglet", waitsFor: "Q18" }] },
      {
        kind: "terms",
        terms: [
          { name: "Série", definition: "Les questions posées en un message.", avoid: ["round"], status: "agreed" },
          { name: "Palier", definition: "Une étape du branchement.", avoid: [], status: "discussed" },
        ],
      },
      {
        kind: "adrs",
        adrs: [{ title: "Le plugin se branche par ses instructions", summary: "Sans outil ni changement du framework." }],
      },
    ]);
  });

  it("masque les sections vides du fichier, qui peut omettre ses champs vides et en ajouter d'inconnus", () => {
    const view = readGrilling({
      messages: [series],
      stateFileContent: JSON.stringify({ version: 1, adrs: [{ title: "A", summary: "B", status: "proposée" }], notes: "…" }),
    });

    expect(stateFileSections(view)).toEqual([{ kind: "adrs", adrs: [{ title: "A", summary: "B" }] }]);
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

    expect(stateFileSections(view)).toEqual([]);
    expect(view.currentSeries?.questions.every((q) => q.suggestedSubQuestions.length === 0)).toBe(true);
  });

  it("rattache les sous-questions suggérées à leur question de la série en cours, et ignore les autres", () => {
    const view = readGrilling({ messages: [series], stateFileContent });

    expect(view.currentSeries?.questions.map((q) => [q.number, q.suggestedSubQuestions])).toEqual([
      [17, []],
      [
        18,
        [{ text: "Pourquoi un seul contexte ?", message: "Sur Q18, pas encore une réponse : Pourquoi un seul contexte ?" }],
      ],
      [19, []],
    ]);
  });

  it("relit en message de discussion de sa question le message d'une sous-question suggérée", () => {
    const suggested = readGrilling({ messages: [series], stateFileContent }).currentSeries!.questions[1]!.suggestedSubQuestions[0]!;
    const view = readGrilling({ messages: [series, human("817", suggested.message), agent("818", "Parce que…")], stateFileContent });

    expect(view.currentSeries?.seriesIds).toEqual(["816"]);
    expect(view.currentSeries?.questions[1]!.discussion).toEqual([
      said.human("817", "Pourquoi un seul contexte ?"),
      said.agent("818", "Parce que…"),
    ]);
  });

  it("ne propose plus une sous-question suggérée déjà partie dans la discussion de sa question", () => {
    const suggested = readGrilling({ messages: [series], stateFileContent }).currentSeries!.questions[1]!.suggestedSubQuestions[0]!;
    const view = readGrilling({ messages: [series, human("817", suggested.message), agent("818", "Parce que…")], stateFileContent });

    expect(view.currentSeries?.questions[1]!.suggestedSubQuestions).toEqual([]);
  });

  it("donne ses sous-questions à une question d'une série réunie, et les filtre par sa discussion", () => {
    // thr_ghjixak8c6 : Q5 vient de la seconde série réunie dans la série en cours.
    const file = JSON.stringify({ version: 1, suggestedSubQuestions: { Q5: ["Et la CLI ?", "Et l'API ?"] } });
    const merged = [agent("10", ghj1), agent("20", ghj2)];
    const discussed = [...merged, human("30", "Sur Q5, pas encore une réponse : Et la CLI ?")];

    const q5 = (messages: ThreadMessage[]) =>
      readGrilling({ messages, stateFileContent: file }).currentSeries?.questions.find((q) => q.number === 5);
    expect(q5(merged)?.suggestedSubQuestions.map((s) => s.text)).toEqual(["Et la CLI ?", "Et l'API ?"]);
    expect(q5(discussed)?.suggestedSubQuestions.map((s) => s.text)).toEqual(["Et l'API ?"]);
  });

  it("filtre les sous-questions d'une question reposée sous un autre numéro par la discussion qu'elle garde", () => {
    // Q5 reprend le titre de Q3 et la remplace, avec sa discussion : la sous-question déjà partie n'est plus proposée.
    const file = JSON.stringify({ version: 1, suggestedSubQuestions: { Q5: ["Et GitLab ?", "Et Jira ?"] } });
    const reposed = ghj2.replace("**Construire ou installer**", "**Terme : Ticket ou Issue**");
    const messages = [agent("10", ghj1), human("11", "Sur Q3, pas encore une réponse : Et GitLab ?"), agent("20", reposed)];

    const q5 = readGrilling({ messages, stateFileContent: file }).currentSeries?.questions.find((q) => q.number === 5);
    expect(q5?.suggestedSubQuestions.map((s) => s.text)).toEqual(["Et Jira ?"]);
  });

  it("décrit son schéma en JSON Schema, la version seule requise", () => {
    const schema = JSON.parse(stateFileSchemaText);

    expect(schema.properties.version).toMatchObject({ const: 1 });
    expect(Object.keys(schema.properties)).toEqual(["version", "pending", "terms", "adrs", "suggestedSubQuestions"]);
    expect(schema.required).toEqual(["version"]);
  });
});
