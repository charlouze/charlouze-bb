// La ligne de la revue, au-dessus du composer : où en est la revue guidée, et le bouton qui déplie la bannière sur les éléments,
// puis sur la soumission et sa review postée, ou, quand le panneau couvre le thread, ouvre l'onglet Revue.
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { FoldableBanner } from "./foldable-banner";
import { GuidedReview } from "./guided-review";
import { REVIEW_EVENT_NAMES, type GuidedReviewView, type ReviewLine as ReviewLineView, type Submission } from "./guided-review/reader";
import { useGuidedReviewView } from "./guided-review-view";
import { SendingStatus } from "./message-sending";
import { useOpenGuidedReviewTab } from "./panel";
import { useSending } from "./sending";
import { AWAITED_STATUS, POSTED_NAMES, postingStatus } from "./submission";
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
  const { stage } = view;
  const submission = stage.kind === "submission" ? stage.submission : null;
  const { sendingId, message } = (submission ?? view).sending;
  const inProgress = useSending(threadId, sendingId) === "inProgress" && submission !== null;
  if (stage.kind === "notOpened" || submission?.lineHidden) return null;
  const nothingPosted = submission?.posting.kind === "toPost" && !inProgress;
  return (
    <FoldableBanner
      threadId={threadId}
      place="guidedReview"
      status={(expanded) => (
        <SendingStatus
          threadId={threadId}
          sendingId={sendingId}
          message={message}
          submitShown={expanded}
          inProgressText={submission === null ? undefined : AWAITED_STATUS.posting}
        >
          {stage.kind === "submission" ? submissionStatus(stage.submission, expanded) : `Revue · ${progress(stage.reviewLine)}`}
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

/** Où en est la review : à poster sous quel événement, attendue, d'état inconnu ou postée ; dépliée, sous quel nom elle partira. */
function submissionStatus({ event, posting }: Submission, expanded: boolean) {
  if (posting.kind === "toPost") return expanded ? "Soumission · sous ton nom" : `À poster · ${REVIEW_EVENT_NAMES[event]}`;
  if (posting.kind === "unread") return "Review postée : état inconnu";
  const status = postingStatus(posting);
  return posting.kind === "posted" && posting.event !== null ? `${status} · ${POSTED_NAMES[posting.event]}` : status;
}

/** Combien de verdicts sur ceux attendus ; quand rien n'en attend, combien de triviaux ou, sans trivial, d'éléments en suspens. */
const progress = ({ verdictCount, expectedCount, trivialCount, onHoldCount }: ReviewLineView) => {
  if (expectedCount > 0) return `${counted(verdictCount, "verdict", "verdicts")} sur ${expectedCount}`;
  return trivialCount > 0 ? counted(trivialCount, "trivial", "triviaux") : `${onHoldCount} en suspens`;
};
