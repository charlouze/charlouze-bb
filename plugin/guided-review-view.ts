// La vue de la revue guidée d'un thread, telle que la ligne de la revue et l'onglet Revue la lisent, chacun pour lui.
import { useCallback } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { GuidedReviewView } from "./guided-review/reader";
import type { rpcContract } from "./server";
import { useThreadView } from "./thread-view";

export function useGuidedReviewView(threadId: string | null): GuidedReviewView | null {
  const rpc = useRpc<typeof rpcContract>();
  const read = useCallback((threadId: string): Promise<GuidedReviewView> => rpc.call("getGuidedReview", { threadId }), [rpc]);
  return useThreadView(threadId, read).view;
}
