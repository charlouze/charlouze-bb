// Les échanges sur un élément de la revue : un message qui part aussitôt, et l'annonce d'un envoi qui échoue.
import { useComposer } from "@get-bb/plugin-sdk/app";
import { sendText } from "./composer";
import { composeExchange, type Exchange } from "./guided-review/reader";
import { startSending, useSending, useSendingCount } from "./sending";
import { reportError } from "./thread-view";
import { Button, type ButtonProps } from "@/components/ui/button";

/** Envoie un échange, suivi de ce que l'humain y ajoute ; vrai une fois que bb l'a accepté. */
export function useSendExchange(threadId: string) {
  const composer = useComposer();
  return async ({ message, sendingId }: Exchange, remark = ""): Promise<boolean> => {
    try {
      await startSending(threadId, sendingId, () => sendText(composer, composeExchange(message, remark)));
      return true;
    } catch (cause) {
      reportError(cause);
      return false;
    }
  };
}

/** Le bouton d'un échange, inactif tant que son message n'est pas arrivé. Sans `onClick`, il l'envoie, dit où en est l'envoi et le réessaie. */
export function ExchangeGesture({
  threadId,
  exchange,
  children,
  onClick,
  ...props
}: Pick<ButtonProps, "variant" | "className"> & { threadId: string; exchange: Exchange; children: string; onClick?: () => void }) {
  const sending = useSending(threadId, exchange.sendingId);
  const send = useSendExchange(threadId);
  return (
    <Button type="button" size="sm" disabled={sending === "inProgress"} onClick={onClick ?? (() => void send(exchange))} {...props}>
      {onClick !== undefined || sending === null ? children : sending === "inProgress" ? "Envoi en cours…" : "Réessayer"}
    </Button>
  );
}

/** Dit qu'un de ces échanges n'est pas parti ; rien sinon. */
export function ExchangeFailure({ threadId, exchanges }: { threadId: string; exchanges: (Exchange | null)[] }) {
  const sendingIds = exchanges.flatMap((exchange) => exchange?.sendingId ?? []);
  if (useSendingCount(threadId, sendingIds, "failed") === 0) return null;
  return (
    <span role="alert" className="text-xs text-destructive-text">
      Le message n'est pas parti.
    </span>
  );
}
