// Le serveur du dashboard : il dit quels projets de bb lire, garde en mémoire la dernière lecture de chacun, et décide quand GitHub se
// relit, page fermée comprise ; `threads.ts` suit les threads, et `launch-queue.ts` tient les files. Lire un projet peut donc archiver
// les threads de ses chantiers finis, puis lancer une étape que l'humain y a mise en file ; et tout lancement archive les autres threads de
// son chantier. Il ne tient aucune règle des chantiers, que le lecteur porte, lancements et archivage compris, et ne stocke l'état
// d'aucun : un redémarrage relit tout, mais vide les files ; seule reste, dans bb, la marque des threads que l'humain a désarchivés.
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import { errorMessage } from "../lib/error-message";
import type { SittingExpectation } from "../sitting";
import { DASHBOARD_CHANGED } from "./channel";
import type { RemoteReading, Repository } from "./host-contract";
import { keepLaunchQueues, type UpToDateProject } from "./launch-queue";
import type { ClosedNumbers, ClosedSubTickets, ClosedSubTicketsReading, DashboardProject, DashboardThread, LaunchRequest, NumbersReading, ProjectReading, WorkstreamLaunchRequest } from "./model";
import {
  closedNumbersToRead,
  concernsProject,
  mainTicketsWithSubTickets,
  openNumbers,
  readDashboard,
  readWorkstreamPage,
  threadsLeftByLaunch,
  threadsOfFinishedWorkstreams,
  type AllowedLaunch,
} from "./reader";
import type { workstreamsRpcContract } from "./rpc-contract";
import { followThreads, type FollowedThreads, type TimelineRow } from "./threads";

/** Une lecture plus récente sert à tous les écrans. */
const FRESH_MS = 30_000;
/** Avec quoi part tout thread que lance le dashboard. Sans provider, bb prendrait le dernier choisi, et Codex n'interprète pas la commande. */
const LAUNCH_SETTINGS = { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "medium" };

type BbProject = Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["list"]>>[number];

type LastReading = Pick<DashboardProject, "lastReading" | "readAt" | "failure">;
interface CachedProject extends LastReading, Pick<DashboardProject, "outdated"> {
  repositoryName: string;
  /** Sa lecture en cours, ou `null`. */
  inProgress: Promise<void> | null;
  /** Un thread rattaché s'est arrêté depuis le début de la dernière lecture, même si elle a échoué : la prochaine demande le relit. */
  toReread: boolean;
  /** La fin de la dernière tentative, réussie ou non, archivage compris : un projet qui met longtemps à échouer ou à archiver ne se relit pas aussitôt. */
  triedAt: number;
  /** Ce qui est lu comme fermé le reste d'une lecture du projet à l'autre, tant que rien ne se rouvre. */
  closed: ClosedNumbers;
  /** La lecture de numéros fermés en cours, ou `null`. */
  closedNumbersInProgress: Promise<void> | null;
  /** Les numéros demandés depuis la dernière lecture du projet : introuvables ou en échec, ils attendent la suivante. */
  askedNumbers: Set<number>;
}

/** Les sous-tickets fermés d'un chantier. */
interface CachedClosedSubTickets extends ClosedSubTickets {
  inProgress: boolean;
  /** L'heure de la lecture du projet qu'ils suivent, ou `null` avant leur première lecture. */
  projectReadAt: number | null;
}

/** Le remote d'un dépôt dont bb n'en connaît pas. */
interface CachedRemote {
  url: string | null;
  /** Sa lecture en cours, ou `null`. */
  inProgress: Promise<void> | null;
  /** La fin de la dernière tentative, réussie ou non. */
  triedAt: number;
}

/** Ce que l'entrée hôte lit sur la machine `hostId` : le remote du dépôt qui est à ce chemin, et ce que GitHub rend d'un dépôt. */
interface ProjectHost {
  readRemote: (path: string, hostId: string) => Promise<RemoteReading>;
  readProject: (repository: Repository, hostId: string) => Promise<ProjectReading>;
  readClosedSubTickets: (repository: Repository, mainTickets: number[], hostId: string) => Promise<ClosedSubTicketsReading>;
  readNumbers: (repository: Repository, numbers: number[], hostId: string) => Promise<NumbersReading>;
}

/** `readTimeline` lit tout le timeline d'un thread, et `readSittingExpectation` ce qu'une séance y attend. */
export function serveWorkstreams(
  bb: BbPluginApi,
  { readRemote, readProject, readClosedSubTickets, readNumbers }: ProjectHost,
  readTimeline: (threadId: string) => Promise<TimelineRow[]>,
  readSittingExpectation: (threadId: string) => Promise<SittingExpectation>,
): Pick<FollowedThreads, "sittingChanged"> & { handlers: PluginRpcHandlers<typeof workstreamsRpcContract> } {
  /** Par source d'un projet. */
  const remotes = new Map<string, CachedRemote>();
  const readings = new Map<string, CachedProject>();
  /** Par projet et tickets principaux. */
  const closedSubTickets = new Map<string, CachedClosedSubTickets>();
  /** Le plugin arrêté, une lecture peut encore finir : bb refuse alors tout appel. */
  let disposed = false;
  const signal = () => {
    if (!disposed) bb.realtime.publish(DASHBOARD_CHANGED, {});
  };
  /** Cette lecture de GitHub ; si elle rejette, un échec sans raison connue, que `warning` annonce dans le journal. */
  const orUnknownFailure = <Reading>(reading: Promise<Reading>, warning: string) =>
    reading.catch((cause: unknown) => {
      bb.log.warn(`${warning} : ${errorMessage(cause)}`);
      return { kind: "failed" as const, failure: "unknown" as const };
    });
  const warnUnfinished = (cause: unknown) => {
    if (!disposed) bb.log.warn(`Passage sur un projet interrompu : ${errorMessage(cause)}`);
  };
  const { list: listThreads, allSummarized, threadLaunched, sittingChanged, archive: archiveThreads } = followThreads(bb, readTimeline, readSittingExpectation, {
    onChange: () => {
      signal();
      void recheckLaunchQueues().catch(warnUnfinished);
    },
    onStop: (threadId, threads) => {
      for (const [id, reading] of readings) if (concernsProject({ id, repositoryName: reading.repositoryName }, threadId, threads)) Object.assign(reading, { toReread: true, outdated: true });
      void rereadAfterStop(threadId, threads).catch(warnUnfinished);
    },
  });

  /** Relit les projets que concerne ce thread, même jamais lus encore : un projet lu fait avancer sa file. */
  const rereadAfterStop = async (threadId: string, threads: DashboardThread[]) => {
    await Promise.all(
      (await bb.sdk.projects.list()).map(async (known) => {
        await refreshRemote(known);
        const project = followProject(known);
        if (project !== null && concernsProject(project.state(), threadId, threads)) void project.upToDate();
      }),
    );
  };

  /** Un thread a pu prendre un chantier en file, ou libérer la place sans que bb dise son arrêt : archivé, supprimé, ou que bb ne relancera pas. */
  const recheckLaunchQueues = async () => {
    if (![...readings.keys()].some((id) => launchQueues.of(id).length > 0)) return;
    const [projects, threads] = await Promise.all([bb.sdk.projects.list(), listThreads()]);
    for (const project of projects.flatMap((known) => followProject(known) ?? [])) launchQueues.threadsChanged(project.state(), threads);
  };

  const read = async (current: CachedProject, { id: projectId, name: projectName }: Pick<BbProject, "id" | "name">, repository: Repository, hostId: string) => {
    current.toReread = false;
    const reading = await orUnknownFailure(readProject(repository, hostId), `Projet ${projectName} illisible`);
    if (reading.kind === "failed") current.failure = reading.failure;
    else {
      Object.assign(current, { lastReading: reading, readAt: Date.now(), failure: null, outdated: current.toReread });
      if (reading.kind === "read") {
        // Un ticket rouvert se relira s'il se referme. shortcut: rouvert et refermé entre deux lectures, il garde sa première date ; à relire si cela gêne.
        const open = openNumbers(reading);
        current.closed.found = current.closed.found.filter(({ number }) => !open.has(number));
      }
      current.closed.failure = null;
      current.askedNumbers.clear();
    }
    signal();
    // Avant la file, et avant que la lecture soit finie : ce qui l'attend, un départ compris, passe après l'archivage, un seul à la fois par projet.
    if (reading.kind !== "failed") await archiveFinished(projectId).catch(warnUnfinished);
    // La fraîcheur se compte d'ici : un long archivage ferait sinon relire GitHub à ce qui l'attendait.
    current.triedAt = Date.now();
    current.inProgress = null;
    // Après un échec aussi : rien ne part, mais la file saura réessayer.
    void launchQueues.advance(projectId);
  };

  /** Attend le remote d'un projet dont bb n'en connaît pas, relu s'il n'est plus frais : `followProject` ne voit que celui déjà lu. Une fois sur GitHub il ne se relit plus : comme celui que connaît bb, il est tenu pour stable. */
  const refreshRemote = async ({ name, gitRemoteUrl, sources }: BbProject) => {
    const source = mainSource(sources);
    if (gitRemoteUrl !== null || source === undefined) return;
    const current = remotes.get(remoteKey(source)) ?? { url: null, inProgress: null, triedAt: -Infinity };
    remotes.set(remoteKey(source), current);
    if (githubRepository(current.url) !== null) return;
    const readUrl = async () => {
      const reading = await readRemote(source.path, source.hostId).catch((cause: unknown): RemoteReading => ({ kind: "failed", reason: errorMessage(cause) }));
      if (reading.kind === "failed") bb.log.warn(`Remote de ${name} illisible : ${reading.reason}`);
      else current.url = reading.url;
      current.inProgress = null;
      current.triedAt = Date.now();
      // Le projet vient d'arriver au dashboard : l'app le redemande, et le fait lire.
      if (githubRepository(current.url) !== null) signal();
    };
    if (current.inProgress === null && Date.now() - current.triedAt > FRESH_MS) current.inProgress = readUrl();
    await current.inProgress;
  };

  /** Ce que le serveur sait d'un projet de bb, ou `null` s'il n'est pas sur GitHub, ou pas encore connu pour y être (`refreshRemote`) ; `refresh` attend sa lecture en cours et l'archivage qui la suit, sinon le relit si la dernière n'est plus fraîche. */
  const followProject = ({ id, name, gitRemoteUrl, sources }: BbProject) => {
    const source = mainSource(sources);
    if (source === undefined) return null;
    const repository = githubRepository(gitRemoteUrl ?? remotes.get(remoteKey(source))?.url ?? null);
    if (repository === null) return null;
    const repositoryName = `${repository.owner}/${repository.name}`;
    const current = readings.get(id) ?? { repositoryName, lastReading: null, readAt: null, failure: null, inProgress: null, toReread: false, outdated: false, triedAt: -Infinity, closed: { found: [], inProgress: false, failure: null }, closedNumbersInProgress: null, askedNumbers: new Set<number>() };
    readings.set(id, current);
    const refresh = async () => {
      if (current.inProgress === null && (current.toReread || Date.now() - current.triedAt > FRESH_MS)) current.inProgress = read(current, { id, name }, repository, source.hostId);
      await current.inProgress;
    };
    const state = (): DashboardProject => ({ id, name, repositoryName, lastReading: current.lastReading, readAt: current.readAt, failure: current.failure, outdated: current.outdated, closed: current.closed, queuedLaunches: launchQueues.of(id) });
    /** Lit les numéros fermés que demande le lecteur, puis ceux auxquels ils mènent. */
    const readClosedNumbers = async (threads: DashboardThread[]) => {
      // Une lecture en cours peut venir d'une liste de threads plus ancienne : la suivante la complète.
      while (current.closedNumbersInProgress !== null) await current.closedNumbersInProgress;
      const { closed, askedNumbers } = current;
      const toRead = () => closedNumbersToRead(state(), threads).filter((number) => !askedNumbers.has(number));
      // Après un échec, tout attend la prochaine lecture du projet, qui l'efface.
      if (closed.failure !== null || toRead().length === 0) return;
      closed.inProgress = true;
      current.closedNumbersInProgress = (async () => {
        for (let numbers = toRead(); numbers.length > 0 && closed.failure === null; numbers = toRead()) {
          for (const number of numbers) askedNumbers.add(number);
          const reading = await orUnknownFailure(readNumbers(repository, numbers, source.hostId), `Numéros fermés de ${name} illisibles`);
          if (reading.kind === "failed") closed.failure = reading.failure;
          else closed.found.push(...reading.found.filter(({ closedAt }) => closedAt !== null));
        }
        closed.inProgress = false;
        current.closedNumbersInProgress = null;
        signal();
      })();
      await current.closedNumbersInProgress;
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
      readClosedNumbers,
      state,
    };
  };

  const findProject = async (projectId: string) => {
    const bbProject = (await bb.sdk.projects.list()).find(({ id }) => id === projectId);
    if (bbProject === undefined) return null;
    await refreshRemote(bbProject);
    return followProject(bbProject);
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
      void orUnknownFailure(readClosedSubTickets(repository, mainTickets, hostId), `Tickets fermés de ${key} illisibles`).then((reading) => {
        Object.assign(current, { inProgress: false }, reading.kind === "failed" ? { failure: reading.failure } : { tickets: reading.tickets, failure: null });
        signal();
      });
    }
    return current;
  };

  const readUpToDate = async (projectId: string): Promise<UpToDateProject | null> => {
    const project = await findProject(projectId);
    if (project === null) return null;
    // Les threads d'abord : l'un d'eux peut s'arrêter pendant ce temps, et rendre la lecture de GitHub dépassée.
    await allSummarized();
    await project.upToDate();
    // Puis leur état, lu en dernier : à l'arrêt d'un enfant, bb a eu le temps de montrer qu'il va réveiller son parent.
    let threads = await listThreads();
    if (project.state().outdated) {
      // Cette liste vient de montrer un arrêt.
      await project.upToDate();
      threads = await listThreads();
    }
    return { project: project.state(), threads, createThread: (launch, request) => createThread(project.hostId, launch, request) };
  };
  const createThread = async (hostId: string, { message, threadTitle }: AllowedLaunch, request: LaunchRequest): ReturnType<UpToDateProject["createThread"]> => {
    let threadId: string;
    try {
      const created = await bb.sdk.threads.spawn({
        projectId: request.projectId,
        ...LAUNCH_SETTINGS,
        // Le dépôt principal du projet, et non un worktree.
        environment: { type: "host", hostId, workspace: { type: "unmanaged", path: null } },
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
    // Sans attendre : lire des worktrees peut durer, et rien de cet archivage ne change le lancement. Un tri de projet n'a pas de chantier.
    if ("workstreamId" in request) void archiveAfterLaunch(request, threadId).catch(warnUnfinished);
    return { kind: "launched", threadId };
  };
  /** Tous les projets suivis et les threads, les numéros fermés auxquels ils mènent lus : page fermée, personne d'autre ne les fait lire. */
  const readForArchiving = async () => {
    const followed = (await bb.sdk.projects.list()).flatMap((project) => followProject(project) ?? []);
    const threads = await listThreads();
    await Promise.all(followed.map(({ readClosedNumbers }) => readClosedNumbers(threads)));
    return () => followed.map(({ state }) => state());
  };
  const archiveAfterLaunch = async (request: WorkstreamLaunchRequest, launchedThreadId: string) => {
    const projects = await readForArchiving();
    await archiveThreads((current) => threadsLeftByLaunch(projects(), current, request, launchedThreadId));
  };
  const archiveFinished = async (projectId: string) => {
    // Après un redémarrage, un thread pas encore lu ne serait d'aucun chantier.
    await allSummarized();
    const projects = await readForArchiving();
    await archiveThreads((current) => threadsOfFinishedWorkstreams(projects(), current, projectId));
  };
  const launchQueues = keepLaunchQueues(readUpToDate, { onChange: signal, onError: warnUnfinished });
  bb.onDispose(() => {
    disposed = true;
    launchQueues.dispose();
  });

  const handlers: PluginRpcHandlers<typeof workstreamsRpcContract> = {
    // La vue part sans attendre GitHub : chaque lecture finie prévient l'app, qui la redemande.
    getDashboard: async () => {
      const [projects, threads] = await Promise.all([bb.sdk.projects.list(), listThreads()]);
      for (const project of projects) void refreshRemote(project);
      const followed = projects.flatMap((project) => followProject(project) ?? []);
      for (const { refresh, readClosedNumbers } of followed) {
        void refresh();
        void readClosedNumbers(threads);
      }
      return readDashboard(followed.map(({ state }) => state()), threads, Date.now());
    },
    getWorkstreamPage: async ({ projectId, number }) => {
      const [project, threads] = await Promise.all([findProject(projectId), listThreads()]);
      if (project === null) return { kind: "gone" };
      void project.refresh();
      void project.readClosedNumbers(threads);
      const state = project.state();
      return readWorkstreamPage(state, threads, number, followClosedSubTickets(project, mainTicketsWithSubTickets(state, number)), Date.now());
    },
    launchStep: launchQueues.request,
    withdrawLaunch: async (withdrawal) => {
      launchQueues.withdraw(withdrawal);
      return null;
    },
  };
  return { handlers, sittingChanged };
}

/** La source où travaille le dashboard. */
const mainSource = (sources: BbProject["sources"]) => sources.find(({ isDefault }) => isDefault) ?? sources[0];
/** Une source qui change de machine ou de chemin mène à un autre dépôt. */
const remoteKey = ({ hostId, path }: BbProject["sources"][number]) => `${hostId}:${path}`;

/** Le dépôt de GitHub auquel mène ce remote, en HTTPS ou en SSH, ou `null` s'il est ailleurs. shortcut: ni GitHub Enterprise, ni alias SSH ; à étendre si un projet en a besoin. */
function githubRepository(remoteUrl: string | null): Repository | null {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remoteUrl ?? "");
  return match === null ? null : { owner: match[1]!, name: match[2]! };
}
