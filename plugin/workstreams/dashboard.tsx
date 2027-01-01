// La page « Chantiers » : l'accueil, « En cours », « Finis », le Backlog et la page d'un chantier. Elle montre la vue que rend le serveur, sans en appliquer elle-même
// aucune règle, sauf le filtre du Backlog, la redemande tant qu'elle est affichée, et demande au serveur de lancer une étape. Le Backlog, la page
// d'un chantier et ce que les cartes ont en commun ont chacun leur fichier.
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { useNarrowWindow } from "@/lib/narrow-window";
import { cn } from "@/lib/utils";
import { Backlog } from "./backlog";
import { ActionButton, CARD, Empty, GroupTitle, Notice, UsageLimit, WHO_ACTS, WorkstreamOpening, WorkstreamSummary, WorkstreamTitle, stepTag, whoActsTag } from "./card";
import { PROJECT_FAILURES } from "./failures";
import { DASHBOARD_PATH, HeaderButtons, HeaderButtonsSlot, HeaderTitle, useDashboardAddress, useOpenPage, type DashboardAddress } from "./navigation";
import type { DashboardCard, DashboardView, ProjectLaunchQueue, ThreadWithoutStartedWorkstream, Workstream } from "./reader";
import { useRefreshed } from "./refreshed";
import type { workstreamsRpcContract } from "./rpc-contract";
import { OpenedWorkstream } from "./workstream-page";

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
            : view !== null && (viewPath === "backlog" ? <Backlog view={view} address={address} narrow={narrow} /> : viewPath === "en-cours" ? <WithoutHuman view={view} /> : viewPath === "finis" ? <FinishedWorkstreams view={view} /> : <Home view={view} narrow={narrow} />)}
        </div>
        {!narrow && workstreamPage}
      </div>
    </WorkstreamOpening>
  );
}

function Home({ view, narrow }: { view: DashboardView; narrow: boolean }) {
  const openPage = useOpenPage();
  const { projects, unreadable, firstReadingPending, backlog } = view;
  return (
    <>
      <HeaderButtons>
        <Button variant="outline" size="sm" onClick={() => openPage("finis")}>
          Finis
        </Button>
        <Button variant="outline" size="sm" onClick={() => openPage("backlog")}>
          Backlog {backlog.reduce((count, { workstreams }) => count + workstreams.length, 0)}
        </Button>
      </HeaderButtons>
      {projects.length + unreadable.length === 0 && !firstReadingPending ? <Empty>Aucun projet de bb ne suit le framework.</Empty> : narrow ? <PhoneHome view={view} /> : <Kanban view={view} />}
    </>
  );
}

function PhoneHome({ view: { awaitingHuman, withoutHuman, onlyInQueueCount, projects, firstReadingPending } }: { view: DashboardView }) {
  return (
    <>
      {withoutHuman.length + onlyInQueueCount > 0 && <WithoutHumanBanner cards={withoutHuman} queuedCount={onlyInQueueCount} />}
      {awaitingHuman.length > 0 ? (
        <section aria-label={`À toi de jouer ${awaitingHuman.length}`} className="flex flex-col gap-2">
          <GroupTitle name="À toi de jouer" count={awaitingHuman.length} />
          <CardList cards={awaitingHuman} />
        </section>
      ) : (
        // Sans aucun projet lu, on n'en sait rien.
        projects.length > 0 &&
        !firstReadingPending && <Empty>Rien ne t'attend pour l'instant.</Empty>
      )}
    </>
  );
}

/** Combien de chantiers avancent sans l'humain ou patientent, threads sans chantier commencé compris, et le chemin vers eux. */
function WithoutHumanBanner({ cards, queuedCount }: { cards: DashboardCard[]; queuedCount: number }) {
  const openPage = useOpenPage();
  const agentCount = cards.filter(({ whoActs }) => whoActs === "agent").length;
  const waitingCount = cards.length - agentCount + queuedCount;
  const waiting = waitingCount === queuedCount ? "en file" : "en attente";
  return (
    <div className="flex items-center gap-2 rounded-lg bg-timeline-accent/10 py-2 pr-2 pl-3">
      <div className="min-w-0 flex-1">
        <p>{agentCount > 0 ? `L'agent travaille sur ${counted(agentCount, "chantier", "chantiers")}` : `${counted(waitingCount, "chantier", "chantiers")} ${waiting}`}</p>
        {agentCount > 0 && waitingCount > 0 && <p className="text-muted-foreground">{counted(waitingCount, "autre", "autres")} {waiting}</p>}
      </div>
      <Button variant="outline" size="sm" aria-label="Voir les chantiers en cours" onClick={() => openPage("en-cours")}>
        Voir
      </Button>
    </div>
  );
}

function WithoutHuman({ view: { withoutHuman, launchQueues, firstReadingPending } }: { view: DashboardView }) {
  if (withoutHuman.length + launchQueues.length > 0)
    return (
      <>
        {withoutHuman.length > 0 && <CardList cards={withoutHuman} />}
        <LaunchQueues launchQueues={launchQueues} />
      </>
    );
  return !firstReadingPending && <Empty>Aucun chantier n'avance sans toi ni ne patiente.</Empty>;
}

function FinishedWorkstreams({ view: { finishedWorkstreams, projects, firstReadingPending } }: { view: DashboardView }) {
  const { workstreams, pending, unreadable } = finishedWorkstreams;
  return (
    <>
      {unreadable.map(({ id, name, failure }) => (
        <Notice key={id} role="status">
          Les chantiers finis de <strong className="font-semibold">{name}</strong> ne se lisent pas : {PROJECT_FAILURES[failure]}.
        </Notice>
      ))}
      {workstreams.length > 0 && <CardList cards={workstreams} />}
      {workstreams.length + unreadable.length === 0 &&
        (pending ? <Empty>Lecture des chantiers finis…</Empty> : projects.length > 0 && !firstReadingPending && <Empty>Aucun chantier fini ces 15 derniers jours.</Empty>)}
    </>
  );
}

const Kanban = ({ view: { kanban, launchQueues } }: { view: DashboardView }) => (
  <div className="flex min-h-80 flex-1 gap-2.5 overflow-x-auto">
    {kanban.map(({ name, cards, withLaunchQueues }) => (
      <section key={name} aria-label={`${name} ${cards.length}`} className="flex min-w-52 flex-1 flex-col gap-2 overflow-y-auto rounded-lg bg-secondary p-2">
        <GroupTitle name={name} count={cards.length} />
        <ul className="flex flex-col gap-2">
          {cards.map((card) => (
            <HomeCard key={keyOf(card)} card={card} tag={whoActsTag(card)} />
          ))}
        </ul>
        {withLaunchQueues && <LaunchQueues launchQueues={launchQueues} />}
      </section>
    ))}
  </div>
);

/** Les files, une carte par projet : chaque chantier à son rang, avec de quoi l'en retirer. Rien quand elles sont vides. */
function LaunchQueues({ launchQueues }: { launchQueues: ProjectLaunchQueue[] }) {
  if (launchQueues.length === 0) return null;
  const count = launchQueues.reduce((count, { workstreams }) => count + workstreams.length, 0);
  return (
    <section aria-label={`En file ${count}`} className="flex flex-col gap-2">
      <GroupTitle name="En file" count={count} />
      {launchQueues.map(({ projectId, projectName, workstreams }) => (
        <div key={projectId} className="flex flex-col items-start gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5">
          <Tag tone="neutral" className="max-w-full truncate">
            {projectName}
          </Tag>
          <ol className="flex w-full flex-col gap-1.5">
            {workstreams.map(({ id, reference, title, queued }) => (
              <li key={id} className="relative flex gap-2">
                <span className="text-muted-foreground tabular-nums">{queued?.rank}</span>
                {/* Dans une colonne étroite, le bouton passe sous le titre. */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
                    <WorkstreamTitle id={id} title={title} />
                    <p className="text-muted-foreground">{queued?.reason ? `${reference} · ${queued.reason}` : reference}</p>
                  </div>
                  {queued && (
                    <div className="relative">
                      <ActionButton action={queued.action} reference={reference} variant="outline" />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

const CardList = ({ cards }: { cards: DashboardCard[] }) => (
  <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-2">
    {cards.map((card) => (
      <HomeCard key={keyOf(card)} card={card} tag={stepTag(card)} />
    ))}
  </ul>
);

const keyOf = (card: DashboardCard) => ("threadId" in card ? card.threadId : card.id);
/** `tag` : ce que dit l'étiquette, dont la couleur dit qui doit agir, ou un échec. */
const HomeCard = ({ card, tag }: { card: DashboardCard; tag: string }) => ("threadId" in card ? <ThreadWithoutStartedWorkstreamCard thread={card} tag={tag} /> : <WorkstreamCard workstream={card} tag={tag} />);

/** Un thread sans chantier commencé : sans page à ouvrir ni lien GitHub, il n'a que son action. */
const ThreadWithoutStartedWorkstreamCard = ({ thread: { projectName, title, whoActs, detail, usageLimitRetryAt, action }, tag }: { thread: ThreadWithoutStartedWorkstream; tag: string }) => (
  <li className={cn(CARD, "flex flex-col items-start gap-1.5 px-3 py-2.5")}>
    <div className="flex w-full items-center justify-between gap-2">
      <Tag tone="neutral" className="min-w-0 truncate">
        {projectName}
      </Tag>
      <span className="shrink-0">
        <Tag tone={WHO_ACTS[whoActs].tone}>{tag}</Tag>
      </span>
    </div>
    <h3 className="font-medium wrap-anywhere">{title}</h3>
    <UsageLimit retryAt={usageLimitRetryAt} />
    {detail !== null && <p className="text-muted-foreground">{detail}</p>}
    <div className="mt-auto">
      <ActionButton action={action} reference={title} variant={whoActs === "human" ? "default" : "outline"} />
    </div>
  </li>
);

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

const formatTime = (time: number) => new Date(time).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
