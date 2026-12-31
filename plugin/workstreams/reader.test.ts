import { describe, expect, it } from "vitest";
import type { ArrivalPlace } from "../sitting";
import { readDashboard, readLaunch, summarizeThread, type DashboardProject, type DashboardThread, type PullRequest, type Step, type ThreadEntry, type Ticket } from "./reader";

const ticket = (number: number, facts: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/moi/projet/issues/${number}`,
  kind: null,
  labelStep: "development",
  setAside: false,
  parent: null,
  subTicketCount: 0,
  blockers: [],
  lastCommentByHuman: false,
  ...facts,
});
const pullRequest = (number: number, facts: Partial<PullRequest> = {}): PullRequest => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/moi/projet/pull/${number}`,
  draft: false,
  conflicting: false,
  ciFailing: false,
  closes: [],
  lastReview: null,
  discussion: null,
  ...facts,
});
const project = (tickets: Ticket[], pullRequests: PullRequest[] = [], facts: Partial<DashboardProject> = {}): DashboardProject => ({
  id: "proj_1",
  name: "projet",
  repositoryName: "moi/projet",
  lastReading: { kind: "read", tickets, pullRequests },
  readAt: 1000,
  failure: null,
  ...facts,
});

/** Les chantiers du dashboard, toutes étapes confondues, avec le nom de leur étape. */
const workstreams = (...projects: DashboardProject[]) => readDashboard(projects, []).steps.flatMap(({ name, workstreams }) => workstreams.map((workstream) => ({ step: name, ...workstream })));
/** `référence : étape · nom de l'étape`, pour chaque chantier. */
const summary = (...projects: DashboardProject[]) => workstreams(...projects).map(({ reference, step, stepName }) => `${reference} : ${step} · ${stepName}`);

/** Un message de l'humain, ou un appel d'outil de l'agent et sa sortie. */
const human = (text: string, at = 1): ThreadEntry => ({ kind: "humanMessage", text, at });
const shell = (command: string, output: string): ThreadEntry => ({ kind: "shellCommand", command, output });
/** Un thread de premier niveau du projet, arrêté, résumé d'après ce qui s'y est passé. */
const thread = (entries: ThreadEntry[], facts: Partial<DashboardThread> = {}): DashboardThread => ({
  id: "thr_1",
  projectId: "proj_1",
  parentId: null,
  archived: false,
  working: false,
  hasPendingInteraction: false,
  lastActiveAt: 1,
  summary: summarizeThread(entries),
  sittingExpectation: null,
  ...facts,
});
/** `référence : nom de l'étape`, pour chaque chantier du projet, avec ces threads. */
const stepNames = (project: DashboardProject, ...threads: DashboardThread[]) =>
  readDashboard([project], threads).steps.flatMap(({ workstreams }) => workstreams.map(({ reference, stepName }) => `${reference} : ${stepName}`));

/** Une discussion où l'humain a posté un commentaire resté sans réponse. */
const unanswered = { reviewThreads: [], messages: [{ by: "human" as const, answered: false }] };
const allAnswered = { reviewThreads: [{ resolved: false, lastMessageBy: "agent" as const }], messages: [{ by: "human" as const, answered: true }] };

describe("l'étape que dit le ticket", () => {
  it.each<[string, Partial<Ticket>, string]>([
    ["pas trié", { labelStep: "triage" }, "Tri · À trier"],
    ["où il manque une réponse de l'humain", { labelStep: "clarification" }, "Précision · À préciser"],
    ["où l'humain vient de répondre", { labelStep: "clarification", lastCommentByHuman: true }, "Tri · À trier"],
    ["qui demande l'humain", { labelStep: "framing" }, "Cadrage · À cadrer"],
    ["qui demande l'humain, commenté par lui", { labelStep: "framing", lastCommentByHuman: true }, "Cadrage · À cadrer"],
    ["prêt pour l'agent", {}, "Développement · Prêt à développer"],
    ["carte wayfinder, quel que soit son label", { kind: "wayfinderMap", labelStep: "triage", subTicketCount: 3 }, "Cadrage · À cadrer"],
    ["change spec sans sous-ticket, même prête pour l'agent", { kind: "changeSpec" }, "Cadrage · À cadrer"],
    ["change spec découpée", { kind: "changeSpec", subTicketCount: 2 }, "Développement · Prêt à développer"],
    ["lot", { kind: "batch", subTicketCount: 2 }, "Développement · Prêt à développer"],
  ])("ticket %s", (_, facts, expected) => {
    expect(summary(project([ticket(1, facts)]))).toEqual([`#1 : ${expected}`]);
  });
});

describe("l'étape que dit la pull request", () => {
  it.each<[string, Partial<PullRequest>, string]>([
    ["prête, sans review", {}, "Revue · À relire"],
    ["prête, approuvée et sans conflit", { lastReview: "approved" }, "Fusion · À fusionner"],
    ["dont l'approbation est révoquée", { lastReview: "dismissed" }, "Revue · À relire"],
    ["approuvée, avec un commentaire sans réponse", { lastReview: "approved", discussion: unanswered }, "Fusion · À fusionner"],
    ["en conflit", { conflicting: true }, "Reprise · À reprendre"],
    ["approuvée mais en conflit", { lastReview: "approved", conflicting: true }, "Reprise · À reprendre"],
    ["à changer, avec un commentaire sans réponse", { lastReview: "changesRequested", discussion: unanswered }, "Reprise · À reprendre"],
    [
      "à changer, avec un fil où l'humain a parlé en dernier",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: false, lastMessageBy: "human" }], messages: [] } },
      "Reprise · À reprendre",
    ],
    [
      "à changer, avec un fil résolu où l'humain a parlé en dernier",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: true, lastMessageBy: "human" }], messages: [] } },
      "Revue · À relire",
    ],
    [
      "à changer, avec le commentaire d'un tiers",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: false, lastMessageBy: "other" }], messages: [{ by: "other", answered: false }] } },
      "Revue · À relire",
    ],
    ["à changer, où l'agent a répondu à tout", { lastReview: "changesRequested", discussion: allAnswered }, "Revue · À relire"],
    ["en brouillon, même sans thread", { draft: true }, "Développement · En développement"],
    ["en brouillon et en conflit", { draft: true, conflicting: true }, "Développement · En développement"],
    ["en brouillon et approuvée", { draft: true, lastReview: "approved" }, "Développement · En développement"],
    ["en brouillon, à changer et sans réponse", { draft: true, lastReview: "changesRequested", discussion: unanswered }, "Reprise · À reprendre"],
    ["en brouillon, à changer, où l'agent a répondu à tout", { draft: true, lastReview: "changesRequested", discussion: allAnswered }, "Développement · En développement"],
  ])("pull request %s", (_, facts, expected) => {
    // L'étape du ticket, « À cadrer », ne compte plus.
    expect(summary(project([ticket(1, { labelStep: "framing" })], [pullRequest(9, { closes: [1], ...facts })]))).toEqual([`#1 : ${expected}`]);
  });

  it("suit la dernière ouverte quand le chantier en a plusieurs", () => {
    const pullRequests = [pullRequest(12, { closes: [1], draft: true }), pullRequest(9, { closes: [1], lastReview: "approved" })];

    expect(workstreams(project([ticket(1)], pullRequests))).toMatchObject([{ stepName: "En développement", url: "https://github.com/moi/projet/pull/12" }]);
  });
});

describe("les chantiers", () => {
  it("en donne un par ticket principal : ni sous-ticket d'un ticket ouvert, ni ticket écarté", () => {
    const tickets = [
      ticket(1, { kind: "batch", subTicketCount: 2 }),
      ticket(2, { parent: 1 }),
      ticket(3, { setAside: true }),
      // Son parent, fermé, n'est pas parmi les tickets lus.
      ticket(4, { parent: 99 }),
    ];

    expect(workstreams(project(tickets)).map(({ reference }) => reference)).toEqual(["#1", "#4"]);
  });

  it("en donne un à une change spec, même sous une carte wayfinder", () => {
    const tickets = [ticket(1, { kind: "wayfinderMap", subTicketCount: 2 }), ticket(2, { kind: "changeSpec", parent: 1, subTicketCount: 1 }), ticket(3, { parent: 2 })];

    expect(summary(project(tickets))).toEqual(["#2 : Développement · Prêt à développer", "#1 : Cadrage · À cadrer"]);
  });

  it("rattache la pull request qui ferme un sous-ticket au chantier de son ticket principal", () => {
    const tickets = [ticket(1, { kind: "changeSpec", subTicketCount: 1 }), ticket(2, { parent: 1 }), ticket(3, { parent: 2 })];

    expect(workstreams(project(tickets, [pullRequest(9, { closes: [3] })]))).toMatchObject([{ reference: "#1", title: "Ticket 1", stepName: "À relire" }]);
  });

  it("réunit en un seul les chantiers que ferme une même pull request, même de proche en proche", () => {
    const pullRequests = [pullRequest(8, { closes: [1, 2] }), pullRequest(9, { closes: [2, 3] })];

    expect(workstreams(project([ticket(1), ticket(2), ticket(3), ticket(4)], pullRequests))).toMatchObject([
      { reference: "#1, #2, #3", title: "Pull request 9", url: "https://github.com/moi/projet/pull/9" },
      { reference: "#4", title: "Ticket 4", url: "https://github.com/moi/projet/issues/4" },
    ]);
  });

  it.each([
    ["aucun ticket", []],
    ["un ticket déjà fermé", [99]],
    ["un ticket écarté", [3]],
  ])("en donne un à une pull request qui ferme %s", (_, closes) => {
    expect(workstreams(project([ticket(3, { setAside: true })], [pullRequest(9, { closes })]))).toMatchObject([
      { reference: "PR #9", title: "Pull request 9", stepName: "À relire" },
    ]);
  });

  it("ne mélange pas les tickets de même numéro de deux projets", () => {
    const other = project([ticket(1)], [], { id: "proj_2", name: "autre" });

    expect(workstreams(project([ticket(1)], [pullRequest(9, { closes: [1] })]), other).map(({ id, projectName, stepName }) => [id, projectName, stepName])).toEqual([
      ["proj_1/1", "projet", "À relire"],
      ["proj_2/1", "autre", "Prêt à développer"],
    ]);
  });

  it("dit de quel genre est son ticket principal, et combien de sous-tickets il a", () => {
    const tickets = [ticket(1, { kind: "batch", subTicketCount: 7 }), ticket(2, { kind: "changeSpec" }), ticket(3, { kind: "wayfinderMap", subTicketCount: 1 }), ticket(4)];

    expect(Object.fromEntries(workstreams(project(tickets)).map(({ reference, detail }) => [reference, detail]))).toEqual({
      "#1": "Lot · 7 tickets",
      "#2": "Change spec",
      "#3": "Carte wayfinder · 1 ticket",
      "#4": null,
    });
  });
});

describe("ce qui retient un chantier", () => {
  const blocker = (number: number, open: boolean) => ({ reference: `#${number}`, url: `https://github.com/moi/projet/issues/${number}`, open });

  it("montre les tickets ouverts qui bloquent un chantier prêt à développer, sans changer son étape", () => {
    const [workstream] = workstreams(project([ticket(1, { blockers: [blocker(2, false), blocker(3, true)] })]));

    expect(workstream).toMatchObject({ stepName: "Prêt à développer", blockedBy: [{ reference: "#3", url: "https://github.com/moi/projet/issues/3" }] });
  });

  it.each<[string, Partial<Ticket>, PullRequest[]]>([
    ["à cadrer", { labelStep: "framing" }, []],
    ["qui a une pull request", {}, [pullRequest(9, { closes: [1], draft: true })]],
  ])("ne dit pas bloqué un chantier %s", (_, facts, pullRequests) => {
    expect(workstreams(project([ticket(1, { ...facts, blockers: [blocker(3, true)] })], pullRequests))).toMatchObject([{ blockedBy: [] }]);
  });

  const batch = ticket(1, { kind: "batch", subTicketCount: 2 });
  const unclear = (number: number, facts: Partial<Ticket> = {}) => ticket(number, { parent: 1, labelStep: "clarification", ...facts });

  it("signale les sous-tickets où il manque une réponse, sans changer l'étape", () => {
    expect(workstreams(project([batch, unclear(2), ticket(3, { parent: 1 }), unclear(4, { lastCommentByHuman: true })]))).toMatchObject([
      { stepName: "Prêt à développer", awaitingAnswer: [{ reference: "#2", url: "https://github.com/moi/projet/issues/2" }] },
    ]);
  });

  it("met à préciser le chantier dont tous les sous-tickets ouverts attendent une réponse", () => {
    expect(summary(project([batch, unclear(2), unclear(3)]))).toEqual(["#1 : Précision · À préciser"]);
  });

  it("garde l'étape de la pull request, même quand tous les sous-tickets attendent une réponse", () => {
    expect(workstreams(project([batch, unclear(2)], [pullRequest(9, { closes: [1] })]))).toMatchObject([{ stepName: "À relire", awaitingAnswer: [{ reference: "#2" }] }]);
  });

  it("garde une carte wayfinder en cadrage, même quand tous ses sous-tickets attendent une réponse", () => {
    expect(summary(project([ticket(1, { kind: "wayfinderMap", subTicketCount: 1 }), unclear(2)]))).toEqual(["#1 : Cadrage · À cadrer"]);
  });
});

describe("les projets", () => {
  it("range les chantiers de tous les projets par étape, de la plus proche à la plus loin de la fusion", () => {
    const first = project([ticket(1, { labelStep: "triage" }), ticket(2)], [pullRequest(9, { lastReview: "approved" })]);
    const second = project([ticket(5)], [], { id: "proj_2" });

    expect(readDashboard([first, second], []).steps.map(({ name, workstreams }) => [name, workstreams.map(({ id }) => id)])).toEqual([
      ["Fusion", ["proj_1/9"]],
      ["Développement", ["proj_1/2", "proj_2/5"]],
      ["Tri", ["proj_1/1"]],
    ]);
  });

  it("ne montre pas un projet sans le framework, même quand sa relecture échoue", () => {
    const without = project([], [], { lastReading: { kind: "withoutFramework" }, failure: "noAnswer" });

    expect(readDashboard([without], [])).toEqual({ steps: [], unreadable: [], firstReadingPending: false });
  });

  it("dit pourquoi un projet ne se lit pas, garde sa dernière lecture avec l'heure, et montre les autres", () => {
    const view = readDashboard([project([ticket(1)], [], { failure: "noAnswer" }), project([ticket(5)], [], { id: "proj_2" })], []);

    expect(view.unreadable).toEqual([{ id: "proj_1", name: "projet", failure: "noAnswer", readAt: 1000 }]);
    expect(view.steps[0]!.workstreams.map(({ id }) => id)).toEqual(["proj_1/1", "proj_2/5"]);
  });

  it("dit qu'un projet attend encore sa première lecture", () => {
    expect(readDashboard([project([], [], { lastReading: null, readAt: null })], [])).toEqual({ steps: [], unreadable: [], firstReadingPending: true });
  });
});

describe("les threads d'un chantier", () => {
  const readyTickets = (...numbers: number[]) => project(numbers.map((number) => ticket(number)));
  const developed = (...numbers: number[]) => numbers.map((number) => `#${number} : En développement`);
  const ready = (...numbers: number[]) => numbers.map((number) => `#${number} : Prêt à développer`);

  // De vraies commandes, tirées des threads de bb.
  it.each<[string, number[], number[]]>([
    ["/mattpocock-skills:implement-spec 132", [132], []],
    ["/implement 132", [132], []],
    ["/mattpocock-skills:implement #199", [199], []],
    ["/mattpocock-skills:implement sur #177", [177], []],
    ["/mattpocock-skills:implement 190 193 170", [170, 190, 193], []],
    ["/mattpocock-skills:implement  #283 #287", [283, 287], []],
    ["/implement #12, #14.", [12, 14], []],
    ["/mattpocock-skills:implement https://github.com/moi/projet/issues/116", [116], []],
    ["/implement https://github.com/Moi/Projet/issues/116#issuecomment-820 117", [116, 117], []],
    ["/mattpocock-skills:implement 132 comme le dit #11", [132], [11]],
    ["/mattpocock-skills:implement la première change spec de la carte #11, « Voir les chantiers »", [], [11]],
    ["/implement 132\n\n11 tickets en tout", [132], [11]],
    ["/implement 3px de marge", [], [3]],
    ["/implement https://github.com/moi/autre/issues/116", [], [116]],
    ["Salut. /implement 132", [], [132]],
    ["/setup-charlouze-skills 132", [], [132]],
    ["/autre-plugin:implement 132", [], [132]],
  ])("suivent les numéros cités au début des arguments : %s", (command, attached, others) => {
    expect(stepNames(readyTickets(...attached, ...others), thread([human(command)]))).toEqual(expect.arrayContaining([...developed(...attached), ...ready(...others)]));
  });

  it("distinguent les projets : un numéro seul est du projet du thread, une adresse est du dépôt qu'elle nomme", () => {
    const elsewhere = { projectId: "proj_2" };

    expect(stepNames(readyTickets(1), thread([human("/implement 1")], elsewhere))).toEqual(ready(1));
    expect(stepNames(readyTickets(1), thread([human("/implement https://github.com/moi/projet/issues/1")], elsewhere))).toEqual(developed(1));
  });

  it("citent aussi bien un sous-ticket ouvert qu'une pull request, même si une autre donne l'étape", () => {
    const pullRequests = [pullRequest(8, { closes: [1] }), pullRequest(9, { closes: [1] })];

    expect(stepNames(project([ticket(1), ticket(2, { parent: 1 })]), thread([human("/implement 2")]))).toEqual(developed(1));
    expect(stepNames(project([ticket(1)], pullRequests), thread([human("/guided-review 8")]))).toEqual(["#1 : En revue"]);
  });

  describe("sans numéro cité", () => {
    const toFrame = project([ticket(159, { labelStep: "framing" }), ticket(11, { kind: "wayfinderMap" })]);
    const framed = (number: number) => [159, 11].map((known) => `#${known} : ${known === number ? "En cadrage" : "À cadrer"}`);
    const created = shell('$G issue create --parent 11 --title "Voir"; $G issue edit 11', "https://github.com/moi/projet/issues/159\nhttps://github.com/moi/projet/issues/11\n");

    it("suivent le ticket que l'agent crée, et non celui que la même commande modifie", () => {
      expect(stepNames(toFrame, thread([human("/mattpocock-skills:to-spec la première change spec de la carte #11"), created]))).toEqual(framed(159));
    });

    it.each([
      ["entre guillemets", 'gh issue create --title "D159" --body "1. a\n159. b"'],
      ["dans un heredoc", "gh issue create --body-file - <<'EOF'\nL'étape 159\nEOF"],
    ])("suivent le ticket créé même si son texte, %s, contient par hasard son numéro", (_, command) => {
      expect(stepNames(toFrame, thread([human("/to-spec"), shell(command, "https://github.com/moi/projet/issues/159\n")]))).toEqual(framed(159));
    });

    it("suivent la pull request que l'agent crée", () => {
      const opened = shell('bash as-agent.sh gh pr create --title "Dessine"', "Creating pull request\r\nhttps://github.com/moi/projet/pull/131\r\n");

      expect(stepNames(project([], [pullRequest(131, { draft: true, lastReview: "changesRequested", discussion: unanswered })]), thread([human("/rework-pr"), opened]))).toEqual(["PR #131 : En reprise"]);
    });

    it.each<[string, ThreadEntry[]]>([
      ["une commande cite un ticket", [human("/to-spec 1"), created]],
      ["le thread n'a pas de commande d'étape", [human("Note cette idée"), created]],
      ["le thread n'a fait qu'un tri", [human("/mattpocock-skills:triage"), created]],
      ["l'agent n'a fait que lire ou commenter", [human("/to-spec"), shell("gh issue view 159 --json url", "https://github.com/moi/projet/issues/159"), shell("gh issue create", "https://github.com/moi/projet/issues/159#issuecomment-1")]],
    ])("ne suivent aucun ticket créé quand %s", (_, entries) => {
      expect(stepNames(toFrame, thread(entries))).toEqual(framed(0));
    });
  });

  describe("tant qu'un thread travaille", () => {
    const toReview = project([ticket(1)], [pullRequest(9, { closes: [1] })]);

    it("donnent son étape au chantier, quoi que dise GitHub, puis la lui rendent", () => {
      const reworked = [human("/rework-pr 9")];

      expect(stepNames(toReview, thread(reworked, { working: true }))).toEqual(["#1 : En reprise"]);
      expect(stepNames(toReview, thread(reworked))).toEqual(["#1 : À relire"]);
    });

    it("suivent celui qui a reçu une commande en dernier, parmi ceux qui travaillent", () => {
      const threads = [
        thread([human("/rework-pr 9", 2)], { id: "a", working: true }),
        thread([human("/implement 1", 1)], { id: "b", working: true }),
        thread([human("/guided-review 9", 3)], { id: "c" }),
      ];

      expect(stepNames(toReview, ...threads)).toEqual(["#1 : En reprise"]);
    });

    it("comptent leurs enfants, à tout niveau, sans les rattacher eux-mêmes", () => {
      const parent = thread([human("/implement 1")]);
      const child = (id: string, parentId: string, facts = {}) => thread([], { id, parentId, summary: null, ...facts });

      expect(stepNames(toReview, parent, child("b", "thr_1"), child("c", "b", { working: true }))).toEqual(["#1 : En développement"]);
      expect(stepNames(readyTickets(1, 2), parent, thread([human("/implement 2")], { id: "b", parentId: "thr_1" }))).toEqual([...developed(1), ...ready(2)]);
    });

    it("ne changent pas l'étape pour un tri", () => {
      expect(stepNames(toReview, thread([human("/triage 1")], { working: true }))).toEqual(["#1 : À relire"]);
    });
  });

  describe("arrêtés, s'occupent encore de l'étape", () => {
    const toReview = project([ticket(1)], [pullRequest(9, { closes: [1] })]);
    const review = (at: number) => human("/guided-review 9", at);
    const rework = (at: number) => human("/rework-pr 9", at);

    it.each<[string, DashboardThread[], string]>([
      ["si leur dernière commande est de cette étape", [thread([rework(1), review(2)])], "En revue"],
      ["mais pas si elle est d'une autre", [thread([review(1), rework(2)])], "À relire"],
      ["mais pas une fois archivés", [thread([review(1)], { archived: true })], "À relire"],
      ["mais pas l'ancien thread de revue, après une reprise", [thread([review(1)]), thread([rework(2)], { id: "b" })], "À relire"],
      ["mais pas l'ancien thread de revue, même si celui de la reprise est archivé", [thread([review(1)]), thread([rework(2)], { id: "b", archived: true })], "À relire"],
      ["et le thread de reprise qui relit ensuite s'en occupe", [thread([review(1)], { archived: true }), thread([rework(2), review(3)], { id: "b" })], "En revue"],
      ["même après la commande d'une autre étape, si elle est plus ancienne", [thread([rework(1)]), thread([review(2)], { id: "b" })], "En revue"],
    ])("%s", (_, threads, expected) => {
      expect(stepNames(toReview, ...threads)).toEqual([`#1 : ${expected}`]);
    });
  });

  it("ne donnent pas de second nom à une étape qui n'en a pas", () => {
    expect(stepNames(project([ticket(1, { labelStep: "triage" })]), thread([human("/triage 1")], { working: true }))).toEqual(["#1 : À trier"]);
  });

  it("laissent voir ce qui bloque le chantier qu'ils développent", () => {
    const blocked = project([ticket(1, { blockers: [{ reference: "#5", url: "u", open: true }] })]);

    expect(readDashboard([blocked], [thread([human("/implement 1")])]).steps[0]!.workstreams[0]).toMatchObject({ stepName: "En développement", blockedBy: [{ reference: "#5" }] });
  });
});

describe("qui doit agir, et l'action", () => {
  const NOTHING_EXPECTED = { currentSeries: null, guidedReview: null };
  const series = (unansweredCount: number) => ({ sittingExpectation: { ...NOTHING_EXPECTED, currentSeries: { unansweredCount } } });
  const guidedReview = (unjudgedCount: number, reviewPosted = false) => ({ sittingExpectation: { ...NOTHING_EXPECTED, guidedReview: { unjudgedCount, reviewPosted } } });
  const toThread = (label: string, threadId = "thr_1", place = "conversation") => ({ label, target: { kind: "thread", threadId, place } });
  const toGithub = (label: string, path: string) => ({ label, target: { kind: "github", url: `https://github.com/moi/projet/${path}` } });
  const cards = (project: DashboardProject, ...threads: DashboardThread[]) =>
    readDashboard([project], threads).steps.flatMap(({ workstreams }) => workstreams.map(({ reference, whoActs, detail, action }) => ({ reference, whoActs, detail, action })));
  const framing = project([ticket(1, { labelStep: "framing" })]);
  const grilling = (facts: Partial<DashboardThread> = {}) => thread([human("/grill-with-docs 1")], facts);

  it.each<[string, Partial<DashboardThread>, string, string | null, string, ArrivalPlace?]>([
    ["travaille", { working: true }, "agent", null, "Ouvrir le thread"],
    ["est arrêté", {}, "human", "Le thread s'est arrêté", "Ouvrir le thread"],
    ["est arrêté sur une série", series(3), "human", "Une série de 3 questions t'attend", "Répondre", "currentSeries"],
    ["travaille avec une série en cours", { working: true, ...series(1) }, "human", "Une série de 1 question t'attend", "Répondre", "currentSeries"],
    ["a une série dont il ne manque que l'envoi", series(0), "human", "Une série attend ton envoi", "Répondre", "currentSeries"],
    ["travaille avec une revue non postée", { working: true, ...guidedReview(6) }, "human", "Revue prête · 6 éléments à juger", "Relire", "guidedReview"],
    ["a une revue où tout est jugé", guidedReview(0), "human", "Revue en cours · review pas encore postée", "Relire", "guidedReview"],
    ["travaille, sa review postée", { working: true, ...guidedReview(0, true) }, "agent", null, "Ouvrir le thread"],
    ["pose une question avec l'outil", { working: true, hasPendingInteraction: true }, "human", "L'agent attend ta réponse", "Répondre"],
    ["pose une question avec l'outil, une série en cours", { hasPendingInteraction: true, ...series(3) }, "human", "L'agent attend ta réponse", "Répondre", "conversation"],
  ])("quand le thread de l'étape %s", (_, facts, whoActs, detail, label, place) => {
    expect(cards(framing, grilling(facts))).toEqual([{ reference: "#1", whoActs, detail, action: toThread(label, "thr_1", place) }]);
  });

  it("dit ce qui attend l'humain avant le genre du ticket", () => {
    expect(cards(project([ticket(1, { kind: "wayfinderMap" })]), thread([human("/wayfinder 1")], series(3)))).toMatchObject([{ detail: "Une série de 3 questions t'attend · carte wayfinder" }]);
  });

  it("compte la question que pose un thread enfant, et ouvre son parent", () => {
    const child = thread([], { id: "enfant", parentId: "thr_1", working: true, hasPendingInteraction: true, summary: null });

    expect(cards(framing, grilling(), child)).toMatchObject([{ whoActs: "human", action: toThread("Répondre") }]);
  });

  it("laisse à l'humain la question d'un tri qui travaille, même quand le chantier est bloqué", () => {
    const blocked = project([ticket(1, { blockers: [{ reference: "#3", url: "u3", open: true }] })]);

    expect(cards(blocked, thread([human("/triage 1")], { working: true, hasPendingInteraction: true }))).toMatchObject([{ whoActs: "human", detail: "L'agent attend ta réponse", action: null }]);
  });

  it("ouvre le thread qui attend l'humain, sinon celui qui travaille, sinon le dernier actif", () => {
    const old = grilling({ id: "vieux", lastActiveAt: 1 });
    const recent = grilling({ id: "récent", lastActiveAt: 9 });
    const working = grilling({ id: "travaille", working: true });
    const awaiting = grilling({ id: "attend", ...series(2) });

    expect(cards(framing, old, recent)).toMatchObject([{ action: toThread("Ouvrir le thread", "récent") }]);
    expect(cards(framing, old, recent, working)).toMatchObject([{ whoActs: "agent", action: toThread("Ouvrir le thread", "travaille") }]);
    expect(cards(framing, old, recent, working, awaiting)).toMatchObject([{ whoActs: "agent", action: toThread("Répondre", "attend", "currentSeries") }]);
  });

  it("laisse à l'humain une étape que personne ne mène, à lancer ; un thread archivé ne la mène plus", () => {
    const action = { label: "Cadrer", target: { kind: "launch", request: { projectId: "proj_1", workstreamId: "proj_1/1", step: "framing" } } };

    expect(cards(framing, grilling({ archived: true, working: true, ...series(3) }))).toEqual([{ reference: "#1", whoActs: "human", detail: null, action }]);
  });

  it("mène à GitHub pour préciser, sur le ticket où il manque la réponse", () => {
    expect(cards(project([ticket(1, { labelStep: "clarification" })]))).toMatchObject([{ whoActs: "human", action: toGithub("Répondre", "issues/1") }]);
    const batch = [ticket(1, { kind: "batch", subTicketCount: 1 }), ticket(2, { parent: 1, labelStep: "clarification" })];
    expect(cards(project(batch))).toMatchObject([{ action: toGithub("Répondre", "issues/2") }]);
  });

  it.each([
    [false, "Approuvée", "Fusionner"],
    [true, "Approuvée, mais la CI échoue", "Voir la CI"],
  ])("mène à la pull request pour fusionner, CI en échec : %s", (ciFailing, detail, label) => {
    const approved = project([ticket(1)], [pullRequest(9, { closes: [1], lastReview: "approved", ciFailing })]);

    // L'ancien thread de revue ne mène pas la fusion.
    expect(cards(approved, thread([human("/guided-review 9")]))).toEqual([{ reference: "#1", whoActs: "human", detail, action: toGithub(label, "pull/9") }]);
  });

  describe("en attente", () => {
    const blocked = ticket(1, { blockers: [{ reference: "#3", url: "u3", open: true }] });
    const developing = (facts: Partial<DashboardThread> = {}) => thread([human("/implement 2")], { id: "dev", working: true, ...facts });

    it("quand un ticket ouvert le bloque, sauf si un thread travaille ou attend l'humain", () => {
      const implementing = (facts: Partial<DashboardThread>) => thread([human("/implement 1")], facts);

      expect(cards(project([blocked]))).toMatchObject([{ whoActs: "waiting", action: null }]);
      expect(cards(project([blocked]), implementing({}))).toMatchObject([{ whoActs: "waiting" }]);
      expect(cards(project([blocked]), implementing({ working: true }))).toMatchObject([{ whoActs: "agent" }]);
      expect(cards(project([blocked]), implementing(series(1)))).toMatchObject([{ whoActs: "human" }]);
    });

    it.each([
      ["un développement", "/implement 2", "Développement de #2 en cours sur le projet"],
      ["une reprise", "/rework-pr 9", "Reprise de #9 en cours sur le projet"],
      ["un développement sans numéro", "/implement ce plan", "Développement en cours sur le projet"],
    ])("quand %s du projet travaille déjà", (_, command, detail) => {
      const both = project([ticket(1), ticket(2)], [pullRequest(9, { closes: [2] }), pullRequest(10, { conflicting: true })]);
      const waiting = cards(both, thread([human(command)], { working: true })).filter(({ whoActs }) => whoActs === "waiting");

      expect(waiting).toEqual([
        { reference: "PR #10", whoActs: "waiting", detail, action: null },
        { reference: "#1", whoActs: "waiting", detail, action: null },
      ]);
    });

    it("n'est retenu ni par un thread arrêté, ni par un autre projet, ni pour une autre étape, ni quand son propre thread est arrêté", () => {
      const both = project([ticket(1), ticket(2)]);
      const turnOfFirst = (project: DashboardProject, ...threads: DashboardThread[]) => cards(project, ...threads).find(({ reference }) => reference === "#1")!.whoActs;

      expect(turnOfFirst(both, developing())).toBe("waiting");
      expect(turnOfFirst(both, developing({ working: false }))).toBe("human");
      expect(turnOfFirst(both, developing({ projectId: "proj_2" }))).toBe("human");
      expect(turnOfFirst(project([ticket(1, { labelStep: "framing" }), ticket(2)]), developing())).toBe("human");
      expect(turnOfFirst(both, developing(), thread([human("/implement 1")]))).toBe("human");
    });
  });
});

describe("le lancement d'une étape", () => {
  const request = (step: Step, number = 1) => ({ projectId: "proj_1", workstreamId: `proj_1/${number}`, step });
  const actions = (project: DashboardProject) => readDashboard([project], []).steps.flatMap(({ workstreams }) => workstreams.map(({ action }) => action));
  const framing = project([ticket(1, { labelStep: "framing" })]);

  it.each<[string, DashboardProject, Step, number, string, string, string]>([
    ["un ticket à cadrer", framing, "framing", 1, "Cadrer", "/mattpocock-skills:grill-with-docs 1", "Cadrage · #1 Ticket 1"],
    ["une carte wayfinder", project([ticket(1, { kind: "wayfinderMap" })]), "framing", 1, "Continuer", "/mattpocock-skills:wayfinder 1", "Cadrage · #1 Ticket 1"],
    ["une change spec à découper", project([ticket(1, { kind: "changeSpec" })]), "framing", 1, "Découper", "/mattpocock-skills:to-tickets 1", "Cadrage · #1 Ticket 1"],
    ["une pull request sans ticket", project([], [pullRequest(9)]), "review", 9, "Relire", "/charlouze-skills:guided-review 9", "Revue · PR #9 Pull request 9"],
    ["la pull request d'un ticket", project([ticket(1)], [pullRequest(9, { closes: [1] })]), "review", 1, "Relire", "/charlouze-skills:guided-review 9", "Revue · #1 Ticket 1"],
    ["la pull request de deux tickets", project([ticket(1), ticket(2)], [pullRequest(9, { closes: [1, 2] })]), "review", 1, "Relire", "/charlouze-skills:guided-review 9", "Revue · #1, #2 Pull request 9"],
  ])("envoie la commande seule, et nomme le thread, pour %s", (_, project, step, number, label, message, threadTitle) => {
    expect(actions(project)).toEqual([{ label, target: { kind: "launch", request: request(step, number) } }]);
    expect(readLaunch(project, [], request(step, number))).toEqual({ kind: "allowed", message, threadTitle });
  });

  it("est refusé quand le chantier n'est plus à l'étape que voyait l'humain, ou plus là", () => {
    const reviewed = project([ticket(1)], [pullRequest(9, { closes: [1] })]);

    expect(readLaunch(reviewed, [], request("framing"))).toEqual({ kind: "refused", reason: "le chantier a changé d'étape, il est maintenant « À relire »" });
    expect(readLaunch(framing, [], request("framing", 4))).toEqual({ kind: "refused", reason: "ce chantier n'est plus au dashboard" });
  });

  it("est refusé quand un thread s'occupe déjà de l'étape, même arrêté, mais pas s'il est archivé", () => {
    const grilling = [human("/grill-with-docs 1")];

    expect(readLaunch(framing, [thread(grilling)], request("framing"))).toEqual({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" });
    expect(readLaunch(framing, [thread(grilling, { archived: true })], request("framing"))).toMatchObject({ kind: "allowed" });
  });

  it("n'est ni proposé ni permis quand le projet ne se lit pas, même s'il s'est déjà lu", () => {
    const unreadable = { ...framing, failure: "quotaExhausted" as const };

    expect(actions(unreadable)).toEqual([null]);
    expect(readLaunch(unreadable, [], request("framing"))).toEqual({ kind: "refused", reason: "son projet ne se lit pas : le quota de GitHub est épuisé" });
  });

  it("ne concerne pas encore les autres étapes", () => {
    expect(actions(project([ticket(1), ticket(2, { labelStep: "triage" })], [pullRequest(9, { conflicting: true })]))).toEqual([null, null, null]);
    expect(readLaunch(project([ticket(1)]), [], request("development"))).toEqual({ kind: "refused", reason: "cette étape ne se lance pas d'ici" });
  });
});
