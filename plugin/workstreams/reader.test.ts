import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ArrivalPlace } from "../sitting";
import type { ArchiveCheck, ClosedSubTickets, DashboardProject, DashboardThread, PullRequest, QueuedLaunch, Step, ThreadEntry, Ticket, TicketOrPullRequest } from "./model";
import { closedNumbersToRead, mainTicketsWithSubTickets, readDashboard as readDashboardAt, readLaunch, readLaunchQueue, readWorkstreamPage, threadsLeftByLaunch, threadsOfFinishedWorkstreams, threadsToArchive, type DashboardCard, type DashboardView, type Workstream } from "./reader";
import { summarizeThread } from "./thread-reading";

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
  openedAt: number,
  updatedAt: 1,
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
  updatedAt: 1,
  ...facts,
});
const project = (tickets: Ticket[], pullRequests: PullRequest[] = [], facts: Partial<DashboardProject> = {}): DashboardProject => ({
  id: "proj_1",
  name: "projet",
  repositoryName: "moi/projet",
  lastReading: { kind: "read", tickets, pullRequests },
  readAt: 1000,
  failure: null,
  closed: { found: [], inProgress: false, failure: null },
  outdated: false,
  queuedLaunches: [],
  ...facts,
});
const DAY = 24 * 3_600_000;
const NOW = 100 * DAY;
const readDashboard = (projects: DashboardProject[], threads: DashboardThread[]) => readDashboardAt(projects, threads, NOW);

/** Tous les chantiers du dashboard : les commencés, sur téléphone, puis le Backlog, puis ceux qui ne sont que dans une file. */
const everyWorkstream = ({ awaitingHuman, withoutHuman, backlog, launchQueues }: DashboardView) => {
  const shown = [...onlyWorkstreams([...awaitingHuman, ...withoutHuman]), ...backlog.flatMap(({ workstreams }) => workstreams)];
  return [...shown, ...launchQueues.flatMap(({ workstreams }) => workstreams).filter(({ id }) => !shown.some((known) => known.id === id))];
};
const onlyWorkstreams = (cards: DashboardCard[]) => cards.filter((card): card is Workstream => !("threadId" in card));
const workstreams = (...projects: DashboardProject[]) => everyWorkstream(readDashboard(projects, []));
const references = (cards: DashboardCard[]) => onlyWorkstreams(cards).map(({ reference }) => reference);
/** `référence : nom de l'étape`, pour chaque chantier. */
const summary = (...projects: DashboardProject[]) => workstreams(...projects).map(({ reference, stepName }) => `${reference} : ${stepName}`);

/** Un message de l'humain, ou un appel d'outil de l'agent et sa sortie. */
const human = (text: string, at = 1): ThreadEntry => ({ kind: "humanMessage", text, at });
const shell = (command: string, output: string): ThreadEntry => ({ kind: "shellCommand", command, output });
const agent = (text: string): ThreadEntry => ({ kind: "agentMessage", text });
/** Un thread de premier niveau du projet, arrêté, résumé d'après ce qui s'y est passé. */
const thread = (entries: ThreadEntry[], facts: Partial<DashboardThread> = {}): DashboardThread => ({
  id: "thr_1",
  title: "Un thread",
  projectId: "proj_1",
  parentId: null,
  carriedOffBy: [],
  archived: false,
  pinned: false,
  working: false,
  hasPendingInteraction: false,
  usageLimitRetryAt: null,
  failureReported: false,
  mayBeRetried: false,
  lastActiveAt: 1,
  summary: summarizeThread(entries, { working: facts.working ?? false }),
  sittingExpectation: null,
  ...facts,
});
/** `référence : nom de l'étape`, pour chaque chantier du projet, avec ces threads. */
const stepNames = (project: DashboardProject, ...threads: DashboardThread[]) =>
  everyWorkstream(readDashboard([project], threads)).map(({ reference, stepName }) => `${reference} : ${stepName}`);

const closedTicket = (number: number, facts: Partial<Extract<TicketOrPullRequest, { type: "ticket" }>> = {}): TicketOrPullRequest => ({
  type: "ticket",
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/moi/projet/issues/${number}`,
  kind: null,
  parent: null,
  closedAt: NOW - DAY,
  ...facts,
});
const closedPullRequest = (number: number, closes: number[] = [], closedAt = NOW - DAY): TicketOrPullRequest => ({
  type: "pullRequest",
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/moi/projet/pull/${number}`,
  closes,
  closedAt,
});

/** Une discussion où l'humain a posté un commentaire resté sans réponse. */
const unanswered = { reviewThreads: [], messages: [{ by: "human" as const, answered: false }] };
const allAnswered = { reviewThreads: [{ resolved: false, lastMessageBy: "agent" as const }], messages: [{ by: "human" as const, answered: true }] };

describe("l'étape que dit le ticket", () => {
  it.each<[string, Partial<Ticket>, string]>([
    ["pas trié", { labelStep: "triage" }, "À trier"],
    ["où il manque une réponse de l'humain", { labelStep: "clarification" }, "À préciser"],
    ["où l'humain vient de répondre", { labelStep: "clarification", lastCommentByHuman: true }, "À trier"],
    ["qui demande l'humain", { labelStep: "framing" }, "À cadrer"],
    ["qui demande l'humain, commenté par lui", { labelStep: "framing", lastCommentByHuman: true }, "À cadrer"],
    ["prêt pour l'agent", {}, "Prêt à développer"],
    ["carte wayfinder, quel que soit son label", { kind: "wayfinderMap", labelStep: "triage", subTicketCount: 3 }, "À cadrer"],
    ["change spec sans sous-ticket, même prête pour l'agent", { kind: "changeSpec" }, "À cadrer"],
    ["change spec découpée", { kind: "changeSpec", subTicketCount: 2 }, "Prêt à développer"],
    ["lot", { kind: "batch", subTicketCount: 2 }, "Prêt à développer"],
  ])("ticket %s", (_, facts, expected) => {
    expect(summary(project([ticket(1, facts)]))).toEqual([`#1 : ${expected}`]);
  });
});

describe("l'étape que dit la pull request", () => {
  it.each<[string, Partial<PullRequest>, string]>([
    ["prête, sans review", {}, "À relire"],
    ["prête, approuvée et sans conflit", { lastReview: "approved" }, "À fusionner"],
    ["dont l'approbation est révoquée", { lastReview: "dismissed" }, "À relire"],
    ["approuvée, avec un commentaire sans réponse", { lastReview: "approved", discussion: unanswered }, "À fusionner"],
    ["en conflit", { conflicting: true }, "À reprendre"],
    ["approuvée mais en conflit", { lastReview: "approved", conflicting: true }, "À reprendre"],
    ["à changer, avec un commentaire sans réponse", { lastReview: "changesRequested", discussion: unanswered }, "À reprendre"],
    [
      "à changer, avec un fil où l'humain a parlé en dernier",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: false, lastMessageBy: "human" }], messages: [] } },
      "À reprendre",
    ],
    [
      "à changer, avec un fil résolu où l'humain a parlé en dernier",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: true, lastMessageBy: "human" }], messages: [] } },
      "À relire",
    ],
    [
      "à changer, avec le commentaire d'un tiers",
      { lastReview: "changesRequested", discussion: { reviewThreads: [{ resolved: false, lastMessageBy: "other" }], messages: [{ by: "other", answered: false }] } },
      "À relire",
    ],
    ["à changer, où l'agent a répondu à tout", { lastReview: "changesRequested", discussion: allAnswered }, "À relire"],
    ["en brouillon, même sans thread", { draft: true }, "En développement"],
    ["en brouillon et en conflit", { draft: true, conflicting: true }, "En développement"],
    ["en brouillon et approuvée", { draft: true, lastReview: "approved" }, "En développement"],
    ["en brouillon, à changer et sans réponse", { draft: true, lastReview: "changesRequested", discussion: unanswered }, "À reprendre"],
    ["en brouillon, à changer, où l'agent a répondu à tout", { draft: true, lastReview: "changesRequested", discussion: allAnswered }, "En développement"],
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

    expect(summary(project(tickets))).toEqual(["#2 : Prêt à développer", "#1 : À cadrer"]);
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
    const tickets = [ticket(1, { kind: "batch", subTicketCount: 7 }), ticket(5, { parent: 1 }), ticket(2, { kind: "changeSpec" }), ticket(3, { kind: "wayfinderMap", subTicketCount: 1 }), ticket(4)];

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
    expect(summary(project([batch, unclear(2), unclear(3)]))).toEqual(["#1 : À préciser"]);
  });

  it("garde l'étape de la pull request, même quand tous les sous-tickets attendent une réponse", () => {
    expect(workstreams(project([batch, unclear(2)], [pullRequest(9, { closes: [1] })]))).toMatchObject([{ stepName: "À relire", awaitingAnswer: [{ reference: "#2" }] }]);
  });

  it("garde une carte wayfinder en cadrage, même quand tous ses sous-tickets attendent une réponse", () => {
    expect(summary(project([ticket(1, { kind: "wayfinderMap", subTicketCount: 1 }), unclear(2)]))).toEqual(["#1 : À cadrer"]);
  });
});

describe("les projets", () => {
  const EMPTY = {
    awaitingHuman: [],
    withoutHuman: [],
    kanban: ["Cadrage", "Prêt", "Développement", "Revue", "Fusion"].map((name) => ({ name, cards: [], ...(name === "Développement" && { withLaunchQueues: true }) })),
    launchQueues: [],
    onlyInQueueCount: 0,
    backlog: [],
    finishedWorkstreams: { workstreams: [], pending: false, unreadable: [] },
    projects: [],
    unreadable: [],
    firstReadingPending: false,
  };

  it("ne montre pas un projet sans le framework, même quand sa relecture échoue", () => {
    const without = project([], [], { lastReading: { kind: "withoutFramework" }, failure: "noAnswer" });

    expect(readDashboard([without], [])).toEqual(EMPTY);
  });

  it("dit pourquoi un projet ne se lit pas, garde sa dernière lecture avec l'heure, et montre les autres", () => {
    const view = readDashboard([project([ticket(1)], [], { failure: "noAnswer" }), project([ticket(5)], [], { id: "proj_2" })], []);

    expect(view.unreadable).toEqual([{ id: "proj_1", name: "projet", failure: "noAnswer", readAt: 1000 }]);
    expect(everyWorkstream(view).map(({ id }) => id)).toEqual(["proj_1/1", "proj_2/5"]);
    expect(view.projects).toEqual([{ id: "proj_1", name: "projet" }, { id: "proj_2", name: "projet" }]);
  });

  it("dit qu'un projet attend encore sa première lecture", () => {
    expect(readDashboard([project([], [], { lastReading: null, readAt: null })], [])).toEqual({ ...EMPTY, firstReadingPending: true });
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
    ["/implement 132\n\n11 tickets en tout", [132], [11]],
    ["/implement 3px de marge", [], [3]],
    ["/implement https://github.com/moi/autre/issues/116", [], [116]],
    ["Salut. /implement 132", [], [132]],
    ["/setup-charlouze-skills 132", [], [132]],
    ["/autre-plugin:implement 132", [], [132]],
  ])("suivent les numéros cités au début des arguments : %s", (command, attached, others) => {
    expect(stepNames(readyTickets(...attached, ...others), thread([human(command)]))).toEqual(expect.arrayContaining([...developed(...attached), ...ready(...others)]));
  });

  it.each<[string, number[], number[]]>([
    ["/mattpocock-skills:implement la première change spec de la carte #11, « Voir les chantiers »", [11], []],
    ["/implement le ticket (#12), puis #14 et https://github.com/moi/projet/issues/15", [12], [14, 15]],
    ["/implement ce que dit https://github.com/moi/projet/issues/116#issuecomment-820, puis #12", [116], [12]],
    ["/implement ce plan\n\nIl vient de #12.", [12], []],
    ["/implement les 3 points du plan, puis #12", [12], [3]],
    ["/implement le ticket 12", [], [12]],
    ["/implement la marge de #12px, comme moi/autre#13", [], [12, 13]],
    ["/implement comme https://github.com/moi/autre/issues/116, puis #12", [], [12, 116]],
  ])("suivent, si rien n'est cité au début, le premier ticket cité plus loin par # ou par adresse : %s", (command, attached, others) => {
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

  describe("sans numéro cité au début", () => {
    const toFrame = project([ticket(159, { labelStep: "framing" }), ticket(11, { kind: "wayfinderMap" })]);
    const framed = (number: number) => (number === 159 ? [159, 11] : [11, 159]).map((known) => `#${known} : ${known === number ? "En cadrage" : "À cadrer"}`);
    const created = shell('$G issue create --parent 11 --title "Voir"; $G issue edit 11', "https://github.com/moi/projet/issues/159\nhttps://github.com/moi/projet/issues/11\n");

    it("suivent le ticket que l'agent crée, et non celui que la même commande modifie", () => {
      expect(stepNames(toFrame, thread([human("/mattpocock-skills:to-spec la première change spec de la carte"), created]))).toEqual(framed(159));
    });

    it("suivent à la fois le ticket cité plus loin et ceux que l'agent crée", () => {
      const more = shell("gh issue create", "https://github.com/moi/projet/issues/160\n");
      const three = project([ticket(159, { labelStep: "framing" }), ticket(160, { labelStep: "framing" }), ticket(11, { kind: "wayfinderMap" })]);

      expect(stepNames(three, thread([human("/mattpocock-skills:to-spec la première change spec de la carte #11"), created, more])).sort()).toEqual(["#11 : En cadrage", "#159 : En cadrage", "#160 : En cadrage"]);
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
      ["une commande cite un ticket au début", [human("/to-spec 1"), created]],
      ["une seule de ses commandes cite un ticket au début", [human("/to-spec 1"), human("/to-spec la suite de #2", 2), created]],
      ["le thread n'a pas de commande d'étape", [human("Note cette idée"), created]],
      ["le thread n'a fait qu'un tri", [human("/mattpocock-skills:triage"), created]],
      ["le thread n'a fait qu'un tri, qui cite un ticket plus loin", [human("/mattpocock-skills:triage surtout #11"), created]],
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

    expect(everyWorkstream(readDashboard([blocked], [thread([human("/implement 1")])]))[0]).toMatchObject({ stepName: "En développement", blockedBy: [{ reference: "#5" }] });
  });
});

describe("qui doit agir, et l'action", () => {
  const NOTHING_EXPECTED = { currentSeries: null, guidedReview: null };
  const series = (unansweredCount: number) => ({ sittingExpectation: { ...NOTHING_EXPECTED, currentSeries: { unansweredCount } } });
  const guidedReview = (unjudgedCount: number, reviewPosted = false) => ({ sittingExpectation: { ...NOTHING_EXPECTED, guidedReview: { unjudgedCount, reviewPosted } } });
  const toThread = (label: string, threadId = "thr_1", place = "conversation") => ({ label, target: { kind: "thread", threadId, place } });
  const toGithub = (label: string, path: string) => ({ label, target: { kind: "github", url: `https://github.com/moi/projet/${path}` } });
  const cards = (project: DashboardProject, ...threads: DashboardThread[]) =>
    everyWorkstream(readDashboard([project], threads)).map(({ reference, whoActs, detail, action }) => ({ reference, whoActs, detail, action }));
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

  it("ouvre le thread enfant qui pose une question, à tout niveau, sauf si son parent en pose une aussi", () => {
    const child = (id: string, parentId: string, facts: Partial<DashboardThread> = {}) => thread([], { id, parentId, working: true, summary: null, ...facts });
    const asking = { hasPendingInteraction: true };
    const parent = grilling(series(2));

    expect(cards(framing, parent, child("enfant", "thr_1", asking))).toMatchObject([{ whoActs: "human", detail: "L'agent attend ta réponse", action: toThread("Répondre", "enfant") }]);
    expect(cards(framing, parent, child("enfant", "thr_1"), child("petit-enfant", "enfant", asking))).toMatchObject([{ action: toThread("Répondre", "petit-enfant") }]);
    expect(cards(framing, child("enfant", "thr_1", asking), { ...parent, ...asking })).toMatchObject([{ action: toThread("Répondre") }]);
  });

  it("ne compte d'un thread enfant que sa question, et non sa série", () => {
    const child = thread([], { id: "enfant", parentId: "thr_1", ...series(2) });

    expect(cards(framing, grilling(), child)).toMatchObject([{ detail: "Le thread s'est arrêté", action: toThread("Ouvrir le thread") }]);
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
    expect(cards(framing, old, recent, working, awaiting)).toMatchObject([{ whoActs: "human", action: toThread("Répondre", "attend", "currentSeries") }]);
  });

  it("laisse à l'agent le chantier où il travaille, quand le thread qui attend l'humain ne s'occupe pas de l'étape", () => {
    const developing = thread([human("/implement 1", 2)], { id: "dev", working: true });

    expect(cards(framing, grilling(series(2)), developing)).toMatchObject([{ whoActs: "agent", action: toThread("Ouvrir le thread", "dev") }]);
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
    ])("mais pas quand %s du projet travaille déjà : l'humain peut le mettre en file", (_, command, detail) => {
      const both = project([ticket(1), ticket(2)], [pullRequest(9, { closes: [2] }), pullRequest(10, { conflicting: true })]);
      const held = cards(both, thread([human(command)], { working: true })).filter(({ action }) => action?.label === "Mettre en file");

      expect(held).toEqual([
        { reference: "PR #10", whoActs: "human", detail, action: { label: "Mettre en file", target: { kind: "launch", request: { projectId: "proj_1", workstreamId: "proj_1/10", step: "rework" } } } },
        { reference: "#1", whoActs: "human", detail, action: { label: "Mettre en file", target: { kind: "launch", request: { projectId: "proj_1", workstreamId: "proj_1/1", step: "development" } } } },
      ]);
    });

    it("ne propose la file ni pour un thread arrêté, ni pour un autre projet, ni pour une autre étape", () => {
      const both = project([ticket(1), ticket(2)]);
      const labelOfFirst = (project: DashboardProject, ...threads: DashboardThread[]) => cards(project, ...threads).find(({ reference }) => reference === "#1")!.action?.label;

      expect(labelOfFirst(both, developing())).toBe("Mettre en file");
      expect(labelOfFirst(both, developing({ working: false }))).toBe("Développer");
      expect(labelOfFirst(both, developing({ projectId: "proj_2" }))).toBe("Développer");
      expect(labelOfFirst(project([ticket(1, { labelStep: "framing" }), ticket(2)]), developing())).toBe("Cadrer");
    });
  });
});

describe("un thread qui attend une limite d'usage", () => {
  const both = project([ticket(1), ticket(2)]);
  const usageLimited = (facts: Partial<DashboardThread> = {}) => thread([human("/implement 1")], { usageLimitRetryAt: 5000, ...facts });
  const shown = (...threads: DashboardThread[]) => Object.fromEntries(everyWorkstream(readDashboard([both], threads)).map((workstream) => [workstream.reference, workstream]));
  const request = (number: number) => ({ projectId: "proj_1", workstreamId: `proj_1/${number}`, step: "development" as const });

  it("compte comme un thread qui travaille : il garde l'étape, ne se relance pas et occupe la place de développement", () => {
    const { "#1": own, "#2": other } = shown(usageLimited());

    expect(own).toMatchObject({ stepName: "En développement", whoActs: "waiting", detail: null, action: { label: "Ouvrir le thread" }, secondAction: null, usageLimitRetryAt: 5000 });
    expect(readLaunch(both, [usageLimited()], request(1))).toEqual({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" });
    expect(other).toMatchObject({ whoActs: "human", action: { label: "Mettre en file" }, detail: "Développement de #1 en cours sur le projet", usageLimitRetryAt: null });
    expect(readLaunch(both, [usageLimited()], request(2))).toEqual({ kind: "mustQueue" });
  });

  it("donne l'heure de son enfant qui attend, la plus proche s'il y en a plusieurs, mais aucune tant que l'un d'eux travaille ou qu'il est archivé", () => {
    const parent = (facts: Partial<DashboardThread> = {}) => usageLimited({ usageLimitRetryAt: null, ...facts });
    const child = (id: string, usageLimitRetryAt: number | null, working = false) => thread([], { id, parentId: "thr_1", usageLimitRetryAt, working });
    const retryAt = (...threads: DashboardThread[]) => shown(...threads)["#1"]!.usageLimitRetryAt;

    expect(retryAt(parent(), child("a", 9000), child("b", 7000))).toBe(7000);
    expect(retryAt(parent(), child("a", 9000), child("b", null, true))).toBeNull();
    expect(retryAt(usageLimited({ working: true }))).toBeNull();
    expect(retryAt(usageLimited({ archived: true }))).toBeNull();
  });

  it("le dit à la place de l'étape dans la colonne de cette étape", () => {
    const details = (...threads: DashboardThread[]) => readDashboard([both], threads).kanban.flatMap(({ cards }) => cards.map(({ detail }) => detail));

    expect(details(usageLimited())).toEqual([null]);
    expect(details(usageLimited({ usageLimitRetryAt: null, working: true }))).toEqual(["En développement"]);
  });

  it("donne aussi son heure sur la page du chantier, et au tri du projet", () => {
    expect(readWorkstreamPage(both, [usageLimited()], 1, { tickets: [], failure: null }, NOW)).toMatchObject({ page: { workstream: { usageLimitRetryAt: 5000 }, threads: [{ state: "working", usageLimitRetryAt: 5000 }] } });
    expect(readDashboard([both], [thread([human("/triage")], { usageLimitRetryAt: 5000 })]).backlog[0]!.projectTriages).toMatchObject([{ working: true, usageLimitRetryAt: 5000 }]);
  });
});

describe("un échec", () => {
  const SERIES = { currentSeries: { unansweredCount: 2 }, guidedReview: null };
  const ready = project([ticket(1)]);
  const conflicting = project([ticket(1)], [pullRequest(9, { conflicting: true, closes: [1] })]);
  const toReview = project([ticket(1)], [pullRequest(9, { closes: [1] })]);
  const toSlice = project([ticket(1, { kind: "changeSpec" })]);
  const framing = project([ticket(1, { labelStep: "framing" })]);
  const toTriage = project([ticket(1, { labelStep: "triage" })]);
  const stoppedOn = (command: string, facts: Partial<DashboardThread> = {}) => thread([human(command), agent("Les tests n'ont pas pu tourner.")], facts);
  const only = (project: DashboardProject, ...threads: DashboardThread[]) => everyWorkstream(readDashboard([project], threads))[0]!;
  const reported = { failureReported: true };

  it.each<[string, DashboardProject, string, Partial<DashboardThread>, string | null]>([
    ["un découpage arrêté", toSlice, "/to-tickets 1", {}, "Cadrage"],
    ["un développement arrêté", ready, "/implement 1", {}, "Développement"],
    ["une reprise arrêtée", conflicting, "/rework-pr 9", {}, "Reprise"],
    ["un cadrage arrêté", framing, "/grill-with-docs 1", {}, null],
    ["l'écriture arrêtée d'une change spec, pas encore découpée", toSlice, "/to-spec 1", {}, null],
    ["le découpage arrêté d'un ticket qui n'est pas une change spec", framing, "/to-tickets 1", {}, null],
    ["une revue arrêtée", toReview, "/guided-review 9", {}, null],
    ["un tri arrêté", toTriage, "/triage 1", {}, null],
    ["un cadrage dont bb signale l'échec", framing, "/grill-with-docs 1", reported, "Cadrage"],
    ["une revue dont bb signale l'échec", toReview, "/guided-review 9", reported, "Revue"],
    ["un tri dont bb signale l'échec", toTriage, "/triage 1", reported, "Tri"],
    ["un développement qui travaille", ready, "/implement 1", { working: true }, null],
    ["un développement qui attend une réponse", ready, "/implement 1", { sittingExpectation: SERIES }, null],
    ["un développement qui attend une limite d'usage", ready, "/implement 1", { ...reported, usageLimitRetryAt: 5000 }, null],
    ["un développement que bb peut encore relancer", ready, "/implement 1", { ...reported, mayBeRetried: true }, null],
    ["un développement archivé", ready, "/implement 1", { archived: true }, null],
    ["un développement qui a mené à une pull request prête", toReview, "/implement 1", {}, null],
  ])("se dit, ou non, pour %s", (_, project, command, facts, brokenOff) => {
    expect(only(project, stoppedOn(command, facts)).brokenOff).toBe(brokenOff);
  });

  it("attend que GitHub soit relu depuis l'arrêt du thread, même si bb le signale", () => {
    for (const facts of [{}, reported]) expect(only({ ...ready, outdated: true }, stoppedOn("/implement 1", facts))).toMatchObject({ brokenOff: null, detail: "Le thread s'est arrêté" });
  });

  it("attend aussi quand c'est un enfant du thread que bb peut encore relancer", () => {
    expect(only(ready, stoppedOn("/implement 1"), thread([], { id: "enfant", parentId: "thr_1", ...reported, mayBeRetried: true })).brokenOff).toBeNull();
  });

  it.each<[string, DashboardProject, string, Step]>([
    ["un cadrage", framing, "/grill-with-docs 1", "framing"],
    ["une revue", toReview, "/guided-review 9", "review"],
    ["un développement", ready, "/implement 1", "development"],
  ])("ne laisse pas relancer %s que bb peut encore relancer seul : deux threads mèneraient la même étape", (_, project, command, step) => {
    const request = { projectId: "proj_1", workstreamId: "proj_1/1", step };
    const retried = stoppedOn(command, { ...reported, mayBeRetried: true });

    expect(only(project, retried)).toMatchObject({ whoActs: "human", detail: "Le thread s'est arrêté, bb peut encore le relancer", action: { label: "Ouvrir le thread" }, secondAction: null });
    expect(readLaunch(project, [retried], request)).toEqual({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" });
    expect(only(project, { ...retried, mayBeRetried: false }).secondAction).toMatchObject({ target: { kind: "launch" } });
  });

  it("ne laisse pas non plus relancer l'étape quand un autre thread, arrêté pour de bon depuis, s'en est occupé aussi", () => {
    const retried = stoppedOn("/grill-with-docs 1", { ...reported, mayBeRetried: true });
    const stopped = stoppedOn("/grill-with-docs 1", { id: "thr_2", lastActiveAt: 9 });

    expect(only(framing, retried, stopped)).toMatchObject({ detail: "Le thread s'est arrêté, bb peut encore le relancer", secondAction: null });
    expect(readLaunch(framing, [retried, stopped], { projectId: "proj_1", workstreamId: "proj_1/1", step: "framing" })).toMatchObject({ kind: "refused" });
  });

  it("ne se dit pas d'une change spec dont tous les sous-tickets sont fermés : son développement est allé au bout, sauf si bb signale son échec", () => {
    const finished = project([ticket(1, { kind: "changeSpec", subTicketCount: 2 })]);

    expect(only(finished, stoppedOn("/implement-spec 1")).brokenOff).toBeNull();
    expect(only(finished, stoppedOn("/implement-spec 1", reported)).brokenOff).toBe("Développement");
  });

  it("se dit aussi, signalé par bb, d'une revue dont la review n'est pas postée, que l'action ouvre encore", () => {
    const crashed = stoppedOn("/guided-review 9", { ...reported, sittingExpectation: { currentSeries: null, guidedReview: { unjudgedCount: 0, reviewPosted: false } } });

    expect(only(toReview, crashed)).toMatchObject({ brokenOff: "Revue", detail: "« Les tests n'ont pas pu tourner. »", action: { label: "Relire" } });
  });

  it("laisse le chantier à son étape, à l'humain, avec la fin du message seule et de quoi relancer", () => {
    expect(only(project([ticket(1, { kind: "batch" })]), stoppedOn("/implement 1"))).toMatchObject({
      stepName: "En développement",
      whoActs: "human",
      detail: "« Les tests n'ont pas pu tourner. »",
      action: { label: "Ouvrir le thread" },
      secondAction: { label: "Relancer" },
    });
  });

  it.each([
    ["le dernier paragraphe, sans son Markdown", "Fait.\n\n## Suite\n\n- **Unity** ne répond pas,\n- voir [#12](https://github.com/moi/projet/issues/12) et `npm test`.\n", "« Unity ne répond pas, voir #12 et npm test. »"],
    ["la fin d'un long paragraphe, coupée entre deux mots", `${"début ".repeat(40)}${"fin ".repeat(35).trim()}`, `« … ${"fin ".repeat(35).trim()} »`],
    ["la raison, et non la commande qui la suit", "Plus de place sur le disque.\n\nPour relancer :\n\n```bash\n/mattpocock-skills:implement 1\n```", "« Plus de place sur le disque. »"],
    ["la raison, même quand la commande est dans son paragraphe", "Plus de place sur le disque. Relance avec\n`/implement 1`", "« Plus de place sur le disque. Relance avec »"],
    ["une phrase qui s'ouvre sur une commande", "Bilan.\n\n`/implement 1` s'est arrêté : plus de place.", "« /implement 1 s'est arrêté : plus de place. »"],
    ["rien d'un message sans texte", "---\n", "Le thread s'est arrêté"],
  ])("montre %s", (_, message, detail) => {
    expect(only(ready, thread([human("/implement 1"), agent(message)])).detail).toBe(detail);
  });
});

describe("le lancement d'une étape", () => {
  const request = (step: Step, number = 1) => ({ projectId: "proj_1", workstreamId: `proj_1/${number}`, step });
  const actions = (project: DashboardProject) => workstreams(project).map(({ action }) => action);
  const framing = project([ticket(1, { labelStep: "framing" })]);
  /** Le message d'une étape que l'agent mène sans l'humain : la commande, puis ce que le dashboard lui demande. */
  const decidingAlone = (command: string) =>
    `${command}\n\nTranche seul, sans me poser de question. Si tu découpes, publie les tickets sans attendre mon accord. Rapporte tes choix sur la pull request ou en commentaire de la change spec. Ne t'arrête que dans les cas où le framework met un ticket de côté, ou si du travail risque d'être perdu.`;

  it.each<[string, DashboardProject, Step, number, string, string, string]>([
    ["un ticket à cadrer", framing, "framing", 1, "Cadrer", "/mattpocock-skills:grill-with-docs 1", "Cadrage · #1 Ticket 1"],
    ["une carte wayfinder", project([ticket(1, { kind: "wayfinderMap" })]), "framing", 1, "Continuer", "/mattpocock-skills:wayfinder 1", "Cadrage · #1 Ticket 1"],
    ["une change spec à découper", project([ticket(1, { kind: "changeSpec" })]), "framing", 1, "Découper", decidingAlone("/mattpocock-skills:to-tickets 1"), "Cadrage · #1 Ticket 1"],
    ["une pull request sans ticket", project([], [pullRequest(9)]), "review", 9, "Relire", "/charlouze-skills:guided-review 9", "Revue · PR #9 Pull request 9"],
    ["la pull request d'un ticket", project([ticket(1)], [pullRequest(9, { closes: [1] })]), "review", 1, "Relire", "/charlouze-skills:guided-review 9", "Revue · #1 Ticket 1"],
    ["la pull request de deux tickets", project([ticket(1), ticket(2)], [pullRequest(9, { closes: [1, 2] })]), "review", 1, "Relire", "/charlouze-skills:guided-review 9", "Revue · #1, #2 Pull request 9"],
    ["un ticket à développer", project([ticket(1)]), "development", 1, "Développer", decidingAlone("/mattpocock-skills:implement 1"), "Développement · #1 Ticket 1"],
    ["un lot", project([ticket(1, { kind: "batch", subTicketCount: 2 }), ticket(2, { parent: 1 })]), "development", 1, "Développer", decidingAlone("/mattpocock-skills:implement 1"), "Développement · #1 Ticket 1"],
    ["une change spec découpée", project([ticket(1, { kind: "changeSpec", subTicketCount: 2 }), ticket(2, { parent: 1 })]), "development", 1, "Développer", decidingAlone("/mattpocock-skills:implement-spec 1"), "Développement · #1 Ticket 1"],
    ["une pull request en brouillon de deux tickets", project([ticket(1), ticket(2)], [pullRequest(9, { draft: true, closes: [2, 1] })]), "development", 1, "Relancer", decidingAlone("/mattpocock-skills:implement 1 2"), "Développement · #1, #2 Pull request 9"],
    ["une pull request en brouillon d'une change spec", project([ticket(1, { kind: "changeSpec", subTicketCount: 1 }), ticket(2, { parent: 1 })], [pullRequest(9, { draft: true, closes: [2] })]), "development", 1, "Relancer", decidingAlone("/mattpocock-skills:implement-spec 1"), "Développement · #1 Ticket 1"],
    ["une pull request en conflit", project([ticket(1), ticket(2)], [pullRequest(9, { conflicting: true, closes: [1, 2] })]), "rework", 1, "Reprendre", decidingAlone("/charlouze-skills:rework-pr 9"), "Reprise · #1, #2 Pull request 9"],
    ["une reprise restée en brouillon, sans ticket", project([], [pullRequest(9, { draft: true, lastReview: "changesRequested", discussion: unanswered })]), "rework", 9, "Relancer", decidingAlone("/charlouze-skills:rework-pr 9"), "Reprise · PR #9 Pull request 9"],
  ])("envoie la commande, seule sur sa ligne, et nomme le thread, pour %s", (_, project, step, number, label, message, threadTitle) => {
    expect(actions(project)).toEqual([{ label, target: { kind: "launch", request: request(step, number) } }]);
    expect(readLaunch(project, [], request(step, number))).toEqual({ kind: "allowed", message, threadTitle });
  });

  it.each<[Step, DashboardProject, string]>([
    ["framing", project([ticket(1, { kind: "changeSpec" }), ticket(2)]), "En cadrage"],
    ["development", project([ticket(1), ticket(2)]), "En développement"],
    ["rework", project([ticket(1), ticket(2)], [pullRequest(9, { conflicting: true, closes: [1] })]), "En reprise"],
  ])("rattache à son seul chantier le thread qui reçoit la commande et la demande de trancher seul : %s", (step, project, stepName) => {
    const launched = readLaunch(project, [], request(step));
    const own = thread([human(launched.kind === "allowed" ? launched.message : "")], { working: true });

    expect(stepNames(project, own).sort()).toEqual([`#1 : ${stepName}`, "#2 : Prêt à développer"]);
  });

  it("est refusé quand le chantier n'est plus à l'étape que voyait l'humain, ou plus là", () => {
    const reviewed = project([ticket(1)], [pullRequest(9, { closes: [1] })]);

    expect(readLaunch(reviewed, [], request("framing"))).toEqual({ kind: "refused", reason: "le chantier a changé d'étape, il est maintenant « À relire »" });
    expect(readLaunch(framing, [], request("framing", 4))).toEqual({ kind: "refused", reason: "ce chantier n'est plus au dashboard" });
  });

  it("est refusé quand un thread s'occupe déjà de l'étape, sauf s'il s'est arrêté sans rien attendre ou s'il est archivé", () => {
    const grilling = [human("/grill-with-docs 1")];
    const refused = { kind: "refused", reason: "un thread s'occupe déjà de cette étape" };

    expect(readLaunch(framing, [thread(grilling, { working: true })], request("framing"))).toEqual(refused);
    expect(readLaunch(framing, [thread(grilling, { hasPendingInteraction: true })], request("framing"))).toEqual(refused);
    expect(readLaunch(framing, [thread(grilling)], request("framing"))).toMatchObject({ kind: "allowed" });
    expect(readLaunch(framing, [thread(grilling, { archived: true })], request("framing"))).toMatchObject({ kind: "allowed" });
  });

  it("n'est ni proposé ni permis quand le projet ne se lit pas, même s'il s'est déjà lu", () => {
    const unreadable = { ...framing, failure: "quotaExhausted" as const };

    expect(actions(unreadable)).toEqual([null]);
    expect(readLaunch(unreadable, [], request("framing"))).toEqual({ kind: "refused", reason: "son projet ne se lit pas : le quota de GitHub est épuisé" });
  });

  it("ne se demande pas pour le tri d'un seul chantier", () => {
    expect(readLaunch(project([ticket(1, { labelStep: "triage" })]), [], request("triage"))).toEqual({ kind: "refused", reason: "cette étape ne se lance pas d'ici" });
  });

  describe("que donne un thread arrêté", () => {
    /** Le dernier message d'un vrai thread. */
    const realMessage = (threadId: string) => agent(readFileSync(new URL(`./fixtures/message-${threadId}.assistant.txt`, import.meta.url), "utf8"));
    const placed = (project: DashboardProject, number: number, ...threads: DashboardThread[]) => everyWorkstream(readDashboard([project], threads)).find(({ id }) => id === `proj_1/${number}`)!;
    const opening = (threadId = "thr_1") => ({ label: "Ouvrir le thread", target: { kind: "thread", threadId, place: "conversation" } });
    /** L'action et l'action seconde du chantier, puis la première ligne de ce que lancerait le serveur. */
    const offered = (project: DashboardProject, number: number, step: Step, ...threads: DashboardThread[]) => {
      const { action, secondAction } = placed(project, number, ...threads);
      const permission = readLaunch(project, threads, request(step, number));
      return [action?.label, secondAction?.label, permission.kind === "allowed" ? permission.message.split("\n")[0] : permission.kind === "refused" ? permission.reason : permission.kind];
    };
    const changeSpec = (number: number) => project([ticket(number, { kind: "changeSpec" })]);

    it("passe devant l'ouverture du thread : une change spec publiée se découpe, son thread de cadrage encore ouvert", () => {
      const framed = thread([human("/to-spec 159"), realMessage("thr_s7zrjtay5p")]);

      expect(placed(changeSpec(159), 159, framed)).toMatchObject({ action: { label: "Découper", target: { kind: "launch", request: request("framing", 159) } }, secondAction: opening() });
      expect(readLaunch(changeSpec(159), [framed], request("framing", 159))).toEqual({ kind: "allowed", message: decidingAlone("/mattpocock-skills:to-tickets 159"), threadTitle: "Cadrage · #159 Ticket 159" });
    });

    it("part avec tous ses arguments : une carte wayfinder mène à l'écriture de sa change spec", () => {
      const wayfinderMap = project([ticket(11, { kind: "wayfinderMap" })]);
      const command = "/mattpocock-skills:to-spec la deuxième change spec de la carte #11, « Lancer pour de bon », à partir des réponses de #154, #145, #146, #147 et #149, et de ce que la première (#159) a livré. Avant le brouillon, demande-moi ce que l'usage de la première a montré.";

      expect(offered(wayfinderMap, 11, "framing", thread([human("/wayfinder 11 154"), realMessage("thr_njp3xi38ty")]))).toEqual(["Écrire", "Ouvrir le thread", command]);
    });

    it("est celle de l'étape du chantier, parmi les deux du message", () => {
      const triaged = thread([human("/triage #283 #287 #289"), realMessage("thr_z4utnnc4ir")]);

      expect(offered(project([], [pullRequest(289)]), 289, "review", triaged)).toEqual(["Relire", "Ouvrir le thread", "/charlouze-skills:guided-review 289"]);
      expect(offered(project([ticket(283), ticket(287)]), 283, "development", triaged)).toEqual(["Développer", "Ouvrir le thread", "/mattpocock-skills:implement #283 #287"]);
    });

    it("n'existe pas quand le message n'en cite que dans ses phrases", () => {
      expect(offered(project([ticket(12, { labelStep: "framing" })]), 12, "framing", thread([human("/grill-with-docs 12"), realMessage("thr_cmswpaushx")]))).toEqual(["Ouvrir le thread", "Cadrer", "/mattpocock-skills:grill-with-docs 12"]);
    });

    it.each<[string, string, string]>([
      ["la première, quand deux conviennent", "/to-tickets 1 en trois tickets\n/to-tickets 1", "/to-tickets 1 en trois tickets"],
      ["celle qui suit une commande d'une autre étape", "/implement-spec 1\n  /to-tickets #1\r\n", "/to-tickets #1"],
      ["celle qui suit une commande pour un autre chantier", "/to-tickets 2\n/to-tickets https://github.com/moi/projet/issues/1", "/to-tickets https://github.com/moi/projet/issues/1"],
    ])("est %s", (_, message, command) => {
      expect(offered(changeSpec(1), 1, "framing", thread([human("/to-spec 1"), agent(message)]))).toEqual(["Découper", "Ouvrir le thread", command]);
    });

    it.each<[string, string]>([
      ["est d'une autre étape", "/implement-spec 1"],
      ["cite un autre chantier", "/to-spec 2"],
      ["cite le même numéro d'un autre dépôt", "/to-spec https://github.com/moi/autre/issues/1"],
      ["ne cite rien", "/to-spec"],
      ["n'ouvre pas sa ligne", "Lance /to-spec 1"],
    ])("n'existe pas quand la commande %s", (_, message) => {
      expect(offered(changeSpec(1), 1, "framing", thread([human("/grill-with-docs 1"), agent(message)]))).toEqual(["Ouvrir le thread", "Découper", "/mattpocock-skills:to-tickets 1"]);
    });

    const draft = project([ticket(1)], [pullRequest(9, { draft: true, closes: [1] })]);
    it.each<[string, DashboardProject, Step, string, string, string]>([
      ["un développement qui commence", project([ticket(1)]), "development", "/triage 1", "/implement 1 sans toucher au serveur", "Développer"],
      ["un développement arrêté", project([ticket(1)]), "development", "/implement 1", "/implement 1 sans toucher au serveur", "Relancer"],
      ["un développement resté en brouillon", draft, "development", "/triage 1", "/implement 1", "Relancer"],
      ["une reprise", project([ticket(1)], [pullRequest(9, { conflicting: true, closes: [1] })]), "rework", "/guided-review 9", "/rework-pr 9", "Reprendre"],
      ["le tri d'un seul ticket", project([ticket(1, { labelStep: "triage" }), ticket(2, { labelStep: "triage" })]), "triage", "/grill-with-docs 1", "/triage 1", "Trier"],
      ["une carte wayfinder", project([ticket(1, { kind: "wayfinderMap" })]), "framing", "/wayfinder 1", "/wayfinder 1 154", "Continuer"],
      ["un grilling", changeSpec(1), "framing", "/triage 1", "/grill-with-docs 1", "Cadrer"],
    ])("donne son libellé à l'action : %s", (_, project, step, received, given, label) => {
      expect(offered(project, 1, step, thread([human(received), agent(given)]))).toEqual([label, "Ouvrir le thread", given]);
    });

    it("vient du thread qu'ouvrirait l'action s'il s'occupe de l'étape, sinon du dernier actif qui en donne une", () => {
      const giving = (id: string, received: string, given: string, lastActiveAt: number) => thread([human(received), agent(given)], { id, lastActiveAt });
      const ready = project([ticket(1)]);
      const old = giving("vieux", "/triage 1", "/implement 1 à l'ancienne", 1);
      const recent = giving("récent", "/grill-with-docs 1", "/implement 1 comme convenu", 2);
      const silent = giving("muet", "/grill-with-docs 1", "Rien à lancer", 3);

      expect(offered(ready, 1, "development", old, recent, silent)).toEqual(["Développer", "Ouvrir le thread", "/implement 1 comme convenu"]);
      expect(placed(ready, 1, old, recent, silent).secondAction).toEqual(opening("récent"));
      const developing = thread([human("/implement 1", 2), agent("Je m'arrête là")], { id: "dev" });
      expect(offered(ready, 1, "development", recent, developing)).toEqual(["Ouvrir le thread", "Relancer", "/mattpocock-skills:implement 1"]);
    });

    it.each<[string, Partial<DashboardThread>, unknown[]]>([
      ["travaille encore", { working: true }, ["Ouvrir le thread", undefined, "un thread s'occupe déjà de cette étape"]],
      ["attend l'humain", { hasPendingInteraction: true }, ["Répondre", undefined, "un thread s'occupe déjà de cette étape"]],
      ["est archivé", { archived: true }, ["Découper", undefined, "/mattpocock-skills:to-tickets 1"]],
    ])("ne compte pas tant que le thread %s", (_, facts, expected) => {
      const entries = [human("/to-spec 1"), agent("/to-tickets 1 en trois tickets")];

      // Résumé comme s'il était arrêté : son état peut changer avant son résumé.
      expect(offered(changeSpec(1), 1, "framing", { ...thread(entries), ...facts })).toEqual(expected);
    });

    it("ne lève pas ce qui empêche de lancer le chantier", () => {
      const giving = thread([human("/to-tickets 1"), agent("/implement-spec 1")]);
      const sliced = { kind: "changeSpec" as const, subTicketCount: 1 };
      const sub = ticket(2, { parent: 1 });
      const blocked = project([ticket(1, { ...sliced, blockers: [{ reference: "#3", url: "u3", open: true }] }), sub]);

      expect(offered(blocked, 1, "development", giving)).toEqual([undefined, undefined, "il est bloqué par #3"]);
      expect(offered(project([ticket(1, sliced)]), 1, "development", giving)).toEqual(["Voir le ticket", undefined, "tous ses sous-tickets sont fermés"]);
      expect(offered({ ...project([ticket(1, sliced), sub]), failure: "noAnswer" }, 1, "development", giving)).toEqual([undefined, undefined, expect.stringMatching(/^son projet ne se lit pas/)]);
      expect(offered(project([], [pullRequest(9, { draft: true })]), 9, "development", thread([human("/triage 9"), agent("/implement 9")]))).toEqual([undefined, undefined, "cette étape ne se lance pas d'ici"]);
      const other = thread([human("/implement 4")], { id: "autre", working: true });
      expect(placed(project([ticket(1, sliced), sub, ticket(4)]), 1, giving, other)).toMatchObject({ whoActs: "human", action: { label: "Mettre en file" }, secondAction: opening() });
    });
  });

  describe("d'un développement ou d'une reprise", () => {
    const developing = thread([human("/implement 2")], { id: "autre", working: true });
    /** Le chantier de #1, ou de la seule pull request. */
    const firstWorkstream = (project: DashboardProject, ...threads: DashboardThread[]) => {
      const all = everyWorkstream(readDashboard([project], threads));
      return all.find(({ id }) => id === "proj_1/1") ?? all[0]!;
    };
    const offeredLabels = ({ action, secondAction }: Workstream) => [action, secondAction].flatMap((offered) => offered?.label ?? []);

    it("attend la fin de l'autre développement ou de l'autre reprise du projet", () => {
      const both = project([ticket(1), ticket(2)]);

      expect(readLaunch(both, [developing], request("development"))).toEqual({ kind: "mustQueue" });
      expect(readLaunch(both, [{ ...developing, working: false }], request("development"))).toMatchObject({ kind: "allowed" });
      expect(readLaunch(both, [{ ...developing, projectId: "proj_2" }], request("development"))).toMatchObject({ kind: "allowed" });
      expect(readLaunch(project([ticket(1), ticket(2)], [pullRequest(9, { draft: true, closes: [2] })]), [], request("development"))).toMatchObject({ kind: "allowed" });
    });

    it("est refusé tant que le chantier est bloqué", () => {
      const blocked = project([ticket(1, { blockers: [{ reference: "#3", url: "u3", open: true }, { reference: "#4", url: "u4", open: true }] })]);

      expect(firstWorkstream(blocked)).toMatchObject({ whoActs: "waiting", action: null, secondAction: null });
      expect(readLaunch(blocked, [], request("development"))).toEqual({ kind: "refused", reason: "il est bloqué par #3, #4" });
      const stopped = thread([human("/implement 1")]);
      expect(firstWorkstream(blocked, stopped)).toMatchObject({ action: { label: "Ouvrir le thread" }, secondAction: null });
      expect(readLaunch(blocked, [stopped], request("development"))).toEqual({ kind: "refused", reason: "il est bloqué par #3, #4" });
    });

    it.each(["changeSpec", "batch"] as const)("laisse place au ticket sur GitHub quand tous les sous-tickets sont fermés : %s", (kind) => {
      const finished = project([ticket(1, { kind, subTicketCount: 2 }), ticket(2)]);
      const action = { label: "Voir le ticket", target: { kind: "github", url: "https://github.com/moi/projet/issues/1" } };

      // Un autre développement n'y change rien : il n'y a rien à lancer.
      for (const threads of [[], [developing]]) expect(firstWorkstream(finished, ...threads)).toMatchObject({ whoActs: "human", detail: expect.stringMatching(/^Tous ses sous-tickets sont fermés · /), action, secondAction: null });
      expect(readLaunch(finished, [], request("development"))).toEqual({ kind: "refused", reason: "tous ses sous-tickets sont fermés" });
      const stopped = thread([human("/implement 1")]);
      expect(firstWorkstream(finished, stopped)).toMatchObject({ detail: expect.stringMatching(/^Le thread s'est arrêté · tous ses sous-tickets sont fermés · /), action: { label: "Ouvrir le thread" }, secondAction: null });
      expect(readLaunch(finished, [stopped], request("development"))).toEqual({ kind: "refused", reason: "tous ses sous-tickets sont fermés" });
    });

    it.each(["changeSpec", "batch"] as const)("ne propose pas non plus de le cadrer quand il revient à l'humain : %s", (kind) => {
      const finished = project([ticket(1, { kind, subTicketCount: 2, labelStep: "framing" })]);

      expect(firstWorkstream(finished).action).toMatchObject({ label: "Voir le ticket" });
      expect(readLaunch(finished, [], request("framing"))).toEqual({ kind: "refused", reason: "tous ses sous-tickets sont fermés" });
    });

    const ready = project([ticket(1), ticket(2)]);
    const draft = project([ticket(1), ticket(2)], [pullRequest(9, { draft: true, closes: [1] })]);
    const draftWithoutTicket = project([], [pullRequest(9, { draft: true })]);
    const conflicting = project([], [pullRequest(9, { conflicting: true })]);
    const series = { sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } };
    it.each<[string, DashboardProject, DashboardThread[], string[], string | null]>([
      ["un développement arrêté", ready, [thread([human("/implement 1")])], ["Ouvrir le thread", "Relancer"], "Le thread s'est arrêté"],
      ["un développement arrêté, sa pull request en brouillon", draft, [thread([human("/implement 1")])], ["Ouvrir le thread", "Relancer"], "Le thread s'est arrêté"],
      ["une reprise arrêtée, même sans ticket", conflicting, [thread([human("/rework-pr 9")])], ["Ouvrir le thread", "Relancer"], "Le thread s'est arrêté"],
      ["un brouillon dont le thread est archivé", draft, [thread([human("/implement 1")], { archived: true })], ["Relancer"], null],
      ["un développement arrêté pendant un autre", ready, [thread([human("/implement 1")]), developing], ["Ouvrir le thread", "Mettre en file"], "Le thread s'est arrêté · développement de #2 en cours sur le projet"],
      ["un brouillon sans thread pendant un autre développement", draft, [developing], ["Mettre en file"], "Développement de #2 en cours sur le projet"],
      ["un ticket dont le tri pose une question, pendant un autre développement", ready, [thread([human("/triage 1")], { working: true, hasPendingInteraction: true }), developing], ["Mettre en file"], "L'agent attend ta réponse · développement de #2 en cours sur le projet"],
      ["un développement qui travaille", ready, [thread([human("/implement 1")], { working: true })], ["Ouvrir le thread"], null],
      ["un développement arrêté sur une série", ready, [thread([human("/implement 1")], series)], ["Répondre"], "Une série de 2 questions t'attend"],
      ["le développement d'une pull request sans ticket", draftWithoutTicket, [], [], null],
      ["le développement d'une pull request sans ticket, pendant un autre", draftWithoutTicket, [developing], [], null],
      ["le développement arrêté d'une pull request sans ticket", draftWithoutTicket, [thread([human("/implement 9")])], ["Ouvrir le thread"], "Le thread s'est arrêté"],
      ["un cadrage arrêté", framing, [thread([human("/grill-with-docs 1")])], ["Ouvrir le thread", "Cadrer"], "Le thread s'est arrêté"],
      ["une revue arrêtée", project([], [pullRequest(9)]), [thread([human("/guided-review 9")])], ["Ouvrir le thread", "Relire"], "Le thread s'est arrêté"],
      ["un tri arrêté", project([ticket(1, { labelStep: "triage" }), ticket(2, { labelStep: "triage" })]), [thread([human("/triage 1")])], ["Ouvrir le thread", "Trier les 2"], "Le thread s'est arrêté"],
      ["un tri arrêté pendant celui du projet", project([ticket(1, { labelStep: "triage" })]), [thread([human("/triage 1")]), thread([human("/triage")], { id: "tri", working: true })], ["Ouvrir le thread"], "Le thread s'est arrêté"],
      ["un développement arrêté dans un projet illisible", { ...ready, failure: "noAnswer" }, [thread([human("/implement 1")])], ["Ouvrir le thread"], "Le thread s'est arrêté"],
    ])("propose de quoi avancer pour %s", (_, project, threads, offered, detail) => {
      expect(offeredLabels(firstWorkstream(project, ...threads))).toEqual(offered);
      expect(firstWorkstream(project, ...threads).detail).toBe(detail);
    });

    it("relance avec la même commande, mais pas tant que le thread travaille", () => {
      const own = thread([human("/implement 1")]);

      expect(readLaunch(ready, [own], request("development"))).toEqual({ kind: "allowed", message: decidingAlone("/mattpocock-skills:implement 1"), threadTitle: "Développement · #1 Ticket 1" });
      expect(readLaunch(ready, [{ ...own, working: true }], request("development"))).toEqual({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" });
      expect(readLaunch(ready, [own, developing], request("development"))).toEqual({ kind: "mustQueue" });
      expect(readLaunch(draftWithoutTicket, [], request("development", 9))).toEqual({ kind: "refused", reason: "cette étape ne se lance pas d'ici" });
    });
  });
});

describe("la file", () => {
  const request = (number: number, step: "development" | "rework" = "development") => ({ projectId: "proj_1", workstreamId: `proj_1/${number}`, step });
  const queued = (number: number, step?: "rework", refusal: string | null = null) => ({ request: request(number, step), refusal });
  /** Trois tickets prêts et une pull request à reprendre, #9, avec cette file. */
  const withQueue = (queuedLaunches: QueuedLaunch[], tickets = [ticket(1), ticket(2), ticket(3)], facts: Partial<DashboardProject> = {}) => project(tickets, [pullRequest(9, { conflicting: true })], { queuedLaunches, ...facts });
  const developing = (facts: Partial<DashboardThread> = {}) => thread([human("/implement 1")], { id: "dev", working: true, ...facts });
  const blockedBy3 = { blockers: [{ reference: "#3", url: "u3", open: true }] };
  const series = { sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } };
  const rows = (project: DashboardProject, ...threads: DashboardThread[]) => readDashboard([project], threads).launchQueues.flatMap(({ workstreams }) => workstreams.map(({ queued, reference }) => [queued?.rank, reference, queued?.reason]));
  /** Le chantier que lance la file, ou `null`. */
  const next = (project: DashboardProject, ...threads: DashboardThread[]) => readLaunchQueue(project, threads).next?.request.workstreamId ?? null;
  const leaving = (project: DashboardProject, ...threads: DashboardThread[]) => readLaunchQueue(project, threads).leaving.map(({ workstreamId }) => workstreamId);

  it("fait passer les reprises avant les développements puis, entre elles comme entre eux, suit l'ordre des lancements", () => {
    const queue = withQueue([queued(3), queued(2), queued(9, "rework")]);

    expect(rows(queue, developing())).toEqual([[1, "PR #9", null], [2, "#3", null], [3, "#2", null]]);
    expect(next(queue)).toBe("proj_1/9");
    expect(readLaunchQueue(queue, []).next).toMatchObject({ launch: { kind: "allowed", message: expect.stringMatching(/^\/charlouze-skills:rework-pr 9\n/), threadTitle: "Reprise · PR #9 Pull request 9" } });
  });

  it("ne lance rien tant qu'un développement travaille, attend une limite d'usage, ou vient de s'arrêter et peut repartir seul", () => {
    const queue = withQueue([queued(2)]);

    expect(next(queue, developing())).toBeNull();
    expect(next(queue, developing({ working: false, usageLimitRetryAt: 5000 }))).toBeNull();
    expect(next(queue, developing({ working: false, mayBeRetried: true }))).toBeNull();
    expect(next(queue, developing({ working: false }), thread([], { id: "enfant", parentId: "dev", summary: null, mayBeRetried: true }))).toBeNull();
    expect(next(queue, developing({ working: false }))).toBe("proj_1/2");
    expect(next(queue, developing({ projectId: "proj_2" }))).toBe("proj_1/2");
  });

  it("ne lance rien sur une lecture dépassée : la suivante dira ce que vient de faire le thread arrêté", () => {
    expect(readLaunchQueue(withQueue([queued(1)], undefined, { outdated: true }), [])).toEqual({ leaving: [], next: null });
  });

  it("laisse un chantier bloqué à son rang, dit ce qui le bloque, et laisse partir le suivant", () => {
    const queue = withQueue([queued(1), queued(2)], [ticket(1, blockedBy3), ticket(2), ticket(3)]);

    expect(rows(queue)).toEqual([[1, "#1", "il est bloqué par #3"], [2, "#2", null]]);
    expect(next(queue)).toBe("proj_1/2");
    expect(leaving(queue)).toEqual([]);
  });

  it.each<[string, Ticket[], DashboardThread[]]>([
    ["il est fini", [ticket(2)], []],
    ["il a changé d'étape", [ticket(1, { labelStep: "framing" }), ticket(2)], []],
    ["un thread s'occupe de son étape et travaille", [ticket(1), ticket(2)], [developing()]],
    ["un thread s'en occupe et attend une limite d'usage", [ticket(1), ticket(2)], [developing({ working: false, usageLimitRetryAt: 5000 })]],
  ])("perd un chantier quand %s", (_, tickets, threads) => {
    const queue = withQueue([queued(1), queued(2)], tickets);

    expect(leaving(queue, ...threads)).toEqual(["proj_1/1"]);
    expect(rows(queue, ...threads)).toEqual([[1, "#2", null]]);
  });

  it("garde le chantier dont le thread de l'étape s'est arrêté, même sur une question", () => {
    expect(leaving(withQueue([queued(1)]), developing({ working: false }))).toEqual([]);
    expect(leaving(withQueue([queued(1)]), developing({ working: false, ...series }))).toEqual([]);
  });

  it("suit un chantier que sa pull request réunit à un autre, et ne le garde qu'une fois", () => {
    const joined = { ...withQueue([queued(1), queued(2)]), lastReading: { kind: "read" as const, tickets: [ticket(1), ticket(2)], pullRequests: [pullRequest(8, { draft: true, closes: [1, 2] })] } };

    expect(rows(joined)).toEqual([[1, "#1, #2", null]]);
    expect(leaving(joined)).toEqual(["proj_1/2"]);
    expect(next(joined)).toBe("proj_1/1");
  });

  it("garde tous les rangs et ne lance rien quand le projet ne se lit pas, et dit pourquoi", () => {
    const queue = withQueue([queued(1), queued(2)], undefined, { failure: "noAnswer" });

    expect(rows(queue)).toEqual([1, 2].map((number) => [number, `#${number}`, "son projet ne se lit pas : GitHub ne répond pas"]));
    expect(readLaunchQueue(queue, [])).toEqual({ leaving: [], next: null });
  });

  it("dit pourquoi bb a refusé le premier, sans rien changer aux rangs", () => {
    const queue = withQueue([queued(1, undefined, "bb a refusé de créer le thread (machine éteinte)"), queued(2)]);

    expect(rows(queue)).toEqual([[1, "#1", "bb a refusé de créer le thread (machine éteinte)"], [2, "#2", null]]);
    expect(next(queue)).toBe("proj_1/1");
  });

  it("propose d'y mettre un chantier tant qu'un développement du projet travaille, puis de l'en retirer", () => {
    const actions = (project: DashboardProject, ...threads: DashboardThread[]) => {
      const { action, secondAction, queued } = everyWorkstream(readDashboard([project], threads)).find(({ id }) => id === "proj_1/2")!;
      return { action, secondAction, queued };
    };
    const withdraw = { label: "Retirer", target: { kind: "withdraw", withdrawal: { projectId: "proj_1", workstreamId: "proj_1/2" } } };

    expect(actions(withQueue([]), developing())).toEqual({ action: { label: "Mettre en file", target: { kind: "launch", request: request(2) } }, secondAction: null, queued: null });
    expect(actions(withQueue([queued(2)]), developing())).toEqual({ action: withdraw, secondAction: null, queued: { rank: 1, reason: null, action: withdraw } });
    // Arrêté ou bloqué, il se retire aussi.
    expect(actions(withQueue([queued(2)]), developing(), thread([human("/implement 2")]))).toMatchObject({ action: { label: "Ouvrir le thread" }, secondAction: withdraw });
    expect(actions(withQueue([queued(2)], [ticket(2, blockedBy3), ticket(3)]))).toMatchObject({ action: withdraw });
    expect(actions(withQueue([queued(2)], undefined, { failure: "noAnswer" }))).toMatchObject({ action: withdraw });
  });

  it("reçoit un lancement tant qu'un développement travaille ou peut repartir seul, ou qu'un autre chantier de la file est prêt à partir, mais pas celui d'un chantier bloqué", () => {
    expect(readLaunch(withQueue([]), [developing()], request(2))).toEqual({ kind: "mustQueue" });
    expect(readLaunch(withQueue([]), [developing({ working: false, mayBeRetried: true })], request(2))).toEqual({ kind: "mustQueue" });
    expect(readLaunch(withQueue([queued(3)]), [], request(2))).toEqual({ kind: "mustQueue" });
    expect(readLaunch(withQueue([queued(3)], [ticket(2), ticket(3, { blockers: [{ reference: "#4", url: "u4", open: true }] })]), [], request(2))).toMatchObject({ kind: "allowed" });
    expect(readLaunch(withQueue([], [ticket(1), ticket(2, blockedBy3)]), [developing()], request(2))).toEqual({ kind: "refused", reason: "il est bloqué par #3" });
  });

  it("n'empêche rien dans un autre projet", () => {
    const other = project([ticket(2)], [], { id: "proj_2", repositoryName: "moi/autre" });

    expect(readLaunch(other, [developing()], { ...request(2), projectId: "proj_2", workstreamId: "proj_2/2" })).toMatchObject({ kind: "allowed" });
    expect(readDashboard([withQueue([queued(2)]), other], [developing()]).launchQueues.map(({ projectId }) => projectId)).toEqual(["proj_1"]);
  });

  it("montre ses chantiers à part des cartes de l'accueil, sauf s'ils attendent l'humain, et les laisse au Backlog", () => {
    const batch = { kind: "changeSpec" as const, subTicketCount: 1 };
    const tickets = [ticket(1), ticket(2, batch), ticket(4, { parent: 2 }), ticket(3)];
    const queue = withQueue([queued(2), queued(3)], tickets);
    const view = readDashboard([queue], [developing()]);

    expect(references(view.awaitingHuman)).toEqual(["PR #9"]);
    expect(references(view.withoutHuman)).toEqual(["#1"]);
    expect(view.kanban.map(({ name, cards, withLaunchQueues }) => [name, references(cards), withLaunchQueues])).toEqual([
      ["Cadrage", [], undefined],
      ["Prêt", [], undefined],
      ["Développement", ["#1"], true],
      ["Revue", ["PR #9"], undefined],
      ["Fusion", [], undefined],
    ]);
    expect(view.onlyInQueueCount).toBe(2);
    expect(view.backlog.map(({ workstreams }) => references(workstreams))).toEqual([["#3"]]);

    const asking = thread([human("/triage 2")], { id: "tri", working: true, hasPendingInteraction: true });
    const awaiting = readDashboard([queue], [developing(), asking]);
    expect(references(awaiting.awaitingHuman)).toEqual(["PR #9", "#2"]);
    expect(awaiting.launchQueues[0]!.workstreams).toHaveLength(2);
    expect(awaiting.onlyInQueueCount).toBe(1);
  });

  describe("met ses chantiers en attente", () => {
    const turn = (project: DashboardProject, ...threads: DashboardThread[]) => everyWorkstream(readDashboard([project], threads)).find(({ id }) => id === "proj_1/2")!.whoActs;
    const own = (facts: Partial<DashboardThread> = {}) => thread([human("/implement 2")], { id: "own", ...facts });

    it("mais pas celui qu'un développement empêche seulement de partir : c'est à l'humain de l'y mettre", () => {
      expect(turn(withQueue([queued(2)]), developing())).toBe("waiting");
      expect(turn(withQueue([]), developing())).toBe("human");
      expect(turn(withQueue([queued(2)]), developing(), own())).toBe("waiting");
    });

    it("sauf si l'un de leurs threads attend une réponse", () => {
      expect(turn(withQueue([queued(2)]), developing(), own(series))).toBe("human");
      expect(turn(withQueue([queued(2)]), developing(), thread([human("/triage 2")], { id: "tri", working: true, hasPendingInteraction: true }))).toBe("human");
      // Ni l'étape, ni au travail : sa réponse n'y change rien.
      expect(turn(withQueue([queued(2)]), developing(), thread([human("/triage 2")], { id: "tri", ...series }))).toBe("waiting");
    });
  });
});

describe("le tri d'un projet", () => {
  const request = { projectId: "proj_1", step: "triage" as const };
  const launch = (label: string) => ({ label, target: { kind: "launch", request } });
  const toTriage = (...numbers: number[]) => project(numbers.map((number) => ticket(number, { labelStep: "triage" })));
  const projectTriages = (projects: DashboardProject[], ...threads: DashboardThread[]) => readDashboard(projects, threads).backlog.find(({ name }) => name === "À trier")?.projectTriages;
  const working = { working: true };
  const triaging = thread([human("/mattpocock-skills:triage")], working);

  it("réunit en une carte par projet ses tickets à trier du Backlog, et les trie tous d'un appui", () => {
    const first = project([ticket(2, { labelStep: "triage", openedAt: 9 }), ticket(3, { labelStep: "triage", openedAt: 5 }), ticket(4)]);
    const second = project([ticket(7, { labelStep: "clarification", lastCommentByHuman: true, openedAt: 1 })], [], { id: "proj_2", name: "autre" });

    expect(projectTriages([first, second])).toEqual([
      {
        projectId: "proj_2",
        projectName: "autre",
        tickets: [{ reference: "#7", url: "https://github.com/moi/projet/issues/7" }],
        working: false,
        usageLimitRetryAt: null,
        whoActs: "human",
        action: { label: "Trier", target: { kind: "launch", request: { ...request, projectId: "proj_2" } } },
      },
      {
        projectId: "proj_1",
        projectName: "projet",
        tickets: [
          { reference: "#3", url: "https://github.com/moi/projet/issues/3" },
          { reference: "#2", url: "https://github.com/moi/projet/issues/2" },
        ],
        working: false,
        usageLimitRetryAt: null,
        whoActs: "human",
        action: launch("Trier les 2"),
      },
    ]);
  });

  it("envoie la commande sans numéro, et nomme le thread par le projet", () => {
    expect(readLaunch(toTriage(1, 2), [], request)).toEqual({ kind: "allowed", message: "/mattpocock-skills:triage", threadTitle: "Tri · projet" });
  });

  it("prend aussi les tickets qu'un thread de cadrage a créés ou cadrés : tous sont au Backlog, aucun à l'accueil", () => {
    const create = (number: number) => shell("gh issue create", `https://github.com/moi/projet/issues/${number}`);
    const creating = thread([human("/grill-with-docs une idée"), create(1), create(2)]);
    const framed = thread([human("/grill-with-docs 3")], { id: "thr_2", archived: true });
    const view = readDashboard([toTriage(1, 2, 3, 4)], [creating, framed]);

    expect(view).toMatchObject({ awaitingHuman: [], withoutHuman: [] });
    expect(view.backlog).toMatchObject([
      { projectTriages: [{ tickets: [{ reference: "#1" }, { reference: "#2" }, { reference: "#3" }, { reference: "#4" }], action: launch("Trier les 4") }] },
    ]);
  });

  it("qui travaille se montre, mène à son thread et n'en laisse pas partir un autre", () => {
    const opened = { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_1", place: "conversation" } };

    expect(projectTriages([toTriage(1, 2)], triaging)).toMatchObject([{ working: true, whoActs: "agent", action: opened }]);
    expect(readLaunch(toTriage(1, 2), [triaging], request)).toEqual({ kind: "refused", reason: "un tri travaille déjà sur ce projet" });
    // Le dernier ticket est trié, mais l'agent n'a pas fini.
    expect(projectTriages([project([])], triaging)).toMatchObject([{ tickets: [], working: true, action: opened }]);
  });

  it("arrêté, mais que bb peut encore relancer seul, n'en laisse pas partir un autre", () => {
    const retried = { ...triaging, working: false, mayBeRetried: true };

    expect(projectTriages([toTriage(1, 2)], retried)).toMatchObject([{ working: true, whoActs: "human", action: { label: "Ouvrir le thread" } }]);
    expect(readLaunch(toTriage(1, 2), [retried], request)).toEqual({ kind: "refused", reason: "bb peut encore relancer le dernier tri de ce projet" });
  });

  it("reste celui du projet quand il cite un ticket au milieu d'une phrase", () => {
    const citing = thread([human("/triage en commençant par #1")], working);

    expect(projectTriages([toTriage(1, 2)], citing)).toMatchObject([{ tickets: [{ reference: "#1" }, { reference: "#2" }], working: true }]);
    expect(readLaunch(toTriage(1, 2), [citing], request)).toEqual({ kind: "refused", reason: "un tri travaille déjà sur ce projet" });
  });

  it("qui pose une question attend l'humain", () => {
    expect(projectTriages([toTriage(1)], { ...triaging, hasPendingInteraction: true })).toMatchObject([{ working: true, whoActs: "human", action: { label: "Répondre" } }]);
  });

  it.each<[string, DashboardThread]>([
    ["arrêté", { ...triaging, working: false }],
    ["archivé", { ...triaging, archived: true }],
    ["d'un autre projet", { ...triaging, projectId: "proj_2" }],
    ["avec un numéro", thread([human("/triage 8")], working)],
    ["suivi d'une autre commande", thread([human("/triage"), human("/implement 8", 2)], working)],
  ])("reste à lancer malgré un tri %s", (_, other) => {
    expect(projectTriages([toTriage(1)], other)).toMatchObject([{ working: false, action: launch("Trier") }]);
    expect(readLaunch(toTriage(1), [other], request)).toMatchObject({ kind: "allowed" });
  });

  it("ne change l'étape d'aucun chantier, et n'empêche pas un développement", () => {
    const tickets = project([ticket(1), ticket(2, { labelStep: "triage" })], [pullRequest(9)]);

    expect(stepNames(tickets, triaging)).toEqual(stepNames(tickets));
    expect(everyWorkstream(readDashboard([tickets], [triaging])).map(({ whoActs }) => whoActs)).toEqual(["human", "human", "human"]);
  });

  it("n'est ni proposé ni permis sans ticket à trier, ou quand le projet ne se lit pas", () => {
    const unreadable = { ...toTriage(1), failure: "quotaExhausted" as const };

    expect(projectTriages([project([ticket(1)])])).toBeUndefined();
    expect(readLaunch(project([ticket(1)]), [], request)).toEqual({ kind: "refused", reason: "il n'y a plus de ticket à trier" });
    expect(projectTriages([unreadable])).toMatchObject([{ action: null }]);
    expect(readLaunch(unreadable, [], request)).toEqual({ kind: "refused", reason: "son projet ne se lit pas : le quota de GitHub est épuisé" });
  });
});

describe("l'accueil et le Backlog", () => {
  const view = (project: DashboardProject, ...threads: DashboardThread[]) => readDashboard([project], threads);
  const columns = ({ kanban }: DashboardView) => Object.fromEntries(kanban.filter(({ cards }) => cards.length > 0).map(({ name, cards }) => [name, references(cards)]));
  const backlog = ({ backlog }: DashboardView) => references(backlog.flatMap(({ workstreams }) => workstreams));
  const working = { working: true };

  describe("un chantier est commencé", () => {
    const toFrame = ticket(1, { labelStep: "framing" });

    it.each<[string, DashboardProject, DashboardThread[]]>([
      ["s'il a une pull request ouverte", project([ticket(1)], [pullRequest(9, { closes: [1] })]), []],
      ["si c'est une carte wayfinder", project([ticket(1, { kind: "wayfinderMap" })]), []],
      ["si c'est une change spec", project([ticket(1, { kind: "changeSpec", subTicketCount: 2 })]), []],
      ["si un thread s'occupe de son étape", project([ticket(1)]), [thread([human("/implement 1")])]],
      ["si un thread l'a déjà cadré, même archivé depuis", project([ticket(1)]), [thread([human("/grill-with-docs 1")], { archived: true })]],
      ["si un thread l'a créé en le cadrant, puis est passé à la suite", project([ticket(1)]), [thread([human("/grill-with-docs une idée"), shell("gh issue create", "https://github.com/moi/projet/issues/1"), human("/implement 1", 2)], { archived: true })]],
    ])("%s", (_, project, threads) => {
      expect(backlog(view(project, ...threads))).toEqual([]);
      expect(references(everyWorkstream(view(project, ...threads)))).toEqual(["#1"]);
    });

    it.each<[string, DashboardProject, DashboardThread[]]>([
      ["un ticket que rien n'a commencé", project([toFrame]), []],
      ["un lot", project([ticket(1, { kind: "batch", subTicketCount: 2 })]), []],
      ["un ticket dont le développement est archivé", project([ticket(1)]), [thread([human("/implement 1")], { archived: true })]],
      ["un ticket développé par un thread qui a cadré autre chose", project([ticket(1)]), [thread([human("/grill-with-docs une idée"), human("/implement 1", 2)], { archived: true })]],
      ["un ticket de suite, créé par un thread qui en développe un autre", project([ticket(1)]), [thread([human("/grill-with-docs une idée"), human("/implement 2", 2), shell("gh issue create", "https://github.com/moi/projet/issues/1")], { archived: true })]],
      ["un ticket seulement trié par un thread qui en a cadré un autre", project([toFrame]), [thread([human("/triage 1 2"), human("/grill-with-docs 2", 2)], { archived: true })]],
      ["un ticket à trier, même si un thread l'a trié", project([ticket(1, { labelStep: "triage" })]), [thread([human("/triage 1")])]],
    ])("mais pas %s", (_, project, threads) => {
      expect(backlog(view(project, ...threads))).toEqual(["#1"]);
      expect(view(project, ...threads)).toMatchObject({ awaitingHuman: [], withoutHuman: [] });
    });
  });

  // Une pull request par étape, et de quoi la mener.
  const everyStep = project(
    [ticket(1, { kind: "wayfinderMap" }), ticket(2, { labelStep: "triage" }), ticket(3, { labelStep: "clarification" }), ticket(4, { kind: "changeSpec", subTicketCount: 1, updatedAt: 2 }), ticket(5, { parent: 4 })],
    [pullRequest(10, { draft: true }), pullRequest(11), pullRequest(12, { conflicting: true }), pullRequest(13, { lastReview: "approved" })],
  );
  const alreadyFramed = thread([human("/grill-with-docs 2 3")], { archived: true });

  it("montre sur téléphone ce qui attend l'humain, du plus proche au plus loin de la fusion", () => {
    expect(references(view(everyStep, alreadyFramed).awaitingHuman)).toEqual(["PR #13", "PR #12", "PR #11", "PR #10", "#4", "#1", "#3"]);
  });

  it("met à part sur téléphone ce qui avance sans lui ou patiente", () => {
    const reviewing = thread([human("/guided-review 11")], { id: "revue", usageLimitRetryAt: 5000 });
    const { awaitingHuman, withoutHuman } = view(everyStep, alreadyFramed, reviewing, thread([human("/implement 10")], { id: "dev", ...working }));

    expect(references(withoutHuman)).toEqual(["PR #11", "PR #10"]);
    expect(references(awaitingHuman)).toEqual(["PR #13", "PR #12", "#4", "#1", "#3"]);
  });

  it("range sur bureau tous les chantiers commencés, les reprises avec les revues, ceux à préciser avec les cadrages", () => {
    const toDevelop = thread([human("/implement 10")], { id: "dev", ...working });

    expect(columns(view(everyStep, alreadyFramed, toDevelop))).toEqual({
      Cadrage: ["#1", "#3"],
      Prêt: ["#4"],
      Développement: ["PR #10"],
      Revue: ["PR #12", "PR #11"],
      Fusion: ["PR #13"],
    });
  });

  it("dit sur bureau l'étape que la colonne ne dit pas", () => {
    const details = view(everyStep, alreadyFramed).kanban.flatMap(({ cards }) => onlyWorkstreams(cards).map(({ reference, detail }) => [reference, detail]));

    expect(Object.fromEntries(details)).toMatchObject({ "#1": "Carte wayfinder", "#3": "À préciser", "PR #11": "À relire", "PR #12": "À reprendre", "PR #13": "Approuvée" });
  });

  describe("à une même étape", () => {
    const maps = (...updates: number[]) => project(updates.map((updatedAt, index) => ticket(index + 1, { kind: "wayfinderMap", updatedAt })));

    it("fait passer l'humain, puis l'agent, puis l'attente, avant l'ancienneté", () => {
      const blockers = [{ reference: "#99", url: "u", open: true }];
      const specs = project([1, 2, 3].map((number) => ticket(number, { kind: "changeSpec", subTicketCount: 1, updatedAt: number, blockers: number === 1 ? blockers : [] })));
      const threads = [thread([human("/implement 2")], { id: "a", ...working, lastActiveAt: 5 }), thread([human("/implement 3")], { id: "b", lastActiveAt: 9 })];

      expect(columns(view(specs, ...threads))).toEqual({ Prêt: ["#1"], Développement: ["#3", "#2"] });
      expect(references(view(specs, ...threads).withoutHuman)).toEqual(["#2", "#1"]);
    });

    it("à égalité, fait passer celui qui n'a pas bougé depuis le plus longtemps", () => {
      expect(references(view(maps(30, 10, 20)).awaitingHuman)).toEqual(["#2", "#3", "#1"]);
      expect(columns(view(maps(30, 10, 20)))).toEqual({ Cadrage: ["#2", "#3", "#1"] });
    });

    it("lit l'ancienneté dans le thread qui mène l'étape, plutôt que sur GitHub", () => {
      const leading = thread([human("/wayfinder 2")], { lastActiveAt: 40 });
      const former = thread([human("/implement 3")], { id: "b", lastActiveAt: 50 });

      expect(references(view(maps(30, 10, 20), leading, former).awaitingHuman)).toEqual(["#3", "#1", "#2"]);
    });

    it("lit l'ancienneté de la pull request plutôt que du ticket", () => {
      const tickets = [ticket(1, { updatedAt: 1 }), ticket(2, { updatedAt: 2 })];
      const pullRequests = [pullRequest(8, { closes: [1], updatedAt: 20 }), pullRequest(9, { closes: [2], updatedAt: 10 })];

      expect(references(view(project(tickets, pullRequests)).awaitingHuman)).toEqual(["#2", "#1"]);
    });
  });

  it("range le Backlog par étape, du ticket le plus ancien au plus récent, tous projets confondus", () => {
    const first = project([ticket(1, { openedAt: 30 }), ticket(2, { labelStep: "framing" }), ticket(3, { labelStep: "triage" })]);
    const second = project([ticket(7, { openedAt: 20, updatedAt: 99 }), ticket(8, { labelStep: "clarification" })], [], { id: "proj_2" });

    expect(readDashboard([first, second], []).backlog.map(({ name, workstreams }) => [name, workstreams.map(({ id }) => id)])).toEqual([
      ["À trier", ["proj_1/3"]],
      ["À préciser", ["proj_2/8"]],
      ["À cadrer", ["proj_1/2"]],
      ["Prêts à développer", ["proj_2/7", "proj_1/1"]],
    ]);
  });
});

describe("un thread sans chantier commencé", () => {
  const threadCards = (view: DashboardView) => [...view.awaitingHuman, ...view.withoutHuman].filter((card) => "threadId" in card);
  const columnsOf = ({ kanban }: DashboardView) => kanban.filter(({ cards }) => cards.some((card) => "threadId" in card)).map(({ name }) => name);
  const toConversation = (label: string) => ({ label, target: { kind: "thread", threadId: "thr_1", place: "conversation" } });
  const working = { working: true };
  const framing = (facts: Partial<DashboardThread>) => thread([human("/grill-with-docs une idée")], { title: "Une idée", ...facts });

  it("se montre à son nom tant qu'il travaille, parmi les chantiers de son étape, et son action l'ouvre", () => {
    const view = readDashboard([project([])], [framing(working)]);

    expect(view.awaitingHuman).toEqual([]);
    expect(view.withoutHuman).toEqual([{ threadId: "thr_1", projectName: "projet", title: "Une idée", whoActs: "agent", detail: null, usageLimitRetryAt: null, action: toConversation("Ouvrir le thread"), stepName: "En cadrage" }]);
    expect(columnsOf(view)).toEqual(["Cadrage"]);
  });

  it("se montre aussi tant qu'il attend une limite d'usage, avec l'heure où bb le relancera", () => {
    expect(readDashboard([project([])], [framing({ usageLimitRetryAt: 5000 })]).withoutHuman).toMatchObject([{ threadId: "thr_1", whoActs: "waiting", usageLimitRetryAt: 5000 }]);
  });

  it("est à l'humain quand il attend sa réponse, et l'action l'y mène, même arrêté", () => {
    const view = readDashboard([project([])], [framing({ sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } })]);

    expect(view.withoutHuman).toEqual([]);
    expect(view.awaitingHuman).toMatchObject([
      { whoActs: "human", detail: "Une série de 2 questions t'attend", action: { label: "Répondre", target: { kind: "thread", threadId: "thr_1", place: "currentSeries" } } },
    ]);
  });

  it.each<[string, DashboardProject, DashboardThread]>([
    ["il s'est arrêté sans rien attendre", project([]), framing({})],
    ["il est archivé", project([]), framing({ archived: true, hasPendingInteraction: true })],
    ["il a gagné un chantier", project([ticket(1)]), { ...framing(working), summary: summarizeThread([human("/grill-with-docs une idée"), shell("gh issue create", "https://github.com/moi/projet/issues/1")], working) }],
    ["il n'a pas reçu de commande d'étape", project([]), thread([human("Note cette idée")], working)],
    ["son projet n'est pas au dashboard", project([], [], { lastReading: { kind: "withoutFramework" } }), framing(working)],
    ["son projet n'a pas encore été lu", project([], [], { lastReading: null }), framing(working)],
  ])("ne se montre pas quand %s", (_, project, thread) => {
    expect(threadCards(readDashboard([project], [thread]))).toEqual([]);
  });

  it("se voit encore quand son ticket est déjà fermé", () => {
    const view = readDashboard([project([ticket(2)])], [thread([human("/implement 1")], working)]);

    expect(threadCards(view)).toMatchObject([{ title: "Un thread", stepName: "En développement" }]);
    expect(columnsOf(view)).toEqual(["Développement"]);
  });

  it("ne se montre qu'une fois quand son chantier est dans un autre projet", () => {
    const elsewhere = project([], [], { id: "proj_2", repositoryName: "moi/autre" });
    const attached = thread([human("/implement https://github.com/moi/projet/issues/1")], { projectId: "proj_2", ...working });

    expect(threadCards(readDashboard([project([ticket(1)]), elsewhere], [attached]))).toEqual([]);
  });

  it("se montre avec les cadrages quand il trie tout le projet", () => {
    const view = readDashboard([project([ticket(1, { labelStep: "triage" })])], [thread([human("/triage")], working)]);

    expect(threadCards(view)).toMatchObject([{ whoActs: "agent", stepName: "Tri" }]);
    expect(columnsOf(view)).toEqual(["Cadrage"]);
    expect(view.kanban[0]!.cards).toMatchObject([{ detail: "Tri" }]);
  });

  it.each<[string, DashboardThread, string]>([
    ["le tri d'un ticket", thread([human("/triage 1")], { working: true, hasPendingInteraction: true }), "Tri"],
    [
      "le cadrage qui a créé un ticket à trier",
      thread([human("/grill-with-docs une idée"), shell("gh issue create", "https://github.com/moi/projet/issues/1")], { sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } }),
      "En cadrage",
    ],
  ])("se montre aussi quand son seul chantier est au Backlog, pour que l'humain voie ce qu'attend %s", (_, awaiting, stepName) => {
    const view = readDashboard([project([ticket(1, { labelStep: "triage" })])], [awaiting]);

    expect(view.awaitingHuman).toMatchObject([{ threadId: "thr_1", stepName, action: { label: "Répondre" } }]);
    expect(columnsOf(view)).toEqual(["Cadrage"]);
  });
});

describe("une revue guidée dont la review n'est pas postée", () => {
  const reviewing = (command: string) => thread([human(command)], { working: true, sittingExpectation: { currentSeries: null, guidedReview: { unjudgedCount: 2, reviewPosted: false } } });
  const awaiting = (project: DashboardProject, command = "/guided-review 9") => readDashboard([project], [reviewing(command)]).awaitingHuman.filter(({ detail }) => detail?.startsWith("Revue prête"));

  it("n'attend plus l'humain une fois sa pull request fermée", () => {
    expect(awaiting(project([], [pullRequest(9)]))).toHaveLength(1);
    expect(awaiting(project([], [pullRequest(8)]))).toEqual([]);
  });

  it("n'attend plus l'humain une fois fermée la pull request qu'a créée son thread, quand la commande n'en cite pas", () => {
    const created = { ...reviewing("/guided-review"), summary: summarizeThread([human("/implement ce plan"), shell("gh pr create", "https://github.com/moi/projet/pull/9"), human("/guided-review", 2)], { working: true }) };

    expect(readDashboard([project([], [pullRequest(9)])], [created]).awaitingHuman).toMatchObject([{ reference: "PR #9", action: { label: "Relire" } }]);
    expect(readDashboard([project([])], [created])).toMatchObject({ awaitingHuman: [], withoutHuman: [{ whoActs: "agent" }] });
  });

  it("ne garde pas à l'écran son thread arrêté, une fois la pull request fermée", () => {
    const stopped = { ...reviewing("/guided-review 9"), working: false };

    expect(readDashboard([project([], [pullRequest(8)])], [stopped])).toMatchObject({ awaitingHuman: [{ reference: "PR #8" }], withoutHuman: [] });
  });

  it.each<[string, DashboardProject, string?]>([
    ["le projet n'a pas pu être relu", project([], [], { failure: "noAnswer" })],
    ["sa dernière lecture est plus ancienne que la commande", project([], [], { readAt: 0 })],
    ["rien ne dit quelle est sa pull request", project([]), "/guided-review"],
    ["elle cite un ticket ouvert", project([ticket(9)])],
  ])("attend encore l'humain quand %s", (_, project, command) => {
    expect(awaiting(project, command)).toHaveLength(1);
  });
});

describe("la page d'un chantier", () => {
  const noneClosed: ClosedSubTickets = { tickets: [], failure: null };
  const page = (project: DashboardProject, number: number, { threads = [], closed = noneClosed }: { threads?: DashboardThread[]; closed?: ClosedSubTickets } = {}) => {
    const reading = readWorkstreamPage(project, threads, number, closed, NOW);
    if (reading.kind !== "read") throw new Error(`pas de page : ${reading.kind}`);
    return reading.page;
  };
  const closedSubTicket = (number: number, facts = {}) => ({ number, title: `Ticket ${number}`, url: `u${number}`, kind: null, ...facts });
  const changeSpec = ticket(1, { kind: "changeSpec", subTicketCount: 6 });

  it.each<[string, DashboardProject, number, object]>([
    [
      "avec sous-tickets et pull request",
      project([changeSpec, ticket(2, { parent: 1 })], [pullRequest(9, { closes: [1], draft: true })]),
      1,
      {
        workstream: { reference: "#1", stepName: "En développement", detail: null },
        kindName: "Change spec",
        links: [
          { name: "La change spec", detail: "#1", label: "Lire", url: "https://github.com/moi/projet/issues/1" },
          { name: "La pull request", detail: "#9 · brouillon", label: "Voir", url: "https://github.com/moi/projet/pull/9" },
        ],
      },
    ],
    ["d'un ticket seul", project([ticket(1)]), 1, { kindName: "Ticket", tickets: [], threads: [], links: [{ name: "Le ticket", detail: "#1" }] }],
    ["d'une pull request sans ticket", project([], [pullRequest(9)]), 9, { workstream: { reference: "PR #9" }, kindName: "Pull request", tickets: [], links: [{ name: "La pull request", detail: "#9 · prête" }] }],
    [
      "de deux tickets que réunit une pull request",
      project([ticket(1), ticket(2)], [pullRequest(9, { closes: [1, 2] })]),
      1,
      { kindName: "Tickets", tickets: [{ reference: "#1", state: "inPullRequest" }, { reference: "#2" }], links: [{ name: "Le ticket", detail: "#1 · Ticket 1" }, { name: "Le ticket", detail: "#2 · Ticket 2" }, { name: "La pull request" }] },
    ],
  ])("se lit pour un chantier %s", (_, project, number, expected) => {
    expect(page(project, number)).toMatchObject(expected);
  });

  it("met d'abord les tickets où il manque une réponse, et les fermés en dernier", () => {
    const tickets = [
      changeSpec,
      ticket(2, { parent: 1, blockers: [{ reference: "#3", url: "u3", open: true }, { reference: "#8", url: "u8", open: false }] }),
      ticket(3, { parent: 1 }),
      ticket(4, { parent: 1 }),
      ticket(5, { parent: 1, labelStep: "clarification" }),
      ticket(6, { parent: 1, labelStep: "clarification", lastCommentByHuman: true }),
    ];
    const { tickets: shown } = page(project(tickets, [pullRequest(9, { closes: [1, 4], draft: true })]), 1, { closed: { tickets: [closedSubTicket(7)], failure: null } });

    expect(shown.map(({ reference, state, detail }) => [reference, state, detail])).toEqual([
      ["#5", "awaitingAnswer", "il manque ta réponse"],
      ["#3", "open", null],
      ["#6", "open", null],
      ["#2", "open", "après #3"],
      ["#4", "inPullRequest", "dans la pull request"],
      ["#7", "closed", "fermé"],
    ]);
  });

  it("laisse une change spec fermée hors des tickets de sa carte wayfinder, comme une ouverte", () => {
    const map = project([ticket(1, { kind: "wayfinderMap", subTicketCount: 3 }), ticket(2, { kind: "changeSpec", parent: 1 })]);

    expect(page(map, 1, { closed: { tickets: [closedSubTicket(3, { kind: "changeSpec" }), closedSubTicket(4)], failure: null } }).tickets.map(({ reference }) => reference)).toEqual(["#4"]);
  });

  it("garde les tickets ouverts, et dit que les fermés manquent encore ou ne se lisent pas", () => {
    const read = project([changeSpec, ticket(2, { parent: 1 })]);

    expect(page(read, 1, { closed: { tickets: null, failure: null } })).toMatchObject({ tickets: [{ reference: "#2" }], closedSubTicketsPending: true, closedSubTicketsFailure: null });
    expect(page(read, 1, { closed: { tickets: null, failure: "noAnswer" } })).toMatchObject({ tickets: [{ reference: "#2" }], closedSubTicketsPending: false, closedSubTicketsFailure: "noAnswer" });
  });

  it("montre ses threads, archivés compris, du dernier actif au plus ancien, et ce que fait chacun", () => {
    const threads = [
      thread([human("/grill-with-docs 1")], { id: "archivé", archived: true, lastActiveAt: 9 }),
      thread([human("/implement 2")], { id: "arrêté", lastActiveAt: 2 }),
      thread([human("/implement-spec 1")], { id: "travaille", title: "Développement", working: true, lastActiveAt: 3 }),
      thread([human("/to-spec 1")], { id: "attend", lastActiveAt: 4, sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } }),
      thread([human("/implement 7")], { id: "sur un ticket fermé", archived: true, lastActiveAt: 1 }),
      thread([human("/implement 8")], { id: "d'un autre chantier" }),
      thread([], { id: "enfant", parentId: "travaille" }),
    ];

    const { threads: shown } = page(project([changeSpec, ticket(2, { parent: 1 }), ticket(8)]), 1, { threads, closed: { tickets: [closedSubTicket(7)], failure: null } });

    expect(shown.map(({ id, state, place }) => [id, state, place])).toEqual([
      ["archivé", "archived", "conversation"],
      ["attend", "awaitingHuman", "currentSeries"],
      ["travaille", "working", "conversation"],
      ["arrêté", "stopped", "conversation"],
      ["sur un ticket fermé", "archived", "conversation"],
    ]);
    expect(shown[2]).toMatchObject({ title: "Développement", lastActiveAt: 3 });
  });

  it("montre le dernier message de l'agent dans le thread arrêté le plus récemment, même archivé", () => {
    const framing = thread([human("/to-spec 1"), agent("Première question"), agent("Change spec publiée"), shell("gh issue view 1", "")], { id: "cadrage", lastActiveAt: 2 });
    const slicing = thread([human("/to-tickets 1"), agent("Découpée en **5** tickets")], { id: "découpage", archived: true, lastActiveAt: 3 });
    const working = thread([human("/implement-spec 1"), agent("Je lis la spec")], { id: "développement", working: true, lastActiveAt: 4 });
    const foreign = thread([human("/implement 8"), agent("Fini")], { id: "autre", lastActiveAt: 5 });
    const lastAgentMessage = (...threads: DashboardThread[]) => page(project([changeSpec, ticket(8)]), 1, { threads }).lastAgentMessage;

    expect(lastAgentMessage(framing, foreign)).toBe("Change spec publiée");
    expect(lastAgentMessage(slicing, framing, working)).toBe("Découpée en **5** tickets");
    expect(lastAgentMessage(working, foreign)).toBeNull();
    expect(lastAgentMessage()).toBeNull();
  });

  it("se retrouve par chacun de ses tickets et par sa pull request, pour qu'une adresse gardée serve encore", () => {
    const joined = project([ticket(1), ticket(2), ticket(3, { parent: 2 })], [pullRequest(9, { closes: [1, 2] })]);

    expect([1, 2, 3, 9].map((number) => page(joined, number).workstream.id)).toEqual(Array(4).fill("proj_1/1"));
  });

  it("dit que le chantier n'est plus au dashboard, mais pas avant d'avoir lu son projet", () => {
    const read = (project: DashboardProject) => readWorkstreamPage(project, [], 4, noneClosed, NOW);

    expect(read(project([ticket(1)]))).toEqual({ kind: "gone" });
    expect(read(project([], [], { lastReading: { kind: "withoutFramework" } }))).toEqual({ kind: "gone" });
    expect(read(project([], [], { lastReading: null }))).toEqual({ kind: "unread", failure: null });
    expect(read(project([], [], { lastReading: null, failure: "noAnswer" }))).toEqual({ kind: "unread", failure: "noAnswer" });
  });

  it("dit de quels tickets lire les sous-tickets fermés : ceux qui en ont", () => {
    const read = project([changeSpec, ticket(2), ticket(3, { kind: "batch", subTicketCount: 1 })], [pullRequest(9, { closes: [1, 2, 3] })]);

    expect(mainTicketsWithSubTickets(read, 1)).toEqual([1, 3]);
    expect(mainTicketsWithSubTickets(project([ticket(1)]), 1)).toEqual([]);
    expect(mainTicketsWithSubTickets(read, 4)).toEqual([]);
  });
});

it("le résumé d'un thread qui travaille ne change pas à chaque message de l'agent", () => {
  const entries = [human("/implement 1"), agent("Je commence")];

  expect(summarizeThread([...entries, agent("Je continue")], { working: true })).toEqual(summarizeThread(entries, { working: true }));
});

describe("les chantiers finis", () => {
  /** Un projet où se sont lus ces tickets et ces pull requests, et où ces tickets sont ouverts. */
  const withClosed = (found: TicketOrPullRequest[], open: Ticket[] = []) => project(open, [], { closed: { found, inProgress: false, failure: null } });
  const on = (command: string, facts: Partial<DashboardThread> = {}) => thread([human(command), agent("Fini")], facts);
  const finished = (project: DashboardProject, ...threads: DashboardThread[]) => references(readDashboard([project], threads).finishedWorkstreams.workstreams);
  const readPage = (project: DashboardProject, number: number, ...threads: DashboardThread[]) => readWorkstreamPage(project, threads, number, { tickets: [], failure: null }, NOW);

  it.each<[string, TicketOrPullRequest[], string, string[]]>([
    ["par son ticket", [closedTicket(1)], "/implement 1", ["#1"]],
    ["par sa pull request, sans ticket", [closedPullRequest(9)], "/rework-pr 9", ["PR #9"]],
    ["par le ticket que ferme sa pull request", [closedPullRequest(9, [1]), closedTicket(1)], "/rework-pr 9", ["#1"]],
    ["par son parent", [closedTicket(2, { parent: 1 }), closedTicket(1, { kind: "changeSpec" })], "/implement 2", ["#1"]],
    ["une change spec, et non la carte wayfinder dont elle vient", [closedTicket(2, { kind: "changeSpec", parent: 1 }), closedTicket(1, { kind: "wayfinderMap" })], "/implement-spec 2", ["#2"]],
  ])("se reconnaissent : %s", (_, found, command, expected) => {
    expect(finished(withClosed(found), on(command))).toEqual(expected);
  });

  it("ne comptent ni un sous-ticket fermé dont le parent est ouvert, ni une pull request fermée dont le ticket est ouvert", () => {
    expect(finished(withClosed([closedTicket(2, { parent: 1 }), closedPullRequest(9, [1])], [ticket(1, { kind: "batch", subTicketCount: 1 })]), on("/implement 2 9"))).toEqual([]);
  });

  it("attendent d'en savoir plus quand le parent, ou le ticket de la pull request, n'est pas encore lu", () => {
    expect(finished(withClosed([closedTicket(2, { parent: 1 }), closedPullRequest(9, [3])]), on("/implement 2 9"))).toEqual([]);
  });

  it("ont eu au moins un thread, archivé ou non", () => {
    const project = withClosed([closedTicket(1), closedTicket(2)]);

    expect(finished(project, on("/implement 1", { archived: true }))).toEqual(["#1"]);
    expect(finished(project)).toEqual([]);
  });

  it("restent 15 jours, du dernier fini au plus ancien, et leur page avec eux", () => {
    const project = withClosed([closedTicket(1, { closedAt: NOW - 15 * DAY }), closedTicket(2, { closedAt: NOW - 15 * DAY - 1 }), closedTicket(3, { closedAt: NOW - DAY })]);
    const threads = on("/implement 1 2 3");

    expect(finished(project, threads)).toEqual(["#3", "#1"]);
    expect(readPage(project, 1, threads)).toMatchObject({ kind: "read" });
    expect(readPage(project, 2, threads)).toEqual({ kind: "gone" });
  });

  it("sont finis quand se ferme leur pull request, si leur ticket l'était déjà : elle était un chantier à elle seule", () => {
    const project = withClosed([closedTicket(1, { closedAt: NOW - 20 * DAY }), closedPullRequest(9, [1], NOW - DAY), closedTicket(2, { closedAt: NOW - 2 * DAY })]);

    expect(finished(project, on("/implement 1 2"))).toEqual(["#1", "#2"]);
  });

  it("peuvent manquer tant qu'un thread du projet n'est pas résumé", () => {
    const unread = on("/implement 1", { summary: null });

    expect(readDashboard([project([])], [unread]).finishedWorkstreams.pending).toBe(true);
    expect(readPage(project([]), 1, unread)).toEqual({ kind: "unread", failure: null });
    expect(readDashboard([project([])], [{ ...unread, id: "parent", projectId: "ailleurs" }, { ...unread, id: "enfant", parentId: "parent" }]).finishedWorkstreams.pending).toBe(false);
  });

  it("redeviennent des chantiers ordinaires quand leur ticket est rouvert", () => {
    const view = readDashboard([withClosed([closedTicket(1)], [ticket(1)])], [on("/implement 1")]);

    expect(view.finishedWorkstreams.workstreams).toEqual([]);
    expect(references(everyWorkstream(view))).toEqual(["#1"]);
  });

  it("ne changent rien à l'accueil ni au Backlog, et n'ont pas d'action", () => {
    const view = readDashboard([withClosed([closedTicket(1, { kind: "changeSpec" })])], [on("/implement-spec 1")]);

    expect(everyWorkstream(view)).toEqual([]);
    expect(view.finishedWorkstreams).toEqual({
      workstreams: [expect.objectContaining({ id: "proj_1/1", projectName: "projet", title: "Ticket 1", stepName: "Fini", detail: "Change spec", action: null, secondAction: null })],
      pending: false,
      unreadable: [],
    });
  });

  it("disent ce qui se lit encore, et ce qui ne se lit pas", () => {
    const reading = project([], [], { closed: { found: [], inProgress: true, failure: null } });
    const failed = project([], [], { closed: { found: [], inProgress: false, failure: "noAnswer" } });

    expect(readDashboard([reading], []).finishedWorkstreams).toEqual({ workstreams: [], pending: true, unreadable: [] });
    expect(readDashboard([failed], []).finishedWorkstreams).toEqual({ workstreams: [], pending: false, unreadable: [{ id: "proj_1", name: "projet", failure: "noAnswer" }] });
    expect(readPage(reading, 1)).toEqual({ kind: "unread", failure: null });
    expect(readPage(failed, 1)).toEqual({ kind: "unread", failure: "noAnswer" });
  });

  it("gardent leur page : dernier message, tickets fermés, threads et liens, par chacun de leurs numéros", () => {
    const project = withClosed([closedTicket(1, { kind: "changeSpec" }), closedTicket(2, { parent: 1 }), closedPullRequest(9, [1])]);
    const threads = [on("/implement-spec 1", { id: "développement", lastActiveAt: 2 }), on("/rework-pr 9", { id: "reprise", archived: true, lastActiveAt: 3 }), on("/implement 8", { id: "autre" })];
    const reading = readWorkstreamPage(project, threads, 1, { tickets: [{ number: 2, title: "Ticket 2", url: "u2", kind: null }], failure: null }, NOW);

    expect(reading).toMatchObject({
      kind: "read",
      page: {
        workstream: { reference: "#1", stepName: "Fini", detail: null, action: null, secondAction: null },
        kindName: "Change spec",
        lastAgentMessage: "Fini",
        tickets: [{ reference: "#2", state: "closed" }],
        threads: [{ id: "reprise", state: "archived" }, { id: "développement", state: "stopped" }],
        links: [
          { name: "La change spec", detail: "#1", label: "Lire" },
          { name: "La pull request", detail: "#9 · fermée", label: "Voir" },
        ],
      },
    });
    for (const number of [2, 9]) expect(readPage(project, number, ...threads)).toMatchObject({ page: { workstream: { id: "proj_1/1" } } });
    expect(mainTicketsWithSubTickets(project, 9)).toEqual([1]);
  });

  describe("se lisent par leurs numéros", () => {
    it("ceux auxquels un thread est rattaché et qui ne sont plus ouverts, une fois", () => {
      const toRead = closedNumbersToRead(withClosed([closedTicket(3)], [ticket(1)]), [on("/implement 1 2 3"), on("/rework-pr 2", { id: "thr_2", archived: true })]);

      expect(toRead).toEqual([2]);
    });

    it("puis le parent d'un ticket fermé et les tickets que ferme une pull request", () => {
      expect(closedNumbersToRead(withClosed([closedTicket(2, { parent: 1 }), closedPullRequest(9, [3, 2])]), [on("/implement 2 9")])).toEqual([1, 3]);
    });

    it("mais pas le parent d'une change spec, qui est toujours un ticket principal", () => {
      expect(closedNumbersToRead(withClosed([closedTicket(2, { kind: "changeSpec", parent: 1 })]), [on("/implement-spec 2")])).toEqual([]);
    });

    it("mais pas avant d'avoir lu le projet", () => {
      expect(closedNumbersToRead(project([], [], { lastReading: null }), [on("/implement 1")])).toEqual([]);
    });
  });
});

describe("l'archivage après un lancement", () => {
  const opened = project([ticket(1), ticket(2), ticket(3, { kind: "changeSpec", subTicketCount: 2 }), ticket(4, { parent: 3 })], [pullRequest(9, { closes: [1] })], {
    closed: { found: [closedTicket(5, { parent: 3 }), closedTicket(6), closedPullRequest(8, [2])], inProgress: false, failure: null },
  });
  const launched = thread([human("/implement 1", 9)], { id: "nouveau", working: true });
  /** Les candidats à l'archivage, une fois lancée l'étape de #`number`. */
  const left = (number: number, threads: DashboardThread[], projects = [opened]) => threadsLeftByLaunch(projects, [launched, ...threads], { projectId: "proj_1", workstreamId: `proj_1/${number}`, step: "development" }, "nouveau").map(({ threadId }) => threadId);

  it("prend les threads arrêtés du chantier, pas ceux d'un autre, sans chantier ou pas encore lus, ni celui qui vient de partir", () => {
    const threads = [
      thread([human("/grill-with-docs 1")], { id: "cadrage" }),
      thread([human("/guided-review 9")], { id: "revue" }),
      thread([human("/grill-with-docs 2")], { id: "autre" }),
      thread([human("Bonjour")], { id: "sans commande" }),
      thread([human("/triage")], { id: "tri du projet" }),
      thread([], { id: "pas lu", summary: null }),
    ];

    expect(left(1, threads)).toEqual(["cadrage", "revue"]);
    expect(threadsLeftByLaunch([opened], [{ ...launched, working: false }], { projectId: "proj_1", workstreamId: "proj_1/1", step: "development" }, "nouveau")).toEqual([]);
  });

  it("prend aussi ceux d'un sous-ticket, même fermé, et d'une pull request fermée du chantier", () => {
    expect(left(3, [thread([human("/implement 4")], { id: "ouvert" }), thread([human("/implement 5")], { id: "fermé" })])).toEqual(["ouvert", "fermé"]);
    expect(left(2, [thread([human("/guided-review 8")])])).toEqual(["thr_1"]);
  });

  it("retrouve le chantier que sa pull request réunit à un autre", () => {
    const joined = project([ticket(1), ticket(2)], [pullRequest(9, { closes: [1, 2] })]);

    expect(left(2, [thread([human("/grill-with-docs 1")])], [joined])).toEqual(["thr_1"]);
  });

  it("prend celui qui n'est rattaché, pour le reste, qu'à un chantier fini ou écarté par le tri", () => {
    const withSetAside = project([ticket(1), ticket(7, { setAside: true })], [], { closed: opened.closed });

    expect(left(1, [thread([human("/implement 1 6 7")])], [withSetAside])).toEqual(["thr_1"]);
  });

  const child = (facts: Partial<DashboardThread>) => thread([], { id: "enfant", parentId: "thr_1", summary: null, ...facts });
  /** Ce qui s'est lu de `thr_1`, que rien n'empêche d'archiver. */
  const check = (facts: Partial<ArchiveCheck> = {}): ArchiveCheck => ({ threadId: "thr_1", archivedTogether: ["thr_1"], keptOpen: false, hiddenThreadWorking: false, worktrees: [], ...facts });
  const framed = (facts: Partial<DashboardThread> = {}, command = "/grill-with-docs 1") => thread([human(command)], facts);
  it.each<[string, DashboardThread[], DashboardProject[]?]>([
    ["qui travaille", [framed({ working: true })]],
    ["dont un enfant travaille", [framed(), child({ working: true })]],
    ["qui attend une limite d'usage", [framed({ usageLimitRetryAt: NOW })]],
    ["que bb peut encore relancer", [framed({ mayBeRetried: true })]],
    ["qui attend une réponse à une question", [framed({ hasPendingInteraction: true })]],
    ["dont un enfant attend une réponse", [framed(), child({ hasPendingInteraction: true })]],
    ["qui attend une réponse à une série", [framed({ sittingExpectation: { currentSeries: { unansweredCount: 2 }, guidedReview: null } })]],
    ["dont la review n'est pas postée", [framed({ sittingExpectation: { currentSeries: null, guidedReview: { unjudgedCount: 0, reviewPosted: false } } }, "/guided-review 9")]],
    ["épinglé", [framed({ pinned: true })]],
    ["dont un enfant est épinglé, qui partirait avec lui", [framed(), child({ pinned: true })]],
    ["déjà archivé", [framed({ archived: true })]],
    ["rattaché aussi à un autre chantier qui n'est pas fini", [framed({}, "/implement 1 2")]],
    ["rattaché aussi à un sous-ticket fermé d'un autre chantier qui n'est pas fini", [framed({}, "/implement 1 5")]],
    ["rattaché aussi à un numéro dont on ne sait rien", [framed({}, "/implement 1 404")]],
    ["rattaché aussi à un chantier d'un autre projet", [framed({}, "/implement 1 https://github.com/moi/autre/issues/1")], [opened, project([ticket(1)], [], { id: "proj_2", repositoryName: "moi/autre" })]],
    ["rattaché aussi à un projet pas encore lu", [framed({}, "/implement 1 https://github.com/moi/autre/issues/1")], [opened, project([], [], { id: "proj_2", repositoryName: "moi/autre", lastReading: null })]],
    ["qui en emporterait un autre, sans être son parent", [framed(), thread([human("Bonjour")], { id: "lié", carriedOffBy: ["thr_1"] })]],
  ])("laisse ouvert un thread %s", (_, threads, projects) => {
    expect(left(1, threads, projects)).toEqual([]);
  });

  it.each<[string, Partial<DashboardThread>]>([
    ["arrêté", {}],
    ["épinglé, mais archivé", { archived: true, pinned: true }],
  ])("emporte avec lui un enfant %s", (_, facts) => {
    expect(left(1, [framed(), child(facts)])).toEqual(["thr_1"]);
  });

  it("dit ceux que bb archiverait avec lui, dont les worktrees sont à lire aussi, sauf les déjà archivés", () => {
    const threads = [framed(), child({}), child({ id: "petit-enfant", parentId: "enfant" }), child({ id: "ancien", archived: true })];

    expect(threadsLeftByLaunch([opened], threads, { projectId: "proj_1", workstreamId: "proj_1/1", step: "development" }, "nouveau")).toEqual([{ threadId: "thr_1", archivedTogether: ["thr_1", "enfant", "petit-enfant"] }]);
  });

  it.each<[string, Partial<ArchiveCheck>, string[]]>([
    ["sans worktree", {}, ["thr_1"]],
    ["au worktree propre", { worktrees: ["clean", "clean"] }, ["thr_1"]],
    ["au worktree modifié, à lui ou à un enfant", { worktrees: ["clean", "modified"] }, []],
    ["au worktree en HEAD détachée", { worktrees: ["detached"] }, []],
    ["au worktree d'état inconnu", { worktrees: ["unknown"] }, []],
    ["désarchivé par l'humain", { keptOpen: true }, []],
    ["qui emporterait un thread caché au travail", { hiddenThreadWorking: true }, []],
  ])("tranche sur un candidat %s", (_, facts, expected) => {
    expect(threadsToArchive([{ threadId: "thr_1", archivedTogether: ["thr_1"] }], [check(facts)])).toEqual(expected);
  });

  it("laisse ouvert un candidat dont rien ne s'est lu, ou qui emporterait un enfant arrivé depuis", () => {
    expect(threadsToArchive([{ threadId: "thr_1", archivedTogether: ["thr_1", "enfant"] }], [check()])).toEqual([]);
    expect(threadsToArchive([{ threadId: "thr_1", archivedTogether: ["thr_1"] }], [])).toEqual([]);
  });
});

describe("l'archivage d'un chantier fini", () => {
  // #1 est fini depuis 90 jours, #5 est le sous-ticket fermé de #3, encore ouvert, et la pull request #8 n'avait pas de ticket.
  const closed = { found: [closedTicket(1, { closedAt: NOW - 90 * DAY }), closedTicket(5, { parent: 3 }), closedPullRequest(8)], inProgress: false, failure: null };
  const opened = project([ticket(3, { kind: "changeSpec", subTicketCount: 2 })], [], { closed });
  const left = (...threads: DashboardThread[]) => threadsOfFinishedWorkstreams([opened], threads, "proj_1").map(({ threadId }) => threadId);

  it("prend les threads arrêtés d'un chantier fini, même depuis plus de 15 jours, fini par son ticket ou par sa pull request", () => {
    expect(left(thread([human("/implement 1")], { id: "ticket" }), thread([human("/guided-review 8")], { id: "revue" }))).toEqual(["ticket", "revue"]);
  });

  it("laisse ouvert un thread rattaché aussi à un chantier qui n'est pas fini, ou à aucun chantier fini", () => {
    expect(left(thread([human("/implement 1 3")]), thread([human("/implement 1 5")]), thread([human("/implement 3")]), thread([human("/triage")]))).toEqual([]);
  });

  it("laisse ouvert ce qu'un lancement épargne aussi", () => {
    expect(left(thread([human("/implement 1")], { pinned: true }))).toEqual([]);
    expect(left(thread([human("/implement 1")], { working: true }))).toEqual([]);
  });

  it("ne prend que les chantiers finis du projet demandé", () => {
    expect(threadsOfFinishedWorkstreams([opened], [thread([human("/implement 1")])], "proj_2")).toEqual([]);
  });

  it("prend le thread d'une revue guidée jamais postée une fois sa pull request fusionnée", () => {
    const merged = project([], [], { closed, readAt: 10 });
    const review = thread([human("/guided-review 8", 5)], { sittingExpectation: { currentSeries: null, guidedReview: { unjudgedCount: 3, reviewPosted: false } } });

    expect(threadsOfFinishedWorkstreams([merged], [review], "proj_1")).toHaveLength(1);
  });
});
