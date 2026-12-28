// La ligne de la revue, au-dessus du composer : où en est la revue guidée, et « Reprendre », qui déplie la bannière sur les
// éléments ou, quand le panneau couvre le thread, ouvre l'onglet Revue.
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { FoldableBanner } from "./foldable-banner";
import { GuidedReview } from "./guided-review";
import type { ReviewLine as ReviewLineView } from "./guided-review/reader";
import { useGuidedReviewView } from "./guided-review-view";
import { SendingStatus } from "./message-sending";
import { useOpenGuidedReviewTab } from "./panel";
import { counted } from "@/lib/counted";

export function ReviewLine() {
  const { threadId } = useBbContext();
  const { view, refetch } = useGuidedReviewView(threadId ?? null);
  const openGuidedReviewTab = useOpenGuidedReviewTab();
  if (!threadId || view === null || view.reviewLine === null) return null;
  const progressText = `Revue · ${progress(view.reviewLine)}`;
  return (
    <FoldableBanner
      // La clé replie la bannière à chaque thread.
      key={threadId}
      status={(expanded) => (
        <SendingStatus threadId={threadId} sendingId={view.sending.sendingId} submitShown={expanded}>
          {progressText}
        </SendingStatus>
      )}
      openLabel="Reprendre"
      openVariant="outline"
      openTab={openGuidedReviewTab}
    >
      <GuidedReview threadId={threadId} view={view} refetch={refetch} />
    </FoldableBanner>
  );
}

/** Combien de verdicts sur ceux attendus ; quand rien n'en attend, combien de triviaux ou, sans trivial, d'éléments en suspens. */
const progress = ({ verdictCount, expectedCount, trivialCount, onHoldCount }: ReviewLineView) => {
  if (expectedCount > 0) return `${counted(verdictCount, "verdict", "verdicts")} sur ${expectedCount}`;
  return trivialCount > 0 ? counted(trivialCount, "trivial", "triviaux") : `${onHoldCount} en suspens`;
};
