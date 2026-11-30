// L'app du plugin Grilling : la série en cours, en bannière au-dessus du composer.
// Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Markdown, definePluginApp, useBbContext, useComposer, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { VIEW_CHANGED } from "./channel";
import { sendText } from "./composer";
import type { rpcContract } from "./server";
import { questionKey, type Answer, type CurrentSeries, type CurrentSeriesQuestion, type GrillingView } from "./grilling/reader";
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
      <AnswerForm key={shownKey} question={question} onAnswer={(value) => void answer(value)} />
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

/** « Oui » ou une réponse libre ; le texte libre repart vide à chaque question (la clé du parent le remonte). */
function AnswerForm({ question, onAnswer }: { question: CurrentSeriesQuestion; onAnswer: (answer: Answer) => void }) {
  const [freeText, setFreeText] = useState("");
  return (
    <form
      className="flex items-center gap-2"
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
        aria-label={`Réponse libre à ${questionKey(question.number)}`}
      />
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

export default definePluginApp((app) => {
  app.composer.customize({
    id: "grilling-series",
    scopes: ["thread"],
    banners: [{ id: "current-series", chrome: "card", component: SeriesBanner }],
  });
});
