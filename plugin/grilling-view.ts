// La vue du grilling d'un thread, telle que la ligne du grilling et l'onglet la lisent, chacun pour lui.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";
import type { GrillingView } from "./grilling/reader";
import { followSending } from "./sending";
import type { rpcContract } from "./server";

export const reportError = (cause: unknown) => toast.error(cause instanceof Error ? cause.message : String(cause));

/** La vue du grilling d'un thread, relue à chaque signal du serveur pour ce thread ; `refetch` finit une fois la vue relue. */
export function useGrillingView(threadId: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [view, setView] = useState<GrillingView | null>(null);
  const currentThread = useRef(threadId);
  const requests = useRef({ sent: 0, applied: 0 });
  const refetch = useCallback(async () => {
    if (threadId === null) return;
    const request = ++requests.current.sent;
    const requestedAt = Date.now();
    try {
      const read = await rpc.call("getView", { threadId });
      // Une lecture peut finir après une plus récente, ou après un changement de thread : elle ne compte plus.
      if (threadId !== currentThread.current || request < requests.current.applied) return;
      requests.current.applied = request;
      setView(read);
      // Une série dont les réponses sont arrivées n'est plus la série en cours : son envoi ne se montre plus, il n'est plus suivi.
      if (read.currentSeries !== null)
        followSending(threadId, read.currentSeries.seriesId, {
          canArrive: read.agentWorking || read.answerMessageQueued,
          requestedAt,
          refetch: () => void refetch(),
        });
    } catch (cause) {
      reportError(cause);
    }
  }, [rpc, threadId]);
  useEffect(() => {
    currentThread.current = threadId;
    setView(null);
    void refetch();
  }, [refetch, threadId]);
  useRealtime(VIEW_CHANGED, (payload) => {
    if ((payload as { threadId?: unknown } | null)?.threadId === threadId) void refetch();
  });
  return { view, refetch };
}
