// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling } from "./grilling/reader";
import { readGuidedReview } from "./guided-review/reader";
import { OVER_THREAD_QUERY } from "./panel";
import type { ArrivalPlace } from "./sitting";
import type { ThreadMessage } from "./thread";
import type { DashboardView } from "./workstreams/reader";

const app = await loadPluginApp(() => import("./app"));
const dashboard = app.navPanels[0]!;
const headerRow = app.threadHeaderRows[0]!;
const [grillingLine, reviewLine] = app.composerCustomizations.map(({ banners }) => banners![0]!);

const agent = (id: string, path: string): ThreadMessage => ({ id, author: "agent", text: readFileSync(`${import.meta.dirname}/${path}`, "utf8"), startedAt: 0 });
const series = [agent("816", "grilling/fixtures/series-3.assistant.txt")];
const guidedReview = [agent("666", "guided-review/fixtures/review-thr_qntpmg6yb9-02.assistant.txt")];

/** Sur un téléphone, le panneau couvre le thread. */
const setWidth = (device: "phone" | "desktop") =>
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: query === OVER_THREAD_QUERY && device === "phone", addEventListener: () => {}, removeEventListener: () => {} }),
  });

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as never;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Appuie, dans le dashboard, sur l'action d'un chantier qui ouvre `threadId`. */
async function openFromDashboard(threadId: string, place: ArrivalPlace) {
  const action = { label: "Ouvrir", target: { kind: "thread", threadId, place } } as const;
  const workstream = { id: "p/1", projectName: "p", reference: "#1", title: "t", whoActs: "human", detail: null, action, stepName: "En cadrage", url: "u", blockedBy: [], queued: null, secondAction: null, awaitingAnswer: [] } as const;
  const workstreams = [workstream as never];
  const view: DashboardView = { awaitingHuman: workstreams, withoutHuman: [], kanban: [{ name: "Cadrage", cards: workstreams }], launchQueues: [], onlyInQueueCount: 0, backlog: [], finishedWorkstreams: { workstreams: [], pending: false, unreadable: [] }, projects: [{ id: "p", name: "p" }], unreadable: [], firstReadingPending: false };
  const slot = renderSlot(dashboard, { subPath: "" }, { rpc: { getDashboard: () => view } as never });
  fireEvent.click(await slot.findByRole("button", { name: "Ouvrir #1" }));
  expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId }]);
  slot.unmount();
}

/** Ce que bb monte d'un thread ouvert : la rangée sous son en-tête, puis une ligne au-dessus du composer. */
function showThread(threadId: string, line: unknown, messages: ThreadMessage[], openTab = () => true) {
  const options = {
    rpc: { getView: () => readGrilling({ messages, metadata: {} }), getGuidedReview: () => readGuidedReview({ messages, metadata: {} }) } as never,
    context: { threadId },
    experimental_panel: { openTab, close: () => true },
  };
  const header = renderSlot(headerRow, { threadId, projectId: "p", environment: null }, options);
  const banner = renderSlot(line as never, {}, options);
  return { banner, panelCalls: header.inspection.experimental_panelCalls, rerender: () => header.rerender(<headerRow.component threadId={threadId} projectId="p" environment={null} />), leave: () => (header.unmount(), banner.unmount()) };
}

it.each([
  ["la série", "currentSeries", grillingLine, series, "Répondre"],
  ["la revue guidée", "guidedReview", reviewLine, guidedReview, "Reprendre"],
] as const)("arrive sur %s dépliée, sur bureau, une seule fois", async (_, place, line, messages, openLabel) => {
  setWidth("desktop");
  await openFromDashboard("thr_1", place);
  const arrived = showThread("thr_1", line, messages);
  await arrived.banner.findByRole("button", { name: "Réduire" });
  expect(arrived.panelCalls).toEqual([]);

  arrived.leave();
  const reopened = showThread("thr_1", line, messages);
  await reopened.banner.findByRole("button", { name: openLabel });
  expect(reopened.banner.queryByRole("button", { name: "Réduire" })).toBeNull();
});

it.each([
  ["Grilling", "currentSeries", series, { tab: { id: "grilling" }, target: "questions" }],
  ["Revue", "guidedReview", guidedReview, { tab: { id: "guided-review" } }],
] as const)("ouvre l'onglet %s, sur téléphone, une seule fois", async (_, place, messages, options) => {
  setWidth("phone");
  await openFromDashboard("thr_1", place);
  const arrived = showThread("thr_1", grillingLine, messages);
  expect(arrived.panelCalls).toMatchObject([{ method: "openTab", options }]);

  arrived.leave();
  expect(showThread("thr_1", grillingLine, messages).panelCalls).toEqual([]);
});

it("attend que l'onglet existe, bb le refusant tant que sa vue n'est pas lue", async () => {
  setWidth("phone");
  await openFromDashboard("thr_1", "currentSeries");
  let listed = false;
  const { panelCalls, rerender } = showThread("thr_1", grillingLine, series, () => listed);
  expect(panelCalls).toHaveLength(1);

  listed = true;
  rerender();
  expect(panelCalls).toHaveLength(2);
  rerender();
  expect(panelCalls).toHaveLength(2);
});

it.each(["phone", "desktop"] as const)("ferme le panneau pour arriver sur la conversation, sur %s, une seule fois", async (device) => {
  setWidth(device);
  await openFromDashboard("thr_1", "conversation");
  const arrived = showThread("thr_1", grillingLine, []);
  expect(arrived.panelCalls).toEqual([{ method: "close" }]);

  arrived.leave();
  expect(showThread("thr_1", grillingLine, []).panelCalls).toEqual([]);
});

it("ne sert pas à un autre thread", async () => {
  setWidth("desktop");
  await openFromDashboard("thr_1", "currentSeries");

  const { banner } = showThread("thr_2", grillingLine, series);
  await banner.findByRole("button", { name: "Répondre" });
});

it("n'ouvre pas une série posée longtemps après l'arrivée sur une série disparue", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  setWidth("desktop");
  await openFromDashboard("thr_1", "currentSeries");
  const messages: ThreadMessage[] = [];
  const { banner } = showThread("thr_1", grillingLine, messages);

  await act(() => vi.advanceTimersByTimeAsync(20_000));
  messages.push(...series);
  await banner.behavior.emitRealtime(VIEW_CHANGED, { threadId: "thr_1" });

  await banner.findByRole("button", { name: "Répondre" });
});

it("arrive aussi dans un thread déjà affiché", async () => {
  setWidth("desktop");
  const { banner } = showThread("thr_1", grillingLine, series);
  await banner.findByRole("button", { name: "Répondre" });

  await openFromDashboard("thr_1", "currentSeries");

  await banner.findByRole("button", { name: "Réduire" });
});
