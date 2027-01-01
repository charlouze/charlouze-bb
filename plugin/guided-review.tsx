// La revue guidée, où l'humain juge : ses éléments, qui défilent, et sous eux, toujours à l'écran, les gestes de l'élément
// ouvert ou l'envoi des verdicts ; puis la soumission, une fois montrée. La bannière dépliée et l'onglet Revue montrent la même.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { ExchangeFailure, ExchangeGesture, useSendExchange } from "./exchange-gesture";
import { isManualCheck, itemsOf, type Exchange, type GuidedReviewView, type ReviewItem, type UnsentVerdict, type VerdictSending, type VerdictTextKind } from "./guided-review/reader";
import { MessageSending } from "./message-sending";
import { LabelledTextBlock, ReviewItems } from "./review-items";
import { useSaves } from "./saves";
import { useSaving, useSending, useSendingCount, whileSaving } from "./sending";
import type { rpcContract } from "./server";
import { SubmissionReview } from "./submission";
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
  if (view.stage.kind === "submission")
    return <SubmissionReview key={threadId} {...{ threadId, refetch, footerClassName }} submission={view.stage.submission} reviewClassName={itemsClassName} />;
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
  /** Ce que l'humain écrit sur l'élément ouvert, ou `null`. */
  const [writing, setWriting] = useState<WrittenTextKind | null>(null);
  // Un trivial qui se rouvre bloque l'envoi avant même que son message arrive : les verdicts l'accepteraient.
  const reopeningCount = useSendingCount(threadId, itemsOf(view).flatMap(({ exchanges }) => exchanges.reopening?.sendingId ?? []), "inProgress");
  // Ce que l'humain tape, par élément, par message auquel il répond et par sorte de texte : la vue relue peut être en retard sur sa frappe.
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
    const openedOk = oks.find(({ key }) => key === openedNow.current);
    const next = openedOk?.judging!.openedByAdoption ?? null;
    setFocusTarget({ key: next ?? oks[0]!.key });
    if (openedOk !== undefined) open(next);
  };

  const openedItem = frozen ? undefined : itemsOf(view).find(({ key, judging }) => key === opened && judging !== null);
  const footer = () => {
    if (openedItem === undefined) return <SendVerdicts threadId={threadId} sending={view.sending} reopeningCount={reopeningCount} onSent={onSent} />;
    // Les clés remontent le pied à chaque élément : le focus ne reste pas sur un bouton qui jugerait le suivant.
    if (writing === null) {
      const ItemGestures = isManualCheck(openedItem) ? ManualCheckGestures : DiffGestures;
      return <ItemGestures key={openedItem.key} threadId={threadId} item={openedItem} onJudge={(verdict) => void judgeOpened(openedItem, verdict)} onWrite={setWriting} />;
    }
    const { key } = openedItem;
    return (
      <WritingFooter
        key={key}
        threadId={threadId}
        item={openedItem}
        kind={writing}
        typedTexts={typedTexts}
        onType={(textKey, typed) => setTypedTexts((texts) => ({ ...texts, [textKey]: typed }))}
        saveText={saveText}
        onJudge={(verdict) => void judgeOpened(openedItem, verdict)}
        onBlockedSent={() => {
          // L'humain a pu ouvrir un autre élément ou écrire autre chose entre-temps : il y reste.
          setFocusTarget({ key });
          if (openedNow.current === key) setWriting((kind) => (kind === "environmentBlocked" ? null : kind));
        }}
        onBack={() => {
          setFocusTarget({ key });
          setWriting(null);
        }}
      />
    );
  };
  const nothingToSend = view.sending.message === null && view.sending.missingCount === 0 && view.sending.reopenedTrivialCount === 0;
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
          reopenGesture={
            frozen
              ? undefined
              : (exchange) => (
                  <>
                    <ExchangeFailure threadId={threadId} exchanges={[exchange]} />
                    <ExchangeGesture threadId={threadId} exchange={exchange} variant="outline" className="self-start max-md:self-stretch">
                      Rouvrir
                    </ExchangeGesture>
                  </>
                )
          }
        />
      </div>
      {(openedItem !== undefined || !nothingToSend) && <div className={cn("shrink-0", footerClassName)}>{footer()}</div>}
    </>
  );
}

/** Ce que l'humain écrit : le texte d'un verdict, ou ce qui bloque l'environnement d'une vérification manuelle. */
type WrittenTextKind = VerdictTextKind | "environmentBlocked";

interface GesturesProps {
  threadId: string;
  item: ReviewItem;
  onJudge: (verdict: UnsentVerdict) => void;
  onWrite: (kind: WrittenTextKind) => void;
}

/** Les gestes de l'élément ouvert, « Détails » en dernier. Sur mobile, ils se rangent par trois puis par deux, ou par deux avec `pairs`. */
const GestureGroup = ({ threadId, item, pairs, children }: { threadId: string; item: ReviewItem; pairs: boolean; children: ReactNode }) => {
  const { details, environmentBlocked } = item.exchanges;
  return (
    <div className="flex flex-col gap-2">
      <ExchangeFailure threadId={threadId} exchanges={[details, environmentBlocked]} />
      <div
        role="group"
        aria-label={`Juger ${item.key}`}
        className={cn("flex flex-wrap gap-2 max-md:grid", pairs ? "max-md:grid-cols-2" : "max-md:grid-cols-6 max-md:*:col-span-2 max-md:*:nth-[n+4]:col-span-3")}
      >
        {children}
        {details !== null && (
          <ExchangeGesture threadId={threadId} exchange={details} variant="ghost">
            Détails
          </ExchangeGesture>
        )}
      </div>
    </div>
  );
};

const Gesture = (props: { variant: "default" | "outline" | "ghost"; onClick: () => void; children: string }) => <Button type="button" size="sm" {...props} />;

/** Les gestes qui jugent sur le diff l'élément ouvert, selon ce que l'agent propose. */
function DiffGestures({ threadId, item, onJudge, onWrite }: GesturesProps) {
  const proposed = item.kind === "full" ? item.proposedVerdict.kind : null;
  const adopt = () => onJudge({ kind: "adopted" });
  const ok = () => onJudge({ kind: "ok" });
  const write = () => onWrite("changeRequest");
  return (
    <GestureGroup threadId={threadId} item={item} pairs={proposed !== "ok"}>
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
function ManualCheckGestures({ threadId, item, onJudge, onWrite }: GesturesProps) {
  const failureProposed = item.kind === "full" && item.proposedVerdict.kind === "failed";
  return (
    <GestureGroup threadId={threadId} item={item} pairs={failureProposed || item.kind !== "full"}>
      {failureProposed && <Gesture variant="default" onClick={() => onJudge({ kind: "adopted" })}>Confirmer l'échec</Gesture>}
      <Gesture variant={failureProposed ? "outline" : "default"} onClick={() => onJudge({ kind: "passed" })}>OK</Gesture>
      <Gesture variant="outline" onClick={() => onWrite("failed")}>Échec…</Gesture>
      <ExchangeGesture threadId={threadId} exchange={item.exchanges.environmentBlocked!} variant="outline" onClick={() => onWrite("environmentBlocked")}>
        Banc bloqué…
      </ExchangeGesture>
      <Gesture variant="ghost" onClick={() => onWrite("postponed")}>Reporter…</Gesture>
    </GestureGroup>
  );
}

const TEXT_FIELDS: Record<WrittenTextKind, { label: (key: string) => string; placeholder: string; optional?: boolean }> = {
  changeRequest: { label: (key) => `Ta demande sur ${key}`, placeholder: "Ta demande…" },
  failed: { label: (key) => `Ce que tu as vu sur ${key}`, placeholder: "Qu'as-tu vu ?" },
  postponed: { label: (key) => `Pourquoi reporter ${key}`, placeholder: "Pourquoi reporter ? (facultatif)", optional: true },
  environmentBlocked: { label: (key) => `Ce qui bloque ${key}`, placeholder: "Qu'est-ce qui bloque ? (facultatif)", optional: true },
};

/** Le pied où l'humain écrit sur l'élément ouvert. Le parent tient `typedTexts`, qui survit au champ, et `saveText`, qui passe avant le verdict. */
function WritingFooter({
  threadId,
  item,
  kind,
  typedTexts,
  onType,
  saveText,
  onJudge,
  onBlockedSent,
  onBack,
}: {
  threadId: string;
  item: ReviewItem;
  kind: WrittenTextKind;
  typedTexts: Record<string, string>;
  onType: (textKey: string, text: string) => void;
  saveText: ReturnType<typeof useSaves>["saveText"];
  onJudge: (verdict: UnsentVerdict) => void;
  onBlockedSent: () => void;
  onBack: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const { key } = item;
  if (kind === "environmentBlocked") {
    // Il ne répond pas à une présentation, et n'est pas conservé : la clé ne nomme pas le message, dont un nouveau l'effacerait.
    const blockedTextKey = `${key}/${kind}`;
    return (
      <EnvironmentBlockedField
        threadId={threadId}
        item={item}
        exchange={item.exchanges.environmentBlocked!}
        text={typedTexts[blockedTextKey] ?? ""}
        onType={(typed) => onType(blockedTextKey, typed)}
        onSent={() => {
          onType(blockedTextKey, "");
          onBlockedSent();
        }}
        onBack={onBack}
      />
    );
  }
  const { verdictTextMessageId, verdictTexts } = item.judging!;
  const verdictTextKey = `${key}/${verdictTextMessageId}/${kind}`;
  const text = typedTexts[verdictTextKey] ?? verdictTexts[kind];
  return (
    <WrittenTextField
      item={item}
      kind={kind}
      text={text}
      onType={(typed) => {
        onType(verdictTextKey, typed);
        saveText(verdictTextKey, () => rpc.call("saveVerdictText", { threadId, key, messageId: verdictTextMessageId, kind, text: typed }));
      }}
      onValidate={() => onJudge({ kind, text })}
      onBack={onBack}
    />
  );
}

/** Ce qui bloque l'environnement d'une vérification manuelle ; le texte reste quand le message ne part pas. */
function EnvironmentBlockedField({
  threadId,
  exchange,
  onSent,
  ...field
}: {
  threadId: string;
  item: ReviewItem;
  exchange: Exchange;
  text: string;
  onType: (text: string) => void;
  onSent: () => void;
  onBack: () => void;
}) {
  const send = useSendExchange(threadId);
  const inProgress = useSending(threadId, exchange.sendingId) === "inProgress";
  const validate = async () => {
    if (await send(exchange, field.text)) onSent();
  };
  return (
    <>
      <ExchangeFailure threadId={threadId} exchanges={[exchange]} />
      <WrittenTextField kind="environmentBlocked" disabled={inProgress} onValidate={() => void validate()} {...field} />
    </>
  );
}

/** Le texte que l'humain écrit, sous celui que l'agent proposait quand c'est le même verdict. */
function WrittenTextField({
  item,
  kind,
  text,
  disabled,
  onType,
  onValidate,
  onBack,
}: {
  item: ReviewItem;
  kind: WrittenTextKind;
  text: string;
  disabled?: boolean;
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
      <ValidatedTextField label={label(item.key)} {...field} autoFocus text={text} disabled={disabled} onType={onType} onValidate={onValidate} />
    </div>
  );
}

/** Ce qui manque aux verdicts pour partir, ou ce que l'envoi emporte et accepte. */
function SendVerdicts({
  threadId,
  sending,
  reopeningCount,
  onSent,
}: {
  threadId: string;
  sending: VerdictSending;
  /** Combien de triviaux se rouvrent, par un message pas encore arrivé. */
  reopeningCount: number;
  onSent?: () => void;
}) {
  const { sendingId, message, missingCount, unsentCount, acceptedTrivialCount, acceptedDesignChoiceCount } = sending;
  const awaitedTrivialCount = sending.reopenedTrivialCount + reopeningCount;
  const toSend = [
    ...(unsentCount > 0 ? [counted(unsentCount, "verdict", "verdicts")] : []),
    ...(acceptedTrivialCount > 0 ? [counted(acceptedTrivialCount, "trivial accepté", "triviaux acceptés")] : []),
    ...(acceptedDesignChoiceCount > 0 ? [`dont ${acceptedDesignChoiceCount} choix de conception`] : []),
  ];
  return (
    <MessageSending
      threadId={threadId}
      sendingId={sendingId}
      message={reopeningCount > 0 ? null : message}
      status={
        missingCount > 0
          ? `Il manque ${counted(missingCount, "verdict", "verdicts")}`
          : awaitedTrivialCount > 0
            ? counted(awaitedTrivialCount, "trivial rouvert, pas encore présenté", "triviaux rouverts, pas encore présentés")
            : toSend.join(", ")
      }
      label="Envoyer les verdicts"
      failure="L'envoi a échoué. Les verdicts sont gardés."
      onSent={onSent}
    />
  );
}
