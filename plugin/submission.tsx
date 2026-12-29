// La soumission de la revue guidée : la pull request, le message de la review, le texte de ce qu'elle porte et son événement, ou son
// lien une fois postée, puis le geste qui la fait poster. La bannière dépliée et l'onglet Revue montrent la même.
import { useId, type ReactNode } from "react";
import { Markdown, useRpc } from "@get-bb/plugin-sdk/app";
import {
  REVIEW_EVENT_NAMES,
  reviewEventSchema,
  type AwaitedKind,
  type Outcome,
  type Posting,
  type ReadFailure,
  type ReviewEvent,
  type Submission,
} from "./guided-review/reader";
import { MessageSending } from "./message-sending";
import { useClosePanelOverThread, usePanelOverThread } from "./panel";
import { TEXT_CLASS } from "./review-items";
import { useSaves } from "./saves";
import { useSending, whileSaving } from "./sending";
import type { rpcContract } from "./server";
import { reportError, type Refetch } from "./thread-view";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";

export function SubmissionReview({
  threadId,
  submission,
  refetch,
  reviewClassName,
  footerClassName,
}: {
  threadId: string;
  submission: Submission;
  /** Relit la vue une fois un événement enregistré. */
  refetch: Refetch;
  reviewClassName?: string;
  footerClassName?: string;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const { save } = useSaves();
  const { messageId, pullRequest, body, outcomes, resolvedCount, checkedCount, posting, sending } = submission;
  const { sendingId, message } = sending;
  const inProgress = useSending(threadId, sendingId) === "inProgress";
  const overThread = usePanelOverThread();
  const counts = [
    ...(resolvedCount > 0 ? [counted(resolvedCount, "point résolu", "points résolus")] : []),
    ...(checkedCount > 0 ? [counted(checkedCount, "case cochée", "cases cochées")] : []),
  ];
  const choosing = posting.kind === "toPost" && !inProgress;

  const choose = async (event: ReviewEvent) => {
    try {
      await whileSaving(threadId, sendingId, () => save(() => rpc.call("saveReviewEvent", { threadId, messageId, event })), refetch);
    } catch (cause) {
      reportError(cause);
    }
  };

  return (
    <>
      <section aria-label="Soumission" className={cn("min-h-0 overflow-y-auto", reviewClassName)}>
        <div className="flex flex-col gap-2 rounded-md border border-border bg-card pt-[7px] pr-[7px] pb-[9px] pl-[11px]">
          <div className={cn("flex gap-2", choosing && overThread ? "flex-col" : "min-h-8 items-center")}>
            <span className="min-w-0 flex-1">
              <a
                href={pullRequest.url}
                target="_blank"
                rel="noreferrer"
                className="rounded-sm font-semibold hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                PR #{pullRequest.number} <span aria-hidden>↗</span>
              </a>
            </span>
            {choosing ? <EventChoice submission={submission} onChoose={(event) => void choose(event)} /> : <PostingTag posting={posting} />}
          </div>
          <Markdown content={body} className={SUBMISSION_TEXT_CLASS} />
          {outcomes.length > 0 && (
            <ul className="flex flex-col gap-2">
              {outcomes.map((outcome, index) => (
                <OutcomeLine key={index} outcome={outcome} />
              ))}
            </ul>
          )}
          {(counts.length > 0 || outcomes.length === 0) && (
            <span className="text-xs text-muted-foreground">{counts.length > 0 ? counts.join(" · ") : "aucun élément"}</span>
          )}
        </div>
      </section>
      <div className={cn("shrink-0", footerClassName)}>
        {posting.kind === "toPost" ? (
          <MessageSending
            threadId={threadId}
            sendingId={sendingId}
            message={message}
            status="Rien n'est encore posté"
            label="Poster la review"
            failure="L'envoi a échoué. L'événement choisi est gardé."
            wideOnPhone
          />
        ) : (
          <StatusRow>
            {posting.kind === "unread" ? (
              <span role="alert" className="text-destructive-text">
                {READ_FAILURES[posting.failure]} Regarde dans le fil si la review est postée.
              </span>
            ) : (
              postingStatus(posting)
            )}
          </StatusRow>
        )}
      </div>
    </>
  );
}

/** Ce que fait l'agent tant que la review est attendue. */
export const AWAITED_STATUS: Record<AwaitedKind, string> = {
  posting: "Envoi de la review en cours…",
  replying: "L'agent répond…",
};

/** Où en est la review attendue ou postée, dans la ligne comme dans le pied. */
export const postingStatus = (posting: Extract<Posting, { kind: "awaited" | "posted" }>): string =>
  posting.kind === "awaited" ? AWAITED_STATUS[posting.agentIs] : "Review postée";

const READ_FAILURES: Record<ReadFailure | "notRead", string> = {
  ghMissing: "GitHub ne se lit pas : gh n'est pas installé sur la machine du thread.",
  notConnected: "GitHub ne se lit pas : gh n'est pas connecté sur la machine du thread.",
  noAnswer: "GitHub ne répond pas.",
  pullRequestNotFound: "La pull request est introuvable sur GitHub.",
  unknown: "GitHub ne se lit pas.",
  notRead: "GitHub n'est pas encore lu, il le sera après la prochaine réponse de l'agent.",
};

/** Où en est la review et, quand le panneau couvre le thread, de quoi y revenir. */
function StatusRow({ children }: { children: ReactNode }) {
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">{children}</span>
      {overThread && (
        <Button type="button" size="sm" onClick={closePanelOverThread}>
          Voir le fil
        </Button>
      )}
    </div>
  );
}

/** L'événement d'une review postée, dans la ligne comme à côté de la pull request. */
export const POSTED_NAMES: Record<ReviewEvent, string> = { comment: "commentée", requestChanges: "changements demandés", approve: "approuvée" };

/** Où en est la review dont l'événement ne se choisit plus ; postée, son événement mène à GitHub. */
function PostingTag({ posting }: { posting: Posting }) {
  // Encore à poster, son message est parti sans être arrivé.
  if (posting.kind === "toPost" || posting.kind === "awaited") return <Tag tone="neutral">en cours</Tag>;
  if (posting.kind === "unread") return <Tag tone="attention">état inconnu</Tag>;
  return (
    <a href={posting.url} target="_blank" rel="noreferrer" className="shrink-0 rounded-full hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
      <Tag tone="success">
        {posting.event === null ? "postée" : POSTED_NAMES[posting.event]} <span aria-hidden>↗</span>
      </Tag>
    </a>
  );
}

/** L'événement de la review, en boutons radio natifs, qui se choisissent aux flèches du clavier. Sur un téléphone, ils se partagent la largeur. */
function EventChoice({ submission: { event, approvable }, onChoose }: { submission: Submission; onChoose: (event: ReviewEvent) => void }) {
  const name = useId();
  const overThread = usePanelOverThread();
  return (
    <div role="radiogroup" aria-label="Événement de la review" className="flex h-8 shrink-0 gap-0.5 rounded-md border border-input p-px">
      {reviewEventSchema.options.map((option) => {
        const chosen = option === event;
        const disabled = option === "approve" && !approvable;
        return (
          <label
            key={option}
            className={cn(
              "relative flex items-center justify-center rounded-sm px-[9px] text-xs font-medium has-focus-visible:ring-1 has-focus-visible:ring-ring",
              overThread && "flex-1",
              chosen ? "bg-secondary text-foreground" : "text-muted-foreground",
              disabled ? "opacity-50" : "cursor-pointer",
              !chosen && !disabled && "hover:bg-state-hover",
            )}
          >
            <input type="radio" name={name} value={option} checked={chosen} disabled={disabled} onChange={() => onChoose(option)} className="sr-only" />
            {overThread && option === "requestChanges" ? "Changements" : REVIEW_EVENT_NAMES[option]}
          </label>
        );
      })}
    </div>
  );
}

/** Rien n'y défile de côté : le code aussi revient à la ligne. */
const SUBMISSION_TEXT_CLASS = cn(TEXT_CLASS, "[&_pre]:!whitespace-pre-wrap [&_pre]:!wrap-anywhere");

/**
 * La marque de chaque ligne et son mot, qu'une demande ne montre pas : elle le garde pour un lecteur d'écran. Aucune ne doit s'afficher
 * en emoji sur un téléphone : U+FE0E l'évite pour ↩, pas pour le ⏸ de l'agent, que remplace un signe sans version emoji.
 */
const OUTCOME_LOOKS: Record<Outcome["kind"], { mark: string; name: string }> = {
  requested: { mark: "↩\uFE0E", name: "demande" },
  refused: { mark: "✗", name: "refusé" },
  failed: { mark: "✗", name: "échouée" },
  postponed: { mark: "❚❚", name: "reportée" },
};

/** Une demande, un point refusé, un échec ou un report : son élément, son fichier s'il en a un, et son texte entier. */
function OutcomeLine({ outcome: { kind, key, location, text } }: { outcome: Outcome }) {
  const { mark, name } = OUTCOME_LOOKS[kind];
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-t border-border-hairline pt-2">
      <div className="flex gap-1.5 text-xs text-muted-foreground">
        <span className="shrink-0 font-medium text-warning-text">
          <span aria-hidden>{mark}</span> {key}
        </span>{" "}
        <span className={kind === "requested" ? "sr-only" : "shrink-0"}>{name}</span>
        {location !== null && <span className="min-w-0 wrap-anywhere"> {location}</span>}
      </div>
      {text !== "" && <Markdown content={text} className={SUBMISSION_TEXT_CLASS} />}
    </li>
  );
}
