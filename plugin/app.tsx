// L'app du plugin Grilling : la série en cours, en bannière compacte au-dessus du composer, et l'onglet Grilling du panneau
// du thread, où s'ouvre l'écran de la question.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { useCallback, useEffect, useState } from "react";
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

/** La prochaine question sans réponse après `after`, ou `after` elle-même quand il n'y en a plus. */
const nextOpen = (series: CurrentSeries, after: number) =>
  series.questions.find((q) => q.number > after && q.unsentAnswer === null)?.number ?? after;

// L'envoi est possible dès qu'une question a une réponse : la bannière et son bandeau tiennent la même règle.
const canSend = (series: CurrentSeries) => series.answeredCount > 0;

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
 * La bannière compacte : les puces, le titre et la recommandation de la question choisie, de quoi y répondre et envoyer
 * la série. Le corps et la discussion sont dans l'écran de la question, que son bouton ouvre dans l'onglet.
 * Réduite, elle n'est plus qu'un bandeau, qui envoie la série et la rouvre.
 */
function SeriesBanner() {
  const { threadId } = useBbContext();
  const { rpc, view, refetch } = useGrillingView(threadId ?? null);
  const { sending, submit } = useSubmit();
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

  const answer = async (value: Answer) => {
    try {
      await rpc.call("saveAnswer", { threadId, seriesId: question.seriesId, number: question.number, answer: value });
      setSelected(nextOpen(series, question.number));
      refetch();
    } catch (cause) {
      reportError(cause);
    }
  };

  const send = () => submit(series.answerMessage, () => rpc.call("clearSeries", { threadId, seriesIds: series.seriesIds }));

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
        onAnswer={(value) => void answer(value)}
        onOpen={() => openQuestion(question)}
      />
      <SendBar series={series} sending={sending} onSend={() => void send()} />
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
      <Button type="button" size="sm" disabled={!canSend(series) || sending} onClick={onSend}>
        Envoyer la série ({series.answeredCount}/{series.questions.length})
      </Button>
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
            q.number === current ? "border-primary text-foreground" : "border-border text-muted-foreground",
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
      <blockquote className="border-l-2 border-primary pl-3">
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

/** « Oui » ou une réponse libre, et le bouton qui ouvre l'écran de la question dans l'onglet. */
function AnswerForm({
  question,
  onAnswer,
  onOpen,
}: {
  question: CurrentSeriesQuestion;
  onAnswer: (answer: Answer) => void;
  onOpen: () => void;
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
      <Button type="button" variant="ghost" className="max-md:basis-full" onClick={onOpen}>
        Voir la question
      </Button>
    </form>
  );
}

function SendBar({ series, sending, onSend }: { series: CurrentSeries; sending: boolean; onSend: () => void }) {
  const total = series.questions.length;
  return (
    <div className="flex flex-col gap-0.5 md:flex-row md:items-center md:gap-3">
      <Button type="button" disabled={!canSend(series) || sending} onClick={onSend}>
        Envoyer la série ({series.answeredCount}/{total})
      </Button>
      <span className="text-[11px] leading-tight text-muted-foreground md:text-xs md:leading-normal">
        {series.answeredCount === total ? "toutes répondues" : "les questions sans réponse partent « en suspens »"}
      </span>
    </div>
  );
}

/**
 * L'onglet Grilling : l'écran de la question qu'il cible, tant qu'elle est dans la série en cours ; sinon une section par
 * entrée de `view.tab`, dans son ordre, le lecteur ayant déjà retiré les vides.
 */
function GrillingTab({ threadId }: { threadId: string }) {
  const { view } = useGrillingView(threadId);
  const targeted = useQuestionTarget();
  const question = targeted
    ? view?.currentSeries?.questions.find(
        (q) => q.seriesId === targeted.target.seriesId && q.number === targeted.target.number,
      )
    : undefined;
  if (targeted && question) {
    return <QuestionScreen key={`${question.seriesId}/${question.number}`} question={question} onBack={targeted.clear} />;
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
 * L'écran de la question, dans l'onglet : tout ce qu'elle porte et sa discussion. On n'y répond pas : on répond depuis
 * la bannière seulement.
 */
function QuestionScreen({ question, onBack }: { question: CurrentSeriesQuestion; onBack: () => void }) {
  const submitter = useSubmit();
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  // Discuter laisse le panneau ouvert, sur téléphone aussi : la réponse de l'agent arrive dans la discussion.
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          ← Retour aux sections
        </Button>
        {overThread && (
          <Button type="button" variant="ghost" size="sm" onClick={closePanelOverThread}>
            Retour au thread
          </Button>
        )}
      </div>
      <QuestionCard question={question} withBody />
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
  return (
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
      className="flex items-center gap-2 px-2 py-1"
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
