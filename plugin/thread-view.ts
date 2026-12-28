// La vue d'un lecteur du plugin pour un thread, telle que chaque surface la lit pour elle.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRealtime } from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";

export const reportError = (cause: unknown) => toast.error(cause instanceof Error ? cause.message : String(cause));

/** Relit une vue ; rend faux quand la lecture a échoué, ce qu'il a déjà dit à l'humain, sauf `silent`. */
export type Refetch = (options?: { silent?: boolean }) => Promise<boolean>;

/** Ce que l'on sait d'une vue tout juste lue : quand elle a été demandée, et de quoi la relire. */
interface Reading {
  requestedAt: number;
  refetch: () => void;
}

/**
 * La vue d'un thread que rend `read`, relue à chaque signal du serveur pour ce thread ; `null` tant qu'elle n'est pas lue, ou sans
 * thread. `read` et `onRead`, que chaque vue lue appelle, ne changent pas d'un rendu à l'autre.
 */
export function useThreadView<View>(
  threadId: string | null,
  read: (threadId: string) => Promise<View>,
  onRead?: (threadId: string, view: View, reading: Reading) => void,
) {
  const [view, setView] = useState<View | null>(null);
  const currentThread = useRef(threadId);
  const requests = useRef({ sent: 0, applied: 0 });
  const refetch: Refetch = useCallback(async ({ silent = false } = {}) => {
    if (threadId === null) return true;
    const request = ++requests.current.sent;
    const requestedAt = Date.now();
    try {
      const next = await read(threadId);
      // Une lecture peut finir après une plus récente, ou après un changement de thread : elle ne compte plus.
      if (threadId !== currentThread.current || request < requests.current.applied) return true;
      requests.current.applied = request;
      setView(next);
      onRead?.(threadId, next, { requestedAt, refetch: () => void refetch() });
      return true;
    } catch (cause) {
      if (!silent) reportError(cause);
      // Le thread quitté sera lu de nouveau à son retour.
      return threadId !== currentThread.current;
    }
  }, [read, onRead, threadId]);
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
