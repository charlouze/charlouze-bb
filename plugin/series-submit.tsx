// L'envoi de la série : son message de réponse, par le composer de bb, et la ligne qui le permet, à côté de la liste.
import { useComposer } from "@get-bb/plugin-sdk/app";
import { sendText } from "./composer";
import { reportError } from "./grilling-view";
import type { CurrentSeries } from "./grilling/reader";
import { sendSeries, useAnswerSaving, useSeriesSending } from "./series-sending";
import { Button } from "@/components/ui/button";

/**
 * Ce qui manque à la série pour partir, et « Envoyer la série », actif une fois qu'elle est complète et ses réponses
 * enregistrées, puis `onSent` une fois le message accepté par bb. Un envoi refusé le dit et propose de réessayer.
 */
export function SeriesSubmit({
  threadId,
  series,
  onSent,
}: {
  threadId: string;
  series: CurrentSeries;
  onSent?: () => void;
}) {
  const composer = useComposer();
  const { seriesId, answerMessage, unansweredCount } = series;
  const sending = useSeriesSending(threadId, seriesId);
  const saving = useAnswerSaving(threadId, seriesId);
  const send = async (message: string) => {
    try {
      await sendSeries(threadId, seriesId, () => sendText(composer, message));
      onSent?.();
    } catch (cause) {
      reportError(cause);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-2">
      {sending === "failed" ? (
        <span role="alert" className="min-w-0 flex-1 text-xs text-destructive-text">
          L'envoi a échoué. Les réponses sont gardées.
        </span>
      ) : (
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {sending === null &&
            (unansweredCount === 0 ? "Prête à envoyer" : `Il manque ${unansweredCount} réponse${unansweredCount > 1 ? "s" : ""}`)}
        </span>
      )}
      <Button
        type="button"
        size="sm"
        disabled={answerMessage === null || saving || sending === "inProgress"}
        onClick={() => answerMessage !== null && void send(answerMessage)}
      >
        {sending === "inProgress" ? "Envoi en cours…" : sending === "failed" ? "Réessayer" : "Envoyer la série"}
      </Button>
    </div>
  );
}
