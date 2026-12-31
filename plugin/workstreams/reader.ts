// Le lecteur des chantiers : pur, sans rien de bb ni de GitHub. Il reçoit les projets lus et les threads résumés, et rend la vue du
// dashboard, que l'app affiche sans rien recalculer. Toutes les règles du contexte vivent ici ; ce que le plugin reconnaît du
// framework, dans `framework.ts`.
import { z } from "zod";
import { counted } from "../lib/counted";
import { ghFailureSchema } from "../lib/gh-failure";
import type { SittingExpectation, ArrivalPlace } from "../sitting";
import { PROJECT_FAILURES } from "./failures";
import { LAUNCHED_COMMANDS, readCreations, readStepCommand } from "./framework";

/** Les étapes, dans l'ordre du flux. */
const stepSchema = z.enum(["triage", "clarification", "framing", "development", "review", "rework", "merge"]);
export type Step = z.infer<typeof stepSchema>;

/** Ce que l'app demande de lancer : un chantier, et l'étape que l'humain y voyait ; ou le tri de tout un projet. */
export const launchRequestSchema = z.union([
  z.object({ projectId: z.string().min(1), workstreamId: z.string().min(1), step: stepSchema }).strict(),
  z.object({ projectId: z.string().min(1), step: z.literal("triage") }).strict(),
]);
export type LaunchRequest = z.infer<typeof launchRequestSchema>;
/** Ce qui part dans le thread à créer, et son nom ; ou pourquoi rien ne part, tel que l'humain le lit. */
export type LaunchPermission = { kind: "allowed"; message: string; threadTitle: string } | { kind: "refused"; reason: string };

const ticketSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  kind: z.enum(["changeSpec", "batch", "wayfinderMap"]).nullable(),
  /** L'étape que disent ses labels, sans rien savoir de ses commentaires ni de ses sous-tickets. */
  labelStep: z.enum(["triage", "clarification", "framing", "development"]),
  /** Écarté par le tri. */
  setAside: z.boolean(),
  /** Le numéro de son ticket parent dans le même projet, ouvert ou non. */
  parent: z.number().nullable(),
  /** Tous ses sous-tickets, fermés compris. */
  subTicketCount: z.number(),
  /** Les tickets qui le bloquent, ouverts ou non, d'un autre projet compris. */
  blockers: z.array(z.object({ reference: z.string(), url: z.string(), open: z.boolean() })),
  lastCommentByHuman: z.boolean(),
  openedAt: z.number(),
  updatedAt: z.number(),
});
export type Ticket = z.infer<typeof ticketSchema>;

const authorSchema = z.enum(["human", "agent", "other"]);
export type Author = z.infer<typeof authorSchema>;

const pullRequestSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  draft: z.boolean(),
  conflicting: z.boolean(),
  /** Si la CI échoue sur son dernier commit ; faux tant qu'elle tourne. */
  ciFailing: z.boolean(),
  /** Les numéros des tickets du même projet qu'elle ferme, ouverts ou non. */
  closes: z.array(z.number()),
  /** La dernière review où l'humain approuve ou demande des changements, ou sa révocation. */
  lastReview: z.enum(["approved", "changesRequested", "dismissed"]).nullable(),
  /** Ses fils de review, puis ses commentaires et ses textes de review ; `null` quand ils n'ont pas à être lus. */
  discussion: z
    .object({
      reviewThreads: z.array(z.object({ resolved: z.boolean(), lastMessageBy: authorSchema })),
      messages: z.array(z.object({ by: authorSchema, answered: z.boolean() })),
    })
    .nullable(),
  updatedAt: z.number(),
});
export type PullRequest = z.infer<typeof pullRequestSchema>;

/** Pourquoi un projet ne se lit pas sur GitHub : l'échec de `gh`, le dépôt introuvable ou le quota épuisé. */
export const projectFailureSchema = z.enum([...ghFailureSchema.options, "repositoryNotFound", "quotaExhausted"]);
export type ProjectFailure = z.infer<typeof projectFailureSchema>;

/** Ce que rend la lecture d'un projet : ses tickets ouverts et ses pull requests ouvertes, tous, ou pourquoi il n'y en a pas. */
export const projectReadingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), tickets: z.array(ticketSchema), pullRequests: z.array(pullRequestSchema) }),
  z.object({ kind: z.literal("withoutFramework") }),
  z.object({ kind: z.literal("failed"), failure: projectFailureSchema }),
]);
export type ProjectReading = z.infer<typeof projectReadingSchema>;
export type SuccessfulReading = Exclude<ProjectReading, { kind: "failed" }>;

/** Un projet de bb dont le dépôt est sur GitHub. */
export interface DashboardProject {
  id: string;
  name: string;
  /** `propriétaire/nom`. */
  repositoryName: string;
  /** Sa dernière lecture réussie et son heure, ou `null` avant elle. */
  lastReading: SuccessfulReading | null;
  readAt: number | null;
  /** Pourquoi la dernière tentative a échoué, ou `null` si elle a réussi. */
  failure: ProjectFailure | null;
}

/** Le numéro d'un ticket ou d'une pull request que cite ou crée un thread. */
export interface GithubNumber {
  /** `propriétaire/nom`, ou `null` pour le dépôt du projet du thread. */
  repositoryName: string | null;
  number: number;
}
/** Ce qui se passe dans un thread et sert à le résumer. */
export type ThreadEntry = { kind: "humanMessage"; text: string; at: number } | { kind: "shellCommand"; command: string; output: string };
export interface ThreadSummary {
  /** Les commandes d'étape qu'il a reçues, dans l'ordre. */
  commands: { step: Step; cited: GithubNumber[]; at: number }[];
  /** Les tickets et les pull requests que l'agent y a créés. */
  created: GithubNumber[];
}
export interface DashboardThread {
  id: string;
  projectId: string;
  parentId: string | null;
  archived: boolean;
  working: boolean;
  /** Si l'agent y attend la réponse à une question posée avec l'outil de bb, comme bb le nomme. */
  hasPendingInteraction: boolean;
  lastActiveAt: number;
  /** `null` tant qu'il n'est pas résumé, et pour un thread enfant, dont seul l'état compte. */
  summary: ThreadSummary | null;
  /** Ce qu'une séance y attend de l'humain ; `null` tant qu'il n'est pas lu, ou quand il n'est rattaché à rien. */
  sittingExpectation: SittingExpectation | null;
}

export interface TicketLink {
  reference: string;
  url: string;
}
/** Qui doit agir sur un chantier : l'humain, l'agent, ou personne tant qu'il est en attente. */
export type WhoActs = "human" | "agent" | "waiting";
/** Où mène l'action d'un chantier, ou ce qu'elle lance. */
export interface Action {
  label: string;
  target: { kind: "thread"; threadId: string; place: ArrivalPlace } | { kind: "github"; url: string } | LaunchTarget;
}
/** `inactive` : un autre développement ou une autre reprise du projet empêche ce lancement, et le détail du chantier le dit. */
export interface LaunchTarget {
  kind: "launch";
  request: LaunchRequest;
  inactive: boolean;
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
  /** Pourquoi c'est à l'humain, ou pourquoi il est en attente, puis le genre de son ticket principal et le nombre de ses sous-tickets. */
  detail: string | null;
  /** `null` quand son étape ne se lance pas d'ici ; un lancement que retient un autre développement reste, inactif. */
  action: Action | null;
  /** De quoi relancer, à côté de l'action, l'étape dont le thread s'est arrêté ; `null` si elle ne se relance pas. */
  relaunch: Action | null;
  /** Le nom de son étape. */
  stepName: string;
  /** Sa pull request, sinon son ticket. */
  url: string;
  blockedBy: TicketLink[];
  /** Ses sous-tickets où il manque une réponse de l'humain. */
  awaitingAnswer: TicketLink[];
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
  /** Si un thread trie le projet. */
  working: boolean;
  whoActs: WhoActs;
  /** Ouvre le thread qui trie le projet, ou lance le tri ; `null` quand le dashboard ne le peut pas. */
  action: Action | null;
}
export interface BacklogGroup extends WorkstreamGroup {
  /** Dans la section « À trier » seulement : ses cartes, une par projet, à montrer à la place de ses chantiers. */
  projectTriages?: ProjectTriage[];
}
export interface DashboardView {
  /** L'accueil du téléphone : les chantiers commencés où c'est à l'humain d'agir, du plus proche au plus loin de la fusion. */
  awaitingHuman: Workstream[];
  /** Les autres chantiers commencés, dans le même ordre : ils avancent sans l'humain, ou patientent. */
  withoutHuman: Workstream[];
  /** L'accueil du bureau : tous les chantiers commencés, dans leurs colonnes, vides comprises. */
  kanban: WorkstreamGroup[];
  /** Les chantiers pas commencés, par étape ; sans les étapes qui n'en ont pas. */
  backlog: BacklogGroup[];
  /** Les projets lus, qui suivent le framework. */
  projects: { id: string; name: string }[];
  unreadable: { id: string; name: string; failure: ProjectFailure; readAt: number | null }[];
  /** Si un projet attend encore sa première lecture. On ne sait pas s'il suit le framework : il n'est pas nommé. */
  firstReadingPending: boolean;
}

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
const COLUMNS: { name: string; steps: Step[]; underway?: boolean }[] = [
  { name: "Cadrage", steps: ["framing", "clarification", "triage"] },
  { name: "Prêt", steps: ["development"], underway: false },
  { name: "Développement", steps: ["development"], underway: true },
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

export function readDashboard(projects: DashboardProject[], threads: DashboardThread[]): DashboardView {
  const topThreads = readTopThreads(threads);
  const shown = projects.filter(({ lastReading }) => lastReading?.kind !== "withoutFramework");
  const workstreams = shown.flatMap((project) => readWorkstreams(project, topThreads));
  const started = workstreams.filter((workstream) => workstream.started).sort(byTurn);
  const byStep = STEPS.flatMap(({ step }) => started.filter((workstream) => workstream.step === step));
  const notStarted = workstreams.filter((workstream) => !workstream.started).sort((a, b) => a.openedAt - b.openedAt);
  const backlogOf = (step: Step) => notStarted.filter((workstream) => workstream.step === step);
  const projectTriages = readProjectTriages(shown, topThreads, workstreams, backlogOf("triage"));
  return {
    awaitingHuman: byStep.filter(({ whoActs }) => whoActs === "human").map(toWorkstream),
    withoutHuman: byStep.filter(({ whoActs }) => whoActs !== "human").map(toWorkstream),
    kanban: COLUMNS.map(({ name, steps, underway }) => ({
      name,
      workstreams: started
        .filter((workstream) => steps.includes(workstream.step) && (underway === undefined || workstream.underway === underway))
        .map((workstream) => ({ ...toWorkstream(workstream), detail: columnDetail(workstream, steps[0]!) })),
    })),
    backlog: BACKLOG_SECTIONS.map(({ name, step }) => ({ name, workstreams: backlogOf(step).map(toWorkstream), ...(step === "triage" && { projectTriages }) })).filter(
      ({ workstreams, projectTriages = [] }) => workstreams.length + projectTriages.length > 0,
    ),
    projects: shown.flatMap(({ id, name, lastReading }) => (lastReading === null ? [] : [{ id, name }])),
    unreadable: shown.flatMap(({ id, name, failure, readAt }) => (failure === null ? [] : [{ id, name, failure, readAt }])),
    firstReadingPending: shown.some(({ lastReading, failure }) => lastReading === null && failure === null),
  };
}

/** Le lancement que demande l'humain, si l'action de ce chantier, ou du tri de ce projet, le permet encore. */
export function readLaunch(project: DashboardProject, threads: DashboardThread[], request: LaunchRequest): LaunchPermission {
  // Avant de chercher le chantier : un projet jamais lu n'en a aucun.
  if (project.failure !== null) return { kind: "refused", reason: unreadableReason(project.failure) };
  const topThreads = readTopThreads(threads);
  const workstreams = readWorkstreams(project, topThreads);
  if (!("workstreamId" in request)) return readProjectTriage(project, topThreads, workstreams).launchPermission;
  const { workstreamId, step } = request;
  const workstream = workstreams.find(({ id }) => id === workstreamId);
  if (workstream === undefined) return { kind: "refused", reason: "ce chantier n'est plus au dashboard" };
  if (workstream.step !== step) return { kind: "refused", reason: `le chantier a changé d'étape, il est maintenant « ${workstream.stepName} »` };
  return workstream.launchPermission;
}

/** Si la discussion de cette pull request est à lire : elle coûte une requête de plus, et ne compte qu'après une demande de changements. */
export const needsDiscussion = ({ lastReview }: Pick<PullRequest, "lastReview">) => lastReview === "changesRequested";

/** Le résumé d'un thread, d'après ce qui s'y est passé, dans l'ordre. */
export function summarizeThread(entries: ThreadEntry[]): ThreadSummary {
  const summary: ThreadSummary = { commands: [], created: [] };
  for (const entry of entries) {
    if (entry.kind === "shellCommand") summary.created.push(...readCreations(entry.command, entry.output));
    else {
      const command = readStepCommand(entry.text);
      if (command !== null) summary.commands.push({ ...command, at: entry.at });
    }
  }
  return summary;
}

/** Si ce thread, ou celui dont il est l'enfant, est rattaché à un ticket ou à une pull request de ce projet, ou trie le projet. */
export function concernsProject(project: Pick<DashboardProject, "id" | "repositoryName">, threadId: string, threads: DashboardThread[]): boolean {
  const thread = threads.find(({ id }) => id === threadId);
  if (thread === undefined) return false;
  const topThread = topThreadFinder(threads)(thread);
  return triagesProject(project, topThread) || attachedNumbers(project, topThread).length > 0;
}

/** Un chantier, et ce qui dit où le ranger dans chaque vue. */
interface PlacedWorkstream extends Workstream {
  step: Step;
  launchPermission: LaunchPermission;
  /** Si son étape est en cours : un thread la mène, ou sa pull request est en brouillon. */
  underway: boolean;
  started: boolean;
  /** L'ouverture de son ticket ; sans ticket, il est commencé, et elle ne sert pas. */
  openedAt: number;
  lastMovedAt: number;
}

const toWorkstream = ({ step, launchPermission, underway, started, openedAt, lastMovedAt, ...workstream }: PlacedWorkstream): Workstream => workstream;
/** L'humain, puis l'agent, puis l'attente ; à égalité, celui qui n'a pas bougé depuis le plus longtemps. */
const byTurn = (a: PlacedWorkstream, b: PlacedWorkstream) => TURNS.indexOf(a.whoActs) - TURNS.indexOf(b.whoActs) || a.lastMovedAt - b.lastMovedAt;
/** Le détail d'un chantier dans une colonne : il dit aussi son étape quand le nom de la colonne ne la dit pas, ou quand il n'y a rien d'autre à dire. */
const columnDetail = ({ step, stepName, detail }: PlacedWorkstream, columnStep: Step) => (detail === null ? stepName : step === columnStep ? detail : `${stepName} · ${detail}`);

function readWorkstreams(project: DashboardProject, topThreads: DashboardThread[]): PlacedWorkstream[] {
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
    const attending = leadingThread(threads.filter((thread) => attendsTo(step, thread, threads)));
    const blockedBy = step === "development" && !pullRequest ? mainTicket!.blockers.filter(({ open }) => open).map(({ reference, url }) => ({ reference, url })) : [];
    const awaitingAnswer = subTickets.filter(awaitsAnswer);
    const subTicketsClosed = LAUNCHED_FROM_TICKET.includes(step) && mainTickets.length > 0 && mainTickets.every((ticket) => hasOnlyClosedSubTickets(ticket, tickets));
    const stopped = attending !== null && !attending.working && expectationOf(attending) === null;
    // Une étape dont un thread s'occupe ne se lance pas ; mais un développement ou une reprise arrêtés se relancent.
    const occupied = attending !== null && !(stopped && EXCLUSIVE_STEPS.includes(step));
    const obstacle = obstacleOf(occupied, subTicketsClosed, blockedBy);
    const launch = obstacle === null ? launchOf(step, mainTickets, pullRequest, stopped) : null;
    const subject = mainTickets.length === 1 ? mainTicket! : pullRequest!;
    const workstreamId = `${id}/${(mainTicket ?? pullRequest!).number}`;
    const reference = mainTicket ? mainTickets.map(({ number }) => `#${number}`).join(", ") : `PR #${pullRequest!.number}`;
    const { otherWork, launchAction, launchPermission } = decideLaunch(project, launch ?? { refusal: obstacle ?? "cette étape ne se lance pas d'ici" }, {
      request: { projectId: id, workstreamId, step },
      subject: `${reference} ${subject.title}`,
      otherWork: EXCLUSIVE_STEPS.includes(step) ? exclusiveWork : null,
    });
    // Un tri qui travaille ne mène pas l'étape, mais sa question attend l'humain elle aussi.
    const awaiting = [attending, ...threads.filter(({ working }) => working)].flatMap((thread) => (thread && expectationOf(thread)) ?? [])[0];
    // Une pull request en brouillon est en développement, même sans thread.
    const underway = attending !== null || (step === "development" && pullRequest !== undefined);
    const { withoutThread, withThread = withoutThread } = stepOf(step);
    return {
      id: workstreamId,
      projectId: id,
      projectName: name,
      reference,
      title: subject.title,
      whoActs: whoActsOn(threads, attending, awaiting !== undefined, blockedBy.length > 0 || (attending === null && otherWork !== null)),
      detail: joinDetails(
        awaiting?.reason ?? (step === "merge" ? mergeReason(pullRequest!) : stopped ? "Le thread s'est arrêté" : null),
        subTicketsClosed ? SUB_TICKETS_CLOSED : null,
        otherWork,
        mainTickets.length === 1 ? kindDetail(mainTicket!) : null,
      ),
      action:
        actionOf(step, attending, pullRequest, [...mainTickets, ...subTickets].find(awaitsAnswer)) ??
        (subTicketsClosed ? { label: "Voir le ticket", target: { kind: "github", url: mainTicket!.url } } : launchAction),
      relaunch: attending === null ? null : launchAction,
      step,
      launchPermission,
      underway,
      started:
        underway || pullRequest !== undefined || mainTicket!.kind === "wayfinderMap" || mainTicket!.kind === "changeSpec" || topThreads.some((thread) => framedNumbers(project, thread).some((number) => numbers.includes(number))),
      openedAt: mainTicket?.openedAt ?? 0,
      lastMovedAt: attending?.lastActiveAt ?? (pullRequest ?? mainTicket!).updatedAt,
      stepName: underway ? withThread : withoutThread,
      url: (pullRequest ?? mainTicket!).url,
      blockedBy,
      awaitingAnswer: awaitingAnswer.map(({ number, url }) => ({ reference: `#${number}`, url })),
    };
  });
  // Un chantier à trier que personne ne trie à part l'est avec tous ceux du projet.
  const { action } = readProjectTriage(project, topThreads, workstreams);
  return workstreams.map((workstream) => (workstream.step === "triage" && workstream.action === null ? { ...workstream, action } : workstream));
}

/** Les cartes de la section « À trier » : celle d'un projet reste tant qu'un thread le trie, même vide. `toTriage` : les chantiers de la section, dans l'ordre. */
function readProjectTriages(projects: DashboardProject[], topThreads: DashboardThread[], workstreams: PlacedWorkstream[], toTriage: PlacedWorkstream[]): ProjectTriage[] {
  const rank = ({ projectId }: ProjectTriage) => toTriage.findIndex((workstream) => workstream.projectId === projectId);
  return projects
    .filter(({ lastReading }) => lastReading !== null)
    .map((project) => {
      const ofProject = ({ projectId }: PlacedWorkstream) => projectId === project.id;
      const { working, whoActs, action } = readProjectTriage(project, topThreads, workstreams.filter(ofProject));
      return {
        projectId: project.id,
        projectName: project.name,
        tickets: toTriage.filter(ofProject).map(({ reference, url }) => ({ reference, url })),
        working,
        whoActs,
        action,
      };
    })
    .filter(({ tickets, working }) => tickets.length > 0 || working)
    .sort((a, b) => rank(a) - rank(b));
}

/** Le tri d'un projet entier. `workstreams` : tous ses chantiers, commencés compris, car le tri les prend aussi. */
function readProjectTriage(
  project: DashboardProject,
  topThreads: DashboardThread[],
  workstreams: PlacedWorkstream[],
): Pick<ProjectTriage, "working" | "whoActs" | "action"> & Pick<LaunchDecision, "launchPermission"> {
  const thread = leadingThread(topThreads.filter((thread) => thread.working && triagesProject(project, thread)));
  if (thread !== null)
    return { working: true, whoActs: whoActsOn([thread], thread, false, false), action: openingOf(thread), launchPermission: { kind: "refused", reason: "un tri travaille déjà sur ce projet" } };
  const count = workstreams.filter(({ step }) => step === "triage").length;
  const launch = count === 0 ? { refusal: "il n'y a plus de ticket à trier" } : { label: count === 1 ? "Trier" : `Trier les ${count}`, message: LAUNCHED_COMMANDS.triage };
  const { launchAction, launchPermission } = decideLaunch(project, launch, { request: { projectId: project.id, step: "triage" }, subject: project.name, otherWork: null });
  return { working: false, whoActs: "human", action: launchAction, launchPermission };
}

/** De quoi trouver le thread de premier niveau d'un thread, lui-même compris. */
function topThreadFinder(threads: DashboardThread[]) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return function topThreadOf(thread: DashboardThread): DashboardThread {
    const parent = thread.parentId === null ? undefined : byId.get(thread.parentId);
    return parent ? topThreadOf(parent) : thread;
  };
}

/** Les threads de premier niveau : chacun travaille, ou pose une question, si lui ou l'un de ses enfants le fait. Archivé, il ne travaille plus. */
function readTopThreads(threads: DashboardThread[]): DashboardThread[] {
  const topThreadOf = topThreadFinder(threads);
  const topOf = (which: (thread: DashboardThread) => boolean) => new Set(threads.filter(which).map(topThreadOf));
  const working = topOf((thread) => thread.working);
  const asking = topOf((thread) => thread.hasPendingInteraction);
  return threads.filter((thread) => topThreadOf(thread) === thread).map((thread) => ({ ...thread, working: working.has(thread) && !thread.archived, hasPendingInteraction: asking.has(thread) }));
}

/** Si la dernière commande de ce thread est un tri sans numéro, qui concerne tout ce projet. */
function triagesProject({ id }: Pick<DashboardProject, "id">, { projectId, summary }: DashboardThread): boolean {
  const last = summary?.commands.at(-1);
  return projectId === id && last?.step === "triage" && last.cited.length === 0;
}

/** Les numéros des tickets et des pull requests de ce projet auxquels ce thread est rattaché. */
function attachedNumbers({ id, repositoryName }: Pick<DashboardProject, "id" | "repositoryName">, { projectId, summary }: DashboardThread): number[] {
  if (summary === null) return [];
  const { commands, created } = summary;
  const cited = commands.flatMap((command) => command.cited);
  // Un tri sans numéro concerne tout le projet : ce qu'il crée ne le rattache à rien.
  const attached = cited.length > 0 || commands.every(({ step }) => step === "triage") ? cited : created;
  return attached
    .filter((known) => (known.repositoryName === null ? projectId === id : known.repositoryName.toLowerCase() === repositoryName.toLowerCase()))
    .map(({ number }) => number);
}

/** Parmi les numéros auxquels ce thread est rattaché, ceux qu'il a cadrés : ceux que citent ses commandes de cadrage, ou à défaut ceux qu'il a créés. */
function framedNumbers(project: DashboardProject, thread: DashboardThread): number[] {
  if (thread.summary === null) return [];
  const attached = attachedNumbers(project, thread);
  const framing = thread.summary.commands.filter(({ step }) => step === "framing");
  return attachedNumbers(project, { ...thread, summary: { ...thread.summary, commands: framing } }).filter((number) => attached.includes(number));
}

/** La dernière commande d'étape d'un thread rattaché, qui en a toujours une. */
const lastCommand = ({ summary }: DashboardThread) => summary!.commands.at(-1)!;

/** L'étape que donnent à un chantier ceux de ses threads qui travaillent, ou `null`. */
function workingStep(threads: DashboardThread[]): Step | null {
  const commands = threads.filter(({ working }) => working).map(lastCommand);
  const latest = commands.filter(({ step }) => step !== "triage").sort((a, b) => a.at - b.at).at(-1);
  return latest?.step ?? null;
}

/** Si ce thread, parmi ceux du chantier, s'occupe de cette étape. Celui qui y travaille s'en occupe, même si un autre est passé ensuite à une autre étape. */
function attendsTo(step: Step, thread: DashboardThread, threads: DashboardThread[]): boolean {
  const last = lastCommand(thread);
  if (thread.archived || last.step !== step) return false;
  return thread.working || !threads.some((other) => other !== thread && other.summary!.commands.some((command) => command.at > last.at && command.step !== step));
}

/** Ce que ce thread attend de l'humain, le libellé de l'action qui y mène, et où elle fait arriver ; `null` s'il n'attend rien. */
function expectationOf({ hasPendingInteraction, sittingExpectation }: DashboardThread): { reason: string; label: string; place: ArrivalPlace } | null {
  if (hasPendingInteraction) return { reason: "L'agent attend ta réponse", label: "Répondre", place: "conversation" };
  const { currentSeries = null, guidedReview = null } = sittingExpectation ?? {};
  if (currentSeries !== null) {
    const { unansweredCount } = currentSeries;
    return { reason: unansweredCount === 0 ? "Une série attend ton envoi" : `Une série de ${counted(unansweredCount, "question", "questions")} t'attend`, label: "Répondre", place: "currentSeries" };
  }
  if (guidedReview === null || guidedReview.reviewPosted) return null;
  const { unjudgedCount } = guidedReview;
  // Sans rien à juger, l'agent peut être en train de poster la review : la dire à poster la ferait poster deux fois.
  return { reason: unjudgedCount === 0 ? "Revue en cours · review pas encore postée" : `Revue prête · ${counted(unjudgedCount, "élément", "éléments")} à juger`, label: "Relire", place: "guidedReview" };
}

/** Celui de ces threads qu'ouvre l'action : celui qui attend l'humain, sinon celui qui travaille, sinon le dernier actif. */
function leadingThread(threads: DashboardThread[]): DashboardThread | null {
  const byPriority = (a: DashboardThread, b: DashboardThread) =>
    Number(expectationOf(b) !== null) - Number(expectationOf(a) !== null) || Number(b.working) - Number(a.working) || b.lastActiveAt - a.lastActiveAt;
  return [...threads].sort(byPriority)[0] ?? null;
}

/** Le développement ou la reprise que mène un thread de ce projet, qui empêche d'en lancer un autre, tel que l'humain le lit ; `null` sans lui. */
function readExclusiveWork(project: DashboardProject, topThreads: DashboardThread[]): string | null {
  const thread = topThreads.find((thread) => {
    const step = thread.summary?.commands.at(-1)?.step;
    return thread.working && step !== undefined && EXCLUSIVE_STEPS.includes(step) && (thread.projectId === project.id || attachedNumbers(project, thread).length > 0);
  });
  if (thread === undefined) return null;
  const name = lastCommand(thread).step === "rework" ? "Reprise" : "Développement";
  const numbers = [...new Set(attachedNumbers(project, thread))].map((number) => `#${number}`);
  return `${[name, ...(numbers.length === 0 ? [] : ["de", numbers.join(", ")])].join(" ")} en cours sur le projet`;
}

/** `attending` : le thread qui s'occupe de l'étape. `awaiting` : un thread du chantier attend une réponse. `held` : il est bloqué, ou un autre développement empêche de lancer son étape. */
function whoActsOn(threads: DashboardThread[], attending: DashboardThread | null, awaiting: boolean, held: boolean): WhoActs {
  if (attending !== null && expectationOf(attending) !== null) return "human";
  if (threads.some((thread) => thread.working && expectationOf(thread) === null)) return "agent";
  // Une réponse attendue passe avant un blocage : l'attente la cacherait.
  return held && !awaiting ? "waiting" : "human";
}

const mergeReason = ({ ciFailing }: PullRequest) => (ciFailing ? "Approuvée, mais la CI échoue" : "Approuvée");
const SUB_TICKETS_CLOSED = "Tous ses sous-tickets sont fermés";

/** `unanswered` : le premier ticket du chantier où il manque une réponse de l'humain. */
function actionOf(step: Step, attending: DashboardThread | null, pullRequest: PullRequest | undefined, unanswered: Ticket | undefined): Action | null {
  if (step === "clarification") return { label: "Répondre", target: { kind: "github", url: unanswered!.url } };
  if (step === "merge") return { label: pullRequest!.ciFailing ? "Voir la CI" : "Fusionner", target: { kind: "github", url: pullRequest!.url } };
  return attending === null ? null : openingOf(attending);
}

/** L'action qui ouvre ce thread, là où il attend l'humain. */
function openingOf(thread: DashboardThread): Action {
  const { label, place } = expectationOf(thread) ?? { label: "Ouvrir le thread", place: "conversation" };
  return { label, target: { kind: "thread", threadId: thread.id, place } };
}

/** Le lancement d'une étape : le libellé de l'action, et le message du thread, qui n'est que la commande. */
interface StepLaunch {
  label: string;
  message: string;
}
/** Le lancement de cette étape ; `null` si elle ne se lance pas. `stopped` : un thread s'en est occupé, puis s'est arrêté. */
function launchOf(step: Step, mainTickets: Ticket[], pullRequest: PullRequest | undefined, stopped: boolean): StepLaunch | null {
  // Un brouillon sans thread est un travail interrompu.
  const relaunched = stopped || pullRequest?.draft === true;
  if (step === "review") return { label: "Relire", message: `${LAUNCHED_COMMANDS.guidedReview} ${pullRequest!.number}` };
  if (step === "rework") return { label: relaunched ? "Relancer" : "Reprendre", message: `${LAUNCHED_COMMANDS.rework} ${pullRequest!.number}` };
  const [mainTicket] = mainTickets;
  // Le développement d'une pull request sans ticket n'a rien à citer.
  if (mainTicket === undefined || !LAUNCHED_FROM_TICKET.includes(step)) return null;
  const { kind, number } = mainTicket;
  if (step === "development") {
    const command = kind === "changeSpec" && mainTickets.length === 1 ? LAUNCHED_COMMANDS.changeSpecDevelopment : LAUNCHED_COMMANDS.development;
    return { label: relaunched ? "Relancer" : "Développer", message: [command, ...mainTickets.map((ticket) => ticket.number)].join(" ") };
  }
  if (kind === "wayfinderMap") return { label: "Continuer", message: `${LAUNCHED_COMMANDS.wayfinderMap} ${number}` };
  if (kind === "changeSpec") return { label: "Découper", message: `${LAUNCHED_COMMANDS.slicing} ${number}` };
  return { label: "Cadrer", message: `${LAUNCHED_COMMANDS.grilling} ${number}` };
}

/** Si une étape se lance : ce qu'en montre le dashboard et ce que le serveur en permet, pour qu'ils ne se contredisent jamais. */
interface LaunchDecision {
  /** L'action qui la lance, inactive quand un autre travail la retient ; `null` si elle ne se lance pas. */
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
    launchAction: { label: launch.label, target: { kind: "launch", request, inactive: otherWork !== null } },
    launchPermission:
      otherWork === null ? { kind: "allowed", message: launch.message, threadTitle: `${stepOf(request.step).name} · ${subject}` } : { kind: "refused", reason: lowerFirst(otherWork) },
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

/** De quoi trouver le ticket principal d'un ticket ouvert, lui-même compris ; `null` quand le tri a écarté ce ticket principal. */
function mainTicketFinder(tickets: Ticket[]) {
  const byNumber = new Map(tickets.map((ticket) => [ticket.number, ticket]));
  return function mainTicketOf(ticket: Ticket): Ticket | null {
    const parent = ticket.kind === "changeSpec" || ticket.parent === null ? undefined : byNumber.get(ticket.parent);
    if (parent) return mainTicketOf(parent);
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
