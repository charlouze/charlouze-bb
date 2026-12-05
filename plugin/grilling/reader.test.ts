import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readGrilling, withUnsentAnswer, type ThreadMessage } from "./reader";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

// thr_ghjixak8c6 : une série Q1–Q4, puis, dans le même tour, une série Q5 seule.
const ghj1 = fixture("series-thr_ghjixak8c6-1.assistant.txt");
const ghj2 = fixture("series-thr_ghjixak8c6-2.assistant.txt");

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text });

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

    expect(view).toEqual({ series: [], currentSeries: null });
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

    expect(view).toEqual({ series: [], currentSeries: null });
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
      unsentAnswers: { "10": { Q2: { kind: "yes" } } },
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
      unsentAnswers: { "10": { Q1: { kind: "yes" }, Q3: { kind: "yes" } } },
    });

    const questions = view.currentSeries!.questions;
    expect(questions).toHaveLength(4);
    expect(questions[2]).toMatchObject({ seriesId: "20", unsentAnswer: null });
    expect(questions[2]!.body).toMatch(/^Le plugin « GitHub » du marketplace/);
    expect(questions[0]!.unsentAnswer).toEqual({ kind: "yes" });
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
      unsentAnswers: { "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin, tout court." } } },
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
      unsentAnswers: { "816": { Q18: { kind: "free", text: "  non :\n\nun seul contexte  \n" } } },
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
  ])("ignore %s", (_, unsentAnswers) => {
    const view = readGrilling({ messages: thread, unsentAnswers });

    expect(view.currentSeries?.answeredCount).toBe(0);
    expect(view.currentSeries?.questions.every((q) => q.unsentAnswer === null)).toBe(true);
  });

  it("garde les réponses valides à côté d'une réponse invalide", () => {
    const view = readGrilling({
      messages: thread,
      unsentAnswers: { "816": { Q17: { kind: "yes" }, Q18: { kind: "maybe" } } },
    });

    expect(view.currentSeries?.answerMessage).toBe("Q17 : oui\nQ18 : en suspens\nQ19 : en suspens");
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
  /** Le message que l'humain envoie après avoir ouvert la discussion de `number` dans la bannière. */
  const discussing = (id: string, number: number, text: string) => {
    const question = readGrilling({ messages: [series] }).currentSeries!.questions.find((q) => q.number === number)!;
    return human(id, `${question.discussionPrefix}${text}`);
  };
  const discussionOf = (messages: ThreadMessage[], number: number) =>
    readGrilling({ messages }).currentSeries?.questions.find((q) => q.number === number)?.discussion;

  it("pré-remplit le composer de « Sur Qn, pas encore une réponse : »", () => {
    const view = readGrilling({ messages: [series] });

    expect(view.currentSeries?.questions.map((q) => q.discussionPrefix)).toEqual([
      "Sur Q17, pas encore une réponse : ",
      "Sur Q18, pas encore une réponse : ",
      "Sur Q19, pas encore une réponse : ",
    ]);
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
      human("817", "pourquoi un seul contexte ?"),
      agent("818", "Parce que le plugin n'a qu'une frontière."),
      agent("819", "Et le framework reste à part."),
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
      human("817", "pourquoi ?"),
      agent("818", "Parce que."),
      human("821", "d'accord, mais encore ?"),
      agent("822", "Rien de plus."),
    ]);
    expect(discussionOf(messages, 17)).toEqual([human("819", "et ici ?"), agent("820", "Pareil.")]);
  });

  it("n'y rattache pas les messages de l'agent qui précèdent la discussion", () => {
    const messages = [series, agent("817", "Une précision."), discussing("818", 19, "lequel ?"), agent("819", "Celui-ci.")];

    expect(discussionOf(messages, 19)).toEqual([human("818", "lequel ?"), agent("819", "Celui-ci.")]);
  });

  it("prend fin au premier message de l'humain qui n'est pas un message de discussion", () => {
    const view = readGrilling({
      messages: [series, discussing("817", 18, "pourquoi ?"), agent("818", "Parce que."), human("819", "Q18 : oui")],
    });

    expect(view.currentSeries).toBeNull();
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
    expect(discussionOf(messages, 19)).toEqual([human("817", "et Flux ?")]);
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
    expect(discussionOf(messages, 5)).toEqual([human("73", "pourquoi ?"), agent("74", "Parce que.")]);
    expect(discussionOf(messages, 1)).toEqual([human("75", "et ici ?")]);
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
    expect(discussionOf(messages, 5)).toEqual([human("72", "pourquoi ?")]);
  });

  it("ne ferme pas la série sur un « Sur Qn » dont Qn est absente de la série, sans le rattacher à aucune question", () => {
    const view = readGrilling({
      messages: [series, human("817", "Sur Q4, pas encore une réponse : pourquoi ?"), agent("818", "Parce que.")],
      unsentAnswers: { "816": { Q17: { kind: "yes" } } },
    });

    expect(view.currentSeries?.seriesIds).toEqual(["816"]);
    expect(view.currentSeries?.questions[0]?.unsentAnswer).toEqual({ kind: "yes" });
    expect(view.currentSeries?.questions.every((q) => q.discussion.length === 0)).toBe(true);
  });

  it("lit comme un message de réponse un message dont le préfixe n'ouvre pas le message", () => {
    const view = readGrilling({
      messages: [series, human("817", "Q17 : oui. Sur Q18, pas encore une réponse : pourquoi ?")],
    });

    expect(view.currentSeries).toBeNull();
  });
});
