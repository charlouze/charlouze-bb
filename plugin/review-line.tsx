// La ligne de la revue, au-dessus du composer : où en est la revue guidée, et le bouton qui déplie la bannière sur les éléments,
// puis sur la soumission et ses reviews postées, ou, quand le panneau couvre le thread, ouvre l'onglet Revue.
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { FoldableBanner } from "./foldable-banner";
import { GuidedReview } from "./guided-review";
import type { GuidedReviewView, ReviewLine as ReviewLineView, Submission } from "./guided-review/reader";
import { useGuidedReviewView } from "./guided-review-view";
import { SendingStatus } from "./message-sending";
import { useOpenGuidedReviewTab } from "./panel";
import { useSending } from "./sending";
import { AWAITED_STATUS, reviewsStatus } from "./submission";
import type { Refetch } from "./thread-view";
import { counted } from "@/lib/counted";

export function ReviewLine() {
  const { threadId } = useBbContext();
  const { view, refetch } = useGuidedReviewView(threadId ?? null);
  // La clé replie la bannière à chaque thread.
  return threadId && view !== null && <ThreadReviewLine key={threadId} threadId={threadId} view={view} refetch={refetch} />;
}

function ThreadReviewLine({ threadId, view, refetch }: { threadId: string; view: GuidedReviewView; refetch: Refetch }) {
  const openGuidedReviewTab = useOpenGuidedReviewTab();
  const { reviewLine, submission } = view;
  const { sendingId, message } = (submission ?? view).sending;
  const posting = useSending(threadId, sendingId) === "inProgress" && submission !== null;
  if (submission === null ? reviewLine === null : submission.lineHidden) return null;
  const nothingPosted = submission?.state.kind === "toPost" && !posting;
  return (
    <FoldableBanner
      status={(expanded) => (
        <SendingStatus
          threadId={threadId}
          sendingId={sendingId}
          message={message}
          submitShown={expanded}
          inProgressText={submission === null ? undefined : AWAITED_STATUS.posting}
        >
          {submission !== null ? submissionStatus(submission, expanded) : `Revue · ${progress(reviewLine!)}`}
        </SendingStatus>
      )}
      openLabel={submission === null ? "Reprendre" : nothingPosted ? "Relire" : "Voir"}
      openVariant="outline"
      openTab={openGuidedReviewTab}
    >
      <GuidedReview threadId={threadId} view={view} refetch={refetch} />
    </FoldableBanner>
  );
}

/** Où en sont les reviews : à poster, attendues, d'état inconnu ou postées ; dépliée, sous quel nom elles partiront. */
function submissionStatus(submission: Submission, expanded: boolean) {
  const { layerReviews, state, toPostCount, postedCount } = submission;
  const count = counted(toPostCount, "review", "reviews");
  if (state.kind === "toPost") return expanded ? `Soumission · ${count}, sous ton nom` : `Soumission à poster · ${count}`;
  if (state.kind !== "unread") return reviewsStatus(submission);
  const unreadCount = layerReviews.length - toPostCount - postedCount;
  if (unreadCount === layerReviews.length) return "Reviews postées : état inconnu";
  return [
    ...(toPostCount > 0 ? [`${count} à poster`] : []),
    ...(postedCount > 0 ? [counted(postedCount, "postée", "postées")] : []),
    `${unreadCount} d'état inconnu`,
  ].join(" · ");
}

/** Combien de verdicts sur ceux attendus ; quand rien n'en attend, combien de triviaux ou, sans trivial, d'éléments en suspens. */
const progress = ({ verdictCount, expectedCount, trivialCount, onHoldCount }: ReviewLineView) => {
  if (expectedCount > 0) return `${counted(verdictCount, "verdict", "verdicts")} sur ${expectedCount}`;
  return trivialCount > 0 ? counted(trivialCount, "trivial", "triviaux") : `${onHoldCount} en suspens`;
};
