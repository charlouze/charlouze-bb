import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readGrilling, stateFileSchemaText, withUnsentAnswer, type ThreadMessage } from "./reader";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text });

describe("découpage des séries", () => {
  it("découpe une vraie série, préambule et texte final compris", () => {
    const view = readGrilling({ messages: [agent("333", fixture("series-1.assistant.txt"))] });

    expect(view.currentSeries?.id).toBe("333");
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

    expect(view).toEqual({ series: [], currentSeries: null, tab: [] });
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

    expect(view).toEqual({ series: [], currentSeries: null, tab: [] });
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

    expect(view.currentSeries?.id).toBe("333");
  });

  it("ne lit pas le dernier message de l'agent tant que l'agent travaille : il peut être en cours d'écriture", () => {
    const view = readGrilling({
      messages: [
        agent("333", fixture("series-1.assistant.txt")),
        human("338", fixture("answers-1.human.txt")),
        agent("620", fixture("series-2.assistant.txt")),
      ],
      agentWorking: true,
    });

    expect(view.series.map((s) => s.id)).toEqual(["333"]);
    expect(view.currentSeries).toBeNull();
  });

  it("garde la série en cours pendant que l'agent écrit un autre message", () => {
    const view = readGrilling({
      messages: [agent("333", fixture("series-1.assistant.txt")), agent("334", fixture("series-2.assistant.txt"))],
      agentWorking: true,
    });

    expect(view.currentSeries?.id).toBe("333");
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

    expect(view.currentSeries?.id).toBe("816");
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

  it("laisse une série qui suit la discussion devenir la série en cours", () => {
    const view = readGrilling({
      messages: [series, discussing("817", 19, "et Flux ?"), agent("927", fixture("series-4.assistant.txt"))],
    });

    expect(view.series.map((s) => s.id)).toEqual(["816", "927"]);
    expect(view.currentSeries?.id).toBe("927");
    expect(view.currentSeries?.questions.every((q) => q.discussion.length === 0)).toBe(true);
  });

  it("n'y rattache la réponse de l'agent qu'une fois qu'il a fini de l'écrire", () => {
    const messages = [series, discussing("817", 18, "pourquoi ?"), agent("818", "Parce que")];
    const view = readGrilling({ messages, agentWorking: true });

    expect(view.currentSeries?.questions.find((q) => q.number === 18)?.discussion).toEqual([human("817", "pourquoi ?")]);
  });

  it("ne ferme pas la série sur un « Sur Qn » dont Qn est absente de la série, sans le rattacher à aucune question", () => {
    const view = readGrilling({
      messages: [series, human("817", "Sur Q4, pas encore une réponse : pourquoi ?"), agent("818", "Parce que.")],
      unsentAnswers: { "816": { Q17: { kind: "yes" } } },
    });

    expect(view.currentSeries?.id).toBe("816");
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
      unsentAnswers: { "816": { Q17: { kind: "yes" }, Q19: { kind: "free", text: "Plugin,\ntout court." } } },
    }).currentSeries!.answerMessage;

    expect(settledOf([series, human("821", composed)])).toEqual([
      [17, "oui"],
      [19, "Plugin, tout court."],
    ]);
  });
});

describe("revenir sur une décision réglée", () => {
  const answered = [agent("816", fixture("series-3.assistant.txt")), human("821", fixture("answers-3.human.txt"))];
  const settledOf = (messages: ThreadMessage[]) =>
    readGrilling({ messages }).tab.flatMap((section) => (section.kind === "settled" ? section.decisions : []));

  it("pré-remplit le composer de « Je reviens sur Qn : »", () => {
    expect(settledOf(answered).map((d) => d.revisitPrefix)).toEqual(["Je reviens sur Q17 : ", "Je reviens sur Q18 : "]);
  });

  it("remplace la réponse par celle du message composé à partir du pré-remplissage", () => {
    const prefix = settledOf(answered)[1]!.revisitPrefix;

    const settled = settledOf([...answered, agent("822", "Noté."), human("823", `Un mot d'abord.\n${prefix}non, deux contextes`)]);

    expect(settled.map((d) => [d.number, d.answer])).toEqual([
      [17, expect.stringMatching(/^sinon simplement plugin/)],
      [18, "non, deux contextes"],
    ]);
  });

  it("retire de Réglé la décision sur laquelle on revient « en suspens »", () => {
    const settled = settledOf([...answered, human("823", "Je reviens sur Q18 : en suspens")]);

    expect(settled.map((d) => d.number)).toEqual([17]);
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

  it("ne remplace ni une décision réglée, ni une question d'un autre titre", () => {
    const view = readGrilling({
      messages: [
        agent("816", fixture("series-3.assistant.txt")),
        human("821", "Q19 : ok"),
        agent("927", retitled(fixture("series-4.assistant.txt"))),
        human("932", "Q19 : ok"),
        agent("1000", fixture("series-4.assistant.txt")),
      ],
    });

    expect(view.series.map((s) => s.questions.map((q) => q.number))).toEqual([[17, 18, 19], [19], [19]]);
  });
});

describe("sections de l'onglet", () => {
  it("n'a aucune section sans série", () => {
    expect(readGrilling({ messages: [human("1", "Bonjour")] }).tab).toEqual([]);
  });

  it("masque Réglé sans décision réglée et Série en cours sans réponse non envoyée", () => {
    const view = readGrilling({ messages: [agent("816", fixture("series-3.assistant.txt")), human("821", "Q17 : en suspens")] });

    expect(view.tab).toEqual([]);
  });

  it("montre dans Série en cours les seules questions qui ont une réponse non envoyée, après Réglé", () => {
    const view = readGrilling({
      messages: [
        agent("816", fixture("series-3.assistant.txt")),
        human("821", fixture("answers-3.human.txt")),
        agent("927", fixture("series-4.assistant.txt")),
      ],
      unsentAnswers: { "927": { Q19: { kind: "free", text: "Plugin" } } },
    });

    expect(view.tab.map((section) => section.kind)).toEqual(["settled", "currentSeries"]);
    const current = view.tab[1]!;
    expect(current.kind === "currentSeries" && current.questions.map((q) => [q.number, q.unsentAnswer])).toEqual([
      [19, { kind: "free", text: "Plugin" }],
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

  it("ajoute En attente, Termes et ADR, dans cet ordre, après les sections du transcript", () => {
    const view = readGrilling({ messages: [series], unsentAnswers: { "816": { Q17: { kind: "yes" } } }, stateFileContent });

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

    expect(view.tab).toEqual([{ kind: "adrs", adrs: [{ title: "A", summary: "B" }] }]);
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

    expect(view.tab).toEqual([]);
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

    expect(view.currentSeries?.id).toBe("816");
    expect(view.currentSeries?.questions[1]!.discussion).toEqual([
      human("817", "Pourquoi un seul contexte ?"),
      agent("818", "Parce que…"),
    ]);
  });

  it("ne propose plus une sous-question suggérée déjà partie dans la discussion de sa question", () => {
    const suggested = readGrilling({ messages: [series], stateFileContent }).currentSeries!.questions[1]!.suggestedSubQuestions[0]!;
    const view = readGrilling({ messages: [series, human("817", suggested.message), agent("818", "Parce que…")], stateFileContent });

    expect(view.currentSeries?.questions[1]!.suggestedSubQuestions).toEqual([]);
  });

  it("décrit son schéma en JSON Schema, la version seule requise", () => {
    const schema = JSON.parse(stateFileSchemaText);

    expect(schema.properties.version).toMatchObject({ const: 1 });
    expect(Object.keys(schema.properties)).toEqual(["version", "pending", "terms", "adrs", "suggestedSubQuestions"]);
    expect(schema.required).toEqual(["version"]);
  });
});
