// L'envoi d'un message par le composer de bb, et ce qu'en dit la ligne au-dessus du composer : la série, les verdicts et le
// message qui fait poster les reviews partent de la même façon.
import type { ReactNode } from "react";
import { useComposer } from "@get-bb/plugin-sdk/app";
import { sendText } from "./composer";
import { startSending, useSaving, useSending } from "./sending";
import { reportError } from "./thread-view";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * `status`, qui dit ce qui manque ou ce qui part, et le bouton `label`, actif quand `message` est prêt et enregistré, puis
 * `onSent` une fois le message accepté par bb. Un envoi refusé montre `failure` et propose de réessayer. `children` : un autre
 * geste, à côté du bouton ; sur un téléphone, les deux se partagent la largeur, à la place de `status`.
 */
export function MessageSending({
  threadId,
  sendingId,
  message,
  status,
  label,
  failure,
  onSent,
  children,
}: {
  threadId: string;
  sendingId: string;
  /** Le message à envoyer, ou `null` tant qu'il n'est pas complet. */
  message: string | null;
  status: string;
  label: string;
  failure: string;
  onSent?: () => void;
  children?: ReactNode;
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
  const paired = Boolean(children) && sending === null;
  return (
    <div className={cn("flex shrink-0 items-center gap-2", paired && "max-md:[&>button]:flex-1")}>
      {failed ? (
        <span role="alert" className="min-w-0 flex-1 text-xs text-destructive-text">
          {failure}
        </span>
      ) : (
        <span className={cn("min-w-0 flex-1 text-xs text-muted-foreground", paired && "max-md:hidden")}>{sending !== "inProgress" && status}</span>
      )}
      {children}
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

/** Où en est ce qui s'envoie, en une ligne : `children`, ou l'envoi en cours, que dit `inProgressText`, ou échoué tant qu'il reste un `message` à réessayer, quand `submitShown` ne dit pas que `MessageSending` le montre déjà. */
export function SendingStatus({
  threadId,
  sendingId,
  message,
  submitShown = false,
  inProgressText = "Envoi en cours…",
  children,
}: {
  threadId: string;
  sendingId: string;
  /** Le message à envoyer, ou `null` quand il est incomplet ou qu'il n'y a rien à envoyer. */
  message: string | null;
  submitShown?: boolean;
  inProgressText?: string;
  children: ReactNode;
}) {
  const sending = useSending(threadId, sendingId);
  const className = "min-w-0 flex-1 truncate leading-(--text-sm--line-height)";
  if (!submitShown && sending === "inProgress") return <span className={className}>{inProgressText}</span>;
  if (!submitShown && sending === "failed" && message !== null)
    return (
      <span role="alert" className={cn(className, "text-destructive-text")}>
        L'envoi a échoué
      </span>
    );
  return <span className={className}>{children}</span>;
}
