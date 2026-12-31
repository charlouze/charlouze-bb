// La page « Chantiers » : elle montre la vue que rend le serveur, sans rien y calculer, la redemande tant qu'elle est affichée, et demande
// au serveur de lancer une étape.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { errorMessage } from "@/lib/error-message";
import { useOpenThread } from "../thread-arrival";
import { DASHBOARD_CHANGED } from "./channel";
import { PROJECT_FAILURES } from "./failures";
import type { Action, DashboardView, LaunchRequest, TicketLink, WhoActs, Workstream } from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";

/** À enregistrer tel quel : la page, son adresse et son entrée dans la navigation de bb. */
export const dashboardPanel = { id: "dashboard", title: "Chantiers", icon: "Workflow", path: "chantiers", component: Dashboard };

const REFRESH_MS = 60_000;

const WHO_ACTS: Record<WhoActs, { name: string; tone: "attention" | "inProgress" | "neutral" }> = {
  human: { name: "À toi", tone: "attention" },
  agent: { name: "Agent", tone: "inProgress" },
  waiting: { name: "Attente", tone: "neutral" },
};

/** La vue du dashboard, redemandée chaque minute et à chaque signal du serveur, sauf page cachée. */
function useDashboard() {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const [view, setView] = useState<DashboardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requests = useRef({ sent: 0, applied: 0 });
  const refresh = async () => {
    if (document.hidden) return;
    const request = ++requests.current.sent;
    const result = await rpc.call("getDashboard", {}).then(
      (next: DashboardView) => ({ next, error: null }),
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

function Dashboard() {
  const { view, error } = useDashboard();
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 text-sm">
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
      {view?.firstReadingPending && <p className="text-muted-foreground">Lecture de GitHub…</p>}
      {view !== null && !view.firstReadingPending && view.steps.length + view.unreadable.length === 0 && (
        <p className="text-muted-foreground">Aucun chantier dans les projets qui suivent le framework.</p>
      )}
      {view?.steps.map(({ name, workstreams }) => (
        <section key={name} aria-label={`${name} ${workstreams.length}`} className="flex flex-col gap-2">
          <h2 className="font-semibold">
            {name} <span className="font-normal text-muted-foreground">{workstreams.length}</span>
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-2">
            {workstreams.map((workstream) => (
              <WorkstreamCard key={workstream.id} workstream={workstream} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function WorkstreamCard({ workstream }: { workstream: Workstream }) {
  const { projectName, reference, title, detail, whoActs, stepName, action, url, blockedBy, awaitingAnswer } = workstream;
  return (
    <li className="flex flex-col items-start gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="flex w-full items-center gap-2">
        <Tag tone="neutral">{projectName}</Tag>
        <span className="min-w-0 truncate text-muted-foreground">{reference}</span>
        <span className="ml-auto shrink-0">
          <Tag tone={WHO_ACTS[whoActs].tone}>{WHO_ACTS[whoActs].name}</Tag>
        </span>
      </div>
      <h3 className="font-medium wrap-anywhere">{title}</h3>
      <p className="text-muted-foreground">{detail === null ? stepName : `${stepName} · ${detail}`}</p>
      {blockedBy.length > 0 && (
        <p className="text-warning-text">
          Bloqué par <TicketLinks tickets={blockedBy} />
        </p>
      )}
      {awaitingAnswer.length > 0 && (
        <p className="text-warning-text">
          Il manque ta réponse sur <TicketLinks tickets={awaitingAnswer} />
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2">
        {action !== null && <ActionButton action={action} reference={reference} variant={whoActs === "human" ? "default" : "outline"} />}
        <Button asChild variant={action === null ? "outline" : "ghost"} size="sm">
          <GithubLink url={url} label={`GitHub ↗ ${reference}`}>
            GitHub ↗
          </GithubLink>
        </Button>
      </div>
    </li>
  );
}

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
  if (target.kind === "launch") return <LaunchButton request={target.request} label={label} reference={reference} variant={variant} />;
  return (
    <Button variant={variant} size="sm" aria-label={accessibleName} onClick={() => openThread(target.threadId, target.place)}>
      {label}
    </Button>
  );
}

/** Lance l'étape, puis ouvre son thread. Un refus se dit hors de la carte, qui peut changer de place ou disparaître avec lui. */
function LaunchButton({ request, label, reference, variant }: { request: LaunchRequest; label: string; reference: string; variant: "default" | "outline" }) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const openThread = useOpenThread();
  const [launching, setLaunching] = useState(false);
  const refuse = (reason: string) => toast.error(`${reference} n'est pas lancé : ${reason}`);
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
    <Button variant={variant} size="sm" aria-label={`${shownLabel} ${reference}`} disabled={launching} onClick={() => void launch()}>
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

const Notice = ({ role, children }: { role: "alert" | "status"; children: ReactNode }) => (
  <p role={role} className="rounded-lg bg-surface-attention px-3 py-2.5 text-warning-text">
    {children}
  </p>
);

const formatTime = (time: number) => new Date(time).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
