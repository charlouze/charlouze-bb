// La ligne de la revue, au-dessus du composer : où en est la revue guidée, et « Reprendre », qui déplie la bannière sur les
// éléments ou, quand le panneau couvre le thread, ouvre l'onglet Revue.
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { FoldableBanner } from "./foldable-banner";
import type { ReviewLine as ReviewLineView } from "./guided-review/reader";
import { useGuidedReviewView } from "./guided-review-view";
import { useOpenGuidedReviewTab } from "./panel";
import { ReviewItems } from "./review-items";
import { counted } from "@/lib/counted";

export function ReviewLine() {
  const { threadId } = useBbContext();
  const view = useGuidedReviewView(threadId ?? null);
  const openGuidedReviewTab = useOpenGuidedReviewTab();
  if (view === null || view.reviewLine === null) return null;
  const status = `Revue · ${progress(view.reviewLine)}`;
  return (
    <FoldableBanner
      // La clé replie la bannière à chaque thread.
      key={threadId}
      status={() => <span className="min-w-0 flex-1 truncate leading-(--text-sm--line-height)">{status}</span>}
      openLabel="Reprendre"
      openVariant="outline"
      openTab={openGuidedReviewTab}
    >
      <div className="min-h-0 overflow-y-auto">
        <ReviewItems view={view} />
      </div>
    </FoldableBanner>
  );
}

/** Combien de verdicts sur ceux attendus ; quand rien n'en attend, combien de triviaux ou, sans trivial, d'éléments en suspens. */
const progress = ({ verdictCount, expectedCount, trivialCount, onHoldCount }: ReviewLineView) => {
  if (expectedCount > 0) return `${counted(verdictCount, "verdict", "verdicts")} sur ${expectedCount}`;
  return trivialCount > 0 ? counted(trivialCount, "trivial", "triviaux") : `${onHoldCount} en suspens`;
};
