// La page d'un chantier : son étape, son action, le dernier message de l'agent, ses tickets, ses threads et ses liens vers GitHub.
import { useState, type ReactNode } from "react";
import { experimental_Icon as Icon, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { cn } from "@/lib/utils";
import { AgentMessage } from "../agent-message";
import { useOpenThread } from "../thread-arrival";
import { CARD, Empty, FoldButton, GithubLink, GroupTitle, Notice, RowFrame, UsageLimit, WorkstreamSummary, stepTag } from "./card";
import { PROJECT_FAILURES } from "./failures";
import { HeaderTitleContent, PageTitle, type ReadAddress } from "./navigation";
import type { PageThread, PageTicket, WorkstreamPage } from "./reader";
import { useRefreshed } from "./refreshed";
import type { workstreamsRpcContract } from "./rpc-contract";

/** Combien de tickets se voient d'abord, sauf s'il en est plus qui attendent une réponse. */
const SHOWN_TICKETS = 3;
const TICKET_MARKS: Record<PageTicket["state"], string> = { awaitingAnswer: "○", inPullRequest: "●", open: "○", closed: "✓" };

/** La page d'un chantier : dans un volet à côté de la vue d'où l'on vient, ou en plein écran sur téléphone. */
export function OpenedWorkstream({ opened: { projectId, number }, address: { viewPath, closeWorkstream }, narrow }: { opened: NonNullable<ReadAddress["opened"]>; address: ReadAddress; narrow: boolean }) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const { view: reading, error } = useRefreshed(() => rpc.call("getWorkstreamPage", { projectId, number }));
  const page = reading?.kind === "read" ? reading.page : null;
  const reference = page?.workstream.reference ?? `#${number}`;
  const name = (
    <>
      {page && (
        <Tag tone="neutral" className="min-w-0 truncate">
          {page.workstream.projectName}
        </Tag>
      )}
      <span className="truncate font-semibold">{reference}</span>
    </>
  );
  const content = (
    <>
      {error !== null && <Notice role="alert">Ce chantier ne se met pas à jour : {error}</Notice>}
      {page !== null ? (
        <WorkstreamPageContent page={page} />
      ) : reading?.kind === "gone" ? (
        <Empty>Ce chantier n'est plus au dashboard.</Empty>
      ) : reading?.kind === "unread" && reading.failure !== null ? (
        <Empty>Ce chantier n'a pas pu être lu : {PROJECT_FAILURES[reading.failure]}.</Empty>
      ) : (
        error === null && <Empty>Lecture du chantier…</Empty>
      )}
    </>
  );
  if (narrow)
    return (
      <>
        <HeaderTitleContent>
          <button type="button" aria-label={`${reference}, revenir en arrière`} onClick={closeWorkstream} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
            <span className="font-semibold">‹</span>
            {name}
          </button>
        </HeaderTitleContent>
        {content}
      </>
    );
  return (
    <aside aria-label={`Chantier ${reference}`} className="flex w-110 max-w-1/2 shrink-0 flex-col border-l border-border bg-secondary">
      <HeaderTitleContent>
        <PageTitle page={viewPath} />
      </HeaderTitleContent>
      <div className="flex items-center gap-2 border-b border-border bg-background py-2 pr-2 pl-4">
        {name}
        <Button variant="ghost" size="sm" aria-label="Fermer le chantier" onClick={closeWorkstream} className="ml-auto">
          <Icon name="X" className="size-4" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">{content}</div>
    </aside>
  );
}

function WorkstreamPageContent({ page: { workstream, kindName, lastAgentMessage, tickets, closedSubTicketsPending, closedSubTicketsFailure, threads, links } }: { page: WorkstreamPage }) {
  const awaitingCount = tickets.filter(({ state }) => state === "awaitingAnswer").length;
  const closedCount = tickets.filter(({ state }) => state === "closed").length;
  const firstCount = Math.max(SHOWN_TICKETS, awaitingCount);
  // Replier un seul ticket ne gagnerait pas de place.
  const shownCount = tickets.length === firstCount + 1 ? tickets.length : firstCount;
  const archived = threads.filter(({ state }) => state === "archived");
  return (
    <>
      <section aria-label={workstream.title} className={cn(CARD, "flex flex-col items-start gap-1.5 px-3 py-2.5")}>
        <WorkstreamSummary workstream={workstream} tag={stepTag(workstream)} heading={<span className="text-muted-foreground">{kindName}</span>}>
          <h2 className="font-medium wrap-anywhere">{workstream.title}</h2>
        </WorkstreamSummary>
      </section>
      {lastAgentMessage !== null && (
        <PageSection name="Dernier message">
          <AgentMessage text={lastAgentMessage} foldedLines={10} />
        </PageSection>
      )}
      {(tickets.length > 0 || closedSubTicketsPending || closedSubTicketsFailure !== null) && (
        <PageSection name="Tickets" count={closedSubTicketsPending || closedSubTicketsFailure !== null ? counted(tickets.length - closedCount, "ouvert", "ouverts") : `${closedCount} sur ${tickets.length}`}>
          {closedSubTicketsFailure !== null && <Notice role="status">Les tickets fermés ne se lisent pas : {PROJECT_FAILURES[closedSubTicketsFailure]}.</Notice>}
          <TicketRows tickets={tickets.slice(0, shownCount)} />
          {tickets.length > shownCount && (
            <More label={`Voir les ${tickets.length - shownCount} autres`}>
              <TicketRows tickets={tickets.slice(shownCount)} />
            </More>
          )}
          {closedSubTicketsPending && <Empty>Lecture des tickets fermés…</Empty>}
        </PageSection>
      )}
      {threads.length > 0 && (
        <PageSection name="Threads" count={threads.length}>
          <ThreadRows threads={threads.filter(({ state }) => state !== "archived")} />
          {archived.length > 0 && (
            <More label={counted(archived.length, "thread archivé", "threads archivés")}>
              <ThreadRows threads={archived} />
            </More>
          )}
        </PageSection>
      )}
      <PageSection name="Sur GitHub">
        <Rows>
          {links.map(({ name, detail, label, url }) => (
            <RowFrame
              key={url}
              title={name}
              button={
                <Button asChild variant="outline" size="sm">
                  <GithubLink url={url} label={`${label} ${name} ${detail}`}>
                    {label} ↗
                  </GithubLink>
                </Button>
              }
            >
              <p className="text-muted-foreground">{detail}</p>
            </RowFrame>
          ))}
        </Rows>
      </PageSection>
    </>
  );
}

const PageSection = ({ name, count, children }: { name: string; count?: ReactNode; children: ReactNode }) => (
  <section aria-label={name} className="flex flex-col gap-2">
    <GroupTitle name={name} count={count} />
    {children}
  </section>
);

/** Le reste d'une liste, replié. */
function More({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <FoldButton open={open} onToggle={() => setOpen(!open)} className="py-1 font-semibold">
        {label}
      </FoldButton>
      {open && children}
    </>
  );
}

const Rows = ({ children }: { children: ReactNode }) => <ul className="flex flex-col gap-2">{children}</ul>;

const TicketRows = ({ tickets }: { tickets: PageTicket[] }) => (
  <Rows>
    {tickets.map(({ reference, title, url, state, detail }) => (
      <RowFrame
        key={url}
        mark={TICKET_MARKS[state]}
        title={
          <GithubLink url={url} className="rounded-sm hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
            {title}
          </GithubLink>
        }
        button={
          state === "awaitingAnswer" && (
            <Button asChild variant="outline" size="sm">
              <GithubLink url={url} label={`Répondre ${reference}`}>
                Répondre ↗
              </GithubLink>
            </Button>
          )
        }
      >
        <p className="text-muted-foreground">{detail === null ? reference : `${reference} · ${detail}`}</p>
      </RowFrame>
    ))}
  </Rows>
);

function ThreadRows({ threads }: { threads: PageThread[] }) {
  const openThread = useOpenThread();
  return (
    <Rows>
      {threads.map(({ id, title, state, usageLimitRetryAt, lastActiveAt, place }) => (
        <RowFrame
          key={id}
          title={title}
          button={
            <Button variant="outline" size="sm" aria-label={`Ouvrir ${title}`} onClick={() => openThread(id, place)}>
              Ouvrir
            </Button>
          }
        >
          {/* Une réponse attendue se dit aussi : l'humain n'a pas à attendre bb pour la donner. */}
          {(usageLimitRetryAt === null || state === "awaitingHuman") && <p className="text-muted-foreground">{threadDetail(state, lastActiveAt)}</p>}
          <UsageLimit retryAt={usageLimitRetryAt} />
        </RowFrame>
      ))}
    </Rows>
  );
}

function threadDetail(state: PageThread["state"], lastActiveAt: number): string {
  if (state === "working") return "Travaille";
  if (state === "archived") return "Archivé";
  return `${state === "awaitingHuman" ? "T'attend" : "Arrêté"} depuis ${formatElapsed(Date.now() - lastActiveAt)}`;
}

function formatElapsed(elapsed: number): string {
  const minutes = Math.max(1, Math.floor(elapsed / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} j`;
}
