// La ligne du grilling pendant une série en cours : où en est la série, et « Répondre », qui déplie la bannière sur la liste
// des questions ou, quand le panneau couvre le thread, ouvre l'onglet Grilling.
import { FoldableBanner } from "./foldable-banner";
import type { CurrentSeries } from "./grilling/reader";
import { SendingStatus } from "./message-sending";
import { grillingTab, useOpenTab } from "./panel";
import { QuestionList } from "./question-list";
import { SeriesSubmit } from "./series-submit";
import type { Refetch } from "./thread-view";
import { counted } from "@/lib/counted";

export function CurrentSeriesBanner({ threadId, series, refetch }: { threadId: string; series: CurrentSeries; refetch: Refetch }) {
  const openGrillingTab = useOpenTab(grillingTab);
  return (
    <FoldableBanner
      threadId={threadId}
      place="currentSeries"
      status={(expanded) => <CurrentSeriesStatus threadId={threadId} series={series} submitShown={expanded} />}
      openLabel="Répondre"
      openVariant="default"
      openTab={() => openGrillingTab("questions")}
    >
      <div className="min-h-0 overflow-y-auto">
        <QuestionList threadId={threadId} series={series} refetch={refetch} />
      </div>
      <SeriesSubmit threadId={threadId} series={series} />
    </FoldableBanner>
  );
}

/** Où en est la série en cours, en une ligne : combien de ses questions ont une réponse, ou son envoi. */
export function CurrentSeriesStatus({
  threadId,
  series: { seriesId, answerMessage, answeredCount, questions },
  submitShown,
}: {
  threadId: string;
  series: CurrentSeries;
  submitShown?: boolean;
}) {
  return (
    <SendingStatus threadId={threadId} sendingId={seriesId} message={answerMessage} submitShown={submitShown}>
      {`Série en cours · ${counted(answeredCount, "réponse", "réponses")} sur ${questions.length}`}
    </SendingStatus>
  );
}
