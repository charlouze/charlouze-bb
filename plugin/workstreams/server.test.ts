import { createFakePluginHost, makeQueueEntry, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import plugin from "../server";
import { DASHBOARD_CHANGED } from "./channel";
import { ASK_PERIOD_MS } from "./freshness";
import type { RemoteReading } from "./host-contract";
import type { ClosedSubTicketsReading, LaunchResult, NumbersReading, ProjectReading, Step, Ticket, TicketOrPullRequest } from "./model";
import type { DashboardView, WorkstreamPageReading } from "./reader";

const QUESTIONS = [1, 2].map((number) => `❓ **Q${number}** - **Titre** : Corps ?\n\n➡️ Oui.`).join("\n\n---\n\n");

const START = 1_000_000;
let now: number;
beforeEach(() => {
  now = START;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

const project = (id: string, gitRemoteUrl: string | null, sources = [{ hostId: "h1", path: `/${id}`, isDefault: true }]) => ({ id, name: `projet ${id}`, kind: "standard", gitRemoteUrl, sources });
const read = (title: string): Extract<ProjectReading, { kind: "read" }> => ({
  kind: "read",
  tickets: [{ number: 1, title, url: "u", kind: null, labelStep: "triage", setAside: false, parent: null, subTicketCount: 0, blockers: [], lastCommentByHuman: false, openedAt: 1, updatedAt: 1 }],
  pullRequests: [],
});

/** Une lecture où ces tickets sont à cette étape, chacun avec ses `facts`. */
const readTickets = (labelStep: Ticket["labelStep"], numbers = [1], facts: Record<number, object> = {}): ProjectReading => {
  const { tickets, ...reading } = read("Le titre");
  return { ...reading, tickets: numbers.map((number) => ({ ...tickets[0]!, number, labelStep, ...facts[number] })) };
};
/** Le temps que finisse ce qu'un événement ou un lancement a déclenché, quand rien ne doit en sortir. */
const nothingMore = async () => {
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
};

type ThreadFacts = NonNullable<Parameters<typeof makeThreadResponse>[0]>;
const thread = (id: string, facts: ThreadFacts = {}) => makeThreadResponse({ id, projectId: "a", ...facts });
const human = (text: string, at = 1) => ({ kind: "conversation", role: "user", initiator: "user", messageSeq: at, startedAt: at, sourceSeqStart: at, text });
const agent = (text: string, at = 2) => ({ kind: "conversation", role: "assistant", messageSeq: at, startedAt: at, sourceSeqStart: at, text });
const shell = (command: string, output: string) => ({ kind: "work", workKind: "command", command, output });

/**
 * Un plugin chargé sur un hôte factice, où GitHub répond `readings`, par nom de dépôt, et où chaque lecture se note.
 * `threads` et `rows`, le timeline de chacun, peuvent changer en cours de test. `metadata`, que bb garde, survit à un redémarrage.
 */
async function load(projects: object[], readings: Record<string, () => ProjectReading | Promise<ProjectReading>>, threads: ReturnType<typeof thread>[] = [], rows: Record<string, object[]> = {}, closedSubTickets: () => ClosedSubTicketsReading | Promise<ClosedSubTicketsReading> = () => ({ kind: "read", tickets: [] }), metadata: Record<string, Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const timelines: string[] = [];
  const stateFiles: Record<string, string> = {};
  /** Le remote qu'a le dépôt sur la machine du projet, par chemin, sans que bb le connaisse. */
  const remotes: Record<string, () => RemoteReading | Promise<RemoteReading>> = {};
  /** Ce qu'a reçu `threads.spawn`, qu'un test peut faire échouer ou retarder par `spawning`. */
  const spawned: object[] = [];
  const spawning = { before: async () => {} };
  /** Les messages que bb garde en attente, tous threads confondus. */
  const queue: ReturnType<typeof makeQueueEntry>[] = [];
  /** Ce que GitHub dit des numéros qu'on lui demande, et les demandes reçues. */
  const numbers = { asked: [] as number[][], known: [] as TicketOrPullRequest[], failure: null as "noAnswer" | null };
  /** Les threads que le plugin archive ; `refuse` fait échouer bb. Et l'état git de chaque environnement, dont chaque lecture se note. */
  const archiving = { archived: [] as string[], refuse: (_threadId: string) => false };
  const worktrees = { asked: [] as string[], unmanaged: [] as string[], additionalPaths: [] as object[], states: {} as Record<string, () => object>, otherRepos: {} as Record<string, object[]>, whileReading: async () => {} };
  const { bb, harness } = createFakePluginHost({
    experimental_callHostRpc: ({ method, input, hostId }) => {
      if (method === "readRemote") {
        const { path } = input as { path: string };
        calls.push(`${method} ${path} sur ${hostId}`);
        return remotes[path]?.() ?? { kind: "read", url: null };
      }
      if (method === "readClosedSubTickets") {
        const { repository, mainTickets } = input as { repository: { owner: string; name: string }; mainTickets: number[] };
        calls.push(`${method} ${mainTickets.join()} de ${repository.owner}/${repository.name} sur ${hostId}`);
        return closedSubTickets();
      }
      if (method === "readNumbers") {
        const { numbers: asked } = input as { numbers: number[] };
        numbers.asked.push(asked);
        return (numbers.failure === null ? { kind: "read", found: numbers.known.filter(({ number }) => asked.includes(number)) } : { kind: "failed", failure: numbers.failure }) satisfies NumbersReading;
      }
      const { owner, name } = input as { owner: string; name: string };
      calls.push(`${method} ${owner}/${name} sur ${hostId}`);
      return readings[name]!();
    },
    sdk: {
      projects: { list: async () => projects as never },
      threads: {
        list: async ({ includeHidden = false }) => threads.filter(({ visibility }) => includeHidden || visibility !== "hidden") as never,
        queue: { list: async () => [...queue] },
        spawn: async (args) => {
          await spawning.before();
          spawned.push(args);
          // Comme dans bb, le thread est là avant que son timeline ne montre son message.
          const created = thread(`lancé-${spawned.length}`, { projectId: args.projectId, status: "starting" });
          threads.push(created);
          rows[created.id] = [];
          return created as never;
        },
        get: async ({ threadId }) => threads.find(({ id }) => id === threadId) as never,
        getPluginMetadata: async ({ threadId }) => (metadata[threadId] ?? {}) as never,
        updatePluginMetadata: async ({ threadId, set, remove = [] }) =>
          void (metadata[threadId] = Object.fromEntries(Object.entries({ ...metadata[threadId], ...set }).filter(([key]) => !remove.includes(key)))) as never,
        archive: async ({ threadId }) => {
          if (archiving.refuse(threadId)) throw new Error("bb refuse");
          archiving.archived.push(threadId);
          await change("thread.archived", threadId, { archivedAt: now });
          return { ok: true, archivedThreadIds: [threadId] } as never;
        },
        storageLocation: async ({ threadId }) => ({ hostId: "h1", storageRootPath: `/${threadId}` }) as never,
        events: { list: async () => [] },
        timeline: async ({ threadId, includeNestedRows }) => {
          // Le résumé demande les lignes imbriquées, les séances non : chaque relecture compte une fois.
          if (includeNestedRows) timelines.push(threadId);
          if (rows[threadId] === undefined) throw new Error("thread illisible");
          return { rows: [...rows[threadId]], timelinePage: { olderCursor: null } } as never;
        },
      },
      environments: { get: async ({ environmentId }) => ({ id: environmentId, managed: !worktrees.unmanaged.includes(environmentId), additionalPaths: worktrees.additionalPaths }) as never },
      plugins: {
        callRpc: async ({ pluginId, method, input }) => {
          const { environmentId, keys } = input as { environmentId: string; keys: string[] };
          if (method === "otherRepoChanges") return { [keys[0]!]: { repos: worktrees.otherRepos[keys[0]!] ?? null } } as never;
          worktrees.asked.push(`${pluginId} ${method} ${environmentId}`);
          await worktrees.whileReading();
          return worktrees.states[environmentId]!() as never;
        },
      },
      files: {
        read: async ({ path }) => {
          const content = stateFiles[path.split("/")[1]!];
          if (content === undefined) throw new Error("absent");
          return { content, contentEncoding: "utf8" } as never;
        },
      },
    },
  });
  await plugin(bb);
  const getDashboard = async () => (await harness.callRpc("getDashboard", {})) as DashboardView;
  const launch = async (step: Step, workstreamId = "a/1") => (await harness.callRpc("launchStep", { projectId: workstreamId.split("/")[0]!, workstreamId, step })) as LaunchResult;
  const withdraw = (workstreamId: string) => harness.callRpc("withdrawLaunch", { projectId: workstreamId.split("/")[0]!, workstreamId });
  const getPage = async (number: number, projectId = "a") => (await harness.callRpc("getWorkstreamPage", { projectId, number })) as WorkstreamPageReading;
  const signals = () => harness.realtimeSignals.filter(({ channel }) => channel === DASHBOARD_CHANGED).length;
  /** La vue une fois finies les lectures que sa demande lance. */
  const settled = async (readingCount = 1) => {
    const before = signals();
    await getDashboard();
    await vi.waitFor(() => expect(signals()).toBe(before + readingCount));
    return getDashboard();
  };
  /** Résume les threads, comme au démarrage du plugin. */
  const summarizeAll = () => harness.runService("thread-summaries").done;
  /** Change un thread, puis le dit comme bb. */
  const change = async (event: "interaction.pending" | "thread.active" | "thread.idle" | "thread.failed" | "thread.archived" | "thread.unarchived" | "experimental_thread.events", id: string, facts: ThreadFacts = {}) => {
    const index = threads.findIndex((known) => known.id === id);
    threads[index] = { ...threads[index]!, ...facts };
    await harness.emitThreadEvent(event, { thread: threads[index], sequence: 1, lastAssistantText: null, error: null } as never);
  };
  return { harness, threads, archiving, worktrees, queue, numbers, rows, stateFiles, remotes, spawned, spawning, launch, withdraw, calls, timelines, getDashboard, getPage, settled, signals, summarizeAll, change };
}
const everyWorkstream = ({ awaitingHuman, withoutHuman, backlog }: DashboardView) => [...awaitingHuman, ...withoutHuman, ...backlog.flatMap(({ workstreams }) => workstreams)];
const titles = (view: DashboardView) => everyWorkstream(view).map(({ title }) => title);
const later = (seconds: number) => (now += seconds * 1000);

it("lit chaque projet de GitHub sur sa machine, et laisse les autres projets", async () => {
  const { calls, settled } = await load(
    [
      project("a", "https://github.com/moi/un.git"),
      project("b", "git@github.com:moi/deux.js.git", [
        { hostId: "h1", path: "/b", isDefault: false },
        { hostId: "h2", path: "/b", isDefault: true },
      ]),
      project("c", "ssh://git@github.com/moi/trois"),
      project("d", "https://gitlab.com/moi/quatre.git"),
      project("e", null),
      project("f", "https://github.com/moi/six", []),
      project("g", "https://evil.test/github.com/moi/sept"),
    ],
    { un: () => read("Un"), "deux.js": () => read("Deux"), trois: () => ({ kind: "withoutFramework" }) },
  );

  const view = await settled(3);

  expect(titles(view)).toEqual(["Un", "Deux"]);
  expect(calls).toEqual(["readRemote /e sur h1", "readProject moi/un sur h1", "readProject moi/deux.js sur h2", "readProject moi/trois sur h1"]);
});

it("répond sans attendre GitHub, dit ce qu'il lit encore, et prévient l'app quand c'est lu", async () => {
  let answer!: (reading: ProjectReading) => void;
  const { getDashboard, signals } = await load([project("a", "https://github.com/moi/un")], { un: () => new Promise((resolve) => (answer = resolve)) });

  expect(await getDashboard()).toMatchObject({ projects: [], unreadable: [], firstReadingPending: true });
  expect(signals()).toBe(0);

  answer(read("Un"));
  await vi.waitFor(() => expect(signals()).toBe(1));
  expect(titles(await getDashboard())).toEqual(["Un"]);
});

it("partage une lecture entre plusieurs écrans, pendant qu'elle dure puis pendant 30 secondes", async () => {
  let title = "Avant";
  const { calls, getDashboard, settled } = await load([project("a", "https://github.com/moi/un")], { un: async () => read(title) });

  await Promise.all([getDashboard(), getDashboard(), settled()]);
  title = "Après";
  later(30);
  expect(titles(await getDashboard())).toEqual(["Avant"]);
  expect(calls).toHaveLength(1);

  later(1);
  expect(titles(await settled())).toEqual(["Après"]);
  expect(calls).toHaveLength(2);
});

describe("dashboard affiché, un changement sur GitHub", () => {
  /** Ce que montre, à `until` secondes, un dashboard affiché depuis le début du test : il redemande sa vue à son rythme, et à chaque signal. */
  const shownAt = async (until: number, { getDashboard, signals }: Pick<Awaited<ReturnType<typeof load>>, "getDashboard" | "signals">) => {
    let view: DashboardView | null = null;
    for (let at = START; at <= START + until * 1000; at += ASK_PERIOD_MS) {
      if (at <= now) continue;
      now = at;
      for (let before = -1; before < signals(); ) {
        before = signals();
        view = await getDashboard();
        await nothingMore();
      }
    }
    return titles(view!);
  };

  it("y apparaît en une minute, même si un signal a fait relire le projet juste avant", async () => {
    let title = "Avant";
    const loaded = await load([project("a", "https://github.com/moi/un")], { un: () => read(title) });
    await loaded.settled();
    later(35);
    await loaded.settled();
    later(1);
    title = "Après";

    expect(await shownAt(36 + 60, loaded)).toEqual(["Après"]);
  });

  it("y apparaît en une minute, lectures de 5 secondes comprises, à quelque moment que parte la lecture qui le manque de peu", async () => {
    const readingSeconds = 5;
    const late: number[] = [];
    for (let readAt = 1; readAt <= 60; readAt++) {
      now = START;
      let title = "Avant";
      const loaded = await load([project("a", "https://github.com/moi/un")], {
        un: () => {
          const seen = title;
          title = "Après";
          later(readingSeconds);
          return read(seen);
        },
      });
      later(readAt);
      await loaded.getDashboard();
      await nothingMore();
      // La dernière demande qui laisse à sa lecture le temps de finir dans la minute.
      if ((await shownAt(readAt + 60 - readingSeconds, loaded))[0] !== "Après") late.push(readAt);
    }

    expect(late).toEqual([]);
  });

  it("y apparaît en une minute quand c'est un remote ajouté au dépôt", async () => {
    const loaded = await load([project("b", null)], { deux: () => read("Deux") });
    await loaded.getPage(1, "b");
    later(35);
    await loaded.getPage(1, "b");
    later(1);
    loaded.remotes["/b"] = () => ({ kind: "read", url: "https://github.com/moi/deux.git" });

    expect(await shownAt(36 + 60, loaded)).toEqual(["Deux"]);
  });
});

it("ne lit rien tant qu'aucune page ne le demande", async () => {
  const { calls } = await load([project("a", "https://github.com/moi/un")], { un: () => read("Un") });

  expect(calls).toEqual([]);
});

it.each<[string, () => ProjectReading, string]>([
  ["que gh ne lit pas", () => ({ kind: "failed", failure: "notConnected" }), "notConnected"],
  [
    "dont la machine ne répond pas",
    () => {
      throw new Error("machine éteinte");
    },
    "unknown",
  ],
])("garde la dernière lecture d'un projet %s, avec son heure et la raison, et relit les autres", async (_, fail, failure) => {
  const answers = { un: () => read("Un"), deux: () => read("Deux") };
  const { settled } = await load([project("a", "https://github.com/moi/un"), project("b", "https://github.com/moi/deux")], { un: () => answers.un(), deux: () => answers.deux() });
  await settled(2);

  answers.un = fail as never;
  answers.deux = () => read("Deux, relu");
  later(60);
  const view = await settled(2);

  expect(titles(view)).toEqual(["Un", "Deux, relu"]);
  expect(view.unreadable).toEqual([{ id: "a", name: "projet a", failure, readAt: 1_000_000 }]);

  answers.un = () => read("Un, relu");
  later(60);
  const reread = await settled(2);
  expect(titles(reread)).toEqual(["Un, relu", "Deux, relu"]);
  expect(reread.unreadable).toEqual([]);
});

describe("un projet dont bb ne connaît pas le remote", () => {
  const un = project("a", "https://github.com/moi/un");
  const sansRemote = project("b", null);
  const found = (url: string | null) => (): RemoteReading => ({ kind: "read", url });
  const remoteCall = "readRemote /b sur h1";

  it("est au dashboard si son dépôt a un remote GitHub, lu une seule fois", async () => {
    const { remotes, calls, getDashboard, settled } = await load([sansRemote], { deux: () => read("Deux") });
    remotes["/b"] = found("git@github.com:moi/deux.git");

    await settled();
    expect(titles(await settled())).toEqual(["Deux"]);
    later(60);
    await settled();
    await getDashboard();

    expect(calls).toEqual([remoteCall, "readProject moi/deux sur h1", "readProject moi/deux sur h1"]);
  });

  it("y apparaît quand le remote arrive après une première lecture, qui reste fraîche 30 secondes", async () => {
    const { remotes, calls, getDashboard, getPage, signals, settled } = await load([sansRemote], { deux: () => read("Deux") });
    // La page d'un chantier attend le remote, l'accueil non.
    await getPage(1, "b");
    remotes["/b"] = found("https://github.com/moi/deux.git");

    later(30);
    await getDashboard();
    expect(calls).toHaveLength(1);
    expect(signals()).toBe(0);

    later(1);
    await settled();
    expect(titles(await settled())).toEqual(["Deux"]);
  });

  it.each([
    ["sans remote", null],
    ["hors de GitHub", "https://gitlab.com/moi/deux.git"],
  ])("reste absent %s, sans rien dire", async (_, url) => {
    const { harness, remotes, calls, getPage, getDashboard } = await load([sansRemote], {});
    remotes["/b"] = found(url);

    expect(await getPage(1, "b")).toEqual({ kind: "gone" });

    expect(await getDashboard()).toMatchObject({ projects: [], unreadable: [], firstReadingPending: false });
    expect(calls).toEqual([remoteCall]);
    expect(harness.logEntries.filter(({ level }) => level === "warn")).toEqual([]);
  });

  it.each<[string, () => RemoteReading, string]>([
    ["que git refuse de lire", () => ({ kind: "failed", reason: "dossier absent" }), "dossier absent"],
    [
      "dont la machine ne répond pas",
      () => {
        throw new Error("machine éteinte");
      },
      "machine éteinte",
    ],
  ])("et %s reste absent, le dit dans les logs, et se retente plus tard", async (_, fail, reason) => {
    const { harness, remotes, getDashboard, settled } = await load([un, sansRemote], { un: () => read("Un"), deux: () => read("Deux") });
    remotes["/b"] = fail;

    const view = await settled();
    expect(titles(view)).toEqual(["Un"]);
    expect(view.unreadable).toEqual([]);
    expect(harness.logEntries.filter(({ level }) => level === "warn")).toEqual([expect.objectContaining({ message: `Remote de projet b illisible : ${reason}` })]);

    remotes["/b"] = found("https://github.com/moi/deux");
    later(31);
    await settled(2);
    await settled();
    expect(titles(await getDashboard())).toEqual(["Un", "Deux"]);
  });

  it("ne retarde pas les autres projets quand son remote tarde à se lire", async () => {
    const { remotes, calls, settled } = await load([sansRemote, un], { un: () => read("Un") });
    remotes["/b"] = () => new Promise(() => {});

    expect(titles(await settled())).toEqual(["Un"]);
    later(31);
    await settled();
    expect(calls.filter((call) => call === remoteCall)).toHaveLength(1);
  });

  it("voit ses étapes se lancer, et sa page s'ouvre, même sans que l'accueil ait été affiché depuis le démarrage", async () => {
    const reading = read("Deux") as Extract<ProjectReading, { kind: "read" }>;
    const { remotes, spawned, launch, getPage } = await load([sansRemote], { deux: () => ({ ...reading, tickets: [{ ...reading.tickets[0]!, labelStep: "framing" }] }) });
    remotes["/b"] = found("https://github.com/moi/deux");

    expect(await getPage(1, "b")).toEqual({ kind: "unread", failure: null });
    expect(await launch("framing", "b/1")).toMatchObject({ kind: "launched" });
    expect(spawned).toMatchObject([{ projectId: "b", environment: { hostId: "h1" } }]);
  });
});

describe("les threads", () => {
  const un = project("a", "https://github.com/moi/un");
  const stepNames = (view: DashboardView) => everyWorkstream(view).map(({ stepName }) => stepName);

  it("se résument au démarrage, les non archivés d'abord, sans les enfants ni s'arrêter à un thread illisible", async () => {
    const threads = [thread("vieux", { archivedAt: 5 }), thread("illisible"), thread("enfant", { parentThreadId: "b" }), thread("b")];
    const { timelines, settled, summarizeAll, signals } = await load([un], { un: () => read("Un") }, threads, { vieux: [], enfant: [], b: [human("/grill-with-docs 1")] });

    await summarizeAll();

    expect(timelines).toEqual(["illisible", "b", "vieux"]);
    expect(signals()).toBeGreaterThan(0);
    expect(stepNames(await settled())).toEqual(["À trier"]);
  });

  it("ne se relisent pas pour afficher la page, dont l'étape suit pourtant leur état", async () => {
    const threads = [thread("t", { status: "active" })];
    const { timelines, getDashboard, settled, summarizeAll } = await load([un], { un: () => read("Un") }, threads, { t: [human("/grill-with-docs 1")] });
    await summarizeAll();

    expect(stepNames(await settled())).toEqual(["En cadrage"]);
    threads[0] = thread("t", { status: "idle" });
    expect(stepNames(await getDashboard())).toEqual(["À trier"]);
    expect(timelines).toEqual(["t"]);
  });

  it("se relisent seuls quand ils changent, et préviennent l'app aussitôt si cela change le dashboard", async () => {
    const rows = { t: [human("Bonjour")], autre: [human("/implement 1")] };
    const { timelines, getDashboard, settled, signals, summarizeAll, change } = await load([un], { un: () => read("Un") }, [thread("t"), thread("autre", { projectId: "z" })], rows);
    await summarizeAll();
    await settled();
    const before = signals();

    await change("experimental_thread.events", "t");
    expect(signals()).toBe(before);

    rows.t.push(human("/grill-with-docs 1", 2));
    await change("thread.active", "t", { status: "active" });
    expect(signals()).toBe(before + 1);
    expect(stepNames(await getDashboard())).toEqual(["En cadrage"]);
    expect(timelines).toEqual(["t", "autre", "t", "t"]);
  });

  it("se voient dès qu'un ticket y est créé, avant même leur arrêt", async () => {
    const rows: Record<string, object[]> = { t: [human("/to-spec")] };
    const { getDashboard, settled, signals, summarizeAll, change } = await load([un], { un: () => read("Un") }, [thread("t", { status: "active" })], rows);
    await summarizeAll();
    await settled();
    const before = signals();

    rows.t!.push({ kind: "turn", children: [shell("gh issue create", "https://github.com/moi/un/issues/1\n")] });
    await change("experimental_thread.events", "t");

    expect(signals()).toBe(before + 1);
    expect(stepNames(await getDashboard())).toEqual(["En cadrage"]);
  });

  it.each(["thread.idle", "thread.failed"] as const)("rattachés à un projet, le font relire aussitôt sur GitHub quand eux ou un enfant s'arrêtent (%s), même lu il y a peu", async (event) => {
    const deux = project("b", "https://github.com/moi/deux");
    const threads = [thread("t", { status: "active" }), thread("enfant", { parentThreadId: "t", status: "active" }), thread("sans", { status: "active" })];
    const { calls, getDashboard, settled, summarizeAll, change } = await load([un, deux], { un: () => read("Un"), deux: () => read("Deux") }, threads, { t: [human("/implement 1")], sans: [human("Bonjour")] });
    await summarizeAll();
    await settled(2);
    calls.length = 0;

    await change(event, "sans", { status: "idle" });
    await getDashboard();
    expect(calls).toEqual([]);

    // Page fermée comprise : aucune vue n'est demandée d'ici là.
    await change(event, "enfant", { status: "idle" });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await change(event, "t", { status: "idle" });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls).toEqual(["readProject moi/un sur h1", "readProject moi/un sur h1"]);
  });

  it("qui s'arrêtent pendant une lecture de GitHub en font faire une autre ensuite", async () => {
    const answers: ((reading: ProjectReading) => void)[] = [];
    const { calls, getDashboard, signals, summarizeAll, change } = await load([un], { un: () => new Promise((resolve) => answers.push(resolve)) }, [thread("t", { status: "active" })], { t: [human("/implement 1")] });
    await summarizeAll();
    await getDashboard();
    await change("thread.idle", "t", { status: "idle" });
    const before = signals();

    answers[0]!(read("Avant"));
    await vi.waitFor(() => expect(signals()).toBe(before + 1));
    await getDashboard();

    expect(calls).toHaveLength(2);
  });

  it("ne donnent leur dernier message qu'à leur arrêt, sans ceux des sous-agents, et ne préviennent pas l'app à chaque message d'ici là", async () => {
    const rows: Record<string, object[]> = { t: [human("/implement 1"), agent("Je commence")] };
    const { getPage, settled, signals, summarizeAll, change } = await load([un], { un: () => read("Un") }, [thread("t", { status: "active" })], rows);
    const lastAgentMessage = async () => {
      const reading = await getPage(1);
      return reading.kind === "read" ? reading.page.lastAgentMessage : reading.kind;
    };
    await summarizeAll();
    await settled();
    const before = signals();

    rows.t!.push({ kind: "turn", children: [agent("Ticket livré"), { kind: "work", workKind: "delegation", childRows: [agent("Rien à redire")] }] });
    await change("experimental_thread.events", "t");
    expect(signals()).toBe(before);
    expect(await lastAgentMessage()).toBeNull();

    await change("thread.idle", "t", { status: "idle" });
    expect(await lastAgentMessage()).toBe("Ticket livré");
  });

  it("archivés, ne s'occupent plus de l'étape, et l'app est prévenue", async () => {
    const { getDashboard, settled, signals, summarizeAll, change } = await load([un], { un: () => read("Un") }, [thread("t", { status: "active" })], { t: [human("/implement 1")] });
    await summarizeAll();
    expect(stepNames(await settled())).toEqual(["En développement"]);
    const before = signals();

    await change("thread.archived", "t", { status: "idle", archivedAt: 9 });

    expect(signals()).toBe(before + 1);
    expect(stepNames(await getDashboard())).toEqual(["À trier"]);
  });

  describe("dont l'étape peut avoir échoué", () => {
    const ready = (pullRequests: object[] = []) => ({ ...readTickets("development"), pullRequests }) as ProjectReading;
    const readyPullRequest = { number: 9, title: "PR", url: "u9", draft: false, conflicting: false, ciFailing: false, closes: [1], lastReview: null, discussion: null, updatedAt: 1 };
    /** Un développement au travail, déjà affiché. `reading` : ce que GitHub répond ensuite. */
    const developing = async (reading: () => ProjectReading | Promise<ProjectReading>) => {
      let answer: typeof reading = () => ready();
      const loaded = await load([un], { un: () => answer() }, [thread("t", { status: "active" })], { t: [human("/implement 1"), agent("Plus de place sur le disque.")] });
      await loaded.summarizeAll();
      await loaded.settled();
      answer = reading;
      return loaded;
    };
    const shown = (view: DashboardView) => everyWorkstream(view).map((card) => [card.stepName, "brokenOff" in card ? card.brokenOff : undefined]);

    it("ne passent jamais par « Échec » quand ils finissent avec une pull request prête, même avant que bb dise leur arrêt", async () => {
      let answer!: (reading: ProjectReading) => void;
      const { threads, getDashboard, change, signals } = await developing(() => new Promise((resolve) => (answer = resolve)));

      threads[0] = { ...threads[0]!, status: "idle" };
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);
      await change("thread.idle", "t");
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);

      const before = signals();
      answer(ready([readyPullRequest]));
      await vi.waitFor(() => expect(signals()).toBe(before + 1));
      expect(shown(await getDashboard())).toEqual([["À relire", null]]);
    });

    it("le disent une fois GitHub relu, avec la fin de leur message, et pas tant que la relecture échoue", async () => {
      let reading: ProjectReading = { kind: "failed", failure: "noAnswer" };
      const { settled, getDashboard, change } = await developing(() => reading);
      await change("thread.idle", "t", { status: "idle" });
      await vi.waitFor(async () => expect((await getDashboard()).unreadable).toHaveLength(1));
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);

      reading = ready();
      later(60);
      const view = await settled();
      expect(shown(view)).toEqual([["En développement", "Développement"]]);
      expect(everyWorkstream(view)).toMatchObject([{ detail: "« Plus de place sur le disque. »" }]);
    });

    it("laissent à bb le temps de dire s'il les relance, puis préviennent l'app", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      onTestFinished(() => void vi.useRealTimers());
      const { calls, getDashboard, change, signals } = await developing(() => ready());
      await change("thread.failed", "t", { status: "error" });
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(2);
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);
      const before = signals();

      await vi.advanceTimersByTimeAsync(10_000);

      expect(signals()).toBe(before + 1);
      expect(shown(await getDashboard())).toEqual([["En développement", "Développement"]]);
    });

    it("ne passent pas par « Échec » quand bb relance enfin celui qui attendait une limite d'usage", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      onTestFinished(() => void vi.useRealTimers());
      const { queue, settled, getDashboard, change } = await developing(() => ready());
      queue.push(makeQueueEntry({ threadId: "t", payload: { kind: "retry", attempt: 1, reason: "Rate limited", retryOfTurnRequestId: "req" } as never, sendAt: 9_000_000, state: "scheduled", waitingOn: { kind: "time" } as never }));
      await change("thread.failed", "t", { status: "error" });
      later(60);
      await settled();
      await vi.advanceTimersByTimeAsync(10_000);

      // La relance vient de partir, et la liste des threads dit encore l'erreur.
      queue.pop();
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);
    });

    it("ne le disent pas tant que bb garde leur relance après une panne, puis le disent si l'humain l'annule", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      onTestFinished(() => void vi.useRealTimers());
      const { harness, queue, settled, getDashboard, change, signals } = await developing(() => ready());
      const retry = makeQueueEntry({ threadId: "t", payload: { kind: "retry", attempt: 1, reason: "Provider unavailable", retryOfTurnRequestId: "req" } as never, sendAt: 9_000_000, state: "scheduled", waitingOn: { kind: "time" } as never });
      queue.push(retry);
      await change("thread.failed", "t", { status: "error" });
      later(60);
      await settled();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(shown(await getDashboard())).toEqual([["En développement", null]]);

      queue.pop();
      const before = signals();
      await harness.emitThreadEvent("message.cancelled", { entry: retry });
      expect(signals()).toBe(before + 1);
      later(60);
      await settled();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(shown(await getDashboard())).toEqual([["En développement", "Développement"]]);
    });

    it("le disent sans attendre quand bb avait signalé l'échec avant le démarrage du plugin, quelle que soit l'étape", async () => {
      const { summarizeAll, settled } = await load([un], { un: () => read("Un") }, [thread("t", { status: "error" })], { t: [human("/triage 1")] });
      await summarizeAll();

      expect(shown(await settled())).toEqual([["À trier", "Tri"]]);
    });
  });

  describe("qui attendent une limite d'usage", () => {
    type QueueEntry = ReturnType<typeof makeQueueEntry>;
    /** La relance que bb met en attente quand une limite d'usage arrête un thread. */
    const retry = (facts: Partial<QueueEntry> = {}) =>
      makeQueueEntry({ threadId: "t", payload: { kind: "retry", attempt: 1, reason: "Rate limited", retryOfTurnRequestId: "req" } as QueueEntry["payload"], sendAt: 9_000_000, state: "scheduled", waitingOn: { kind: "time" } as QueueEntry["waitingOn"], ...facts });
    const implementing = async () => {
      const loaded = await load([un], { un: () => read("Un") }, [thread("t", { status: "error" })], { t: [human("/implement 1")] });
      await loaded.summarizeAll();
      return loaded;
    };
    const waits = (view: DashboardView) => everyWorkstream(view).map(({ whoActs, usageLimitRetryAt }) => [whoActs, usageLimitRetryAt]);

    it("le disent dès que bb programme leur relance, avec son heure, jusqu'à ce qu'il les relance", async () => {
      const { harness, queue, getDashboard, settled, signals, change } = await implementing();
      expect(waits(await settled())).toEqual([["human", null]]);
      const before = signals();

      queue.push(retry());
      await harness.emitThreadEvent("message.queued", { entry: queue[0]! });
      expect(signals()).toBe(before + 1);
      expect(waits(await getDashboard())).toEqual([["waiting", 9_000_000]]);

      queue.pop();
      await harness.emitThreadEvent("message.dispatched", { entry: retry() });
      expect(signals()).toBe(before + 2);
      await change("thread.active", "t", { status: "active" });
      expect(waits(await getDashboard())).toEqual([["agent", null]]);
    });

    it("comptent encore comme au travail, sans heure, quand la limite est levée mais que bb retient leur relance faute de place", async () => {
      const { queue, settled } = await implementing();
      queue.push(retry({ sendAt: null, state: "waiting", waitingOn: { kind: "plugin" } as QueueEntry["waitingOn"] }));

      expect(waits(await settled())).toEqual([["agent", null]]);
    });

    it("ne l'attendent plus quand l'humain annule la relance", async () => {
      const { harness, queue, getDashboard, settled, signals } = await implementing();
      queue.push(retry());
      expect(waits(await settled())).toEqual([["waiting", 9_000_000]]);
      const before = signals();

      queue.pop();
      await harness.emitThreadEvent("message.cancelled", { entry: retry() });

      expect(signals()).toBe(before + 1);
      expect(waits(await getDashboard())).toEqual([["human", null]]);
    });

    it.each<[string, Partial<QueueEntry>]>([
      ["un message que l'humain a programmé", { payload: { kind: "inline" } as QueueEntry["payload"] }],
      ["une relance après une panne du fournisseur", { payload: { kind: "retry", attempt: 1, reason: "Provider overloaded", retryOfTurnRequestId: "req" } as QueueEntry["payload"] }],
      ["une relance doublée par un message plus récent", { waitingOn: { kind: "superseded" } as QueueEntry["waitingOn"] }],
      ["une relance que bb a renoncé à envoyer", { state: "failed_exhausted" }],
    ])("ne comptent pas %s", async (_, facts) => {
      const { queue, settled } = await implementing();
      queue.push(retry(facts));

      expect(waits(await settled())).toEqual([["human", null]]);
    });
  });

  describe("qui attendent l'humain", () => {
    /** Un ticket à cadrer, dont s'occupe un thread de cadrage même arrêté. */
    const toFrame = () => readTickets("framing");
    const cards = (view: DashboardView) => everyWorkstream(view).map(({ whoActs, detail }) => [whoActs, detail]);

    it("par une série le disent, et suivent les réponses que l'humain y donne avant de l'envoyer", async () => {
      const { harness, getDashboard, settled, summarizeAll } = await load([un], { un: toFrame }, [thread("t")], { t: [human("/grill-with-docs 1"), agent(QUESTIONS)] });
      await summarizeAll();
      expect(cards(await settled())).toEqual([["human", "Une série de 2 questions t'attend"]]);

      await harness.callRpc("saveAnswer", { threadId: "t", seriesId: "2", number: 1, answer: { kind: "yes" } });

      await vi.waitFor(async () => expect(cards(await getDashboard())).toEqual([["human", "Une série de 1 question t'attend"]]));
    });

    it("ne le disent plus une fois le grilling fini, même sans réponse à toutes ses questions", async () => {
      const { stateFiles, settled, summarizeAll } = await load([un], { un: toFrame }, [thread("t")], { t: [human("/grill-with-docs 1"), agent(QUESTIONS)] });
      stateFiles.t = JSON.stringify({ version: 1, finishedAfter: 2 });
      await summarizeAll();

      expect(cards(await settled())).toEqual([["human", "Le thread s'est arrêté"]]);
    });

    it("par une question de l'outil le disent aussitôt, et de même quand elle a sa réponse", async () => {
      const { getDashboard, settled, signals, summarizeAll, change } = await load([un], { un: toFrame }, [thread("t", { status: "active" })], { t: [human("/grill-with-docs 1")] });
      await summarizeAll();
      expect(cards(await settled())).toEqual([["agent", null]]);
      const before = signals();

      await change("interaction.pending", "t", { hasPendingInteraction: true } as never);
      expect(signals()).toBe(before + 1);
      expect(cards(await getDashboard())).toEqual([["human", "L'agent attend ta réponse"]]);

      await change("experimental_thread.events", "t", { hasPendingInteraction: false } as never);
      expect(signals()).toBe(before + 2);
      expect(cards(await getDashboard())).toEqual([["agent", null]]);
    });
  });
});

describe("le lancement d'une étape", () => {
  const un = project("a", "https://github.com/moi/un", [
    { hostId: "h1", path: "/a", isDefault: false },
    { hostId: "h2", path: "/a", isDefault: true },
  ]);
  const at = (...of: Parameters<typeof readTickets>) => () => readTickets(...of);
  const stepNames = (view: DashboardView) => everyWorkstream(view).map(({ stepName }) => stepName);

  it("crée un thread Claude Code dans le dépôt principal, qui ne reçoit que la commande, et compte aussitôt", async () => {
    const { spawned, launch, getDashboard, signals, change } = await load([un], { un: at("framing") });

    expect(await launch("framing")).toEqual({ kind: "launched", threadId: "lancé-1" });

    expect(spawned).toEqual([
      {
        projectId: "a",
        providerId: "claude-code",
        model: "claude-opus-5-6",
        reasoningLevel: "medium",
        environment: { type: "host", hostId: "h2", workspace: { type: "unmanaged", path: null } },
        title: "Cadrage · #1 Le titre",
        prompt: "/mattpocock-skills:grill-with-docs 1",
        // Ajoutés par le SDK.
        origin: "plugin",
        originPluginId: "test-plugin",
      },
    ]);
    expect(signals()).toBeGreaterThan(0);
    expect(stepNames(await getDashboard())).toEqual(["En cadrage"]);

    // Son timeline, encore vide, ne fait pas oublier la commande.
    await change("thread.active", "lancé-1", { status: "active" });
    expect(stepNames(await getDashboard())).toEqual(["En cadrage"]);
  });

  it("ne crée qu'un thread pour deux demandes simultanées du même chantier, et dit pourquoi à la seconde", async () => {
    const { spawned, launch } = await load([un], { un: at("framing") });

    const results = await Promise.all([launch("framing"), launch("framing")]);

    expect(results).toEqual([
      { kind: "launched", threadId: "lancé-1" },
      { kind: "refused", reason: "un thread s'occupe déjà de cette étape" },
    ]);
    expect(spawned).toHaveLength(1);
  });

  it("envoie la commande que donne un thread arrêté, avec ses arguments, une seule fois pour deux demandes simultanées", async () => {
    const rows = { t: [human("/grill-with-docs 1"), agent("La suite :\n\n```text\n/mattpocock-skills:to-spec 1, sans toucher au serveur\n```")] };
    const { spawned, launch, settled, summarizeAll } = await load([un], { un: at("framing") }, [thread("t", { status: "idle" })], rows);
    await summarizeAll();
    expect(everyWorkstream(await settled())).toMatchObject([{ action: { label: "Écrire" }, secondAction: { target: { threadId: "t" } } }]);

    expect(await Promise.all([launch("framing"), launch("framing")])).toEqual([
      { kind: "launched", threadId: "lancé-1" },
      { kind: "refused", reason: "un thread s'occupe déjà de cette étape" },
    ]);
    expect(spawned).toMatchObject([{ prompt: "/mattpocock-skills:to-spec 1, sans toucher au serveur" }]);
  });

  it("ne mène qu'un développement à la fois par projet, même demandés ensemble, et met le second en file", async () => {
    const { spawned, launch, withdraw, change } = await load([un, project("b", "https://github.com/moi/deux")], { un: at("development", [1, 2]), deux: at("development") });

    const results = await Promise.all([launch("development", "a/1"), launch("development", "a/2"), launch("development", "b/1")]);

    expect(results.map(({ kind }) => kind)).toEqual(["launched", "queued", "launched"]);
    expect(spawned).toHaveLength(2);

    await withdraw("a/2");
    // Arrêté, il n'empêche plus rien, et se relance dans un nouveau thread.
    const own = (spawned as { projectId: string }[]).findIndex(({ projectId }) => projectId === "a") + 1;
    await change("thread.failed", `lancé-${own}`, { status: "idle" });
    expect(await launch("development", "a/1")).toEqual({ kind: "launched", threadId: "lancé-3" });
    expect(spawned[2]).toMatchObject({ prompt: expect.stringMatching(/^\/mattpocock-skills:implement 1\n\nTranche seul/), title: "Développement · #1 Le titre" });
  });

  it("compte un développement qui attend une place dans bb : ni un autre, ni une relance ne partent", async () => {
    const { spawned, launch } = await load([un], { un: at("development", [1, 2]) }, [thread("t", { status: "pending" })], { t: [human("/implement 1")] });

    expect(await launch("development", "a/1")).toEqual({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" });
    expect(await launch("development", "a/2")).toEqual({ kind: "queued" });
    expect(spawned).toEqual([]);
  });

  it("attend le lancement précédent du même projet, pas celui d'un autre", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { spawned, spawning, launch } = await load([un, project("b", "https://github.com/moi/deux")], { un: at("framing", [1, 2]), deux: at("framing") });
    let attempts = 0;
    spawning.before = () => (++attempts === 1 ? held : Promise.resolve());

    const first = launch("framing", "a/1");
    await vi.waitFor(() => expect(attempts).toBe(1));
    const second = launch("framing", "a/2");
    await launch("framing", "b/1");
    expect(spawned).toMatchObject([{ projectId: "b" }]);

    release();
    await Promise.all([first, second]);
    expect(spawned).toMatchObject([{ projectId: "b" }, { title: "Cadrage · #1 Le titre" }, { title: "Cadrage · #2 Le titre" }]);
  });

  it("voit un thread que le démarrage n'a pas encore résumé", async () => {
    const { spawned, launch } = await load([un], { un: at("framing") }, [thread("t", { status: "active" })], { t: [human("/grill-with-docs 1")] });

    expect(await launch("framing")).toMatchObject({ kind: "refused" });
    expect(spawned).toEqual([]);
  });

  it("relit GitHub si sa lecture n'est plus fraîche, et ne crée rien quand le chantier a changé d'étape", async () => {
    const answers = { un: at("framing") };
    const { spawned, launch, settled } = await load([un], { un: () => answers.un() });
    await settled();
    answers.un = at("triage");
    later(31);

    expect(await launch("framing")).toEqual({ kind: "refused", reason: "le chantier a changé d'étape, il est maintenant « À trier »" });
    expect(spawned).toEqual([]);
  });

  it("ne crée rien dans un projet illisible, même s'il s'est déjà lu, ni dans un projet qui n'est plus là", async () => {
    const answers = { un: at("framing") };
    const { spawned, launch, settled } = await load([un], { un: () => answers.un() });
    await settled();
    answers.un = () => ({ kind: "failed", failure: "notConnected" });
    later(31);

    expect(await launch("framing")).toEqual({ kind: "refused", reason: "son projet ne se lit pas : gh n'est pas connecté sur la machine du projet" });
    expect(await launch("framing", "z/1")).toEqual({ kind: "refused", reason: "son projet n'est plus au dashboard" });
    expect(spawned).toEqual([]);
  });

  it("ne crée qu'un tri par projet pour deux demandes simultanées, puis relit GitHub dès qu'il s'arrête", async () => {
    const answers = { un: at("triage", [1, 2]) };
    const { harness, spawned, getDashboard, change } = await load([un], { un: () => answers.un() });
    const triage = () => harness.callRpc("launchStep", { projectId: "a", step: "triage" });

    expect(await Promise.all([triage(), triage()])).toEqual([
      { kind: "launched", threadId: "lancé-1" },
      { kind: "refused", reason: "un tri travaille déjà sur ce projet" },
    ]);
    expect(spawned).toMatchObject([{ title: "Tri · projet a", prompt: "/mattpocock-skills:triage" }]);
    const section = async () => (await getDashboard()).backlog.find(({ name }) => name === "À trier");
    expect((await section())?.projectTriages).toMatchObject([{ working: true, tickets: [{ reference: "#1" }, { reference: "#2" }] }]);

    // bb le retient quand trop de threads travaillent déjà : il partira seul.
    await change("experimental_thread.events", "lancé-1", { status: "pending" });
    expect(await triage()).toMatchObject({ kind: "refused" });

    answers.un = at("framing", [1, 2]);
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(async () => expect(await section()).toBeUndefined());
  });

  it("dit pourquoi bb a refusé, sans empêcher un nouvel essai", async () => {
    const { spawned, spawning, launch } = await load([un], { un: at("framing") });
    spawning.before = async () => {
      throw new Error("machine éteinte");
    };

    expect(await launch("framing")).toEqual({ kind: "refused", reason: "bb a refusé de créer le thread (machine éteinte)" });
    expect(spawned).toEqual([]);

    spawning.before = async () => {};
    expect(await launch("framing")).toMatchObject({ kind: "launched" });
  });
});

describe("la file", () => {
  const un = project("a", "https://github.com/moi/un");
  const deux = project("b", "https://github.com/moi/deux");
  const ready = (numbers = [1, 2, 3], facts?: Record<number, object>) => readTickets("development", numbers, facts);
  const prompts = (spawned: object[]) => (spawned as { prompt: string }[]).map(({ prompt }) => prompt.split("\n")[0]!.replace("/mattpocock-skills:", ""));
  const queue = ({ launchQueues }: DashboardView) => launchQueues.flatMap(({ workstreams }) => workstreams.map(({ reference, queued }) => [queued?.rank, reference, queued?.reason]));
  /** Un développement de #1 au travail, #2 puis #3 en file, et plus aucune page ouverte. */
  const loadQueue = async () => {
    const answers = { un: () => ready() };
    const loaded = await load([un, deux], { un: () => answers.un(), deux: () => ready() });
    expect(await loaded.launch("development", "a/1")).toMatchObject({ kind: "launched" });
    expect(await loaded.launch("development", "a/2")).toEqual({ kind: "queued" });
    expect(await loaded.launch("development", "a/3")).toEqual({ kind: "queued" });
    loaded.calls.length = 0;
    return { ...loaded, answers };
  };
  const fakeTimers = () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
  };

  it("avance page fermée, à chaque arrêt, après avoir relu GitHub", async () => {
    const { calls, spawned, change, getDashboard } = await loadQueue();
    expect(queue(await getDashboard())).toEqual([[1, "#2", null], [2, "#3", null]]);
    // Le second projet, que cette vue a fait lire.
    await vi.waitFor(() => expect(calls.splice(0)).toHaveLength(1));

    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]));
    expect(calls).toEqual(["readProject moi/un sur h1"]);
    expect(queue(await getDashboard())).toEqual([[1, "#3", null]]);

    await change("thread.idle", "lancé-2", { status: "idle" });
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2", "implement 3"]));
    expect(queue(await getDashboard())).toEqual([]);
  });

  it("avance aussi à l'arrêt d'un développement sans numéro, qui occupait la place", async () => {
    const { spawned, launch, change } = await load([un], { un: () => ready() }, [thread("t", { status: "active" })], { t: [human("/implement ce plan")] });
    expect(await launch("development", "a/1")).toEqual({ kind: "queued" });

    await change("thread.idle", "t", { status: "idle" });

    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1"]));
  });

  it("avance à toute lecture réussie du projet : un blocage levé fait partir le chantier", async () => {
    const { answers, spawned, change, getDashboard } = await loadQueue();
    const blocked = { blockers: [{ reference: "#9", url: "u9", open: true }] };
    answers.un = () => ready([1, 2, 3], { 2: blocked, 3: blocked });
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(async () => expect(queue(await getDashboard())).toEqual([[1, "#2", "il est bloqué par #9"], [2, "#3", "il est bloqué par #9"]]));

    answers.un = () => ready([1, 2, 3], { 2: blocked });
    later(31);
    await getDashboard();

    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 3"]));
    expect(queue(await getDashboard())).toEqual([[1, "#2", "il est bloqué par #9"]]);
  });

  it("perd le chantier fini entre-temps, et fait partir le suivant", async () => {
    const { answers, spawned, change, getDashboard } = await loadQueue();
    answers.un = () => ready([1, 3]);

    await change("thread.idle", "lancé-1", { status: "idle" });

    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 3"]));
    expect(queue(await getDashboard())).toEqual([]);
  });

  it("garde le rang du chantier que bb refuse, dit pourquoi, et réessaie à la lecture suivante", async () => {
    const { spawned, spawning, change, getDashboard } = await loadQueue();
    spawning.before = async () => {
      throw new Error("machine éteinte");
    };
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(async () => expect(queue(await getDashboard())).toEqual([[1, "#2", "bb a refusé de créer le thread (machine éteinte)"], [2, "#3", null]]));
    expect(spawned).toHaveLength(1);

    spawning.before = async () => {};
    later(31);
    await getDashboard();
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]));
  });

  it("garde tout quand le projet ne se lit pas, dit pourquoi, et repart quand il se relit", async () => {
    const { answers, spawned, change, getDashboard } = await loadQueue();
    answers.un = () => ({ kind: "failed", failure: "noAnswer" }) as never;
    await change("thread.idle", "lancé-1", { status: "idle" });
    const reason = "son projet ne se lit pas : GitHub ne répond pas";
    await vi.waitFor(async () => expect(queue(await getDashboard())).toEqual([[1, "#2", reason], [2, "#3", reason]]));
    expect(spawned).toHaveLength(1);

    answers.un = () => ready();
    later(31);
    await getDashboard();
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]));
  });

  it("ne garde qu'une fois le chantier mis deux fois en file, et l'oublie quand l'humain l'en retire", async () => {
    const { spawned, launch, withdraw, change, getDashboard, signals } = await loadQueue();
    expect(await launch("development", "a/2")).toEqual({ kind: "queued" });
    expect(queue(await getDashboard())).toEqual([[1, "#2", null], [2, "#3", null]]);
    const before = signals();

    await withdraw("a/2");

    expect(signals()).toBeGreaterThan(before);
    expect(queue(await getDashboard())).toEqual([[1, "#3", null]]);
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 3"]));
  });

  it("ne lance pas le chantier que l'humain retire pendant la relecture de GitHub", async () => {
    const { answers, spawned, withdraw, change, getDashboard } = await loadQueue();
    let answer!: (reading: ProjectReading) => void;
    answers.un = () => new Promise<ProjectReading>((resolve) => (answer = resolve)) as never;
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(() => expect(answer).toBeDefined());

    await withdraw("a/2");
    answer(ready());

    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 3"]));
    expect(queue(await getDashboard())).toEqual([]);
  });

  it("oublie le chantier que l'humain lance lui-même entre-temps, même si ce thread s'arrête en route", async () => {
    const { threads, rows, change, getDashboard } = await loadQueue();
    threads.push(thread("main", { status: "active" }));
    rows.main = [human("/implement 2")];
    await change("thread.active", "main");
    await nothingMore();

    await change("thread.idle", "main", { status: "idle" });
    await nothingMore();

    expect(queue(await getDashboard())).toEqual([[1, "#3", null]]);
  });

  it("ne laisse pas une nouvelle demande passer devant elle quand la place vient de se libérer", async () => {
    const { threads, spawned, launch, withdraw } = await loadQueue();
    await withdraw("a/3");
    // Arrêté, mais bb ne l'a pas encore dit.
    threads[0] = { ...threads[0]!, status: "idle" };

    expect(await launch("development", "a/3")).toEqual({ kind: "queued" });

    expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]);
  });

  it("réessaie d'elle-même, page fermée, après une lecture ratée puis un refus de bb", async () => {
    fakeTimers();
    const { answers, spawned, spawning, change } = await loadQueue();
    answers.un = () => ({ kind: "failed", failure: "noAnswer" }) as never;
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.advanceTimersByTimeAsync(0);
    expect(spawned).toHaveLength(1);

    answers.un = () => ready();
    let refusals = 0;
    spawning.before = async () => {
      refusals++;
      throw new Error("machine éteinte");
    };
    later(300);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(refusals).toBe(1);

    spawning.before = async () => {};
    later(300);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]);
  });

  it("n'empêche rien dans un autre projet, et ne part pas à l'arrêt d'un thread d'ailleurs", async () => {
    const { spawned, launch, change, getDashboard } = await loadQueue();
    expect(await launch("development", "b/1")).toMatchObject({ kind: "launched" });

    await change("thread.idle", "lancé-2", { status: "idle" });
    await nothingMore();

    expect(spawned).toHaveLength(2);
    expect(queue(await getDashboard())).toHaveLength(2);
  });

  it("recalcule au départ la commande, que donne un thread arrêté depuis la mise en file", async () => {
    const { threads, rows, spawned, summarizeAll, change } = await loadQueue();
    threads.push(thread("revu", { status: "idle" }));
    rows.revu = [human("/grill-with-docs 2"), agent("La suite :\n\n/mattpocock-skills:implement 2, sans toucher au serveur")];
    await summarizeAll();

    await change("thread.idle", "lancé-1", { status: "idle" });

    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2, sans toucher au serveur"]));
  });

  describe("quand une limite d'usage arrête le développement", () => {
    const retry = () => makeQueueEntry({ threadId: "lancé-1", payload: { kind: "retry", attempt: 1, reason: "Rate limited", retryOfTurnRequestId: "req" } as never, sendAt: 9_000_000, state: "scheduled", waitingOn: { kind: "time" } as never });

    it("ne fait rien partir, ni avant que bb ne programme sa relance, ni tant qu'elle attend", async () => {
      fakeTimers();
      const { harness, queue: messages, spawned, change, getDashboard } = await loadQueue();
      await change("thread.failed", "lancé-1", { status: "error" });
      later(31);
      await getDashboard();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(spawned).toHaveLength(1);

      messages.push(retry());
      await harness.emitThreadEvent("message.queued", { entry: messages[0]! });
      await vi.advanceTimersByTimeAsync(60_000);
      later(31);
      await getDashboard();
      await nothingMore();
      expect(spawned).toHaveLength(1);
    });

    it("fait partir le suivant, page fermée, si bb ne le relance pas, ou si l'humain annule sa relance", async () => {
      fakeTimers();
      const { harness, queue: messages, spawned, change } = await loadQueue();
      await change("thread.failed", "lancé-1", { status: "error" });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]);

      messages.push({ ...retry(), threadId: "lancé-2" });
      await change("thread.failed", "lancé-2", { status: "error" });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(spawned).toHaveLength(2);
      const entry = messages.pop()!;
      await harness.emitThreadEvent("message.cancelled", { entry });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(prompts(spawned)).toEqual(["implement 1", "implement 2", "implement 3"]);
    });
  });

  describe("quand un enfant du développement s'arrête", () => {
    /** Le message par lequel bb réveille, 2 secondes plus tard, un parent dont un enfant s'est arrêté. */
    const wakeUp = () => makeQueueEntry({ threadId: "lancé-1", systemNotice: { kind: "child-completed", subject: null }, sendAt: 9_000_000, state: "scheduled", waitingOn: { kind: "time" } as never });
    /** L'enfant de `lancé-1`, lui-même arrêté, s'arrête à son tour, et bb met en attente le réveil du parent ; GitHub est relu depuis. */
    const loadWokenUp = async () => {
      const loaded = await loadQueue();
      loaded.threads.push(thread("enfant", { parentThreadId: "lancé-1", status: "active" }));
      await loaded.change("thread.idle", "lancé-1", { status: "idle" });
      await vi.waitFor(() => expect(loaded.calls).not.toEqual([]));
      await nothingMore();
      loaded.calls.length = 0;
      loaded.queue.push(wakeUp());
      await loaded.change("thread.idle", "enfant", { status: "idle" });
      await vi.waitFor(() => expect(loaded.calls).not.toEqual([]));
      await nothingMore();
      expect(loaded.spawned).toHaveLength(1);
      /** bb retire ce message un instant avant que le parent ne reprenne. */
      const send = async () => {
        await loaded.harness.emitThreadEvent("message.dispatched", { entry: loaded.queue.pop()! });
        await nothingMore();
      };
      return { ...loaded, send };
    };

    it("ne fait rien partir tant que le parent, que bb va réveiller, n'a pas fini, même s'il ne reprend qu'après la lecture de GitHub", async () => {
      const { send, spawned, change, getDashboard } = await loadWokenUp();
      expect(everyWorkstream(await getDashboard()).map(({ detail }) => detail)).toContain("Le thread s'est arrêté, bb peut encore le relancer");

      await send();
      later(31);
      await getDashboard();
      await nothingMore();
      expect(spawned).toHaveLength(1);

      await change("thread.active", "lancé-1", { status: "active" });
      await nothingMore();
      expect(spawned).toHaveLength(1);

      // Aussitôt, sans attendre la fin du délai qu'on lui laissait pour reprendre.
      await change("thread.idle", "lancé-1", { status: "idle" });
      await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]));
    });

    it("fait partir le suivant, page fermée, si le parent ne reprend pas 10 secondes après l'envoi du message", async () => {
      fakeTimers();
      const { send, spawned } = await loadWokenUp();

      await send();
      await vi.advanceTimersByTimeAsync(9_000);
      expect(spawned).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]);
    });
  });

  it("avance quand le développement en cours est archivé ou supprimé, sans que bb dise son arrêt", async () => {
    const { harness, threads, spawned, change } = await loadQueue();
    await change("thread.archived", "lancé-1", { archivedAt: 9 });
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2"]));

    const [deleted] = threads.splice(threads.findIndex(({ id }) => id === "lancé-2"), 1);
    await harness.emitThreadEvent("thread.deleted", { thread: deleted! } as never);
    await vi.waitFor(() => expect(prompts(spawned)).toEqual(["implement 1", "implement 2", "implement 3"]));
  });

  it("ne lance plus rien une fois le plugin arrêté", async () => {
    const { harness, answers, spawned, change } = await loadQueue();
    let answer!: (reading: ProjectReading) => void;
    answers.un = () => new Promise<ProjectReading>((resolve) => (answer = resolve)) as never;
    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(() => expect(answer).toBeDefined());

    await harness.dispose();
    answer(ready());
    await nothingMore();

    expect(spawned).toHaveLength(1);
  });
});

describe("l'archivage", () => {
  const un = project("a", "https://github.com/moi/un");
  const at = (labelStep: "framing" | "development") => readTickets(labelStep, [1, 2]);
  const status = (hasUncommittedChanges: boolean, currentBranch: string | null = "bb/travail") => () => ({ outcome: "available", workspace: { workingTree: { hasUncommittedChanges }, branch: { currentBranch } } });
  /** Un chantier prêt à développer, #1, cadré par un thread arrêté, `cadrage`, dont ces faits s'ajoutent ; et le cadrage d'un autre, #2. */
  const loadFramed = async (facts: object = {}, others: ReturnType<typeof thread>[] = [], metadata: Record<string, Record<string, unknown>> = {}, otherRows: Record<string, object[]> = {}) => {
    const rows = { cadrage: [human("/grill-with-docs 1")], ailleurs: [human("/grill-with-docs 2")], ...otherRows };
    const loaded = await load([un], { un: () => at("development") }, [thread("cadrage", facts), thread("ailleurs"), ...others], rows, undefined, metadata);
    await loaded.summarizeAll();
    return loaded;
  };

  it("suit un lancement direct : les autres threads du chantier partent, le nouveau et ceux d'un autre restent", async () => {
    const { launch, archiving } = await loadFramed();

    expect(await launch("development")).toMatchObject({ kind: "launched" });

    await vi.waitFor(() => expect(archiving.archived).toEqual(["cadrage"]));
    await nothingMore();
    expect(archiving.archived).toEqual(["cadrage"]);
  });

  it("ne suit ni un refus, du dashboard ou de bb, ni une mise en file, mais suit le départ de la file", async () => {
    const { launch, archiving, spawning, change } = await loadFramed();
    spawning.before = async () => {
      throw new Error("machine éteinte");
    };
    expect(await launch("development")).toMatchObject({ kind: "refused" });
    expect(await launch("framing")).toMatchObject({ kind: "refused" });
    spawning.before = async () => {};
    await nothingMore();
    expect(archiving.archived).toEqual([]);

    expect(await launch("development", "a/2")).toMatchObject({ kind: "launched" });
    await vi.waitFor(() => expect(archiving.archived).toEqual(["ailleurs"]));
    expect(await launch("development")).toEqual({ kind: "queued" });
    await nothingMore();
    expect(archiving.archived).toEqual(["ailleurs"]);

    await change("thread.idle", "lancé-1", { status: "idle" });
    await vi.waitFor(() => expect(archiving.archived).toEqual(["ailleurs", "cadrage"]));
  });

  it.each<[string, object, (worktrees: Awaited<ReturnType<typeof load>>["worktrees"]) => void]>([
    ["modifié", { environmentId: "e" }, ({ states }) => (states.e = status(true))],
    ["qu'il a créé en plus du sien, modifié", { environmentId: "e", workEnvironmentIds: ["e2"] }, ({ states }) => Object.assign(states, { e: status(false), e2: status(true) })],
    ["en HEAD détachée", { environmentId: "e" }, ({ states }) => (states.e = status(false, null))],
    ["dont un autre dépôt est modifié", { environmentId: "e" }, ({ states, otherRepos }) => Object.assign(states, { e: status(false) }) && (otherRepos.e = [{ tally: { filesCount: 1 } }])],
    ["dont un autre dépôt ne se lit pas", { environmentId: "e" }, ({ states, additionalPaths }) => Object.assign(states, { e: status(false) }) && additionalPaths.push({ path: "/autre" })],
    ["que git ne lit pas", { environmentId: "e" }, ({ states }) => (states.e = () => ({ outcome: "unavailable", failure: { code: "path_not_found" } }))],
    [
      "dont la machine ne répond pas",
      { environmentId: "e" },
      ({ states }) =>
        (states.e = () => {
          throw new Error("machine éteinte");
        }),
    ],
  ])("laisse ouvert un thread au worktree %s, sans annuler le lancement", async (_, facts, arrange) => {
    const { launch, archiving, worktrees } = await loadFramed(facts);
    arrange(worktrees);

    expect(await launch("development")).toMatchObject({ kind: "launched" });

    await vi.waitFor(() => expect(worktrees.asked).toContain("bb--git workspaceStatus e"));
    await nothingMore();
    expect(archiving.archived).toEqual([]);
  });

  it("laisse ouvert un thread dont un enfant a un worktree modifié, mais pas pour un enfant déjà archivé", async () => {
    const child = (facts: object) => thread("enfant", { parentThreadId: "cadrage", environmentId: "e", ...facts } as ThreadFacts);
    const kept = await loadFramed({}, [child({})]);
    kept.worktrees.states.e = status(true);
    await kept.launch("development");
    await vi.waitFor(() => expect(kept.worktrees.asked).toHaveLength(1));
    await nothingMore();
    expect(kept.archiving.archived).toEqual([]);

    const tidied = await loadFramed({}, [child({ archivedAt: 5 })]);
    tidied.worktrees.states.e = status(true);
    await tidied.launch("development");
    await vi.waitFor(() => expect(tidied.archiving.archived).toEqual(["cadrage"]));
  });

  it.each<[string, ThreadFacts, string[]]>([
    ["qui travaille", { status: "active" }, []],
    ["au worktree modifié", { environmentId: "e" }, []],
    ["arrêté", {}, ["cadrage"]],
  ])("compte avec un thread l'aparté caché que bb archiverait avec lui : %s", async (_, facts, expected) => {
    const { launch, archiving, worktrees, timelines } = await loadFramed({}, [thread("aparté", { visibility: "hidden", sourceThreadId: "cadrage", ...facts })]);
    worktrees.states.e = status(true);
    timelines.length = 0;

    await launch("development");

    await vi.waitFor(() => expect(timelines).toContain("cadrage"));
    await nothingMore();
    expect(archiving.archived).toEqual(expected);
  });

  it("laisse ouvert un thread que bb n'archiverait pas sans un autre, qui n'est pas son enfant", async () => {
    const { launch, archiving } = await loadFramed({}, [thread("lié", { lifecycleOwnerThreadId: "cadrage" }), thread("revue")], {}, { revue: [human("/guided-review 1")] });

    await launch("development");

    await vi.waitFor(() => expect(archiving.archived).toEqual(["revue"]));
    await nothingMore();
    expect(archiving.archived).toEqual(["revue"]);
  });

  it("archive un thread au worktree propre, ou qui travaillait dans un dossier que bb n'a pas créé", async () => {
    const clean = await loadFramed({ environmentId: "e" });
    clean.worktrees.states.e = status(false);
    await clean.launch("development");
    await vi.waitFor(() => expect(clean.archiving.archived).toEqual(["cadrage"]));

    const checkout = await loadFramed({ environmentId: "dépôt" });
    checkout.worktrees.unmanaged.push("dépôt");
    await checkout.launch("development");
    await vi.waitFor(() => expect(checkout.archiving.archived).toEqual(["cadrage"]));
    expect(checkout.worktrees.asked).toEqual([]);
  });

  it("ne lit l'état des worktrees qu'au moment d'archiver, jamais pour afficher le dashboard", async () => {
    const { worktrees, settled, getPage, change } = await loadFramed({ environmentId: "e" });

    await settled();
    await getPage(1);
    await change("thread.active", "cadrage", { status: "active" });
    await change("thread.idle", "cadrage", { status: "idle" });
    await nothingMore();

    expect(worktrees.asked).toEqual([]);
  });

  it.each<[string, (loaded: Awaited<ReturnType<typeof load>>) => void]>([
    ["reprend le travail", ({ worktrees, threads }) => (worktrees.whileReading = async () => void (threads[0] = { ...threads[0]!, status: "active" }))],
    ["pose une série", ({ spawning, rows }) => (spawning.before = async () => void rows.cadrage!.push(agent(QUESTIONS)))],
  ])("laisse ouvert un thread qui %s juste avant, sans que bb l'ait encore dit", async (_, arrange) => {
    const loaded = await loadFramed({ environmentId: "e" });
    loaded.worktrees.states.e = status(false);
    const { worktrees, launch, archiving } = loaded;
    arrange(loaded);

    await launch("development");

    await vi.waitFor(() => expect(worktrees.asked).toHaveLength(1));
    await nothingMore();
    expect(archiving.archived).toEqual([]);
  });

  it("laisse ouvert un thread qui ne se relit plus : il attend peut-être l'humain", async () => {
    const { rows, spawning, launch, archiving, timelines } = await loadFramed();
    spawning.before = async () => void delete rows.cadrage;
    timelines.length = 0;

    await launch("development");

    await vi.waitFor(() => expect(timelines).toEqual(["cadrage"]));
    await nothingMore();
    expect(archiving.archived).toEqual([]);
  });

  it("qui échoue n'annule pas le lancement ni les autres archivages, et se reprend au lancement suivant", async () => {
    const { rows, launch, archiving, change } = await loadFramed({}, [thread("repris")]);
    rows.repris = [human("/grill-with-docs 1")];
    await change("experimental_thread.events", "repris");
    archiving.refuse = (threadId) => threadId === "cadrage";

    expect(await launch("development")).toMatchObject({ kind: "launched" });
    await vi.waitFor(() => expect(archiving.archived).toEqual(["repris"]));

    archiving.refuse = () => false;
    await change("thread.idle", "lancé-1", { status: "idle" });
    expect(await launch("development")).toMatchObject({ kind: "launched" });
    await vi.waitFor(() => expect([...archiving.archived].sort()).toEqual(["cadrage", "lancé-1", "repris"]));
  });

  it("épargne le thread que l'humain a désarchivé, même après un redémarrage, jusqu'à ce qu'il soit de nouveau archivé", async () => {
    const metadata = {};
    const before = await loadFramed({ archivedAt: 5 }, [], metadata);
    await before.change("thread.unarchived", "cadrage", { archivedAt: null });
    await before.harness.dispose();

    const { launch, archiving, change } = await loadFramed({}, [thread("revue")], metadata, { revue: [human("/guided-review 1")] });
    await launch("development");
    await vi.waitFor(() => expect(archiving.archived).toEqual(["revue"]));

    await change("thread.archived", "cadrage", { archivedAt: 9 });
    const after = await loadFramed({}, [], metadata);
    await after.launch("development");
    await vi.waitFor(() => expect(after.archiving.archived).toEqual(["cadrage"]));
  });
});

describe("la page d'un chantier", () => {
  const un = project("a", "https://github.com/moi/un");
  const batch = (): ProjectReading => {
    const [ticket] = read("Le lot").tickets;
    return { kind: "read", tickets: [{ ...ticket!, kind: "batch", labelStep: "development", subTicketCount: 2 }], pullRequests: [] };
  };
  const closed = (...numbers: number[]): ClosedSubTicketsReading => ({ kind: "read", tickets: numbers.map((number) => ({ number, title: `Ticket ${number}`, url: "u", kind: null })) });

  it("lit son projet, puis ses tickets fermés, et prévient l'app à chaque fois", async () => {
    const { getPage, signals, calls } = await load([un], { un: batch }, [], {}, () => closed(2));

    expect(await getPage(1)).toEqual({ kind: "unread", failure: null });
    await vi.waitFor(() => expect(signals()).toBe(1));
    expect(await getPage(1)).toMatchObject({ kind: "read", page: { workstream: { title: "Le lot" }, tickets: [], closedSubTicketsPending: true } });
    await vi.waitFor(() => expect(signals()).toBe(2));
    expect(await getPage(1)).toMatchObject({ page: { tickets: [{ reference: "#2", state: "closed" }], closedSubTicketsPending: false } });
    expect(calls).toEqual(["readProject moi/un sur h1", "readClosedSubTickets 1 de moi/un sur h1"]);
  });

  it("ne relit les tickets fermés qu'après une nouvelle lecture du projet, et les garde si elle échoue", async () => {
    let answer = (): ClosedSubTicketsReading => closed(2);
    const { getPage, settled, signals, calls } = await load([un], { un: batch }, [], {}, () => answer());
    await settled();
    await getPage(1);
    await vi.waitFor(() => expect(signals()).toBe(2));
    await getPage(1);
    expect(calls).toHaveLength(2);

    answer = () => {
      throw new Error("machine éteinte");
    };
    later(60);
    await settled();
    await getPage(1);
    await vi.waitFor(() => expect(signals()).toBe(4));
    expect(await getPage(1)).toMatchObject({ page: { tickets: [{ reference: "#2" }], closedSubTicketsFailure: "unknown" } });
    expect(calls).toHaveLength(4);
  });

  it("ne lit rien de plus pour un ticket seul, et nomme ses threads comme bb", async () => {
    const threads = [thread("t", { title: null, titleFallback: "/grill-with-docs 1" })];
    const { getPage, settled, summarizeAll, calls } = await load([un], { un: () => read("Un") }, threads, { t: [human("/grill-with-docs 1")] });
    await summarizeAll();
    await settled();

    expect(await getPage(1)).toMatchObject({ page: { threads: [{ id: "t", title: "/grill-with-docs 1" }], closedSubTicketsPending: false } });
    expect(calls).toHaveLength(1);
  });

  it("n'est plus là quand son projet n'est plus au dashboard", async () => {
    const { getPage } = await load([un], { un: batch });

    expect(await getPage(1, "disparu")).toEqual({ kind: "gone" });
  });
});

describe("l'archivage d'un chantier fini", () => {
  const un = project("a", "https://github.com/moi/un");
  const ready = (numbers: number[]) => readTickets("development", numbers);
  const closedTicket = (number: number): TicketOrPullRequest => ({ type: "ticket", number, title: `Ticket ${number}`, url: `u${number}`, kind: null, parent: null, closedAt: 999_000 });
  /** Un développement de #1 au travail, dans `t`, et plus aucune page ouverte. `finish` ferme son ticket, puis arrête ce thread. */
  const loadWorking = async () => {
    const answers = { un: ready([1, 2]) };
    const loaded = await load([un], { un: () => answers.un }, [thread("t", { status: "active" })], { t: [human("/implement 1")] });
    loaded.numbers.known = [closedTicket(1)];
    await loaded.summarizeAll();
    const finish = async () => {
      answers.un = ready([2]);
      await loaded.change("thread.idle", "t", { status: "idle" });
    };
    return { ...loaded, finish };
  };

  it("suit l'arrêt d'un thread rattaché, page fermée", async () => {
    const { finish, archiving } = await loadWorking();

    await finish();

    await vi.waitFor(() => expect(archiving.archived).toEqual(["t"]));
  });

  it("suit aussi l'arrêt d'un thread d'un projet dont bb ne connaît pas le remote, et que rien n'a encore lu", async () => {
    const loaded = await load([project("b", null)], { deux: () => ready([2]) }, [thread("t", { projectId: "b", status: "active" })], { t: [human("/implement 1")] });
    loaded.remotes["/b"] = () => ({ kind: "read", url: "https://github.com/moi/deux" });
    loaded.numbers.known = [closedTicket(1)];
    await loaded.summarizeAll();

    await loaded.change("thread.idle", "t", { status: "idle" });

    await vi.waitFor(() => expect(loaded.archiving.archived).toEqual(["t"]));
  });

  it("précède le départ de la file", async () => {
    const { finish, launch, spawning, archiving } = await loadWorking();
    expect(await launch("development", "a/2")).toEqual({ kind: "queued" });
    const archivedAtDeparture: string[][] = [];
    spawning.before = async () => void archivedAtDeparture.push([...archiving.archived]);

    await finish();

    await vi.waitFor(() => expect(archivedAtDeparture).toEqual([["t"]]));
  });

  it("plus long que la fraîcheur d'une lecture ne la fait pas refaire avant le départ qui l'attend", async () => {
    const loaded = await load([un], { un: () => ready([2]) }, [thread("t")], { t: [human("/implement 1")] });
    loaded.numbers.known = [closedTicket(1)];
    await loaded.summarizeAll();
    loaded.archiving.refuse = () => {
      later(31);
      return false;
    };

    expect(await loaded.launch("development", "a/2")).toMatchObject({ kind: "launched" });

    expect(loaded.archiving.archived).toEqual(["t"]);
    expect(loaded.calls).toEqual(["readProject moi/un sur h1"]);
  });

  it("qui échoue ne retient pas la file, et se reprend à la lecture suivante", async () => {
    const { finish, launch, spawned, archiving, getDashboard } = await loadWorking();
    expect(await launch("development", "a/2")).toEqual({ kind: "queued" });
    archiving.refuse = (threadId) => threadId === "t";

    await finish();

    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    expect(archiving.archived).toEqual([]);
    archiving.refuse = () => false;
    later(31);
    await getDashboard();
    await vi.waitFor(() => expect(archiving.archived).toEqual(["t"]));
  });

  it("épargne le thread que l'humain a désarchivé après la fin du chantier", async () => {
    const { finish, archiving, change, settled } = await loadWorking();
    await finish();
    await vi.waitFor(() => expect(archiving.archived).toEqual(["t"]));

    await change("thread.unarchived", "t", { archivedAt: null });
    later(31);
    await settled();

    expect(archiving.archived).toEqual(["t"]);
  });
});

describe("les chantiers finis", () => {
  const un = project("a", "https://github.com/moi/un");
  const ticket = (number: number, facts: { parent?: number; closedAt?: number | null } = {}): TicketOrPullRequest => ({ type: "ticket", number, title: `Ticket ${number}`, url: `u${number}`, kind: null, parent: null, closedAt: 999_000, ...facts });
  const none: ProjectReading = { kind: "read", tickets: [], pullRequests: [] };
  const finished = ({ finishedWorkstreams: { workstreams } }: DashboardView) => workstreams.map(({ reference }) => reference);
  /** Un projet sans ticket ouvert, dont un thread a reçu cette commande. */
  const loadFinished = async (command: string, known: TicketOrPullRequest[]) => {
    const answers: Record<"un", ProjectReading> = { un: none };
    const loaded = await load([un], { un: () => answers.un }, [thread("t")], { t: [human(command), agent("Fini")] });
    loaded.numbers.known = known;
    await loaded.summarizeAll();
    /** La vue une fois relus le projet, puis les numéros fermés. */
    const reread = async () => {
      later(31);
      const before = loaded.signals();
      await loaded.getDashboard();
      await vi.waitFor(() => expect(loaded.signals()).toBeGreaterThan(before));
      await vi.waitFor(async () => expect((await loaded.getDashboard()).finishedWorkstreams.pending).toBe(false));
      return loaded.getDashboard();
    };
    return { ...loaded, answers, reread };
  };

  it("se lisent par les numéros des threads, jusqu'à leur ticket principal, et une seule fois", async () => {
    const { numbers, reread } = await loadFinished("/implement 2", [ticket(2, { parent: 1 }), ticket(1)]);

    expect(finished(await reread())).toEqual(["#1"]);
    expect(numbers.asked).toEqual([[2], [1]]);

    expect(finished(await reread())).toEqual(["#1"]);
    expect(numbers.asked).toHaveLength(2);
  });

  it("ne redemandent un numéro introuvable qu'à la lecture suivante du projet", async () => {
    const { numbers, reread, getDashboard } = await loadFinished("/implement 404", []);

    await reread();
    await getDashboard();
    expect(numbers.asked).toEqual([[404]]);

    await reread();
    expect(numbers.asked).toEqual([[404], [404]]);
  });

  it("oublient un ticket rouvert, et le relisent une fois refermé", async () => {
    const { numbers, answers, reread } = await loadFinished("/implement 1", [ticket(1)]);
    expect(finished(await reread())).toEqual(["#1"]);

    answers.un = read("Rouvert");
    const reopened = await reread();
    expect(finished(reopened)).toEqual([]);
    expect(titles(reopened)).toEqual(["Rouvert"]);

    answers.un = none;
    numbers.known = [ticket(1, { closedAt: 1_050_000 })];
    expect(finished(await reread())).toEqual(["#1"]);
    expect(numbers.asked).toEqual([[1], [1]]);
  });

  it("disent pourquoi ils ne se lisent pas, puis se retrouvent", async () => {
    const { numbers, rows, change, getDashboard, reread, getPage } = await loadFinished("/implement 1", [ticket(1)]);
    numbers.failure = "noAnswer";

    expect((await reread()).finishedWorkstreams).toEqual({ workstreams: [], pending: false, unreadable: [{ id: "a", name: "projet a", failure: "noAnswer" }] });
    expect(await getPage(1)).toEqual({ kind: "unread", failure: "noAnswer" });

    numbers.failure = null;
    // Un autre numéro à lire n'efface pas l'échec tant que le premier n'est pas relu.
    rows.t!.push(human("/implement 2", 3));
    await change("thread.active", "t");
    expect((await getDashboard()).finishedWorkstreams).toMatchObject({ pending: false, unreadable: [{ failure: "noAnswer" }] });

    expect((await reread()).finishedWorkstreams).toMatchObject({ workstreams: [{ reference: "#1" }], unreadable: [] });
    expect(await getPage(1)).toMatchObject({ kind: "read", page: { lastAgentMessage: "Fini" } });
  });
});
