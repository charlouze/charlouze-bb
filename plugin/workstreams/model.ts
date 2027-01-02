// Ce que le lecteur des chantiers reçoit, les projets lus sur GitHub, les threads résumés et les demandes de lancement, et ce que deviennent
// ces demandes, dans les mots du glossaire. Sans aucune règle : le lecteur, `framework.ts` et les adaptateurs partagent ces formes sans passer par lui.
import { z } from "zod";
import { ghFailureSchema } from "../lib/gh-failure";
import type { SittingExpectation } from "../sitting";

/** Les étapes, dans l'ordre du flux. */
const stepSchema = z.enum(["triage", "clarification", "framing", "development", "review", "rework", "merge"]);
export type Step = z.infer<typeof stepSchema>;

const workstreamLaunchRequestSchema = z.object({ projectId: z.string().min(1), workstreamId: z.string().min(1), step: stepSchema }).strict();
export type WorkstreamLaunchRequest = z.infer<typeof workstreamLaunchRequestSchema>;
/** Ce que l'app demande de lancer : un chantier, et l'étape que l'humain y voyait ; ou le tri de tout un projet. */
export const launchRequestSchema = z.union([workstreamLaunchRequestSchema, z.object({ projectId: z.string().min(1), step: z.literal("triage") }).strict()]);
export type LaunchRequest = z.infer<typeof launchRequestSchema>;
/** Ce que devient cette demande. */
export const launchResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("launched"), threadId: z.string() }),
  /** Aucun thread n'est créé encore : le chantier est dans la file de son projet. */
  z.object({ kind: z.literal("queued") }),
  /** Aucun thread n'est créé ; la raison est telle que l'humain la lit. */
  z.object({ kind: z.literal("refused"), reason: z.string() }),
]);
export type LaunchResult = z.infer<typeof launchResultSchema>;
/** Ce que l'app demande de retirer de la file. */
export const withdrawalSchema = workstreamLaunchRequestSchema.omit({ step: true });
export type Withdrawal = z.infer<typeof withdrawalSchema>;
/** Un développement ou une reprise en file. */
export interface QueuedLaunch {
  request: WorkstreamLaunchRequest;
  /** Pourquoi bb a refusé son dernier départ, tel que l'humain le lit, ou `null`. */
  refusal: string | null;
}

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

/** Un sous-ticket fermé d'un ticket principal : la lecture du projet ne rend que les tickets ouverts. */
const closedSubTicketSchema = ticketSchema.pick({ number: true, title: true, url: true, kind: true });
/** Ce que rend la lecture du détail d'un chantier. */
export const closedSubTicketsReadingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), tickets: z.array(closedSubTicketSchema) }),
  z.object({ kind: z.literal("failed"), failure: projectFailureSchema }),
]);
export type ClosedSubTicketsReading = z.infer<typeof closedSubTicketsReadingSchema>;
/** Ce que l'on sait des sous-tickets fermés d'un chantier. */
export interface ClosedSubTickets {
  /** Ceux de la dernière lecture réussie, ou `null` avant elle. */
  tickets: z.infer<typeof closedSubTicketSchema>[] | null;
  /** Pourquoi la dernière tentative a échoué, ou `null` si elle a réussi ou n'est pas finie. */
  failure: ProjectFailure | null;
}

/** Un ticket ou une pull request lu par son numéro. `closedAt` : `null` tant qu'il est ouvert. */
const ticketOrPullRequestSchema = z.discriminatedUnion("type", [
  ticketSchema.pick({ number: true, title: true, url: true, kind: true, parent: true }).extend({ type: z.literal("ticket"), closedAt: z.number().nullable() }),
  pullRequestSchema.pick({ number: true, title: true, url: true, closes: true }).extend({ type: z.literal("pullRequest"), closedAt: z.number().nullable() }),
]);
export type TicketOrPullRequest = z.infer<typeof ticketOrPullRequestSchema>;
/** Ce que rend la lecture de numéros donnés : ceux qui existent, dans un ordre quelconque. */
export const numbersReadingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), found: z.array(ticketOrPullRequestSchema) }),
  z.object({ kind: z.literal("failed"), failure: projectFailureSchema }),
]);
export type NumbersReading = z.infer<typeof numbersReadingSchema>;
/** Ce que l'on sait des tickets et des pull requests fermés auxquels mènent les threads d'un projet. */
export interface ClosedNumbers {
  found: TicketOrPullRequest[];
  /** Si d'autres se lisent en ce moment. */
  inProgress: boolean;
  /** Pourquoi la dernière tentative a échoué, ou `null`. */
  failure: ProjectFailure | null;
}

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
  closed: ClosedNumbers;
  /** Si un thread rattaché s'est arrêté depuis le début de sa dernière lecture réussie, qui ne dit peut-être pas ce qu'il vient de faire. */
  outdated: boolean;
  /** Ce qui est dans sa file, dans l'ordre des lancements ; celui des départs, celui de la file, est une règle du lecteur. */
  queuedLaunches: QueuedLaunch[];
}

/** Le numéro d'un ticket ou d'une pull request que cite ou crée un thread. */
export interface GithubNumber {
  /** `propriétaire/nom`, ou `null` pour le dépôt du projet du thread. */
  repositoryName: string | null;
  number: number;
}
/** Ce qui se passe dans un thread et sert à le résumer. */
export type ThreadEntry = { kind: "humanMessage"; text: string; at: number } | { kind: "agentMessage"; text: string } | { kind: "shellCommand"; command: string; output: string };
/** Une commande d'étape qu'un thread a reçue. */
export interface StepCommand {
  step: Step;
  /** Ce qu'elle cite au début de ses arguments. */
  cited: GithubNumber[];
  /** Si elle ne cite rien au début, le premier ticket ou la première pull request qu'elle cite plus loin, ou `null`. */
  citedLater: GithubNumber | null;
  /** Si l'agent la mène sans l'humain, et va au bout sans s'arrêter : un découpage, un développement ou une reprise. */
  ledByAgentAlone: boolean;
  at: number;
}
export interface ThreadSummary {
  /** Les commandes d'étape qu'il a reçues, dans l'ordre. */
  commands: StepCommand[];
  /** Les tickets et les pull requests que l'agent y a créés. */
  created: GithubNumber[];
  /** Le dernier message de l'agent, ou `null` s'il n'en a écrit aucun, ou tant que le thread travaille : le résumé changerait à chaque message. */
  lastAgentMessage: string | null;
}
export interface DashboardThread {
  id: string;
  title: string;
  projectId: string;
  parentId: string | null;
  /** Les threads dont l'archivage emporte celui-ci : bb ne peut pas les archiver sans lui. Son parent en est un. */
  carriedOffBy: string[];
  archived: boolean;
  pinned: boolean;
  working: boolean;
  /** Si l'agent y attend la réponse à une question posée avec l'outil de bb, comme bb le nomme. */
  hasPendingInteraction: boolean;
  /** L'heure où bb le relancera seul, s'il attend une limite d'usage, sinon `null`. Il compte alors comme un thread qui travaille, même si `working` dit que non. */
  usageLimitRetryAt: number | null;
  /** Si bb signale son échec. */
  failureReported: boolean;
  /** Si bb doit encore le relancer seul, pour lui dire l'arrêt d'un enfant par exemple, ou vient de signaler son échec sans avoir encore dit s'il le fera : il est trop tôt pour le dire arrêté. */
  mayBeRetried: boolean;
  lastActiveAt: number;
  /** `null` tant qu'il n'est pas résumé, et pour un thread enfant, dont seul l'état compte. */
  summary: ThreadSummary | null;
  /** Ce qu'une séance y attend de l'humain ; `null` tant qu'il n'est pas lu, ou quand il n'est rattaché à rien. */
  sittingExpectation: SittingExpectation | null;
}

/** L'état git d'un worktree créé par bb, que bb supprime sans rien vérifier quand plus aucun thread ne l'emploie ; `detached` quand sa HEAD est détachée, et qu'un commit fait là ne serait plus sur aucune branche ; `unknown` quand il ne se lit pas. */
export type WorktreeState = "clean" | "modified" | "detached" | "unknown";
/** Un thread qui peut s'archiver, si ses worktrees et l'humain le permettent. */
export interface ArchiveCandidate {
  threadId: string;
  /** Tous ceux que bb archive avec lui : lui-même et ses enfants, sauf ceux qui le sont déjà. */
  archivedTogether: string[];
}
/** Ce qui ne se lit d'un thread qu'au moment de l'archiver, ses enfants compris : bb les archive avec lui. */
export interface ArchiveCheck extends ArchiveCandidate {
  /** Si l'humain a désarchivé l'un d'eux. */
  keptOpen: boolean;
  /** Si bb archiverait avec eux un thread qu'il cache, un aparté par exemple, et qui travaille. */
  hiddenThreadWorking: boolean;
  /** Ceux des worktrees que bb leur a créés. */
  worktrees: WorktreeState[];
}
