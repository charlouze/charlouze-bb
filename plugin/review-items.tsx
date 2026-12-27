// Les éléments de la revue guidée, à lire : la bannière dépliée et l'onglet Revue montrent les mêmes. Un seul est ouvert à la fois.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { Excerpt } from "./excerpt";
import type { FullItem, GuidedReviewView, LabelledText, ProposedVerdict, ReviewItem, WrittenVerdict } from "./guided-review/reader";
import { Tag } from "@/components/ui/tag";
import { cn } from "@/lib/utils";

/** Les éléments par liste, celui que désigne la vue ouvert d'abord. Un élément qui arrive ensuite n'ouvre rien. */
export function ReviewItems({ view }: { view: GuidedReviewView }) {
  const [opened, setOpened] = useState(view.firstOpened);
  const [trivialsUnfolded, setTrivialsUnfolded] = useState(false);
  const cards = (label: string, items: ReviewItem[]) => (
    <ul aria-label={label} className="flex flex-col gap-1.5">
      {items.map((item) => (
        <ReviewItemCard key={item.key} item={item} open={item.key === opened} onToggle={() => setOpened(item.key === opened ? null : item.key)} />
      ))}
    </ul>
  );
  const section = (title: string, items: ReviewItem[]) =>
    items.length > 0 && (
      <section className="flex flex-col gap-1.5">
        <h3 className={SECTION_TITLE_CLASS}>
          <SectionTitle title={title} count={items.length} />
        </h3>
        {cards(title, items)}
      </section>
    );
  return (
    <div className="flex flex-col gap-1.5">
      {section("Demandes proposées", view.proposedChangeRequests)}
      {section("Proposés ok", view.proposedOks)}
      {view.trivialItems.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3>
            <button
              type="button"
              aria-expanded={trivialsUnfolded}
              onClick={() => setTrivialsUnfolded(!trivialsUnfolded)}
              className={cn(
                SECTION_TITLE_CLASS,
                "flex w-full cursor-pointer items-center rounded-sm pr-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              )}
            >
              <span className="flex-1">
                <SectionTitle title="Triviaux" count={view.trivialItems.length} />
              </span>
              <span aria-hidden className={cn("text-muted-foreground", trivialsUnfolded && "rotate-90")}>
                ›
              </span>
            </button>
          </h3>
          {trivialsUnfolded && cards("Triviaux", view.trivialItems)}
        </section>
      )}
      {section("Vérifications manuelles", view.manualChecks)}
    </div>
  );
}

const SECTION_TITLE_CLASS = "py-1.5 leading-(--text-sm--line-height)";

const SectionTitle = ({ title, count }: { title: string; count: number }) => (
  <>
    <span className="font-semibold">{title}</span> <span className="ml-0.5 font-normal text-muted-foreground">{count}</span>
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
const SENT_LOOKS: Record<WrittenVerdict["kind"], VerdictLook> = {
  ok: { ...OK_LOOK, tag: <Tag tone="success">ok</Tag> },
  changeRequest: { ...CHANGE_LOOK, tag: <Tag tone="attention">demande</Tag> },
  failed: { ...CHANGE_LOOK, tag: <Tag tone="attention">échec</Tag> },
  postponed: { mark: "–", markClass: "text-muted-foreground", barClass: "bg-border", tag: <Tag tone="neutral">reportée</Tag> },
};
const PROPOSED_TAGS: Record<ProposedVerdict["kind"], ReactNode> = {
  ok: <Tag tone="neutral">ok proposé</Tag>,
  okIf: <Tag tone="neutral">à vérifier</Tag>,
  changeRequest: <Tag tone="attention">demande proposée</Tag>,
  postponed: <Tag tone="neutral">report proposé</Tag>,
};
const ON_HOLD_TAG = <Tag tone="neutral">en suspens</Tag>;

function lookOf(item: ReviewItem): VerdictLook {
  if (item.sentVerdict !== null) return SENT_LOOKS[item.sentVerdict.kind];
  const pending = { mark: "○", markClass: "text-muted-foreground", barClass: "bg-border" };
  if (item.onHold) return { ...pending, tag: ON_HOLD_TAG };
  // Clos par la soumission : l'agent a compris le verdict, le plugin ne le connaît pas.
  if (item.judged) return { ...OK_LOOK, tag: <Tag tone="neutral">{item.kind === "trivial" ? "trivial" : "jugé"}</Tag> };
  if (item.kind === "full") return { ...pending, tag: PROPOSED_TAGS[item.proposedVerdict.kind] };
  return { ...pending, tag: <Tag tone="neutral">{item.kind === "trivial" ? "trivial" : "illisible"}</Tag> };
}

/** Un élément, replié sur son titre et son verdict, ou ouvert sur tout ce que l'agent en présente. */
function ReviewItemCard({ item, open, onToggle }: { item: ReviewItem; open: boolean; onToggle: () => void }) {
  const { mark, markClass, barClass, tag } = lookOf(item);
  const header = useRef<HTMLButtonElement>(null);
  // L'élément ouvert juste avant se replie : sans cela, un long extrait qui disparaît emporterait celui-ci hors de l'écran.
  useEffect(() => {
    if (open) header.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const title = item.kind === "unreadable" ? "Élément illisible" : item.title;
  const layer = item.kind === "unreadable" ? null : item.layer;
  return (
    <li
      className={cn(
        "relative flex flex-col rounded-lg border bg-card",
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
          "flex cursor-pointer gap-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          open ? "items-start rounded-sm" : "items-center rounded-lg py-[7px] pr-2.5 pl-3 hover:bg-state-hover focus-visible:ring-inset",
        )}
      >
        {!open && (
          <span aria-hidden className={cn("w-3.5 shrink-0 text-xs", markClass)}>
            {mark}
          </span>
        )}
        <span className={cn("min-w-0 flex-1 leading-(--text-sm--line-height)", open ? "font-semibold break-words" : "truncate")}>
          {item.key} · {title}
        </span>{" "}
        {layer !== null && <span className="shrink-0 text-xs text-muted-foreground">#{layer}</span>}{" "}
        {!open && <span className="flex shrink-0">{tag}</span>}
      </button>
      {open && <ReviewItemContent item={item} />}
    </li>
  );
}

const TEXT_CLASS = "text-sm leading-relaxed [&>:first-child]:!mt-0 [&>:last-child]:!mb-0";

/** Un texte de l'élément sous son étiquette, ou seul quand l'agent ne l'étiquette pas. */
function LabelledTextBlock({ label, text }: LabelledText) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {label !== null && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      <Markdown content={text} className={TEXT_CLASS} />
    </div>
  );
}

function ReviewItemContent({ item }: { item: ReviewItem }) {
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
      {item.sentVerdict !== null && <LabelledTextBlock label="Ton verdict" text={item.sentVerdict.text} />}
      {item.onHold && <div>{ON_HOLD_TAG}</div>}
    </>
  );
}

const PROPOSED_LABELS: Record<Exclude<ProposedVerdict["kind"], "changeRequest">, string> = {
  ok: "ok proposé",
  okIf: "ok si",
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
