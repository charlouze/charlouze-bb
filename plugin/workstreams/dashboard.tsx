// La page « Chantiers » : l'accueil, « En cours », le Backlog et la page d'un chantier. Elle montre la vue que rend le serveur, sans en appliquer elle-même
// aucune règle, sauf le filtre du Backlog, la redemande tant qu'elle est affichée, et demande au serveur de lancer une étape. Le Backlog, la page
// d'un chantier et ce que les cartes ont en commun ont chacun leur fichier.
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { useNarrowWindow } from "@/lib/narrow-window";
import { cn } from "@/lib/utils";
import { Backlog } from "./backlog";
import { CARD, Empty, GroupTitle, Notice, WHO_ACTS, WorkstreamOpening, WorkstreamSummary, WorkstreamTitle } from "./card";
import { PROJECT_FAILURES } from "./failures";
import { DASHBOARD_PATH, HeaderButtons, HeaderButtonsSlot, HeaderTitle, useDashboardAddress, useOpenPage, type DashboardAddress } from "./navigation";
import type { DashboardView, Workstream, WorkstreamGroup } from "./reader";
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
            : view !== null && (viewPath === "backlog" ? <Backlog view={view} address={address} narrow={narrow} /> : viewPath === "en-cours" ? <WithoutHuman view={view} /> : <Home view={view} narrow={narrow} />)}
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

const formatTime = (time: number) => new Date(time).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
