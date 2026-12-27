// La soumission de la revue guidée : la review de chaque couche avec son événement, ou son lien une fois postée, puis les gestes
// qui approuvent les couches sans demande et font poster celles qui restent. La bannière dépliée et l'onglet Revue montrent la même.
import { useRef, type ReactNode } from "react";
import { Markdown, useRpc } from "@get-bb/plugin-sdk/app";
import {
  REVIEW_EVENT_NAMES,
  reviewEventSchema,
  type AwaitedKind,
  type LayerReview,
  type Outcome,
  type Posting,
  type ReadFailure,
  type ReviewEvent,
  type Submission,
} from "./guided-review/reader";
import { MessageSending } from "./message-sending";
import { useClosePanelOverThread, usePanelOverThread } from "./panel";
import { useSaves } from "./saves";
import { useSending, whileSaving } from "./sending";
import type { rpcContract } from "./server";
import { reportError, type Refetch } from "./thread-view";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";

export function SubmissionReviews({
  threadId,
  submission,
  refetch,
  reviewsClassName,
  footerClassName,
}: {
  threadId: string;
  submission: Submission;
  /** Relit la vue une fois un événement enregistré. */
  refetch: Refetch;
  reviewsClassName?: string;
  footerClassName?: string;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const { save } = useSaves();
  const { layerReviews, toPostCount, postedCount, state, sending } = submission;
  const { sendingId, message } = sending;
  const inProgress = useSending(threadId, sendingId) === "inProgress";
  const overThread = usePanelOverThread();
  const list = useRef<HTMLUListElement>(null);

  const choose = async (chosen: LayerReview[], event: ReviewEvent) => {
    const events = chosen.map(({ layer, messageId }) => ({ layer, messageId, event }));
    try {
      await whileSaving(threadId, sendingId, () => save(() => rpc.call("saveReviewEvents", { threadId, events })), refetch);
    } catch (cause) {
      reportError(cause);
    }
  };

  const approvableTogether = layerReviews.filter((review) => review.approvableTogether);
  return (
    <>
      <ul
        ref={list}
        tabIndex={-1}
        aria-label="Soumission"
        className={cn("flex min-h-0 flex-col gap-1.5 overflow-y-auto focus-visible:outline-none", reviewsClassName)}
      >
        {layerReviews.map((review) => (
          <li key={review.layer} className="flex shrink-0 flex-col gap-1 rounded-md border border-border bg-card pt-[7px] pr-[7px] pb-[9px] pl-[11px]">
            <div className="flex items-center gap-2">
              <span className="font-semibold">#{review.layer}</span>{" "}
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">{summaryOf(review.outcomes)}</span>{" "}
              {review.posting.kind !== "toPost" ? (
                <PostingTag posting={review.posting} />
              ) : inProgress ? (
                <Tag tone="neutral">en cours</Tag>
              ) : (
                <EventChoice review={review} short={overThread} onChoose={(event) => void choose([review], event)} />
              )}
            </div>
            {/* Sous l'en-tête : à côté du choix de l'événement, elle ne laisserait rien au bilan sur un téléphone. */}
            {postedCount > 0 && review.posting.kind === "toPost" && !inProgress && (
              <div>
                <Tag tone="attention">pas encore postée</Tag>
              </div>
            )}
            <Markdown content={review.body} className="text-sm leading-relaxed [&>:first-child]:!mt-0 [&>:last-child]:!mb-0" />
          </li>
        ))}
      </ul>
      <div className={cn("flex shrink-0 flex-col gap-2", footerClassName)}>
        {state.kind === "unread" && (
          <StatusRow>
            <span role="alert" className="text-destructive-text">
              {READ_FAILURES[state.failure]} Regarde dans le fil ce qui est posté.
            </span>
          </StatusRow>
        )}
        {message !== null ? (
          <MessageSending
            threadId={threadId}
            sendingId={sendingId}
            message={message}
            status={postedCount > 0 ? postedStatus(submission) : state.kind === "toPost" ? "Rien n'est encore posté" : ""}
            label={toPostCount === 1 ? "Poster la review" : overThread ? `Poster les ${toPostCount}` : `Poster les ${toPostCount} reviews`}
            failure="L'envoi a échoué. Les événements choisis sont gardés."
          >
            {approvableTogether.length > 0 && !inProgress && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  // Le bouton disparaît une fois les couches approuvées : le focus reste dans la soumission.
                  list.current?.focus({ preventScroll: true });
                  void choose(approvableTogether, "approve");
                }}
              >
                {approvableTogether.length === 1 ? "Approuver la couche" : `Approuver les ${approvableTogether.length}`}
                {!overThread && `${approvableTogether.length === 1 ? "" : " couches"} sans demande`}
              </Button>
            )}
          </MessageSending>
        ) : (
          state.kind !== "unread" && <StatusRow>{reviewsStatus(submission)}</StatusRow>
        )}
      </div>
    </>
  );
}

/** Ce que fait l'agent tant que des reviews sont attendues. */
export const AWAITED_STATUS: Record<AwaitedKind, string> = {
  posting: "Envoi des reviews en cours…",
  replying: "L'agent répond…",
};

/** Où en sont les reviews attendues ou postées, dans la ligne comme dans le pied. */
export const reviewsStatus = (submission: Submission): string =>
  submission.state.kind === "posting" || submission.state.kind === "replying" ? AWAITED_STATUS[submission.state.kind] : postedStatus(submission);

/** Combien de reviews sont postées : `8 reviews postées`, ou `6 postées sur 8`. */
function postedStatus({ layerReviews: { length }, postedCount }: Submission): string {
  return postedCount === length ? counted(length, "review postée", "reviews postées") : `${counted(postedCount, "postée", "postées")} sur ${length}`;
}

const READ_FAILURES: Record<ReadFailure | "notRead", string> = {
  ghMissing: "GitHub ne se lit pas : gh n'est pas installé sur la machine du thread.",
  notConnected: "GitHub ne se lit pas : gh n'est pas connecté sur la machine du thread.",
  noAnswer: "GitHub ne répond pas.",
  pullRequestNotFound: "Une pull request est introuvable sur GitHub.",
  unknown: "GitHub ne se lit pas.",
  notRead: "GitHub n'est pas encore lu, il le sera après la prochaine réponse de l'agent.",
};

/** Où en sont les reviews et, quand le panneau couvre le thread, de quoi y revenir. */
function StatusRow({ children }: { children: ReactNode }) {
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">{children}</span>
      {overThread && (
        <Button type="button" size="sm" variant="outline" onClick={closePanelOverThread}>
          Voir le fil
        </Button>
      )}
    </div>
  );
}

const POSTED_NAMES: Record<ReviewEvent, string> = { comment: "commentée", requestChanges: "changements demandés", approve: "approuvée" };

/** Où en est une review qui n'est plus à poster ; postée, son événement mène à GitHub. */
function PostingTag({ posting }: { posting: Exclude<Posting, { kind: "toPost" }> }) {
  if (posting.kind === "awaited") return <Tag tone="neutral">en cours</Tag>;
  if (posting.kind === "unread") return <Tag tone="attention">état inconnu</Tag>;
  return (
    <a href={posting.url} target="_blank" rel="noreferrer" className="shrink-0 rounded-full hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
      <Tag tone="success">
        {posting.event === null ? "postée" : POSTED_NAMES[posting.event]} <span aria-hidden>↗</span>
      </Tag>
    </a>
  );
}

/** L'événement de la review, dans une liste native : le téléphone ouvre la sienne. `short` : la place manque pour le nom entier. */
function EventChoice({ review: { layer, event, approvable }, short, onChoose }: { review: LayerReview; short: boolean; onChoose: (event: ReviewEvent) => void }) {
  return (
    <span className="relative flex shrink-0">
      <select
        aria-label={`Événement de #${layer}`}
        value={event}
        onChange={({ target }) => onChoose(reviewEventSchema.parse(target.value))}
        className="h-8 cursor-pointer appearance-none rounded-md border border-input bg-transparent pr-7 pl-3 text-xs font-medium [field-sizing:content] hover:bg-state-hover focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      >
        {reviewEventSchema.options.map((option) => (
          <option key={option} value={option} disabled={option === "approve" && !approvable} className="bg-background text-foreground">
            {short && option === "requestChanges" ? "Changements" : REVIEW_EVENT_NAMES[option]}
          </option>
        ))}
      </select>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs">
        ˅
      </span>
    </span>
  );
}

const OUTCOME_NAMES: Record<Outcome, [one: string, many: string]> = {
  requested: ["demande", "demandes"],
  refused: ["refusé", "refusés"],
  failed: ["échec", "échecs"],
  resolved: ["résolu", "résolus"],
  checked: ["case cochée", "cases cochées"],
  postponed: ["reportée", "reportées"],
};

/** Le bilan de la couche : `2 résolus · 1 case cochée`. */
function summaryOf(outcomes: LayerReview["outcomes"]): string {
  const parts = (Object.keys(OUTCOME_NAMES) as Outcome[])
    .filter((outcome) => outcomes[outcome] > 0)
    .map((outcome) => counted(outcomes[outcome], ...OUTCOME_NAMES[outcome]));
  return parts.length === 0 ? "aucun élément" : parts.join(" · ");
}
