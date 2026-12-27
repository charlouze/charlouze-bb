// La ligne du grilling pendant une série en cours : où en est la série, et « Répondre », qui déplie la bannière sur la liste
// des questions ou, quand le panneau couvre le thread, ouvre l'onglet Grilling.
import { useLayoutEffect, useRef, useState } from "react";
import type { CurrentSeries } from "./grilling/reader";
import { grillingTab, useOpenTab, usePanelOverThread } from "./panel";
import { QuestionList } from "./question-list";
import { useSeriesSending } from "./series-sending";
import { SeriesSubmit } from "./series-submit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CurrentSeriesBanner({ threadId, series, refetch }: { threadId: string; series: CurrentSeries; refetch: () => Promise<void> }) {
  const overThread = usePanelOverThread();
  const openGrillingTab = useOpenTab(grillingTab);
  const [unfolded, setUnfolded] = useState(false);
  const expanded = unfolded && !overThread;
  const banner = useAvailableHeight(expanded);
  return (
    <div
      ref={banner}
      className={cn("flex flex-col gap-3 text-sm", expanded ? "max-h-[calc(100dvh-16rem)] p-[13px]" : "py-[9px] pr-[9px] pl-[13px]")}
    >
      <div className="flex shrink-0 items-center gap-2">
        <CurrentSeriesStatus threadId={threadId} series={series} submitShown={expanded} />
        <Button
          type="button"
          size="sm"
          variant={expanded ? "ghost" : "default"}
          aria-expanded={overThread ? undefined : expanded}
          onClick={() => (overThread ? openGrillingTab("questions") : setUnfolded(!unfolded))}
        >
          {expanded ? "Réduire" : "Répondre"}
        </Button>
      </div>
      {expanded && (
        <>
          <div className="min-h-0 overflow-y-auto">
            <QuestionList threadId={threadId} series={series} refetch={refetch} />
          </div>
          <SeriesSubmit threadId={threadId} series={series} />
        </>
      )}
    </div>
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
  const sending = useSeriesSending(threadId, seriesId);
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
      {`Série en cours · ${answeredCount} réponse${answeredCount > 1 ? "s" : ""} sur ${questions.length}`}
    </span>
  );
}

/** L'écart entre le haut de la bannière et celui du fil. */
const TOP_GAP_PX = 8;

/**
 * Borne la hauteur de la bannière dépliée à ce que laissent, dans le fil, le composer et les autres bannières, que bb
 * tient dans un pied collé en bas du fil. Sans ce pied, la hauteur de repli est celle des classes de la bannière.
 */
function useAvailableHeight(expanded: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!expanded) return;
    const banner = ref.current;
    const footer = closest(banner, (style) => style.position === "sticky");
    const scroller = closest(footer, (style) => style.overflowY === "auto" || style.overflowY === "scroll");
    if (banner === null || footer === null || scroller === null) return;
    const fit = () => {
      const rest = footer.offsetHeight - banner.offsetHeight;
      banner.style.maxHeight = `${Math.max(0, scroller.clientHeight - rest - TOP_GAP_PX)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(footer);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      banner.style.maxHeight = "";
    };
  }, [expanded]);
  return ref;
}

function closest(from: HTMLElement | null, matches: (style: CSSStyleDeclaration) => boolean): HTMLElement | null {
  for (let element = from?.parentElement ?? null; element !== null; element = element.parentElement)
    if (matches(getComputedStyle(element))) return element;
  return null;
}
