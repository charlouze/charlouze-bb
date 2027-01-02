// Les threads de bb pour le dashboard : le serveur en garde le résumé en mémoire, et le relit quand bb dit que le thread a changé,
// s'il ne l'a pas encore lu quand une étape se lance, ou avant de l'archiver, jamais pour afficher la page. Leur état, lui, se lit dans la
// liste de bb à chaque demande. Il archive aussi ceux que le lecteur retient.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { errorMessage } from "../lib/error-message";
import { AGENT_WORKING, type ThreadStatus } from "../lib/thread-status";
import type { SittingExpectation } from "../sitting";
import type { ArchiveCandidate, ArchiveCheck, DashboardThread, ThreadEntry, ThreadSummary, WorktreeState } from "./model";
import { threadsToArchive } from "./reader";
import { summarizeThread } from "./thread-reading";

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

/** La marque d'un thread que l'humain a désarchivé, dans ses métadonnées bb : elle dit son choix sur ce thread, et non l'état d'un chantier, qui reste sur GitHub. */
const KEPT_OPEN = "keptOpen";

/** Ce qui se lit du plugin git de bb : l'état d'un dossier, puis, par environnement, celui des dépôts qui s'y ajoutent, `null` sans eux. */
const GIT_PLUGIN = "bb--git";
const workspaceStatusSchema = z.union([
  z.object({ outcome: z.literal("available"), workspace: z.object({ workingTree: z.object({ hasUncommittedChanges: z.boolean() }), branch: z.object({ currentBranch: z.string().nullable() }) }) }),
  z.object({ outcome: z.enum(["not_applicable", "unavailable"]) }),
]);
const otherRepoChangesSchema = z.record(z.string(), z.object({ repos: z.array(z.object({ tally: z.object({ filesCount: z.number() }) })).nullable() }));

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
  /** Archive ceux de ces candidats que le lecteur retient une fois lus leurs worktrees. `findCandidates` resert après ces lectures : un thread a pu reprendre entre-temps. Un thread qui ne se lit pas ou que bb refuse reste ouvert. */
  archive: (findCandidates: (threads: DashboardThread[]) => ArchiveCandidate[]) => Promise<void>;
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
    const listed = threads.map(({ id, title, titleFallback, projectId, parentThreadId, sourceThreadId, lifecycleOwnerThreadId, visibility, archivedAt, pinnedAt, status, hasPendingInteraction, latestAttentionAt }) => ({
      id,
      title: title ?? titleFallback ?? "Thread sans nom",
      projectId,
      parentId: parentThreadId,
      carriedOffBy: carriedOffBy({ visibility, parentThreadId, sourceThreadId, lifecycleOwnerThreadId }),
      archived: archivedAt !== null,
      pinned: pinnedAt !== null,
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

  const setKeptOpen = async (threadId: string, keptOpen: boolean) => {
    try {
      await bb.sdk.threads.updatePluginMetadata({ threadId, ...(keptOpen ? { set: { [KEPT_OPEN]: true } } : { remove: [KEPT_OPEN] }) });
    } catch (cause) {
      bb.log.warn(`Marque du thread ${threadId} pas écrite : ${errorMessage(cause)}`);
    }
  };
  /** L'état git d'un environnement, ou `null` quand bb ne l'a pas créé : l'archivage n'y touche pas. */
  const readWorktree = async (environmentId: string): Promise<WorktreeState | null> => {
    try {
      const { managed, additionalPaths } = await bb.sdk.environments.get({ environmentId });
      if (!managed) return null;
      const status = await bb.sdk.plugins.callRpc({ pluginId: GIT_PLUGIN, method: "workspaceStatus", input: { environmentId }, outputSchema: workspaceStatusSchema });
      if (status.outcome !== "available") return "unknown";
      if (status.workspace.workingTree.hasUncommittedChanges) return "modified";
      if (status.workspace.branch.currentBranch === null) return "detached";
      const changes = await bb.sdk.plugins.callRpc({ pluginId: GIT_PLUGIN, method: "otherRepoChanges", input: { keys: [environmentId] }, outputSchema: otherRepoChangesSchema });
      const others = changes[environmentId]?.repos ?? null;
      // Le plugin git rend aussi `null` quand ces dépôts ne se lisent pas.
      if (others === null) return additionalPaths.length === 0 ? "clean" : "unknown";
      return others.some(({ tally }) => tally.filesCount > 0) ? "modified" : "clean";
    } catch (cause) {
      bb.log.warn(`Worktree ${environmentId} illisible : ${errorMessage(cause)}`);
      return "unknown";
    }
  };
  /** Relit aussi son résumé : il a pu poser une série sans que bb l'ait encore dit. */
  const checkArchiving = async ({ threadId, archivedTogether }: ArchiveCandidate, bbThreads: BbThread[]): Promise<ArchiveCheck> => {
    const before = known.get(threadId);
    await refresh(threadId);
    if (known.get(threadId) === before) throw new Error("il ne se relit pas");
    const marks = await Promise.all(archivedTogether.map((id) => bb.sdk.threads.getPluginMetadata({ threadId: id })));
    // Ceux que bb cache ne sont pas dans la liste du lecteur.
    const hidden = bbThreads.filter((thread) => thread.visibility === "hidden" && thread.archivedAt === null && carriedOffBy(thread).some((id) => archivedTogether.includes(id)));
    const environmentIds = [...bbThreads.filter(({ id }) => archivedTogether.includes(id)), ...hidden].flatMap(({ environmentId, workEnvironmentIds }) => [...(environmentId === null ? [] : [environmentId]), ...workEnvironmentIds]);
    const worktrees = await Promise.all([...new Set(environmentIds)].map(readWorktree));
    return {
      threadId,
      archivedTogether,
      keptOpen: marks.some((metadata) => metadata[KEPT_OPEN] === true),
      hiddenThreadWorking: hidden.some(({ status }) => isWorking(status)),
      worktrees: worktrees.filter((state) => state !== null),
    };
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
  // bb ne dit pas qui désarchive, mais rien ne le fait que l'humain.
  bb.events.on("thread.unarchived", ({ thread }) => setKeptOpen(thread.id, true));
  bb.events.on("thread.archived", ({ thread }) => setKeptOpen(thread.id, false));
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
    archive: async (findCandidates) => {
      const candidates = findCandidates(await list());
      if (candidates.length === 0) return;
      const bbThreads = await bb.sdk.threads.list({ ...ALL_THREADS, includeHidden: true });
      const checks = await Promise.all(
        candidates.map((candidate) =>
          checkArchiving(candidate, bbThreads).catch((cause: unknown) => {
            bb.log.warn(`Thread ${candidate.threadId} gardé ouvert : ${errorMessage(cause)}`);
            return [];
          }),
        ),
      );
      for (const threadId of threadsToArchive(findCandidates(await list()), checks.flat())) {
        try {
          await bb.sdk.threads.archive({ threadId });
        } catch (cause) {
          bb.log.warn(`Archivage du thread ${threadId} refusé par bb : ${errorMessage(cause)}`);
        }
      }
    },
  };
}

/** Les threads que bb ne peut pas archiver sans archiver aussi celui-ci. Un thread caché, un aparté par exemple, suit aussi celui dont il est parti. */
const carriedOffBy = ({ visibility, parentThreadId, sourceThreadId, lifecycleOwnerThreadId }: Pick<BbThread, "visibility" | "parentThreadId" | "sourceThreadId" | "lifecycleOwnerThreadId">) =>
  [parentThreadId, lifecycleOwnerThreadId, visibility === "hidden" ? sourceThreadId : null].filter((id) => id !== null);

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
