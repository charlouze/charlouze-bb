// L'app du plugin Grilling : la série en cours, en bannière d'une ligne au-dessus du composer, et l'onglet Grilling du panneau
// du thread, où s'ouvre l'écran de la question.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer. Elle ne fait
// que les mettre en forme, jusqu'au diff des deux versions d'une question reposée.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { createTwoFilesPatch } from "diff";
import {
  Markdown,
  definePluginApp,
  experimental_Diff as Diff,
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
  discussionMessage,
  questionFor,
  questionKey,
  revisitMessage,
  type Adr,
  type Answer,
  type CurrentSeries,
  type CurrentSeriesQuestion,
  type DiscussionEntry,
  type GrillingView,
  type PendingQuestion,
  type SettledDecision,
  type SuggestedSubQuestion,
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

/** Une réponse à `question`, en clair : un choix y a son étiquette et son texte. */
function answerText(question: CurrentSeriesQuestion, answer: Answer): string {
  switch (answer.kind) {
    case "yes":
      return "Oui";
    case "choice":
      return `${answer.label} · ${question.choices.find((choice) => choice.label === answer.label)?.text}`;
    case "free":
      return answer.text;
  }
}

/** Envoie `text` tel quel par le composer, puis `after` une fois le message parti ; `sending` dure jusque-là. */
function useSubmit() {
  const composer = useComposer();
  const [sending, setSending] = useState(false);
  const submit = async (text: string, after?: () => Promise<unknown>) => {
    setSending(true);
    try {
      await sendText(composer, text);
      await after?.();
    } catch (cause) {
      reportError(cause);
    } finally {
      setSending(false);
    }
  };
  return { sending, submit };
}

/**
 * L'envoi de la série, que partagent la bannière et l'écran : le message de réponse, puis l'effacement des réponses non
 * envoyées de la série en cours, puis `after`. Les autres envois passent par le même `submit` : un seul à la fois.
 */
function useSeriesSubmit() {
  const rpc = useRpc<typeof rpcContract>();
  const submitter = useSubmit();
  const sendSeries = (threadId: string, series: CurrentSeries, after?: () => void) =>
    submitter.submit(series.answerMessage, async () => {
      await rpc.call("clearSeries", { threadId, seriesIds: series.seriesIds });
      after?.();
    });
  return { ...submitter, sendSeries };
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
    // Sur téléphone, un libellé court tient la ligne ; la confirmation d'envoi, plus longue, passe à la ligne.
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
      <SendSeriesButton series={series} sending={sending} onSend={() => void sendSeries(threadId, series)} size="sm" />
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
          aria-label={`${questionKey(q.number)} ${q.title}, ${q.unsentAnswer === null ? "sans réponse" : "répondue"}`}
          className={cn(
            "truncate rounded-full border px-2.5 py-0.5 text-left text-xs md:max-w-56",
            q.number === current ? "border-primary" : "border-border",
            q.unsentAnswer === null
              ? q.number === current
                ? "text-foreground"
                : "text-muted-foreground"
              : "bg-primary/10 text-primary",
          )}
        >
          {q.unsentAnswer === null ? "○" : "✓"} {questionKey(q.number)} {q.title}
        </button>
      ))}
    </nav>
  );
}

/** L'encadré de la recommandation d'une question reposée, ou de son diff. */
function RecommendationBox({ children }: { children: ReactNode }) {
  return (
    <blockquote className="rounded-r-md border-l-2 border-primary bg-primary/10 py-1.5 pr-2 pl-3">{children}</blockquote>
  );
}

/**
 * Un champ d'une question reposée : tel quel s'il n'a pas changé, sinon son diff avec la version remplacée, entier, rendu
 * par le visualiseur de diff de bb, qui surligne les mots changés dans les lignes.
 */
function FieldDiff({
  name,
  before,
  after,
  render,
}: {
  name: string;
  before: string;
  after: string;
  render: (text: string) => ReactNode;
}) {
  if (before === after) return render(after);
  // Le chemin ne désigne aucun fichier : il nomme le champ et donne au visualiseur sa langue, le Markdown.
  const path = `${name}.md`;
  // Le saut de ligne final évite « \ No newline at end of file » ; un contexte infini garde le champ entier.
  const patch = createTwoFilesPatch(path, path, `${before}\n`, `${after}\n`, "", "", { context: Infinity });
  return <Diff patch={patch} path={path} overflow="wrap" showLineNumbers={false} />;
}

/**
 * Le titre et le corps de la question, sa recommandation quand aucune card ne la porte, et sa réponse non envoyée quand
 * elle est libre : les cards montrent les autres.
 */
function QuestionCard({ question }: { question: CurrentSeriesQuestion }) {
  return (
    <section aria-label={questionKey(question.number)} className="flex flex-col gap-2">
      <h3 className="font-semibold">
        {questionKey(question.number)} · {question.title}
      </h3>
      {question.bodyBeforeChoices !== "" && <Markdown content={question.bodyBeforeChoices} />}
      {question.choices.length > 0 && question.recommendedChoiceLabel === null && (
        <Markdown content={`➡️ ${question.recommendation}`} />
      )}
      {question.unsentAnswer?.kind === "free" && (
        <p className="text-muted-foreground">
          Ta réponse : <span className="text-foreground">{question.unsentAnswer.text}</span>
        </p>
      )}
    </section>
  );
}

/** Une série qui repose la question discutée : son texte autour, et le diff de chaque champ changé. */
function AskingAgainEntry({ entry }: { entry: Extract<DiscussionEntry, { kind: "askingAgain" }> }) {
  const { replaced, askedAgain } = entry;
  return (
    <>
      {entry.textBefore !== "" && <Markdown content={entry.textBefore} />}
      <div className="my-2 flex flex-col gap-2 rounded-md border border-border p-2">
        <span className="text-xs font-medium text-muted-foreground">{questionKey(entry.number)} reposée</span>
        <FieldDiff
          name="titre"
          before={replaced.title}
          after={askedAgain.title}
          render={(title) => <h4 className="font-semibold">{title}</h4>}
        />
        <FieldDiff name="corps" before={replaced.body} after={askedAgain.body} render={(body) => <Markdown content={body} />} />
        <RecommendationBox>
          <FieldDiff
            name="recommandation"
            before={replaced.recommendation}
            after={askedAgain.recommendation}
            render={(recommendation) => <Markdown content={`➡️ ${recommendation}`} />}
          />
        </RecommendationBox>
      </div>
      {entry.textAfter !== "" && <Markdown content={entry.textAfter} />}
    </>
  );
}

/**
 * La discussion de la question, dans l'ordre : les messages de discussion de l'humain et les réponses de l'agent, puis
 * « L'agent répond… » tant que l'agent n'a pas répondu au dernier (D7). Chaque entrée porte son auteur : un message, ou
 * une série de l'agent qui repose la question, montrée avec son texte autour et le diff de chaque champ changé.
 */
function Discussion({ question }: { question: CurrentSeriesQuestion }) {
  const [open, setOpen] = useState(true);
  if (question.discussion.length === 0) return null;
  return (
    <section aria-label={`Discussion de ${questionKey(question.number)}`} className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="shrink-0 py-1 hover:text-foreground"
        >
          {open ? "Masquer la discussion" : `Afficher la discussion (${question.discussion.length})`}
        </button>
        <span className="h-px flex-1 bg-border" />
      </div>
      {open &&
        question.discussion.map((entry) => (
          <div key={entry.id} className={entry.author === "human" ? "text-muted-foreground" : undefined}>
            <span className="text-xs font-medium">{entry.author === "human" ? "Toi" : "Agent"}</span>
            {entry.kind === "message" ? <Markdown content={entry.text} /> : <AskingAgainEntry entry={entry} />}
          </div>
        ))}
      {question.agentReplying && (
        <p role="status" className="animate-pulse text-xs text-muted-foreground">
          L'agent répond…
        </p>
      )}
    </section>
  );
}

/** Les sous-questions suggérées : en choisir une envoie le message de discussion que donne la vue (D17). */
function SuggestedSubQuestions({
  question,
  disabled,
  onChoose,
}: {
  question: CurrentSeriesQuestion;
  disabled: boolean;
  onChoose: (suggested: SuggestedSubQuestion) => void;
}) {
  if (question.suggestedSubQuestions.length === 0) return null;
  return (
    <ul aria-label={`Sous-questions suggérées pour ${questionKey(question.number)}`} className="flex flex-wrap gap-1.5">
      {question.suggestedSubQuestions.map((suggested) => (
        <li key={suggested.text}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onChoose(suggested)}
            className="h-auto whitespace-normal py-1 text-left"
          >
            {suggested.text}
          </Button>
        </li>
      ))}
    </ul>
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
  const { choices, recommendedChoiceLabel, recommendationReason, unsentAnswer } = question;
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

/**
 * « Envoyer la série », qui indique combien de questions ont une réponse. Quand certaines n'en ont pas, il demande
 * d'abord confirmation à sa place : elles partiront « en suspens ».
 */
function SendSeriesButton({
  series,
  sending,
  onSend,
  size,
  className,
}: {
  series: CurrentSeries;
  sending: boolean;
  onSend: () => void;
  size?: "sm";
  className?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const unanswered = series.questions.length - series.answeredCount;
  if (confirming)
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">
          {unanswered === 1 ? "1 question partira" : `${unanswered} questions partiront`} « en suspens ».
        </span>
        <Button
          type="button"
          size={size}
          disabled={sending}
          onClick={() => {
            setConfirming(false);
            onSend();
          }}
        >
          Envoyer quand même
        </Button>
        <Button type="button" size={size} variant="ghost" onClick={() => setConfirming(false)}>
          Annuler
        </Button>
      </div>
    );
  return (
    <Button
      type="button"
      size={size}
      className={className}
      disabled={!series.canSend || sending}
      onClick={() => (unanswered === 0 ? onSend() : setConfirming(true))}
    >
      Envoyer la série ({series.answeredCount}/{series.questions.length})
    </Button>
  );
}

/**
 * L'onglet Grilling : l'écran de la question qu'il cible, ou de celle qui la remplace, tant qu'elle est dans la série en
 * cours ; sinon une section par entrée de `view.tab`, dans son ordre, le lecteur ayant déjà retiré les vides.
 */
function GrillingTab({ threadId }: { threadId: string }) {
  const { view, refetch } = useGrillingView(threadId);
  const targeted = useQuestionTarget();
  const series = view?.currentSeries;
  // Une question reposée remplace celle que l'écran montrait : l'écran la suit.
  const question = targeted && series ? questionFor(series, targeted.target) : undefined;
  if (targeted && series && question) {
    // La clé remonte l'écran à chaque question : sa réponse libre et ses champs repartent vides.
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
 * répondre et envoyer la série, et sa discussion. L'écran suit la cible de l'onglet : une puce ou une réponse la change.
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
  const top = useRef<HTMLDivElement>(null);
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

  // Discuter laisse le panneau ouvert, sur téléphone aussi : la réponse de l'agent arrive dans la discussion.
  return (
    <div ref={top} className="flex flex-col gap-3 text-sm">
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
            size="sm"
            className={overThread ? "w-full" : undefined}
          />
        </div>
      </div>
      <SeriesNav series={series} current={question.number} onSelect={open} />
      <QuestionCard question={question} />
      <AnswerCards question={question} onAnswer={giveAnswer} />
      <FreeAnswerForm question={question} onAnswer={giveAnswer} />
      <Discussion question={question} />
      <SuggestedSubQuestions
        question={question}
        disabled={submitter.sending}
        onChoose={(suggested) => void submitter.submit(suggested.message)}
      />
      <MessageForm
        submitter={submitter}
        label={`Discuter de ${questionKey(question.number)}`}
        placeholder="Discuter de la question…"
        compose={(text) => discussionMessage(question.number, text)}
      />
      {/* Une longue discussion éloigne la question et sa réponse : ce bouton y ramène. */}
      {question.discussion.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-center"
          onClick={() => top.current?.scrollIntoView({ block: "start", behavior: "smooth" })}
        >
          ↑ Remonter à la question
        </Button>
      )}
    </div>
  );
}

/** Réglé : choisir une décision ouvre sous elle le champ d'un retour sur cette décision (D10). */
function SettledSection({ decisions }: { decisions: SettledDecision[] }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <TabSectionList title="Réglé">
      {decisions.map((decision) => {
        const key = `${decision.seriesId}/${decision.number}`;
        return (
          <li key={key}>
            <button
              type="button"
              onClick={() => setOpenKey(openKey === key ? null : key)}
              aria-expanded={openKey === key}
              title={`Revenir sur ${questionKey(decision.number)}`}
              className="w-full rounded-md px-2 py-1 text-left hover:bg-muted"
            >
              <TabEntry number={decision.number} title={decision.title} answer={decision.answer} />
            </button>
            {openKey === key && <RevisitForm number={decision.number} onSent={() => setOpenKey(null)} />}
          </li>
        );
      })}
    </TabSectionList>
  );
}

/**
 * Le champ d'un retour sur la décision `number` : une fois le message parti, quand le panneau couvre le thread, il le
 * ferme pour lire la réponse dans le chat (D10).
 */
function RevisitForm({ number, onSent }: { number: number; onSent: () => void }) {
  const closePanelOverThread = useClosePanelOverThread();
  // Le retrait aligne le champ sur le texte de la décision, dans la liste de Réglé.
  return (
    <div className="px-2 py-1">
      <MessageForm
        autoFocus
        label={`Retour sur ${questionKey(number)}`}
        placeholder="Ta nouvelle réponse…"
        compose={(text) => revisitMessage(number, text)}
        onSent={() => {
          onSent();
          closePanelOverThread();
        }}
      />
    </div>
  );
}

/**
 * Un champ dont l'envoi part comme un message ordinaire du thread, composé par la vue : il passe par le composer, qui
 * garde le brouillon de l'humain, puis se vide.
 */
function MessageForm({
  label,
  placeholder,
  compose,
  onSent,
  autoFocus = false,
  submitter,
}: {
  label: string;
  placeholder: string;
  compose: (text: string) => string;
  onSent?: () => void;
  autoFocus?: boolean;
  /** L'envoi partagé avec les autres envois de l'écran : deux envois à la fois se rendraient l'un l'autre comme brouillon. */
  submitter?: ReturnType<typeof useSubmit>;
}) {
  const own = useSubmit();
  const { sending, submit } = submitter ?? own;
  const [text, setText] = useState("");
  const empty = text.trim() === "";
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (empty) return;
        void submit(compose(text), async () => {
          setText("");
          onSent?.();
        });
      }}
    >
      <Input
        autoFocus={autoFocus}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1"
        aria-label={label}
      />
      <Button type="submit" size="sm" disabled={sending || empty}>
        Envoyer
      </Button>
    </form>
  );
}

/** Série en cours : chaque question, avec sa réponse non envoyée quand elle en a une ; la choisir ouvre son écran (D11). */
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
                answer={question.unsentAnswer === null ? "sans réponse" : answerText(question, question.unsentAnswer)}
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
