// Le lecteur des chantiers : pur, sans rien de bb ni de GitHub. Il reçoit les projets lus et rend la vue du dashboard, que l'app
// affiche sans rien recalculer. Toutes les règles du contexte vivent ici ; ce que le plugin reconnaît du framework, dans `framework.ts`.
import { z } from "zod";
import { counted } from "../lib/counted";
import { ghFailureSchema } from "../lib/gh-failure";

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
  /** Sa dernière lecture réussie et son heure, ou `null` avant elle. */
  lastReading: SuccessfulReading | null;
  readAt: number | null;
  /** Pourquoi la dernière tentative a échoué, ou `null` si elle a réussi. */
  failure: ProjectFailure | null;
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

const STEPS: { step: Step; name: string; withoutThread: string }[] = [
  { step: "merge", name: "Fusion", withoutThread: "À fusionner" },
  { step: "rework", name: "Reprise", withoutThread: "À reprendre" },
  { step: "review", name: "Revue", withoutThread: "À relire" },
  { step: "development", name: "Développement", withoutThread: "Prêt à développer" },
  { step: "framing", name: "Cadrage", withoutThread: "À cadrer" },
  { step: "clarification", name: "Précision", withoutThread: "À préciser" },
  { step: "triage", name: "Tri", withoutThread: "À trier" },
];
/** Le nom d'une pull request en brouillon, même sans thread. */
const DRAFT_IN_DEVELOPMENT = "En développement";
const KIND_NAMES = { changeSpec: "Change spec", batch: "Lot", wayfinderMap: "Carte wayfinder" };

export function readDashboard(projects: DashboardProject[]): DashboardView {
  const shown = projects.filter(({ lastReading }) => lastReading?.kind !== "withoutFramework");
  const workstreams = shown.flatMap(readWorkstreams);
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

function readWorkstreams({ id, name, lastReading }: DashboardProject): (Workstream & { step: Step })[] {
  if (lastReading?.kind !== "read") return [];
  const { tickets, pullRequests } = lastReading;
  const mainTicketOf = mainTicketFinder(tickets);
  return groupByPullRequest(tickets, pullRequests, mainTicketOf).map(({ mainTickets, pullRequest }) => {
    const subTickets = tickets.filter((ticket) => !mainTickets.includes(ticket) && mainTickets.includes(mainTicketOf(ticket)!));
    // Sans pull request, un chantier n'a qu'un ticket principal ; sans ticket, il a une pull request.
    const [mainTicket] = mainTickets;
    const step = pullRequest ? pullRequestStep(pullRequest) : ticketStep(mainTicket!, subTickets);
    const subject = mainTickets.length === 1 ? mainTicket! : pullRequest!;
    return {
      id: `${id}/${(mainTicket ?? pullRequest!).number}`,
      projectName: name,
      reference: mainTicket ? mainTickets.map(({ number }) => `#${number}`).join(", ") : `PR #${pullRequest!.number}`,
      title: subject.title,
      detail: mainTickets.length === 1 ? detailOf(mainTicket!) : null,
      step,
      stepName: step === "development" && pullRequest ? DRAFT_IN_DEVELOPMENT : STEPS.find((known) => known.step === step)!.withoutThread,
      url: (pullRequest ?? mainTicket!).url,
      blockedBy: step === "development" && !pullRequest ? mainTicket!.blockers.filter(({ open }) => open).map(({ reference, url }) => ({ reference, url })) : [],
      awaitingAnswer: subTickets.filter(awaitsAnswer).map(({ number, url }) => ({ reference: `#${number}`, url })),
    };
  });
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
  let groups: { mainTickets: Ticket[]; pullRequest: PullRequest | null }[] = tickets
    .filter((ticket) => mainTicketOf(ticket) === ticket)
    .map((ticket) => ({ mainTickets: [ticket], pullRequest: null }));
  // De la première ouverte à la dernière, qui donne l'étape.
  for (const pullRequest of [...pullRequests].sort((a, b) => a.number - b.number)) {
    const closedMainTickets = tickets.filter(({ number }) => pullRequest.closes.includes(number)).map(mainTicketOf);
    const joined = groups.filter(({ mainTickets }) => mainTickets.some((ticket) => closedMainTickets.includes(ticket)));
    const mainTickets = joined.flatMap((group) => group.mainTickets).sort((a, b) => a.number - b.number);
    groups = [{ mainTickets, pullRequest }, ...groups.filter((group) => !joined.includes(group))];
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
