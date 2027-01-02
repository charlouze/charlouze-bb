// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ComponentType } from "react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling, unsentAnswerPatch, unvalidatedTextPatch, type Answer } from "./grilling/reader";
import { OVER_THREAD_QUERY } from "./panel";
import type { MetadataPatch, ThreadMessage } from "./thread";

const app = await loadPluginApp(() => import("./app"));
// Les onglets enregistrés forment une union qu'une garde ne resserre pas : celui-ci est l'onglet fixe du thread.
const tab = app.tabs[0] as unknown as { component: ComponentType<ExperimentalThreadTabProps> };
const banner = app.composerCustomizations[0]!.banners![0]!;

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

// Le nombre de lignes de tout texte, que jsdom ne sait pas mesurer : au-delà de trois, un texte réduit est coupé.
let lineCount = 1;
Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: () => lineCount });
Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: () => Math.min(lineCount, 3) });
let resizeListeners: (() => void)[] = [];
/** Comme dans un navigateur, l'observation d'un élément commence par une première mesure. */
class FakeResizeObserver {
  constructor(private onResize: () => void) {}
  observe() {
    resizeListeners.push(this.onResize);
    this.onResize();
  }
  disconnect() {
    resizeListeners = resizeListeners.filter((listener) => listener !== this.onResize);
  }
}
function setLineCount(count: number) {
  lineCount = count;
  act(() => resizeListeners.forEach((listener) => listener()));
}

// Un thread par test : l'app garde l'envoi de chaque thread hors de ses composants.
let threadId: string;
let threadCount = 0;

beforeEach(() => {
  threadId = `thr_test_${++threadCount}`;
  // jsdom ne met rien en page.
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver = FakeResizeObserver as never;
  setLineCount(1);
  setWidth("desktop");
});

afterEach(() => {
  cleanup();
  mediaListeners = [];
});

// Le câblage de la liste, de la bannière et de l'onglet sur la vue du lecteur ; les règles elles-mêmes sont couvertes par ses tests.
const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text, startedAt: 0 });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text, startedAt: 0 });
const fixture = (name: string) => readFileSync(`${import.meta.dirname}/grilling/fixtures/${name}`, "utf8");
// La série Q17 à Q19, sans choix, posée dans le message 816.
const thread = [agent("816", fixture("series-3.assistant.txt"))];
const yes: Answer = { kind: "yes" };

/** Ce que bb dit du thread ; un test le change en cours de route, comme les messages. */
type ThreadActivity = { agentWorking?: boolean; queuedMessages?: string[] };

/** Un serveur en mémoire : les métadonnées du thread, où `set` fusionne et `remove` efface, et la vue relue à chaque appel. */
function fakeServer({ messages = thread, patches = [] as MetadataPatch[], activity = {} as ThreadActivity, stateFile = {} } = {}) {
  const metadata: Record<string, unknown> = {};
  const patch = ({ set = {}, remove = [] }: MetadataPatch) => {
    Object.assign(metadata, set);
    for (const key of remove) delete metadata[key];
    return null;
  };
  patches.forEach(patch);
  type Target = { seriesId: string; number: number };
  return {
    getView: () => readGrilling({ messages, metadata, stateFileContent: JSON.stringify({ version: 1, ...stateFile }), ...activity }),
    saveAnswer: ({ seriesId, number, answer }: Target & { answer: Answer }) => patch(unsentAnswerPatch(seriesId, number, answer)),
    saveUnvalidatedText: ({ seriesId, number, text }: Target & { text: string }) => patch(unvalidatedTextPatch(seriesId, number, text)),
  };
}
type Server = ReturnType<typeof fakeServer>;

/** Un serveur dont les questions ont déjà ces réponses non envoyées. */
const answered = (answers: Record<number, Answer>, messages = thread, activity: ThreadActivity = {}) =>
  fakeServer({ messages, activity, patches: Object.entries(answers).map(([number, answer]) => unsentAnswerPatch("816", Number(number), answer)) });
const complete = (messages = thread, activity: ThreadActivity = {}) => answered({ 17: yes, 18: yes, 19: yes }, messages, activity);

type ComposerOptions = NonNullable<Parameters<typeof renderSlot>[2]>["composer"];

const renderBanner = (server: Server, composer?: ComposerOptions) =>
  renderSlot(banner as never, {}, {
    rpc: server as never,
    composer,
    context: { threadId },
    experimental_panel: { openTab: () => true },
  });

const renderTab = (server: Server, composer?: ComposerOptions, target?: string) =>
  renderSlot(tab, { threadId, environment: null }, {
    rpc: server as never,
    composer,
    context: { threadId },
    experimental_panel: { openTab: () => true, close: () => true },
    experimental_fixedTabTarget: target === undefined ? undefined : { tabId: "grilling", target },
  });

type Slot = ReturnType<typeof renderBanner>;

/** La bannière dépliée sur la liste des questions. */
async function renderList(server: Server, composer?: ComposerOptions): Promise<Slot> {
  const slot = renderBanner(server, composer);
  fireEvent.click(await slot.findByRole("button", { name: "Répondre" }));
  return slot;
}

/** Chaque question de la liste, dans l'ordre : « ouverte », « repliée » ou, quand aucun bouton ne l'ouvre, « lue seule ». */
const states = (slot: Slot) =>
  within(slot.getByRole("list", { name: "Questions de la série" }))
    .getAllByRole("listitem")
    .map((item) => {
      const toggle = item.querySelector("[aria-expanded]");
      return toggle === null ? "lue seule" : toggle.getAttribute("aria-expanded") === "true" ? "ouverte" : "repliée";
    });
const toggle = (slot: Slot, key: string) => slot.getByRole("button", { name: new RegExp(`^${key} · `) });
const field = (slot: Slot, key: string) => slot.getByRole("textbox", { name: `Réponse libre à ${key}` }) as HTMLTextAreaElement;
const type = (slot: Slot, key: string, value: string) => fireEvent.change(field(slot, key), { target: { value } });
const validate = (slot: Slot) => fireEvent.click(slot.getByRole("button", { name: "Valider" }));
const sendButton = (slot: Slot) => slot.getByRole("button", { name: "Envoyer la série" }) as HTMLButtonElement;

describe("liste des questions", () => {
  it("n'ouvre que la première question sans réponse, et dit de chaque autre si elle est répondue", async () => {
    const slot = await renderList(answered({ 17: yes }));

    expect(states(slot)).toEqual(["repliée", "ouverte", "repliée"]);
    expect(slot.getByRole("button", { name: /^Q17 · Le nom du contexte répondue : Oui$/ })).toBeTruthy();
    expect(slot.getByRole("button", { name: /^Q19 · .* sans réponse$/ })).toBeTruthy();
  });

  it("replie la question ouverte quand on en ouvre une autre, ou quand on la referme", async () => {
    const slot = await renderList(fakeServer());

    fireEvent.click(toggle(slot, "Q19"));
    expect(states(slot)).toEqual(["repliée", "repliée", "ouverte"]);

    fireEvent.click(toggle(slot, "Q19"));
    expect(states(slot)).toEqual(["repliée", "repliée", "repliée"]);
  });

  it("ouvre après une réponse la question sans réponse qui suit, puis la première laissée sans réponse, puis aucune", async () => {
    const slot = await renderList(fakeServer());
    fireEvent.click(toggle(slot, "Q18"));

    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(states(slot)).toEqual(["repliée", "repliée", "ouverte"]));
    expect(document.activeElement).toBe(toggle(slot, "Q19"));

    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(states(slot)).toEqual(["ouverte", "repliée", "repliée"]));

    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(states(slot)).toEqual(["repliée", "repliée", "repliée"]));
    expect(document.activeElement).toBe(toggle(slot, "Q17"));
  });

  it("montre une question répondue depuis le composer comme répondue, sans pouvoir l'ouvrir", async () => {
    const slot = await renderList(fakeServer({ messages: [...thread, human("817", "Q17 : non, deux contextes")] }));

    expect(states(slot)).toEqual(["lue seule", "ouverte", "repliée"]);
    expect(slot.getByText("non, deux contextes")).toBeTruthy();
  });

  it("passe à une autre question quand la question ouverte reçoit sa réponse depuis le composer", async () => {
    const messages = [...thread];
    const slot = await renderList(fakeServer({ messages }));

    messages.push(human("817", "Q17 : non"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await waitFor(() => expect(states(slot)).toEqual(["lue seule", "ouverte", "repliée"]));
  });

  it("laisse la question ouverte quand sa réponse ne s'enregistre pas", async () => {
    const saveAnswer = () => {
      throw new Error("hors ligne");
    };
    const slot = await renderList({ ...fakeServer(), saveAnswer });

    type(slot, "Q17", "Flux");
    validate(slot);
    await waitFor(() => expect(slot.inspection.rpcCalls.map((call) => call.method)).toContain("saveAnswer"));

    expect(states(slot)).toEqual(["ouverte", "repliée", "repliée"]);
    expect(field(slot, "Q17").value).toBe("Flux");
  });
});

describe("réponse encore en train de s'enregistrer", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Un serveur dont l'enregistrement d'une réponse n'aboutit qu'à l'appel de `finish`. */
  function slowServer(server: Server) {
    let finish = () => {};
    const saveAnswer = async (input: Parameters<Server["saveAnswer"]>[0]) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return server.saveAnswer(input);
    };
    return { server: { ...server, saveAnswer: saveAnswer as never }, finish: () => act(async () => finish()) };
  }
  const saving = (slot: Slot) =>
    waitFor(() => expect(slot.inspection.rpcCalls.map((call) => call.method)).toContain("saveAnswer"));

  it("empêche l'envoi, qui partirait avec la réponse qu'elle remplace", async () => {
    const { server, finish } = slowServer(complete());
    const slot = await renderList(server);
    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "non");
    validate(slot);
    await saving(slot);
    expect(sendButton(slot).disabled).toBe(true);

    await finish();
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false));
  });

  it("empêche aussi l'envoi depuis la bannière quand la réponse vient de l'onglet", async () => {
    const { server, finish } = slowServer(complete());
    setWidth("phone");
    const tabSlot = renderTab(server);
    fireEvent.click(await tabSlot.findByRole("button", { name: /^Q18 · / }));
    type(tabSlot, "Q18", "non");
    validate(tabSlot);
    await saving(tabSlot);
    setWidth("desktop");
    const bannerSlot = await renderList(server);
    expect(sendButton(bannerSlot).disabled).toBe(true);

    await finish();
    await waitFor(() => expect(sendButton(bannerSlot).disabled).toBe(false));
  });

  it("empêche l'envoi tant que la vue n'a pas été relue avec elle", async () => {
    const server = complete();
    let readable = true;
    const getView = () => {
      if (!readable) throw new Error("Hors ligne");
      return server.getView();
    };
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    const slot = await renderList({ ...server, getView });
    const readCount = () => slot.inspection.rpcCalls.filter(({ method }) => method === "getView").length;
    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "non");
    // requestAnimationFrame reste vrai : jsdom, qui le démarrerait sous une fausse horloge, ne le rendrait plus aux tests suivants.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    readable = false;
    validate(slot);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(server.getView().currentSeries!.answerMessage).toContain("Q18 : non");
    expect(sendButton(slot).disabled).toBe(true);
    // Seul l'envoi attend : la question se referme, et ce que l'humain y récrit reste.
    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "peut-être");
    // L'envoi qui attend n'ajoute ni lecture ni message à ceux de la vue, redemandée toutes les deux secondes.
    const before = readCount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(readCount() - before).toBeLessThanOrEqual(5);
    expect(error).toHaveBeenCalledTimes(1);

    readable = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(sendButton(slot).disabled).toBe(false);
    expect(field(slot, "Q18").value).toBe("peut-être");
  });

  /** La bannière et l'onglet du même thread, chacun lisant le serveur tant que `readable` le permet, et la réponse à Q18 validée dans l'onglet. */
  async function answerFromTab(readable: { banner: boolean; tab: boolean }) {
    const server = complete();
    const serverFor = (surface: "banner" | "tab") => ({
      ...server,
      getView: () => {
        if (!readable[surface]) throw new Error("Hors ligne");
        return server.getView();
      },
    });
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    const cut = { ...readable };
    readable.banner = readable.tab = true;
    const bannerSlot = await renderList(serverFor("banner"));
    setWidth("phone");
    const tabSlot = renderTab(serverFor("tab"));
    fireEvent.click(await tabSlot.findByRole("button", { name: /^Q18 · / }));
    type(tabSlot, "Q18", "non");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    Object.assign(readable, cut);
    validate(tabSlot);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(error).toHaveBeenCalled();
    setWidth("desktop");
    return { bannerSlot, tabSlot };
  }

  it("empêche l'envoi depuis une bannière pas encore relue, même quand l'onglet l'est", async () => {
    const readable = { banner: false, tab: true };
    const { bannerSlot } = await answerFromTab(readable);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(sendButton(bannerSlot).disabled).toBe(true);

    readable.banner = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(sendButton(bannerSlot).disabled).toBe(false);
    expect(bannerSlot.getByRole("button", { name: /^Q18 · .* répondue : non$/ })).toBeTruthy();
  });

  it("empêche l'envoi depuis la bannière pas encore relue quand l'onglet se ferme, puis le rend", async () => {
    const readable = { banner: false, tab: false };
    const { bannerSlot, tabSlot } = await answerFromTab(readable);
    tabSlot.unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(sendButton(bannerSlot).disabled).toBe(true);

    readable.banner = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(sendButton(bannerSlot).disabled).toBe(false);
  });

  it("rend l'envoi au retour de la connexion, même si la lecture coupée ne finit jamais", async () => {
    const server = complete();
    let hanging = false;
    const getView = () => (hanging ? new Promise(() => {}) : server.getView());
    const slot = await renderList({ ...server, getView: getView as never });
    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "non");
    hanging = true;
    validate(slot);
    await saving(slot);
    await act(async () => {});
    expect(sendButton(slot).disabled).toBe(true);

    hanging = false;
    await slot.behavior.setRealtimeConnectionState("reconnecting");
    await slot.behavior.setRealtimeConnectionState("connected");
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false));
  });

  it("laisse l'humain sur la question qu'il a ouverte entre-temps", async () => {
    const { server, finish } = slowServer(fakeServer());
    const slot = await renderList(server);
    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await saving(slot);
    fireEvent.click(toggle(slot, "Q19"));

    await finish();
    await slot.findByRole("button", { name: /^Q17 · .* répondue : Oui$/ });
    expect(states(slot)).toEqual(["repliée", "repliée", "ouverte"]);
  });
});

describe("réponse libre", () => {
  it("se valide par son bouton, garde ses lignes, et se rouvre avec son texte", async () => {
    const slot = await renderList(fakeServer());

    type(slot, "Q17", "Flux\nseul");
    fireEvent.keyDown(field(slot, "Q17"), { key: "Enter" });
    expect(states(slot)).toEqual(["ouverte", "repliée", "repliée"]);

    validate(slot);
    await waitFor(() => expect(states(slot)).toEqual(["repliée", "ouverte", "repliée"]));
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "saveAnswer",
      input: { threadId, seriesId: "816", number: 17, answer: { kind: "free", text: "Flux\nseul" } },
    });

    fireEvent.click(toggle(slot, "Q17"));
    expect(field(slot, "Q17").value).toBe("Flux\nseul");
  });

  it("ne se valide pas sans texte", async () => {
    const slot = await renderList(fakeServer());
    type(slot, "Q17", " \n");

    expect(slot.getByRole("button", { name: "Valider" })).toHaveProperty("disabled", true);
  });

  it("garde le texte pas encore validé quand on ouvre une autre question, et quand la liste disparaît", async () => {
    const server = fakeServer();
    const slot = await renderList(server);

    type(slot, "Q17", "Fl");
    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "un side agent");
    fireEvent.click(toggle(slot, "Q17"));
    expect(field(slot, "Q17").value).toBe("Fl");
    slot.unmount();

    const again = await renderList(server);
    // Le serveur signale l'écriture que la liste a faite en disparaissant.
    await again.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await waitFor(() => expect(field(again, "Q17").value).toBe("Fl"));
    fireEvent.click(toggle(again, "Q18"));
    expect(field(again, "Q18").value).toBe("un side agent");
  });

  it("enregistre le texte sans attendre que la liste disparaisse", async () => {
    const slot = await renderList(fakeServer());
    type(slot, "Q17", "Fl");

    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "saveUnvalidatedText",
        input: { threadId, seriesId: "816", number: 17, text: "Fl" },
      }),
    );
  });

  it("perd son texte pas encore validé quand la question reçoit une autre réponse", async () => {
    const slot = await renderList(fakeServer());
    type(slot, "Q17", "Fl");
    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(states(slot)).toEqual(["repliée", "ouverte", "repliée"]));

    fireEvent.click(toggle(slot, "Q17"));
    expect(field(slot, "Q17").value).toBe("");
  });
});

describe("répondre par un choix", () => {
  // Q1 et Q2 ont des choix, A et B recommandés ; Q3 n'en a pas. Q4 a des choix dont aucun n'est recommandé.
  const text = `${fixture("series-choix-73.assistant.txt").split("\n---\n\nTu peux")[0]}
---

❓ **Q4** - **La couleur** : laquelle ?
A. Bleu
B. Vert

➡️ Aucune des deux ne se lit bien.`;
  const withChoices = [agent("816", text)];
  /** La liste, avec la question `key` ouverte. */
  async function renderOpen(key: string, answers: Record<number, Answer> = {}) {
    const slot = await renderList(answered(answers, withChoices));
    if (toggle(slot, key).getAttribute("aria-expanded") === "false") fireEvent.click(toggle(slot, key));
    return slot;
  }
  /** Les cards de la question, chacune avec son état, dans leur groupe. */
  const cards = (slot: Slot, key: string) =>
    within(slot.getByRole("radiogroup", { name: `Réponses proposées à ${key}` }))
      .getAllByRole("radio")
      .map((card) => card.getAttribute("aria-checked"));

  it("montre chaque choix en card, le recommandé avec sa raison, sans « Oui » ni liste dans le corps", async () => {
    const slot = await renderOpen("Q1");

    expect(cards(slot, "Q1")).toEqual(["false", "false", "false"]);
    expect(slot.getByRole("radio", { name: /^A Recommandé Dans la bannière dépliée Le panneau reste libre/ })).toBeTruthy();
    expect(slot.getByRole("radio", { name: "B Dans l'onglet du panneau" })).toBeTruthy();
    expect(slot.queryByRole("radio", { name: /Oui/ })).toBeNull();
    expect(slot.getByText("où répond-on à une série ?")).toBeTruthy();
    expect(slot.getAllByText("Recommandé")).toHaveLength(1);
  });

  it("enregistre le choix de la card touchée, et montre son étiquette une fois la question repliée", async () => {
    const slot = await renderOpen("Q1");

    fireEvent.click(slot.getByRole("radio", { name: /^B / }));

    await slot.findByRole("button", { name: /^Q1 · .* répondue : B$/ });
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "saveAnswer",
      input: { threadId, seriesId: "816", number: 1, answer: { kind: "choice", label: "B" } },
    });
  });

  it("remplace un choix par un autre, puis par une réponse libre, et la réponse libre par un choix", async () => {
    const slot = await renderOpen("Q4", { 4: { kind: "choice", label: "A" } });
    /** Rouvre Q4 une fois qu'elle montre cette réponse. */
    const reopen = async (answer: string) => {
      fireEvent.click(await slot.findByRole("button", { name: new RegExp(`^Q4 · .* répondue : ${answer}$`) }));
    };
    expect(cards(slot, "Q4")).toEqual(["true", "false"]);

    fireEvent.click(slot.getByRole("radio", { name: "B Vert" }));
    await reopen("B");
    expect(cards(slot, "Q4")).toEqual(["false", "true"]);

    type(slot, "Q4", "Rouge");
    validate(slot);
    await reopen("Rouge");
    expect(cards(slot, "Q4")).toEqual(["false", "false"]);
    expect(field(slot, "Q4").value).toBe("Rouge");

    fireEvent.click(slot.getByRole("radio", { name: "A Bleu" }));
    await reopen("A");
    expect(cards(slot, "Q4")).toEqual(["true", "false"]);
    expect(field(slot, "Q4").value).toBe("");
  });

  it("montre en texte une recommandation qui ne désigne aucun choix", async () => {
    const slot = await renderOpen("Q4");

    expect(slot.getByText("➡️ Aucune des deux ne se lit bien.")).toBeTruthy();
    expect(slot.queryByText("Recommandé")).toBeNull();
  });

  it("n'a qu'une card « Oui », recommandée, pour une question sans choix", async () => {
    const slot = await renderOpen("Q3", { 3: yes });

    expect(cards(slot, "Q3")).toEqual(["true"]);
    expect(slot.getByRole("radio", { name: /^Recommandé Oui On les consulte sans y répondre/ })).toBeTruthy();
  });
});

describe("envoi de la série", () => {
  it.each([
    ["Il manque 3 réponses", {}],
    ["Il manque 1 réponse", { 17: yes, 18: yes }],
  ])("dit « %s », et ne s'active pas", async (missing, answers) => {
    const slot = await renderList(answered(answers));

    expect(slot.getByText(missing)).toBeTruthy();
    expect(sendButton(slot).disabled).toBe(true);
  });

  it("envoie la série complète, sans rien effacer", async () => {
    const slot = await renderList(complete());
    expect(slot.getByText("Prête à envoyer")).toBeTruthy();

    fireEvent.click(sendButton(slot));

    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.inspection.rpcCalls.filter((call) => call.method !== "getView")).toEqual([]);
  });

  it("compte les réponses données depuis le composer", async () => {
    const slot = await renderList(answered({ 17: yes, 19: yes }, [...thread, human("817", "Q18 : non")]));

    expect(sendButton(slot).disabled).toBe(false);
  });
});

describe("envoi en cours", () => {
  const sendingButton = (slot: Slot) => slot.findByRole("button", { name: "Envoi en cours…" }) as Promise<HTMLButtonElement>;
  const viewChanged = (slot: Slot) => slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
  const answerMessage = human("817", "Q17 : oui\nQ18 : oui\nQ19 : oui");

  /** La bannière dépliée, une fois la série envoyée pendant que l'agent travaille : bb a mis le message en file. */
  async function renderQueued() {
    const messages = [...thread];
    const activity: ThreadActivity = { agentWorking: true };
    const server = complete(messages, activity);
    const slot = await renderList(server);
    fireEvent.click(sendButton(slot));
    await sendingButton(slot);
    activity.queuedMessages = [answerMessage.text];
    await viewChanged(slot);
    return { messages, activity, server, slot };
  }

  afterEach(() => vi.useRealTimers());

  it("fige les réponses et l'envoi, dans la bannière comme dans l'onglet", async () => {
    const { server, slot } = await renderQueued();

    expect((await sendingButton(slot)).disabled).toBe(true);
    expect(states(slot)).toEqual(["lue seule", "lue seule", "lue seule"]);
    expect(slot.queryByText("Prête à envoyer")).toBeNull();
    cleanup();

    setWidth("phone");
    const tabSlot = renderTab(server);
    expect((await sendingButton(tabSlot)).disabled).toBe(true);
    expect(states(tabSlot)).toEqual(["lue seule", "lue seule", "lue seule"]);
  });

  it("se lit aussi dans la bannière réduite", async () => {
    const { slot } = await renderQueued();
    expect(slot.getAllByText("Envoi en cours…")).toHaveLength(1);

    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    expect(slot.getByText("Envoi en cours…")).toBeTruthy();
    expect(slot.queryByText(/^Série en cours/)).toBeNull();
  });

  it("replie la question rouverte avant l'envoi", async () => {
    const slot = await renderList(complete());
    fireEvent.click(toggle(slot, "Q18"));

    fireEvent.click(sendButton(slot));

    await sendingButton(slot);
    expect(states(slot)).toEqual(["lue seule", "lue seule", "lue seule"]);
  });

  it("finit quand le message quitte la file et que ses réponses sont dans le transcript", async () => {
    const { messages, activity, slot } = await renderQueued();

    messages.push(answerMessage);
    activity.queuedMessages = [];
    await viewChanged(slot);

    await waitFor(() => expect(slot.queryByText(/Série en cours/)).toBeNull());
  });

  it("dure tant que le message attend en file, même une fois l'agent arrêté", async () => {
    const { activity, slot } = await renderQueued();
    vi.useFakeTimers();

    activity.agentWorking = false;
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await viewChanged(slot);

    expect(slot.getByRole("button", { name: "Envoi en cours…" })).toBeTruthy();
  });

  it("rend la série prête à envoyer quand le message est retiré de la file et que l'agent s'arrête", async () => {
    const { activity, slot } = await renderQueued();
    vi.useFakeTimers();

    activity.queuedMessages = ["Autre chose, pour demain."];
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(slot.getByRole("button", { name: "Envoi en cours…" })).toBeTruthy();

    activity.agentWorking = false;
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(slot.getByText("Prête à envoyer")).toBeTruthy();
    expect(sendButton(slot).disabled).toBe(false);
    expect(states(slot)).toEqual(["repliée", "repliée", "repliée"]);
  });

  it("ne finit pas entre la sortie de file et le démarrage de l'agent", async () => {
    const { activity, slot } = await renderQueued();
    vi.useFakeTimers();

    Object.assign(activity, { agentWorking: false, queuedMessages: [] });
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(500));
    await viewChanged(slot);
    expect(slot.getByRole("button", { name: "Envoi en cours…" })).toBeTruthy();

    activity.agentWorking = true;
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(slot.getByRole("button", { name: "Envoi en cours…" })).toBeTruthy();
  });
});

describe("envoi refusé", () => {
  /** Le composer, bloqué par bb jusqu'à ce que `unblock` le libère. */
  function blockedComposer() {
    const composer: NonNullable<ComposerOptions> = { text: "mon brouillon", submittingBlockedReason: "Hors ligne" };
    return { composer, unblock: () => void delete composer.submittingBlockedReason };
  }
  const failure = (slot: Slot) => slot.findByRole("alert");

  it("annonce l'échec, garde les réponses modifiables et le brouillon, et propose de réessayer", async () => {
    const { composer, unblock } = blockedComposer();
    const slot = await renderList(complete(), composer);

    fireEvent.click(sendButton(slot));
    expect((await failure(slot)).textContent).toBe("L'envoi a échoué. Les réponses sont gardées.");
    expect(slot.inspection.composer.text).toBe("mon brouillon");

    fireEvent.click(toggle(slot, "Q18"));
    type(slot, "Q18", "non");
    validate(slot);
    await slot.findByRole("button", { name: /^Q18 · .* répondue : non$/ });

    unblock();
    fireEvent.click(slot.getByRole("button", { name: "Réessayer" }));
    await slot.findByRole("button", { name: "Envoi en cours…" });
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.queryByRole("alert")).toBeNull();
    expect(slot.inspection.composer.text).toBe("mon brouillon");
  });

  it("se lit aussi dans la bannière réduite", async () => {
    const slot = await renderList(complete(), blockedComposer().composer);
    fireEvent.click(sendButton(slot));
    await failure(slot);

    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    expect((await failure(slot)).textContent).toBe("L'envoi a échoué");
  });

  it("laisse ouvert le panneau qui couvre le thread", async () => {
    setWidth("phone");
    const slot = renderTab(complete(), blockedComposer().composer);
    await slot.findByRole("list", { name: "Questions de la série" });

    fireEvent.click(sendButton(slot));

    await failure(slot);
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });
});

describe("bannière", () => {
  it("n'est d'abord qu'une ligne, qui dit combien de questions ont une réponse", async () => {
    const slot = renderBanner(answered({ 17: yes }));

    await slot.findByText("Série en cours · 1 réponse sur 3");
    expect(slot.getAllByRole("button").map((button) => button.textContent)).toEqual(["Répondre"]);
  });

  it("se déplie sur la liste et son envoi, et se réduit", async () => {
    const slot = await renderList(fakeServer());
    expect(states(slot)).toHaveLength(3);

    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    expect(slot.queryByRole("list")).toBeNull();
    expect(slot.queryByRole("button", { name: "Envoyer la série" })).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  it("ouvre l'onglet Grilling, sans se déplier, quand le panneau couvre le thread", async () => {
    setWidth("phone");
    const slot = await renderList(fakeServer());

    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "openTab", options: { tab: { id: "grilling" }, target: "questions" } }]);
    expect(slot.queryByRole("list")).toBeNull();
  });

  it("remet à jour son compte quand une réponse est enregistrée ailleurs", async () => {
    const server = fakeServer();
    const slot = renderBanner(server);
    await slot.findByText("Série en cours · 0 réponse sur 3");

    server.saveAnswer({ seriesId: "816", number: 18, answer: yes });
    server.saveAnswer({ seriesId: "816", number: 19, answer: yes });
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await slot.findByText("Série en cours · 2 réponses sur 3");
  });
});

describe("ligne du grilling", () => {
  const finished = {
    decisions: [
      { subject: "Le nom", text: "On dit Flux.", status: "settled", questions: [19] },
      { subject: "Le suivi", text: "Sans objet.", status: "abandoned", questions: [18] },
    ],
    finishedAfter: 19,
  };
  const answers = human("817", "Q17 : oui\nQ18 : oui\nQ19 : oui");

  it("n'existe pas avant la première série", async () => {
    const slot = renderBanner(fakeServer({ messages: [agent("1", "Bonjour.")] }));
    await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(1));

    expect(slot.queryByRole("button")).toBeNull();
  });

  it.each(["desktop", "phone"] as const)("dit les réponses envoyées et mène au suivi, sur %s", async (device) => {
    setWidth(device);
    const slot = renderBanner(fakeServer({ messages: [...thread, answers] }));
    await slot.findByText("3 réponses envoyées");

    fireEvent.click(slot.getByRole("button", { name: "Voir le suivi" }));

    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "openTab", options: { tab: { id: "grilling" }, target: "decisions" } }]);
  });

  it("dit le grilling terminé et ses décisions réglées, sans leur compte sur téléphone", async () => {
    const slot = renderBanner(fakeServer({ messages: [...thread, answers], stateFile: finished }));
    await slot.findByText("Grilling terminé · 1 décision réglée");

    setWidth("phone");

    // La ligne peut n'écouter la largeur qu'après s'être montrée : elle se corrige alors au rendu suivant.
    await slot.findByText("Grilling terminé");
    expect(slot.getByRole("button", { name: "Voir le suivi" })).toBeTruthy();
  });

  it("montre repliée la série qui arrive, sans rien ouvrir", async () => {
    const messages = [...thread];
    const slot = await renderList(fakeServer({ messages }));
    expect(states(slot)).toHaveLength(3);

    messages.push(answers, agent("818", "❓ **Q20** - **La suite** : Laquelle ?\n➡️ Oui."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await slot.findByText("Série en cours · 0 réponse sur 1");
    expect(slot.queryByRole("list")).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });
});

describe("onglet Grilling", () => {
  it("ne montre pas la série du thread qu'on vient de quitter, même lue en retard", async () => {
    const other = fakeServer({ messages: [agent("5", "❓ **Q1** - **Ailleurs** : Le corps.\n➡️ Oui.")] });
    let finish = () => {};
    const getView = async ({ threadId }: { threadId: string }) => {
      if (threadId === "thr_2") return other.getView();
      await new Promise<void>((resolve) => (finish = resolve));
      return fakeServer().getView();
    };
    const slot = renderTab({ ...fakeServer(), getView: getView as never });
    await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(1));
    slot.rerender(<tab.component threadId="thr_2" environment={null} />);
    await slot.findByText("Q1 · Ailleurs");

    await act(async () => finish());

    expect(slot.getByText("Q1 · Ailleurs")).toBeTruthy();
    expect(slot.queryByText(/^Q17/)).toBeNull();
  });

  it("se lit seulement quand le thread reste visible", async () => {
    const slot = renderTab(answered({ 17: yes }));

    const section = await slot.findByRole("region", { name: "En cours" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(3);
    expect(slot.queryByRole("button")).toBeNull();
    expect(slot.queryByRole("textbox")).toBeNull();
  });

  it("permet de répondre à la série et de l'envoyer quand le panneau couvre le thread, puis ferme le panneau", async () => {
    setWidth("phone");
    const slot = renderTab(answered({ 17: yes, 18: yes }));
    await slot.findByRole("list", { name: "Questions de la série" });
    expect(states(slot)).toEqual(["repliée", "repliée", "ouverte"]);

    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false));
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
    fireEvent.click(sendButton(slot));

    await waitFor(() => expect(slot.inspection.experimental_panelCalls).toEqual([{ method: "close" }]));
    expect(slot.inspection.composer.submits).toHaveLength(1);
  });

  it("repart de la première question d'une nouvelle série, et garde le texte en cours sous l'ancienne", async () => {
    setWidth("phone");
    const messages = [...thread];
    const slot = renderTab(fakeServer({ messages }));
    await slot.findByRole("list", { name: "Questions de la série" });
    type(slot, "Q17", "Flux");

    messages.push(agent("900", "❓ **Q20** - **Suite** : Le corps.\n➡️ Oui."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await waitFor(() => expect(field(slot, "Q20").value).toBe(""));
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "saveUnvalidatedText",
      input: { threadId, seriesId: "816", number: 17, text: "Flux" },
    });
  });

  it("passe de la lecture à la réponse quand la largeur franchit le seuil", async () => {
    const slot = renderTab(fakeServer());
    await slot.findByRole("region", { name: "En cours" });

    setWidth("phone");
    expect(slot.getAllByRole("region", { name: "En cours" })).toHaveLength(1);
    expect(sendButton(slot)).toBeTruthy();
    setWidth("desktop");
    expect(slot.queryByRole("button")).toBeNull();
  });
});

describe("message de l'agent autour de la série", () => {
  const before = /^Q15 : c'est noté/;
  const after = /^Pas encore vérifié/;
  /** L'onglet qui couvre le thread, une fois la série affichée. */
  async function renderOverThread(server = fakeServer()) {
    setWidth("phone");
    const slot = renderTab(server);
    await slot.findByRole("list", { name: "Questions de la série" });
    // Laisse se faire la mesure des textes, qui suit le rendu.
    await act(async () => {});
    return slot;
  }
  const foldButtons = (slot: Slot) =>
    slot.queryAllByRole("button", { name: /^(Lire la suite|Réduire)$/ }).map((button) => button.textContent);

  it("montre le texte avant les questions, puis celui après, entiers et sans bouton quand ils sont courts", async () => {
    const slot = await renderOverThread();

    const follows = (a: HTMLElement, b: HTMLElement) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const list = slot.getByRole("list", { name: "Questions de la série" });
    expect(follows(slot.getByText("Message de l'agent"), slot.getByText(before))).toBe(true);
    expect(follows(slot.getByText(before), list)).toBe(true);
    expect(follows(list, slot.getByText("Suite du message de l'agent"))).toBe(true);
    expect(follows(slot.getByText("Suite du message de l'agent"), slot.getByText(after))).toBe(true);
    expect(foldButtons(slot)).toEqual([]);
  });

  it("n'affiche rien pour un texte absent", async () => {
    const slot = await renderOverThread(fakeServer({ messages: [agent("5", "❓ **Q1** - **Seule** : Le corps.\n\n➡️ Oui.")] }));

    expect(slot.queryByText(/message de l'agent/i)).toBeNull();
  });

  it("réduit un message long, le déplie et le replie à la demande, chacun pour lui", async () => {
    setLineCount(4);
    const slot = await renderOverThread();
    expect(foldButtons(slot)).toEqual(["Lire la suite", "Lire la suite"]);

    fireEvent.click(slot.getAllByRole("button", { name: "Lire la suite" })[0]!);
    expect(foldButtons(slot)).toEqual(["Réduire", "Lire la suite"]);

    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));
    expect(foldButtons(slot)).toEqual(["Lire la suite", "Lire la suite"]);
  });

  it("garde son état quand une question reçoit sa réponse ou que la vue est relue", async () => {
    setLineCount(4);
    const slot = await renderOverThread();
    fireEvent.click(slot.getAllByRole("button", { name: "Lire la suite" })[0]!);

    fireEvent.click(slot.getByRole("radio", { name: /Oui/ }));
    await waitFor(() => expect(states(slot)).toEqual(["repliée", "ouverte", "repliée"]));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    expect(foldButtons(slot)).toEqual(["Réduire", "Lire la suite"]);
  });

  it("garde son état quand l'humain consulte une autre vue", async () => {
    setLineCount(4);
    const slot = await renderOverThread();
    fireEvent.click(slot.getAllByRole("button", { name: "Lire la suite" })[0]!);

    fireEvent.click(slot.getByRole("tab", { name: /^Termes/ }));
    // Un élément caché n'a pas de hauteur.
    setLineCount(0);
    fireEvent.click(slot.getByRole("tab", { name: /^Questions/ }));

    expect(foldButtons(slot)).toEqual(["Réduire", "Lire la suite"]);
  });

  it("se réduit quand la largeur ne lui laisse plus que trois lignes sur quatre", async () => {
    const slot = await renderOverThread();
    expect(foldButtons(slot)).toEqual([]);

    setLineCount(4);

    expect(foldButtons(slot)).toEqual(["Lire la suite", "Lire la suite"]);
  });

  it("ne se montre sur desktop ni dans la bannière ni dans l'onglet", async () => {
    const tabSlot = renderTab(fakeServer());
    await tabSlot.findByRole("region", { name: "En cours" });
    expect(tabSlot.queryByText(before)).toBeNull();
    tabSlot.unmount();

    const bannerSlot = await renderList(fakeServer());
    expect(bannerSlot.queryByText(before)).toBeNull();
    expect(bannerSlot.queryByText(after)).toBeNull();
  });
});

describe("vues de l'onglet Grilling", () => {
  const stateFile = {
    decisions: [
      { subject: "Le suivi", text: "Sans objet depuis Q1.", status: "abandoned", questions: [1] },
      { subject: "Le stockage", text: "Un fichier par surface.", status: "discussed", questions: [1, 17] },
      { subject: "Le nom", text: "On dit Flux.", status: "settled", questions: [2] },
    ],
    pending: [{ title: "Le nom de l'onglet", waitsFor: "la réponse à Q18" }],
    terms: [
      { name: "Série", definition: "Les questions posées en un message.", avoid: ["round", "lot"], status: "agreed" },
      { name: "Palier", definition: "Une étape du branchement.", status: "discussed" },
    ],
    adrs: [{ title: "Un fichier d'état", summary: "Le framework ne change pas." }],
  };
  const past = [
    agent("1", "❓ **Q1** - **Le fichier** : Combien de fichiers ?\n\nA. Un seul\n\nB. Un par surface\n\n➡️ A. Plus simple."),
    human("2", "Q1 : B"),
    agent("3", "❓ **Q2** - **Le nom** : Quel nom ?\n➡️ Oui : Flux."),
    ...thread,
  ];
  const viewTab = (slot: Slot, name: string) => slot.getByRole("tab", { name: new RegExp(`^${name}`) });
  const open = (slot: Slot, name: string) => fireEvent.click(viewTab(slot, name));

  it("s'ouvre sur Questions, et compte ce que chaque vue contient", async () => {
    const slot = renderTab(fakeServer({ messages: past, stateFile }));
    await slot.findByRole("tablist");

    expect(slot.getAllByRole("tab").map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([
      ["Questions 6", "true"],
      ["Décisions 3", "false"],
      ["Termes 2", "false"],
      ["ADR 1", "false"],
    ]);
    expect(slot.getByRole("tabpanel", { name: /^Questions/ })).toBeTruthy();
    expect(within(slot.getByRole("region", { name: "À venir" })).getByRole("listitem").textContent).toBe(
      "Le nom de l'ongletAttend la réponse à Q18",
    );
  });

  it("s'ouvre sur la vue que cible son ouverture, puis laisse en changer", async () => {
    const slot = renderTab(fakeServer(), undefined, "terms");
    await slot.findByRole("tablist");
    expect(viewTab(slot, "Termes").getAttribute("aria-selected")).toBe("true");

    open(slot, "ADR");
    expect(viewTab(slot, "ADR").getAttribute("aria-selected")).toBe("true");
  });

  it("déplie sur place une question passée, avec son énoncé et sa réponse", async () => {
    const slot = renderTab(fakeServer({ messages: past }));
    const section = within(await slot.findByRole("region", { name: "Passées" }));
    expect(section.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Q2 · Le nom.*Sans réponse/),
      expect.stringMatching(/^Q1 · Le fichier.*B · Un par surface/),
    ]);

    const q1 = section.getByRole("button", { name: "Q1 · Le fichier" });
    fireEvent.click(q1);
    expect(q1.getAttribute("aria-expanded")).toBe("true");
    expect(section.getByText(/^Combien de fichiers \?\s+A\. Un seul\s+B\. Un par surface$/)).toBeTruthy();
    expect(section.getByText("Ta réponse")).toBeTruthy();
    expect(section.getByText("B · Un par surface")).toBeTruthy();

    fireEvent.click(q1);
    expect(section.queryByText(/Combien de fichiers/)).toBeNull();
  });

  it("montre de chaque terme sa définition, son statut et ses mots à éviter, et de chaque ADR son résumé", async () => {
    const slot = renderTab(fakeServer({ stateFile }));
    await slot.findByRole("tablist");

    open(slot, "Termes");
    const [agreedTerm, discussedTerm] = within(slot.getByRole("tabpanel")).getAllByRole("listitem");
    for (const text of ["Série", "réglé", "Les questions posées en un message.", "À éviter", "round", "lot"])
      expect(within(agreedTerm!).getByText(text)).toBeTruthy();
    expect(within(discussedTerm!).getByText("en discussion")).toBeTruthy();
    expect(within(discussedTerm!).queryByText("À éviter")).toBeNull();

    open(slot, "ADR");
    const adr = within(slot.getByRole("tabpanel"));
    expect(adr.getByText("Un fichier d'état")).toBeTruthy();
    expect(adr.getByText("Le framework ne change pas.")).toBeTruthy();
  });

  it("montre chaque décision avec son texte, son statut et les numéros de ses questions, les abandonnées en dernier", async () => {
    const slot = renderTab(fakeServer({ messages: past, stateFile }));
    await slot.findByRole("tablist");

    open(slot, "Décisions");
    expect(within(slot.getByRole("tabpanel")).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Le stockageUn fichier par surface.en discussion Q1, Q17›",
      "Le nomOn dit Flux.réglée Q2›",
      "Le suiviSans objet depuis Q1.abandonnée Q1›",
    ]);
  });

  it("déplie une décision sur ses questions, leur réponse, et celles qui l'attendent encore", async () => {
    const slot = renderTab(fakeServer({ messages: past, stateFile }));
    await slot.findByRole("tablist");
    open(slot, "Décisions");
    const decision = slot.getByRole("button", { name: "Le stockage" });
    fireEvent.click(decision);

    expect(decision.getAttribute("aria-expanded")).toBe("true");
    const [q1, q17] = within(slot.getByRole("list", { name: "Questions de la décision" })).getAllByRole("listitem");
    for (const text of ["Q1 · Le fichier", "Combien de fichiers ?", "B · Un par surface"]) expect(within(q1!).getByText(text)).toBeTruthy();
    expect(within(q17!).getByText(/^Q17 · /)).toBeTruthy();
    expect(within(q17!).getByText("Pas encore de réponse")).toBeTruthy();

    fireEvent.click(decision);
    expect(slot.queryByRole("list", { name: "Questions de la décision" })).toBeNull();
  });

  it("dit d'une question d'une décision que sa réponse n'est pas encore envoyée", async () => {
    const slot = renderTab(fakeServer({ messages: past, stateFile, patches: [unsentAnswerPatch("816", 17, yes)] }));
    await slot.findByRole("tablist");
    open(slot, "Décisions");
    fireEvent.click(slot.getByRole("button", { name: "Le stockage" }));

    const [, q17] = within(slot.getByRole("list", { name: "Questions de la décision" })).getAllByRole("listitem");
    expect(within(q17!).getByText("Réponse pas encore envoyée")).toBeTruthy();
  });

  it("mène d'une question passée à chacune de ses décisions, dépliée dans la vue Décisions", async () => {
    const slot = renderTab(fakeServer({ messages: past, stateFile }));
    fireEvent.click(await slot.findByRole("button", { name: "Q1 · Le fichier" }));
    expect(slot.getByRole("button", { name: "Décision : Le stockage" })).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Décision : Le suivi" }));

    expect(viewTab(slot, "Décisions").getAttribute("aria-selected")).toBe("true");
    const decision = slot.getByRole("button", { name: "Le suivi" });
    expect(decision.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(decision);
    expect(slot.getByRole("button", { name: "Le stockage" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("garde une décision dépliée, et son focus, quand le fichier d'état change son texte, son statut et sa place", async () => {
    const decisions = [...stateFile.decisions];
    const slot = renderTab(fakeServer({ messages: past, stateFile: { decisions } }));
    await slot.findByRole("tablist");
    open(slot, "Décisions");
    const decision = slot.getByRole("button", { name: "Le nom" });
    fireEvent.click(decision);
    decision.focus();

    decisions[2] = { subject: "Le nom", text: "À revoir.", status: "discussed", questions: [2, 18] };
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("À revoir.");
    expect(document.activeElement).toBe(slot.getByRole("button", { name: "Le nom" }));
    expect(slot.getByRole("button", { name: "Le nom" }).getAttribute("aria-expanded")).toBe("true");
    expect(slot.getByRole("button", { name: "Le stockage" }).getAttribute("aria-expanded")).toBe("false");
  });

  it.each([["Décisions", "Pas encore de décision"], ["Termes", "Pas encore de terme"], ["ADR", "Pas encore d'ADR"]])("dit que la vue %s est vide", async (name, text) => {
    const slot = renderTab(fakeServer());
    await slot.findByRole("tablist");

    open(slot, name);
    expect(within(slot.getByRole("tabpanel")).getByText(text)).toBeTruthy();
  });

  it("passe d'une vue à l'autre avec les flèches", async () => {
    const slot = renderTab(fakeServer());
    await slot.findByRole("tablist");

    fireEvent.keyDown(viewTab(slot, "Questions"), { key: "ArrowLeft" });
    expect(viewTab(slot, "ADR").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(viewTab(slot, "ADR"));
    fireEvent.keyDown(viewTab(slot, "ADR"), { key: "ArrowRight" });
    expect(viewTab(slot, "Questions").getAttribute("aria-selected")).toBe("true");
    expect(slot.getAllByRole("tab").map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("ramène à la série depuis une autre vue, sans perdre ni réponse ni texte en cours, quand le panneau couvre le thread", async () => {
    setWidth("phone");
    const slot = renderTab(answered({ 17: yes }));
    await slot.findByRole("list", { name: "Questions de la série" });
    fireEvent.click(toggle(slot, "Q19"));
    type(slot, "Q19", "Fl");

    open(slot, "Termes");
    expect(slot.queryByRole("button", { name: "Envoyer la série" })).toBeNull();
    expect(slot.getByText("Série en cours · 1 réponse sur 3")).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Répondre" }));

    expect(states(slot)).toEqual(["repliée", "repliée", "ouverte"]);
    expect(field(slot, "Q19").value).toBe("Fl");
    expect(sendButton(slot)).toBeTruthy();
    expect(slot.queryByRole("button", { name: "Répondre" })).toBeNull();
  });

  it("retrouve la place où l'on lisait Questions, sauf quand une nouvelle série est arrivée entre-temps", async () => {
    setWidth("phone");
    const messages = [...thread];
    const slot = renderTab(fakeServer({ messages }));
    const scroller = (await slot.findByRole("tablist")).parentElement!;
    scroller.scrollTop = 250;

    open(slot, "Termes");
    expect(scroller.scrollTop).toBe(0);
    open(slot, "Questions");
    expect(scroller.scrollTop).toBe(250);

    open(slot, "Termes");
    messages.push(agent("900", "❓ **Q20** - **Suite** : Laquelle ?\n➡️ La première."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Série en cours · 0 réponse sur 1");
    open(slot, "Questions");
    expect(scroller.scrollTop).toBe(0);
  });

  it("n'offre pas de répondre depuis une autre vue quand le thread reste visible", async () => {
    const slot = renderTab(fakeServer());
    await slot.findByRole("tablist");

    open(slot, "Termes");
    expect(slot.queryByRole("button")).toBeNull();
  });
});
