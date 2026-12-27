// L'envoi d'un message par le composer de bb, et ce qu'en dit la ligne au-dessus du composer : la série et les verdicts partent
// de la même façon.
import type { ReactNode } from "react";
import { useComposer } from "@get-bb/plugin-sdk/app";
import { sendText } from "./composer";
import { startSending, useSaving, useSending } from "./sending";
import { reportError } from "./thread-view";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * `status`, qui dit ce qui manque ou ce qui part, et le bouton `label`, actif quand `message` est prêt et enregistré, puis
 * `onSent` une fois le message accepté par bb. Un envoi refusé montre `failure` et propose de réessayer.
 */
export function MessageSending({
  threadId,
  sendingId,
  message,
  status,
  label,
  failure,
  onSent,
}: {
  threadId: string;
  sendingId: string;
  /** Le message à envoyer, ou `null` tant qu'il n'est pas complet. */
  message: string | null;
  status: string;
  label: string;
  failure: string;
  onSent?: () => void;
}) {
  const composer = useComposer();
  const sending = useSending(threadId, sendingId);
  const saving = useSaving(threadId, sendingId);
  // Un message redevenu incomplet ne se réessaie pas : ce qui manque se dit de nouveau.
  const failed = sending === "failed" && message !== null;
  const send = async (text: string) => {
    try {
      await startSending(threadId, sendingId, () => sendText(composer, text));
      onSent?.();
    } catch (cause) {
      reportError(cause);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-2">
      {failed ? (
        <span role="alert" className="min-w-0 flex-1 text-xs text-destructive-text">
          {failure}
        </span>
      ) : (
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{sending !== "inProgress" && status}</span>
      )}
      <Button
        type="button"
        size="sm"
        disabled={message === null || saving || sending === "inProgress"}
        onClick={() => message !== null && void send(message)}
      >
        {sending === "inProgress" ? "Envoi en cours…" : failed ? "Réessayer" : label}
      </Button>
    </div>
  );
}

/** Où en est ce qui s'envoie, en une ligne : `children`, ou l'envoi en cours ou échoué quand `submitShown` ne dit pas que `MessageSending` le montre déjà. */
export function SendingStatus({
  threadId,
  sendingId,
  submitShown = false,
  children,
}: {
  threadId: string;
  sendingId: string;
  submitShown?: boolean;
  children: ReactNode;
}) {
  const sending = useSending(threadId, sendingId);
  const className = "min-w-0 flex-1 truncate leading-(--text-sm--line-height)";
  if (!submitShown && sending === "inProgress") return <span className={className}>Envoi en cours…</span>;
  if (!submitShown && sending === "failed")
    return (
      <span role="alert" className={cn(className, "text-destructive-text")}>
        L'envoi a échoué
      </span>
    );
  return <span className={className}>{children}</span>;
}
