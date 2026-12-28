// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ComponentType } from "react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling } from "./grilling/reader";
import { readGuidedReview } from "./guided-review/reader";
import { OVER_THREAD_QUERY } from "./panel";
import type { ThreadMessage } from "./thread";

const app = await loadPluginApp(() => import("./app"));
type Tab = { id: string; component: ComponentType<ExperimentalThreadTabProps>; useVisible: (props: { threadId: string }) => boolean };
const tabs = app.tabs as unknown as Tab[];
const tab = tabs.find(({ id }) => id === "guided-review")!;
const [grillingLine, reviewLine] = app.composerCustomizations.map(({ banners }) => banners![0]!);

let mediaListeners: (() => void)[] = [];
/** La largeur de la fenêtre, que jsdom n'a pas : sur un téléphone, le panneau couvre le thread. */
function setWidth(device: "phone" | "desktop") {
  const matchMedia = (query: string) => ({
    matches: query === OVER_THREAD_QUERY && device === "phone",
    addEventListener: (_: string, listener: () => void) => mediaListeners.push(listener),
    removeEventListener: (_: string, listener: () => void) => (mediaListeners = mediaListeners.filter((l) => l !== listener)),
  });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });
  act(() => mediaListeners.forEach((listener) => listener()));
}
/** Les éléments amenés à l'écran, que jsdom ne fait pas défiler. */
let scrolledTo: string[] = [];
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as never;
  scrolledTo = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this.textContent!);
  };
  setWidth("desktop");
});
afterEach(() => {
  cleanup();
  mediaListeners = [];
});

const threadId = "thr_test";
const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text });
const fixture = (path: string) => readFileSync(`${import.meta.dirname}/${path}`, "utf8");
const presentation = agent("666", fixture("guided-review/fixtures/review-thr_qntpmg6yb9-02.assistant.txt"));
const checks = agent("700", fixture("guided-review/fixtures/review-synthetique-verifications.assistant.txt"));
const submission = agent("900", "📤 **#222** - **Commenter**\n\n**Message** : Relu.");

/** Un serveur en mémoire, qui relit `messages` à chaque appel. */
const serverOf = (messages: ThreadMessage[]) => ({
  getView: () => readGrilling({ messages }),
  getGuidedReview: () => readGuidedReview({ messages }),
});
const render = (component: unknown, messages: ThreadMessage[], props = {}) =>
  renderSlot(component as never, props as never, {
    rpc: serverOf(messages) as never,
    context: { threadId },
    experimental_panel: { openTab: () => true, close: () => true },
  });
const renderLine = (messages: ThreadMessage[]) => render(reviewLine, messages);
const renderTab = (messages: ThreadMessage[]) => render(tab, messages, { threadId, environment: null });
type Slot = ReturnType<typeof renderLine>;

/** La bannière dépliée. */
async function renderUnfolded(messages: ThreadMessage[]): Promise<Slot> {
  const slot = renderLine(messages);
  fireEvent.click(await slot.findByRole("button", { name: "Reprendre" }));
  return slot;
}
const listNames = (slot: Slot) => slot.getAllByRole("list").map((list) => list.getAttribute("aria-label")).filter((name) => name !== null);
const card = (slot: Slot, key: string) => slot.getByRole("button", { name: new RegExp(`^${key} · `) });
const contentOf = (slot: Slot, key: string) => card(slot, key).closest("li")!;
const openCards = (slot: Slot) =>
  slot
    .queryAllByRole("button", { expanded: true })
    .map((button) => /^([EV]\d+) · /.exec(button.textContent!)?.[1])
    .filter((key) => key !== undefined);

describe("ligne de la revue", () => {
  it("n'existe pas avant le premier élément, arrive avec lui sans rien ouvrir, et part avec la soumission", async () => {
    const messages = [agent("1", "Je lis la pile.")];
    const slot = renderLine(messages);
    await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(1));
    expect(slot.queryByRole("button")).toBeNull();

    messages.push(presentation);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Revue · 0 verdict sur 10");
    expect(slot.queryByRole("list")).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    messages.push(human("800", "E1 : oui\nE3 : oui"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Revue · 2 verdicts sur 10");

    messages.push(submission);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await waitFor(() => expect(slot.queryByText(/^Revue/)).toBeNull());
  });

  it("compte les triviaux quand aucun élément n'attend de verdict", async () => {
    const slot = renderLine([agent("1", "- 🔎 **E1** - **Titre** : point libre · #1 ➡️ ok : rien.")]);

    await slot.findByText("Revue · 1 trivial");
  });

  it("compte les éléments en suspens quand il ne reste qu'eux", async () => {
    const slot = renderLine([checks, human("701", "V1 : en suspens\nV2 : en suspens\nV3 : en suspens")]);

    await slot.findByText("Revue · 3 en suspens");
  });

  it("mène à l'onglet Revue quand le panneau couvre le thread, sans rien déplier", async () => {
    setWidth("phone");
    const slot = await renderUnfolded([presentation]);

    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "openTab", options: { tab: { id: "guided-review" } } }]);
    expect(slot.queryByRole("list")).toBeNull();
  });

  it("se montre dans le même thread que celle du grilling", async () => {
    const messages = [agent("1", "❓ **Q1** - **Nom** : lequel ?\n➡️ Oui."), presentation];

    await render(grillingLine, messages).findByText("Série en cours · 0 réponse sur 1");
    await renderLine(messages).findByText("Revue · 0 verdict sur 10");
  });
});

describe.each([
  ["bannière", renderUnfolded, "desktop"],
  ["onglet Revue", renderTab, "phone"],
] as const)("éléments, dans %s", (_, renderItems, device) => {
  const open = async (messages: ThreadMessage[]) => {
    setWidth(device);
    const slot = await renderItems(messages);
    await waitFor(() => expect(slot.queryAllByRole("list")).not.toEqual([]));
    return slot;
  };

  it("montre les demandes, puis les ok, puis les triviaux repliés, puis les vérifications, la première demande ouverte", async () => {
    const slot = await open([presentation, checks]);

    expect(openCards(slot)).toEqual(["E1"]);
    fireEvent.click(slot.getByRole("button", { name: /^Triviaux/ }));
    expect(listNames(slot)).toEqual(["Demandes proposées", "Proposés ok", "Triviaux", "Vérifications manuelles"]);
    expect(within(slot.getByRole("list", { name: "Triviaux" })).getAllByRole("button")).toHaveLength(15);
  });

  it("ouvre un élément avec son extrait, sa note, son enjeu, son avis et sa demande, et replie le précédent", async () => {
    const slot = await open([presentation]);
    fireEvent.click(card(slot, "E22"));

    expect(openCards(slot)).toEqual(["E22"]);
    expect(scrolledTo.at(-1)).toMatch(/^E22 · /);
    expect(contentOf(slot, "E22").textContent).toMatch(
      /#229.*0004-completer-matt-par-consignes\.md:12-12.*`implement-spec`.*L12.*Amendement proposé.*Enjeu.*Avis.*Demande proposée.*applique-le tel quel/s,
    );

    fireEvent.click(card(slot, "E22"));
    expect(openCards(slot)).toEqual([]);
  });

  it("double du signe la couleur d'une ligne de diff", async () => {
    const slot = await open([presentation]);

    const line = (text: string) => slot.getByText(text).parentElement!.textContent;
    expect(line("What each one is for:")).toBe("-What each one is for:");
    expect(line("Two lines carry a value this setup fills in:")).toBe("+Two lines carry a value this setup fills in:");
  });

  it("montre quoi faire et quoi regarder pour une vérification manuelle", async () => {
    const slot = await open([checks]);

    expect(openCards(slot)).toEqual(["V1"]);
    expect(contentOf(slot, "V1").textContent).toMatch(/Environnement.*À faire.*À regarder.*Enjeu.*Avis.*ok si.*dès l'envoi/s);
  });

  it("montre un élément illisible en texte brut, et le verdict que l'humain a envoyé", async () => {
    const slot = await open([agent("1", "🔎 **E1** sans **titre**"), human("2", "E1 : renomme-le")]);
    expect(card(slot, "E1").textContent).toContain("demande");

    fireEvent.click(card(slot, "E1"));

    expect(slot.getByText("🔎 **E1** sans **titre**")).toBeTruthy();
    expect(contentOf(slot, "E1").textContent).toContain("Ton verdictrenomme-le");
  });

  it("montre « en suspens » l'élément que l'humain remet à plus tard, replié ou ouvert, et ouvre le suivant", async () => {
    const slot = await open([presentation, human("800", "E1 : en suspens")]);

    expect(openCards(slot)).toEqual(["E22"]);
    expect(card(slot, "E1").textContent).toMatch(/^○.*en suspens$/);

    fireEvent.click(card(slot, "E1"));
    expect(contentOf(slot, "E1").textContent).toMatch(/en suspens$/);
    expect(contentOf(slot, "E1").textContent).not.toContain("Ton verdict");
  });

  it("n'offre aucun geste qui ne sert à rien", async () => {
    const slot = await open([presentation]);

    const others = slot.getAllByRole("button").filter((button) => !button.hasAttribute("aria-expanded"));
    expect(others).toEqual([]);
    expect(slot.queryByRole("textbox")).toBeNull();
  });

  it("n'ouvre pas l'élément qui arrive", async () => {
    const messages = [presentation];
    const slot = await open(messages);
    fireEvent.click(card(slot, "E1"));

    messages.push(checks);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await waitFor(() => expect(card(slot, "V1")).toBeTruthy());
    expect(openCards(slot)).toEqual([]);
  });
});

describe("existence des onglets", () => {
  /** Quels onglets existent dans un thread de ces messages. */
  const visibleTabs = async (messages: ThreadMessage[]) => {
    const Probe = () => <output>{tabs.filter(({ useVisible }) => useVisible({ threadId })).map(({ id }) => id).join(" ")}</output>;
    const slot = render({ component: Probe }, messages);
    await act(async () => {});
    return { tabs: () => slot.getByRole("status").textContent, slot };
  };

  it("ne montre l'onglet Revue que quand le panneau couvre le thread, à partir du premier élément", async () => {
    const probe = await visibleTabs([presentation, submission]);
    expect(probe.tabs()).toBe("");
    expect(probe.slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["getView"]);

    setWidth("phone");
    await waitFor(() => expect(probe.tabs()).toBe("guided-review"));
    cleanup();

    expect((await visibleTabs([agent("1", "Bonjour.")])).tabs()).toBe("");
  });

  it("montre les deux onglets dans un thread qui a un grilling et une revue", async () => {
    setWidth("phone");
    const probe = await visibleTabs([agent("1", "❓ **Q1** - **Nom** : lequel ?\n➡️ Oui."), presentation]);

    await waitFor(() => expect(probe.tabs()).toBe("grilling guided-review"));
  });
});
