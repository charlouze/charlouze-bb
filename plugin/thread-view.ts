// La vue d'un lecteur du plugin pour un thread, telle que chaque surface la lit pour elle.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRealtime, useRealtimeConnectionState } from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";

export const reportError = (cause: unknown, toastId?: string) =>
  toast.error(cause instanceof Error ? cause.message : String(cause), { id: toastId });

/**
 * Relit un thread dans toutes les surfaces qui le montrent, et finit une fois chacune lue ou en échec. Un échec se redemande de
 * lui-même : `caughtUp` finit quand chacune montre une vue demandée depuis cet appel, ou ne montre plus le thread.
 */
export type Refetch = () => Promise<{ caughtUp: Promise<unknown> }>;

const RETRY_DELAY_MS = 2000;

/** Une surface qui montre un thread : `caughtUp` finit à la première vue lue parmi celles qu'elle demandera ensuite. */
interface Surface {
  threadId: string;
  reread: () => Promise<void>;
  caughtUp: () => Promise<void>;
}
const surfaces = new Set<Surface>();

/** Ce que l'on sait d'une vue tout juste lue : quand elle a été demandée, et de quoi la relire. */
interface Reading {
  requestedAt: number;
  refetch: () => void;
}

/**
 * La vue d'un thread que rend `read`, relue à chaque signal du serveur pour ce thread, au retour de la connexion, et après un échec
 * jusqu'à réussir ; `null` tant qu'elle n'est pas lue, ou sans thread. `read` et `onRead`, que chaque vue lue appelle, ne
 * changent pas d'un rendu à l'autre.
 */
export function useThreadView<View>(
  threadId: string | null,
  read: (threadId: string) => Promise<View>,
  onRead?: (threadId: string, view: View, reading: Reading) => void,
) {
  const [view, setView] = useState<View | null>(null);
  const currentThread = useRef(threadId);
  const displayed = useRef(false);
  const waiting = useRef<{ request: number; resolve: () => void }[]>([]);
  const requests = useRef({ sent: 0, applied: 0 });
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const failureReported = useRef(false);
  /** Libère qui attend une vue demandée au plus tard avec `request`. */
  const settleWaiting = (request: number) => {
    waiting.current.filter((wait) => wait.request <= request).forEach(({ resolve }) => resolve());
    waiting.current = waiting.current.filter((wait) => wait.request > request);
  };
  const reread = useCallback(async (): Promise<void> => {
    // Le thread quitté sera lu de nouveau à son retour.
    if (threadId === null || threadId !== currentThread.current) return;
    clearTimeout(retryTimer.current);
    const request = ++requests.current.sent;
    const requestedAt = Date.now();
    let next: View;
    try {
      next = await read(threadId);
    } catch (cause) {
      // La vue n'est plus montrée, ou une lecture plus récente est partie : c'est elle qui dira si la vue est en échec.
      if (!displayed.current || threadId !== currentThread.current || request < requests.current.sent) return;
      // Plusieurs surfaces lisent le même thread : leurs échecs ne montrent qu'un message.
      if (!failureReported.current) reportError(cause, "thread-view");
      failureReported.current = true;
      retryTimer.current = setTimeout(() => void reread(), RETRY_DELAY_MS);
      return;
    }
    // Une lecture peut finir après une plus récente, ou après un changement de thread : elle ne compte plus.
    if (threadId !== currentThread.current || request < requests.current.applied) return;
    requests.current.applied = request;
    failureReported.current = false;
    setView(next);
    settleWaiting(request);
    onRead?.(threadId, next, { requestedAt, refetch: () => void reread() });
  }, [read, onRead, threadId]);
  useEffect(() => {
    currentThread.current = threadId;
    displayed.current = true;
    failureReported.current = false;
    setView(null);
    void reread();
    const caughtUp = () => new Promise<void>((resolve) => waiting.current.push({ request: requests.current.sent + 1, resolve }));
    const surface = threadId === null ? null : { threadId, reread, caughtUp };
    if (surface !== null) surfaces.add(surface);
    return () => {
      if (surface !== null) surfaces.delete(surface);
      settleWaiting(Infinity);
      displayed.current = false;
      clearTimeout(retryTimer.current);
    };
  }, [reread, threadId]);
  const connection = useRealtimeConnectionState();
  const connectionLost = useRef(false);
  useEffect(() => {
    if (connection === "reconnecting") connectionLost.current = true;
    if (connection !== "connected" || !connectionLost.current) return;
    connectionLost.current = false;
    // Un signal a pu se perdre pendant la coupure.
    void reread();
  }, [connection, reread]);
  useRealtime(VIEW_CHANGED, (payload) => {
    if ((payload as { threadId?: unknown } | null)?.threadId === threadId) void reread();
  });
  const refetch: Refetch = useCallback(async () => {
    const shown = [...surfaces].filter((surface) => surface.threadId === threadId);
    const caughtUp = Promise.all(shown.map((surface) => surface.caughtUp()));
    // Une lecture coupée peut ne jamais finir : une plus récente, lue depuis, suffit.
    await Promise.race([caughtUp, Promise.all(shown.map((surface) => surface.reread()))]);
    return { caughtUp };
  }, [threadId]);
  return { view, refetch };
}
