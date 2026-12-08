// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ComponentType } from "react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling, withUnsentAnswer, type GrillingView } from "./grilling/reader";
import { OVER_THREAD_QUERY, type QuestionTarget } from "./question-tab";

const app = await loadPluginApp(() => import("./app"));
// Les onglets enregistrés forment une union qu'une garde ne resserre pas : celui-ci est l'onglet fixe du thread.
const tab = app.tabs[0] as unknown as { component: ComponentType<ExperimentalThreadTabProps> };
const banner = app.composerCustomizations[0]!.banners![0]!;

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
  return renderSlot(tab, { threadId: "thr_1", environment: null }, {
    context: { threadId: "thr_1" },
    rpc: { getView: () => tabView },
    experimental_panel: { close: () => true },
    experimental_fixedTabTarget: target && { tabId: "grilling", target },
  });
}

// Avec ou sans le signe de travail.
const backToThread = (slot: Awaited<ReturnType<typeof renderGrillingTab>>) =>
  slot.queryByRole("button", { name: /^Retour au thread/ });

async function renderQuestionScreen(tabView = view) {
  const slot = await renderGrillingTab(tabView, { seriesId: "816", number: 1 });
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

  it("signale que l'agent travaille tant que la vue le dit, et ferme toujours le panneau", async () => {
    setWidth("phone");
    const slot = await renderQuestionScreen({ ...view, agentWorking: true });

    fireEvent.click(slot.getByRole("button", { name: "Retour au thread · l'agent travaille" }));

    expect(slot.experimental_panelCalls).toEqual([{ method: "close" }]);
  });

  it("se lit « Retour au thread » quand l'agent ne travaille pas", async () => {
    setWidth("phone");
    const slot = await renderQuestionScreen();

    expect(backToThread(slot)).toHaveProperty("textContent", "Retour au thread");
  });

  it("n'apparaît pas quand le thread reste visible, même si l'agent travaille", async () => {
    setWidth("desktop");
    const slot = await renderQuestionScreen({ ...view, agentWorking: true });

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

// Le câblage de l'écran et de la bannière sur la vue du lecteur ; les règles elles-mêmes sont couvertes par ses tests.
// La série Q17–Q19, posée dans le message 816.
const messages = [{ id: "816", author: "agent" as const, text: readFileSync(`${import.meta.dirname}/grilling/fixtures/series-3.assistant.txt`, "utf8") }];

/** Un serveur en mémoire : les réponses non envoyées dans les métadonnées du thread, la vue relue à chaque appel. */
function fakeServer(metadata: unknown = null) {
  return {
    getView: () => readGrilling({ messages, metadata }),
    saveAnswer: ({ seriesId, number, answer }: { seriesId: string; number: number; answer: never }) => {
      metadata = withUnsentAnswer(metadata, seriesId, number, answer);
      return null;
    },
    clearSeries: () => {
      metadata = null;
      return null;
    },
  };
}

beforeEach(() => {
  setWidth("desktop");
});

const renderScreen = (number: number, metadata?: unknown) =>
  renderSlot(tab, { threadId: "thr_1", environment: null }, {
    rpc: fakeServer(metadata) as never,
    context: { threadId: "thr_1" },
    experimental_panel: { openTab: () => true, close: () => true },
    experimental_fixedTabTarget: { tabId: "grilling", target: { seriesId: "816", number } },
  });

const chips = (slot: ReturnType<typeof renderScreen>) =>
  within(slot.getByRole("navigation", { name: "Questions de la série" })).getAllByRole("button");

describe("écran d'une question de la série en cours", () => {
  it("montre une puce par question, qui dit si elle a une réponse, et distingue celle de l'écran", async () => {
    const slot = renderScreen(18, { "816": { Q17: { kind: "yes" } } });

    await waitFor(() => expect(chips(slot)).toHaveLength(3));
    expect(chips(slot).map((chip) => [chip.getAttribute("aria-label"), chip.getAttribute("aria-current")])).toEqual([
      ["Q17 Le nom du contexte, répondue", null],
      ["Q18 Discuter une question dans le thread, pas dans un side agent, sans réponse", "true"],
      ["Q19 Les termes du glossaire de Flux, sans réponse", null],
    ]);
  });

  it("ouvre l'écran de la question d'une puce choisie", async () => {
    const slot = renderScreen(17);

    fireEvent.click(await slot.findByRole("button", { name: /^Q19 / }));

    await slot.findByRole("heading", { name: /Q19/ });
    expect(slot.inspection.experimental_panelCalls.at(-1)).toMatchObject({
      method: "openTab",
      options: { target: { seriesId: "816", number: 19 } },
    });
  });

  it("enregistre « Oui » et ouvre la question que donne la vue", async () => {
    const slot = renderScreen(17, { "816": { Q18: { kind: "yes" } } });

    fireEvent.click(await slot.findByRole("button", { name: "Oui" }));

    await slot.findByRole("heading", { name: /Q19/ });
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "saveAnswer",
      input: { threadId: "thr_1", seriesId: "816", number: 17, answer: { kind: "yes" } },
    });
  });

  it("enregistre une réponse libre et reste sur la question quand aucune question sans réponse ne la suit", async () => {
    const slot = renderScreen(19);

    fireEvent.change(await slot.findByRole("textbox", { name: "Réponse libre à Q19" }), { target: { value: "Flux seul" } });
    fireEvent.submit(slot.getByRole("textbox", { name: "Réponse libre à Q19" }));

    await slot.findByText("Flux seul");
    expect(slot.getByRole("heading", { name: /Q19/ })).toBeTruthy();
    expect(slot.inspection.experimental_panelCalls.at(-1)).toMatchObject({
      options: { target: { seriesId: "816", number: 19 } },
    });
  });

  it("change la réponse non envoyée jusqu'à l'envoi", async () => {
    const slot = renderScreen(19, { "816": { Q19: { kind: "yes" } } });

    fireEvent.change(await slot.findByRole("textbox", { name: "Réponse libre à Q19" }), { target: { value: "Flux seul" } });
    fireEvent.submit(slot.getByRole("textbox", { name: "Réponse libre à Q19" }));

    await slot.findByText("Flux seul");
    expect(slot.queryByText("Ta réponse :", { exact: false })?.textContent).toBe("Ta réponse : Flux seul");
  });

  it("n'envoie pas une série sans réponse", async () => {
    const slot = renderScreen(17);

    expect((await slot.findByRole("button", { name: /^Envoyer la série/ })).hasAttribute("disabled")).toBe(true);
  });

  it.each([
    ["ferme le panneau quand il couvre le thread", true, [{ method: "close" }]],
    ["laisse le panneau ouvert quand il ne couvre pas le thread", false, []],
  ])("envoie la série, efface ses réponses, %s et revient aux sections", async (_, covers, closes) => {
    setWidth(covers ? "phone" : "desktop");
    const slot = renderScreen(17, { "816": { Q17: { kind: "yes" } } });

    fireEvent.click(await slot.findByRole("button", { name: "Envoyer la série (1/3)" }));
    fireEvent.click(await slot.findByRole("button", { name: "Envoyer quand même" }));

    await slot.findByRole("heading", { name: "Série en cours" });
    expect(slot.inspection.composer.submits).toHaveLength(1);
    expect(slot.inspection.rpcCalls).toContainEqual({ method: "clearSeries", input: { threadId: "thr_1", seriesIds: ["816"] } });
    expect(slot.inspection.experimental_panelCalls.filter((call) => call.method === "close")).toEqual(closes);
  });
});

describe("discussion d'une question reposée", () => {
  it("montre tel quel un champ inchangé, et en diff, par bb, chaque champ changé", async () => {
    const reposed = readGrilling({
      messages: [
        { id: "816", author: "agent", text: series },
        { id: "817", author: "human", text: "Sur Q1, pas encore une réponse : pourquoi ?" },
        { id: "818", author: "agent", text: "Je la repose.\n\n❓ **Q1** - **Ordre** : Le corps changé.\n➡️ Oui." },
      ],
    });
    const slot = await renderGrillingTab(reposed, { seriesId: "818", number: 1 });

    const diff = await slot.findByTestId("bb-diff");
    expect(diff.getAttribute("data-path")).toBe("corps.md");
    expect(diff.textContent).toContain("-Le corps.\n+Le corps changé.");
    expect(slot.getByRole("heading", { level: 4, name: "Ordre" })).toBeTruthy();
    expect(slot.getAllByTestId("bb-diff")).toHaveLength(1);
  });

  it("montre en diff chacun des trois champs quand tous changent", async () => {
    const reposed = readGrilling({
      messages: [
        { id: "816", author: "agent", text: series },
        { id: "817", author: "human", text: "Sur Q1, pas encore une réponse : pourquoi ?" },
        { id: "818", author: "agent", text: "❓ **Q1** - **Ordre fixe** : Le corps changé.\n➡️ Non." },
      ],
    });
    const slot = await renderGrillingTab(reposed, { seriesId: "818", number: 1 });

    await slot.findAllByTestId("bb-diff");
    expect(slot.getAllByTestId("bb-diff").map((diff) => diff.getAttribute("data-path"))).toEqual([
      "titre.md",
      "corps.md",
      "recommandation.md",
    ]);
  });

  it.each([
    ["sous le même numéro", "❓ **Q1** - **Ordre** : Le corps changé.\n➡️ Oui.", "Q1"],
    ["sous un autre numéro, avec le même titre", "❓ **Q3** - **Ordre** : Le corps changé.\n➡️ Oui.", "Q3"],
  ])("garde ouvert l'écran de la question remplacée, sur celle qui la repose %s", async (_, again, key) => {
    const reposed = readGrilling({
      messages: [
        { id: "816", author: "agent", text: series },
        { id: "817", author: "human", text: "Sur Q1, pas encore une réponse : pourquoi ?" },
        { id: "818", author: "agent", text: again },
      ],
    });
    const slot = await renderGrillingTab(reposed, { seriesId: "816", number: 1 });

    expect(await slot.findByText(`${key} reposée`)).toBeTruthy();
    expect(slot.getByRole("heading", { level: 3, name: `${key} · Ordre` })).toBeTruthy();
  });
});

describe("bannière", () => {
  const renderBanner = (server: ReturnType<typeof fakeServer>) =>
    renderSlot(banner as never, {}, {
      rpc: server as never,
      context: { threadId: "thr_1" },
      experimental_panel: { openTab: () => true },
    });

  it("montre combien de questions ont une réponse, sans question, formulaire, puces ni « Réduire »", async () => {
    const slot = renderBanner(fakeServer({ "816": { Q17: { kind: "yes" } } }));

    await slot.findByRole("button", { name: "Voir les questions" });
    expect(slot.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
      "Voir les questions",
      "Envoyer la série (1/3)",
    ]);
  });

  it("ouvre l'onglet sur la question que la vue donne à ouvrir", async () => {
    const slot = renderBanner(fakeServer({ "816": { Q17: { kind: "yes" } } }));

    fireEvent.click(await slot.findByRole("button", { name: "Voir les questions" }));

    expect(slot.inspection.experimental_panelCalls).toMatchObject([
      { method: "openTab", options: { target: { seriesId: "816", number: 18 } } },
    ]);
  });

  it("remet à jour son compteur quand une réponse est enregistrée ailleurs", async () => {
    const server = fakeServer();
    const slot = renderBanner(server);
    await slot.findByRole("button", { name: "Envoyer la série (0/3)" });

    server.saveAnswer({ seriesId: "816", number: 18, answer: { kind: "yes" } as never });
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId: "thr_1" });

    await slot.findByRole("button", { name: "Envoyer la série (1/3)" });
  });

  it("envoie sans confirmation une série dont toutes les questions ont une réponse", async () => {
    const yes = { kind: "yes" } as const;
    const slot = renderBanner(fakeServer({ "816": { Q17: yes, Q18: yes, Q19: yes } }));

    fireEvent.click(await slot.findByRole("button", { name: "Envoyer la série (3/3)" }));

    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });

  it("demande confirmation quand des questions partiront en suspens, et n'envoie rien si on annule", async () => {
    const slot = renderBanner(fakeServer({ "816": { Q17: { kind: "yes" } } }));

    fireEvent.click(await slot.findByRole("button", { name: "Envoyer la série (1/3)" }));
    await slot.findByText("2 questions partiront « en suspens ».");
    fireEvent.click(slot.getByRole("button", { name: "Annuler" }));

    await slot.findByRole("button", { name: "Envoyer la série (1/3)" });
    expect(slot.inspection.composer.submits).toHaveLength(0);
  });

  it("envoie la série et efface ses réponses non envoyées", async () => {
    const slot = renderBanner(fakeServer({ "816": { Q17: { kind: "yes" } } }));

    fireEvent.click(await slot.findByRole("button", { name: "Envoyer la série (1/3)" }));
    fireEvent.click(await slot.findByRole("button", { name: "Envoyer quand même" }));

    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({ method: "clearSeries", input: { threadId: "thr_1", seriesIds: ["816"] } }),
    );
    expect(slot.inspection.composer.submits).toHaveLength(1);
  });
});
