// Les files des projets, en mémoire : un redémarrage les vide. Ce module fait passer les lancements un à la fois par projet, ceux que
// l'humain demande comme ceux de la file ; le lecteur dit ce qui part, ce qui attend et dans quel ordre.
import type { DashboardProject, DashboardThread, LaunchRequest, LaunchResult, QueuedLaunch, Withdrawal } from "./model";
import { readLaunch, readLaunchQueue, type AllowedLaunch } from "./reader";

/** Quand une lecture de GitHub ou bb retient un départ, page fermée, rien d'autre ne le retenterait. */
const RETRY_MS = 5 * 60_000;

/** Un projet et ses threads, relus à l'instant, et de quoi y créer un thread. */
export interface UpToDateProject {
  project: DashboardProject;
  threads: DashboardThread[];
  /** `request` : la demande que mène `launch`. */
  createThread: (launch: AllowedLaunch, request: LaunchRequest) => Promise<Exclude<LaunchResult, { kind: "queued" }>>;
}
export interface LaunchQueues {
  /** Dans l'ordre des lancements. */
  of: (projectId: string) => QueuedLaunch[];
  /** Lance, met en file ou refuse. */
  request: (request: LaunchRequest) => Promise<LaunchResult>;
  withdraw: (withdrawal: Withdrawal) => void;
  /** À dire après chaque lecture du projet : sort de la file ce qui n'a plus à y être, puis fait partir le premier qui le peut. Ne rejette jamais. */
  advance: (projectId: string) => Promise<void>;
  /** À dire quand les threads ont changé, sans rien relire : sort de la file ce qui n'a plus à y être, et la fait avancer si la place paraît libre. */
  threadsChanged: (project: DashboardProject, threads: DashboardThread[]) => void;
  /** Plus rien ne part. */
  dispose: () => void;
}

/** `readUpToDate` : `null` quand le projet n'est plus au dashboard. */
export function keepLaunchQueues(readUpToDate: (projectId: string) => Promise<UpToDateProject | null>, { onChange, onError }: { onChange: () => void; onError: (cause: unknown) => void }): LaunchQueues {
  const launchQueues = new Map<string, QueuedLaunch[]>();
  /** Par projet, la fin de son dernier passage demandé. */
  const passes = new Map<string, Promise<unknown>>();
  const retries = new Map<string, NodeJS.Timeout>();
  /** Les projets dont le passage de la file attend sa lecture. */
  const reading = new Set<string>();
  let disposed = false;

  const of = (projectId: string) => launchQueues.get(projectId) ?? [];
  const replace = (projectId: string, next: QueuedLaunch[]) => {
    launchQueues.set(projectId, next);
    onChange();
  };
  const remove = (projectId: string, workstreamIds: string[]) => {
    const next = of(projectId).filter(({ request }) => !workstreamIds.includes(request.workstreamId));
    if (next.length < of(projectId).length) replace(projectId, next);
  };
  /** Le suivant voit ainsi le thread qu'a créé le précédent. */
  const inTurn = <Result>(projectId: string, pass: () => Promise<Result>): Promise<Result> => {
    const next = (passes.get(projectId) ?? Promise.resolve()).then(pass);
    passes.set(projectId, next.catch(() => {}));
    return next;
  };
  const retryLater = (projectId: string) => {
    clearTimeout(retries.get(projectId));
    if (!disposed) retries.set(projectId, setTimeout(() => void advance(projectId), RETRY_MS));
  };

  /** Rend le chantier parti et son thread, ou `null`. */
  const advanceNow = async (projectId: string): Promise<{ workstreamId: string; threadId: string } | null> => {
    clearTimeout(retries.get(projectId));
    if (disposed || of(projectId).length === 0) return null;
    reading.add(projectId);
    const upToDate = await readUpToDate(projectId).finally(() => reading.delete(projectId));
    if (upToDate === null || disposed) return null;
    const { project, threads, createThread } = upToDate;
    const { leaving, next } = readLaunchQueue(project, threads);
    remove(projectId, leaving.map(({ workstreamId }) => workstreamId));
    if (next === null) {
      if (project.failure !== null) retryLater(projectId);
      return null;
    }
    const { workstreamId } = next.request;
    const result = await createThread(next.launch, next.request);
    if (result.kind === "launched") {
      remove(projectId, [workstreamId]);
      return { workstreamId, threadId: result.threadId };
    }
    replace(projectId, of(projectId).map((known) => (known.request.workstreamId === workstreamId ? { ...known, refusal: result.reason } : known)));
    retryLater(projectId);
    return null;
  };
  const advance = (projectId: string) =>
    inTurn(projectId, () => advanceNow(projectId)).then(
      () => {},
      (cause: unknown) => {
        retryLater(projectId);
        onError(cause);
      },
    );

  return {
    of,
    request: (request) =>
      inTurn(request.projectId, async () => {
        const { projectId } = request;
        const upToDate = await readUpToDate(projectId);
        if (upToDate === null) return { kind: "refused", reason: "son projet n'est plus au dashboard" };
        const permission = readLaunch(upToDate.project, upToDate.threads, request);
        if (permission.kind === "refused") return permission;
        if (permission.kind === "allowed") return upToDate.createThread(permission, request);
        if (!("workstreamId" in request)) throw new Error("un tri n'entre pas en file");
        const { workstreamId } = request;
        if (!of(projectId).some((known) => known.request.workstreamId === workstreamId)) replace(projectId, [...of(projectId), { request, refusal: null }]);
        // La place peut être libre : il a alors attendu pour ne passer devant personne, et le premier part, lui peut-être.
        const launched = await advanceNow(projectId).catch(onError);
        return launched?.workstreamId === workstreamId ? { kind: "launched", threadId: launched.threadId } : { kind: "queued" };
      }),
    withdraw: ({ projectId, workstreamId }) => remove(projectId, [workstreamId]),
    // Ce passage va juger la lecture qui vient d'aboutir : un second referait aussitôt ce que bb viendrait de refuser.
    advance: async (projectId) => {
      if (!reading.has(projectId)) await advance(projectId);
    },
    threadsChanged: (project, threads) => {
      const { leaving, next } = readLaunchQueue(project, threads);
      remove(project.id, leaving.map(({ workstreamId }) => workstreamId));
      // Refusé par bb, il attend une lecture ou son délai : chaque changement d'un thread le retenterait sinon.
      if (next !== null && !of(project.id).some(({ request, refusal }) => request.workstreamId === next.request.workstreamId && refusal !== null)) void advance(project.id);
    },
    dispose: () => {
      disposed = true;
      retries.forEach((timer) => clearTimeout(timer));
    },
  };
}
