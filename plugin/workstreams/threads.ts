// Les threads de bb pour le dashboard : le serveur en garde le résumé en mémoire, et le relit quand bb dit que le thread a changé,
// jamais pour afficher la page. Leur état, lui, se lit dans la liste de bb à chaque demande.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import { AGENT_WORKING } from "../lib/thread-status";
import { summarizeThread, type DashboardThread, type ThreadEntry, type ThreadSummary } from "./reader";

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

type BbThread = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["list"]>>[number];

/**
 * Suit les threads de bb. `onChange` dit que le dashboard peut avoir changé, et `onStop` qu'un thread vient de s'arrêter, une fois
 * son résumé à jour. Rend de quoi lister les threads, sans en relire aucun.
 */
export function followThreads(
  bb: BbPluginApi,
  readTimeline: (threadId: string) => Promise<TimelineRow[]>,
  { onChange, onStop }: { onChange: () => void; onStop: (threadId: string) => Promise<void> },
): () => Promise<DashboardThread[]> {
  const summaries = new Map<string, ThreadSummary>();
  /** Par thread, la fin de sa dernière lecture demandée, et celle qui attend encore son tour. */
  const readings = new Map<string, Promise<void>>();
  const waiting = new Map<string, Promise<void>>();

  const read = async (threadId: string) => {
    try {
      summaries.set(threadId, summarizeThread(toEntries(await readTimeline(threadId))));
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
  const refreshChanged = async ({ id, parentThreadId }: Pick<BbThread, "id" | "parentThreadId">) => {
    if (parentThreadId !== null) return false;
    const before = JSON.stringify(summaries.get(id));
    await refresh(id);
    return JSON.stringify(summaries.get(id)) !== before;
  };

  bb.background.service("thread-summaries", {
    start: async (signal) => {
      const threads = (await bb.sdk.threads.list()).filter(({ parentThreadId }) => parentThreadId === null);
      for (const archived of [false, true]) {
        for (const { id } of threads.filter(({ archivedAt }) => (archivedAt !== null) === archived)) {
          if (signal.aborted) return;
          if (!summaries.has(id)) await refresh(id);
        }
        onChange();
      }
    },
  });

  bb.events.on("experimental_thread.events", async ({ thread }) => {
    if (await refreshChanged(thread)) onChange();
  });
  for (const event of ["thread.created", "thread.active", "thread.archived", "thread.unarchived", "experimental_thread.parentChanged"] as const) {
    bb.events.on(event, async ({ thread }) => {
      await refreshChanged(thread);
      onChange();
    });
  }
  for (const event of ["thread.idle", "thread.failed"] as const) {
    bb.events.on(event, async ({ thread }) => {
      await refreshChanged(thread);
      await onStop(thread.id);
      onChange();
    });
  }
  bb.events.on("thread.deleted", ({ thread }) => {
    summaries.delete(thread.id);
    onChange();
  });

  return async () =>
    (await bb.sdk.threads.list()).map(({ id, projectId, parentThreadId, archivedAt, status }) => ({
      id,
      projectId,
      parentId: parentThreadId,
      archived: archivedAt !== null,
      working: AGENT_WORKING.includes(status),
      summary: summaries.get(id) ?? null,
    }));
}

/** Les messages de l'humain et les commandes shell de l'agent, sous-agents compris, dans l'ordre du thread. */
function toEntries(rows: TimelineRow[]): ThreadEntry[] {
  return rows.flatMap((row): ThreadEntry[] => {
    if (row.kind === "conversation") return row.role === "user" && row.initiator === "user" ? [{ kind: "humanMessage", text: row.text ?? "", at: row.startedAt ?? 0 }] : [];
    if (row.workKind === "command") return [{ kind: "shellCommand", command: row.command ?? "", output: row.output ?? "" }];
    return toEntries(row.childRows ?? row.children ?? []);
  });
}
