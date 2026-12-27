// La revue guidée, où l'humain juge : ses éléments, qui défilent, et sous eux, toujours à l'écran, les gestes de l'élément
// ouvert ou l'envoi des verdicts ; puis la soumission, une fois montrée. La bannière dépliée et l'onglet Revue montrent la même.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { isManualCheck, type GuidedReviewView, type ReviewItem, type UnsentVerdict, type VerdictSending, type VerdictTextKind } from "./guided-review/reader";
import { MessageSending } from "./message-sending";
import { LabelledTextBlock, ReviewItems } from "./review-items";
import { useSaves } from "./saves";
import { useSaving, useSending, whileSaving } from "./sending";
import type { rpcContract } from "./server";
import { SubmissionReviews } from "./submission";
import { reportError, type Refetch } from "./thread-view";
import { ValidatedTextField } from "./validated-text-field";
import { Button } from "@/components/ui/button";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";

interface GuidedReviewProps {
  threadId: string;
  view: GuidedReviewView;
  /** Relit la vue une fois un verdict ou un événement enregistré. */
  refetch: Refetch;
  itemsClassName?: string;
  footerClassName?: string;
  /** Appelé une fois les verdicts acceptés par bb. */
  onSent?: () => void;
}

export function GuidedReview(props: GuidedReviewProps) {
  const { threadId, view, refetch, itemsClassName, footerClassName } = props;
  if (view.submission !== null)
    return <SubmissionReviews key={threadId} {...{ threadId, refetch, footerClassName }} submission={view.submission} reviewsClassName={itemsClassName} />;
  // La clé oublie l'élément ouvert à chaque thread.
  return <ThreadGuidedReview key={threadId} {...props} />;
}

/** Un élément est ouvert à la fois, d'abord celui que désigne la vue ; un élément qui arrive ensuite n'ouvre rien. */
function ThreadGuidedReview({ threadId, view, refetch, itemsClassName, footerClassName, onSent }: GuidedReviewProps) {
  const rpc = useRpc<typeof rpcContract>();
  const { saveText, save } = useSaves();
  const { sendingId } = view.sending;
  const frozen = useSending(threadId, sendingId) === "inProgress";
  const saving = useSaving(threadId, sendingId);
  const [opened, setOpened] = useState(view.firstOpened);
  /** Le verdict que l'humain écrit sur l'élément ouvert, ou `null`. */
  const [writing, setWriting] = useState<VerdictTextKind | null>(null);
  // Ce que l'humain tape, par élément, par message auquel il répond et par sorte de verdict : la vue relue peut être en retard sur sa frappe.
  const [typedTexts, setTypedTexts] = useState<Record<string, string>>({});
  const items = useRef<HTMLDivElement>(null);
  /** L'élément à qui donner le focus, quand ce que l'humain vient de toucher disparaît. Un état : il s'applique au rendu qui le fait disparaître. */
  const [focusTarget, setFocusTarget] = useState<{ key: string } | null>(null);
  const openedNow = useRef(opened);
  openedNow.current = opened;

  const open = (key: string | null) => {
    setOpened(key);
    setWriting(null);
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
    : [...view.proposedChangeRequests, ...view.proposedOks, ...view.manualChecks].find(({ key, judging }) => key === opened && judging !== null);
  const footer = () => {
    if (openedItem === undefined) return <SendVerdicts threadId={threadId} sending={view.sending} onSent={onSent} />;
    // Les clés remontent le pied à chaque élément : le focus ne reste pas sur un bouton qui jugerait le suivant.
    if (writing === null) {
      const ItemGestures = isManualCheck(openedItem) ? ManualCheckGestures : DiffGestures;
      return <ItemGestures key={openedItem.key} item={openedItem} onJudge={(verdict) => void judgeOpened(openedItem, verdict)} onWrite={setWriting} />;
    }
    const { key } = openedItem;
    const { verdictTextMessageId, verdictTexts } = openedItem.judging!;
    const typedKey = `${key}/${verdictTextMessageId}/${writing}`;
    const text = typedTexts[typedKey] ?? verdictTexts[writing];
    return (
      <VerdictTextField
        key={key}
        item={openedItem}
        kind={writing}
        text={text}
        onType={(typed) => {
          setTypedTexts((texts) => ({ ...texts, [typedKey]: typed }));
          saveText(typedKey, () => rpc.call("saveVerdictText", { threadId, key, messageId: verdictTextMessageId, kind: writing, text: typed }));
        }}
        onValidate={() => void judgeOpened(openedItem, { kind: writing, text })}
        onBack={() => {
          setFocusTarget({ key });
          setWriting(null);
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

interface GesturesProps {
  item: ReviewItem;
  onJudge: (verdict: UnsentVerdict) => void;
  onWrite: (kind: VerdictTextKind) => void;
}

const GestureGroup = ({ item, children }: { item: ReviewItem; children: ReactNode }) => (
  <div role="group" aria-label={`Juger ${item.key}`} className="flex flex-wrap gap-2 max-md:grid max-md:grid-cols-2">
    {children}
  </div>
);

const Gesture = (props: { variant: "default" | "outline" | "ghost"; onClick: () => void; children: string }) => <Button type="button" size="sm" {...props} />;

/** Les gestes qui jugent sur le diff l'élément ouvert, selon ce que l'agent propose. */
function DiffGestures({ item, onJudge, onWrite }: GesturesProps) {
  const proposed = item.kind === "full" ? item.proposedVerdict.kind : null;
  const adopt = () => onJudge({ kind: "adopted" });
  const ok = () => onJudge({ kind: "ok" });
  const write = () => onWrite("changeRequest");
  return (
    <GestureGroup item={item}>
      {proposed === "ok" ? (
        <>
          <Gesture variant="default" onClick={adopt}>OK</Gesture>
          <Gesture variant="outline" onClick={write}>Demander…</Gesture>
        </>
      ) : proposed === null ? (
        <>
          <Gesture variant="outline" onClick={ok}>ok</Gesture>
          <Gesture variant="outline" onClick={write}>Autre demande…</Gesture>
        </>
      ) : (
        <>
          <Gesture variant="default" onClick={adopt}>{proposed === "changeRequest" ? "Demander" : "Adopter"}</Gesture>
          <Gesture variant="outline" onClick={ok}>ok, ne rien demander</Gesture>
          <Gesture variant="ghost" onClick={write}>Autre demande…</Gesture>
        </>
      )}
    </GestureGroup>
  );
}

/** Les gestes qui jugent la vérification manuelle ouverte ; un échec que l'agent propose se confirme d'abord. */
function ManualCheckGestures({ item, onJudge, onWrite }: GesturesProps) {
  const failureProposed = item.kind === "full" && item.proposedVerdict.kind === "failed";
  return (
    <GestureGroup item={item}>
      {failureProposed && <Gesture variant="default" onClick={() => onJudge({ kind: "adopted" })}>Confirmer l'échec</Gesture>}
      <Gesture variant={failureProposed ? "outline" : "default"} onClick={() => onJudge({ kind: "passed" })}>OK</Gesture>
      <Gesture variant="outline" onClick={() => onWrite("failed")}>Échec…</Gesture>
      <Gesture variant="ghost" onClick={() => onWrite("postponed")}>Reporter…</Gesture>
    </GestureGroup>
  );
}

const TEXT_FIELDS: Record<VerdictTextKind, { label: (key: string) => string; placeholder: string; optional?: boolean }> = {
  changeRequest: { label: (key) => `Ta demande sur ${key}`, placeholder: "Ta demande…" },
  failed: { label: (key) => `Ce que tu as vu sur ${key}`, placeholder: "Qu'as-tu vu ?" },
  postponed: { label: (key) => `Pourquoi reporter ${key}`, placeholder: "Pourquoi reporter ? (facultatif)", optional: true },
};

/** Le texte que l'humain écrit pour un verdict, sous celui que l'agent proposait quand c'est le même verdict. */
function VerdictTextField({
  item,
  kind,
  text,
  onType,
  onValidate,
  onBack,
}: {
  item: ReviewItem;
  kind: VerdictTextKind;
  text: string;
  onType: (text: string) => void;
  onValidate: () => void;
  onBack: () => void;
}) {
  const proposedText = item.kind === "full" && item.proposedVerdict.kind === kind ? item.proposedVerdict.text : null;
  const { label, ...field } = TEXT_FIELDS[kind];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <div className="max-h-32 min-w-0 flex-1 overflow-y-auto">
          {proposedText !== null && <LabelledTextBlock label="L'agent proposait" text={proposedText} />}
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onBack}>
          Retour
        </Button>
      </div>
      <ValidatedTextField label={label(item.key)} {...field} autoFocus text={text} onType={onType} onValidate={onValidate} />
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
