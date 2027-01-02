// Une vue du dashboard, redemandée au serveur tant qu'elle est affichée.
import { useEffect, useRef, useState } from "react";
import { useRealtime } from "@get-bb/plugin-sdk/app";
import { errorMessage } from "@/lib/error-message";
import { DASHBOARD_CHANGED } from "./channel";
import { ASK_PERIOD_MS } from "./freshness";

/** Ce que rend `ask`, redemandé toutes les `ASK_PERIOD_MS` et à chaque signal du serveur, sauf page cachée. */
export function useRefreshed<View>(ask: () => Promise<View>) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requests = useRef({ sent: 0, applied: 0 });
  const refresh = async () => {
    if (document.hidden) return;
    const request = ++requests.current.sent;
    const result = await ask().then(
      (next) => ({ next, error: null }),
      (cause: unknown) => ({ next: null, error: errorMessage(cause) }),
    );
    // Une réponse peut arriver après une plus récente : elle ne compte plus.
    if (request < requests.current.applied) return;
    requests.current.applied = request;
    if (result.next !== null) setView(result.next);
    setError(result.error);
  };
  useEffect(() => {
    const onVisible = () => void refresh();
    onVisible();
    const timer = setInterval(onVisible, ASK_PERIOD_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useRealtime(DASHBOARD_CHANGED, () => void refresh());
  return { view, error };
}
