// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ComponentType } from "react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { afterEach, describe, expect, it } from "vitest";
import { readGrilling, type GrillingView } from "./grilling/reader";
import { OVER_THREAD_QUERY, type QuestionTarget } from "./question-tab";

const series = "❓ **Q1** - **Ordre** : Le corps.\n➡️ Oui.\n\n---\n\n❓ **Q2** - **Nom** : Un autre corps.\n➡️ Non.";
const view = readGrilling({ messages: [{ id: "816", author: "agent", text: series }] });
// La même série, Q1 réglée par la réponse de l'humain.
const settledView = readGrilling({
  messages: [
    { id: "816", author: "agent", text: series },
    { id: "817", author: "human", text: "> **Q1**\n\nOui" },
  ],
});

// La largeur de la fenêtre, que lit `matchMedia` : jsdom n'en a pas, on la simule. Seule la requête du seuil répond : de part et d'autre, un téléphone, où le panneau couvre le thread, et un ordinateur.
let mediaListeners: (() => void)[] = [];
function setWidth(device: "phone" | "desktop") {
  const matchMedia = (query: string) => ({
    matches: query === OVER_THREAD_QUERY && device === "phone",
    addEventListener: (_: string, listener: () => void) => mediaListeners.push(listener),
    removeEventListener: (_: string, listener: () => void) => (mediaListeners = mediaListeners.filter((l) => l !== listener)),
  });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });
  act(() => mediaListeners.forEach((listener) => listener()));
}

async function renderGrillingTab(tabView: GrillingView, target?: QuestionTarget) {
  const app = await loadPluginApp(() => import("./app"));
  // Les onglets enregistrés forment une union qu'une garde ne resserre pas : celui-ci est l'onglet fixe du thread.
  const tab = app.tabs[0] as unknown as { component: ComponentType<ExperimentalThreadTabProps> };
  return renderSlot(tab, { threadId: "thr_1", environment: null }, {
    context: { threadId: "thr_1" },
    rpc: { getView: () => tabView },
    experimental_panel: { close: () => true },
    experimental_fixedTabTarget: target && { tabId: "grilling", target },
  });
}

const backToThread = (slot: Awaited<ReturnType<typeof renderGrillingTab>>) =>
  slot.queryByRole("button", { name: "Retour au thread" });

async function renderQuestionScreen() {
  const slot = await renderGrillingTab(view, { seriesId: "816", number: 1 });
  await slot.findByText("Le corps.");
  return slot;
}

afterEach(() => {
  cleanup();
  mediaListeners = [];
});

describe("écran d'une question, « Retour au thread »", () => {
  it("apparaît quand le panneau couvre le thread, et ferme le panneau", async () => {
    setWidth("phone");
    const slot = await renderQuestionScreen();

    fireEvent.click(backToThread(slot)!);

    expect(slot.experimental_panelCalls).toEqual([{ method: "close" }]);
  });

  it("n'apparaît pas quand le thread reste visible", async () => {
    setWidth("desktop");
    const slot = await renderQuestionScreen();

    expect(backToThread(slot)).toBeNull();
  });

  it("apparaît ou disparaît quand la largeur franchit le seuil", async () => {
    setWidth("desktop");
    const slot = await renderQuestionScreen();

    setWidth("phone");
    expect(backToThread(slot)).not.toBeNull();
    setWidth("desktop");
    expect(backToThread(slot)).toBeNull();
  });
});

describe("retour sur une décision", () => {
  async function sendRevisit() {
    const slot = await renderGrillingTab(settledView);
    fireEvent.click(await slot.findByTitle("Revenir sur Q1"));
    fireEvent.change(slot.getByLabelText("Retour sur Q1"), { target: { value: "Non" } });
    fireEvent.click(slot.getByRole("button", { name: "Envoyer" }));
    // Le champ se referme une fois le message parti, juste avant que le panneau se ferme ou non.
    await waitFor(() => expect(slot.queryByLabelText("Retour sur Q1")).toBeNull());
    expect(slot.composer.submits).toHaveLength(1);
    return slot;
  }

  it("ferme le panneau une fois parti, quand le panneau couvre le thread", async () => {
    setWidth("phone");
    const slot = await sendRevisit();

    expect(slot.experimental_panelCalls).toEqual([{ method: "close" }]);
  });

  it("laisse le panneau ouvert quand le thread reste visible", async () => {
    setWidth("desktop");
    const slot = await sendRevisit();

    expect(slot.experimental_panelCalls).toEqual([]);
  });
});
