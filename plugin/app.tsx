// L'app du plugin Grilling : la série en cours, en bannière au-dessus du composer, et l'onglet Grilling du panneau du thread.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Markdown,
  definePluginApp,
  experimental_useAppPanel,
  useBbContext,
  useComposer,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";
import { sendText } from "./composer";
import type { rpcContract } from "./server";
import {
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

function SeriesBanner() {
  const { threadId } = useBbContext();
  const { rpc, view, refetch } = useGrillingView(threadId ?? null);
  const composer = useComposer();
  const [selected, setSelected] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  // La question dont « Discuter » vient de pré-remplir le composer, jusqu'au prochain envoi.
  const [discussing, setDiscussing] = useState<number | null>(null);
  useEffect(() => composer.onSubmitted(() => setDiscussing(null)), [composer]);

  const series = view?.currentSeries ?? null;
  const question = series?.questions.find((q) => q.number === selected) ?? series?.questions[0] ?? null;

  // Chaque changement de question, par une réponse ou une puce, ramène la carte en haut : sur mobile, elle restait défilée.
  const card = useRef<HTMLDivElement>(null);
  const shownKey = question && `${question.seriesId}/${question.number}`;
  useEffect(() => {
    card.current?.scrollTo({ top: 0 });
  }, [shownKey]);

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

  /** Envoie `text` tel quel par le composer, puis `after` une fois le message parti. */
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
  const send = () => submit(series.answerMessage, () => rpc.call("clearSeries", { threadId, seriesIds: series.seriesIds }));

  return (
    // Toute la carte défile, actions comprises : sur mobile, elle ne dépasse pas l'écran.
    <div ref={card} className="flex max-h-[min(60dvh,32rem)] flex-col gap-3 overflow-y-auto overscroll-contain p-3 text-sm">
      <SeriesNav series={series} current={question.number} onSelect={setSelected} />
      <QuestionCard question={question} />
      {/* Une seule clé pour tout ce qui tient à la question : deux frères de même clé laisseraient l'ancien à l'écran. */}
      <Fragment key={shownKey}>
        <Discussion question={question} />
        <SuggestedSubQuestions
          question={question}
          disabled={sending}
          onChoose={(suggested) => void submit(suggested.message)}
        />
        <AnswerForm
          question={question}
          onAnswer={(value) => void answer(value)}
          discussing={discussing === question.number}
          onDiscuss={() => {
            composer.replace({ text: question.discussionPrefix, mentions: [] });
            composer.focus();
            setDiscussing(question.number);
          }}
        />
      </Fragment>
      <SendBar series={series} sending={sending} onSend={() => void send()} />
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

function QuestionCard({ question }: { question: CurrentSeriesQuestion }) {
  return (
    <section aria-label={questionKey(question.number)} className="flex flex-col gap-2">
      <h3 className="font-semibold">
        {questionKey(question.number)} · {question.title}
      </h3>
      <Markdown content={question.body} />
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
 * La discussion de la question, dans l'ordre : les messages de discussion de l'humain et les réponses de l'agent.
 * Sans défilement propre : elle reste dans le contenu de la carte, qui défile en entier, boutons compris.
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
 * « Oui » ou une réponse libre, puis « Discuter » ; le texte libre repart vide à chaque question (la clé du parent
 * le remonte).
 */
function AnswerForm({
  question,
  onAnswer,
  discussing,
  onDiscuss,
}: {
  question: CurrentSeriesQuestion;
  onAnswer: (answer: Answer) => void;
  discussing: boolean;
  onDiscuss: () => void;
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
      {/* Sur mobile, le composer peut ne pas prendre le focus : le bouton dit où écrire. */}
      <Button type="button" variant="ghost" className="max-md:basis-full" onClick={onDiscuss}>
        {discussing ? (
          <>
            <span className="md:hidden">↓ Écris ta question dans le composer</span>
            <span className="max-md:hidden">Discuter</span>
          </>
        ) : (
          "Discuter"
        )}
      </Button>
    </form>
  );
}

function SendBar({ series, sending, onSend }: { series: CurrentSeries; sending: boolean; onSend: () => void }) {
  const total = series.questions.length;
  return (
    <div className="flex flex-col gap-0.5 md:flex-row md:items-center md:gap-3">
      <Button type="button" disabled={series.answeredCount === 0 || sending} onClick={onSend}>
        Envoyer la série ({series.answeredCount}/{total})
      </Button>
      <span className="text-[11px] leading-tight text-muted-foreground md:text-xs md:leading-normal">
        {series.answeredCount === total ? "toutes répondues" : "les questions sans réponse partent « en suspens »"}
      </span>
    </div>
  );
}

/** L'onglet Grilling : une section par entrée de `view.tab`, dans son ordre ; le lecteur a déjà retiré les vides. */
function GrillingTab({ threadId }: { threadId: string }) {
  const { view } = useGrillingView(threadId);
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
 * Le champ d'un retour sur la décision `number` : son envoi passe par le composer, qui garde le brouillon de l'humain,
 * puis, quand le panneau couvre le thread, le ferme pour lire la réponse dans le chat (D10).
 */
function RevisitForm({ number, onSent }: { number: number; onSent: () => void }) {
  const composer = useComposer();
  const panel = experimental_useAppPanel();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return;
    setSending(true);
    try {
      await sendText(composer, revisitMessage(number, text));
      onSent();
      // Sous ce seuil (celui de max-md), le panneau couvre le thread.
      if (window.matchMedia("(width < 48rem)").matches) panel.close();
    } catch (cause) {
      reportError(cause);
    } finally {
      setSending(false);
    }
  };
  return (
    <form className="flex items-center gap-2 px-2 py-1" onSubmit={(event) => void submit(event)}>
      <Input
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Ta nouvelle réponse…"
        className="min-w-0 flex-1"
        aria-label={`Retour sur ${questionKey(number)}`}
      />
      <Button type="submit" size="sm" disabled={sending || text.trim() === ""}>
        Envoyer
      </Button>
    </form>
  );
}

/** Série en cours : les questions qui ont une réponse pas encore envoyée, avec cette réponse (D20). */
function CurrentSeriesSection({ questions }: { questions: CurrentSeriesQuestion[] }) {
  return (
    <TabSectionList title="Série en cours">
      {questions.map((question) => (
        <li key={question.number} className="px-2 py-1">
          <TabEntry
            number={question.number}
            title={question.title}
            answer={question.unsentAnswer === null ? "" : answerText(question.unsentAnswer)}
          />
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
    context: { kind: "thread" },
    availability: "fixed",
    id: "grilling",
    title: "Grilling",
    icon: "ListTodo",
    component: GrillingTab,
    // shortcut: l'onglet et sa visibilité relisent chacun la vue ; à partager si le coût d'une lecture se fait sentir.
    useVisible: ({ threadId }) => (useGrillingView(threadId).view?.series.length ?? 0) > 0,
  });
});
