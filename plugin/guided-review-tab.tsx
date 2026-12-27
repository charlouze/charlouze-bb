// L'onglet Revue, qui n'existe que quand le panneau couvre le thread : la même revue que la bannière dépliée.
import { GuidedReview } from "./guided-review";
import { useGuidedReviewView } from "./guided-review-view";
import { useClosePanelOverThread } from "./panel";

export function GuidedReviewTab({ threadId }: { threadId: string }) {
  const { view, refetch } = useGuidedReviewView(threadId);
  const closePanelOverThread = useClosePanelOverThread();
  if (view === null) return null;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col text-sm">
      <GuidedReview
        threadId={threadId}
        view={view}
        refetch={refetch}
        itemsClassName="flex-1 p-4 pb-3"
        footerClassName="border-t border-border-hairline bg-sidebar px-4 py-3"
        onSent={closePanelOverThread}
      />
    </div>
  );
}
