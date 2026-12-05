import { describe, expect, it } from "vitest";
import { finishedMessages } from "./server";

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
