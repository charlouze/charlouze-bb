import { createFakePluginHost, makePluginAgentConfigurationContext, makeQueueEntry, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { VIEW_CHANGED } from "./channel";
import type { GrillingView } from "./grilling/reader";
import plugin, { finishedMessages } from "./server";

// Des lignes du timeline de bb réduites à ce que le serveur en lit ; `sourceSeqStart` dit quand chacune commence.
const human = (seq: number, text: string) => ({ kind: "conversation", role: "user", initiator: "user", messageSeq: seq, sourceSeqStart: seq, text });
const agent = (seq: number, text: string) => ({ kind: "conversation", role: "assistant", messageSeq: seq, sourceSeqStart: seq, text });
const tool = (seq: number) => ({ kind: "work", workKind: "tool", sourceSeqStart: seq });
const delegation = (seq: number, childRows: Parameters<typeof finishedMessages>[0]) => ({ kind: "work", workKind: "delegation", sourceSeqStart: seq, childRows });

describe("message terminé", () => {
  it("ne lit pas le message de l'agent en cours d'écriture, dernier élément du thread pendant que l'agent travaille", () => {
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

describe("réponses non envoyées", () => {
  const series = "❓ **Q1** - **Ordre** : on grille avant #12 ?\n➡️ Oui.\n\n---\n\n❓ **Q2** - **Nom** : lequel ?\n➡️ Oui.";

  /** Un plugin chargé sur un hôte factice, dont les métadonnées vivent en mémoire comme chez bb (`set` fusionne, `remove` efface), chaque appel rendant la main avant d'agir. */
  async function loaded() {
    const metadata: Record<string, unknown> = {};
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          get: async () => ({ providerId: "claude-code", status: "idle" }),
          timeline: async () => ({ rows: [agent(10, series)], timelinePage: { olderCursor: null } }),
          getPluginMetadata: async () => ({ ...metadata }),
          updatePluginMetadata: async ({ set = {}, remove = [] }: { set?: Record<string, unknown>; remove?: string[] }) => {
            await Promise.resolve();
            Object.assign(metadata, set);
            for (const key of remove) delete metadata[key];
            return metadata;
          },
        },
      },
    });
    await plugin(bb);
    const question = (number: number) => ({ threadId: "t", seriesId: "10", number });
    const questions = async () => ((await harness.callRpc("getView", { threadId: "t" })) as GrillingView).currentSeries!.questions;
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

describe("la vue dit si l'agent travaille", () => {
  /** Un plugin chargé sur un hôte factice, dont le thread claude-code a ce statut et ces lignes du timeline. */
  async function viewOf(status: string) {
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          get: async () => ({ providerId: "claude-code", status }),
          timeline: async () => ({ rows: [agent(1, "Bonjour.")], timelinePage: { olderCursor: null } }),
          getPluginMetadata: async () => null,
        },
      },
    });
    await plugin(bb);
    return (await harness.callRpc("getView", { threadId: "t" })) as { agentWorking: boolean };
  }

  // Un sous-agent en arrière-plan tient le thread dans un statut de travail : le statut seul en décide.
  it("selon le statut du thread, sous-agents en arrière-plan compris", async () => {
    for (const status of ["active", "starting", "stopping"]) expect((await viewOf(status)).agentWorking).toBe(true);
    for (const status of ["idle", "failed"]) expect((await viewOf(status)).agentWorking).toBe(false);
  });
});

describe("file des messages du thread", () => {
  /** Un plugin chargé sur un hôte factice, dont le thread arrêté pose Q1 et a ces messages en file. */
  async function loaded(...texts: string[]) {
    const queued = texts.map((text) => makeQueueEntry({ threadId: "t", content: [{ type: "text", text, mentions: [] }] }));
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          get: async () => ({ id: "t", providerId: "claude-code", status: "idle", queuedMessageCount: queued.length }),
          timeline: async () => ({ rows: [agent(1, "❓ **Q1** - **Ordre** : on grille ?\n➡️ Oui.")], timelinePage: { olderCursor: null } }),
          getPluginMetadata: async () => null,
          queuedMessages: { list: async () => queued },
        },
      },
    });
    await plugin(bb);
    return harness;
  }

  it("la vue dit si un message qui répond à la série y attend", async () => {
    const answerMessageQueued = async (...texts: string[]) =>
      ((await (await loaded(...texts)).callRpc("getView", { threadId: "t" })) as GrillingView).answerMessageQueued;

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
  async function viewOf(status: string, rows: unknown[], lastTurnEvent: TurnEvent | null | "échec") {
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          get: async () => ({ providerId: "claude-code", status }),
          timeline: async () => ({ rows, timelinePage: { olderCursor: null } }),
          getPluginMetadata: async () => ({}),
          storageLocation: async () => {
            throw new Error("sans fichier d'état");
          },
          events: {
            list: async () => {
              if (lastTurnEvent === "échec") throw new Error("journal illisible");
              return lastTurnEvent === null ? [] : [lastTurnEvent];
            },
          },
        },
      },
    });
    await plugin(bb);
    return (await harness.callRpc("getView", { threadId: "t" })) as GrillingView;
  }
  const seriesShown = async (status: string, lastTurnEvent: TurnEvent | null | "échec") =>
    (await viewOf(status, [human(1, "/grill-with-docs"), delegation(5, [tool(8)]), agent(10, series)], lastTurnEvent)).currentSeries?.seriesId;
  const mainRun = (state: string) => ({ type: "turn/mainRun/updated", data: { state } });

  it("montre la série, dernier élément du thread, dès que l'agent s'arrête pendant qu'un sous-agent travaille", async () => {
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

  /** Un plugin chargé sur un hôte factice, dont le thread codex a ce statut et pose Q1, sans événement de tour qui en dise la fin d'écriture. */
  async function loaded(status: string) {
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          get: async () => ({ providerId: "codex", status }),
          timeline: async () => ({ rows: [human(1, "/grill-with-docs"), agent(10, series)], timelinePage: { olderCursor: null } }),
          getPluginMetadata: async () => null,
          events: { list: async () => [{ type: "turn/started" }] },
        },
      },
    });
    await plugin(bb);
    return harness;
  }
  const seriesShown = async (status: string) =>
    ((await (await loaded(status)).callRpc("getView", { threadId: "t" })) as GrillingView).currentSeries?.seriesId;

  it("lit la série à la fin du travail du thread quand le provider ne signale pas la fin d'écriture", async () => {
    expect(await seriesShown("active")).toBeUndefined();
    expect(await seriesShown("idle")).toBe("10");
  });

  it("donne la consigne à l'agent", async () => {
    const context = makePluginAgentConfigurationContext();
    const { instructions } = await (await loaded("idle")).resolveAgentConfiguration({ ...context, provider: { ...context.provider, id: "codex" } });

    expect(instructions).toContain("grilling.json");
  });

  it("prévient l'app quand le thread change", async () => {
    const harness = await loaded("idle");
    const thread = makeThreadResponse({ id: "t", providerId: "codex" });

    await harness.emitThreadEvent("experimental_thread.events", { thread, sequence: 1 });

    expect(harness.realtimeSignals).toContainEqual({ channel: VIEW_CHANGED, payload: { threadId: "t" } });
  });
});
