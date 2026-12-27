// La ligne du grilling pendant une série en cours : où en est la série, et « Répondre », qui déplie la bannière sur la liste
// des questions ou, quand le panneau couvre le thread, ouvre l'onglet Grilling.
import { FoldableBanner } from "./foldable-banner";
import type { CurrentSeries } from "./grilling/reader";
import { grillingTab, useOpenTab } from "./panel";
import { QuestionList } from "./question-list";
import { useSending } from "./sending";
import { SeriesSubmit } from "./series-submit";
import type { Refetch } from "./thread-view";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";

export function CurrentSeriesBanner({ threadId, series, refetch }: { threadId: string; series: CurrentSeries; refetch: Refetch }) {
  const openGrillingTab = useOpenTab(grillingTab);
  return (
    <FoldableBanner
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

/**
 * Où en est la série en cours, en une ligne : combien de ses questions ont une réponse, ou l'envoi en cours ou échoué, quand
 * `SeriesSubmit` n'est pas à l'écran pour le dire.
 */
export function CurrentSeriesStatus({
  threadId,
  series: { seriesId, answeredCount, questions },
  submitShown = false,
}: {
  threadId: string;
  series: CurrentSeries;
  submitShown?: boolean;
}) {
  const sending = useSending(threadId, seriesId);
  const className = "min-w-0 flex-1 truncate leading-(--text-sm--line-height)";
  if (!submitShown && sending === "inProgress") return <span className={className}>Envoi en cours…</span>;
  if (!submitShown && sending === "failed")
    return (
      <span role="alert" className={cn(className, "text-destructive-text")}>
        L'envoi a échoué
      </span>
    );
  return (
    <span className={className}>
      {`Série en cours · ${counted(answeredCount, "réponse", "réponses")} sur ${questions.length}`}
    </span>
  );
}
