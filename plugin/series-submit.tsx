// L'envoi de la série : ce qui lui manque pour partir, et « Envoyer la série », actif une fois qu'elle est complète.
import type { CurrentSeries } from "./grilling/reader";
import { MessageSending } from "./message-sending";
import { counted } from "@/lib/counted";

export function SeriesSubmit({
  threadId,
  series: { seriesId, answerMessage, unansweredCount },
  onSent,
}: {
  threadId: string;
  series: CurrentSeries;
  onSent?: () => void;
}) {
  return (
    <MessageSending
      threadId={threadId}
      sendingId={seriesId}
      message={answerMessage}
      status={unansweredCount === 0 ? "Prête à envoyer" : `Il manque ${counted(unansweredCount, "réponse", "réponses")}`}
      label="Envoyer la série"
      failure="L'envoi a échoué. Les réponses sont gardées."
      onSent={onSent}
    />
  );
}
