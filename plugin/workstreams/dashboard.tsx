// La page « Chantiers » : l'accueil, « En cours », le Backlog et la page d'un chantier. Elle montre la vue que rend le serveur, sans en appliquer elle-même
// aucune règle, sauf le filtre du Backlog, la redemande tant qu'elle est affichée, et demande au serveur de lancer une étape.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Content, Portal, Root, Trigger } from "@radix-ui/react-popover";
import { toast } from "sonner";
import { experimental_Icon as Icon, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { errorMessage } from "@/lib/error-message";
import { useNarrowWindow } from "@/lib/narrow-window";
import { cn } from "@/lib/utils";
import { useOpenThread } from "../thread-arrival";
import { DASHBOARD_CHANGED } from "./channel";
import { PROJECT_FAILURES } from "./failures";
import { DASHBOARD_PATH, HeaderButtons, HeaderButtonsSlot, HeaderTitle, HeaderTitleContent, PageTitle, useDashboardAddress, useOpenPage, type DashboardAddress } from "./navigation";
import type { Action, DashboardView, LaunchTarget, PageThread, PageTicket, ProjectTriage, TicketLink, WhoActs, Workstream, WorkstreamGroup, WorkstreamPage } from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";

/** À enregistrer tel quel : la page, son adresse et son entrée dans la navigation de bb. */
export const dashboardPanel = {
  id: "dashboard",
  title: "Chantiers",
  icon: "Workflow",
  path: DASHBOARD_PATH,
  component: Dashboard,
  experimental_headerTitle: HeaderTitle,
  headerContent: HeaderButtonsSlot,
};

const REFRESH_MS = 60_000;

const WHO_ACTS: Record<WhoActs, { name: string; tone: "attention" | "inProgress" | "neutral" }> = {
  human: { name: "À toi", tone: "attention" },
  agent: { name: "Agent", tone: "inProgress" },
  waiting: { name: "Attente", tone: "neutral" },
};

/** Ce que rend `ask`, redemandé chaque minute et à chaque signal du serveur, sauf page cachée. */
function useRefreshed<View>(ask: () => Promise<View>) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requests = useRef({ sent: 0, applied: 0 });
  const refresh = async () => {
    if (document.hidden) return;
    const request = ++requests.current.sent;
    const result = await ask().then(
      (next) => ({ next, error: null }),
      (cause: unknown) => ({ next: null, error: errorMessage(cause) }),
    );
    // Une réponse peut arriver après une plus récente : elle ne compte plus.
    if (request < requests.current.applied) return;
    requests.current.applied = request;
    if (result.next !== null) setView(result.next);
    setError(result.error);
  };
  useEffect(() => {
    const onVisible = () => void refresh();
    onVisible();
    const timer = setInterval(onVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useRealtime(DASHBOARD_CHANGED, () => void refresh());
  return { view, error };
}

type ReadAddress = ReturnType<typeof useDashboardAddress>;
/** Le chantier ouvert, et de quoi en ouvrir un, pour les cartes de toutes les vues. */
const WorkstreamOpening = createContext<{ openedId: string | null; open: (id: string) => void }>({ openedId: null, open: () => {} });

function Dashboard(props: DashboardAddress) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const { view, error } = useRefreshed(() => rpc.call("getDashboard", {}));
  const narrow = useNarrowWindow();
  const address = useDashboardAddress(props);
  const { viewPath, opened, openWorkstream } = address;
  const workstreamPage = opened && <OpenedWorkstream key={opened.id} opened={opened} address={address} narrow={narrow} />;
  return (
    <WorkstreamOpening value={{ openedId: opened?.id ?? null, open: openWorkstream }}>
      <div className="flex h-full min-h-0 flex-1 text-sm">
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {error !== null && (
            <Notice role="alert">
              Le dashboard ne se met pas à jour : {error}
            </Notice>
          )}
          {view?.unreadable.map(({ id, name, failure, readAt }) => (
            <Notice key={id} role="status">
              <strong className="font-semibold">{name}</strong> ne se lit pas : {PROJECT_FAILURES[failure]}. {readAt === null ? "Aucune lecture n'a encore réussi." : `Dernière lecture le ${formatTime(readAt)}.`}
            </Notice>
          ))}
          {view?.firstReadingPending && !(opened && narrow) && <p className="text-muted-foreground">Lecture de GitHub…</p>}
          {opened && narrow
            ? workstreamPage
            : view !== null && (viewPath === "backlog" ? <Backlog view={view} address={address} narrow={narrow} /> : viewPath === "en-cours" ? <WithoutHuman view={view} /> : <Home view={view} narrow={narrow} />)}
        </div>
        {!narrow && workstreamPage}
      </div>
    </WorkstreamOpening>
  );
}

/** Combien de tickets se voient d'abord, sauf s'il en est plus qui attendent une réponse. */
const SHOWN_TICKETS = 3;
const TICKET_MARKS: Record<PageTicket["state"], string> = { awaitingAnswer: "○", inPullRequest: "●", open: "○", closed: "✓" };

/** La page d'un chantier : dans un volet à côté de la vue d'où l'on vient, ou en plein écran sur téléphone. */
function OpenedWorkstream({ opened: { projectId, number }, address: { viewPath, closeWorkstream }, narrow }: { opened: NonNullable<ReadAddress["opened"]>; address: ReadAddress; narrow: boolean }) {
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

function WorkstreamPageContent({ page: { workstream, kindName, tickets, closedSubTicketsPending, closedSubTicketsFailure, threads, links } }: { page: WorkstreamPage }) {
  const awaitingCount = tickets.filter(({ state }) => state === "awaitingAnswer").length;
  const closedCount = tickets.filter(({ state }) => state === "closed").length;
  const firstCount = Math.max(SHOWN_TICKETS, awaitingCount);
  // Replier un seul ticket ne gagnerait pas de place.
  const shownCount = tickets.length === firstCount + 1 ? tickets.length : firstCount;
  const archived = threads.filter(({ state }) => state === "archived");
  return (
    <>
      <section aria-label={workstream.title} className={cn(CARD, "flex flex-col items-start gap-1.5 px-3 py-2.5")}>
        <WorkstreamSummary workstream={workstream} tag={workstream.stepName} heading={<span className="text-muted-foreground">{kindName}</span>}>
          <h2 className="font-medium wrap-anywhere">{workstream.title}</h2>
        </WorkstreamSummary>
      </section>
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
      {threads.map(({ id, title, state, lastActiveAt, place }) => (
        <RowFrame
          key={id}
          title={title}
          button={
            <Button variant="outline" size="sm" aria-label={`Ouvrir ${title}`} onClick={() => openThread(id, place)}>
              Ouvrir
            </Button>
          }
        >
          <p className="text-muted-foreground">{threadDetail(state, lastActiveAt)}</p>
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

function Home({ view, narrow }: { view: DashboardView; narrow: boolean }) {
  const openPage = useOpenPage();
  const { projects, unreadable, firstReadingPending, backlog } = view;
  return (
    <>
      <HeaderButtons>
        <Button variant="outline" size="sm" onClick={() => openPage("backlog")}>
          Backlog {backlog.reduce((count, { workstreams }) => count + workstreams.length, 0)}
        </Button>
      </HeaderButtons>
      {projects.length + unreadable.length === 0 && !firstReadingPending ? <Empty>Aucun projet de bb ne suit le framework.</Empty> : narrow ? <PhoneHome view={view} /> : <Kanban columns={view.kanban} />}
    </>
  );
}

function PhoneHome({ view: { awaitingHuman, withoutHuman, projects, firstReadingPending } }: { view: DashboardView }) {
  return (
    <>
      {withoutHuman.length > 0 && <WithoutHumanBanner workstreams={withoutHuman} />}
      {awaitingHuman.length > 0 ? (
        <section aria-label={`À toi de jouer ${awaitingHuman.length}`} className="flex flex-col gap-2">
          <GroupTitle name="À toi de jouer" count={awaitingHuman.length} />
          <WorkstreamList workstreams={awaitingHuman} />
        </section>
      ) : (
        // Sans aucun projet lu, on n'en sait rien.
        projects.length > 0 &&
        !firstReadingPending && <Empty>Rien ne t'attend pour l'instant.</Empty>
      )}
    </>
  );
}

/** Combien de chantiers avancent sans l'humain ou patientent, et le chemin vers eux. */
function WithoutHumanBanner({ workstreams }: { workstreams: Workstream[] }) {
  const openPage = useOpenPage();
  const agentCount = workstreams.filter(({ whoActs }) => whoActs === "agent").length;
  const waitingCount = workstreams.length - agentCount;
  return (
    <div className="flex items-center gap-2 rounded-lg bg-timeline-accent/10 py-2 pr-2 pl-3">
      <div className="min-w-0 flex-1">
        <p>{agentCount > 0 ? `L'agent travaille sur ${counted(agentCount, "chantier", "chantiers")}` : `${counted(waitingCount, "chantier", "chantiers")} en attente`}</p>
        {agentCount > 0 && waitingCount > 0 && <p className="text-muted-foreground">{counted(waitingCount, "autre", "autres")} en attente</p>}
      </div>
      <Button variant="outline" size="sm" aria-label="Voir les chantiers en cours" onClick={() => openPage("en-cours")}>
        Voir
      </Button>
    </div>
  );
}

function WithoutHuman({ view: { withoutHuman, firstReadingPending } }: { view: DashboardView }) {
  if (withoutHuman.length > 0) return <WorkstreamList workstreams={withoutHuman} />;
  return !firstReadingPending && <Empty>Aucun chantier n'avance sans toi ni ne patiente.</Empty>;
}

const Kanban = ({ columns }: { columns: WorkstreamGroup[] }) => (
  <div className="flex min-h-80 flex-1 gap-2.5 overflow-x-auto">
    {columns.map(({ name, workstreams }) => (
      <section key={name} aria-label={`${name} ${workstreams.length}`} className="flex min-w-52 flex-1 flex-col gap-2 overflow-y-auto rounded-lg bg-secondary p-2">
        <GroupTitle name={name} count={workstreams.length} />
        <ul className="flex flex-col gap-2">
          {workstreams.map((workstream) => (
            <WorkstreamCard key={workstream.id} workstream={workstream} tag={WHO_ACTS[workstream.whoActs].name} />
          ))}
        </ul>
      </section>
    ))}
  </div>
);

/** Le paramètre d'adresse du filtre, répété pour chaque projet choisi. Sans lui, tous le sont ; vide, aucun ne l'est. */
const FILTER_PARAM = "projet";

function Backlog({ view: { backlog, projects, firstReadingPending }, address: { search, changeSearch }, narrow }: { view: DashboardView; address: ReadAddress; narrow: boolean }) {
  const params = new URLSearchParams(search);
  const chosen = params.has(FILTER_PARAM) ? params.getAll(FILTER_PARAM).filter((id) => id !== "") : null;
  const isChosen = (projectId: string) => chosen === null || chosen.includes(projectId);
  const choose = (next: string[]) => {
    const all = projects.every(({ id }) => next.includes(id));
    changeSearch((params) => {
      params.delete(FILTER_PARAM);
      if (!all) (next.length === 0 ? [""] : next).forEach((id) => params.append(FILTER_PARAM, id));
    });
  };
  const toggle = (projectId: string) => {
    const current = chosen ?? projects.map(({ id }) => id);
    choose(isChosen(projectId) ? current.filter((id) => id !== projectId) : [...current, projectId]);
  };
  const sections = backlog
    .map(({ name, workstreams, projectTriages }) => ({
      name,
      workstreams: workstreams.filter(({ projectId }) => isChosen(projectId)),
      projectTriages: projectTriages?.filter(({ projectId }) => isChosen(projectId)),
    }))
    .filter(({ workstreams, projectTriages = [] }) => workstreams.length + projectTriages.length > 0);
  return (
    <>
      <HeaderButtons>
        <Root>
          <Trigger asChild>
            <Button variant="outline" size="sm">
              {chosen === null ? "Filtrer" : `Filtrer · ${projects.filter(({ id }) => isChosen(id)).length} sur ${projects.length}`}
            </Button>
          </Trigger>
          <Portal>
            <Content align="end" sideOffset={4} aria-label="Filtrer par projet" className="z-50 rounded-lg border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg outline-none">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-3 text-muted-foreground">Projet</legend>
                {projects.map(({ id, name }) => (
                  <label key={id} className="flex cursor-pointer items-center gap-2 rounded-md has-focus-visible:ring-1 has-focus-visible:ring-ring">
                    <input type="checkbox" checked={isChosen(id)} onChange={() => toggle(id)} className="sr-only" />
                    <span className="size-4">{isChosen(id) && <Icon name="Check" className="size-4" />}</span>
                    <Tag tone="neutral">{name}</Tag>
                  </label>
                ))}
              </fieldset>
            </Content>
          </Portal>
        </Root>
      </HeaderButtons>
      {sections.map(({ name, workstreams, projectTriages }, index) => (
        <BacklogSection key={name} name={name} count={workstreams.length} foldable={narrow} initiallyOpen={index === 0}>
          <ul className="flex flex-col gap-2">
            {projectTriages
              ? projectTriages.map((triage) => <ProjectTriageRow key={triage.projectId} triage={triage} narrow={narrow} />)
              : workstreams.map((workstream) => <BacklogRow key={workstream.id} workstream={workstream} />)}
          </ul>
        </BacklogSection>
      ))}
      {sections.length === 0 && !firstReadingPending && <Empty>{chosen === null ? "Le Backlog est vide." : "Aucun chantier dans les projets choisis."}</Empty>}
    </>
  );
}

/** Une étape du Backlog. Sur téléphone, elle se replie, et la première seule s'ouvre d'abord. */
function BacklogSection({ name, count, foldable, initiallyOpen, children }: { name: string; count: number; foldable: boolean; initiallyOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  const shown = open || !foldable;
  return (
    <section aria-label={`${name} ${count}`} className="flex flex-col gap-2">
      <h2 className="font-semibold">
        {foldable ? (
          <FoldButton open={open} onToggle={() => setOpen(!open)}>
            <Counted name={name} count={count} />
          </FoldButton>
        ) : (
          <Counted name={name} count={count} />
        )}
      </h2>
      {shown && children}
    </section>
  );
}

const FoldButton = ({ open, onToggle, className, children }: { open: boolean; onToggle: () => void; className?: string; children: ReactNode }) => (
  <button
    type="button"
    aria-expanded={open}
    onClick={onToggle}
    className={cn("flex w-full cursor-pointer items-center justify-between rounded-md focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none", className)}
  >
    {children}
    <span aria-hidden className={cn("px-2 font-normal text-muted-foreground", open && "rotate-90")}>
      ›
    </span>
  </button>
);

/** Le titre d'une carte, qui ouvre la page du chantier : toute la carte y répond, sauf ses propres boutons et liens, posés au-dessus. */
function WorkstreamTitle({ id, title }: { id: string; title: string }) {
  const { openedId, open } = useContext(WorkstreamOpening);
  return (
    <button
      type="button"
      aria-current={openedId === id || undefined}
      onClick={() => open(id)}
      className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-1 focus-visible:after:ring-ring"
    >
      {title}
    </button>
  );
}
/** Le cadre d'une carte ou d'une ligne. Celle du chantier ouvert se détache. */
const CARD = "relative rounded-lg border border-border bg-card has-aria-[current=true]:border-foreground";

function BacklogRow({ workstream }: { workstream: Workstream }) {
  const { id, projectName, reference, title, detail, action, url } = workstream;
  const outside = action?.target.kind === "github" ? " ↗" : "";
  return (
    <RowFrame
      tags={<Tag tone="neutral">{projectName}</Tag>}
      title={<WorkstreamTitle id={id} title={title} />}
      button={action === null ? <GithubButton url={url} reference={reference} variant="outline" /> : <ActionButton action={{ ...action, label: `${action.label}${outside}` }} reference={reference} variant="outline" />}
    >
      <p className="text-muted-foreground">{detail === null ? reference : `${reference} · ${detail}`}</p>
      <HoldingTickets workstream={workstream} />
    </RowFrame>
  );
}

/** Les tickets à trier d'un projet, et l'action qui les trie tous ou mène au thread qui les trie. */
function ProjectTriageRow({ triage: { projectName, tickets, working, whoActs, action }, narrow }: { triage: ProjectTriage; narrow: boolean }) {
  const count = counted(tickets.length, "ticket", "tickets");
  return (
    <RowFrame
      tags={
        <>
          <Tag tone="neutral">{projectName}</Tag>
          {working && <Tag tone={WHO_ACTS[whoActs].tone}>Tri en cours</Tag>}
        </>
      }
      title={tickets.length === 0 ? "Plus aucun ticket à trier" : narrow ? `${count} à trier` : count}
      button={action !== null && <ActionButton action={action} reference={projectName} variant="outline" />}
    >
      {tickets.length > 0 && (
        <p className="text-muted-foreground">
          <TicketLinks tickets={tickets} />
        </p>
      )}
    </RowFrame>
  );
}

/** Une ligne d'une liste. `mark` : le signe de son état, que dit aussi son texte. */
const RowFrame = ({ mark, tags, title, button, children }: { mark?: string; tags?: ReactNode; title: ReactNode; button?: ReactNode; children: ReactNode }) => (
  <li className={cn(CARD, "flex items-center gap-3 py-2 pr-2 pl-3")}>
    {mark !== undefined && (
      <span aria-hidden className="w-3 shrink-0 text-center text-muted-foreground">
        {mark}
      </span>
    )}
    <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
      {tags && <div className="flex flex-wrap gap-2">{tags}</div>}
      <h3 className="font-medium wrap-anywhere">{title}</h3>
      {children}
    </div>
    {button && <div className="relative">{button}</div>}
  </li>
);

const GroupTitle = ({ name, count }: { name: string; count?: ReactNode }) => (
  <h2 className="font-semibold">
    <Counted name={name} count={count} />
  </h2>
);

const Counted = ({ name, count }: { name: string; count?: ReactNode }) => (
  <span className="py-1">
    {name} <span className="font-normal text-muted-foreground">{count}</span>
  </span>
);

const WorkstreamList = ({ workstreams }: { workstreams: Workstream[] }) => (
  <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-2">
    {workstreams.map((workstream) => (
      <WorkstreamCard key={workstream.id} workstream={workstream} tag={workstream.stepName} />
    ))}
  </ul>
);

/** `tag` : ce que dit l'étiquette, dont la couleur dit qui doit agir. */
function WorkstreamCard({ workstream, tag }: { workstream: Workstream; tag: string }) {
  const { id, projectName, reference, title } = workstream;
  return (
    <li className={cn(CARD, "flex flex-col items-start gap-1.5 px-3 py-2.5")}>
      <WorkstreamSummary
        workstream={workstream}
        tag={tag}
        heading={
          <>
            {/* Dans une colonne étroite, le nom du projet se coupe avant le numéro. */}
            <Tag tone="neutral" className="min-w-0 truncate">
              {projectName}
            </Tag>
            <span className="max-w-1/2 shrink-0 truncate text-muted-foreground">{reference}</span>
          </>
        }
      >
        <h3 className="font-medium wrap-anywhere">
          <WorkstreamTitle id={id} title={title} />
        </h3>
      </WorkstreamSummary>
    </li>
  );
}

/** Ce que disent d'un chantier sa carte et sa page. `heading` : à gauche de l'étiquette ; `children` : son titre. */
function WorkstreamSummary({ workstream, tag, heading, children }: { workstream: Workstream; tag: string; heading: ReactNode; children: ReactNode }) {
  const { reference, detail, whoActs, action, relaunch, url } = workstream;
  return (
    <>
      <div className="flex w-full items-center gap-2">
        {heading}
        <span className="ml-auto shrink-0">
          <Tag tone={WHO_ACTS[whoActs].tone}>{tag}</Tag>
        </span>
      </div>
      {children}
      {detail !== null && <p className="text-muted-foreground">{detail}</p>}
      <HoldingTickets workstream={workstream} />
      <div className="relative mt-auto flex flex-wrap gap-2">
        {action !== null && <ActionButton action={action} reference={reference} variant={whoActs === "human" ? "default" : "outline"} />}
        {/* Trois boutons ne tiennent pas dans une colonne. */}
        {relaunch !== null ? (
          <ActionButton action={relaunch} reference={reference} variant="outline" />
        ) : (
          <GithubButton url={url} reference={reference} variant={action === null ? "outline" : "ghost"} />
        )}
      </div>
    </>
  );
}

/** Les tickets qui bloquent un chantier, et ceux où il manque une réponse de l'humain. */
const HoldingTickets = ({ workstream: { blockedBy, awaitingAnswer } }: { workstream: Workstream }) => (
  <>
    {blockedBy.length > 0 && (
      <p className="relative text-warning-text">
        Bloqué par <TicketLinks tickets={blockedBy} />
      </p>
    )}
    {awaitingAnswer.length > 0 && (
      <p className="relative text-warning-text">
        Il manque ta réponse sur <TicketLinks tickets={awaitingAnswer} />
      </p>
    )}
  </>
);

const GithubButton = ({ url, reference, variant }: { url: string; reference: string; variant: "outline" | "ghost" }) => (
  <Button asChild variant={variant} size="sm">
    <GithubLink url={url} label={`GitHub ↗ ${reference}`}>
      GitHub ↗
    </GithubLink>
  </Button>
);

function ActionButton({ action: { label, target }, reference, variant }: { action: Action; reference: string; variant: "default" | "outline" }) {
  const openThread = useOpenThread();
  const accessibleName = `${label} ${reference}`;
  if (target.kind === "github")
    return (
      <Button asChild variant={variant} size="sm">
        <GithubLink url={target.url} label={accessibleName}>
          {label}
        </GithubLink>
      </Button>
    );
  if (target.kind === "launch") return <LaunchButton target={target} label={label} reference={reference} variant={variant} />;
  return (
    <Button variant={variant} size="sm" aria-label={accessibleName} onClick={() => openThread(target.threadId, target.place)}>
      {label}
    </Button>
  );
}

/** Lance l'étape, puis ouvre son thread. Un refus se dit hors de la carte, qui peut changer de place ou disparaître avec lui. */
function LaunchButton({ target: { request, inactive }, label, reference, variant }: { target: LaunchTarget; label: string; reference: string; variant: "default" | "outline" }) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const openThread = useOpenThread();
  const [launching, setLaunching] = useState(false);
  const refuse = (reason: string) => toast.error(`${"workstreamId" in request ? reference : "Le tri"} n'est pas lancé : ${reason}`);
  const launch = async () => {
    setLaunching(true);
    try {
      const result = await rpc.call("launchStep", request);
      if (result.kind === "launched") openThread(result.threadId, "conversation");
      else refuse(result.reason);
    } catch (cause) {
      refuse(errorMessage(cause));
    } finally {
      setLaunching(false);
    }
  };
  const shownLabel = launching ? "Lancement…" : label;
  return (
    <Button variant={variant} size="sm" aria-label={`${shownLabel} ${reference}`} disabled={launching || inactive} onClick={() => void launch()}>
      {shownLabel}
    </Button>
  );
}

const TicketLinks = ({ tickets }: { tickets: TicketLink[] }) =>
  tickets.map(({ reference, url }, index) => (
    <span key={url}>
      {index > 0 && ", "}
      <GithubLink url={url} className="underline underline-offset-2">
        {reference}
      </GithubLink>
    </span>
  ));

// Le reste des attributs vient de `Button`, qui habille ce lien.
const GithubLink = ({ url, label, children, ...props }: { url: string; label?: string; className?: string; children: ReactNode }) => (
  <a {...props} href={url} target="_blank" rel="noreferrer" aria-label={label}>
    {children}
  </a>
);

const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

const Notice = ({ role, children }: { role: "alert" | "status"; children: ReactNode }) => (
  <p role={role} className="rounded-lg bg-surface-attention px-3 py-2.5 text-warning-text">
    {children}
  </p>
);

const formatTime = (time: number) => new Date(time).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
