// Le Backlog : ses sections, son filtre par projet, et les tickets à trier de chaque projet.
import { useState, type ReactNode } from "react";
import { Content, Portal, Root, Trigger } from "@radix-ui/react-popover";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { counted } from "@/lib/counted";
import { ActionButton, Empty, FoldButton, GithubButton, Counted, HoldingTickets, LaunchQueueRank, RowFrame, TicketLinks, UsageLimit, WHO_ACTS, WorkstreamTitle } from "./card";
import { HeaderButtons, type ReadAddress } from "./navigation";
import type { DashboardView, ProjectTriage, Workstream } from "./reader";

/** Le paramètre d'adresse du filtre, répété pour chaque projet choisi. Sans lui, tous le sont ; vide, aucun ne l'est. */
const FILTER_PARAM = "projet";

export function Backlog({ view: { backlog, projects, firstReadingPending }, address: { search, changeSearch }, narrow }: { view: DashboardView; address: ReadAddress; narrow: boolean }) {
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

function BacklogRow({ workstream }: { workstream: Workstream }) {
  const { id, projectName, reference, title, detail, usageLimitRetryAt, action, url } = workstream;
  const outside = action?.target.kind === "github" ? " ↗" : "";
  return (
    <RowFrame
      tags={<Tag tone="neutral">{projectName}</Tag>}
      title={<WorkstreamTitle id={id} title={title} />}
      button={action === null ? <GithubButton url={url} reference={reference} variant="outline" /> : <ActionButton action={{ ...action, label: `${action.label}${outside}` }} reference={reference} variant="outline" />}
    >
      <p className="text-muted-foreground">{detail === null ? reference : `${reference} · ${detail}`}</p>
      <UsageLimit retryAt={usageLimitRetryAt} />
      <LaunchQueueRank workstream={workstream} />
      <HoldingTickets workstream={workstream} />
    </RowFrame>
  );
}

/** Les tickets à trier d'un projet, et l'action qui les trie tous ou mène au thread qui les trie. */
function ProjectTriageRow({ triage: { projectName, tickets, working, usageLimitRetryAt, whoActs, action }, narrow }: { triage: ProjectTriage; narrow: boolean }) {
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
      <UsageLimit retryAt={usageLimitRetryAt} />
      {tickets.length > 0 && (
        <p className="text-muted-foreground">
          <TicketLinks tickets={tickets} />
        </p>
      )}
    </RowFrame>
  );
}
