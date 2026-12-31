// Le serveur du dashboard : il dit quels projets de bb lire, garde en mémoire la dernière lecture de chacun, et décide quand GitHub se
// relit ; `threads.ts` suit les threads. Il ne tient aucune règle des chantiers, que le lecteur porte, lancements compris, et ne
// stocke rien : un redémarrage relit tout.
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import type { SittingExpectation } from "../sitting";
import { DASHBOARD_CHANGED } from "./channel";
import type { Repository } from "./host-contract";
import {
  concernsProject,
  mainTicketsWithSubTickets,
  readDashboard,
  readLaunch,
  readWorkstreamPage,
  type ClosedSubTickets,
  type ClosedSubTicketsReading,
  type DashboardProject,
  type LaunchRequest,
  type ProjectReading,
} from "./reader";
import type { LaunchResult, workstreamsRpcContract } from "./rpc-contract";
import { followThreads, type FollowedThreads, type TimelineRow } from "./threads";

/** Une lecture plus récente sert à tous les écrans. */
const FRESH_MS = 30_000;
/** Avec quoi part tout thread que lance le dashboard. Sans provider, bb prendrait le dernier choisi, et Codex n'interprète pas la commande. */
const LAUNCH_SETTINGS = { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "medium" };

type BbProject = Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["list"]>>[number];

type LastReading = Pick<DashboardProject, "lastReading" | "readAt" | "failure">;
interface CachedProject extends LastReading {
  repositoryName: string;
  /** Sa lecture en cours, ou `null`. */
  inProgress: Promise<void> | null;
  /** Un thread rattaché s'est arrêté depuis le début de la dernière lecture : elle ne dit peut-être pas ce qu'il vient de faire. */
  outdated: boolean;
  /** La fin de la dernière tentative, réussie ou non : un projet qui met longtemps à échouer ne se relit pas aussitôt. */
  triedAt: number;
}

/** Les sous-tickets fermés d'un chantier. */
interface CachedClosedSubTickets extends ClosedSubTickets {
  inProgress: boolean;
  /** L'heure de la lecture du projet qu'ils suivent, ou `null` avant leur première lecture. */
  projectReadAt: number | null;
}

/** Ce que rend GitHub d'un dépôt, lu sur la machine `hostId`. */
interface Github {
  readProject: (repository: Repository, hostId: string) => Promise<ProjectReading>;
  readClosedSubTickets: (repository: Repository, mainTickets: number[], hostId: string) => Promise<ClosedSubTicketsReading>;
}

/** `readTimeline` lit tout le timeline d'un thread, et `readSittingExpectation` ce qu'une séance y attend. */
export function serveWorkstreams(
  bb: BbPluginApi,
  { readProject, readClosedSubTickets }: Github,
  readTimeline: (threadId: string) => Promise<TimelineRow[]>,
  readSittingExpectation: (threadId: string) => Promise<SittingExpectation>,
): Pick<FollowedThreads, "sittingChanged"> & { handlers: PluginRpcHandlers<typeof workstreamsRpcContract> } {
  const readings = new Map<string, CachedProject>();
  /** Par projet et tickets principaux. */
  const closedSubTickets = new Map<string, CachedClosedSubTickets>();
  const signal = () => bb.realtime.publish(DASHBOARD_CHANGED, {});
  /** Par projet, la fin de son dernier lancement demandé. */
  const launches = new Map<string, Promise<unknown>>();
  const { list: listThreads, allSummarized, threadLaunched, sittingChanged } = followThreads(bb, readTimeline, readSittingExpectation, {
    onChange: signal,
    // GitHub ne se relit qu'à la prochaine demande : page fermée, rien ne part.
    onStop: async (threadId) => {
      const threads = await listThreads();
      for (const [id, reading] of readings) if (concernsProject({ id, repositoryName: reading.repositoryName }, threadId, threads)) reading.outdated = true;
    },
  });

  const read = async (current: CachedProject, projectName: string, repository: Repository, hostId: string) => {
    current.outdated = false;
    const reading = await readProject(repository, hostId).catch((cause: unknown): ProjectReading => {
      bb.log.warn(`Projet ${projectName} illisible : ${errorMessage(cause)}`);
      return { kind: "failed", failure: "unknown" };
    });
    current.inProgress = null;
    current.triedAt = Date.now();
    if (reading.kind === "failed") current.failure = reading.failure;
    else Object.assign(current, { lastReading: reading, readAt: current.triedAt, failure: null });
    signal();
  };

  /** Ce que le serveur sait d'un projet de bb, ou `null` s'il n'est pas sur GitHub ; `refresh` attend sa lecture en cours, sinon le relit si la dernière n'est plus fraîche. */
  const followProject = ({ id, name, gitRemoteUrl, sources }: BbProject) => {
    const repository = githubRepository(gitRemoteUrl);
    const source = sources.find(({ isDefault }) => isDefault) ?? sources[0];
    if (repository === null || source === undefined) return null;
    const repositoryName = `${repository.owner}/${repository.name}`;
    const current = readings.get(id) ?? { repositoryName, lastReading: null, readAt: null, failure: null, inProgress: null, outdated: false, triedAt: -Infinity };
    readings.set(id, current);
    const refresh = async () => {
      if (current.inProgress === null && (current.outdated || Date.now() - current.triedAt > FRESH_MS)) current.inProgress = read(current, name, repository, source.hostId);
      await current.inProgress;
    };
    return {
      repository,
      hostId: source.hostId,
      refresh,
      /** Attend une lecture à jour : celle en cours peut être déjà dépassée, la seconde demande la refait alors, et ne coûte rien sinon. */
      upToDate: async () => {
        await refresh();
        await refresh();
      },
      state: (): DashboardProject => ({ id, name, repositoryName, lastReading: current.lastReading, readAt: current.readAt, failure: current.failure }),
    };
  };

  const findProject = async (projectId: string) => {
    const bbProject = (await bb.sdk.projects.list()).find(({ id }) => id === projectId);
    return bbProject === undefined ? null : followProject(bbProject);
  };

  /** Ce que le serveur sait des sous-tickets fermés de ces tickets principaux ; les relit, sans attendre, quand leur projet a été relu depuis. */
  const followClosedSubTickets = ({ repository, hostId, state }: NonNullable<ReturnType<typeof followProject>>, mainTickets: number[]): ClosedSubTickets => {
    if (mainTickets.length === 0) return { tickets: [], failure: null };
    const { id, readAt: projectReadAt } = state();
    const key = `${id}/${mainTickets.join()}`;
    const current = closedSubTickets.get(key) ?? { tickets: null, failure: null, inProgress: false, projectReadAt: null };
    closedSubTickets.set(key, current);
    if (!current.inProgress && current.projectReadAt !== projectReadAt) {
      Object.assign(current, { inProgress: true, projectReadAt });
      void readClosedSubTickets(repository, mainTickets, hostId)
        .catch((cause: unknown): ClosedSubTicketsReading => {
          bb.log.warn(`Tickets fermés de ${key} illisibles : ${errorMessage(cause)}`);
          return { kind: "failed", failure: "unknown" };
        })
        .then((reading) => {
          Object.assign(current, { inProgress: false }, reading.kind === "failed" ? { failure: reading.failure } : { tickets: reading.tickets, failure: null });
          signal();
        });
    }
    return current;
  };

  const launch = async (request: LaunchRequest): Promise<LaunchResult> => {
    const { projectId } = request;
    const project = await findProject(projectId);
    if (project === null) return { kind: "refused", reason: "son projet n'est plus au dashboard" };
    // Les threads d'abord : l'un d'eux peut s'arrêter pendant ce temps, et rendre la lecture de GitHub dépassée.
    await allSummarized();
    await project.upToDate();
    const threads = await listThreads();
    const permission = readLaunch(project.state(), threads, request);
    if (permission.kind === "refused") return permission;
    const { message, threadTitle } = permission;
    let threadId: string;
    try {
      const created = await bb.sdk.threads.spawn({
        projectId,
        ...LAUNCH_SETTINGS,
        // Le dépôt principal du projet, et non un worktree.
        environment: { type: "host", hostId: project.hostId, workspace: { type: "unmanaged", path: null } },
        title: threadTitle,
        prompt: message,
      });
      threadId = created.id;
    } catch (cause) {
      const reason = errorMessage(cause);
      bb.log.warn(`Lancement refusé par bb : ${reason}`);
      return { kind: "refused", reason: `bb a refusé de créer le thread (${reason})` };
    }
    threadLaunched(threadId, message);
    return { kind: "launched", threadId };
  };

  const handlers: PluginRpcHandlers<typeof workstreamsRpcContract> = {
    // La vue part sans attendre GitHub : chaque lecture finie prévient l'app, qui la redemande.
    getDashboard: async () => {
      const [projects, threads] = await Promise.all([bb.sdk.projects.list(), listThreads()]);
      const followed = projects.flatMap((project) => followProject(project) ?? []);
      for (const { refresh } of followed) void refresh();
      return readDashboard(followed.map(({ state }) => state()), threads);
    },
    getWorkstreamPage: async ({ projectId, number }) => {
      const [project, threads] = await Promise.all([findProject(projectId), listThreads()]);
      if (project === null) return { kind: "gone" };
      void project.refresh();
      const state = project.state();
      return readWorkstreamPage(state, threads, number, followClosedSubTickets(project, mainTicketsWithSubTickets(state, number)));
    },
    // Un lancement à la fois par projet : le suivant voit le thread qu'a créé le précédent.
    launchStep: (request) => {
      const previous = launches.get(request.projectId) ?? Promise.resolve();
      const next = previous.then(() => launch(request));
      launches.set(request.projectId, next.catch(() => {}));
      return next;
    },
  };
  return { handlers, sittingChanged };
}

/** Le dépôt de GitHub auquel mène ce remote, en HTTPS ou en SSH, ou `null` s'il est ailleurs. shortcut: ni GitHub Enterprise, ni alias SSH ; à étendre si un projet en a besoin. */
function githubRepository(remoteUrl: string | null): Repository | null {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remoteUrl ?? "");
  return match === null ? null : { owner: match[1]!, name: match[2]! };
}
