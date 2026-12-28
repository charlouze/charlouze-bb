// La ligne du grilling, au-dessus du composer : la série en cours, puis les réponses envoyées, puis la fin du grilling, telle que
// le lecteur la donne.
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { useGrillingView } from "./grilling-view";
import { grillingTab, useOpenTab, usePanelOverThread } from "./panel";
import { CurrentSeriesBanner } from "./series-banner";
import { Button } from "@/components/ui/button";

export function GrillingLine() {
  const { threadId } = useBbContext();
  const { view, refetch } = useGrillingView(threadId ?? null);
  const line = view?.grillingLine ?? null;
  if (threadId == null || line === null) return null;
  switch (line.kind) {
    case "currentSeries":
      // La clé replie la bannière à chaque thread et à chaque série.
      return <CurrentSeriesBanner key={`${threadId}/${line.series.seriesId}`} threadId={threadId} series={line.series} refetch={refetch} />;
    case "answersSent":
      return <FollowUpLine status={counted(line.sentCount, "réponse envoyée", "réponses envoyées")} />;
    case "finished":
      return <FollowUpLine status="Grilling terminé" detail={counted(line.settledCount, "décision réglée", "décisions réglées")} />;
  }
}

const counted = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

/** Où en est le grilling hors d'une série en cours, et « Voir le suivi » ; `detail` ne se montre pas sur téléphone, faute de place. */
function FollowUpLine({ status, detail }: { status: string; detail?: string }) {
  const overThread = usePanelOverThread();
  const openGrillingTab = useOpenTab(grillingTab);
  return (
    <div className="flex items-center gap-2 py-[9px] pr-[9px] pl-[13px] text-sm">
      <span className="min-w-0 flex-1 truncate leading-(--text-sm--line-height)">
        {detail === undefined || overThread ? status : `${status} · ${detail}`}
      </span>
      <Button type="button" size="sm" variant="outline" onClick={() => openGrillingTab("decisions")}>
        Voir le suivi
      </Button>
    </div>
  );
}
