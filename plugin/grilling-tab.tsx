// L'onglet Grilling : le suivi, en lecture seule, et, quand le panneau couvre le thread, la série en cours, où l'on répond.
import { useState } from "react";
import { AgentMessage } from "./agent-message";
import { useGrillingView } from "./grilling-view";
import { questionKey, type Adr, type CurrentSeriesQuestion, type PendingQuestion, type SettledDecision, type Term } from "./grilling/reader";
import { useClosePanelOverThread, usePanelOverThread } from "./panel";
import { FoldedQuestion, QuestionList } from "./question-list";
import { SeriesSubmit } from "./series-submit";

/**
 * Une section par entrée de `view.tab`, dans son ordre, le lecteur ayant déjà retiré les vides. Quand le panneau couvre le
 * thread, la série en cours passe en tête, avec sa liste, et son envoi reste visible sous ce qui défile.
 */
export function GrillingTab({ threadId }: { threadId: string }) {
  const { view, refetch } = useGrillingView(threadId);
  const overThread = usePanelOverThread();
  const closePanelOverThread = useClosePanelOverThread();
  const [saving, setSaving] = useState(false);
  const answerable = overThread ? (view?.currentSeries ?? null) : null;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col text-sm">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 pb-3">
        {answerable && (
          <section key={`${threadId}/${answerable.seriesId}`} aria-label="Série en cours" className="flex flex-col gap-2">
            <h3 className="py-1 leading-(--text-sm--line-height) font-semibold">
              En cours <span className="font-normal text-muted-foreground">{answerable.questions.length}</span>
            </h3>
            <AgentMessage label="Message de l'agent" text={answerable.textBefore} />
            <QuestionList
              threadId={threadId}
              series={answerable}
              refetch={refetch}
              onSavingChange={setSaving}
            />
            <AgentMessage label="Suite du message de l'agent" text={answerable.textAfter} />
          </section>
        )}
        {view?.tab.map((section) => {
          switch (section.kind) {
            case "settled":
              return <SettledSection key={section.kind} decisions={section.decisions} />;
            case "currentSeries":
              return answerable === null && <CurrentSeriesSection key={section.kind} questions={section.questions} />;
            case "pending":
              return <PendingSection key={section.kind} questions={section.questions} />;
            case "terms":
              return <TermsSection key={section.kind} terms={section.terms} />;
            case "adrs":
              return <AdrsSection key={section.kind} adrs={section.adrs} />;
          }
        })}
      </div>
      {answerable && (
        <div className="shrink-0 border-t border-border-hairline bg-sidebar px-4 py-3">
          <SeriesSubmit series={answerable} saving={saving} onSent={closePanelOverThread} />
        </div>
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
          <span className="font-medium">
            {questionKey(decision.number)} · {decision.title}
          </span>
          <span className="block whitespace-pre-line text-muted-foreground">{decision.answer}</span>
        </li>
      ))}
    </TabSectionList>
  );
}

/** Série en cours, en lecture seule : chaque question, avec sa réponse, envoyée ou non, quand elle en a une. */
function CurrentSeriesSection({ questions }: { questions: CurrentSeriesQuestion[] }) {
  return (
    <TabSectionList title="Série en cours">
      {questions.map((question, index) => (
        <li key={index} className="py-[3px]">
          <FoldedQuestion question={question} />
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
