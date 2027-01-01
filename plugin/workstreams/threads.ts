// Les threads de bb pour le dashboard : le serveur en garde le résumé en mémoire, et le relit quand bb dit que le thread a changé,
// ou s'il ne l'a pas encore lu quand une étape se lance, jamais pour afficher la page. Leur état, lui, se lit dans la liste de bb à chaque demande.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import { AGENT_WORKING, type ThreadStatus } from "../lib/thread-status";
import type { SittingExpectation } from "../sitting";
import type { DashboardThread, ThreadEntry, ThreadSummary } from "./model";
import { summarizeThread } from "./reader";

/** Une ligne du timeline de bb, réduite à ce qui sert au résumé. */
export interface TimelineRow {
  kind: string;
  role?: string;
  initiator?: string;
  startedAt?: number;
  text?: string;
  workKind?: string;
  command?: string;
  output?: string;
  childRows?: TimelineRow[] | null;
  children?: TimelineRow[] | null;
}

/** Le temps qu'on laisse à bb pour mettre en attente la relance d'un thread dont il vient de signaler l'échec, il peut y mettre 5 secondes, ou pour faire reprendre celui à qui il vient d'envoyer le message qui le relance. */
const RESUMPTION_DELAY_MS = 10_000;

/** Tous les threads en une seule page : deux pages lues à la suite pourraient en sauter un. */
const ALL_THREADS = { limit: Number.MAX_SAFE_INTEGER };

type BbThread = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["list"]>>[number];
type QueuedMessage = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["queue"]["list"]>>[number];

export interface FollowedThreads {
  /** Les threads de bb, sans en relire aucun ; dit d'abord par `onStop` ceux qui viennent de s'arrêter. */
  list: () => Promise<DashboardThread[]>;
  /** Résume les threads que le démarrage n'a pas encore lus, et attend les relectures en cours : de quoi décider d'un lancement. Un thread qui ne se lit pas reste sans résumé, et ne retient rien. */
  allSummarized: () => Promise<void>;
  /** À dire quand le dashboard vient de créer un thread avec ce message : il compte aussitôt, sans attendre que bb le montre dans son timeline. */
  threadLaunched: (threadId: string, message: string) => void;
  /** À dire quand ce que Séances sait d'un thread a changé sans que bb le dise : une réponse gardée, une review notée comme postée. */
  sittingChanged: (threadId: string) => Promise<void>;
}

/**
 * Suit les threads de bb. `onChange` dit que le dashboard peut avoir changé, et `onStop` qu'un thread vient de s'arrêter : dès qu'une
 * liste le montre, avant d'être rendue, et une fois son résumé à jour.
 */
export function followThreads(
  bb: BbPluginApi,
  readTimeline: (threadId: string) => Promise<TimelineRow[]>,
  readSittingExpectation: (threadId: string) => Promise<SittingExpectation>,
  { onChange, onStop }: { onChange: () => void; onStop: (threadId: string, threads: DashboardThread[]) => void },
): FollowedThreads {
  const known = new Map<string, { summary: ThreadSummary; sittingExpectation: SittingExpectation | null }>();
  /** Le premier message des threads que le dashboard a lancés. */
  const launched = new Map<string, ThreadEntry>();
  /** Les threads qui posaient une question : bb ne dit pas qu'elle a sa réponse, seulement que le thread a changé. */
  let asking = new Set<string>();
  /** Les threads dont l'arrêt reste à dire, à la prochaine liste qui les montre arrêtés. */
  const awaitingStop = new Set<string>();
  /** Les threads qu'un message en attente doit relancer, d'après la dernière liste. */
  const toBeRetried = new Set<string>();
  /** Les threads que bb peut encore relancer sans qu'aucun message en attente ne le montre : il vient de signaler leur échec, ou d'envoyer ce message. */
  const resumeTimers = new Map<string, NodeJS.Timeout>();
  /** Par thread, la fin de sa dernière lecture demandée, et celle qui attend encore son tour. */
  const readings = new Map<string, Promise<void>>();
  const waiting = new Map<string, Promise<void>>();

  const read = async (threadId: string) => {
    try {
      // L'état d'abord : arrêté avant la lecture du timeline, le thread y a son dernier message.
      const { status } = await bb.sdk.threads.get({ threadId });
      const entries = toEntries(await readTimeline(threadId));
      const firstMessage = launched.get(threadId);
      const summary = summarizeThread(firstMessage === undefined || entries.some(({ kind }) => kind === "humanMessage") ? entries : [firstMessage, ...entries], { working: isWorking(status) });
      // Sans commande d'étape, il n'est rattaché à rien : ce qu'il attend ne se montre pas.
      known.set(threadId, { summary, sittingExpectation: summary.commands.length === 0 ? null : await readSittingExpectation(threadId) });
    } catch (cause) {
      bb.log.warn(`Thread ${threadId} illisible : ${errorMessage(cause)}`);
    }
  };
  /** Relit le résumé d'un thread. Les demandes faites pendant une lecture n'en font qu'une de plus, après elle. */
  const refresh = (threadId: string): Promise<void> => {
    const next =
      waiting.get(threadId) ??
      (readings.get(threadId) ?? Promise.resolve()).then(() => {
        waiting.delete(threadId);
        return read(threadId);
      });
    waiting.set(threadId, next);
    readings.set(threadId, next);
    return next;
  };
  /** Relit un thread qui a changé, sauf un enfant, dont seul l'état compte ; dit si son résumé a changé. */
  const refreshChanged = async ({ id, parentThreadId }: Pick<BbThread, "id" | "parentThreadId">) => parentThreadId === null && refreshTopThread(id);
  const refreshTopThread = async (id: string) => {
    const before = JSON.stringify(known.get(id));
    await refresh(id);
    return JSON.stringify(known.get(id)) !== before;
  };

  const waitForResumption = (threadId: string) => {
    clearTimeout(resumeTimers.get(threadId));
    const end = () => {
      resumeTimers.delete(threadId);
      onChange();
    };
    resumeTimers.set(threadId, setTimeout(end, RESUMPTION_DELAY_MS));
  };
  /** Il a repris : son prochain arrêt ne laisse plus rien à attendre. */
  const resumed = (threadId: string) => {
    toBeRetried.delete(threadId);
    clearTimeout(resumeTimers.get(threadId));
    resumeTimers.delete(threadId);
  };
  bb.onDispose(() => resumeTimers.forEach((timer) => clearTimeout(timer)));

  const list = async (): Promise<DashboardThread[]> => {
    const [threads, queuedMessages] = await Promise.all([bb.sdk.threads.list(ALL_THREADS), bb.sdk.threads.queue.list()]);
    const retries = queuedMessages.filter((entry) => retriesThread(entry) && bbWillSend(entry));
    const retried = new Set(retries.map(({ threadId }) => threadId));
    const usageLimitRetries = new Map(retries.filter(isUsageLimitRetry).map(({ threadId, sendAt }) => [threadId, sendAt]));
    asking = new Set(threads.filter(({ hasPendingInteraction }) => hasPendingInteraction).map(({ id }) => id));
    const listed = threads.map(({ id, title, titleFallback, projectId, parentThreadId, archivedAt, status, hasPendingInteraction, latestAttentionAt }) => ({
      id,
      title: title ?? titleFallback ?? "Thread sans nom",
      projectId,
      parentId: parentThreadId,
      archived: archivedAt !== null,
      // Une relance sans heure : la limite est levée, mais bb la retient, faute de place par exemple. Elle partira seule.
      working: isWorking(status) || usageLimitRetries.get(id) === null,
      hasPendingInteraction: hasPendingInteraction,
      usageLimitRetryAt: usageLimitRetries.get(id) ?? null,
      failureReported: status === "error",
      mayBeRetried: false,
      lastActiveAt: latestAttentionAt,
      summary: null,
      sittingExpectation: null,
      ...known.get(id),
    }));
    for (const { id, working, failureReported } of listed) {
      if (working) resumed(id);
      else if (retried.has(id)) toBeRetried.add(id);
      // Partie entre les deux lectures de bb, une relance laisse un instant croire que le thread n'attend plus rien.
      if (working || retried.has(id)) awaitingStop.add(id);
      else if (awaitingStop.delete(id)) {
        // bb retire son message un instant avant qu'il ne reprenne.
        if (toBeRetried.delete(id) || failureReported) waitForResumption(id);
        onStop(id, listed);
      }
    }
    return listed.map((thread) => ({ ...thread, mayBeRetried: retried.has(thread.id) || resumeTimers.has(thread.id) }));
  };

  bb.background.service("thread-summaries", {
    start: async (signal) => {
      const threads = (await bb.sdk.threads.list(ALL_THREADS)).filter(({ parentThreadId }) => parentThreadId === null);
      for (const archived of [false, true]) {
        for (const { id } of threads.filter(({ archivedAt }) => (archivedAt !== null) === archived)) {
          if (signal.aborted) return;
          if (!known.has(id)) await refresh(id);
        }
        onChange();
      }
    },
  });

  bb.events.on("experimental_thread.events", async ({ thread }) => {
    if ((await refreshChanged(thread)) || asking.has(thread.id)) onChange();
  });
  bb.events.on("interaction.pending", onChange);
  bb.events.on("thread.active", ({ thread }) => resumed(thread.id));
  for (const event of ["thread.created", "thread.active", "thread.archived", "thread.unarchived", "experimental_thread.parentChanged"] as const) {
    bb.events.on(event, async ({ thread }) => {
      await refreshChanged(thread);
      onChange();
    });
  }
  for (const event of ["thread.idle", "thread.failed"] as const) {
    bb.events.on(event, async ({ thread }) => {
      // L'arrêt peut ne pas avoir été vu : aucune liste ne l'a demandé pendant que le thread travaillait.
      awaitingStop.add(thread.id);
      await refreshChanged(thread);
      // Une liste a pu dire l'arrêt avant que le résumé soit à jour : il se redit.
      awaitingStop.add(thread.id);
      await list();
      onChange();
    });
  }
  for (const event of ["message.queued", "message.dispatched", "message.cancelled"] as const) {
    bb.events.on(event, async ({ entry }) => {
      if (!retriesThread(entry)) return;
      // Sans attendre qu'une page la demande : cette liste retient que bb va relancer ce thread, ou que son message est parti.
      await list();
      onChange();
    });
  }
  bb.events.on("thread.deleted", ({ thread }) => {
    known.delete(thread.id);
    launched.delete(thread.id);
    onChange();
  });

  return {
    list,
    allSummarized: async () => {
      for (const { id, parentThreadId } of await bb.sdk.threads.list(ALL_THREADS)) if (parentThreadId === null && !known.has(id)) await refresh(id);
      await Promise.all(readings.values());
    },
    threadLaunched: (threadId, message) => {
      const entry: ThreadEntry = { kind: "humanMessage", text: message, at: Date.now() };
      launched.set(threadId, entry);
      known.set(threadId, { summary: summarizeThread([entry], { working: true }), sittingExpectation: null });
      onChange();
    },
    sittingChanged: async (threadId) => {
      if (!known.get(threadId)?.sittingExpectation) return;
      if (await refreshTopThread(threadId)) onChange();
    },
  };
}

/** En attente d'une place dans bb, un thread partira seul : il compte comme un thread qui travaille. */
const isWorking = (status: ThreadStatus) => status === "pending" || AGENT_WORKING.includes(status);

/** Si ce message en attente relancera son thread arrêté : la relance d'un tour échoué, pour une limite d'usage, une panne du fournisseur ou un redémarrage de bb, ou ce que bb lui dit de lui-même, comme l'arrêt d'un enfant à son parent. */
const retriesThread = ({ payload, systemNotice }: QueuedMessage) => payload.kind === "retry" || systemNotice !== null;
/** Si ce message en attente est la relance d'un thread arrêté par une limite d'usage. bb ne le dit que par cette raison, qu'écrit son plugin provider-retry. */
const isUsageLimitRetry = ({ payload }: QueuedMessage) => payload.kind === "retry" && payload.reason === "Rate limited";
/** Si bb enverra seul ce message : ni doublé par un message plus récent, ni abandonné après trop d'échecs. */
const bbWillSend = ({ state, waitingOn }: QueuedMessage) => state !== "failed_exhausted" && waitingOn?.kind !== "superseded";

/** Les messages de l'humain et de l'agent, et les commandes shell de l'agent, dans l'ordre du thread. D'un sous-agent, seules comptent les commandes. */
function toEntries(rows: TimelineRow[]): ThreadEntry[] {
  return rows.flatMap((row): ThreadEntry[] => {
    if (row.kind === "conversation") {
      if (row.role === "assistant") return [{ kind: "agentMessage", text: row.text ?? "" }];
      return row.role === "user" && row.initiator === "user" ? [{ kind: "humanMessage", text: row.text ?? "", at: row.startedAt ?? 0 }] : [];
    }
    if (row.workKind === "command") return [{ kind: "shellCommand", command: row.command ?? "", output: row.output ?? "" }];
    const entries = toEntries(row.childRows ?? row.children ?? []);
    return row.workKind === "delegation" ? entries.filter(({ kind }) => kind !== "agentMessage") : entries;
  });
}
