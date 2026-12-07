// L'app du plugin Grilling : la série en cours, en bannière compacte au-dessus du composer, et l'onglet Grilling du panneau
// du thread, où s'ouvre l'écran de la question.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Markdown,
  definePluginApp,
  experimental_Icon as Icon,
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
import { useVisibleMaxHeight } from "./visible-height";
import type { rpcContract } from "./server";
import {
  discussionMessage,
  questionKey,
  revisitMessage,
  type Adr,
  type Answer,
  type CurrentSeries,
  type CurrentSeriesQuestion,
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
  return { rpc, view, refetch };
}

const answerText = (answer: Answer) => (answer.kind === "yes" ? "Oui" : answer.text);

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
 * La bannière compacte : les puces, le titre et la recommandation de la question choisie, de quoi y répondre et envoyer
 * la série. Le corps et la discussion sont dans l'écran de la question, que son bouton ouvre dans l'onglet.
 * Réduite, elle n'est plus qu'un bandeau, qui envoie la série et la rouvre.
 */
function SeriesBanner() {
  const { threadId } = useBbContext();
  const { rpc, view, refetch } = useGrillingView(threadId ?? null);
  const { sending, sendSeries } = useSeriesSubmit();
  const saveAnswer = useSaveAnswer((next) => {
    setSelected(next);
    refetch();
  });
  const openQuestion = useOpenQuestion();
  const [selected, setSelected] = useState<number | null>(null);

  const series = view?.currentSeries ?? null;
  const question = series?.questions.find((q) => q.number === selected) ?? series?.questions[0] ?? null;

  // Chaque changement de question, par une réponse ou une puce, ramène la bannière en haut : sinon, elle garde le
  // défilement de la question précédente.
  const [banner, setBanner] = useState<HTMLDivElement | null>(null);
  const shownKey = question && `${question.seriesId}/${question.number}`;
  useEffect(() => {
    banner?.scrollTo({ top: 0 });
  }, [banner, shownKey]);
  const maxHeight = useVisibleMaxHeight(banner);

  if (threadId == null || series === null || question === null) return null;

  const send = () => sendSeries(threadId, series);

  // Réduite jusqu'à la dernière série que l'humain a vue : une série qui rejoint la série en cours la rouvre.
  const setCollapsed = (lastSeriesId: string | null) =>
    void rpc.call("setBannerCollapsed", { threadId, lastSeriesId }).then(refetch, reportError);

  if (series.collapsed) {
    return (
      <CollapsedBanner
        series={series}
        sending={sending}
        onSend={() => void send()}
        onReopen={() => setCollapsed(null)}
      />
    );
  }

  return (
    // Bornée par la hauteur réellement visible, au-dessus du clavier et en paysage, la bannière défile en entier : sur
    // téléphone, on remonte toujours jusqu'à ses puces.
    <div
      ref={setBanner}
      className="flex flex-col gap-3 overflow-y-auto overscroll-contain p-3 text-sm"
      style={{ maxHeight }}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <SeriesNav series={series} current={question.number} onSelect={setSelected} />
        </div>
        {/* Sur téléphone, un chevron seul, pour laisser leur largeur aux puces. */}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Réduire"
          className="size-6 shrink-0 px-0 md:h-8 md:w-auto md:px-3"
          onClick={() => setCollapsed(series.seriesIds.at(-1) ?? null)}
        >
          <Icon name="ChevronDown" aria-hidden className="md:hidden" />
          <span className="hidden md:inline">Réduire</span>
        </Button>
      </div>
      <QuestionCard question={question} />
      {/* La clé remonte le formulaire à chaque question : son texte libre repart vide. */}
      <AnswerForm
        key={shownKey}
        question={question}
        onAnswer={(value) => void saveAnswer(threadId, question, value)}
        onOpen={() => openQuestion(question)}
      />
      <SendSeriesButton series={series} sending={sending} onSend={() => void send()} />
    </div>
  );
}

/** Le bandeau de la bannière réduite : l'envoi de la série, qui porte combien de questions ont une réponse, et sa réouverture. */
function CollapsedBanner({
  series,
  sending,
  onSend,
  onReopen,
}: {
  series: CurrentSeries;
  sending: boolean;
  onSend: () => void;
  onReopen: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <SendSeriesButton series={series} sending={sending} onSend={onSend} size="sm" />
      <Button type="button" size="sm" variant="ghost" onClick={onReopen}>
        Rouvrir
      </Button>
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

/** Le titre, la recommandation et la réponse non envoyée de la question ; son corps aussi avec `withBody`. */
function QuestionCard({ question, withBody = false }: { question: CurrentSeriesQuestion; withBody?: boolean }) {
  return (
    <section aria-label={questionKey(question.number)} className="flex flex-col gap-2">
      <h3 className="font-semibold">
        {questionKey(question.number)} · {question.title}
      </h3>
      {withBody && <Markdown content={question.body} />}
      <blockquote className="rounded-r-md border-l-2 border-primary bg-primary/10 py-1.5 pr-2 pl-3">
        <Markdown content={`➡️ ${question.recommendation}`} />
      </blockquote>
      {question.unsentAnswer === null ? null : (
        <p className="text-muted-foreground">
          Ta réponse : <span className="text-foreground">{answerText(question.unsentAnswer)}</span>
        </p>
      )}
    </section>
  );
}

/**
 * La discussion de la question, dans l'ordre : les messages de discussion de l'humain et les réponses de l'agent, puis
 * « L'agent répond… » tant que l'agent n'a pas répondu au dernier (D7).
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
        question.discussion.map((message) => (
          <div key={message.id} className={message.author === "human" ? "text-muted-foreground" : undefined}>
            <span className="text-xs font-medium">{message.author === "human" ? "Toi" : "Agent"}</span>
            <Markdown content={message.text} />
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

/** « Oui » ou une réponse libre, et, avec `onOpen`, le bouton qui ouvre l'écran de la question dans l'onglet. */
function AnswerForm({
  question,
  onAnswer,
  onOpen,
}: {
  question: CurrentSeriesQuestion;
  onAnswer: (answer: Answer) => void;
  onOpen?: () => void;
}) {
  const [freeText, setFreeText] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (freeText.trim() !== "") onAnswer({ kind: "free", text: freeText });
      }}
    >
      <Button
        type="button"
        variant={question.unsentAnswer?.kind === "yes" ? "default" : "outline"}
        onClick={() => onAnswer({ kind: "yes" })}
      >
        Oui
      </Button>
      <Input
        value={freeText}
        onChange={(event) => setFreeText(event.target.value)}
        placeholder="Une autre réponse…"
        className="min-w-0 flex-1"
        aria-label={`Réponse libre à ${questionKey(question.number)}`}
      />
      {/* Sur téléphone, sur sa propre ligne : à côté, il écraserait le champ de réponse libre. */}
      {onOpen && (
        <Button type="button" variant="ghost" className="max-md:basis-full" onClick={onOpen}>
          Voir la question
        </Button>
      )}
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
 * L'onglet Grilling : l'écran de la question qu'il cible, tant qu'elle est dans la série en cours ; sinon une section par
 * entrée de `view.tab`, dans son ordre, le lecteur ayant déjà retiré les vides.
 */
function GrillingTab({ threadId }: { threadId: string }) {
  const { view, refetch } = useGrillingView(threadId);
  const targeted = useQuestionTarget();
  const series = view?.currentSeries;
  const question = targeted
    ? series?.questions.find((q) => q.seriesId === targeted.target.seriesId && q.number === targeted.target.number)
    : undefined;
  if (targeted && series && question) {
    // La clé remonte l'écran à chaque question : sa réponse libre et ses champs repartent vides.
    return (
      <QuestionScreen
        key={`${question.seriesId}/${question.number}`}
        threadId={threadId}
        series={series}
        question={question}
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
  onAnswered,
  onBack,
}: {
  threadId: string;
  series: CurrentSeries;
  question: CurrentSeriesQuestion;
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
        {overThread && (
          <Button type="button" variant="ghost" size="sm" onClick={closePanelOverThread}>
            Retour au thread
          </Button>
        )}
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
      <QuestionCard question={question} withBody />
      <AnswerForm question={question} onAnswer={(value) => void saveAnswer(threadId, question, value)} />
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
                answer={question.unsentAnswer === null ? "sans réponse" : answerText(question.unsentAnswer)}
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
