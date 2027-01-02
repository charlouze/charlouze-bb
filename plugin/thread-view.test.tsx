// @vitest-environment jsdom
import { act, cleanup } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import type { ComponentType } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling } from "./grilling/reader";
import { readGuidedReview } from "./guided-review/reader";
import type { ThreadMessage } from "./thread";

const app = await loadPluginApp(() => import("./app"));
type Tab = { id: string; component: ComponentType<ExperimentalThreadTabProps> };
const tabOf = (id: string) => (app.tabs as unknown as Tab[]).find((tab) => tab.id === id)!;
const [grillingLine, reviewLine] = app.composerCustomizations.map(({ banners }) => banners![0]!);

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text, startedAt: 0 });
const seriesMessage = (title: string) => agent("1", `❓ **Q1** - **${title}** : lequel ?\n➡️ Oui.`);
const reviewItemMessage = (title: string) => agent("1", `🔎 **E1** - **${title}**\n\n**Enjeu** : x\n\n➡️ Demander : « Fais x »\n\n---`);

/** Le temps laissé à plusieurs essais. */
const SEVERAL_RETRIES_MS = 20_000;
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  // requestAnimationFrame reste vrai : jsdom, qui le démarrerait sous une fausse horloge, ne le rendrait plus aux tests suivants.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  error = vi.spyOn(toast, "error").mockReturnValue("");
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as never;
  const matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  {
    name: "grilling",
    line: grillingLine,
    tab: tabOf("grilling"),
    message: seriesMessage,
    shown: "Série en cours · 0 réponse sur 1",
  },
  {
    name: "revue guidée",
    line: reviewLine,
    tab: tabOf("guided-review"),
    message: reviewItemMessage,
    shown: "Revue · 0 verdict sur 1",
  },
])("vue d'un thread, $name", ({ line, tab, message, shown }) => {
  /** Un serveur que l'on coupe par `readable`, et les threads dont il a reçu une lecture, dans l'ordre. */
  function cuttableServer({ readable = true, messages = (_threadId: string) => [message("Nom")] } = {}) {
    const server = { readable, reads: [] as string[], rpc: {} };
    const reading = (read: (source: { messages: ThreadMessage[]; metadata: object }) => unknown) => ({ threadId }: { threadId: string }) => {
      server.reads.push(threadId);
      if (!server.readable) throw new Error("Hors ligne");
      return read({ messages: messages(threadId), metadata: {} });
    };
    server.rpc = { getView: reading(readGrilling as never), getGuidedReview: reading(readGuidedReview as never) };
    return server;
  }
  type Server = ReturnType<typeof cuttableServer>;
  type Options = NonNullable<Parameters<typeof renderSlot>[2]>;
  const renderLine = async (server: Server, options: Options = {}) => {
    const slot = renderSlot(line as never, {} as never, { rpc: server.rpc as never, context: { threadId: "thr_a" }, ...options });
    await wait();
    return slot;
  };

  it("se relit seule après une première lecture en échec", async () => {
    const server = cuttableServer({ readable: false });
    const slot = await renderLine(server);
    await wait(SEVERAL_RETRIES_MS);
    expect(slot.queryByText(shown)).toBeNull();

    server.readable = true;
    await wait(SEVERAL_RETRIES_MS);
    expect(slot.getByText(shown)).toBeTruthy();

    const { length } = server.reads;
    await wait(SEVERAL_RETRIES_MS);
    expect(server.reads).toHaveLength(length);
  });

  it("se relit au retour de la connexion, même sans lecture en échec", async () => {
    const server = cuttableServer();
    const slot = await renderLine(server);
    expect(server.reads).toHaveLength(1);

    await slot.behavior.setRealtimeConnectionState("reconnecting");
    await slot.behavior.setRealtimeConnectionState("connecting");
    expect(server.reads).toHaveLength(1);
    await slot.behavior.setRealtimeConnectionState("connected");
    expect(server.reads).toHaveLength(2);
  });

  it("ne se relit pas à la première connexion", async () => {
    const server = cuttableServer();
    const slot = await renderLine(server, { realtimeConnectionState: "connecting" });
    await slot.behavior.setRealtimeConnectionState("connected");
    await wait(SEVERAL_RETRIES_MS);

    expect(server.reads).toHaveLength(1);
  });

  it("ne dit qu'une fois une suite d'échecs, garde ce qu'elle montre, et redit un échec qui suit une lecture réussie", async () => {
    const server = cuttableServer();
    const slot = await renderLine(server);
    const fail = async () => {
      server.readable = false;
      await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId: "thr_a" });
      await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId: "thr_a" });
      await wait(SEVERAL_RETRIES_MS);
    };

    await fail();
    expect(error).toHaveBeenCalledTimes(1);
    expect(slot.getByText(shown)).toBeTruthy();

    server.readable = true;
    await wait(SEVERAL_RETRIES_MS);
    await fail();
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("ne redemande plus rien une fois la surface fermée", async () => {
    const server = cuttableServer({ readable: false });
    const slot = await renderLine(server);
    const { length } = server.reads;
    slot.unmount();
    await wait(SEVERAL_RETRIES_MS);

    expect(server.reads).toHaveLength(length);
  });

  it("ne redemande plus le thread quitté, et continue pour celui qui le remplace", async () => {
    const server = cuttableServer({ readable: false, messages: (threadId) => [message(`Titre de ${threadId}`)] });
    const slot = renderSlot(tab as never, { threadId: "thr_a", environment: null } as never, { rpc: server.rpc as never });
    await wait();
    const left = server.reads.length;
    slot.rerender(<tab.component threadId="thr_b" environment={null} />);
    await wait(SEVERAL_RETRIES_MS);
    server.readable = true;
    await wait(SEVERAL_RETRIES_MS);

    expect(new Set(server.reads.slice(left))).toEqual(new Set(["thr_b"]));
    expect(slot.getAllByText(/Titre de thr_b/)).not.toEqual([]);
  });
});
