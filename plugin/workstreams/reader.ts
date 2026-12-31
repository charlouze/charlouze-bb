// Le lecteur des chantiers : pur, sans rien de bb ni de GitHub. Il reçoit les projets lus et les threads résumés, et rend la vue du
// dashboard, que l'app affiche sans rien recalculer. Toutes les règles du contexte vivent ici ; ce que le plugin reconnaît du
// framework, dans `framework.ts`.
import { z } from "zod";
import { counted } from "../lib/counted";
import { ghFailureSchema } from "../lib/gh-failure";
import { readCreations, readStepCommand } from "./framework";

/** Les étapes, dans l'ordre du flux. */
export type Step = "triage" | "clarification" | "framing" | "development" | "review" | "rework" | "merge";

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
  /** `null` tant qu'il n'est pas résumé, et pour un thread enfant, dont seul l'état compte. */
  summary: ThreadSummary | null;
}

export interface TicketLink {
  reference: string;
  url: string;
}
export interface Workstream {
  /** L'identifiant bb de son projet, puis son numéro. */
  id: string;
  projectName: string;
  /** Ses tickets principaux, `#12, #14`, ou sa pull request, `PR #9`, quand il n'a pas de ticket. */
  reference: string;
  title: string;
  /** Le genre de son ticket principal et le nombre de ses sous-tickets, quand il y a quelque chose à en dire. */
  detail: string | null;
  /** Le nom de son étape. */
  stepName: string;
  /** Sa pull request, sinon son ticket. */
  url: string;
  blockedBy: TicketLink[];
  /** Ses sous-tickets où il manque une réponse de l'humain. */
  awaitingAnswer: TicketLink[];
}
export interface DashboardView {
  /** Les étapes qui ont des chantiers, de la plus proche à la plus loin de la fusion. */
  steps: { name: string; workstreams: Workstream[] }[];
  unreadable: { id: string; name: string; failure: ProjectFailure; readAt: number | null }[];
  /** Si un projet attend encore sa première lecture. On ne sait pas s'il suit le framework : il n'est pas nommé. */
  firstReadingPending: boolean;
}

const STEPS: { step: Step; name: string; withoutThread: string; withThread?: string }[] = [
  { step: "merge", name: "Fusion", withoutThread: "À fusionner" },
  { step: "rework", name: "Reprise", withoutThread: "À reprendre", withThread: "En reprise" },
  { step: "review", name: "Revue", withoutThread: "À relire", withThread: "En revue" },
  { step: "development", name: "Développement", withoutThread: "Prêt à développer", withThread: "En développement" },
  { step: "framing", name: "Cadrage", withoutThread: "À cadrer", withThread: "En cadrage" },
  { step: "clarification", name: "Précision", withoutThread: "À préciser" },
  { step: "triage", name: "Tri", withoutThread: "À trier" },
];
const KIND_NAMES = { changeSpec: "Change spec", batch: "Lot", wayfinderMap: "Carte wayfinder" };

export function readDashboard(projects: DashboardProject[], threads: DashboardThread[]): DashboardView {
  const topThreads = readTopThreads(threads);
  const shown = projects.filter(({ lastReading }) => lastReading?.kind !== "withoutFramework");
  const workstreams = shown.flatMap((project) => readWorkstreams(project, topThreads));
  return {
    steps: STEPS.flatMap(({ step, name }) => {
      const atStep = workstreams.filter((workstream) => workstream.step === step).map(({ step: _, ...workstream }) => workstream);
      return atStep.length === 0 ? [] : [{ name, workstreams: atStep }];
    }),
    unreadable: shown.flatMap(({ id, name, failure, readAt }) => (failure === null ? [] : [{ id, name, failure, readAt }])),
    firstReadingPending: shown.some(({ lastReading, failure }) => lastReading === null && failure === null),
  };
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

/** Si ce thread, ou celui dont il est l'enfant, est rattaché à un ticket ou à une pull request de ce projet. */
export function isAttachedTo(project: Pick<DashboardProject, "id" | "repositoryName">, threadId: string, threads: DashboardThread[]): boolean {
  const thread = threads.find(({ id }) => id === threadId);
  return thread !== undefined && attachedNumbers(project, topThreadFinder(threads)(thread)).length > 0;
}

function readWorkstreams(project: DashboardProject, topThreads: DashboardThread[]): (Workstream & { step: Step })[] {
  const { id, name, lastReading } = project;
  if (lastReading?.kind !== "read") return [];
  const { tickets, pullRequests } = lastReading;
  const mainTicketOf = mainTicketFinder(tickets);
  return groupByPullRequest(tickets, pullRequests, mainTicketOf).map(({ mainTickets, pullRequests }) => {
    const pullRequest = pullRequests.at(-1);
    const subTickets = tickets.filter((ticket) => !mainTickets.includes(ticket) && mainTickets.includes(mainTicketOf(ticket)!));
    // Sans pull request, un chantier n'a qu'un ticket principal ; sans ticket, il a une pull request.
    const [mainTicket] = mainTickets;
    const numbers = [...mainTickets, ...subTickets, ...pullRequests].map(({ number }) => number);
    const threads = topThreads.filter((thread) => attachedNumbers(project, thread).some((number) => numbers.includes(number)));
    const step = workingStep(threads) ?? (pullRequest ? pullRequestStep(pullRequest) : ticketStep(mainTicket!, subTickets));
    const attended = threads.some((thread) => attendsTo(step, thread, threads));
    const { withoutThread, withThread = withoutThread } = STEPS.find((known) => known.step === step)!;
    const subject = mainTickets.length === 1 ? mainTicket! : pullRequest!;
    return {
      id: `${id}/${(mainTicket ?? pullRequest!).number}`,
      projectName: name,
      reference: mainTicket ? mainTickets.map(({ number }) => `#${number}`).join(", ") : `PR #${pullRequest!.number}`,
      title: subject.title,
      detail: mainTickets.length === 1 ? detailOf(mainTicket!) : null,
      step,
      // Une pull request en brouillon est en développement, même sans thread.
      stepName: attended || (step === "development" && pullRequest) ? withThread : withoutThread,
      url: (pullRequest ?? mainTicket!).url,
      blockedBy: step === "development" && !pullRequest ? mainTicket!.blockers.filter(({ open }) => open).map(({ reference, url }) => ({ reference, url })) : [],
      awaitingAnswer: subTickets.filter(awaitsAnswer).map(({ number, url }) => ({ reference: `#${number}`, url })),
    };
  });
}

/** De quoi trouver le thread de premier niveau d'un thread, lui-même compris. */
function topThreadFinder(threads: DashboardThread[]) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return function topThreadOf(thread: DashboardThread): DashboardThread {
    const parent = thread.parentId === null ? undefined : byId.get(thread.parentId);
    return parent ? topThreadOf(parent) : thread;
  };
}

/** Les threads de premier niveau : chacun travaille si lui ou l'un de ses enfants travaille. Archivé, il ne travaille plus. */
function readTopThreads(threads: DashboardThread[]): DashboardThread[] {
  const topThreadOf = topThreadFinder(threads);
  const working = new Set(threads.filter((thread) => thread.working).map(topThreadOf));
  return threads.filter((thread) => topThreadOf(thread) === thread).map((thread) => ({ ...thread, working: working.has(thread) && !thread.archived }));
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

function detailOf({ kind, subTicketCount }: Ticket): string | null {
  const parts = [...(kind === null ? [] : [KIND_NAMES[kind]]), ...(subTicketCount === 0 ? [] : [counted(subTicketCount, "ticket", "tickets")])];
  return parts.length === 0 ? null : parts.join(" · ");
}
