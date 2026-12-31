// Le serveur du dashboard : il dit quels projets de bb lire, garde en mémoire la dernière lecture de chacun, et décide quand GitHub se
// relit. Il ne tient aucune règle des chantiers, que le lecteur porte, et ne stocke rien : un redémarrage relit tout.
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import { DASHBOARD_CHANGED } from "./channel";
import type { Repository } from "./host-contract";
import { readDashboard, type DashboardProject, type ProjectReading } from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";

/** Une lecture plus récente sert à tous les écrans. */
const FRESH_MS = 30_000;

type LastReading = Pick<DashboardProject, "lastReading" | "readAt" | "failure">;
interface CachedProject extends LastReading {
  inProgress: boolean;
  /** La fin de la dernière tentative, réussie ou non : un projet qui met longtemps à échouer ne se relit pas aussitôt. */
  triedAt: number;
}

/** `readProject` lit un dépôt sur la machine `hostId`. */
export function workstreamsHandlers(bb: BbPluginApi, readProject: (repository: Repository, hostId: string) => Promise<ProjectReading>): PluginRpcHandlers<typeof workstreamsRpcContract> {
  const readings = new Map<string, CachedProject>();

  const read = async (current: CachedProject, projectName: string, repository: Repository, hostId: string) => {
    current.inProgress = true;
    const reading = await readProject(repository, hostId).catch((cause: unknown): ProjectReading => {
      bb.log.warn(`Projet ${projectName} illisible : ${errorMessage(cause)}`);
      return { kind: "failed", failure: "unknown" };
    });
    current.inProgress = false;
    current.triedAt = Date.now();
    if (reading.kind === "failed") current.failure = reading.failure;
    else Object.assign(current, { lastReading: reading, readAt: current.triedAt, failure: null });
    bb.realtime.publish(DASHBOARD_CHANGED, {});
  };

  return {
    // La vue part sans attendre GitHub : chaque lecture finie prévient l'app, qui la redemande.
    getDashboard: async () => {
      const projects = await bb.sdk.projects.list();
      const shown = projects.flatMap(({ id, name, gitRemoteUrl, sources }): DashboardProject[] => {
        const repository = githubRepository(gitRemoteUrl);
        const source = sources.find(({ isDefault }) => isDefault) ?? sources[0];
        if (repository === null || source === undefined) return [];
        const current = readings.get(id) ?? { lastReading: null, readAt: null, failure: null, inProgress: false, triedAt: -Infinity };
        readings.set(id, current);
        if (!current.inProgress && Date.now() - current.triedAt > FRESH_MS) void read(current, name, repository, source.hostId);
        const { lastReading, readAt, failure } = current;
        return [{ id, name, lastReading, readAt, failure }];
      });
      return readDashboard(shown);
    },
  };
}

/** Le dépôt de GitHub auquel mène ce remote, en HTTPS ou en SSH, ou `null` s'il est ailleurs. shortcut: ni GitHub Enterprise, ni alias SSH ; à étendre si un projet en a besoin. */
function githubRepository(remoteUrl: string | null): Repository | null {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remoteUrl ?? "");
  return match === null ? null : { owner: match[1]!, name: match[2]! };
}
