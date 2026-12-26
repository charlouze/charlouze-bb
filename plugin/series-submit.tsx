// L'envoi de la série : son message de réponse, par le composer de bb, et la ligne qui le permet, à côté de la liste.
import { useState } from "react";
import { useComposer } from "@get-bb/plugin-sdk/app";
import { sendText } from "./composer";
import { reportError } from "./grilling-view";
import type { CurrentSeries } from "./grilling/reader";
import { Button } from "@/components/ui/button";

/** Ce qui manque à la série pour partir, et « Envoyer la série », actif une fois qu'elle est complète et ses réponses enregistrées ; puis `onSent`. */
export function SeriesSubmit({ series, saving, onSent }: { series: CurrentSeries; saving: boolean; onSent?: () => void }) {
  const composer = useComposer();
  const [sending, setSending] = useState(false);
  const { answerMessage, unansweredCount } = series;
  const send = async (message: string) => {
    setSending(true);
    try {
      await sendText(composer, message);
      onSent?.();
    } catch (cause) {
      reportError(cause);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
        {unansweredCount === 0 ? "Prête à envoyer" : `Il manque ${unansweredCount} réponse${unansweredCount > 1 ? "s" : ""}`}
      </span>
      <Button
        type="button"
        size="sm"
        disabled={answerMessage === null || saving || sending}
        onClick={() => answerMessage !== null && void send(answerMessage)}
      >
        Envoyer la série
      </Button>
    </div>
  );
}
