// La liste des questions de la série en cours, où l'on répond : la bannière dépliée et l'onglet qui couvre le thread montrent
// la même. Elle tient la question ouverte et enregistre les réponses et le texte pas encore validé.
import { useEffect, useId, useRef, useState } from "react";
import { Markdown, useRpc } from "@get-bb/plugin-sdk/app";
import { reportError } from "./grilling-view";
import { questionKey, type Answer, type AnswerState, type CurrentSeries, type CurrentSeriesQuestion } from "./grilling/reader";
import type { rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { COARSE_POINTER_TEXT_BASE_CLASS } from "@/components/ui/coarse-pointer-sizing";
import { cn } from "@/lib/utils";

const unsentAnswerOf = (answerState: AnswerState) => (answerState.kind === "unsent" ? answerState.unsentAnswer : null);

/** La réponse à une question, en court, à côté de son titre : un choix n'y a que son étiquette. */
function answerText(answerState: AnswerState): string | null {
  if (answerState.kind === "none") return null;
  if (answerState.kind === "sent") return answerState.sentAnswer;
  const { unsentAnswer } = answerState;
  if (unsentAnswer.kind === "yes") return "Oui";
  return unsentAnswer.kind === "choice" ? unsentAnswer.label : unsentAnswer.text;
}

const TEXT_SAVE_DELAY_MS = 400;

/**
 * Les écritures d'une série, l'une après l'autre : un texte parti avant une réponse ne peut pas arriver après elle et
 * revenir. Le texte s'enregistre quand la frappe marque une pause, et au plus tard quand la liste disparaît.
 */
function useSaves(threadId: string, seriesId: string) {
  const rpc = useRpc<typeof rpcContract>();
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const unsavedText = useRef<{ number: number; text: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const write = (run: () => Promise<unknown>) => {
    const done = last.current.then(run);
    last.current = done.catch(() => {});
    return done;
  };
  const flushText = () => {
    if (unsavedText.current === null) return;
    const { number, text, timer } = unsavedText.current;
    clearTimeout(timer);
    unsavedText.current = null;
    write(() => rpc.call("saveUnvalidatedText", { threadId, seriesId, number, text })).catch(reportError);
  };
  const saveText = (number: number, text: string) => {
    if (unsavedText.current?.number === number) clearTimeout(unsavedText.current.timer);
    else flushText();
    unsavedText.current = { number, text, timer: setTimeout(flushText, TEXT_SAVE_DELAY_MS) };
  };
  const saveAnswer = (number: number, answer: Answer) => {
    flushText();
    return write(() => rpc.call("saveAnswer", { threadId, seriesId, number, answer }));
  };
  // La liste est remontée à chaque thread et à chaque série : ce que capture ce premier rendu ne change pas.
  useEffect(() => {
    window.addEventListener("pagehide", flushText);
    return () => {
      window.removeEventListener("pagehide", flushText);
      flushText();
    };
  }, []);
  return { saveText, saveAnswer };
}

type QuestionListProps = {
  threadId: string;
  series: CurrentSeries;
  refetch: () => Promise<void>;
  onSavingChange: (saving: boolean) => void;
};

/**
 * Les questions de la série en cours, une seule ouverte à la fois.
 * `refetch` relit la vue une fois une réponse enregistrée ; `onSavingChange` dit si une réponse s'enregistre encore, tant que
 * la vue ne la contient pas : la série partirait sans elle.
 */
export function QuestionList(props: QuestionListProps) {
  // La clé remonte la liste à chaque thread et à chaque série : une réponse ne part jamais sous une autre série.
  return <SeriesQuestions key={`${props.threadId}/${props.series.seriesId}`} {...props} />;
}

function SeriesQuestions({ threadId, series, refetch, onSavingChange }: QuestionListProps) {
  const { saveText, saveAnswer } = useSaves(threadId, series.seriesId);
  const [requested, setRequested] = useState(series.firstUnanswered);
  // Ce que l'humain tape, tant que sa question n'a pas reçu de réponse : la vue relue peut être en retard sur sa frappe.
  const [typedTexts, setTypedTexts] = useState<Record<number, string | undefined>>({});
  const list = useRef<HTMLUListElement>(null);
  const justAnswered = useRef<number | null>(null);
  const savesInProgress = useRef(0);

  // Une question répondue entre-temps depuis le composer ne s'ouvre plus.
  const requestedIsSent = series.questions.some((q) => q.number === requested && q.answerState.kind === "sent");
  const opened = requestedIsSent ? series.firstUnanswered : requested;
  const openedNow = useRef(opened);
  openedNow.current = opened;

  useEffect(() => {
    const item = (number: number | null) => list.current?.querySelector<HTMLElement>(`[data-question="${number}"]`);
    // Ce que l'humain vient de toucher a disparu : le focus passe à la question ouverte, ou reste à la dernière répondue.
    if (justAnswered.current !== null) {
      const focusIsElsewhere = document.activeElement !== document.body && !list.current?.contains(document.activeElement);
      if (!focusIsElsewhere) item(opened ?? justAnswered.current)?.querySelector("button")?.focus({ preventScroll: true });
      justAnswered.current = null;
    }
    item(opened)?.scrollIntoView({ block: "nearest" });
  }, [opened]);

  const answer = async ({ number, openedByAnswer }: CurrentSeriesQuestion, given: Answer) => {
    savesInProgress.current++;
    onSavingChange(true);
    try {
      await saveAnswer(number, given);
      await refetch();
      setTypedTexts((texts) => ({ ...texts, [number]: undefined }));
      // L'humain a pu ouvrir une autre question entre-temps : il y reste.
      if (openedNow.current !== number) return;
      justAnswered.current = number;
      setRequested(openedByAnswer);
    } catch (cause) {
      reportError(cause);
    } finally {
      if (--savesInProgress.current === 0) onSavingChange(false);
    }
  };

  return (
    <ul ref={list} aria-label="Questions de la série" className="flex flex-col gap-1.5">
      {series.questions.map((question, index) => {
        const { number } = question;
        return (
          // Un message peut employer deux fois un numéro : la clé est la place, qui ne change pas.
          <li key={index} data-question={number}>
            {number === opened ? (
              <OpenQuestion
                question={question}
                freeAnswerText={typedTexts[number] ?? question.freeAnswerText}
                onType={(text) => {
                  setTypedTexts((texts) => ({ ...texts, [number]: text }));
                  saveText(number, text);
                }}
                onAnswer={(given) => void answer(question, given)}
                onFold={() => setRequested(null)}
              />
            ) : (
              <FoldedQuestion
                question={question}
                onOpen={question.answerState.kind === "sent" ? undefined : () => setRequested(number)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Une question repliée, avec sa réponse. Sans `onOpen`, elle ne s'ouvre pas : on la lit seulement. */
export function FoldedQuestion({ question, onOpen }: { question: CurrentSeriesQuestion; onOpen?: () => void }) {
  const { number, title, answerState } = question;
  const answer = answerText(answerState);
  const className = "relative flex w-full items-center gap-2 overflow-hidden rounded-lg border border-border bg-card py-[7px] pr-2.5 pl-3 text-left";
  const content = (
    <>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", answer === null ? "bg-border" : "bg-success")} />
      <span aria-hidden className={cn("w-[11px] shrink-0 text-xs", answer === null ? "text-muted-foreground" : "text-success-foreground")}>
        {answer === null ? "○" : "✓"}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm leading-(--text-sm--line-height) text-foreground">
        {questionKey(number)} · {title}
      </span>{" "}
      <span className="sr-only">{answer === null ? "sans réponse" : "répondue :"}</span>{" "}
      {answer !== null && <span className="max-w-2/5 truncate text-xs text-muted-foreground">{answer}</span>}
    </>
  );
  return onOpen === undefined ? (
    <div className={className}>{content}</div>
  ) : (
    <button
      type="button"
      aria-expanded={false}
      onClick={onOpen}
      className={cn(className, "cursor-pointer hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring")}
    >
      {content}
    </button>
  );
}

/** La question ouverte : son énoncé, sa recommandation quand aucune card ne la porte, et de quoi lui répondre. */
function OpenQuestion({
  question,
  freeAnswerText,
  onType,
  onAnswer,
  onFold,
}: {
  question: CurrentSeriesQuestion;
  freeAnswerText: string;
  onType: (text: string) => void;
  onAnswer: (answer: Answer) => void;
  onFold: () => void;
}) {
  const { number, title, bodyBeforeChoices, choices, recommendation, recommendedChoiceLabel } = question;
  return (
    <div className="relative flex flex-col gap-2.5 overflow-hidden rounded-lg border border-timeline-accent bg-card px-3 pt-2.5 pb-3">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-timeline-accent" />
      <div className="flex flex-col gap-1">
        <button
          type="button"
          aria-expanded
          onClick={onFold}
          className="cursor-pointer rounded-sm text-left text-sm leading-(--text-sm--line-height) font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {questionKey(number)} · {title}
        </button>
        {bodyBeforeChoices !== "" && <Markdown content={bodyBeforeChoices} />}
        {choices.length > 0 && recommendedChoiceLabel === null && <Markdown content={`➡️ ${recommendation}`} />}
      </div>
      <AnswerCards question={question} onAnswer={onAnswer} />
      <FreeAnswerField
        label={`Réponse libre à ${questionKey(number)}`}
        text={freeAnswerText}
        onType={onType}
        onValidate={() => onAnswer({ kind: "free", text: freeAnswerText })}
      />
    </div>
  );
}

/**
 * Une réponse proposée, en card : la toucher répond à la question. Le bouton couvre la card au lieu d'entourer son texte,
 * dont le Markdown peut porter des liens, qui restent cliquables.
 */
function AnswerCard({
  label,
  text,
  recommendationReason,
  chosen,
  onChoose,
}: {
  /** L'étiquette d'un choix ; « Oui » n'en a pas. */
  label?: string;
  text: string;
  /** Pour la réponse recommandée seule : la raison de la recommandation, vide quand l'agent n'en donne pas. */
  recommendationReason?: string;
  chosen: boolean;
  onChoose: () => void;
}) {
  const contentId = useId();
  return (
    <div
      className={cn(
        "relative rounded-md",
        chosen ? "border-2 border-timeline-accent bg-timeline-accent/10" : "border border-input bg-card",
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={chosen}
        aria-labelledby={contentId}
        onClick={onChoose}
        className="absolute inset-0 cursor-pointer rounded-md hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
      <div
        id={contentId}
        className="pointer-events-none relative flex items-start gap-2.5 py-[9px] pr-3 pl-2.5 [&_a]:pointer-events-auto"
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-medium",
            chosen ? "border-timeline-accent bg-timeline-accent text-primary-foreground" : "border-input text-foreground",
          )}
        >
          {label}
        </span>{" "}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          {recommendationReason !== undefined && (
            <span className="rounded-full bg-surface-attention px-2 py-px text-xs font-medium text-warning-text">
              Recommandé
            </span>
          )}{" "}
          <Markdown content={text} className="w-full text-sm leading-(--text-sm--line-height) [&_p]:!m-0" />{" "}
          {recommendationReason && (
            <Markdown
              content={recommendationReason}
              className="w-full text-xs leading-(--text-xs--line-height) text-muted-foreground [&_p]:!m-0"
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Les réponses proposées à la question : une card par choix, ou « Oui », qui accepte la recommandation d'une question sans choix. */
function AnswerCards({ question, onAnswer }: { question: CurrentSeriesQuestion; onAnswer: (answer: Answer) => void }) {
  const { choices, recommendedChoiceLabel, recommendationReason } = question;
  const unsentAnswer = unsentAnswerOf(question.answerState);
  return (
    <div
      role="radiogroup"
      aria-label={`Réponses proposées à ${questionKey(question.number)}`}
      className="flex flex-col gap-1.5"
    >
      {choices.length === 0 ? (
        <AnswerCard
          text="Oui"
          recommendationReason={recommendationReason}
          chosen={unsentAnswer?.kind === "yes"}
          onChoose={() => onAnswer({ kind: "yes" })}
        />
      ) : (
        choices.map(({ label, text }) => (
          <AnswerCard
            key={label}
            label={label}
            text={text}
            recommendationReason={label === recommendedChoiceLabel ? recommendationReason : undefined}
            chosen={unsentAnswer?.kind === "choice" && unsentAnswer.label === label}
            onChoose={() => onAnswer({ kind: "choice", label })}
          />
        ))
      )}
    </div>
  );
}

/** Une réponse libre, sur plusieurs lignes : Entrée en ajoute une, seul le bouton valide. */
function FreeAnswerField({
  label,
  text,
  onType,
  onValidate,
}: {
  label: string;
  text: string;
  onType: (text: string) => void;
  onValidate: () => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const keepVisible = () => {
    if (field.current?.contains(document.activeElement)) field.current.scrollIntoView({ block: "nearest" });
  };
  // Le champ grandit avec son texte, et le clavier d'un téléphone réduit la fenêtre : dans les deux cas, il reste visible.
  useEffect(keepVisible, [text]);
  useEffect(() => {
    // Une image plus tard : bb a alors remis la page en place.
    const onResize = () => requestAnimationFrame(keepVisible);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", onResize);
    return () => viewport?.removeEventListener("resize", onResize);
  }, []);
  return (
    <div
      ref={field}
      className="flex scroll-mb-3 gap-2 rounded-md border border-input bg-card py-2 pr-2 pl-3 focus-within:ring-1 focus-within:ring-ring"
    >
      <textarea
        aria-label={label}
        value={text}
        onChange={(event) => onType(event.target.value)}
        placeholder="Ou une autre réponse…"
        rows={2}
        className={cn(
          "field-sizing-content max-h-40 min-h-[38px] min-w-0 flex-1 resize-none bg-transparent placeholder:text-subtle-foreground focus:outline-none",
          COARSE_POINTER_TEXT_BASE_CLASS,
        )}
      />
      <Button type="button" size="sm" className="self-end" disabled={text.trim() === ""} onClick={onValidate}>
        Valider
      </Button>
    </div>
  );
}
