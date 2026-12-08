import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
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
  /** Un plugin chargé sur un hôte factice, dont les métadonnées du thread vivent en mémoire comme chez bb (`set` fusionne, `remove` efface). */
  async function loaded(metadata: Record<string, unknown>) {
    const { bb, harness } = createFakePluginHost({
      sdk: {
        threads: {
          getPluginMetadata: async () => metadata,
          updatePluginMetadata: async ({ set = {}, remove = [] }: { set?: Record<string, unknown>; remove?: string[] }) => {
            Object.assign(metadata, set);
            for (const key of remove) delete metadata[key];
            return metadata;
          },
        },
      },
    });
    await plugin(bb);
    return harness;
  }

  it("efface à l'envoi les réponses de toutes les séries réunies dans la série en cours, et elles seules", async () => {
    const metadata: Record<string, unknown> = { "333": { Q1: { kind: "yes" } } };
    const harness = await loaded(metadata);
    await harness.callRpc("saveAnswer", { threadId: "t", seriesId: "816", number: 17, answer: { kind: "yes" } });
    await harness.callRpc("saveAnswer", { threadId: "t", seriesId: "817", number: 20, answer: { kind: "free", text: "non" } });

    await harness.callRpc("clearSeries", { threadId: "t", seriesIds: ["816", "817"] });

    expect(metadata).toEqual({ "333": { Q1: { kind: "yes" } } });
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

describe("série en cours pendant le travail d'un sous-agent", () => {
  const series = "❓ **Q1** - **Ordre** : on grille avant #12 ?\n➡️ Oui.";
  const discussion = "Sur Q1, pas encore une réponse : pourquoi avant ?";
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
    (await viewOf(status, [human(1, "/grill-with-docs"), delegation(5, [tool(8)]), agent(10, series)], lastTurnEvent)).currentSeries?.seriesIds;
  const mainRun = (state: string) => ({ type: "turn/mainRun/updated", data: { state } });

  it("montre la série, dernier élément du thread, dès que l'agent s'arrête pendant qu'un sous-agent travaille", async () => {
    expect(await seriesShown("active", mainRun("idle"))).toEqual(["10"]);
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
    expect(await seriesShown("idle", { type: "turn/started" })).toEqual(["10"]);
  });

  it("entre dans la discussion la réponse de l'agent qui s'est arrêté pendant qu'un sous-agent travaille", async () => {
    const rows = [agent(10, series), human(20, discussion), delegation(25, [tool(28)]), agent(30, "Parce que #12 en dépend.")];

    const question = (await viewOf("active", rows, mainRun("idle"))).currentSeries?.questions[0];

    expect(question?.discussion.at(-1)).toMatchObject({ id: "30", text: "Parce que #12 en dépend." });
    expect(question?.agentReplying).toBe(false);
  });
});
