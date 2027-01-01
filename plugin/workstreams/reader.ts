// Le lecteur des chantiers : pur, sans rien de bb ni de GitHub. Il reçoit les projets lus et les threads résumés, et rend la vue du
// dashboard, que l'app affiche sans rien recalculer. Toutes les règles du contexte vivent ici ; ce que le plugin reconnaît du
// framework, dans `framework.ts`.
import { counted } from "../lib/counted";
import type { ArrivalPlace } from "../sitting";
import { PROJECT_FAILURES } from "./failures";
import { LAUNCHED_COMMANDS, launchLabel, launchMessage, readCreations, readGivenCommand, readStepCommand, withoutGivenCommands } from "./framework";
import type { ArchiveCandidate, ArchiveCheck, ClosedSubTickets, DashboardProject, DashboardThread, GithubNumber, LaunchRequest, ProjectFailure, PullRequest, QueuedLaunch, Step, ThreadEntry, ThreadSummary, Ticket, TicketOrPullRequest, Withdrawal, WorkstreamLaunchRequest } from "./model";

/** Ce qui part dans le thread à créer, et son nom. */
export interface AllowedLaunch {
  kind: "allowed";
  message: string;
  threadTitle: string;
}
/** Ce qui part ; ou que le chantier doit entrer en file ; ou pourquoi rien ne part, tel que l'humain le lit. */
export type LaunchPermission = AllowedLaunch | { kind: "mustQueue" } | { kind: "refused"; reason: string };
/** Ce que le serveur a à faire de la file d'un projet. */
export interface LaunchQueueReading {
  /** Les demandes à en sortir. */
  leaving: WorkstreamLaunchRequest[];
  /** Celle qui part maintenant, et ce qu'elle lance ; `null` si rien ne part. */
  next: { request: WorkstreamLaunchRequest; launch: AllowedLaunch } | null;
}

export interface TicketLink {
  reference: string;
  url: string;
}
/** Qui doit agir sur un chantier : l'humain, l'agent, ou personne tant qu'il est en attente. */
export type WhoActs = "human" | "agent" | "waiting";
/** Où mène l'action d'un chantier, ce qu'elle lance, ou ce qu'elle retire de la file. */
export interface Action {
  label: string;
  target: { kind: "thread"; threadId: string; place: ArrivalPlace } | { kind: "github"; url: string } | LaunchTarget | WithdrawTarget;
}
/** Le serveur dira si l'étape part ou entre en file. */
export interface LaunchTarget {
  kind: "launch";
  request: LaunchRequest;
}
export interface WithdrawTarget {
  kind: "withdraw";
  withdrawal: Withdrawal;
}
export interface Workstream {
  /** L'identifiant bb de son projet, puis son numéro. */
  id: string;
  projectId: string;
  projectName: string;
  /** Ses tickets principaux, `#12, #14`, ou sa pull request, `PR #9`, quand il n'a pas de ticket. */
  reference: string;
  title: string;
  whoActs: WhoActs;
  /** Si son étape a échoué, ce qu'elle est : « Développement » ; sinon `null`. */
  brokenOff: string | null;
  /** Pourquoi c'est à l'humain, dont la fin du dernier message de l'agent après un échec, ou pourquoi il est en attente, puis, sauf après un échec, le genre de son ticket principal et le nombre de ses sous-tickets. */
  detail: string | null;
  /** L'heure où bb relancera celui de ses threads qui attend une limite d'usage, la plus proche s'il y en a plusieurs ; `null` si aucun n'attend. */
  usageLimitRetryAt: number | null;
  /** Son rang dans la file du projet, à partir de 1, ce qui l'empêcherait de partir même à son tour, et de quoi l'en retirer ; `null` s'il n'est pas en file. */
  queued: { rank: number; reason: string | null; action: Action } | null;
  /** `null` quand son étape ne se lance pas d'ici. */
  action: Action | null;
  /** À côté de l'action, quand un thread s'est arrêté : de quoi relancer l'étape, retirer le chantier de la file ou, si l'action lance la commande suivante, ouvrir ce thread. `null` sinon. */
  secondAction: Action | null;
  /** Le nom de son étape. */
  stepName: string;
  /** Sa pull request, sinon son ticket. */
  url: string;
  blockedBy: TicketLink[];
  /** Ses sous-tickets où il manque une réponse de l'humain. */
  awaitingAnswer: TicketLink[];
}
/** Un thread qui a reçu une commande d'étape mais n'a pas de chantier commencé, tant qu'il travaille ou attend l'humain. */
export interface ThreadWithoutStartedWorkstream extends Pick<Workstream, "projectName" | "title" | "whoActs" | "detail" | "usageLimitRetryAt" | "stepName"> {
  threadId: string;
  /** Ouvre le thread, là où il attend l'humain. */
  action: Action;
}
/** Ce que montre une carte de l'accueil ; seul un thread sans chantier commencé a un `threadId`. */
export type DashboardCard = Workstream | ThreadWithoutStartedWorkstream;
/** La file d'un projet, dans l'ordre des départs. */
export interface ProjectLaunchQueue {
  projectId: string;
  projectName: string;
  workstreams: Workstream[];
}
export interface KanbanColumn {
  name: string;
  cards: DashboardCard[];
  /** Dans la colonne des développements seulement : les files se montrent sous ses cartes. */
  withLaunchQueues?: true;
}
export interface WorkstreamGroup {
  name: string;
  workstreams: Workstream[];
}
/** Les tickets à trier d'un projet, que trie un seul thread. */
export interface ProjectTriage {
  projectId: string;
  projectName: string;
  /** Ceux du Backlog, du plus ancien au plus récent. */
  tickets: TicketLink[];
  /** Si un thread trie le projet, ou si bb peut encore relancer celui qui le triait. */
  working: boolean;
  /** L'heure où bb relancera ce thread, s'il attend une limite d'usage. */
  usageLimitRetryAt: number | null;
  whoActs: WhoActs;
  /** Ouvre le thread qui trie le projet, ou lance le tri ; `null` quand le dashboard ne le peut pas. */
  action: Action | null;
}
export interface BacklogGroup extends WorkstreamGroup {
  /** Dans la section « À trier » seulement : ses cartes, une par projet, à montrer à la place de ses chantiers. */
  projectTriages?: ProjectTriage[];
}
export interface DashboardView {
  /** L'accueil du téléphone : les chantiers commencés et les threads sans chantier commencé où c'est à l'humain d'agir, du plus proche au plus loin de la fusion. */
  awaitingHuman: DashboardCard[];
  /** Les autres, dans le même ordre : ils avancent sans l'humain, ou patientent. */
  withoutHuman: DashboardCard[];
  /** L'accueil du bureau : tous les chantiers commencés et les threads sans chantier commencé, dans leurs colonnes, vides comprises. */
  kanban: KanbanColumn[];
  /** Les files qui ne sont pas vides. Leurs chantiers n'ont pas de carte à l'accueil, sauf si leur tour d'agir est à l'humain ou à l'agent ; ils restent au Backlog s'ils n'ont pas commencé. */
  launchQueues: ProjectLaunchQueue[];
  /** Combien de chantiers en file n'ont pas de carte à l'accueil. */
  onlyInQueueCount: number;
  /** Les chantiers pas commencés, par étape ; sans les étapes qui n'en ont pas. */
  backlog: BacklogGroup[];
  /** Les chantiers finis depuis 15 jours au plus, du dernier fini au plus ancien. */
  finishedWorkstreams: {
    workstreams: Workstream[];
    /** S'il peut en manquer, le temps d'une lecture. */
    pending: boolean;
    /** Les projets dont les chantiers finis ne se lisent pas. */
    unreadable: { id: string; name: string; failure: ProjectFailure }[];
  };
  /** Les projets lus, qui suivent le framework. */
  projects: { id: string; name: string }[];
  unreadable: { id: string; name: string; failure: ProjectFailure; readAt: number | null }[];
  /** Si un projet attend encore sa première lecture. On ne sait pas s'il suit le framework : il n'est pas nommé. */
  firstReadingPending: boolean;
}

/** Un ticket, sur la page de son chantier. */
export interface PageTicket extends TicketLink {
  title: string;
  state: "awaitingAnswer" | "inPullRequest" | "open" | "closed";
  detail: string | null;
}
/** Un thread, sur la page de son chantier. */
export interface PageThread {
  id: string;
  title: string;
  state: "awaitingHuman" | "working" | "stopped" | "archived";
  /** L'heure où bb le relancera, s'il attend une limite d'usage. */
  usageLimitRetryAt: number | null;
  lastActiveAt: number;
  /** Où l'ouvrir. */
  place: ArrivalPlace;
}
/** Un ticket principal ou une pull request, sur la page de son chantier. `label` : ce que l'humain va y faire. */
export interface PageLink {
  name: string;
  detail: string;
  label: string;
  url: string;
}
export interface WorkstreamPage {
  /** Son `detail` ne répète pas le genre du ticket principal, que dit `kindName`. */
  workstream: Workstream;
  kindName: string;
  /** Le dernier message de l'agent dans son thread arrêté le plus récemment, même archivé, en Markdown ; `null` sans lui. */
  lastAgentMessage: string | null;
  /** Ses sous-tickets, et ses tickets principaux s'il en a plusieurs : ceux où il manque une réponse de l'humain d'abord, les fermés à la fin. */
  tickets: PageTicket[];
  /** Si les sous-tickets fermés n'ont pas encore été lus. */
  closedSubTicketsPending: boolean;
  closedSubTicketsFailure: ProjectFailure | null;
  /** Ses threads, archivés compris, du dernier actif au plus ancien. */
  threads: PageThread[];
  links: PageLink[];
}
export type WorkstreamPageReading =
  | { kind: "read"; page: WorkstreamPage }
  /** Son projet n'a encore jamais été lu, ou il est peut-être fini, mais cela ne s'est pas encore lu ; `failure` dit pourquoi, ou `null` si la lecture n'est pas finie. */
  | { kind: "unread"; failure: ProjectFailure | null }
  | { kind: "gone" };

/** Les étapes, de la plus proche à la plus loin de la fusion. */
const STEPS: { step: Step; name: string; withoutThread: string; withThread?: string }[] = [
  { step: "merge", name: "Fusion", withoutThread: "À fusionner" },
  { step: "rework", name: "Reprise", withoutThread: "À reprendre", withThread: "En reprise" },
  { step: "review", name: "Revue", withoutThread: "À relire", withThread: "En revue" },
  { step: "development", name: "Développement", withoutThread: "Prêt à développer", withThread: "En développement" },
  { step: "framing", name: "Cadrage", withoutThread: "À cadrer", withThread: "En cadrage" },
  { step: "clarification", name: "Précision", withoutThread: "À préciser" },
  { step: "triage", name: "Tri", withoutThread: "À trier" },
];
/** Les colonnes du kanban ; la première étape de chacune est celle que dit son nom. `underway` : si l'étape doit y être en cours, ou non. */
const COLUMNS: { name: string; steps: Step[]; underway?: boolean; withLaunchQueues?: true }[] = [
  { name: "Cadrage", steps: ["framing", "clarification", "triage"] },
  { name: "Prêt", steps: ["development"], underway: false },
  { name: "Développement", steps: ["development"], underway: true, withLaunchQueues: true },
  { name: "Revue", steps: ["review", "rework"] },
  { name: "Fusion", steps: ["merge"] },
];
/** Les sections du Backlog : un chantier plus avancé est commencé. */
const BACKLOG_SECTIONS: { name: string; step: Step }[] = [
  { name: "À trier", step: "triage" },
  { name: "À préciser", step: "clarification" },
  { name: "À cadrer", step: "framing" },
  { name: "Prêts à développer", step: "development" },
];
const TURNS: WhoActs[] = ["human", "agent", "waiting"];
/** Les étapes dont un projet ne mène qu'une à la fois. */
const EXCLUSIVE_STEPS: Step[] = ["development", "rework"];
/** Les étapes que lance un ticket, et non une pull request. */
const LAUNCHED_FROM_TICKET: Step[] = ["framing", "development"];
const stepOf = (step: Step) => STEPS.find((known) => known.step === step)!;
const KIND_NAMES = { changeSpec: "Change spec", batch: "Lot", wayfinderMap: "Carte wayfinder" };
const MAIN_TICKET_NAMES = { changeSpec: "La change spec", batch: "Le lot", wayfinderMap: "La carte wayfinder" };

/** Combien de temps un chantier fini se retrouve. */
const FINISHED_SHOWN_MS = 15 * 24 * 3_600_000;

/** `now` : l'heure courante, qui dit quels chantiers finis se montrent encore. */
export function readDashboard(projects: DashboardProject[], threads: DashboardThread[], now: number): DashboardView {
  const topThreads = readTopThreads(threads, projects);
  const shown = projects.filter(({ lastReading }) => lastReading?.kind !== "withoutFramework");
  const workstreams = shown.flatMap((project) => readWorkstreams(project, topThreads));
  const started = workstreams.filter((workstream) => workstream.started);
  const launchQueues = readLaunchQueues(shown, workstreams);
  const isOnlyInQueue = ({ queued, whoActs }: PlacedWorkstream) => queued !== null && whoActs === "waiting";
  // Un thread dont le seul chantier est au Backlog se montre lui-même : sinon, rien à l'accueil ne dirait qu'il attend l'humain.
  const placedCards = [...started.filter((workstream) => !isOnlyInQueue(workstream)), ...readThreadsWithoutStartedWorkstream(shown, topThreads, started)].sort(byTurn);
  const byStep = STEPS.flatMap(({ step }) => placedCards.filter((placed) => placed.step === step));
  const notStarted = workstreams.filter((workstream) => !workstream.started).sort((a, b) => a.openedAt - b.openedAt);
  const backlogOf = (step: Step) => notStarted.filter((workstream) => workstream.step === step);
  const projectTriages = readProjectTriages(shown, topThreads, workstreams, backlogOf("triage"));
  return {
    awaitingHuman: byStep.filter(({ whoActs }) => whoActs === "human").map(toCard),
    withoutHuman: byStep.filter(({ whoActs }) => whoActs !== "human").map(toCard),
    kanban: COLUMNS.map(({ name, steps, underway, withLaunchQueues }) => ({
      name,
      cards: placedCards
        .filter((placed) => steps.includes(placed.step) && (underway === undefined || placed.underway === underway))
        .map((placed) => ({ ...toCard(placed), detail: columnDetail(placed, steps[0]!) })),
      ...(withLaunchQueues && { withLaunchQueues }),
    })),
    launchQueues,
    onlyInQueueCount: workstreams.filter((workstream) => workstream.queued !== null && !placedCards.includes(workstream)).length,
    backlog: BACKLOG_SECTIONS.map(({ name, step }) => ({ name, workstreams: backlogOf(step).map(toWorkstream), ...(step === "triage" && { projectTriages }) })).filter(
      ({ workstreams, projectTriages = [] }) => workstreams.length + projectTriages.length > 0,
    ),
    finishedWorkstreams: {
      workstreams: shown
        .flatMap((project) => readFinishedWorkstreams(project, topThreads))
        .filter((finishedWorkstream) => isShown(finishedWorkstream, now))
        .sort((a, b) => b.finishedAt - a.finishedAt)
        .map(({ workstream }) => workstream),
      pending: shown.some((project) => mayMissFinishedWorkstreams(project, topThreads)),
      unreadable: shown.flatMap(({ id, name, closed: { failure } }) => (failure === null ? [] : [{ id, name, failure }])),
    },
    projects: shown.flatMap(({ id, name, lastReading }) => (lastReading === null ? [] : [{ id, name }])),
    unreadable: shown.flatMap(({ id, name, failure, readAt }) => (failure === null ? [] : [{ id, name, failure, readAt }])),
    firstReadingPending: shown.some(({ lastReading, failure }) => lastReading === null && failure === null),
  };
}

/** Le lancement que demande l'humain, si l'action de ce chantier, ou du tri de ce projet, le permet encore. */
export function readLaunch(project: DashboardProject, threads: DashboardThread[], request: LaunchRequest): LaunchPermission {
  // Avant de chercher le chantier : un projet jamais lu n'en a aucun.
  if (project.failure !== null) return { kind: "refused", reason: unreadableReason(project.failure) };
  const topThreads = readTopThreads(threads, [project]);
  const workstreams = readWorkstreams(project, topThreads);
  if (!("workstreamId" in request)) return readProjectTriage(project, topThreads, workstreams).launchPermission;
  const { workstreamId, step } = request;
  const workstream = workstreams.find(({ id }) => id === workstreamId);
  if (workstream === undefined) return { kind: "refused", reason: "ce chantier n'est plus au dashboard" };
  if (workstream.step !== step) return { kind: "refused", reason: `le chantier a changé d'étape, il est maintenant « ${workstream.stepName} »` };
  const { launchPermission } = workstream;
  // La place est libre, mais un autre chantier de la file est prêt à la prendre.
  const isOvertaking = EXCLUSIVE_STEPS.includes(step) && workstreams.some((other) => other !== workstream && other.queuedLaunch !== null && other.launchPermission.kind === "allowed");
  return launchPermission.kind === "allowed" && isOvertaking ? { kind: "mustQueue" } : launchPermission;
}

/** Ce qui sort de la file de ce projet, et ce qui en part : rien tant que le projet ne se lit pas ou que sa lecture est dépassée. */
export function readLaunchQueue(project: DashboardProject, threads: DashboardThread[]): LaunchQueueReading {
  if (project.lastReading === null) return { leaving: [], next: null };
  const topThreads = readTopThreads(threads, [project]);
  const queued = inQueueOrder(readWorkstreams(project, topThreads), project.queuedLaunches);
  const staying = queued.map(({ queuedLaunch }) => queuedLaunch);
  const first = project.outdated ? undefined : queued.find(({ launchPermission }) => launchPermission.kind === "allowed");
  return {
    leaving: project.queuedLaunches.filter((known) => !staying.includes(known)).map(({ request }) => request),
    next: first?.launchPermission.kind === "allowed" ? { request: first.queuedLaunch!.request, launch: first.launchPermission } : null,
  };
}

/**
 * Les threads à archiver quand vient de partir `launchedThreadId`, qui mène une étape de ce chantier : ses autres threads, sauf ceux à laisser
 * ouverts. Restent à lire leurs worktrees et la marque de l'humain, avant `threadsToArchive`. `projects` : tous ceux du dashboard.
 */
export function threadsLeftByLaunch(projects: DashboardProject[], threads: DashboardThread[], { projectId, workstreamId }: WorkstreamLaunchRequest, launchedThreadId: string): ArchiveCandidate[] {
  const topThreads = readTopThreads(threads, projects);
  const { unfinishedWorkstreamsOf, unfinishedWorkstreamsOfThread } = finderAcrossProjects(projects, topThreads);
  const [launchedWorkstream] = unfinishedWorkstreamsOf(projectId, Number(workstreamId.split("/").at(-1)));
  if (launchedWorkstream === undefined || launchedWorkstream === UNKNOWN_WORKSTREAM) return [];
  return topThreads
    .filter((thread) => {
      const workstreams = unfinishedWorkstreamsOfThread(thread);
      return thread.id !== launchedThreadId && workstreams.length > 0 && workstreams.every((id) => id === launchedWorkstream);
    })
    .flatMap((thread) => toArchiveCandidate(thread, threads) ?? []);
}

/**
 * Les threads à archiver parce qu'un chantier de ce projet est fini : les siens, si anciennement qu'il le soit, sauf ceux à laisser ouverts.
 * Restent à lire leurs worktrees et la marque de l'humain, avant `threadsToArchive`. `projects` : tous ceux du dashboard.
 */
export function threadsOfFinishedWorkstreams(projects: DashboardProject[], threads: DashboardThread[], projectId: string): ArchiveCandidate[] {
  const topThreads = readTopThreads(threads, projects);
  const { unfinishedWorkstreamsOfThread } = finderAcrossProjects(projects, topThreads);
  const ofFinished = new Set(projects.filter(({ id }) => id === projectId).flatMap((project) => readFinishedWorkstreams(project, topThreads)).flatMap((finished) => finished.threads));
  return topThreads.filter((thread) => ofFinished.has(thread) && unfinishedWorkstreamsOfThread(thread).length === 0).flatMap((thread) => toArchiveCandidate(thread, threads) ?? []);
}

/** De quoi trouver les chantiers pas finis auxquels mène un numéro d'un de ces projets, ou un thread, tous projets confondus. */
function finderAcrossProjects(projects: DashboardProject[], topThreads: TopThread[]) {
  const finders = projects.map((project) => ({ project, unfinishedWorkstreamsOf: unfinishedWorkstreamFinder(project, topThreads) }));
  return {
    unfinishedWorkstreamsOf: (projectId: string, number: number) => finders.find(({ project }) => project.id === projectId)?.unfinishedWorkstreamsOf(number) ?? [],
    unfinishedWorkstreamsOfThread: (thread: TopThread) => finders.flatMap(({ project, unfinishedWorkstreamsOf }) => attachedNumbers(project, thread).flatMap(unfinishedWorkstreamsOf)),
  };
}

/** Parmi ces candidats, ceux à archiver, d'après ce qui vient de s'en lire : tout doute laisse le thread ouvert, comme un enfant arrivé depuis. */
export const threadsToArchive = (candidates: ArchiveCandidate[], checks: ArchiveCheck[]): string[] =>
  candidates
    .filter((candidate) =>
      checks.some(
        ({ threadId, archivedTogether, keptOpen, hiddenThreadWorking, worktrees }) =>
          threadId === candidate.threadId && candidate.archivedTogether.every((id) => archivedTogether.includes(id)) && !keptOpen && !hiddenThreadWorking && worktrees.every((state) => state === "clean"),
      ),
    )
    .map(({ threadId }) => threadId);

/** La page du chantier auquel appartient ce ticket ou cette pull request, même fini : l'adresse d'un ticket sert encore quand une pull request le réunit à un autre. */
export function readWorkstreamPage(project: DashboardProject, threads: DashboardThread[], number: number, closed: ClosedSubTickets, now: number): WorkstreamPageReading {
  if (project.lastReading === null) return { kind: "unread", failure: project.failure };
  const topThreads = readTopThreads(threads, [project]);
  const workstream = findWorkstream(project, topThreads, number);
  if (workstream === undefined) return readFinishedPage(project, topThreads, number, closed, now);
  const { mainTickets, subTickets, pullRequests, reason, numbers } = workstream.contents;
  const closedSubTickets = withoutChangeSpecs(closed);
  const inPullRequest = ({ number }: Ticket) => pullRequests.some(({ closes }) => closes.includes(number));
  /** Ce qui attend l'humain, puis ce qui reste à faire, ce qui est bloqué, et ce qui est déjà dans la pull request. */
  const rank = (ticket: Ticket) => (awaitsAnswer(ticket) ? 0 : inPullRequest(ticket) ? 3 : openBlockers(ticket).length === 0 ? 1 : 2);
  const attached = topThreads
    .filter((thread) => attachedNumbers(project, thread).some((known) => numbers.includes(known) || closedSubTickets.some(({ number }) => number === known)))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  const joined = mainTickets.length > 1;
  // Réunis par une pull request, les tickets principaux se lisent comme les autres : il peut y manquer une réponse.
  const openTickets = joined ? [...mainTickets, ...subTickets] : subTickets;
  return {
    kind: "read",
    page: {
      workstream: { ...toWorkstream(workstream), detail: reason },
      kindName: kindName(mainTickets),
      lastAgentMessage: lastAgentMessageOf(attached),
      tickets: [
        ...openTickets.sort((a, b) => rank(a) - rank(b)).map((ticket) => toPageTicket(ticket, inPullRequest(ticket))),
        ...closedSubTickets.map(toClosedPageTicket),
      ],
      closedSubTicketsPending: closed.tickets === null && closed.failure === null,
      closedSubTicketsFailure: closed.failure,
      threads: attached.map(toPageThread),
      links: [
        ...mainTickets.map((ticket) => toTicketLink(ticket, joined ? `#${ticket.number} · ${ticket.title}` : `#${ticket.number}`)),
        ...pullRequests.map((pullRequest) => toPullRequestLink(pullRequest, pullRequest.draft ? "brouillon" : "prête")),
      ],
    },
  };
}

/** La page d'un chantier fini. Sans lui, on ne dit le chantier disparu qu'une fois lus les numéros fermés. */
function readFinishedPage(project: DashboardProject, topThreads: TopThread[], number: number, closedSubTickets: ClosedSubTickets, now: number): WorkstreamPageReading {
  const finishedWorkstream = readFinishedWorkstreams(project, topThreads).find((known) => known.numbers.includes(number) && isShown(known, now));
  if (finishedWorkstream === undefined) {
    const { failure } = project.closed;
    if (mayMissFinishedWorkstreams(project, topThreads)) return { kind: "unread", failure: null };
    return failure === null ? { kind: "gone" } : { kind: "unread", failure };
  }
  const { workstream, mainTicket, pullRequests, threads } = finishedWorkstream;
  const attached = [...threads].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  return {
    kind: "read",
    page: {
      workstream: { ...workstream, detail: null },
      kindName: kindName(mainTicket === null ? [] : [mainTicket]),
      lastAgentMessage: lastAgentMessageOf(attached),
      tickets: withoutChangeSpecs(closedSubTickets).map(toClosedPageTicket),
      closedSubTicketsPending: closedSubTickets.tickets === null && closedSubTickets.failure === null,
      closedSubTicketsFailure: closedSubTickets.failure,
      threads: attached.map(toPageThread),
      links: [...(mainTicket === null ? [] : [toTicketLink(mainTicket, `#${mainTicket.number}`)]), ...pullRequests.map((pullRequest) => toPullRequestLink(pullRequest, "fermée"))],
    },
  };
}

/** Les tickets principaux de ce chantier qui ont des sous-tickets : ceux dont les fermés sont à lire pour sa page. D'un chantier fini, on ne sait pas s'il en a : ils sont à lire. */
export function mainTicketsWithSubTickets(project: DashboardProject, number: number): number[] {
  const workstream = findWorkstream(project, [], number);
  if (workstream !== undefined) return workstream.contents.mainTickets.filter(({ subTicketCount }) => subTicketCount > 0).map(({ number }) => number);
  const mainTicket = readFinishedWorkstreams(project, []).find(({ numbers }) => numbers.includes(number))?.mainTicket;
  return mainTicket ? [mainTicket.number] : [];
}

/** Les numéros à lire pour connaître les chantiers finis : ceux qui ne sont ni ouverts ni déjà lus comme fermés, parmi ceux auxquels mène un thread. Une lecture peut en demander d'autres. */
export function closedNumbersToRead(project: DashboardProject, threads: DashboardThread[]): number[] {
  if (project.lastReading?.kind !== "read") return [];
  const known = new Set([...openNumbers(project.lastReading), ...project.closed.found.map(({ number }) => number)]);
  const wanted = [
    ...readTopThreads(threads, [project]).flatMap((thread) => attachedNumbers(project, thread)),
    ...project.closed.found.flatMap((found) => (found.type === "pullRequest" ? found.closes : (subTicketParent(found) ?? []))),
  ];
  return [...new Set(wanted)].filter((number) => !known.has(number));
}

/** Si la discussion de cette pull request est à lire : elle coûte une requête de plus, et ne compte qu'après une demande de changements. */
export const needsDiscussion = ({ lastReview }: Pick<PullRequest, "lastReview">) => lastReview === "changesRequested";

/** Le résumé d'un thread, d'après ce qui s'y est passé, dans l'ordre. */
export function summarizeThread(entries: ThreadEntry[], { working }: Pick<DashboardThread, "working">): ThreadSummary {
  const summary: ThreadSummary = { commands: [], created: [], lastAgentMessage: null };
  for (const entry of entries) {
    if (entry.kind === "shellCommand") summary.created.push(...readCreations(entry.command, entry.output));
    else if (entry.kind === "agentMessage") {
      if (!working && entry.text.trim() !== "") summary.lastAgentMessage = entry.text;
    } else {
      const command = readStepCommand(entry.text);
      if (command !== null) summary.commands.push({ ...command, at: entry.at });
    }
  }
  return summary;
}

/** Si ce thread, ou celui dont il est l'enfant, est rattaché à un ticket ou à une pull request de ce projet, trie le projet, ou y mène un développement ou une reprise. */
export function concernsProject(project: Pick<DashboardProject, "id" | "repositoryName">, threadId: string, threads: DashboardThread[]): boolean {
  const thread = threads.find(({ id }) => id === threadId);
  if (thread === undefined) return false;
  const topThread = topThreadFinder(threads)(thread);
  return triagesProject(project, topThread) || attachedNumbers(project, topThread).length > 0 || leadsExclusiveWork(project, topThread);
}

/** Ce qui dit où ranger une carte sur l'accueil. */
interface Placement {
  step: Step;
  /** Si son étape est en cours : un thread la mène, ou sa pull request est en brouillon. */
  underway: boolean;
  lastMovedAt: number;
}
interface PlacedThreadWithoutStartedWorkstream extends ThreadWithoutStartedWorkstream, Placement {}
/** Un chantier, et ce qui dit où le ranger dans chaque vue. */
interface PlacedWorkstream extends Workstream, Placement {
  launchPermission: LaunchPermission;
  /** Sa demande en file, ou `null`. */
  queuedLaunch: QueuedLaunch | null;
  /** Si le thread qui s'occupe de son étape s'est arrêté pour de bon sans rien attendre de l'humain. */
  stopped: boolean;
  started: boolean;
  /** L'ouverture de son ticket ; sans ticket, il est commencé, et elle ne sert pas. */
  openedAt: number;
  contents: WorkstreamContents;
}
type PlacedCard = PlacedWorkstream | PlacedThreadWithoutStartedWorkstream;
/** Ce que réunit un chantier, pour sa page. */
interface WorkstreamContents {
  mainTickets: Ticket[];
  subTickets: Ticket[];
  pullRequests: PullRequest[];
  /** Les numéros de tous ceux-là. */
  numbers: number[];
  /** Pourquoi c'est à l'humain, ou pourquoi il est en attente. */
  reason: string | null;
}

const toWorkstream = ({ step, launchPermission, queuedLaunch, stopped, underway, started, openedAt, lastMovedAt, contents, ...workstream }: PlacedWorkstream): Workstream => workstream;
const toThreadWithoutStartedWorkstream = ({ step, underway, lastMovedAt, ...thread }: PlacedThreadWithoutStartedWorkstream): ThreadWithoutStartedWorkstream => thread;
const toCard = (placed: PlacedCard): DashboardCard => ("threadId" in placed ? toThreadWithoutStartedWorkstream(placed) : toWorkstream(placed));
/** L'humain, puis l'agent, puis l'attente ; à égalité, celui qui n'a pas bougé depuis le plus longtemps. */
const byTurn = (a: PlacedCard, b: PlacedCard) => TURNS.indexOf(a.whoActs) - TURNS.indexOf(b.whoActs) || a.lastMovedAt - b.lastMovedAt;
/** Le détail d'une carte dans une colonne : il dit aussi son étape quand le nom de la colonne ne la dit pas, ou quand il n'y a rien d'autre à dire, pas même une limite d'usage. */
function columnDetail({ step, stepName, detail, usageLimitRetryAt }: PlacedCard, columnStep: Step): string | null {
  if (detail === null) return step === columnStep && usageLimitRetryAt !== null ? null : stepName;
  return step === columnStep ? detail : `${stepName} · ${detail}`;
}

const findWorkstream = (project: DashboardProject, topThreads: TopThread[], number: number) => readWorkstreams(project, topThreads).find(({ contents }) => contents.numbers.includes(number));

function toPageTicket(ticket: Ticket, inPullRequest: boolean): PageTicket {
  const { number, title, url } = ticket;
  const known = { reference: `#${number}`, title, url };
  if (awaitsAnswer(ticket)) return { ...known, state: "awaitingAnswer", detail: "il manque ta réponse" };
  if (inPullRequest) return { ...known, state: "inPullRequest", detail: "dans la pull request" };
  const blockers = openBlockers(ticket).map(({ reference }) => reference);
  return { ...known, state: "open", detail: blockers.length === 0 ? null : `après ${blockers.join(", ")}` };
}
const openBlockers = ({ blockers }: Ticket) => blockers.filter(({ open }) => open);

/** Une change spec n'est jamais le sous-ticket d'un chantier, fermée non plus. */
const withoutChangeSpecs = ({ tickets }: ClosedSubTickets) => (tickets ?? []).filter(({ kind }) => kind !== "changeSpec");
const toClosedPageTicket = ({ number, title, url }: Pick<Ticket, "number" | "title" | "url">): PageTicket => ({ reference: `#${number}`, title, url, state: "closed", detail: "fermé" });
const toTicketLink = ({ kind, url }: Pick<Ticket, "kind" | "url">, detail: string): PageLink => ({ name: kind === null ? "Le ticket" : MAIN_TICKET_NAMES[kind], detail, label: "Lire", url });
const toPullRequestLink = ({ number, url }: Pick<PullRequest, "number" | "url">, state: string): PageLink => ({ name: "La pull request", detail: `#${number} · ${state}`, label: "Voir", url });

/** `threads` : du dernier actif au plus ancien. */
const lastAgentMessageOf = (threads: TopThread[]) => threads.find(({ activity }) => activity !== "working")?.summary?.lastAgentMessage ?? null;

function kindName(mainTickets: Pick<Ticket, "kind">[]): string {
  const [mainTicket] = mainTickets;
  if (mainTicket === undefined) return "Pull request";
  if (mainTickets.length > 1) return "Tickets";
  return mainTicket.kind === null ? "Ticket" : KIND_NAMES[mainTicket.kind];
}

function toPageThread(thread: TopThread): PageThread {
  const { id, title, archived, activity, usageLimitRetryAt, lastActiveAt } = thread;
  const expectation = archived ? null : expectationOf(thread);
  const state = archived ? "archived" : expectation !== null ? "awaitingHuman" : activity === "working" ? "working" : "stopped";
  return { id, title, state, usageLimitRetryAt, lastActiveAt, place: expectation?.place ?? "conversation" };
}

function readWorkstreams(project: DashboardProject, topThreads: TopThread[]): PlacedWorkstream[] {
  const { id, name, lastReading } = project;
  if (lastReading?.kind !== "read") return [];
  const { tickets, pullRequests } = lastReading;
  const mainTicketOf = mainTicketFinder(tickets);
  const exclusiveWork = readExclusiveWork(project, topThreads);
  const workstreams: PlacedWorkstream[] = groupByPullRequest(tickets, pullRequests, mainTicketOf).map(({ mainTickets, pullRequests }) => {
    const pullRequest = pullRequests.at(-1);
    const subTickets = tickets.filter((ticket) => !mainTickets.includes(ticket) && mainTickets.includes(mainTicketOf(ticket)!));
    // Sans pull request, un chantier n'a qu'un ticket principal ; sans ticket, il a une pull request.
    const [mainTicket] = mainTickets;
    const numbers = [...mainTickets, ...subTickets, ...pullRequests].map(({ number }) => number);
    const threads = topThreads.filter((thread) => attachedNumbers(project, thread).some((number) => numbers.includes(number)));
    const step = workingStep(threads) ?? (pullRequest ? pullRequestStep(pullRequest) : ticketStep(mainTicket!, subTickets));
    const attendingThreads = threads.filter((thread) => attendsTo(step, thread, threads));
    const attending = leadingThread(attendingThreads);
    const blockedBy = step === "development" && !pullRequest ? mainTicket!.blockers.filter(({ open }) => open).map(({ reference, url }) => ({ reference, url })) : [];
    const awaitingAnswer = subTickets.filter(awaitsAnswer);
    const subTicketsClosed = LAUNCHED_FROM_TICKET.includes(step) && mainTickets.length > 0 && mainTickets.every((ticket) => hasOnlyClosedSubTickets(ticket, tickets));
    const mayResume = attendingThreads.some(({ activity }) => activity === "mayResume");
    const stopped = attending !== null && !mayResume && hasStopped(attending);
    // Une étape dont un thread s'occupe ne se lance pas ; arrêtée pour de bon, elle se relance.
    const obstacle = obstacleOf(attending !== null && !stopped, subTicketsClosed, blockedBy);
    const nextCommand = nextCommandOf(project, step, numbers, attending === null ? threads : [attending]);
    const launch = obstacle === null ? launchOf(step, mainTickets, pullRequest, stopped, nextCommand?.command ?? null) : null;
    const subject = mainTickets.length === 1 ? mainTicket! : pullRequest!;
    const workstreamId = `${id}/${(mainTicket ?? pullRequest!).number}`;
    const reference = mainTicket ? mainTickets.map(({ number }) => `#${number}`).join(", ") : `PR #${pullRequest!.number}`;
    const queuedLaunch = attendingThreads.some(({ activity }) => activity === "working") ? null : queuedLaunchOf(project, step, [...mainTickets, ...pullRequests]);
    const decision = decideLaunch(project, launch ?? { refusal: obstacle ?? "cette étape ne se lance pas d'ici" }, {
      request: { projectId: id, workstreamId, step },
      subject: `${reference} ${subject.title}`,
      otherWork: EXCLUSIVE_STEPS.includes(step) ? exclusiveWork : null,
    });
    const { otherWork, launchPermission } = decision;
    const queued = queuedLaunch && toQueued(queuedLaunch, decision);
    const launchAction = queued === null ? decision.launchAction : queued.action;
    // Un tri qui travaille ne mène pas l'étape, mais sa question attend l'humain elle aussi.
    const awaiting = [attending, ...threads.filter(({ activity }) => activity === "working")].flatMap((thread) => (thread && expectationOf(thread)) ?? [])[0];
    // Une pull request en brouillon est en développement, même sans thread.
    const underway = attending !== null || (step === "development" && pullRequest !== undefined);
    const { name: stepNoun, withoutThread, withThread = withoutThread } = stepOf(step);
    const brokenOff = attending !== null && !project.outdated && hasBrokenOff(step, attending, mainTicket, subTicketsClosed);
    const reason = joinDetails(
      (brokenOff ? endOfMessage(attending) : null) ?? awaiting?.reason ?? (step === "merge" ? mergeReason(pullRequest!) : stopped ? "Le thread s'est arrêté" : mayResume ? "Le thread s'est arrêté, bb peut encore le relancer" : null),
      subTicketsClosed ? SUB_TICKETS_CLOSED : null,
      otherWork,
    );
    const launchesNextCommand = nextCommand !== null && launchAction !== null;
    return {
      id: workstreamId,
      projectId: id,
      projectName: name,
      reference,
      title: subject.title,
      whoActs: whoActsOn(threads, attending, awaiting !== undefined, queuedLaunch !== null || blockedBy.length > 0),
      brokenOff: brokenOff ? stepNoun : null,
      detail: joinDetails(reason, mainTickets.length === 1 && !brokenOff ? kindDetail(mainTicket!) : null),
      usageLimitRetryAt: earliestRetryAt(threads),
      queued,
      queuedLaunch,
      action:
        (launchesNextCommand ? launchAction : actionOf(step, attending, pullRequest, [...mainTickets, ...subTickets].find(awaitsAnswer))) ??
        (subTicketsClosed ? { label: "Voir le ticket", target: { kind: "github", url: mainTicket!.url } } : launchAction),
      secondAction: launchesNextCommand ? openingOf(nextCommand.thread) : attending === null ? null : launchAction,
      step,
      launchPermission,
      stopped,
      underway,
      started:
        step !== "triage" &&
        (underway || pullRequest !== undefined || mainTicket!.kind === "wayfinderMap" || mainTicket!.kind === "changeSpec" || topThreads.some((thread) => framedNumbers(project, thread).some((number) => numbers.includes(number)))),
      openedAt: mainTicket?.openedAt ?? 0,
      lastMovedAt: attending?.lastActiveAt ?? (pullRequest ?? mainTicket!).updatedAt,
      stepName: underway ? withThread : withoutThread,
      url: (pullRequest ?? mainTicket!).url,
      blockedBy,
      awaitingAnswer: awaitingAnswer.map(({ number, url }) => ({ reference: `#${number}`, url })),
      contents: { mainTickets, subTickets, pullRequests, numbers, reason },
    };
  });
  // Un chantier à trier que personne ne trie à part l'est avec tous ceux du projet.
  const { action } = readProjectTriage(project, topThreads, workstreams);
  const launchQueue = inQueueOrder(workstreams, project.queuedLaunches);
  return workstreams.map((workstream) => {
    if (workstream.queued !== null) return { ...workstream, queued: { ...workstream.queued, rank: launchQueue.indexOf(workstream) + 1 } };
    if (workstream.step !== "triage") return workstream;
    if (workstream.action === null) return { ...workstream, action };
    return workstream.stopped && workstream.secondAction === null && action?.target.kind === "launch" ? { ...workstream, secondAction: action } : workstream;
  });
}

/** La demande en file, pour cette étape, du chantier qui réunit ces tickets principaux et ces pull requests, ou `null` : une pull request peut réunir un chantier en file à un autre, et il se retrouve par son numéro. */
const queuedLaunchOf = ({ id, queuedLaunches }: DashboardProject, step: Step, grouped: { number: number }[]): QueuedLaunch | null =>
  queuedLaunches.find(({ request }) => request.step === step && grouped.some(({ number }) => request.workstreamId === `${id}/${number}`)) ?? null;

/** Ce que montre de la file un chantier qui y est. Son rang se compte une fois tous les chantiers lus. */
const toQueued = ({ request: { projectId, workstreamId }, refusal }: QueuedLaunch, { launchPermission, otherWork }: LaunchDecision): NonNullable<Workstream["queued"]> => ({
  rank: 0,
  reason: launchPermission.kind === "refused" ? launchPermission.reason : otherWork === null ? refusal : null,
  action: { label: "Retirer", target: { kind: "withdraw", withdrawal: { projectId, workstreamId } } },
});

/** Ceux de ces chantiers qui sont en file, dans l'ordre des départs : les reprises d'abord, puis, à égalité, l'ordre des lancements. */
function inQueueOrder(workstreams: PlacedWorkstream[], queuedLaunches: QueuedLaunch[]): PlacedWorkstream[] {
  return queuedLaunches.flatMap((known) => workstreams.find(({ queuedLaunch }) => queuedLaunch === known) ?? []).sort((a, b) => Number(b.step === "rework") - Number(a.step === "rework"));
}

function readLaunchQueues(projects: DashboardProject[], workstreams: PlacedWorkstream[]): ProjectLaunchQueue[] {
  return projects
    .map(({ id, name, queuedLaunches }) => ({ projectId: id, projectName: name, workstreams: inQueueOrder(workstreams, queuedLaunches).map(toWorkstream) }))
    .filter(({ workstreams }) => workstreams.length > 0);
}

type Closed<Found> = Found & { closedAt: number };
type ClosedTicket = Closed<Extract<TicketOrPullRequest, { type: "ticket" }>>;
type ClosedPullRequest = Closed<Extract<TicketOrPullRequest, { type: "pullRequest" }>>;
interface FinishedWorkstream {
  workstream: Workstream;
  finishedAt: number;
  /** `null` quand il n'a qu'une pull request. */
  mainTicket: ClosedTicket | null;
  pullRequests: ClosedPullRequest[];
  /** Les numéros de ses tickets et de ses pull requests. */
  numbers: number[];
  threads: TopThread[];
}
/** Un chantier fini se montre s'il a eu un thread, et pendant 15 jours. */
const isShown = ({ threads, finishedAt }: FinishedWorkstream, now: number) => threads.length > 0 && now - finishedAt <= FINISHED_SHOWN_MS;

/** S'il peut manquer des chantiers finis, le temps d'une lecture. shortcut: un thread qui ne se lit jamais le fait croire sans fin ; à distinguer de celui qui attend son tour si le cas se présente. */
const mayMissFinishedWorkstreams = ({ id, closed }: DashboardProject, topThreads: TopThread[]) => closed.inProgress || topThreads.some(({ projectId, summary }) => projectId === id && summary === null);

/** Les numéros des tickets et des pull requests ouverts. */
export const openNumbers = ({ tickets, pullRequests }: { tickets: Ticket[]; pullRequests: PullRequest[] }) => new Set([...tickets, ...pullRequests].map(({ number }) => number));

/** Les chantiers finis de ce projet, d'après ce qui s'est lu des numéros fermés, si anciens soient-ils. */
function readFinishedWorkstreams(project: DashboardProject, topThreads: TopThread[]): FinishedWorkstream[] {
  const { id, name, lastReading, closed } = project;
  if (lastReading?.kind !== "read") return [];
  // Rouvert depuis, un ticket est de nouveau un chantier ordinaire.
  const open = openNumbers(lastReading);
  const stillClosed = closed.found.filter((found): found is Closed<TicketOrPullRequest> => found.closedAt !== null && !open.has(found.number));
  const tickets = stillClosed.filter((found): found is ClosedTicket => found.type === "ticket");
  const pullRequests = stillClosed.filter((found): found is ClosedPullRequest => found.type === "pullRequest");
  const byNumber = new Map(tickets.map((ticket) => [ticket.number, ticket]));
  /** Le ticket principal, fermé, de ce ticket ; `null` quand son chantier est encore ouvert, ou pas encore connu. */
  const mainTicketOf = (number: number): ClosedTicket | null => {
    const ticket = byNumber.get(number);
    if (ticket === undefined) return null;
    const parent = subTicketParent(ticket);
    return parent === null ? ticket : mainTicketOf(parent);
  };
  const attachments = topThreads.map((thread) => ({ thread, attached: attachedNumbers(project, thread) }));
  const toFinishedWorkstream = (mainTicket: ClosedTicket | null, pullRequests: ClosedPullRequest[]): FinishedWorkstream => {
    const subject = mainTicket ?? pullRequests[0]!;
    const numbers = [...(mainTicket === null ? [] : tickets.filter(({ number }) => mainTicketOf(number) === mainTicket)), ...pullRequests].map(({ number }) => number);
    return {
      workstream: {
        id: `${id}/${subject.number}`,
        projectId: id,
        projectName: name,
        reference: mainTicket === null ? `PR #${subject.number}` : `#${subject.number}`,
        title: subject.title,
        // Plus personne n'a à agir.
        whoActs: "waiting",
        brokenOff: null,
        usageLimitRetryAt: null,
        queued: null,
        detail: mainTicket?.kind ? KIND_NAMES[mainTicket.kind] : null,
        action: null,
        secondAction: null,
        stepName: "Fini",
        url: (pullRequests.at(-1) ?? subject).url,
        blockedBy: [],
        awaitingAnswer: [],
      },
      // Fermée après son ticket, une pull request était un chantier à elle seule : c'est elle qui vient de finir.
      finishedAt: Math.max(subject.closedAt, ...pullRequests.map(({ closedAt }) => closedAt)),
      mainTicket,
      pullRequests,
      numbers,
      threads: attachments.filter(({ attached }) => attached.some((number) => numbers.includes(number))).map(({ thread }) => thread),
    };
  };
  return [
    ...tickets
      .filter((ticket) => mainTicketOf(ticket.number) === ticket)
      .map((mainTicket) => toFinishedWorkstream(mainTicket, pullRequests.filter(({ closes }) => closes.some((number) => mainTicketOf(number) === mainTicket)))),
    ...pullRequests.filter(({ closes }) => closes.length === 0).map((pullRequest) => toFinishedWorkstream(null, [pullRequest])),
  ];
}

/** Un chantier dont on ne sait rien encore : il n'est peut-être pas fini. */
const UNKNOWN_WORKSTREAM = "unknown";
/**
 * De quoi trouver les chantiers pas finis auxquels mène un numéro de ce projet, même celui d'un sous-ticket ou d'une pull request fermés.
 * shortcut: un numéro qui n'existe pas reste inconnu, et garde ouvert le thread qui le cite ; distinguer les introuvables si cela gêne.
 */
function unfinishedWorkstreamFinder(project: DashboardProject, topThreads: TopThread[]) {
  const { lastReading, closed } = project;
  const workstreams = readWorkstreams(project, topThreads);
  return function unfinishedWorkstreamsOf(number: number): string[] {
    if (lastReading === null) return [UNKNOWN_WORKSTREAM];
    if (lastReading.kind !== "read") return [];
    const workstream = workstreams.find(({ contents }) => contents.numbers.includes(number));
    if (workstream !== undefined) return [workstream.id];
    // Écarté par le tri, un ticket ouvert n'a pas de chantier.
    if (openNumbers(lastReading).has(number)) return [];
    const found = closed.found.find((known) => known.number === number);
    if (found === undefined) return [UNKNOWN_WORKSTREAM];
    if (found.type === "pullRequest") return found.closes.flatMap(unfinishedWorkstreamsOf);
    const parent = subTicketParent(found);
    return parent === null ? [] : unfinishedWorkstreamsOf(parent);
  };
}

/** Les threads de ces projets qui ont reçu une commande d'étape et n'ont aucun de ces chantiers, tant qu'ils travaillent ou attendent l'humain. */
function readThreadsWithoutStartedWorkstream(projects: DashboardProject[], topThreads: TopThread[], started: PlacedWorkstream[]): PlacedThreadWithoutStartedWorkstream[] {
  const hasStartedWorkstream = (thread: TopThread) =>
    projects.some((project) => {
      const attached = attachedNumbers(project, thread);
      return started.some(({ projectId, contents }) => projectId === project.id && contents.numbers.some((number) => attached.includes(number)));
    });
  return topThreads.flatMap((thread) => {
    // Avant la première lecture de son projet, on ne sait pas s'il a un chantier.
    const project = projects.find(({ id, lastReading }) => id === thread.projectId && lastReading !== null);
    const command = thread.summary?.commands.at(-1);
    const expectation = expectationOf(thread);
    if (project === undefined || command === undefined || thread.archived || (thread.activity !== "working" && expectation === null) || hasStartedWorkstream(thread)) return [];
    const { name, withThread = name } = stepOf(command.step);
    return {
      threadId: thread.id,
      projectName: project.name,
      title: thread.title,
      whoActs: whoActsOn([thread], thread, false, false),
      detail: expectation?.reason ?? null,
      usageLimitRetryAt: thread.usageLimitRetryAt,
      action: openingOf(thread),
      stepName: withThread,
      step: command.step,
      underway: true,
      lastMovedAt: thread.lastActiveAt,
    };
  });
}

/** Les cartes de la section « À trier » : celle d'un projet reste tant qu'un thread le trie, même vide. `toTriage` : les chantiers de la section, dans l'ordre. */
function readProjectTriages(projects: DashboardProject[], topThreads: TopThread[], workstreams: PlacedWorkstream[], toTriage: PlacedWorkstream[]): ProjectTriage[] {
  const rank = ({ projectId }: ProjectTriage) => toTriage.findIndex((workstream) => workstream.projectId === projectId);
  return projects
    .filter(({ lastReading }) => lastReading !== null)
    .map((project) => {
      const ofProject = ({ projectId }: PlacedWorkstream) => projectId === project.id;
      const { working, usageLimitRetryAt, whoActs, action } = readProjectTriage(project, topThreads, workstreams.filter(ofProject));
      return {
        projectId: project.id,
        projectName: project.name,
        tickets: toTriage.filter(ofProject).map(({ reference, url }) => ({ reference, url })),
        working,
        usageLimitRetryAt,
        whoActs,
        action,
      };
    })
    .filter(({ tickets, working }) => tickets.length > 0 || working)
    .sort((a, b) => rank(a) - rank(b));
}

/** Le tri d'un projet entier. `workstreams` : tous ses chantiers. */
function readProjectTriage(
  project: DashboardProject,
  topThreads: TopThread[],
  workstreams: PlacedWorkstream[],
): Pick<ProjectTriage, "working" | "usageLimitRetryAt" | "whoActs" | "action"> & Pick<LaunchDecision, "launchPermission"> {
  const thread = leadingThread(topThreads.filter((thread) => thread.activity !== "stopped" && triagesProject(project, thread)));
  if (thread !== null)
    return {
      working: true,
      usageLimitRetryAt: thread.usageLimitRetryAt,
      whoActs: whoActsOn([thread], thread, false, false),
      action: openingOf(thread),
      launchPermission: { kind: "refused", reason: thread.activity === "working" ? "un tri travaille déjà sur ce projet" : "bb peut encore relancer le dernier tri de ce projet" },
    };
  const count = workstreams.filter(({ step }) => step === "triage").length;
  const launch = count === 0 ? { refusal: "il n'y a plus de ticket à trier" } : { label: count === 1 ? "Trier" : `Trier les ${count}`, command: LAUNCHED_COMMANDS.triage };
  const { launchAction, launchPermission } = decideLaunch(project, launch, { request: { projectId: project.id, step: "triage" }, subject: project.name, otherWork: null });
  return { working: false, usageLimitRetryAt: null, whoActs: "human", action: launchAction, launchPermission };
}

/** De quoi trouver le thread de premier niveau d'un thread, lui-même compris. */
function topThreadFinder(threads: DashboardThread[]) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return function topThreadOf(thread: DashboardThread): DashboardThread {
    const parent = thread.parentId === null ? undefined : byId.get(thread.parentId);
    return parent ? topThreadOf(parent) : thread;
  };
}

/**
 * Ce que fait un thread de premier niveau, ses enfants compris : `working` s'il travaille ou attend une limite d'usage, `mayResume` si bb peut
 * encore le relancer seul, `stopped` s'il est arrêté pour de bon ou archivé.
 */
type Activity = "working" | "mayResume" | "stopped";
/** Un thread de premier niveau. Son `usageLimitRetryAt` est l'heure la plus proche de lui et de ses enfants, et `null` tant que l'un d'eux travaille vraiment. Son `hasPendingInteraction`, lui, ne dit rien d'eux : lire `askingThreadId`. */
interface TopThread extends Omit<DashboardThread, "working" | "mayBeRetried"> {
  activity: Activity;
  /** Celui qui pose une question à l'humain, lui-même ou l'un de ses enfants, ou `null`. */
  askingThreadId: string | null;
}
/** Les threads de premier niveau. Archivé, un thread ne travaille plus ; et sa revue guidée n'attend plus rien une fois sa pull request fermée. */
function readTopThreads(threads: DashboardThread[], projects: DashboardProject[]): TopThread[] {
  const topThreadOf = topThreadFinder(threads);
  const working = new Set(threads.filter((thread) => thread.working).map(topThreadOf));
  const mayResume = new Set(threads.filter((thread) => thread.mayBeRetried).map(topThreadOf));
  const retryAtOf = (topThread: DashboardThread) => (working.has(topThread) ? null : earliestRetryAt(threads.filter((thread) => topThreadOf(thread) === topThread)));
  const asking = threads.filter((thread) => thread.hasPendingInteraction);
  const askingIn = (topThread: DashboardThread) => (topThread.hasPendingInteraction ? topThread : asking.find((thread) => topThreadOf(thread) === topThread));
  return threads
    .filter((thread) => topThreadOf(thread) === thread)
    .map((thread) => {
      const { working: _, mayBeRetried: __, ...facts } = thread;
      const usageLimitRetryAt = thread.archived ? null : retryAtOf(thread);
      const activity = thread.archived ? "stopped" : working.has(thread) || usageLimitRetryAt !== null ? "working" : mayResume.has(thread) ? "mayResume" : "stopped";
      return {
        ...facts,
        activity,
        usageLimitRetryAt,
        askingThreadId: askingIn(thread)?.id ?? null,
        sittingExpectation: thread.sittingExpectation && reviewsClosedPullRequest(thread, projects) ? { ...thread.sittingExpectation, guidedReview: null } : thread.sittingExpectation,
      };
    });
}

/** Ce que les commandes d'un thread disent de lui, que l'on sache ou non ce que font ses enfants. */
type CommandedThread = Pick<DashboardThread, "projectId" | "summary">;

/** La première des heures où bb relancera ceux de ces threads qui attendent une limite d'usage, ou `null`. */
function earliestRetryAt(threads: Pick<DashboardThread, "usageLimitRetryAt">[]): number | null {
  const times = threads.flatMap(({ usageLimitRetryAt }) => usageLimitRetryAt ?? []);
  return times.length === 0 ? null : Math.min(...times);
}

/** Si la pull request de la dernière revue guidée de ce thread, celle que cite sa commande ou à défaut qu'il a créée, est fermée ; faux tant qu'on ne le sait pas. */
function reviewsClosedPullRequest(thread: DashboardThread, projects: DashboardProject[]): boolean {
  const command = thread.summary?.commands.filter(({ step }) => step === "review").at(-1);
  if (command === undefined) return false;
  const reviewing = { ...thread, summary: { ...thread.summary!, commands: [command] } };
  return projects.some((project) => {
    const { lastReading, readAt, failure } = project;
    // Une lecture plus ancienne que la commande peut dater d'avant la pull request.
    if (failure !== null || lastReading?.kind !== "read" || readAt! < command.at) return false;
    const numbers = attachedNumbers(project, reviewing);
    // Un ticket ouvert, cité ou créé à la place de la pull request, ne dit rien d'elle.
    return numbers.length > 0 && ![...lastReading.tickets, ...lastReading.pullRequests].some(({ number }) => numbers.includes(number));
  });
}

/** Si la dernière commande de ce thread est un tri sans numéro au début, qui concerne tout ce projet. */
function triagesProject({ id }: Pick<DashboardProject, "id">, { projectId, summary }: CommandedThread): boolean {
  const last = summary?.commands.at(-1);
  return projectId === id && last?.step === "triage" && last.cited.length === 0;
}

/** Les numéros des tickets et des pull requests de ce projet auxquels ce thread est rattaché. */
function attachedNumbers(project: Pick<DashboardProject, "id" | "repositoryName">, { projectId, summary }: CommandedThread): number[] {
  if (summary === null) return [];
  const { commands, created } = summary;
  const cited = commands.flatMap((command) => command.cited);
  // Un tri sans numéro au début concerne tout le projet : ni ce qu'il cite plus loin ni ce qu'il crée ne le rattache à rien.
  const besidesTriage = commands.filter(({ step }) => step !== "triage");
  const citedLater = besidesTriage.flatMap((command) => command.citedLater ?? []);
  const followsCreated = cited.length === 0 && besidesTriage.length > 0;
  return ownNumbers(project, projectId, [...cited, ...citedLater, ...(followsCreated ? created : [])]);
}

/** Parmi ce que cite ou crée un thread du projet `threadProjectId`, les numéros des tickets et des pull requests de ce projet-ci. */
const ownNumbers = ({ id, repositoryName }: Pick<DashboardProject, "id" | "repositoryName">, threadProjectId: string, githubNumbers: GithubNumber[]) =>
  githubNumbers
    .filter((known) => (known.repositoryName === null ? threadProjectId === id : known.repositoryName.toLowerCase() === repositoryName.toLowerCase()))
    .map(({ number }) => number);

/** Parmi les numéros auxquels ce thread est rattaché, ceux qu'il a cadrés : ceux que citent ses commandes de cadrage et, si aucune ne cite rien au début, ceux qu'il a créés. */
function framedNumbers(project: DashboardProject, thread: CommandedThread): number[] {
  if (thread.summary === null) return [];
  const attached = attachedNumbers(project, thread);
  const framing = thread.summary.commands.filter(({ step }) => step === "framing");
  return attachedNumbers(project, { ...thread, summary: { ...thread.summary, commands: framing } }).filter((number) => attached.includes(number));
}

/** La dernière commande d'étape d'un thread rattaché, qui en a toujours une. */
const lastCommand = ({ summary }: CommandedThread) => summary!.commands.at(-1)!;

/** L'étape que donnent à un chantier ceux de ses threads qui travaillent, ou `null`. */
function workingStep(threads: TopThread[]): Step | null {
  const commands = threads.filter(({ activity }) => activity === "working").map(lastCommand);
  const latest = commands.filter(({ step }) => step !== "triage").sort((a, b) => a.at - b.at).at(-1);
  return latest?.step ?? null;
}

/** Si ce thread, parmi ceux du chantier, s'occupe de cette étape. Celui qui y travaille s'en occupe, même si un autre est passé ensuite à une autre étape. */
function attendsTo(step: Step, thread: TopThread, threads: TopThread[]): boolean {
  const last = lastCommand(thread);
  if (thread.archived || last.step !== step) return false;
  return thread.activity === "working" || !threads.some((other) => other !== thread && other.summary!.commands.some((command) => command.at > last.at && command.step !== step));
}

/** Si ce thread, arrêté, devait mener l'étape au bout sans l'humain : le découpage d'une change spec, un développement ou une reprise. */
const leftUnfinished = (step: Step, thread: CommandedThread, mainTicket: Ticket | undefined) => lastCommand(thread).ledByAgentAlone && (step !== "framing" || mainTicket?.kind === "changeSpec");

/** Si le thread `attending`, qui s'occupe de cette étape, s'est arrêté sans la mener au bout. Ce que bb signale vaut même si une séance attend l'humain ; et tous ses sous-tickets fermés, un développement est allé au bout. */
const hasBrokenOff = (step: Step, attending: TopThread, mainTicket: Ticket | undefined, subTicketsClosed: boolean) =>
  attending.activity === "stopped" && (attending.failureReported || (hasStopped(attending) && !subTicketsClosed && leftUnfinished(step, attending, mainTicket)));

/** Ce qu'une carte montre au plus du dernier message de l'agent. */
const MESSAGE_END_LENGTH = 140;
/** La fin du dernier message de l'agent dans ce thread, entre guillemets et sans Markdown : son dernier paragraphe, coupé à gauche s'il est long, sans compter une commande d'étape ni ce qui l'annonce ; `null` sans texte. */
function endOfMessage({ summary }: CommandedThread): string | null {
  const paragraphs = withoutGivenCommands(summary?.lastAgentMessage ?? "").split(/\n\s*\n/).map((paragraph) =>
    paragraph
      .replace(/^\s*(?:[-*+>]|#+|\d+\.)\s+/gm, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|`/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const last = paragraphs.filter((paragraph) => /[\p{L}\p{N}]/u.test(paragraph) && !paragraph.endsWith(":")).at(-1);
  if (last === undefined) return null;
  return last.length <= MESSAGE_END_LENGTH ? `« ${last} »` : `« … ${last.slice(-MESSAGE_END_LENGTH).replace(/^\S*\s/, "")} »`;
}

/** Ce que ce thread attend de l'humain, le libellé de l'action qui y mène, et où elle fait arriver, dans quel thread ; `null` s'il n'attend rien. */
function expectationOf({ id, askingThreadId, sittingExpectation }: TopThread): { reason: string; label: string; threadId: string; place: ArrivalPlace } | null {
  if (askingThreadId !== null) return { reason: "L'agent attend ta réponse", label: "Répondre", threadId: askingThreadId, place: "conversation" };
  const { currentSeries = null, guidedReview = null } = sittingExpectation ?? {};
  if (currentSeries !== null) {
    const { unansweredCount } = currentSeries;
    return { reason: unansweredCount === 0 ? "Une série attend ton envoi" : `Une série de ${counted(unansweredCount, "question", "questions")} t'attend`, label: "Répondre", threadId: id, place: "currentSeries" };
  }
  if (guidedReview === null || guidedReview.reviewPosted) return null;
  const { unjudgedCount } = guidedReview;
  // Sans rien à juger, l'agent peut être en train de poster la review : la dire à poster la ferait poster deux fois.
  return { reason: unjudgedCount === 0 ? "Revue en cours · review pas encore postée" : `Revue prête · ${counted(unjudgedCount, "élément", "éléments")} à juger`, label: "Relire", threadId: id, place: "guidedReview" };
}

/** Si ce thread, non archivé, s'est arrêté pour de bon sans rien attendre de l'humain. */
const hasStopped = (thread: TopThread) => !thread.archived && thread.activity === "stopped" && expectationOf(thread) === null;

/** Ce thread et ceux qu'il emporterait, ou `null` si ce que bb en dit empêche de l'archiver. */
function toArchiveCandidate(topThread: TopThread, threads: DashboardThread[]): ArchiveCandidate | null {
  const topThreadOf = topThreadFinder(threads);
  const family = threads.filter((thread) => topThreadOf(thread).id === topThread.id);
  const unarchived = family.filter(({ archived }) => !archived);
  // Lié sans être un enfant, un thread partirait sans que rien ici n'ait dit ce qu'il fait.
  const carriesAnother = threads.some((thread) => !thread.archived && !family.includes(thread) && family.some(({ id }) => thread.carriedOffBy.includes(id)));
  if (!hasStopped(topThread) || carriesAnother || unarchived.some(({ pinned }) => pinned)) return null;
  return { threadId: topThread.id, archivedTogether: unarchived.map(({ id }) => id) };
}

/** La commande suivante du chantier qui réunit `numbers`, et celui de ces threads qui la donne, le dernier actif s'ils sont plusieurs ; `null` sans elle. */
function nextCommandOf(project: DashboardProject, step: Step, numbers: number[], threads: TopThread[]): { command: string; thread: TopThread } | null {
  for (const thread of threads.filter(hasStopped).sort((a, b) => b.lastActiveAt - a.lastActiveAt)) {
    const command = readGivenCommand(
      thread.summary?.lastAgentMessage ?? "",
      (given) => given.step === step && ownNumbers(project, thread.projectId, [...given.cited, ...(given.citedLater === null ? [] : [given.citedLater])]).some((number) => numbers.includes(number)),
    );
    if (command !== null) return { command, thread };
  }
  return null;
}

/** Celui de ces threads qu'ouvre l'action : celui qui attend l'humain, sinon celui qui travaille, sinon le dernier actif. */
function leadingThread(threads: TopThread[]): TopThread | null {
  const byPriority = (a: TopThread, b: TopThread) =>
    Number(expectationOf(b) !== null) - Number(expectationOf(a) !== null) || Number(b.activity === "working") - Number(a.activity === "working") || b.lastActiveAt - a.lastActiveAt;
  return [...threads].sort(byPriority)[0] ?? null;
}

/** Si ce thread mène ou a mené en dernier un développement ou une reprise de ce projet. */
function leadsExclusiveWork(project: Pick<DashboardProject, "id" | "repositoryName">, thread: CommandedThread): boolean {
  const step = thread.summary?.commands.at(-1)?.step;
  return step !== undefined && EXCLUSIVE_STEPS.includes(step) && (thread.projectId === project.id || attachedNumbers(project, thread).length > 0);
}

/** Le développement ou la reprise que mène un thread de ce projet, qui empêche d'en lancer un autre, tel que l'humain le lit ; `null` sans lui. */
function readExclusiveWork(project: DashboardProject, topThreads: TopThread[]): string | null {
  // Arrêté, celui que bb peut encore relancer seul ne libère la place qu'en apparence.
  const thread = topThreads.find((thread) => thread.activity !== "stopped" && leadsExclusiveWork(project, thread));
  if (thread === undefined) return null;
  const name = lastCommand(thread).step === "rework" ? "Reprise" : "Développement";
  const numbers = [...new Set(attachedNumbers(project, thread))].map((number) => `#${number}`);
  return `${[name, ...(numbers.length === 0 ? [] : ["de", numbers.join(", ")])].join(" ")} en cours sur le projet`;
}

/** `attending` : le thread qui s'occupe de l'étape. `awaiting` : ce thread, ou un autre qui travaille, attend une réponse. `held` : il est en file ou bloqué. */
function whoActsOn(threads: TopThread[], attending: TopThread | null, awaiting: boolean, held: boolean): WhoActs {
  if (attending !== null && expectationOf(attending) !== null) return "human";
  if (threads.some((thread) => thread.activity === "working" && thread.usageLimitRetryAt === null && expectationOf(thread) === null)) return "agent";
  // Une réponse attendue passe avant le reste : l'attente la cacherait.
  return (held || earliestRetryAt(threads) !== null) && !awaiting ? "waiting" : "human";
}

const mergeReason = ({ ciFailing }: PullRequest) => (ciFailing ? "Approuvée, mais la CI échoue" : "Approuvée");
const SUB_TICKETS_CLOSED = "Tous ses sous-tickets sont fermés";

/** `unanswered` : le premier ticket du chantier où il manque une réponse de l'humain. */
function actionOf(step: Step, attending: TopThread | null, pullRequest: PullRequest | undefined, unanswered: Ticket | undefined): Action | null {
  if (step === "clarification") return { label: "Répondre", target: { kind: "github", url: unanswered!.url } };
  if (step === "merge") return { label: pullRequest!.ciFailing ? "Voir la CI" : "Fusionner", target: { kind: "github", url: pullRequest!.url } };
  return attending === null ? null : openingOf(attending);
}

/** L'action qui ouvre ce thread, ou son enfant qui pose une question, là où il attend l'humain. */
function openingOf(thread: TopThread): Action {
  const { label, threadId, place } = expectationOf(thread) ?? { label: "Ouvrir le thread", threadId: thread.id, place: "conversation" };
  return { label, target: { kind: "thread", threadId, place } };
}

/** Le lancement d'une étape : le libellé de l'action, et la commande sur laquelle s'ouvre le message du thread. */
interface StepLaunch {
  label: string;
  command: string;
}
/** Le lancement de cette étape, par la commande suivante s'il y en a une ; `null` si elle ne se lance pas. `stopped` : un thread s'en est occupé, puis s'est arrêté pour de bon. */
function launchOf(step: Step, mainTickets: Ticket[], pullRequest: PullRequest | undefined, stopped: boolean, nextCommand: string | null): StepLaunch | null {
  // Le développement d'une pull request sans ticket ne se lance pas.
  if (step === "development" && mainTickets.length === 0) return null;
  const command = nextCommand ?? defaultCommandOf(step, mainTickets, pullRequest);
  if (command === null) return null;
  // Un brouillon sans thread est un travail interrompu.
  const relaunched = EXCLUSIVE_STEPS.includes(step) && (stopped || pullRequest?.draft === true);
  return { label: relaunched ? "Relancer" : launchLabel(command), command };
}

/** La commande qui lance cette étape quand aucun thread n'en donne ; `null` si elle ne se lance pas d'ici. */
function defaultCommandOf(step: Step, mainTickets: Ticket[], pullRequest: PullRequest | undefined): string | null {
  if (step === "review") return `${LAUNCHED_COMMANDS.guidedReview} ${pullRequest!.number}`;
  if (step === "rework") return `${LAUNCHED_COMMANDS.rework} ${pullRequest!.number}`;
  const [mainTicket] = mainTickets;
  if (mainTicket === undefined || !LAUNCHED_FROM_TICKET.includes(step)) return null;
  const { kind, number } = mainTicket;
  if (step === "development") {
    const command = kind === "changeSpec" && mainTickets.length === 1 ? LAUNCHED_COMMANDS.changeSpecDevelopment : LAUNCHED_COMMANDS.development;
    return [command, ...mainTickets.map((ticket) => ticket.number)].join(" ");
  }
  if (kind === "wayfinderMap") return `${LAUNCHED_COMMANDS.wayfinderMap} ${number}`;
  return `${kind === "changeSpec" ? LAUNCHED_COMMANDS.slicing : LAUNCHED_COMMANDS.grilling} ${number}`;
}

/** Si une étape se lance : ce qu'en montre le dashboard et ce que le serveur en permet, décidés ensemble ; seule la file peut encore faire attendre ce qui est permis. */
interface LaunchDecision {
  /** L'action qui la lance, ou la met en file quand un autre travail la retient ; `null` si elle ne se lance pas. */
  launchAction: Action | null;
  launchPermission: LaunchPermission;
  /** Le développement ou la reprise du projet qui la retient, ou `null`. */
  otherWork: string | null;
}
/** `launch` : ce qui se lance, ou pourquoi rien ne se lance, tel que l'humain le lit. `subject` : ce que nomme le thread après l'étape. */
function decideLaunch(
  { failure }: DashboardProject,
  launch: StepLaunch | { refusal: string },
  { request, subject, otherWork }: { request: LaunchRequest; subject: string; otherWork: string | null },
): LaunchDecision {
  if ("refusal" in launch) return { launchAction: null, launchPermission: { kind: "refused", reason: launch.refusal }, otherWork: null };
  // Un projet qui ne se lit plus garde ses chantiers, mais rien ne s'y lance.
  if (failure !== null) return { launchAction: null, launchPermission: { kind: "refused", reason: unreadableReason(failure) }, otherWork };
  return {
    launchAction: { label: otherWork === null ? launch.label : "Mettre en file", target: { kind: "launch", request } },
    launchPermission:
      otherWork === null ? { kind: "allowed", message: launchMessage(launch.command), threadTitle: `${stepOf(request.step).name} · ${subject}` } : { kind: "mustQueue" },
    otherWork,
  };
}
const unreadableReason = (failure: ProjectFailure) => `son projet ne se lit pas : ${PROJECT_FAILURES[failure]}`;

/** Ce qui empêche de lancer l'étape de ce chantier, hors d'un autre développement du projet, tel que l'humain le lit après « n'est pas lancé : ». */
function obstacleOf(occupied: boolean, subTicketsClosed: boolean, blockedBy: TicketLink[]): string | null {
  if (occupied) return "un thread s'occupe déjà de cette étape";
  if (subTicketsClosed) return lowerFirst(SUB_TICKETS_CLOSED);
  return blockedBy.length === 0 ? null : `il est bloqué par ${blockedBy.map(({ reference }) => reference).join(", ")}`;
}

/** Si cette change spec ou ce lot n'a plus de sous-ticket ouvert. shortcut: un sous-ticket ouvert dans un autre dépôt passe pour fermé ; lire le compte des fermés si le cas se présente. */
const hasOnlyClosedSubTickets = ({ kind, number, subTicketCount }: Ticket, tickets: Ticket[]) =>
  (kind === "changeSpec" || kind === "batch") && subTicketCount > 0 && !tickets.some(({ parent }) => parent === number);

/** Le numéro du ticket dont celui-ci est un sous-ticket, ou `null` : une change spec est toujours un ticket principal, même sous une carte wayfinder. */
const subTicketParent = ({ kind, parent }: Pick<Ticket, "kind" | "parent">) => (kind === "changeSpec" ? null : parent);

/** De quoi trouver le ticket principal d'un ticket ouvert, lui-même compris ; `null` quand le tri a écarté ce ticket principal. */
function mainTicketFinder(tickets: Ticket[]) {
  const byNumber = new Map(tickets.map((ticket) => [ticket.number, ticket]));
  return function mainTicketOf(ticket: Ticket): Ticket | null {
    const parent = subTicketParent(ticket);
    const openParent = parent === null ? undefined : byNumber.get(parent);
    if (openParent) return mainTicketOf(openParent);
    return ticket.setAside ? null : ticket;
  };
}

/** Les chantiers : un par ticket principal, sauf ceux que réunit une même pull request, et un par pull request qui n'en ferme aucun. */
function groupByPullRequest(tickets: Ticket[], pullRequests: PullRequest[], mainTicketOf: (ticket: Ticket) => Ticket | null) {
  let groups: { mainTickets: Ticket[]; pullRequests: PullRequest[] }[] = tickets
    .filter((ticket) => mainTicketOf(ticket) === ticket)
    .map((ticket) => ({ mainTickets: [ticket], pullRequests: [] }));
  // De la première ouverte à la dernière, qui donne l'étape.
  for (const pullRequest of [...pullRequests].sort((a, b) => a.number - b.number)) {
    const closedMainTickets = tickets.filter(({ number }) => pullRequest.closes.includes(number)).map(mainTicketOf);
    const joined = groups.filter(({ mainTickets }) => mainTickets.some((ticket) => closedMainTickets.includes(ticket)));
    const mainTickets = joined.flatMap((group) => group.mainTickets).sort((a, b) => a.number - b.number);
    groups = [{ mainTickets, pullRequests: [...joined.flatMap((group) => group.pullRequests), pullRequest] }, ...groups.filter((group) => !joined.includes(group))];
  }
  return groups;
}

function pullRequestStep(pullRequest: PullRequest): Step {
  const { draft, conflicting, lastReview, discussion } = pullRequest;
  const unanswered =
    needsDiscussion(pullRequest) &&
    discussion !== null &&
    (discussion.reviewThreads.some(({ resolved, lastMessageBy }) => !resolved && lastMessageBy === "human") || discussion.messages.some(({ by, answered }) => by === "human" && !answered));
  if (unanswered) return "rework";
  if (draft) return "development";
  if (conflicting) return "rework";
  return lastReview === "approved" ? "merge" : "review";
}

const hasAnswer = ({ labelStep, lastCommentByHuman }: Ticket) => labelStep === "clarification" && lastCommentByHuman;
const awaitsAnswer = (ticket: Ticket) => ticket.labelStep === "clarification" && !hasAnswer(ticket);

function ticketStep(ticket: Ticket, subTickets: Ticket[]): Step {
  if (ticket.kind === "wayfinderMap" || (ticket.kind === "changeSpec" && ticket.subTicketCount === 0)) return "framing";
  if (ticket.labelStep === "triage" || hasAnswer(ticket)) return "triage";
  return subTickets.length > 0 && subTickets.every(awaitsAnswer) ? "clarification" : ticket.labelStep;
}

/** Le genre d'un ticket principal et le nombre de ses sous-tickets, quand il y a quelque chose à en dire. */
function kindDetail({ kind, subTicketCount }: Ticket): string | null {
  const parts = [...(kind === null ? [] : [KIND_NAMES[kind]]), ...(subTicketCount === 0 ? [] : [counted(subTicketCount, "ticket", "tickets")])];
  return parts.length === 0 ? null : parts.join(" · ");
}

/** « Une série de 3 questions t'attend · carte wayfinder ». */
function joinDetails(...details: (string | null)[]): string | null {
  const [first, ...others] = details.filter((detail) => detail !== null);
  return first === undefined ? null : [first, ...others.map(lowerFirst)].join(" · ");
}

const lowerFirst = (text: string) => `${text[0]!.toLowerCase()}${text.slice(1)}`;
