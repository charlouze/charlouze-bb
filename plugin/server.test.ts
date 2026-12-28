import { createFakePluginHost, makePluginAgentConfigurationContext, makeQueueEntry, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { VIEW_CHANGED } from "./channel";
import type { GrillingView } from "./grilling/reader";
import type { GithubReading, GuidedReviewView } from "./guided-review/reader";
import plugin, { finishedMessages } from "./server";

// Des lignes du timeline de bb réduites à ce que le serveur en lit ; `sourceSeqStart` dit quand chacune commence.
const human = (seq: number, text: string) => ({ kind: "conversation", role: "user", initiator: "user", messageSeq: seq, sourceSeqStart: seq, startedAt: seq, text });
const agent = (seq: number, text: string) => ({ kind: "conversation", role: "assistant", messageSeq: seq, sourceSeqStart: seq, startedAt: seq, text });
const tool = (seq: number) => ({ kind: "work", workKind: "tool", sourceSeqStart: seq });
const delegation = (seq: number, childRows: Parameters<typeof finishedMessages>[0]) => ({ kind: "work", workKind: "delegation", sourceSeqStart: seq, childRows });

/**
 * Un plugin chargé sur un hôte factice, et son thread `t` : claude-code et arrêté, sauf ce que dit `thread`, avec `rows` pour
 * timeline, sans métadonnées ni fichier d'état. `threads` et `files` remplacent ou ajoutent des appels du SDK ;
 * `readReviews` répond à la place de l'entrée hôte.
 */
async function load({
  thread = {},
  rows = [],
  threads = {},
  files = {},
  readReviews,
}: {
  thread?: object;
  rows?: unknown[];
  threads?: object;
  files?: object;
  readReviews?: () => Promise<GithubReading>;
}) {
  const { bb, harness } = createFakePluginHost({
    experimental_callHostRpc: readReviews,
    sdk: {
      threads: {
        get: async () => ({ id: "t", providerId: "claude-code", status: "idle", environmentId: "env", ...thread }),
        timeline: async () => ({ rows, timelinePage: { olderCursor: null } }),
        getPluginMetadata: async () => null,
        ...threads,
      },
      files,
      environments: { get: async () => ({ hostId: "h", path: "/depot" }) },
    },
  });
  await plugin(bb);
  return harness;
}
type Harness = Awaited<ReturnType<typeof load>>;
const viewIn = async (harness: Harness) => (await harness.callRpc("getView", { threadId: "t" })) as GrillingView;

describe("message terminé", () => {
  it("ne lit pas le message de l'agent en cours d'écriture, dernière entrée du thread pendant que l'agent travaille", () => {
    const rows = [human(1, "/grill-with-docs"), tool(5), agent(10, "Q1"), tool(20), agent(30, "Q5 en cours")];

    expect(finishedMessages(rows, true).map((m) => m.id)).toEqual(["1", "10"]);
  });

  it("lit le message que suit un appel d'outil, même si l'agent travaille encore", () => {
    const rows = [human(1, "/grill-with-docs"), agent(10, "Q1"), tool(20)];

    expect(finishedMessages(rows, true).map((m) => m.id)).toEqual(["1", "10"]);
  });

  it("lit le message que suit une délégation à un sous-agent", () => {
    const rows = [human(1, "/grill-with-docs"), agent(10, "Q1"), delegation(20, [tool(30)])];

    expect(finishedMessages(rows, true).map((m) => m.id)).toEqual(["1", "10"]);
  });

  it("ne tient pas pour terminé le message en cours d'écriture pendant l'activité d'un sous-agent lancé avant lui", () => {
    // thr_ghjixak8c6 : le sous-agent en arrière-plan est lancé avant Q1–Q4 et travaille après, sous sa délégation.
    const rows = [human(1, "/grill-with-docs"), delegation(53, [tool(82), agent(109, "rapport du sous-agent")]), agent(71, "Q1 à Q4")];

    expect(finishedMessages(rows, true).map((m) => m.id)).toEqual(["1"]);
  });

  it("tient le dernier message du timeline pour en cours d'écriture quand les lignes ne disent pas quand elles commencent", () => {
    const rows = [human(1, "/grill-with-docs"), agent(10, "Q1")].map(({ sourceSeqStart, ...row }) => row);

    expect(finishedMessages(rows, true).map((m) => m.id)).toEqual(["1"]);
  });

  it("lit le dernier message une fois que l'agent ne travaille plus", () => {
    const rows = [human(1, "/grill-with-docs"), agent(10, "Q1")];

    expect(finishedMessages(rows, false).map((m) => m.id)).toEqual(["1", "10"]);
  });
});

/** Des métadonnées en mémoire comme chez bb (`set` fusionne, `remove` efface), chaque écriture rendant la main avant d'agir. */
function inMemoryMetadata() {
  const metadata: Record<string, unknown> = {};
  return {
    getPluginMetadata: async () => ({ ...metadata }),
    updatePluginMetadata: async ({ set = {}, remove = [] }: { set?: Record<string, unknown>; remove?: string[] }) => {
      await Promise.resolve();
      Object.assign(metadata, set);
      for (const key of remove) delete metadata[key];
      return metadata;
    },
  };
}

describe("réponses non envoyées", () => {
  const series = "❓ **Q1** - **Ordre** : on grille avant #12 ?\n➡️ Oui.\n\n---\n\n❓ **Q2** - **Nom** : lequel ?\n➡️ Oui.";

  async function loaded() {
    const harness = await load({ rows: [agent(10, series)], threads: inMemoryMetadata() });
    const question = (number: number) => ({ threadId: "t", seriesId: "10", number });
    const questions = async () => (await viewIn(harness)).currentSeries!.questions;
    return { harness, question, questions };
  }

  it("garde toutes deux deux réponses enregistrées en même temps", async () => {
    const { harness, question, questions } = await loaded();

    await Promise.all([
      harness.callRpc("saveAnswer", { ...question(1), answer: { kind: "yes" } }),
      harness.callRpc("saveAnswer", { ...question(2), answer: { kind: "free", text: "Flux" } }),
    ]);

    expect((await questions()).map((q) => q.answerState.kind)).toEqual(["unsent", "unsent"]);
  });

  it("garde le texte pas encore validé jusqu'à la réponse à sa question", async () => {
    const { harness, question, questions } = await loaded();

    await harness.callRpc("saveUnvalidatedText", { ...question(1), text: "oui,\nmais" });
    await harness.callRpc("saveUnvalidatedText", { ...question(2), text: "Fl" });
    expect((await questions()).map((q) => q.freeAnswerText)).toEqual(["oui,\nmais", "Fl"]);

    await harness.callRpc("saveAnswer", { ...question(1), answer: { kind: "yes" } });
    expect((await questions()).map((q) => q.freeAnswerText)).toEqual(["", "Fl"]);
  });
});

describe("revue guidée", () => {
  const item = (key: string) => `🔎 **${key}** - **Titre** : point libre · #1\n\n**Enjeu** : x\n\n➡️ ok`;
  const guidedReviewIn = async (harness: Harness) => (await harness.callRpc("getGuidedReview", { threadId: "t" })) as GuidedReviewView;

  it("se lit dans le transcript du thread", async () => {
    const harness = await load({ rows: [human(1, "/guided-review 1"), agent(10, item("E1")), human(20, "E1 : oui")] });

    expect((await guidedReviewIn(harness)).reviewLine).toEqual({ verdictCount: 1, expectedCount: 1, trivialCount: 0, onHoldCount: 0 });
  });

  it("ne montre pas l'élément que l'agent écrit encore", async () => {
    const harness = await load({
      thread: { status: "active" },
      rows: [human(1, "/guided-review 1"), agent(10, item("E1")), tool(20), agent(30, item("E2"))],
      threads: { events: { list: async () => [] } },
    });

    expect((await guidedReviewIn(harness)).itemCount).toBe(1);
  });

  it("garde les verdicts et le texte enregistrés en même temps, et prévient l'app", async () => {
    const harness = await load({ rows: [agent(10, `${item("E1")}\n\n${item("E2")}`)], threads: inMemoryMetadata() });

    await Promise.all([
      harness.callRpc("saveVerdicts", { threadId: "t", verdicts: [{ key: "E1", messageId: "10", verdict: { kind: "adopted" } }] }),
      harness.callRpc("saveVerdicts", { threadId: "t", verdicts: [{ key: "E2", messageId: "10", verdict: { kind: "changeRequest", text: "Non" } }] }),
      harness.callRpc("saveVerdictText", { threadId: "t", key: "E1", messageId: "10", kind: "changeRequest", text: "Et si" }),
    ]);

    const view = await guidedReviewIn(harness);
    expect(view.sending.message).toBe("E1 : oui\nE2 : Non");
    expect(view.proposedOks[0]!.judging!.verdictTexts.changeRequest).toBe("Et si");
    expect(harness.realtimeSignals).toContainEqual({ channel: VIEW_CHANGED, payload: { threadId: "t" } });
  });

  it("garde le verdict d'une vérification manuelle, et refuse un échec sans texte", async () => {
    const harness = await load({ rows: [agent(10, item("V1"))], threads: inMemoryMetadata() });
    const save = (verdict: object) => harness.callRpc("saveVerdicts", { threadId: "t", verdicts: [{ key: "V1", messageId: "10", verdict }] });

    await expect(save({ kind: "failed", text: " " })).rejects.toThrow();
    await save({ kind: "postponed", text: "" });

    expect((await guidedReviewIn(harness)).sending.message).toBe("V1 : reportée : sans raison donnée");
  });

  it("garde l'événement choisi pour chaque couche, et refuse un événement inconnu", async () => {
    const shown = `${item("E1")}\n\n📤 **#1** - **Commenter**\n\n**Message** : Relu.\n\n📤 **#2** - **Commenter**\n\n**Message** : Relu.`;
    const harness = await load({ rows: [agent(10, shown)], threads: inMemoryMetadata() });
    const save = (layer: number, event: string) => harness.callRpc("saveReviewEvents", { threadId: "t", events: [{ layer, messageId: "10", event }] });

    await expect(save(1, "dismiss")).rejects.toThrow();
    await Promise.all([save(1, "requestChanges"), save(2, "approve")]);

    expect((await guidedReviewIn(harness)).submission!.sending.message).toBe("Poste les reviews : #1 Demander des changements · #2 Approuver");
  });

  it("dit si un message de verdicts attend dans la file", async () => {
    const harness = await load({
      thread: { queuedMessageCount: 1 },
      rows: [agent(10, item("E1"))],
      threads: { queuedMessages: { list: async () => [{ content: [{ type: "text", text: "E1 : oui" }] }] } },
    });

    expect((await guidedReviewIn(harness)).sending.canArrive).toBe(true);
  });
});

describe("reviews postées", () => {
  const shown = "🔎 **E1** - **Titre** : point libre · #7\n\n**Enjeu** : x\n\n➡️ ok\n\n---\n\n📤 **#7** - **Commenter**\n\n**Message** : Relu.";
  const posted: GithubReading = { kind: "read", account: "moi", reviews: [{ layer: 7, author: "moi", postedAt: 30, url: "u", event: "comment" }], notFoundLayers: [] };

  /** Un thread qui a montré la soumission, dont l'entrée hôte répond par `readReviews`. */
  async function loaded(readReviews: () => Promise<GithubReading>, thread = {}, threads = {}) {
    const rows = [agent(10, shown)];
    const harness = await load({ rows, thread, threads: { ...inMemoryMetadata(), ...threads }, files: { read: async () => Promise.reject(new Error("absent")) }, readReviews });
    const stop = (event: "thread.idle" | "thread.failed" = "thread.idle") => harness.emitThreadEvent(event, { thread: { id: "t" } } as never);
    const submission = async () => ((await harness.callRpc("getGuidedReview", { threadId: "t" })) as GuidedReviewView).submission!;
    return { rows, harness, stop, submission };
  }

  it.each(["thread.idle", "thread.failed"] as const)("se lisent sur la machine et dans le répertoire du thread à %s, une seule fois", async (event) => {
    const { rows, harness, stop, submission } = await loaded(async () => posted);
    await stop(event);
    expect(harness.experimental_hostRpcCalls).toEqual([]);

    rows.push(human(20, "approuve") as never);
    await stop(event);
    await stop(event);

    expect(harness.experimental_hostRpcCalls).toHaveLength(1);
    expect(harness.experimental_hostRpcCalls[0]).toMatchObject({ method: "readReviews", input: { cwd: "/depot", layers: [7] }, hostId: "h" });
    expect((await submission()).layerReviews[0]!.posting).toEqual({ kind: "posted", event: "comment", url: "u" });
    expect(harness.realtimeSignals.at(-1)).toEqual({ channel: VIEW_CHANGED, payload: { threadId: "t" } });
  });

  it("sont en attente pendant la lecture", async () => {
    let answer = (_: GithubReading) => {};
    const { rows, harness, stop, submission } = await loaded(() => new Promise((resolve) => (answer = resolve)));
    rows.push(human(20, "approuve") as never);
    const stopped = stop();
    while (harness.experimental_hostRpcCalls.length === 0) await new Promise((resolve) => setTimeout(resolve));

    expect((await submission()).state).toEqual({ kind: "replying" });
    answer(posted);
    await stopped;
    expect((await submission()).postedCount).toBe(1);
  });

  it("se lisent l'une après l'autre quand l'agent s'arrête deux fois, et restent attendues jusqu'à la dernière", async () => {
    const answers: ((reading: GithubReading) => void)[] = [];
    const { rows, stop, submission } = await loaded(() => new Promise((resolve) => void answers.push(resolve)));
    const readingStarted = async (count: number) => {
      while (answers.length < count) await new Promise((resolve) => setTimeout(resolve));
    };
    rows.push(human(20, "approuve") as never);
    const first = stop();
    await readingStarted(1);
    rows.push(human(40, "continue") as never);
    const second = stop();
    answers[0]!({ kind: "read", account: "moi", reviews: [], notFoundLayers: [] });
    await first;
    await readingStarted(2);

    expect((await submission()).state).toEqual({ kind: "replying" });
    answers[1]!(posted);
    await second;
    expect(await submission()).toMatchObject({ postedCount: 1, lineHidden: false });
  });

  it("préviennent l'app quand elles ne peuvent pas être notées, sans rien dire à poster", async () => {
    const { rows, harness, stop, submission } = await loaded(async () => posted, {}, { updatePluginMetadata: async () => Promise.reject(new Error("trop gros")) });
    rows.push(human(20, "approuve") as never);
    await stop();

    expect(harness.realtimeSignals).toHaveLength(2);
    expect(await submission()).toMatchObject({ state: { kind: "unread", failure: "notRead" }, toPostCount: 0 });
  });

  it.each([
    ["l'hôte ne répond pas", {}],
    ["le thread n'a pas d'environnement", { environmentId: null }],
  ])("ne se disent pas à poster quand %s", async (_, thread) => {
    const { rows, stop, submission } = await loaded(async () => Promise.reject(new Error("hors ligne")), thread);
    rows.push(human(20, "approuve") as never);
    await stop();

    expect(await submission()).toMatchObject({ state: { kind: "unread", failure: "unknown" }, toPostCount: 0 });
  });
});

describe("fin du grilling", () => {
  /** Le plugin d'un thread qui a posé Q1 et dont le fichier d'état porte ce `finishedAfter`, avec les écritures de métadonnées reçues. */
  async function loaded(finishedAfter: number | null = 1) {
    const rows = [human(1, "/grilling"), agent(2, "❓ **Q1** - **Ordre** : on grille ?\n➡️ Oui."), human(3, "Q1 : oui"), agent(4, "C'est tout.")];
    const metadata: Record<string, unknown> = {};
    const writes: unknown[] = [];
    const harness = await load({
      rows,
      threads: {
        getPluginMetadata: async () => ({ ...metadata }),
        updatePluginMetadata: async ({ set = {} }: { set?: Record<string, unknown> }) => {
          writes.push(set);
          return Object.assign(metadata, set);
        },
        storageLocation: async () => ({ hostId: "h", storageRootPath: "/s" }),
      },
      files: { read: async () => ({ contentEncoding: "utf8", content: JSON.stringify({ version: 1, finishedAfter }) }) },
    });
    const stop = (event: "thread.idle" | "thread.failed" = "thread.idle") =>
      harness.emitThreadEvent(event, { thread: { id: "t", providerId: "claude-code" } } as never);
    const line = async () => (await viewIn(harness)).grillingLine;
    return { rows, writes, stop, line };
  }

  it("est notée une seule fois, quand l'agent s'arrête, et la ligne disparaît au message suivant de l'humain", async () => {
    const { rows, writes, stop, line } = await loaded();
    expect(writes).toEqual([]);

    await stop();
    expect(writes).toHaveLength(1);
    expect(await line()).toMatchObject({ kind: "finished" });

    rows.push(human(5, "Merci !"), agent(6, "De rien."));
    await stop();
    expect(writes).toHaveLength(1);
    expect(await line()).toBeNull();
  });

  it("est notée aussi quand l'agent s'arrête sur une erreur", async () => {
    const { writes, stop } = await loaded();

    await stop("thread.failed");

    expect(writes).toHaveLength(1);
  });

  it("n'est pas notée quand l'agent s'arrête sans l'avoir signalée", async () => {
    const { writes, stop } = await loaded(null);

    await stop();

    expect(writes).toEqual([]);
  });
});

describe("la vue dit si l'agent travaille", () => {
  const agentWorking = async (status: string) => (await viewIn(await load({ thread: { status }, rows: [agent(1, "Bonjour.")] }))).agentWorking;

  // Un sous-agent en arrière-plan tient le thread dans un statut de travail : le statut seul en décide.
  it("selon le statut du thread, sous-agents en arrière-plan compris", async () => {
    for (const status of ["active", "starting", "stopping"]) expect(await agentWorking(status)).toBe(true);
    for (const status of ["idle", "failed"]) expect(await agentWorking(status)).toBe(false);
  });
});

describe("file des messages du thread", () => {
  /** Le plugin d'un thread arrêté qui pose Q1 et a ces messages en file. */
  async function loaded(...texts: string[]) {
    const queued = texts.map((text) => makeQueueEntry({ threadId: "t", content: [{ type: "text", text, mentions: [] }] }));
    return load({
      thread: { queuedMessageCount: queued.length },
      rows: [agent(1, "❓ **Q1** - **Ordre** : on grille ?\n➡️ Oui.")],
      threads: { queuedMessages: { list: async () => queued } },
    });
  }

  it("la vue dit si un message qui répond à la série y attend", async () => {
    const answerMessageQueued = async (...texts: string[]) => (await viewIn(await loaded(...texts))).answerMessageQueued;

    expect(await answerMessageQueued()).toBe(false);
    expect(await answerMessageQueued("Pense aussi au README.")).toBe(false);
    expect(await answerMessageQueued("Pense aussi au README.", "Q1 : oui")).toBe(true);
  });

  it("l'app est prévenue quand un message en est retiré, même agent arrêté", async () => {
    const harness = await loaded();

    await harness.emitThreadEvent("message.cancelled", { entry: makeQueueEntry({ threadId: "t" }) });

    expect(harness.realtimeSignals).toContainEqual({ channel: VIEW_CHANGED, payload: { threadId: "t" } });
  });
});

describe("série en cours pendant le travail d'un sous-agent", () => {
  const series = "❓ **Q1** - **Ordre** : on grille avant #12 ?\n➡️ Oui.";
  type TurnEvent = { type: string; data?: { state: string } };

  /** La vue d'un thread claude-code au statut `status`, dont le timeline est `rows` et le dernier événement de tour `lastTurnEvent`. */
  const viewOf = async (status: string, rows: unknown[], lastTurnEvent: TurnEvent | null | "échec") =>
    viewIn(
      await load({
        thread: { status },
        rows,
        threads: {
          events: {
            list: async () => {
              if (lastTurnEvent === "échec") throw new Error("journal illisible");
              return lastTurnEvent === null ? [] : [lastTurnEvent];
            },
          },
        },
      }),
    );
  const seriesShown = async (status: string, lastTurnEvent: TurnEvent | null | "échec") =>
    (await viewOf(status, [human(1, "/grill-with-docs"), delegation(5, [tool(8)]), agent(10, series)], lastTurnEvent)).currentSeries?.seriesId;
  const mainRun = (state: string) => ({ type: "turn/mainRun/updated", data: { state } });

  it("montre la série, dernière entrée du thread, dès que l'agent s'arrête pendant qu'un sous-agent travaille", async () => {
    expect(await seriesShown("active", mainRun("idle"))).toBe("10");
  });

  it("dit encore que l'agent travaille une fois qu'il s'est arrêté, tant qu'un sous-agent travaille", async () => {
    expect((await viewOf("active", [agent(10, series)], mainRun("idle"))).agentWorking).toBe(true);
  });

  it.each([
    ["au début du tour", { type: "turn/started" }],
    ["après un message de l'humain", { type: "turn/input/accepted" }],
    ["après le réveil par la fin d'un sous-agent", mainRun("running")],
  ])("ne la montre pas tant que l'agent l'écrit, %s", async (_, event) => {
    expect(await seriesShown("active", event)).toBeUndefined();
  });

  it.each([
    ["ne rend rien", null],
    ["échoue", "échec" as const],
  ])("ne la montre pas pendant que le thread travaille quand la lecture des événements %s", async (_, event) => {
    expect(await seriesShown("active", event)).toBeUndefined();
  });

  it("la montre une fois que le thread ne travaille plus", async () => {
    expect(await seriesShown("idle", { type: "turn/started" })).toBe("10");
  });
});

describe("thread d'un autre provider que claude-code", () => {
  const series = "❓ **Q1** - **Ordre** : on grille avant #12 ?\n➡️ Oui.";

  /** Le plugin d'un thread codex qui a ce statut et pose Q1, sans événement de tour qui en dise la fin d'écriture. */
  const loaded = (status: string) =>
    load({
      thread: { providerId: "codex", status },
      rows: [human(1, "/grill-with-docs"), agent(10, series)],
      threads: { events: { list: async () => [{ type: "turn/started" }] } },
    });
  const seriesShown = async (status: string) => (await viewIn(await loaded(status))).currentSeries?.seriesId;

  it("lit la série à la fin du travail du thread quand le provider ne signale pas la fin d'écriture", async () => {
    expect(await seriesShown("active")).toBeUndefined();
    expect(await seriesShown("idle")).toBe("10");
  });

  it("donne la consigne à l'agent", async () => {
    const context = makePluginAgentConfigurationContext();
    const { instructions } = await (await loaded("idle")).resolveAgentConfiguration({ ...context, provider: { ...context.provider, id: "codex" } });

    expect(instructions).toContain("grilling.json");
    expect(instructions).toContain("le plugin Charlouze de bb lit tes séries");
  });

  it("prévient l'app quand le thread change", async () => {
    const harness = await loaded("idle");
    const thread = makeThreadResponse({ id: "t", providerId: "codex" });

    await harness.emitThreadEvent("experimental_thread.events", { thread, sequence: 1 });

    expect(harness.realtimeSignals).toContainEqual({ channel: VIEW_CHANGED, payload: { threadId: "t" } });
  });
});
