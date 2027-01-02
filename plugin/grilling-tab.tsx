// L'onglet Grilling : le suivi par vues, en lecture seule, et, quand le panneau couvre le thread, la série en cours, où l'on répond.
import { useId, useLayoutEffect, useRef, useState } from "react";
import { AgentMessage } from "./agent-message";
import { Adrs, Decisions, PastQuestions, PendingQuestions, QuestionsSection, Terms } from "./follow-up";
import { useGrillingView } from "./grilling-view";
import { grillingTab, useClosePanelOverThread, usePanelOverThread, useTabTarget, type TabViewId } from "./panel";
import { FoldedQuestion, QuestionList } from "./question-list";
import { CurrentSeriesStatus } from "./series-banner";
import { SeriesSubmit } from "./series-submit";
import { viewPanelElementId, tabElementId, TabViewBar, type TabView } from "./tab-view-bar";
import { Button } from "@/components/ui/button";

/** Les vues d'un thread. La clé ramène à Questions, et oublie ce qui est déplié, à chaque thread. */
export function GrillingTab({ threadId }: { threadId: string }) {
  return <GrillingTabContent key={threadId} threadId={threadId} />;
}

/** Une vue sans rien à activer reçoit elle-même le focus : le clavier y mène, et la fait défiler. */
const READ_ONLY_VIEW_CLASS = "rounded-lg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * Une vue à la fois. Les autres restent montées, cachées : consulter les décisions ne perd ni la question ouverte, ni le texte
 * en cours, ni le message de l'agent déplié. Quand le panneau couvre le thread, l'envoi de la série reste visible sous ce
 * qui défile, et les autres vues ramènent à la série.
 */
function GrillingTabContent({ threadId }: { threadId: string }) {
  const { view, refetch } = useGrillingView(threadId);
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  const [selected, setSelected] = useState<TabViewId>("questions");
  useTabTarget(grillingTab, setSelected);
  const [unfoldedSubjects, setUnfoldedSubjects] = useState<string[]>([]);
  const [targetDecision, setTargetDecision] = useState<{ subject: string } | null>(null);
  const prefix = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const questionsScrollTop = useRef(0);
  // La place retenue ne vaut que pour sa série. L'oublier avant l'affichage, sinon on effacerait celle que l'humain vient de
  // laisser ; et avant la remise en place ci-dessous, qui la lit.
  useLayoutEffect(() => {
    questionsScrollTop.current = 0;
  }, [view?.currentSeries?.seriesId]);
  // Les vues défilent dans la même zone : Questions retrouve sa place, une autre s'ouvre en haut.
  useLayoutEffect(() => {
    if (scroller.current !== null) scroller.current.scrollTop = selected === "questions" ? questionsScrollTop.current : 0;
  }, [selected]);
  if (view === null) return null;

  const { currentSeries, decisions, pending, past, terms, adrs } = view;
  const answerable = overThread ? currentSeries : null;
  const select = (id: TabViewId) => {
    if (selected === "questions") questionsScrollTop.current = scroller.current?.scrollTop ?? 0;
    setSelected(id);
  };
  const toggleDecision = (subject: string) =>
    setUnfoldedSubjects((unfolded) => (unfolded.includes(subject) ? unfolded.filter((other) => other !== subject) : [...unfolded, subject]));
  const goToDecision = (subject: string) => {
    setUnfoldedSubjects((unfolded) => [...unfolded, subject]);
    setTargetDecision({ subject });
    select("decisions");
  };
  const returnToSeries = () => {
    select("questions");
    // Le bouton touché disparaît : le focus passe à l'onglet de la vue.
    document.getElementById(tabElementId(prefix, "questions"))?.focus();
  };
  const tabs: TabView<TabViewId>[] = [
    { id: "questions", label: "Questions", count: (currentSeries?.questions.length ?? 0) + pending.length + past.length },
    { id: "decisions", label: "Décisions", count: decisions.length },
    { id: "terms", label: "Termes", count: terms.length },
    { id: "adrs", label: "ADR", count: adrs.length },
  ];
  const viewPanel = (id: TabViewId) =>
    ({ role: "tabpanel", id: viewPanelElementId(prefix, id), "aria-labelledby": tabElementId(prefix, id), hidden: selected !== id }) as const;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col text-sm">
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 pb-3">
        {answerable && selected !== "questions" && (
          <div className="mb-1 flex shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-raised-solid py-[9px] pr-[9px] pl-[13px]">
            <CurrentSeriesStatus threadId={threadId} series={answerable} />
            <Button type="button" size="sm" onClick={returnToSeries}>
              Répondre
            </Button>
          </div>
        )}
        <TabViewBar prefix={prefix} tabs={tabs} selected={selected} onSelect={select} />
        <div {...viewPanel("questions")}>
          <div className="flex flex-col gap-3">
            {currentSeries && (
              <QuestionsSection
                key={currentSeries.seriesId}
                title="En cours"
                count={currentSeries.questions.length}
                className={answerable ? "my-1" : undefined}
              >
                {answerable ? (
                  <>
                    <AgentMessage label="Message de l'agent" text={answerable.textBefore} />
                    <QuestionList threadId={threadId} series={answerable} refetch={refetch} />
                    <AgentMessage label="Suite du message de l'agent" text={answerable.textAfter} />
                  </>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {currentSeries.questions.map((question, index) => (
                      <li key={index}>
                        <FoldedQuestion question={question} />
                      </li>
                    ))}
                  </ul>
                )}
              </QuestionsSection>
            )}
            {pending.length > 0 && (
              <QuestionsSection title="À venir" count={pending.length}>
                <PendingQuestions questions={pending} />
              </QuestionsSection>
            )}
            {past.length > 0 && (
              <QuestionsSection title="Passées" count={past.length}>
                <PastQuestions questions={past} onGoToDecision={goToDecision} />
              </QuestionsSection>
            )}
          </div>
        </div>
        <div {...viewPanel("decisions")} tabIndex={decisions.length === 0 ? 0 : undefined} className={READ_ONLY_VIEW_CLASS}>
          <Decisions decisions={decisions} unfoldedSubjects={unfoldedSubjects} onToggle={toggleDecision} target={targetDecision} />
        </div>
        <div {...viewPanel("terms")} tabIndex={0} className={READ_ONLY_VIEW_CLASS}>
          <Terms terms={terms} />
        </div>
        <div {...viewPanel("adrs")} tabIndex={0} className={READ_ONLY_VIEW_CLASS}>
          <Adrs adrs={adrs} />
        </div>
      </div>
      {answerable && (
        <div hidden={selected !== "questions"} className="shrink-0 border-t border-border-hairline bg-sidebar px-4 py-3">
          <SeriesSubmit threadId={threadId} series={answerable} onSent={closePanelOverThread} />
        </div>
      )}
    </div>
  );
}
