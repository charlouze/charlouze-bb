// L'app du plugin Grilling : la série en cours, en bannière d'une ligne au-dessus du composer, et l'onglet Grilling du panneau
// du thread, où s'ouvre l'écran de la question.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import {
  Markdown,
  definePluginApp,
  useBbContext,
  useComposer,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";
import { sendText } from "./composer";
import {
  grillingTab,
  useClosePanelOverThread,
  useOpenQuestion,
  usePanelOverThread,
  useQuestionTarget,
} from "./question-tab";
import type { rpcContract } from "./server";
import {
  questionKey,
  type Adr,
  type Answer,
  type AnswerState,
  type CurrentSeries,
  type CurrentSeriesQuestion,
  type GrillingView,
  type PendingQuestion,
  type SettledDecision,
  type Term,
} from "./grilling/reader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const reportError = (cause: unknown) => toast.error(cause instanceof Error ? cause.message : String(cause));

/** La vue du grilling d'un thread, relue à chaque signal du serveur pour ce thread. */
function useGrillingView(threadId: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [view, setView] = useState<GrillingView | null>(null);
  const refetch = useCallback(() => {
    if (threadId === null) return;
    rpc.call("getView", { threadId }).then(setView, reportError);
  }, [rpc, threadId]);
  useEffect(() => {
    setView(null);
    refetch();
  }, [refetch]);
  useRealtime(VIEW_CHANGED, (payload) => {
    if ((payload as { threadId?: unknown } | null)?.threadId === threadId) refetch();
  });
  return { view, refetch };
}

/** La réponse à `question`, en clair : une réponse envoyée y est telle quelle, un choix y a son étiquette et son texte. */
function answerText({ choices, answerState }: CurrentSeriesQuestion): string {
  if (answerState.kind === "none") return "sans réponse";
  if (answerState.kind === "sent") return answerState.sentAnswer;
  const { unsentAnswer } = answerState;
  switch (unsentAnswer.kind) {
    case "yes":
      return "Oui";
    case "choice":
      return `${unsentAnswer.label} · ${choices.find((choice) => choice.label === unsentAnswer.label)?.text}`;
    case "free":
      return unsentAnswer.text;
  }
}

const unsentAnswerOf = (answerState: AnswerState) => (answerState.kind === "unsent" ? answerState.unsentAnswer : null);

/**
 * L'envoi de la série, que partagent la bannière et l'écran : le message de réponse, tel quel par le composer, puis
 * l'effacement des réponses non envoyées de la série, puis `after` ; `sending` dure jusque-là.
 */
function useSeriesSubmit() {
  const rpc = useRpc<typeof rpcContract>();
  const composer = useComposer();
  const [sending, setSending] = useState(false);
  const sendSeries = async (threadId: string, { seriesId, answerMessage }: CurrentSeries, after?: () => void) => {
    if (answerMessage === null) return;
    setSending(true);
    try {
      await sendText(composer, answerMessage);
      await rpc.call("clearSeries", { threadId, seriesId });
      after?.();
    } catch (cause) {
      reportError(cause);
    } finally {
      setSending(false);
    }
  };
  return { sending, sendSeries };
}

/** Enregistre la réponse non envoyée d'une question, puis `after` avec le numéro de la question qu'ouvre une réponse. */
function useSaveAnswer(after: (next: number) => void) {
  const rpc = useRpc<typeof rpcContract>();
  return (threadId: string, question: CurrentSeriesQuestion, answer: Answer) =>
    rpc
      .call("saveAnswer", { threadId, seriesId: question.seriesId, number: question.number, answer })
      .then(() => after(question.openedByAnswer), reportError);
}

/**
 * La bannière, d'une ligne : l'ouverture dans l'onglet de la question que donne la vue, où l'on répond, et l'envoi de
 * la série, qui porte le compte des questions qui ont une réponse.
 */
function SeriesBanner() {
  const { threadId } = useBbContext();
  const { view } = useGrillingView(threadId ?? null);
  const { sending, sendSeries } = useSeriesSubmit();
  const openQuestion = useOpenQuestion();

  const series = view?.currentSeries ?? null;
  if (threadId == null || series === null) return null;
  const toOpen = series.questions.find((q) => q.number === series.openedFromBanner);

  return (
    // Sur téléphone, un libellé court tient la ligne.
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label="Voir les questions"
        onClick={() => toOpen && openQuestion(toOpen)}
      >
        <span className="md:hidden">Questions</span>
        <span className="hidden md:inline">Voir les questions</span>
      </Button>
      <SendSeriesButton series={series} sending={sending} onSend={() => void sendSeries(threadId, series)} />
    </div>
  );
}

function SeriesNav({
  series,
  current,
  onSelect,
}: {
  series: CurrentSeries;
  current: number;
  onSelect: (number: number) => void;
}) {
  return (
    <nav aria-label="Questions de la série" className="flex flex-col gap-1.5 md:flex-row md:flex-wrap md:items-center">
      {series.questions.map((q) => (
        <button
          key={q.number}
          type="button"
          onClick={() => onSelect(q.number)}
          aria-current={q.number === current ? "true" : undefined}
          aria-label={`${questionKey(q.number)} ${q.title}, ${q.answerState.kind === "none" ? "sans réponse" : "répondue"}`}
          className={cn(
            "truncate rounded-full border px-2.5 py-0.5 text-left text-xs md:max-w-56",
            q.number === current ? "border-primary" : "border-border",
            q.answerState.kind === "none"
              ? q.number === current
                ? "text-foreground"
                : "text-muted-foreground"
              : "bg-primary/10 text-primary",
          )}
        >
          {q.answerState.kind === "none" ? "○" : "✓"} {questionKey(q.number)} {q.title}
        </button>
      ))}
    </nav>
  );
}

/**
 * Le titre et le corps de la question, sa recommandation quand aucune card ne la porte, et sa réponse quand elle est
 * envoyée ou libre : les cards montrent les autres.
 */
function QuestionCard({ question }: { question: CurrentSeriesQuestion }) {
  const { answerState } = question;
  const sent = answerState.kind === "sent";
  // Une fois la réponse envoyée, plus de cards : les choix se lisent dans le corps.
  const body = sent ? question.body : question.bodyBeforeChoices;
  return (
    <section aria-label={questionKey(question.number)} className="flex flex-col gap-2">
      <h3 className="font-semibold">
        {questionKey(question.number)} · {question.title}
      </h3>
      {body !== "" && <Markdown content={body} />}
      {(sent || (question.choices.length > 0 && question.recommendedChoiceLabel === null)) && (
        <Markdown content={`➡️ ${question.recommendation}`} />
      )}
      {(sent || unsentAnswerOf(answerState)?.kind === "free") && (
        <p className="text-muted-foreground">
          Ta réponse : <span className="whitespace-pre-line text-foreground">{answerText(question)}</span>
        </p>
      )}
    </section>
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

/** Une réponse libre. */
function FreeAnswerForm({ question, onAnswer }: { question: CurrentSeriesQuestion; onAnswer: (answer: Answer) => void }) {
  const [freeText, setFreeText] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (freeText.trim() !== "") onAnswer({ kind: "free", text: freeText });
      }}
    >
      <Input
        value={freeText}
        onChange={(event) => setFreeText(event.target.value)}
        placeholder="Une autre réponse…"
        className="min-w-0 flex-1"
        aria-label={`Réponse libre à ${questionKey(question.number)}`}
      />
    </form>
  );
}

/** « Envoyer la série », qui indique combien de questions ont une réponse, et n'est actif qu'une fois toutes répondues. */
function SendSeriesButton({
  series,
  sending,
  onSend,
  className,
}: {
  series: CurrentSeries;
  sending: boolean;
  onSend: () => void;
  className?: string;
}) {
  return (
    <Button type="button" size="sm" className={className} disabled={series.answerMessage === null || sending} onClick={onSend}>
      Envoyer la série ({series.answeredCount}/{series.questions.length})
    </Button>
  );
}

/**
 * L'onglet Grilling : l'écran de la question qu'il cible, tant qu'elle est dans la série en cours ; sinon une section
 * par entrée de `view.tab`, dans son ordre, le lecteur ayant déjà retiré les vides.
 */
function GrillingTab({ threadId }: { threadId: string }) {
  const { view, refetch } = useGrillingView(threadId);
  const targeted = useQuestionTarget();
  const series = view?.currentSeries;
  const question = series?.questions.find(
    (q) => q.seriesId === targeted?.target.seriesId && q.number === targeted.target.number,
  );
  if (targeted && series && question) {
    // La clé remonte l'écran à chaque question : le champ de sa réponse libre repart vide.
    return (
      <QuestionScreen
        key={`${question.seriesId}/${question.number}`}
        threadId={threadId}
        series={series}
        question={question}
        agentWorking={view.agentWorking}
        onAnswered={refetch}
        onBack={targeted.clear}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4 text-sm">
      {view?.tab.map((section) => {
        switch (section.kind) {
          case "settled":
            return <SettledSection key={section.kind} decisions={section.decisions} />;
          case "currentSeries":
            return <CurrentSeriesSection key={section.kind} questions={section.questions} />;
          case "pending":
            return <PendingSection key={section.kind} questions={section.questions} />;
          case "terms":
            return <TermsSection key={section.kind} terms={section.terms} />;
          case "adrs":
            return <AdrsSection key={section.kind} adrs={section.adrs} />;
        }
      })}
    </div>
  );
}

/**
 * L'écran de la question, dans l'onglet : les puces de la série en cours, tout ce que la question porte, de quoi lui
 * répondre tant que sa réponse n'est pas envoyée, et envoyer la série. L'écran suit la cible de l'onglet : une puce ou une
 * réponse la change.
 */
function QuestionScreen({
  threadId,
  series,
  question,
  agentWorking,
  onAnswered,
  onBack,
}: {
  threadId: string;
  series: CurrentSeries;
  question: CurrentSeriesQuestion;
  agentWorking: boolean;
  onAnswered: () => void;
  onBack: () => void;
}) {
  const submitter = useSeriesSubmit();
  const openQuestion = useOpenQuestion();
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  const open = (number: number) => {
    const target = series.questions.find((q) => q.number === number);
    if (target) openQuestion(target);
  };
  const saveAnswer = useSaveAnswer((next) => {
    open(next);
    onAnswered();
  });

  const giveAnswer = (answer: Answer) => void saveAnswer(threadId, question, answer);

  // Une fois la série envoyée, la question n'est plus dans la série en cours : retour aux sections, et au thread quand
  // le panneau le couvre (D9, D10).
  const send = () =>
    submitter.sendSeries(threadId, series, () => {
      closePanelOverThread();
      onBack();
    });

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          ← Retour aux sections
        </Button>
        {/* Le panneau couvre le statut du thread : le bouton le signale, tant que l'agent ou un sous-agent travaille (D2 de #60).
            Sur deux lignes, pour que les deux retours tiennent sur une seule ; l'aria-label garde le nom de la spec. */}
        {overThread &&
          (agentWorking ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closePanelOverThread}
              className="h-auto flex-col gap-0 py-1 leading-tight"
              aria-label="Retour au thread · l'agent travaille"
            >
              <span>Retour au thread</span>
              <span className="flex items-center gap-1 text-[0.625rem] font-normal text-muted-foreground">
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />
                l'agent travaille
              </span>
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={closePanelOverThread}>
              Retour au thread
            </Button>
          ))}
        {/* Sur téléphone, les deux retours tiennent la première ligne, et l'envoi toute la suivante. */}
        <div className={cn("flex justify-end", overThread && "basis-full")}>
          <SendSeriesButton
            series={series}
            sending={submitter.sending}
            onSend={() => void send()}
            className={overThread ? "w-full" : undefined}
          />
        </div>
      </div>
      <SeriesNav series={series} current={question.number} onSelect={open} />
      <QuestionCard question={question} />
      {question.answerState.kind !== "sent" && (
        <>
          <AnswerCards question={question} onAnswer={giveAnswer} />
          <FreeAnswerForm question={question} onAnswer={giveAnswer} />
        </>
      )}
    </div>
  );
}

/** Réglé : chaque décision réglée et sa réponse. */
function SettledSection({ decisions }: { decisions: SettledDecision[] }) {
  return (
    <TabSectionList title="Réglé">
      {decisions.map((decision) => (
        <li key={`${decision.seriesId}/${decision.number}`} className="px-2 py-1">
          <TabEntry number={decision.number} title={decision.title} answer={decision.answer} />
        </li>
      ))}
    </TabSectionList>
  );
}

/** Série en cours : chaque question, avec sa réponse, envoyée ou non, quand elle en a une ; la choisir ouvre son écran (D11). */
function CurrentSeriesSection({ questions }: { questions: CurrentSeriesQuestion[] }) {
  const openQuestion = useOpenQuestion();
  return (
    <TabSectionList title="Série en cours">
      {questions.map((question) => (
        <li key={question.number}>
          <button
            type="button"
            onClick={() => openQuestion(question)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-muted"
          >
            <span className="min-w-0 flex-1">
              <TabEntry
                number={question.number}
                title={question.title}
                answer={answerText(question)}
              />
            </span>
            <span aria-hidden="true" className="text-muted-foreground">
              ›
            </span>
          </button>
        </li>
      ))}
    </TabSectionList>
  );
}

/** En attente : chaque question en attente et ce qu'elle attend (D21). */
function PendingSection({ questions }: { questions: PendingQuestion[] }) {
  return (
    <TabSectionList title="En attente">
      {questions.map((question, index) => (
        <li key={index} className="px-2 py-1">
          <span className="font-medium">{question.title}</span>
          <span className="block text-muted-foreground">attend {question.waitsFor}</span>
        </li>
      ))}
    </TabSectionList>
  );
}

/** Termes : chaque terme avec sa définition, réglé ou en discussion (D21). */
function TermsSection({ terms }: { terms: Term[] }) {
  return (
    <TabSectionList title="Termes">
      {terms.map((term, index) => (
        <li key={index} className="px-2 py-1">
          <span className="font-medium">{term.name}</span>{" "}
          <span className="text-xs text-muted-foreground">{term.status === "agreed" ? "réglé" : "en discussion"}</span>
          <span className="block">{term.definition}</span>
          {term.avoid.length === 0 ? null : (
            <span className="block text-muted-foreground">À éviter : {term.avoid.join(", ")}</span>
          )}
        </li>
      ))}
    </TabSectionList>
  );
}

/** ADR : chaque ADR proposée (D21). */
function AdrsSection({ adrs }: { adrs: Adr[] }) {
  return (
    <TabSectionList title="ADR">
      {adrs.map((adr, index) => (
        <li key={index} className="px-2 py-1">
          <span className="font-medium">{adr.title}</span>
          <span className="block text-muted-foreground">{adr.summary}</span>
        </li>
      ))}
    </TabSectionList>
  );
}

function TabSectionList({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <h3 className="font-semibold">{title}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

function TabEntry({ number, title, answer }: { number: number; title: string; answer: string }) {
  return (
    <>
      <span className="font-medium">
        {questionKey(number)} · {title}
      </span>
      <span className="block whitespace-pre-line text-muted-foreground">{answer}</span>
    </>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "grilling-series",
    scopes: ["thread"],
    banners: [{ id: "current-series", chrome: "card", component: SeriesBanner }],
  });
  app.slots.experimental_tab({
    ...grillingTab,
    title: "Grilling",
    icon: "ListTodo",
    component: GrillingTab,
    // shortcut: l'onglet et sa visibilité relisent chacun la vue ; à partager si le coût d'une lecture se fait sentir.
    useVisible: ({ threadId }) => (useGrillingView(threadId).view?.series.length ?? 0) > 0,
  });
});
