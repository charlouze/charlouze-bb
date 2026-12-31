// Une ligne au-dessus du composer qui se déplie en bannière ou, quand le panneau couvre le thread, mène à un onglet : celle du
// grilling et celle de la revue ont la même forme.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePanelOverThread } from "./panel";
import { Button } from "@/components/ui/button";
import type { ArrivalPlace } from "./sitting";
import { useBannerArrival } from "./thread-arrival";
import { cn } from "@/lib/utils";

export function FoldableBanner({
  threadId,
  place,
  status,
  openLabel,
  openVariant,
  openTab,
  children,
}: {
  threadId: string;
  /** Ce que montre la bannière : arriver dessus la déplie. */
  place: Exclude<ArrivalPlace, "conversation">;
  /** Où en est ce que montre la bannière, repliée ou dépliée. */
  status: (expanded: boolean) => ReactNode;
  openLabel: string;
  openVariant: "default" | "outline";
  openTab: () => void;
  /** Ce que montre la bannière dépliée. */
  children: ReactNode;
}) {
  const overThread = usePanelOverThread();
  const [unfolded, setUnfolded] = useState(false);
  useBannerArrival(threadId, place, () => setUnfolded(true));
  const expanded = unfolded && !overThread;
  const banner = useAvailableHeight(expanded);
  return (
    <div
      ref={banner}
      className={cn("flex flex-col gap-3 text-sm", expanded ? "max-h-[calc(100dvh-16rem)] p-[13px]" : "py-[9px] pr-[9px] pl-[13px]")}
    >
      <div className="flex shrink-0 items-center gap-2">
        {status(expanded)}
        <Button
          type="button"
          size="sm"
          variant={expanded ? "ghost" : openVariant}
          aria-expanded={overThread ? undefined : expanded}
          onClick={() => (overThread ? openTab() : setUnfolded(!unfolded))}
        >
          {expanded ? "Réduire" : openLabel}
        </Button>
      </div>
      {expanded && children}
    </div>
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
