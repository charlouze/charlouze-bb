// La revue guidée, où l'humain juge : ses éléments, qui défilent, et sous eux, toujours à l'écran, les gestes de l'élément
// ouvert ou l'envoi des verdicts. La bannière dépliée et l'onglet Revue montrent la même.
import { useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { GuidedReviewView, ReviewItem, UnsentVerdict, VerdictSending } from "./guided-review/reader";
import { MessageSending } from "./message-sending";
import { LabelledTextBlock, ReviewItems } from "./review-items";
import { useSaves } from "./saves";
import { useSaving, useSending, whileSaving } from "./sending";
import type { rpcContract } from "./server";
import { reportError, type Refetch } from "./thread-view";
import { ValidatedTextField } from "./validated-text-field";
import { Button } from "@/components/ui/button";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";

interface GuidedReviewProps {
  threadId: string;
  view: GuidedReviewView;
  /** Relit la vue une fois un verdict enregistré. */
  refetch: Refetch;
  itemsClassName?: string;
  footerClassName?: string;
  /** Appelé une fois les verdicts acceptés par bb. */
  onSent?: () => void;
}

export function GuidedReview(props: GuidedReviewProps) {
  // La clé oublie l'élément ouvert à chaque thread.
  return <ThreadGuidedReview key={props.threadId} {...props} />;
}

/** Un élément est ouvert à la fois, d'abord celui que désigne la vue ; un élément qui arrive ensuite n'ouvre rien. */
function ThreadGuidedReview({ threadId, view, refetch, itemsClassName, footerClassName, onSent }: GuidedReviewProps) {
  const rpc = useRpc<typeof rpcContract>();
  const { saveText, save } = useSaves();
  const { sendingId } = view.sending;
  const frozen = useSending(threadId, sendingId) === "inProgress";
  const saving = useSaving(threadId, sendingId);
  const [opened, setOpened] = useState(view.firstOpened);
  /** Vrai quand l'humain écrit sa propre demande sur l'élément ouvert. */
  const [writing, setWriting] = useState(false);
  // Ce que l'humain tape, par élément et par message auquel il répond : la vue relue peut être en retard sur sa frappe.
  const [typedTexts, setTypedTexts] = useState<Record<string, string>>({});
  const items = useRef<HTMLDivElement>(null);
  /** L'élément à qui donner le focus, quand ce que l'humain vient de toucher disparaît. Un état : il s'applique au rendu qui le fait disparaître. */
  const [focusTarget, setFocusTarget] = useState<{ key: string } | null>(null);
  const openedNow = useRef(opened);
  openedNow.current = opened;

  const open = (key: string | null) => {
    setOpened(key);
    setWriting(false);
  };
  useEffect(() => {
    // Un focus déjà ailleurs, dans le composer par exemple, y reste.
    if (focusTarget === null || document.activeElement !== document.body) return;
    items.current?.querySelector<HTMLElement>(`[data-item="${focusTarget.key}"] button`)?.focus({ preventScroll: true });
  }, [focusTarget]);

  /** Enregistre le même verdict pour ces éléments, puis relit la vue ; faux quand il ne s'est pas enregistré. */
  const judge = async (judged: ReviewItem[], verdict: UnsentVerdict): Promise<boolean> => {
    const verdicts = judged.flatMap(({ key, judging }) => (judging === null ? [] : [{ key, messageId: judging.messageId, verdict }]));
    try {
      await whileSaving(threadId, sendingId, () => save(() => rpc.call("saveVerdicts", { threadId, verdicts })), refetch);
      return true;
    } catch (cause) {
      reportError(cause);
      return false;
    }
  };
  const judgeOpened = async (item: ReviewItem, verdict: UnsentVerdict) => {
    // L'humain a pu ouvrir un autre élément entre-temps : il y reste.
    if (!(await judge([item], verdict)) || openedNow.current !== item.key) return;
    const next = item.judging!.openedByVerdict;
    setFocusTarget({ key: next ?? item.key });
    open(next);
  };
  const adoptOks = async (oks: ReviewItem[]) => {
    if (!(await judge(oks, { kind: "adopted" }))) return;
    setFocusTarget({ key: oks[0]!.key });
    if (oks.some(({ key }) => key === openedNow.current)) open(null);
  };

  const openedItem = frozen
    ? undefined
    : [...view.proposedChangeRequests, ...view.proposedOks].find(({ key, judging }) => key === opened && judging !== null);
  const footer = () => {
    if (openedItem === undefined) return <SendVerdicts threadId={threadId} sending={view.sending} onSent={onSent} />;
    // Les clés remontent le pied à chaque élément : le focus ne reste pas sur un bouton qui jugerait le suivant.
    if (!writing) return <Gestures key={openedItem.key} item={openedItem} onJudge={(verdict) => void judgeOpened(openedItem, verdict)} onWrite={() => setWriting(true)} />;
    const { key } = openedItem;
    const { changeRequestTextMessageId, changeRequestText } = openedItem.judging!;
    const text = typedTexts[`${key}/${changeRequestTextMessageId}`] ?? changeRequestText;
    return (
      <ChangeRequestField
        key={key}
        item={openedItem}
        text={text}
        onType={(typed) => {
          setTypedTexts((texts) => ({ ...texts, [`${key}/${changeRequestTextMessageId}`]: typed }));
          saveText(key, () => rpc.call("saveChangeRequestText", { threadId, key, messageId: changeRequestTextMessageId, text: typed }));
        }}
        onValidate={() => void judgeOpened(openedItem, { kind: "changeRequest", text })}
        onBack={() => {
          setFocusTarget({ key });
          setWriting(false);
        }}
      />
    );
  };
  const nothingToSend = view.sending.message === null && view.sending.missingCount === 0;
  return (
    <>
      <div className={cn("min-h-0 overflow-y-auto", itemsClassName)}>
        <ReviewItems
          ref={items}
          view={view}
          opened={opened}
          onToggle={(key) => open(key === opened ? null : key)}
          onAdoptOks={frozen ? undefined : (oks) => void adoptOks(oks)}
          adoptDisabled={saving}
        />
      </div>
      {(openedItem !== undefined || !nothingToSend) && <div className={cn("shrink-0", footerClassName)}>{footer()}</div>}
    </>
  );
}

/** Les gestes qui jugent l'élément ouvert, selon ce que l'agent propose. */
function Gestures({ item, onJudge, onWrite }: { item: ReviewItem; onJudge: (verdict: UnsentVerdict) => void; onWrite: () => void }) {
  const proposed = item.kind === "full" ? item.proposedVerdict.kind : null;
  const button = (label: string, variant: "default" | "outline" | "ghost", onClick: () => void) => (
    <Button type="button" size="sm" variant={variant} onClick={onClick}>
      {label}
    </Button>
  );
  const adopt = () => onJudge({ kind: "adopted" });
  const ok = () => onJudge({ kind: "ok" });
  return (
    <div role="group" aria-label={`Juger ${item.key}`} className="flex flex-wrap gap-2 max-md:grid max-md:grid-cols-2">
      {proposed === "ok" ? (
        <>
          {button("OK", "default", adopt)}
          {button("Demander…", "outline", onWrite)}
        </>
      ) : proposed === null ? (
        <>
          {button("ok", "outline", ok)}
          {button("Autre demande…", "outline", onWrite)}
        </>
      ) : (
        <>
          {button(proposed === "changeRequest" ? "Demander" : "Adopter", "default", adopt)}
          {button("ok, ne rien demander", "outline", ok)}
          {button("Autre demande…", "ghost", onWrite)}
        </>
      )}
    </div>
  );
}

/** La demande que l'humain écrit, sous celle que l'agent proposait. */
function ChangeRequestField({
  item,
  text,
  onType,
  onValidate,
  onBack,
}: {
  item: ReviewItem;
  text: string;
  onType: (text: string) => void;
  onValidate: () => void;
  onBack: () => void;
}) {
  const proposedChangeRequest = item.kind === "full" && item.proposedVerdict.kind === "changeRequest" ? item.proposedVerdict.text : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <div className="max-h-32 min-w-0 flex-1 overflow-y-auto">
          {proposedChangeRequest !== null && <LabelledTextBlock label="L'agent proposait" text={proposedChangeRequest} />}
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onBack}>
          Retour
        </Button>
      </div>
      <ValidatedTextField label={`Ta demande sur ${item.key}`} placeholder="Ta demande…" autoFocus text={text} onType={onType} onValidate={onValidate} />
    </div>
  );
}

/** Ce qui manque aux verdicts pour partir, ou ce que l'envoi emporte et accepte. */
function SendVerdicts({ threadId, sending, onSent }: { threadId: string; sending: VerdictSending; onSent?: () => void }) {
  const { sendingId, message, missingCount, unsentCount, acceptedTrivialCount } = sending;
  const toSend = [
    ...(unsentCount > 0 ? [counted(unsentCount, "verdict", "verdicts")] : []),
    ...(acceptedTrivialCount > 0 ? [counted(acceptedTrivialCount, "trivial accepté", "triviaux acceptés")] : []),
  ];
  return (
    <MessageSending
      threadId={threadId}
      sendingId={sendingId}
      message={message}
      status={missingCount > 0 ? `Il manque ${counted(missingCount, "verdict", "verdicts")}` : toSend.join(", ")}
      label="Envoyer les verdicts"
      failure="L'envoi a échoué. Les verdicts sont gardés."
      onSent={onSent}
    />
  );
}
