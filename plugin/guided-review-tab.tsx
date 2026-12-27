// L'onglet Revue, qui n'existe que quand le panneau couvre le thread : les mêmes éléments que la bannière dépliée.
import { useGuidedReviewView } from "./guided-review-view";
import { ReviewItems } from "./review-items";

export function GuidedReviewTab({ threadId }: { threadId: string }) {
  const view = useGuidedReviewView(threadId);
  if (view === null) return null;
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto p-4 text-sm">
      {/* La clé oublie l'élément ouvert à chaque thread. */}
      <ReviewItems key={threadId} view={view} />
    </div>
  );
}
