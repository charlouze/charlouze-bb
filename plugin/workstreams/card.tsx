// Ce que les vues du dashboard et la page d'un chantier ont en commun : le cadre et le contenu d'une carte, son action et ses liens.
import { createContext, useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { errorMessage } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import { useOpenThread } from "../thread-arrival";
import type { Action, LaunchTarget, TicketLink, WhoActs, WithdrawTarget, Workstream } from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";

export const WHO_ACTS: Record<WhoActs, { name: string; tone: "attention" | "inProgress" | "neutral" }> = {
  human: { name: "À toi", tone: "attention" },
  agent: { name: "Agent", tone: "inProgress" },
  waiting: { name: "Attente", tone: "neutral" },
};

/** Ce que montre une carte ; un thread sans chantier commencé n'a pas de `brokenOff`. */
type TaggedCard = Pick<Workstream, "whoActs" | "stepName"> & Partial<Pick<Workstream, "brokenOff">>;
/** L'étiquette qui dit l'étape, là où la vue mêle les étapes. */
export const stepTag = ({ stepName, brokenOff }: TaggedCard) => (brokenOff ? `Échec · ${brokenOff.toLowerCase()}` : stepName);
/** L'étiquette qui dit qui doit agir, là où la colonne dit l'étape. */
export const whoActsTag = ({ whoActs, brokenOff }: TaggedCard) => (brokenOff ? "Échec" : WHO_ACTS[whoActs].name);

/** Le chantier ouvert, et de quoi en ouvrir un, pour les cartes de toutes les vues. */
export const WorkstreamOpening = createContext<{ openedId: string | null; open: (id: string) => void }>({ openedId: null, open: () => {} });

export const FoldButton = ({ open, onToggle, className, children }: { open: boolean; onToggle: () => void; className?: string; children: ReactNode }) => (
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
export function WorkstreamTitle({ id, title }: { id: string; title: string }) {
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
export const CARD = "relative rounded-lg border border-border bg-card has-aria-[current=true]:border-foreground";

/** Une ligne d'une liste. `mark` : le signe de son état, que dit aussi son texte. */
export const RowFrame = ({ mark, tags, title, button, children }: { mark?: string; tags?: ReactNode; title: ReactNode; button?: ReactNode; children: ReactNode }) => (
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

export const GroupTitle = ({ name, count }: { name: string; count?: ReactNode }) => (
  <h2 className="font-semibold">
    <Counted name={name} count={count} />
  </h2>
);

export const Counted = ({ name, count }: { name: string; count?: ReactNode }) => (
  <span className="py-1">
    {name} <span className="font-normal text-muted-foreground">{count}</span>
  </span>
);

/** Ce que disent d'un chantier sa carte et sa page. `heading` : à gauche de l'étiquette ; `children` : son titre. */
export function WorkstreamSummary({ workstream, tag, heading, children }: { workstream: Workstream; tag: string; heading: ReactNode; children: ReactNode }) {
  const { reference, detail, usageLimitRetryAt, whoActs, brokenOff, action, secondAction, url } = workstream;
  return (
    <>
      <div className="flex w-full items-center gap-2">
        {heading}
        <span className="ml-auto shrink-0">
          <Tag tone={brokenOff === null ? WHO_ACTS[whoActs].tone : "failure"}>{tag}</Tag>
        </span>
      </div>
      {children}
      <UsageLimit retryAt={usageLimitRetryAt} />
      <LaunchQueueRank workstream={workstream} />
      {detail !== null && <p className="text-muted-foreground">{detail}</p>}
      <HoldingTickets workstream={workstream} />
      <div className="relative mt-auto flex flex-wrap gap-2">
        {action !== null && <ActionButton action={action} reference={reference} variant={whoActs === "human" ? "default" : "outline"} />}
        {/* Trois boutons ne tiennent pas dans une colonne. */}
        {secondAction !== null ? (
          <ActionButton action={secondAction} reference={reference} variant="outline" />
        ) : (
          <GithubButton url={url} reference={reference} variant={action === null ? "outline" : "ghost"} />
        )}
      </div>
    </>
  );
}

/** « 14 h 30 », et le jour si ce n'est pas aujourd'hui. */
function formatRetryAt(retryAt: number): string {
  const date = new Date(retryAt);
  const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ");
  return date.toDateString() === new Date().toDateString() ? `à ${time}` : `le ${date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} à ${time}`;
}

/** Qu'un thread attend une limite d'usage, et l'heure où bb le relancera ; rien s'il n'attend pas. */
export const UsageLimit = ({ retryAt }: { retryAt: number | null }) =>
  retryAt !== null && <p className="text-muted-foreground">Limite d'usage atteinte · bb relance {formatRetryAt(retryAt)}</p>;

/** Le rang d'un chantier en file, et ce qui l'empêche de partir, sauf si c'est le ticket qui le bloque, déjà dit à part ; rien s'il n'est pas en file. */
export const LaunchQueueRank = ({ workstream: { queued, blockedBy } }: { workstream: Workstream }) =>
  queued !== null && <p className="text-muted-foreground">{[`En file au rang ${queued.rank}`, ...(queued.reason === null || blockedBy.length > 0 ? [] : [queued.reason])].join(" · ")}</p>;

/** Les tickets qui bloquent un chantier, et ceux où il manque une réponse de l'humain. */
export const HoldingTickets = ({ workstream: { blockedBy, awaitingAnswer } }: { workstream: Workstream }) => (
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

export const GithubButton = ({ url, reference, variant }: { url: string; reference: string; variant: "outline" | "ghost" }) => (
  <Button asChild variant={variant} size="sm">
    <GithubLink url={url} label={`GitHub ↗ ${reference}`}>
      GitHub ↗
    </GithubLink>
  </Button>
);

export function ActionButton({ action: { label, target }, reference, variant }: { action: Action; reference: string; variant: "default" | "outline" }) {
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
  if (target.kind === "withdraw") return <WithdrawButton target={target} label={label} reference={reference} variant={variant} />;
  return (
    <Button variant={variant} size="sm" aria-label={accessibleName} onClick={() => openThread(target.threadId, target.place)}>
      {label}
    </Button>
  );
}

interface RequestButtonProps<Target> {
  target: Target;
  label: string;
  reference: string;
  variant: "default" | "outline";
}
/** Lance l'étape, puis ouvre son thread ; mise en file, elle n'en a pas encore, et l'humain reste où il est. Un refus se dit hors de la carte, qui peut changer de place ou disparaître avec lui. */
function LaunchButton({ target: { request }, label, reference, variant }: RequestButtonProps<LaunchTarget>) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const openThread = useOpenThread();
  const [launching, setLaunching] = useState(false);
  const refuse = (reason: string) => toast.error(`${"workstreamId" in request ? reference : "Le tri"} n'est pas lancé : ${reason}`);
  const launch = async () => {
    setLaunching(true);
    try {
      const result = await rpc.call("launchStep", request);
      if (result.kind === "launched") openThread(result.threadId, "conversation");
      else if (result.kind === "queued") toast.success(`${reference} est en file`);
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

function WithdrawButton({ target: { withdrawal }, label, reference, variant }: RequestButtonProps<WithdrawTarget>) {
  const rpc = useRpc<typeof workstreamsRpcContract>();
  const withdraw = () => rpc.call("withdrawLaunch", withdrawal).catch((cause: unknown) => toast.error(`${reference} n'est pas retiré de la file : ${errorMessage(cause)}`));
  return (
    <Button variant={variant} size="sm" aria-label={`${label} ${reference}`} onClick={() => void withdraw()}>
      {label}
    </Button>
  );
}

export const TicketLinks = ({ tickets }: { tickets: TicketLink[] }) =>
  tickets.map(({ reference, url }, index) => (
    <span key={url}>
      {index > 0 && ", "}
      <GithubLink url={url} className="underline underline-offset-2">
        {reference}
      </GithubLink>
    </span>
  ));

// Le reste des attributs vient de `Button`, qui habille ce lien.
export const GithubLink = ({ url, label, children, ...props }: { url: string; label?: string; className?: string; children: ReactNode }) => (
  <a {...props} href={url} target="_blank" rel="noreferrer" aria-label={label}>
    {children}
  </a>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

export const Notice = ({ role, children }: { role: "alert" | "status"; children: ReactNode }) => (
  <p role={role} className="rounded-lg bg-surface-attention px-3 py-2.5 text-warning-text">
    {children}
  </p>
);
