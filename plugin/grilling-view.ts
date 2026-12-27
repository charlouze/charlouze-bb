// La vue du grilling d'un thread, telle que la ligne du grilling et l'onglet la lisent, chacun pour lui.
import { useCallback } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { GrillingView } from "./grilling/reader";
import { followSending } from "./sending";
import type { rpcContract } from "./server";
import { useThreadView } from "./thread-view";

/** La vue du grilling d'un thread, à jour. */
export function useGrillingView(threadId: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const read = useCallback((threadId: string): Promise<GrillingView> => rpc.call("getView", { threadId }), [rpc]);
  return useThreadView(threadId, read, followCurrentSeries);
}

/** Une série dont les réponses sont arrivées n'est plus la série en cours : son envoi ne se montre plus, il n'est plus suivi. */
function followCurrentSeries(
  threadId: string,
  { currentSeries, agentWorking, answerMessageQueued }: GrillingView,
  reading: { requestedAt: number; refetch: () => void },
) {
  if (currentSeries !== null) followSending(threadId, currentSeries.seriesId, { canArrive: agentWorking || answerMessageQueued, ...reading });
}
