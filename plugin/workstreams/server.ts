// Le serveur du dashboard : il dit quels projets de bb lire, garde en mémoire la dernière lecture de chacun, et décide quand GitHub se
// relit ; `threads.ts` suit les threads. Il ne tient aucune règle des chantiers, que le lecteur porte, et ne stocke rien : un
// redémarrage relit tout.
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import type { SittingExpectation } from "../sitting";
import { DASHBOARD_CHANGED } from "./channel";
import type { Repository } from "./host-contract";
import { isAttachedTo, readDashboard, type DashboardProject, type ProjectReading } from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";
import { followThreads, type FollowedThreads, type TimelineRow } from "./threads";

/** Une lecture plus récente sert à tous les écrans. */
const FRESH_MS = 30_000;

type LastReading = Pick<DashboardProject, "lastReading" | "readAt" | "failure">;
interface CachedProject extends LastReading {
  repositoryName: string;
  inProgress: boolean;
  /** Un thread rattaché s'est arrêté depuis le début de la dernière lecture : elle ne dit peut-être pas ce qu'il vient de faire. */
  outdated: boolean;
  /** La fin de la dernière tentative, réussie ou non : un projet qui met longtemps à échouer ne se relit pas aussitôt. */
  triedAt: number;
}

/** `readProject` lit un dépôt sur la machine `hostId`, `readTimeline` tout le timeline d'un thread, et `readSittingExpectation` ce qu'une séance y attend. */
export function serveWorkstreams(
  bb: BbPluginApi,
  readProject: (repository: Repository, hostId: string) => Promise<ProjectReading>,
  readTimeline: (threadId: string) => Promise<TimelineRow[]>,
  readSittingExpectation: (threadId: string) => Promise<SittingExpectation>,
): Pick<FollowedThreads, "sittingChanged"> & { handlers: PluginRpcHandlers<typeof workstreamsRpcContract> } {
  const readings = new Map<string, CachedProject>();
  const signal = () => bb.realtime.publish(DASHBOARD_CHANGED, {});
  const { list: listThreads, sittingChanged } = followThreads(bb, readTimeline, readSittingExpectation, {
    onChange: signal,
    // GitHub ne se relit qu'à la prochaine demande : page fermée, rien ne part.
    onStop: async (threadId) => {
      const threads = await listThreads();
      for (const [id, reading] of readings) if (isAttachedTo({ id, repositoryName: reading.repositoryName }, threadId, threads)) reading.outdated = true;
    },
  });

  const read = async (current: CachedProject, projectName: string, repository: Repository, hostId: string) => {
    current.inProgress = true;
    current.outdated = false;
    const reading = await readProject(repository, hostId).catch((cause: unknown): ProjectReading => {
      bb.log.warn(`Projet ${projectName} illisible : ${errorMessage(cause)}`);
      return { kind: "failed", failure: "unknown" };
    });
    current.inProgress = false;
    current.triedAt = Date.now();
    if (reading.kind === "failed") current.failure = reading.failure;
    else Object.assign(current, { lastReading: reading, readAt: current.triedAt, failure: null });
    signal();
  };

  const handlers: PluginRpcHandlers<typeof workstreamsRpcContract> = {
    // La vue part sans attendre GitHub : chaque lecture finie prévient l'app, qui la redemande.
    getDashboard: async () => {
      const [projects, threads] = await Promise.all([bb.sdk.projects.list(), listThreads()]);
      const shown = projects.flatMap(({ id, name, gitRemoteUrl, sources }): DashboardProject[] => {
        const repository = githubRepository(gitRemoteUrl);
        const source = sources.find(({ isDefault }) => isDefault) ?? sources[0];
        if (repository === null || source === undefined) return [];
        const repositoryName = `${repository.owner}/${repository.name}`;
        const current = readings.get(id) ?? { repositoryName, lastReading: null, readAt: null, failure: null, inProgress: false, outdated: false, triedAt: -Infinity };
        readings.set(id, current);
        if (!current.inProgress && (current.outdated || Date.now() - current.triedAt > FRESH_MS)) void read(current, name, repository, source.hostId);
        const { lastReading, readAt, failure } = current;
        return [{ id, name, repositoryName, lastReading, readAt, failure }];
      });
      return readDashboard(shown, threads);
    },
  };
  return { handlers, sittingChanged };
}

/** Le dépôt de GitHub auquel mène ce remote, en HTTPS ou en SSH, ou `null` s'il est ailleurs. shortcut: ni GitHub Enterprise, ni alias SSH ; à étendre si un projet en a besoin. */
function githubRepository(remoteUrl: string | null): Repository | null {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remoteUrl ?? "");
  return match === null ? null : { owner: match[1]!, name: match[2]! };
}
