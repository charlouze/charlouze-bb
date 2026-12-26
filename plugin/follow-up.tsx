// Ce que l'onglet Grilling donne à lire : les questions à venir et passées, les décisions, les termes et les ADR.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { questionKey, type Adr, type AskedQuestion, type Decision, type PastQuestion, type PendingQuestion, type Term } from "./grilling/reader";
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

/** Les questions passées, la plus récente d'abord ; chacune se déplie sur place et mène à ses décisions. */
export function PastQuestions({ questions, onGoToDecision }: { questions: PastQuestion[]; onGoToDecision: (subject: string) => void }) {
  return (
    <ul className="flex flex-col gap-2">
      {questions.map((question, index) => (
        // Une question devenue passée s'ajoute en tête : son rang depuis la fin ne change pas.
        <PastQuestionCard key={questions.length - index} question={question} onGoToDecision={onGoToDecision} />
      ))}
    </ul>
  );
}

/** Une card que son titre déplie sur place ; `gapClass` espace ses lignes quand elle est repliée. */
function FoldableCard({
  title,
  open,
  onToggle,
  gapClass,
  children,
}: {
  title: ReactNode;
  open: boolean;
  onToggle: () => void;
  gapClass: string;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "relative flex flex-col",
        CARD_CLASS,
        open ? "gap-2.5 border-timeline-accent py-3" : cn(gapClass, "pr-[26px]"),
      )}
    >
      {/* Repliée, la card entière se touche : le bouton s'étend sur elle. */}
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "cursor-pointer rounded-sm text-left focus-visible:outline-none",
          open
            ? "font-semibold focus-visible:ring-1 focus-visible:ring-ring"
            : "font-medium after:absolute after:inset-0 after:rounded-lg hover:after:bg-state-hover focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset",
        )}
      >
        {title}
      </button>
      {children}
      {!open && (
        <span aria-hidden className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground">
          ›
        </span>
      )}
    </li>
  );
}

function PastQuestionCard({
  question: { number, title, bodyBeforeChoices, choices, sentAnswer, decisionSubjects },
  onGoToDecision,
}: {
  question: PastQuestion;
  onGoToDecision: (subject: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <FoldableCard title={`${questionKey(number)} · ${title}`} open={open} onToggle={() => setOpen(!open)} gapClass="gap-0.5">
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
          {decisionSubjects.map((subject, index) => (
            <button
              key={index}
              type="button"
              onClick={() => onGoToDecision(subject)}
              className="relative cursor-pointer self-start rounded-sm text-left text-xs leading-(--text-xs--line-height) text-timeline-accent after:absolute after:-inset-x-3 after:-inset-y-[5px] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span aria-hidden>↳ </span>
              {`Décision : ${subject}`}
            </button>
          ))}
        </>
      ) : (
        <div className="line-clamp-3 text-muted-foreground">
          {sentAnswer === null ? "Sans réponse" : <Markdown content={sentAnswer.selfContained} className={cn(COMPACT_MARKDOWN_CLASS, "text-muted-foreground")} />}
        </div>
      )}
    </FoldableCard>
  );
}

/**
 * Les décisions, dépliées ou non selon `unfoldedSubjects` : leur sujet les suit quand le fichier d'état change. À chaque nouvelle
 * `target`, la décision de ce sujet vient sous les yeux et prend le focus.
 */
export function Decisions({
  decisions,
  unfoldedSubjects,
  onToggle,
  target,
}: {
  decisions: Decision[];
  unfoldedSubjects: string[];
  onToggle: (subject: string) => void;
  target: { subject: string } | null;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const card = list.current?.children[decisions.findIndex(({ subject }) => subject === target?.subject)];
    card?.querySelector("button")?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest" });
  }, [target]);
  if (decisions.length === 0) return <EmptyView title="Pas encore de décision" text="Ce que le grilling tranche s'affichera ici." />;
  return (
    <ul ref={list} className="flex flex-col gap-2">
      {decisions.map((decision, index) => (
        <DecisionCard
          // Le sujet, pour que le focus suive la décision qui change de place ; son rang départage deux sujets identiques.
          key={`${decision.subject}/${decisions.slice(0, index).filter(({ subject }) => subject === decision.subject).length}`}
          decision={decision}
          open={unfoldedSubjects.includes(decision.subject)}
          onToggle={() => onToggle(decision.subject)}
        />
      ))}
    </ul>
  );
}

const DECISION_STATUS_TAGS = {
  discussed: <Tag tone="attention">en discussion</Tag>,
  settled: <Tag tone="success">réglée</Tag>,
  abandoned: <Tag tone="neutral">abandonnée</Tag>,
} satisfies Record<Decision["status"], ReactNode>;

function DecisionCard({ decision: { subject, text, status, questions }, open, onToggle }: { decision: Decision; open: boolean; onToggle: () => void }) {
  const title = open ? (
    <span className="flex min-h-6 items-center gap-2">
      <span className="min-w-0 flex-1">{subject}</span>
      <ChevronDownIcon />
    </span>
  ) : (
    subject
  );
  return (
    <FoldableCard title={title} open={open} onToggle={onToggle} gapClass="gap-1">
      <Markdown content={text} className={cn(COMPACT_MARKDOWN_CLASS, "text-muted-foreground")} />
      <div className="flex items-center gap-2">
        {DECISION_STATUS_TAGS[status]}{" "}
        {!open && (
          <span className="min-w-0 text-xs leading-(--text-xs--line-height) text-muted-foreground">
            {questions.map(({ number }) => questionKey(number)).join(", ")}
          </span>
        )}
      </div>
      {open && questions.length > 0 && (
        <ul aria-label="Questions de la décision" className="flex flex-col gap-2.5">
          {questions.map((question, index) => (
            <DecisionQuestion key={index} question={question} />
          ))}
        </ul>
      )}
    </FoldableCard>
  );
}

/** L'icône « Chevron bas » de la maquette. */
function ChevronDownIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.17"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-6 shrink-0 text-muted-foreground"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function DecisionQuestion({ question: { number, title, bodyBeforeChoices, sentAnswer, hasUnsentAnswer } }: { question: AskedQuestion }) {
  return (
    <li className="flex flex-col gap-1 rounded-md bg-surface-recessed-solid px-2.5 py-2">
      <span className="text-xs leading-(--text-xs--line-height) font-medium">
        {questionKey(number)} · {title}
      </span>
      {bodyBeforeChoices !== "" && (
        <Markdown content={bodyBeforeChoices} className="text-xs leading-(--text-xs--line-height) text-muted-foreground [&_p]:!m-0" />
      )}
      {sentAnswer === null ? (
        <span className="text-muted-foreground">{hasUnsentAnswer ? "Réponse pas encore envoyée" : "Pas encore de réponse"}</span>
      ) : (
        <Markdown content={sentAnswer.selfContained} className={COMPACT_MARKDOWN_CLASS} />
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
