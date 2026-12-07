import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { withBannerCollapsed } from "./grilling/reader";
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

describe("réponses non envoyées et bannière réduite", () => {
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

  it("écrit l'état réduit de la bannière avec la dernière série, puis l'efface à la réouverture, sans toucher aux réponses", async () => {
    const metadata: Record<string, unknown> = { "816": { Q17: { kind: "yes" } } };
    const harness = await loaded(metadata);

    await harness.callRpc("setBannerCollapsed", { threadId: "t", lastSeriesId: "816" });
    expect(metadata).toEqual({ "816": { Q17: { kind: "yes" } }, ...withBannerCollapsed("816") });

    await harness.callRpc("setBannerCollapsed", { threadId: "t", lastSeriesId: null });
    expect(metadata).toEqual({ "816": { Q17: { kind: "yes" } } });
  });

  it("refuse une réouverture sans lastSeriesId : bb ne transporte pas `undefined`, l'app envoie null", async () => {
    const harness = await loaded({});

    // L'hôte factice efface la clé à `undefined` au lieu de la refuser comme bb : c'est le schéma qui la refuse ici.
    await expect(harness.callRpc("setBannerCollapsed", { threadId: "t", lastSeriesId: undefined })).rejects.toThrow("rpc input validation failed");
  });

  it("laisse à l'envoi l'état réduit de la bannière", async () => {
    const metadata: Record<string, unknown> = { "816": { Q17: { kind: "yes" } } };
    const harness = await loaded(metadata);
    await harness.callRpc("setBannerCollapsed", { threadId: "t", lastSeriesId: "816" });

    await harness.callRpc("clearSeries", { threadId: "t", seriesIds: ["816"] });

    expect(metadata).toEqual(withBannerCollapsed("816"));
  });
});
