// La vue de la revue guidée d'un thread, telle que la ligne de la revue et l'onglet Revue la lisent, chacun pour lui.
import { useCallback } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { GuidedReviewView } from "./guided-review/reader";
import { followSending } from "./sending";
import type { rpcContract } from "./server";
import { useThreadView } from "./thread-view";

/** La vue de la revue guidée d'un thread, à jour. */
export function useGuidedReviewView(threadId: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const read = useCallback((threadId: string): Promise<GuidedReviewView> => rpc.call("getGuidedReview", { threadId }), [rpc]);
  return useThreadView(threadId, read, followSendings);
}

/** Un envoi change d'identifiant, quand son message arrive par exemple : le précédent ne se montre plus, il n'est plus suivi. */
function followSendings(
  threadId: string,
  { stage, sending, proposedChangeRequests, proposedOks, trivialItems, manualChecks }: GuidedReviewView,
  reading: { requestedAt: number; refetch: () => void },
) {
  const items = [...proposedChangeRequests, ...proposedOks, ...trivialItems, ...manualChecks];
  for (const followed of [sending, stage.kind === "submission" ? stage.submission.sending : null, ...items.flatMap(({ exchanges }) => Object.values(exchanges))])
    if (followed) followSending(threadId, followed.sendingId, { canArrive: followed.canArrive, queued: followed.queued, ...reading });
}
