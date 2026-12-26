// Ce que l'onglet Grilling donne à lire : les questions à venir et passées, les termes et les ADR.
import { useState, type ReactNode } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { questionKey, type Adr, type PastQuestion, type PendingQuestion, type Term } from "./grilling/reader";
import { Tag } from "@/components/ui/tag";
import { cn } from "@/lib/utils";

const CARD_CLASS = "rounded-lg border border-border bg-card px-3 py-2.5 leading-(--text-sm--line-height)";
const COMPACT_MARKDOWN_CLASS = "text-sm leading-(--text-sm--line-height) [&_p]:!m-0";

/** Une partie de la vue Questions, sous son titre et le nombre de ses questions. */
export function QuestionsSection({ title, count, className, children }: { title: string; count: number; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-2", className)}>
      <h3 className="py-1 leading-(--text-sm--line-height) font-semibold">
        {title} <span className="ml-0.5 font-normal text-muted-foreground">{count}</span>
      </h3>
      {children}
    </section>
  );
}

/** Les questions en attente, chacune avec ce qu'elle attend. */
export function PendingQuestions({ questions }: { questions: PendingQuestion[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {questions.map(({ title, waitsFor }, index) => (
        <TextCard key={index} title={title} text={`Attend ${waitsFor}`} />
      ))}
    </ul>
  );
}

/** Les questions passées, la plus récente d'abord ; chacune se déplie sur place. */
export function PastQuestions({ questions }: { questions: PastQuestion[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {questions.map((question, index) => (
        // Une question devenue passée s'ajoute en tête : son rang depuis la fin ne change pas.
        <PastQuestionCard key={questions.length - index} question={question} />
      ))}
    </ul>
  );
}

function PastQuestionCard({ question: { number, title, bodyBeforeChoices, choices, sentAnswer } }: { question: PastQuestion }) {
  const [open, setOpen] = useState(false);
  return (
    <li
      className={cn(
        "relative flex flex-col",
        CARD_CLASS,
        open ? "gap-2.5 border-timeline-accent py-3" : "gap-0.5 pr-[26px]",
      )}
    >
      {/* Repliée, la card entière se touche : le bouton s'étend sur elle. */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "cursor-pointer rounded-sm text-left focus-visible:outline-none",
          open
            ? "font-semibold focus-visible:ring-1 focus-visible:ring-ring"
            : "font-medium after:absolute after:inset-0 after:rounded-lg hover:after:bg-state-hover focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset",
        )}
      >
        {questionKey(number)} · {title}
      </button>
      {open ? (
        <>
          <Markdown
            content={[bodyBeforeChoices, ...choices.map(({ label, text }) => `${label}. ${text}`)].join("\n\n")}
            className="text-sm leading-(--text-sm--line-height)"
          />
          <div className="flex flex-col gap-0.5 rounded-md bg-surface-recessed-solid px-2.5 py-2">
            {sentAnswer === null ? (
              <span className="text-muted-foreground">Sans réponse</span>
            ) : (
              <>
                <span className="text-xs leading-(--text-xs--line-height) text-muted-foreground">Ta réponse</span>
                <Markdown content={sentAnswer.selfContained} className={COMPACT_MARKDOWN_CLASS} />
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="line-clamp-3 text-muted-foreground">
            {sentAnswer === null ? "Sans réponse" : <Markdown content={sentAnswer.selfContained} className={cn(COMPACT_MARKDOWN_CLASS, "text-muted-foreground")} />}
          </div>
          <span aria-hidden className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground">
            ›
          </span>
        </>
      )}
    </li>
  );
}

/** Les termes, réglés ou en discussion, chacun avec sa définition et ses mots à éviter. */
export function Terms({ terms }: { terms: Term[] }) {
  if (terms.length === 0) return <EmptyView title="Pas encore de terme" text="Les mots à définir s'afficheront ici." />;
  return (
    <ul className="flex flex-col gap-2">
      {terms.map(({ name, definition, status, avoid }, index) => (
        <li key={index} className={cn("flex flex-col gap-1", CARD_CLASS)}>
          <div className="flex items-center gap-2">
            <span className="min-w-0 font-medium">{name}</span>{" "}
            {status === "agreed" ? <Tag tone="success">réglé</Tag> : <Tag tone="attention">en discussion</Tag>}
          </div>
          <span>{definition}</span>
          {avoid.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
              <span className="text-xs leading-(--text-xs--line-height) text-muted-foreground">À éviter</span>
              {avoid.map((word) => (
                <Tag key={word} tone="neutral">
                  {word}
                </Tag>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Les ADR proposées, chacune avec son résumé. */
export function Adrs({ adrs }: { adrs: Adr[] }) {
  if (adrs.length === 0) return <EmptyView title="Pas encore d'ADR" text="Un grilling peut se terminer sans en proposer." />;
  return (
    <ul className="flex flex-col gap-2">
      {adrs.map(({ title, summary }, index) => (
        <TextCard key={index} title={title} text={summary} />
      ))}
    </ul>
  );
}

function TextCard({ title, text }: { title: string; text: string }) {
  return (
    <li className={cn("flex flex-col gap-0.5", CARD_CLASS)}>
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground">{text}</span>
    </li>
  );
}

function EmptyView({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-1 px-6 py-10 text-center leading-(--text-sm--line-height)">
      <span className="font-medium">{title}</span>
      <span className="text-xs leading-(--text-xs--line-height) text-muted-foreground">{text}</span>
    </div>
  );
}
