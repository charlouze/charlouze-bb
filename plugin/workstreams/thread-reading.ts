// Ce que dit un thread : son résumé, ce que font ses enfants, à quoi il est rattaché, ce qu'il attend de l'humain, s'il s'est arrêté et la
// commande qu'il donne. Pur comme `reader.ts`, qui s'en sert pour les chantiers en cours, les finis et l'archivage.
import { counted } from "../lib/counted";
import type { ArrivalPlace } from "../sitting";
import { readCreations, readGivenCommand, readStepCommand, withoutGivenCommands } from "./framework";
import type { DashboardProject, DashboardThread, GithubNumber, Step, ThreadEntry, ThreadSummary, Ticket } from "./model";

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

/** De quoi trouver le thread de premier niveau d'un thread, lui-même compris. */
export function topThreadFinder(threads: DashboardThread[]) {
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
export interface TopThread extends Omit<DashboardThread, "working" | "mayBeRetried"> {
  activity: Activity;
  /** Celui qui pose une question à l'humain, lui-même ou l'un de ses enfants, ou `null`. */
  askingThreadId: string | null;
}
/** Les threads de premier niveau. Archivé, un thread ne travaille plus ; et sa revue guidée n'attend plus rien une fois sa pull request fermée. */
export function readTopThreads(threads: DashboardThread[], projects: DashboardProject[]): TopThread[] {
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
export type CommandedThread = Pick<DashboardThread, "projectId" | "summary">;

/** La première des heures où bb relancera ceux de ces threads qui attendent une limite d'usage, ou `null`. */
export function earliestRetryAt(threads: Pick<DashboardThread, "usageLimitRetryAt">[]): number | null {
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
export function triagesProject({ id }: Pick<DashboardProject, "id">, { projectId, summary }: CommandedThread): boolean {
  const last = summary?.commands.at(-1);
  return projectId === id && last?.step === "triage" && last.cited.length === 0;
}

/** Les numéros des tickets et des pull requests de ce projet auxquels ce thread est rattaché. */
export function attachedNumbers(project: Pick<DashboardProject, "id" | "repositoryName">, { projectId, summary }: CommandedThread): number[] {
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
export function framedNumbers(project: DashboardProject, thread: CommandedThread): number[] {
  if (thread.summary === null) return [];
  const attached = attachedNumbers(project, thread);
  const framing = thread.summary.commands.filter(({ step }) => step === "framing");
  return attachedNumbers(project, { ...thread, summary: { ...thread.summary, commands: framing } }).filter((number) => attached.includes(number));
}

/** La dernière commande d'étape d'un thread rattaché, qui en a toujours une. */
export const lastCommand = ({ summary }: CommandedThread) => summary!.commands.at(-1)!;

/** L'étape que donnent à un chantier ceux de ses threads qui travaillent, ou `null`. */
export function workingStep(threads: TopThread[]): Step | null {
  const commands = threads.filter(({ activity }) => activity === "working").map(lastCommand);
  const latest = commands.filter(({ step }) => step !== "triage").sort((a, b) => a.at - b.at).at(-1);
  return latest?.step ?? null;
}

/** Si ce thread, parmi ceux du chantier, s'occupe de cette étape. Celui qui y travaille s'en occupe, même si un autre est passé ensuite à une autre étape. */
export function attendsTo(step: Step, thread: TopThread, threads: TopThread[]): boolean {
  const last = lastCommand(thread);
  if (thread.archived || last.step !== step) return false;
  return thread.activity === "working" || !threads.some((other) => other !== thread && other.summary!.commands.some((command) => command.at > last.at && command.step !== step));
}

/** Si ce thread, arrêté, devait mener l'étape au bout sans l'humain : le découpage d'une change spec, un développement ou une reprise. */
const leftUnfinished = (step: Step, thread: CommandedThread, mainTicket: Ticket | undefined) => lastCommand(thread).ledByAgentAlone && (step !== "framing" || mainTicket?.kind === "changeSpec");

/** Si le thread `attending`, qui s'occupe de cette étape, s'est arrêté sans la mener au bout. Ce que bb signale vaut même si une séance attend l'humain ; et tous ses sous-tickets fermés, un développement est allé au bout. */
export const hasBrokenOff = (step: Step, attending: TopThread, mainTicket: Ticket | undefined, subTicketsClosed: boolean) =>
  attending.activity === "stopped" && (attending.failureReported || (hasStopped(attending) && !subTicketsClosed && leftUnfinished(step, attending, mainTicket)));

/** Ce qu'une carte montre au plus du dernier message de l'agent. */
const MESSAGE_END_LENGTH = 140;
/** La fin du dernier message de l'agent dans ce thread, entre guillemets et sans Markdown : son dernier paragraphe, coupé à gauche s'il est long, sans compter une commande d'étape ni ce qui l'annonce ; `null` sans texte. */
export function endOfMessage({ summary }: CommandedThread): string | null {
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
export function expectationOf({ id, askingThreadId, sittingExpectation }: TopThread): { reason: string; label: string; threadId: string; place: ArrivalPlace } | null {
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
export const hasStopped = (thread: TopThread) => !thread.archived && thread.activity === "stopped" && expectationOf(thread) === null;

/** La commande suivante du chantier qui réunit `numbers`, et celui de ces threads qui la donne, le dernier actif s'ils sont plusieurs ; `null` sans elle. */
export function nextCommandOf(project: DashboardProject, step: Step, numbers: number[], threads: TopThread[]): { command: string; thread: TopThread } | null {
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
export function leadingThread(threads: TopThread[]): TopThread | null {
  const byPriority = (a: TopThread, b: TopThread) =>
    Number(expectationOf(b) !== null) - Number(expectationOf(a) !== null) || Number(b.activity === "working") - Number(a.activity === "working") || b.lastActiveAt - a.lastActiveAt;
  return [...threads].sort(byPriority)[0] ?? null;
}
