// Les éléments de la revue guidée, par liste, et tout ce que l'agent présente de celui qui est ouvert.
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { AgentMessage } from "./agent-message";
import { Excerpt } from "./excerpt";
import type { Exchange, FullItem, GuidedReviewView, LabelledText, ProposedVerdict, ReviewItem, Ticket, TrivialItem, WrittenVerdict } from "./guided-review/reader";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { cn } from "@/lib/utils";

/** Les éléments par liste, `opened` seul ouvert. `onAdoptOks` adopte d'un geste ces « ok » proposés ; sans lui, rien ne change. `adoptDisabled` : un verdict s'enregistre encore, que l'adoption remplacerait. `reopenGesture` est le geste qui rouvre un trivial ouvert. */
export function ReviewItems({
  view,
  opened,
  onToggle,
  onAdoptOks,
  adoptDisabled,
  reopenGesture,
  ref,
}: {
  view: GuidedReviewView;
  opened: string | null;
  onToggle: (key: string) => void;
  onAdoptOks?: (oks: ReviewItem[]) => void;
  adoptDisabled?: boolean;
  reopenGesture?: (exchange: Exchange) => ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const allJudged = view.sending.missingCount === 0;
  const cards = (label: string, items: ReviewItem[]) => (
    <ul aria-label={label} className="flex flex-col gap-1.5">
      {items.map((item) => (
        <li key={item.key} className="flex flex-col gap-1.5">
          <ReviewItemCard item={item} open={item.key === opened} onToggle={() => onToggle(item.key)}>
            {item.exchanges.reopening !== null && reopenGesture?.(item.exchanges.reopening)}
          </ReviewItemCard>
          {item.key === opened && item.agentReply !== null && <AgentMessage label="Réponse de l'agent" text={item.agentReply} whole />}
        </li>
      ))}
    </ul>
  );
  const section = (title: string, items: ReviewItem[], action?: ReactNode) =>
    items.length > 0 && (
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <h3 className={cn(SECTION_TITLE_CLASS, "flex-1")}>
            <SectionTitle title={title} count={items.length} />
          </h3>
          {action}
        </div>
        {cards(title, items)}
      </section>
    );
  const foldedSection = (title: string, items: TrivialItem[]) =>
    items.length > 0 && (
      <FoldedSection title={title} items={items}>
        {cards(title, items)}
      </FoldedSection>
    );
  const adoptButton = (oks: ReviewItem[]) =>
    oks.length > 0 &&
    onAdoptOks !== undefined && (
      <Button type="button" size="sm" variant="outline" disabled={adoptDisabled} onClick={() => onAdoptOks(oks)}>
        {oks.length === 1 ? "Adopter l'ok" : `Adopter les ${oks.length} ok`}
      </Button>
    );
  /** Une fois tout jugé, une liste dont chaque verdict est `kind` en prend le nom. */
  const titleOf = (items: ReviewItem[], kind: WrittenVerdict["kind"], proposed: string, given: string) =>
    allJudged && items.every((item) => verdictOf(item)?.kind === kind) ? given : proposed;
  const { adoptableOks } = view;
  return (
    <div ref={ref} className="flex flex-col gap-1.5">
      {section("Choix de conception", view.fullDesignChoices, adoptButton(adoptableOks.fullDesignChoices))}
      {section(titleOf(view.proposedChangeRequests, "changeRequest", "Demandes proposées", "Demandes"), view.proposedChangeRequests)}
      {section(titleOf(view.proposedOks, "ok", "Proposés ok", "ok"), view.proposedOks, adoptButton(adoptableOks.proposedOks))}
      {foldedSection("Choix de conception couverts", view.coveredDesignChoices)}
      {foldedSection("Triviaux", view.otherTrivialItems)}
      {section("Vérifications manuelles", view.manualChecks)}
    </div>
  );
}

/** Une section repliée au départ, qui se déplie pour elle seule ; son titre dit combien de ses triviaux l'envoi accepte. */
function FoldedSection({ title, items, children }: { title: string; items: TrivialItem[]; children: ReactNode }) {
  const [unfolded, setUnfolded] = useState(false);
  return (
    <section className="flex flex-col gap-1.5">
      <h3>
        <button
          type="button"
          aria-expanded={unfolded}
          onClick={() => setUnfolded(!unfolded)}
          className={cn(
            SECTION_TITLE_CLASS,
            "flex w-full cursor-pointer items-center rounded-sm pr-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          <span className="flex-1">
            <SectionTitle title={title} count={items.length} detail={acceptedDetail(items)} />
          </span>
          <span aria-hidden className={cn("text-muted-foreground", unfolded && "rotate-90")}>
            ›
          </span>
        </button>
      </h3>
      {unfolded && children}
    </section>
  );
}

/** Combien de ces triviaux l'envoi accepte, quand ce n'est pas tous. */
function acceptedDetail(items: TrivialItem[]): string | undefined {
  const acceptedCount = items.filter(({ acceptedBySending }) => acceptedBySending).length;
  if (acceptedCount === 0) return undefined;
  const accepted = acceptedCount > 1 ? "acceptés à l'envoi" : "accepté à l'envoi";
  return acceptedCount === items.length ? accepted : `${acceptedCount} ${accepted}`;
}

const SECTION_TITLE_CLASS = "py-1.5 leading-(--text-sm--line-height)";

const SectionTitle = ({ title, count, detail }: { title: string; count: number; detail?: string }) => (
  <>
    <span className="font-semibold">{title}</span>{" "}
    <span className="ml-0.5 font-normal text-muted-foreground">{detail === undefined ? count : `${count} · ${detail}`}</span>
  </>
);

/** Ce qu'un élément montre de son verdict : sa marque, la couleur de sa barre et son étiquette. */
interface VerdictLook {
  mark: string;
  markClass: string;
  barClass: string;
  tag: ReactNode;
}

const OK_LOOK = { mark: "✓", markClass: "text-success-foreground", barClass: "bg-success" };
const CHANGE_LOOK = { mark: "↩", markClass: "text-warning-text", barClass: "bg-(--attention)" };
const VERDICT_LOOKS: Record<WrittenVerdict["kind"], VerdictLook> = {
  ok: { ...OK_LOOK, tag: <Tag tone="success">ok</Tag> },
  changeRequest: { ...CHANGE_LOOK, tag: <Tag tone="attention">demande</Tag> },
  failed: { ...CHANGE_LOOK, tag: <Tag tone="attention">échec</Tag> },
  postponed: { mark: "–", markClass: "text-muted-foreground", barClass: "bg-border", tag: <Tag tone="neutral">reportée</Tag> },
};
const PROPOSED_TAGS: Record<ProposedVerdict["kind"], ReactNode> = {
  ok: <Tag tone="neutral">ok proposé</Tag>,
  okIf: <Tag tone="neutral">à vérifier</Tag>,
  changeRequest: <Tag tone="attention">demande proposée</Tag>,
  failed: <Tag tone="attention">échec proposé</Tag>,
  postponed: <Tag tone="neutral">report proposé</Tag>,
};
const ON_HOLD_TAG = <Tag tone="neutral">en suspens</Tag>;
const COMMENT_REPLY_TAG = <Tag tone="neutral">réponse à ton commentaire</Tag>;
const DESIGN_CHOICE_TAG = <Tag tone="accent">choix de conception</Tag>;

/** Le verdict de l'élément, envoyé ou non. */
const verdictOf = ({ sentVerdict, unsentVerdict }: ReviewItem) => sentVerdict ?? unsentVerdict;

function lookOf(item: ReviewItem): VerdictLook {
  const verdict = verdictOf(item);
  if (verdict !== null) return VERDICT_LOOKS[verdict.kind];
  const pending = { mark: "○", markClass: "text-muted-foreground", barClass: "bg-border" };
  if (item.onHold) return { ...pending, tag: ON_HOLD_TAG };
  // Clos sans ligne à lui : un trivial que l'envoi a accepté, ou un verdict que l'agent a compris et que le plugin ne connaît pas.
  if (item.judged) return { ...OK_LOOK, tag: <Tag tone="neutral">{item.kind === "trivial" ? "trivial" : "jugé"}</Tag> };
  if (item.kind === "full") return { ...pending, tag: PROPOSED_TAGS[item.proposedVerdict.kind] };
  return { ...pending, tag: <Tag tone="neutral">{item.kind === "unreadable" ? "illisible" : item.reopened ? "rouvert" : "trivial"}</Tag> };
}

/** Un élément, replié sur son titre et son verdict, ou ouvert sur tout ce que l'agent en présente, suivi de `children`. */
function ReviewItemCard({ item, open, onToggle, children }: { item: ReviewItem; open: boolean; onToggle: () => void; children?: ReactNode }) {
  const { mark, markClass, barClass, tag } = lookOf(item);
  const card = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLButtonElement>(null);
  // L'élément ouvert juste avant se replie : sans cela, un long extrait qui disparaît emporterait celui-ci hors de l'écran.
  // Tout l'élément d'abord, pour en voir le plus possible, sous le titre de sa liste, puis son en-tête, d'où il se lit.
  useEffect(() => {
    if (!open) return;
    card.current?.scrollIntoView({ block: "nearest" });
    header.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const { title, tickets, commentReply, designChoice } =
    item.kind === "unreadable" ? { title: "Élément illisible", tickets: [], commentReply: false, designChoice: null } : item;
  const references = designChoice === null ? "" : [...designChoice.adrs, ...designChoice.validatedChoices].join(" · ");
  // L'agent aurait dû nommer ce qui couvre le choix de conception d'un trivial : sans rien de nommé, l'étiquette le signale même replié.
  const showsFoldedDesignChoiceTag = item.kind === "trivial" && designChoice !== null && !item.coveredDesignChoice;
  return (
    <div
      ref={card}
      data-item={item.key}
      className={cn(
        "relative flex scroll-mt-9 flex-col rounded-lg border bg-card",
        open ? "gap-2.5 border-timeline-accent px-[13px] py-[11px]" : "overflow-hidden border-border",
      )}
    >
      {!open && <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", barClass)} />}
      {/* Le même bouton ouvert et replié : il garde le focus. */}
      <button
        ref={header}
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "flex cursor-pointer gap-x-2 gap-y-0.5 text-left max-md:flex-wrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          open ? "items-start rounded-sm" : "items-center rounded-lg py-[7px] pr-2.5 pl-3 hover:bg-state-hover focus-visible:ring-inset",
        )}
      >
        {!open && (
          <span aria-hidden className={cn("w-3.5 shrink-0 text-xs", markClass)}>
            {mark}
          </span>
        )}
        {/* Sur un téléphone, ce qui suit le titre ne tient pas à côté des tickets et du verdict : il passe sous toute la ligne. */}
        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 max-md:contents">
          <span className={cn("max-w-full min-w-0 max-md:flex-1 leading-(--text-sm--line-height)", open ? "font-semibold break-words" : "truncate")}>
            {item.key} · {title}
          </span>{" "}
          {!open && (commentReply || showsFoldedDesignChoiceTag || references !== "") && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground max-md:order-last max-md:basis-full max-md:pl-[22px]">
              {commentReply && COMMENT_REPLY_TAG} {showsFoldedDesignChoiceTag && DESIGN_CHOICE_TAG}
              {references}
            </span>
          )}
        </span>{" "}
        {!open && tickets.length > 0 && (
          <span className="max-w-2/5 shrink-0 text-right text-xs text-muted-foreground">{tickets.map(({ number }) => `#${number}`).join(" ")}</span>
        )}{" "}
        {!open && <span className="flex shrink-0">{tag}</span>}
      </button>
      {/* Hors du bouton, qui ne peut pas contenir de lien. */}
      {open && (commentReply || designChoice !== null || tickets.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {commentReply && COMMENT_REPLY_TAG}
          {designChoice !== null && DESIGN_CHOICE_TAG}
          {references !== "" && <span>{references}</span>}
          {tickets.map((ticket, index) => (
            <TicketLink key={index} ticket={ticket} />
          ))}
        </div>
      )}
      {open && <ReviewItemContent item={item} />}
      {open && children}
    </div>
  );
}

/** Un ticket, qui mène à GitHub quand son lien se lit ; la zone à toucher déborde du texte. */
function TicketLink({ ticket: { number, url } }: { ticket: Ticket }) {
  if (url === null) return <span>#{number}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="relative rounded-sm underline after:absolute after:-inset-x-1 after:-inset-y-2.5 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      #{number} <span aria-hidden>↗</span>
    </a>
  );
}

export const TEXT_CLASS = "text-sm leading-relaxed [&>:first-child]:!mt-0 [&>:last-child]:!mb-0";

/** Un texte de l'élément sous son étiquette, ou seul quand l'agent ne l'étiquette pas. */
export function LabelledTextBlock({ label, text }: LabelledText) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {label !== null && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      <Markdown content={text} className={TEXT_CLASS} />
    </div>
  );
}

function ReviewItemContent({ item }: { item: ReviewItem }) {
  const verdict = verdictOf(item);
  return (
    <>
      {item.kind === "full" && <FullItemContent item={item} />}
      {item.kind === "trivial" && (
        <>
          {item.location !== null && <LabelledTextBlock label="Fichier" text={`\`${item.location}\``} />}
          <LabelledTextBlock label="Raison" text={item.reason} />
        </>
      )}
      {item.kind === "unreadable" && <pre className="font-sans text-sm leading-relaxed break-words whitespace-pre-wrap">{item.text}</pre>}
      {verdict !== null && <LabelledTextBlock label="Ton verdict" text={verdict.text} />}
      {item.onHold && <div>{ON_HOLD_TAG}</div>}
    </>
  );
}

const PROPOSED_LABELS: Record<Exclude<ProposedVerdict["kind"], "changeRequest">, string> = {
  ok: "ok proposé",
  okIf: "ok si",
  failed: "Échec proposé",
  postponed: "Report proposé",
};

function FullItemContent({ item: { location, excerpt, texts, proposedVerdict } }: { item: FullItem }) {
  // L'enjeu et l'avis se lisent côte à côte quand la place le permet ; les textes d'une vérification se suivent.
  const sideBySide = texts.length === 2;
  return (
    <>
      {(location !== null || excerpt.length > 0) && <Excerpt location={location} rows={excerpt} />}
      <div className={cn("grid gap-2", sideBySide && "md:grid-cols-2 md:gap-5")}>
        {texts.map(({ label, text }, index) => (
          <LabelledTextBlock key={index} label={label} text={text} />
        ))}
      </div>
      {proposedVerdict.kind === "changeRequest" ? (
        <div className="flex flex-col items-start gap-2 border-t border-border-hairline pt-2.5">
          <Tag tone="attention">Demande proposée</Tag>
          <Markdown content={proposedVerdict.text} className={TEXT_CLASS} />
        </div>
      ) : (
        <div className="border-t border-border-hairline pt-2.5">
          {proposedVerdict.text === "" ? (
            <Tag tone="neutral">{PROPOSED_LABELS[proposedVerdict.kind]}</Tag>
          ) : (
            <LabelledTextBlock label={PROPOSED_LABELS[proposedVerdict.kind]} text={proposedVerdict.text} />
          )}
        </div>
      )}
    </>
  );
}
