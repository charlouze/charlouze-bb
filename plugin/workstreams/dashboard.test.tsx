// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NARROW_WINDOW_QUERY } from "../lib/narrow-window";
import { DASHBOARD_CHANGED } from "./channel";
import { ASK_PERIOD_MS } from "./freshness";
import type { LaunchResult } from "./model";
import type { DashboardView, ProjectTriage, ThreadWithoutStartedWorkstream, Workstream, WorkstreamPage, WorkstreamPageReading } from "./reader";

const app = await loadPluginApp(() => import("../app"));
const panel = app.navPanels[0]!;

// jsdom ne mesure rien : la largeur se simule, et la surimpression du filtre se place sans mesure.
const setWidth = (device: "phone" | "desktop") =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === NARROW_WINDOW_QUERY && device === "phone", addEventListener: () => {}, removeEventListener: () => {} }));
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  setWidth("phone");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const workstream = (facts: Partial<Workstream> = {}): Workstream => ({
  id: "proj_1/12",
  projectId: "proj_1",
  projectName: "rocca-ventura",
  reference: "#12",
  title: "Le boss de l'enjeu",
  whoActs: "human",
  brokenOff: null,
  detail: null,
  usageLimitRetryAt: null,
  queued: null,
  action: null,
  secondAction: null,
  stepName: "Prêt à développer",
  url: "https://github.com/moi/rocca/issues/12",
  blockedBy: [],
  awaitingAnswer: [],
  ...facts,
});
const view = (facts: Partial<DashboardView> = {}): DashboardView => ({
  awaitingHuman: [workstream()],
  withoutHuman: [],
  kanban: [],
  launchQueues: [],
  onlyInQueueCount: 0,
  backlog: [],
  finishedWorkstreams: { workstreams: [], pending: false, unreadable: [] },
  projects: [{ id: "proj_1", name: "rocca-ventura" }, { id: "proj_2", name: "charlouze-bb" }],
  unreadable: [],
  firstReadingPending: false,
  ...facts,
});

/** La page et sa barre de titre, à cette adresse, et le nombre de fois où elle a demandé sa vue. */
function render(getDashboard: () => DashboardView, subPath = "", search?: string, launchStep: (request: unknown) => Promise<LaunchResult> = async () => ({ kind: "refused", reason: "" }), getWorkstreamPage: (request: unknown) => WorkstreamPageReading = () => ({ kind: "gone" }), withdrawLaunch: (request: unknown) => Promise<null> = async () => null) {
  const rpc = vi.fn(getDashboard);
  const { component: Page, headerContent: Buttons, experimental_headerTitle: Title } = panel as Required<typeof panel>;
  const component = (address: { subPath: string }) => (
    <>
      <Title {...address} />
      <Buttons {...address} />
      <Page {...address} />
    </>
  );
  const slot = renderSlot({ component }, { subPath, experimental_search: search }, { rpc: { getDashboard: rpc, launchStep, getWorkstreamPage, withdrawLaunch } as never });
  return { ...slot, rpc };
}
const links = (element: HTMLElement) => within(element).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

it("s'ouvre par « Chantiers » dans la navigation de bb", () => {
  expect(panel).toMatchObject({ title: "Chantiers", path: "chantiers" });
});

describe("l'accueil du téléphone", () => {
  it("montre ce qui attend l'humain, avec l'étape, et mène au thread ou à GitHub", async () => {
    const slot = render(() =>
      view({
        awaitingHuman: [
          workstream({ id: "proj_2/9", projectName: "charlouze-bb", reference: "PR #9", title: "Prévenir", stepName: "À fusionner", detail: "Approuvée", url: "u9", action: { label: "Fusionner", target: { kind: "github", url: "u9" } } }),
          workstream({ stepName: "En cadrage", detail: "Une série de 3 questions t'attend", action: { label: "Répondre", target: { kind: "thread", threadId: "thr_1", place: "currentSeries" } } }),
        ],
        kanban: [{ name: "Fusion", cards: [] }],
      }),
    );

    const cards = within(await slot.findByRole("region", { name: "À toi de jouer 2" })).getAllByRole("listitem");
    expect(cards.map(({ textContent }) => textContent)).toEqual([
      "charlouze-bbPR #9À fusionnerPrévenirApprouvéeFusionnerGitHub ↗",
      "rocca-ventura#12En cadrageLe boss de l'enjeuUne série de 3 questions t'attendRépondreGitHub ↗",
    ]);
    expect(links(cards[0]!)).toEqual([["Fusionner", "u9"], ["GitHub ↗", "u9"]]);
    expect(slot.queryByRole("region", { name: /Fusion/ })).toBeNull();

    fireEvent.click(slot.getByRole("button", { name: "Répondre #12" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_1" }]);
  });

  const agent = workstream({ whoActs: "agent" });
  const waiting = workstream({ whoActs: "waiting" });
  it.each<[string, Workstream[], RegExp]>([
    ["avancent et patientent", [agent, agent, waiting, waiting, waiting], /L'agent travaille sur 2 chantiers3 autres en attente/],
    ["avancent", [agent], /L'agent travaille sur 1 chantierVoir/],
    ["patientent", [waiting, waiting], /2 chantiers en attenteVoir/],
  ])("compte les chantiers qui %s, et mène à « En cours »", async (_, withoutHuman, expected) => {
    const slot = render(() => view({ withoutHuman: withoutHuman.map((known, index) => ({ ...known, id: `proj_1/${index}` })) }));

    const button = await slot.findByRole("button", { name: "Voir les chantiers en cours" });
    expect(slot.container.textContent).toMatch(expected);
    fireEvent.click(button);
    expect(slot.navigateCalls).toMatchObject([{ method: "toPluginPanel", path: "chantiers", options: { subPath: "en-cours", replace: false } }]);
  });

  it("dit que rien n'attend l'humain, mais pas avant d'avoir tout lu", async () => {
    let current = view({ awaitingHuman: [], firstReadingPending: true });
    const slot = render(() => current);
    await slot.findByText("Lecture de GitHub…");
    expect(slot.queryByText(/Rien ne t'attend/)).toBeNull();

    current = view({ awaitingHuman: [] });
    await act(() => slot.behavior.emitRealtime(DASHBOARD_CHANGED, {}));

    await slot.findByText("Rien ne t'attend pour l'instant.");
    expect(slot.queryByRole("alert")).toBeNull();
  });

  it("ne dit pas que rien n'attend l'humain quand aucun projet n'a pu être lu", async () => {
    const slot = render(() => view({ awaitingHuman: [], projects: [], unreadable: [{ id: "proj_1", name: "rocca-ventura", failure: "noAnswer", readAt: null }] }));

    await slot.findByRole("status");
    expect(slot.queryByText(/Rien ne t'attend|Aucun projet/)).toBeNull();
  });

  it("dit qu'aucun projet ne suit le framework", async () => {
    await render(() => view({ awaitingHuman: [], projects: [] })).findByText("Aucun projet de bb ne suit le framework.");
  });

  it("dit le ticket qui bloque un chantier, et les sous-tickets où il manque une réponse", async () => {
    const slot = render(() =>
      view({ awaitingHuman: [workstream({ blockedBy: [{ reference: "#3", url: "u3" }], awaitingAnswer: [{ reference: "#4", url: "u4" }, { reference: "#5", url: "u5" }] })] }),
    );

    const card = await slot.findByRole("listitem");
    expect(card.textContent).toContain("Bloqué par #3");
    expect(card.textContent).toContain("Il manque ta réponse sur #4, #5");
    expect(links(card).slice(0, 3)).toEqual([["#3", "u3"], ["#4", "u4"], ["#5", "u5"]]);
  });
});

it("montre à part les chantiers en cours, avec leur étape, et ramène à l'accueil par son titre", async () => {
  const slot = render(() => view({ withoutHuman: [workstream({ whoActs: "agent", stepName: "En développement" })] }), "en-cours");

  expect((await slot.findAllByRole("listitem")).map(({ textContent }) => textContent)).toEqual(["rocca-ventura#12En développementLe boss de l'enjeuGitHub ↗"]);
  fireEvent.click(slot.getByRole("button", { name: "En cours, revenir à l'accueil" }));
  expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "" } }]);
});

describe("les chantiers finis", () => {
  const done = workstream({ whoActs: "waiting", stepName: "Fini", detail: "Change spec" });

  it.each(["phone", "desktop"] as const)("s'ouvrent par un bouton à côté de « Backlog » (%s)", async (device) => {
    setWidth(device);
    const slot = render(() => view());

    const button = await slot.findByRole("button", { name: "Finis" });
    expect(button.nextElementSibling?.textContent).toBe("Backlog 0");
    fireEvent.click(button);
    expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "finis", replace: false } }]);
  });

  it("se montrent dans une liste, sans action, et ramènent à l'accueil par leur titre", async () => {
    const slot = render(() => view({ finishedWorkstreams: { workstreams: [done, { ...done, id: "proj_1/9", title: "Plus ancien" }], pending: false, unreadable: [] } }), "finis");

    expect((await slot.findAllByRole("listitem")).map(({ textContent }) => textContent)).toEqual([
      "rocca-ventura#12FiniLe boss de l'enjeuChange specGitHub ↗",
      "rocca-ventura#12FiniPlus ancienChange specGitHub ↗",
    ]);
    fireEvent.click(slot.getByRole("button", { name: "Le boss de l'enjeu" }));
    fireEvent.click(slot.getByRole("button", { name: "Finis, revenir à l'accueil" }));
    expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "proj_1/12", experimental_search: "vue=finis" } }, { options: { subPath: "" } }]);
  });

  it("disent qu'il n'y en a pas, mais pas avant d'avoir tout lu, ni quand un projet ne se lit pas", async () => {
    let finishedWorkstreams: DashboardView["finishedWorkstreams"] = { workstreams: [], pending: true, unreadable: [] };
    const slot = render(() => view({ finishedWorkstreams }), "finis");
    await slot.findByText("Lecture des chantiers finis…");

    finishedWorkstreams = { workstreams: [], pending: false, unreadable: [{ id: "proj_1", name: "rocca-ventura", failure: "noAnswer" }] };
    await act(() => slot.behavior.emitRealtime(DASHBOARD_CHANGED, {}));
    expect((await slot.findByRole("status")).textContent).toBe("Les chantiers finis de rocca-ventura ne se lisent pas : GitHub ne répond pas.");
    expect(slot.queryByText(/Aucun chantier/)).toBeNull();

    finishedWorkstreams = { workstreams: [], pending: false, unreadable: [] };
    await act(() => slot.behavior.emitRealtime(DASHBOARD_CHANGED, {}));
    await slot.findByText("Aucun chantier fini ces 15 derniers jours.");
  });
});

it("montre sur bureau un kanban, colonnes vides comprises, où l'étiquette dit qui doit agir", async () => {
  setWidth("desktop");
  const slot = render(() =>
    view({
      withoutHuman: [workstream()],
      kanban: [
        { name: "Cadrage", cards: [workstream(), workstream({ id: "proj_1/13", whoActs: "agent" }), workstream({ id: "proj_1/14", whoActs: "waiting" })] },
        { name: "Prêt", cards: [] },
      ],
      backlog: [{ name: "À trier", workstreams: [workstream(), workstream()] }, { name: "À cadrer", workstreams: [workstream()] }],
    }),
  );

  const framing = await slot.findByRole("region", { name: "Cadrage 3" });
  expect(within(framing).getAllByRole("listitem").map(({ textContent }) => /À toi|Agent|Attente/.exec(textContent)?.[0])).toEqual(["À toi", "Agent", "Attente"]);
  expect(slot.getByRole("region", { name: "Prêt 0" })).toBeTruthy();
  expect(slot.queryByText(/À toi de jouer|chantier en attente/)).toBeNull();

  fireEvent.click(slot.getByRole("button", { name: "Backlog 3" }));
  expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "backlog", replace: false } }]);
});

describe("la carte d'un thread sans chantier commencé", () => {
  const thread = (facts: Partial<ThreadWithoutStartedWorkstream> = {}): ThreadWithoutStartedWorkstream => ({
    threadId: "thr_7",
    projectName: "rocca-ventura",
    title: "Cadrer une idée",
    whoActs: "human",
    detail: "Une série de 2 questions t'attend",
    action: { label: "Répondre", target: { kind: "thread", threadId: "thr_7", place: "currentSeries" } },
    usageLimitRetryAt: null,
    stepName: "En cadrage",
    ...facts,
  });
  const working = thread({ whoActs: "agent", detail: null, action: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_7", place: "conversation" } } });

  it("porte son nom, et son action l'ouvre, sans page de chantier ni lien vers GitHub", async () => {
    const slot = render(() => view({ awaitingHuman: [thread()] }));

    const card = await slot.findByRole("listitem");
    expect(card.textContent).toBe("rocca-venturaEn cadrageCadrer une idéeUne série de 2 questions t'attendRépondre");
    expect(within(card).queryByRole("link")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Répondre Cadrer une idée" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_7" }]);
  });

  it("est comptée dans le bandeau du téléphone, et se retrouve dans « En cours »", async () => {
    await render(() => view({ withoutHuman: [workstream({ whoActs: "agent" }), working] })).findByText("L'agent travaille sur 2 chantiers");
    cleanup();

    const slot = render(() => view({ withoutHuman: [working] }), "en-cours");
    expect(await slot.findByRole("button", { name: "Ouvrir le thread Cadrer une idée" })).toBeTruthy();
  });

  it("est sur bureau dans la colonne de son étape, et dit qui doit agir", async () => {
    setWidth("desktop");
    const slot = render(() => view({ kanban: [{ name: "Cadrage", cards: [workstream(), { ...working, detail: "En cadrage" }] }] }));

    const cards = within(await slot.findByRole("region", { name: "Cadrage 2" })).getAllByRole("listitem");
    expect(cards[1]!.textContent).toBe("rocca-venturaAgentCadrer une idéeEn cadrageOuvrir le thread");
  });
});

describe("le Backlog", () => {
  const backlog = [
    { name: "À trier", workstreams: [workstream({ reference: "#1", title: "Un", detail: "Lot · 2 tickets" })] },
    {
      name: "À préciser",
      workstreams: [
        workstream({ reference: "#2", title: "Deux", action: { label: "Répondre", target: { kind: "github", url: "u2" } } }),
        workstream({ id: "proj_2/3", projectId: "proj_2", projectName: "charlouze-bb", reference: "#3", title: "Trois" }),
      ],
    },
  ];
  const regions = (slot: ReturnType<typeof render>) => slot.queryAllByRole("region").map((region) => region.getAttribute("aria-label"));

  it("range les chantiers par étape sur bureau, et mène de chacun à son action ou à GitHub", async () => {
    setWidth("desktop");
    const slot = render(() => view({ backlog }), "backlog");

    await slot.findByRole("region", { name: "À trier 1" });
    expect(regions(slot)).toEqual(["À trier 1", "À préciser 2"]);
    expect(slot.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "rocca-venturaUn#1 · Lot · 2 ticketsGitHub ↗",
      "rocca-venturaDeux#2Répondre ↗",
      "charlouze-bbTrois#3GitHub ↗",
    ]);
  });

  it("replie ses étapes sur téléphone, sauf la première", async () => {
    const slot = render(() => view({ backlog }), "backlog");

    expect(await slot.findByText("Un")).toBeTruthy();
    expect(slot.queryByText("Deux")).toBeNull();
    fireEvent.click(slot.getByRole("button", { name: /À préciser 2/ }));
    expect(slot.getByText("Deux")).toBeTruthy();
  });

  it("rouvre le filtre de l'adresse", async () => {
    const slot = render(() => view({ backlog }), "backlog", "?projet=proj_2");

    await slot.findByRole("region", { name: "À préciser 1" });
    expect(regions(slot)).toEqual(["À préciser 1"]);
    fireEvent.click(slot.getByRole("button", { name: "Filtrer · 1 sur 2" }));
    expect(slot.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
  });

  it.each<[string, string | undefined, string, string | undefined]>([
    ["retire un projet", undefined, "rocca-ventura", "projet=proj_2"],
    ["retire le dernier", "?projet=proj_2", "charlouze-bb", "projet="],
    ["les remet tous", "?projet=proj_2", "rocca-ventura", undefined],
    ["en remet un", "?projet=", "charlouze-bb", "projet=proj_2"],
  ])("écrit le filtre dans l'adresse, sans étape de plus au retour, quand l'humain %s", async (_, search, toggled, expected) => {
    const slot = render(() => view({ backlog }), "backlog", search);
    fireEvent.click(await slot.findByRole("button", { name: /Filtrer/ }));
    fireEvent.click(slot.getByRole("checkbox", { name: toggled }));

    expect(slot.navigateCalls).toEqual([{ method: "toPluginPanel", path: "chantiers", options: { subPath: "backlog", experimental_search: expected, replace: true } }]);
  });

  describe("la section « À trier »", () => {
    const triage = (facts: Partial<ProjectTriage> = {}): ProjectTriage => ({
      projectId: "proj_1",
      projectName: "rocca-ventura",
      tickets: [{ reference: "#1", url: "u1" }, { reference: "#4", url: "u4" }],
      working: false,
      usageLimitRetryAt: null,
      whoActs: "human",
      action: { label: "Trier les 2", target: { kind: "launch", request: { projectId: "proj_1", step: "triage" } } },
      ...facts,
    });
    const toTriage = (...projectTriages: ProjectTriage[]) => () =>
      view({ backlog: [{ name: "À trier", workstreams: projectTriages.flatMap(({ projectId, tickets }) => tickets.map(({ reference }) => workstream({ id: `${projectId}/${reference}`, projectId }))), projectTriages }] });
    const other = triage({ projectId: "proj_2", projectName: "charlouze-bb", tickets: [{ reference: "#7", url: "u7" }] });

    it("a une carte par projet, qui mène à ses tickets et les trie tous d'un appui", async () => {
      setWidth("desktop");
      const launchStep = vi.fn(async (): Promise<LaunchResult> => ({ kind: "launched", threadId: "thr_tri" }));
      const slot = render(toTriage(triage(), other), "backlog", undefined, launchStep);

      const section = within(await slot.findByRole("region", { name: "À trier 3" }));
      const cards = section.getAllByRole("listitem");
      expect(cards.map(({ textContent }) => textContent)).toEqual(["rocca-ventura2 tickets#1, #4Trier les 2", "charlouze-bb1 ticket#7Trier les 2"]);
      expect(links(cards[0]!)).toEqual([["#1", "u1"], ["#4", "u4"]]);

      fireEvent.click(section.getByRole("button", { name: "Trier les 2 rocca-ventura" }));
      await waitFor(() => expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_tri" }]));
      expect(launchStep.mock.calls).toEqual([[{ projectId: "proj_1", step: "triage" }]]);
    });

    it("dit que ce sont des tickets à trier sur téléphone", async () => {
      expect(await render(toTriage(triage()), "backlog").findByText("2 tickets à trier")).toBeTruthy();
    });

    it("suit le filtre par projet", async () => {
      const slot = render(toTriage(triage(), other), "backlog", "?projet=proj_2");

      const section = await slot.findByRole("region", { name: "À trier 1" });
      expect(within(section).getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual(["charlouze-bb1 ticket à trier#7Trier les 2"]);
    });

    it("montre un tri en cours et mène à son thread, même quand il n'a plus de ticket", async () => {
      const action = { label: "Ouvrir le thread", target: { kind: "thread" as const, threadId: "thr_tri", place: "conversation" as const } };
      const slot = render(toTriage(triage({ tickets: [], working: true, whoActs: "agent", action })), "backlog");

      const section = within(await slot.findByRole("region", { name: "À trier 0" }));
      expect(section.getByRole("listitem").textContent).toBe("rocca-venturaTri en coursPlus aucun ticket à trierOuvrir le thread");
      fireEvent.click(section.getByRole("button", { name: "Ouvrir le thread rocca-ventura" }));
      expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_tri" }]);
    });

    it("dit pourquoi le tri n'est pas lancé", async () => {
      const error = vi.spyOn(toast, "error").mockReturnValue("");
      const slot = render(toTriage(triage()), "backlog", undefined, async () => ({ kind: "refused", reason: "un tri travaille déjà sur ce projet" }));

      fireEvent.click(await slot.findByRole("button", { name: "Trier les 2 rocca-ventura" }));
      await waitFor(() => expect(error).toHaveBeenCalledWith("Le tri n'est pas lancé : un tri travaille déjà sur ce projet"));
    });
  });

  it("distingue un Backlog vide d'un filtre qui ne garde rien", async () => {
    await render(() => view(), "backlog").findByText("Le Backlog est vide.");
    cleanup();
    await render(() => view({ backlog }), "backlog", "?projet=").findByText("Aucun chantier dans les projets choisis.");
  });
});

it("dit quel projet ne se lit pas, pourquoi, et de quand date ce qu'elle en montre", async () => {
  const readAt = new Date(2026, 11, 31, 14, 32).getTime();
  const slot = render(() =>
    view({
      unreadable: [
        { id: "proj_1", name: "rocca-ventura", failure: "notConnected", readAt },
        { id: "proj_2", name: "charlouze-bb", failure: "quotaExhausted", readAt: null },
      ],
    }),
  );

  expect((await slot.findAllByRole("status")).map(({ textContent }) => textContent)).toEqual([
    "rocca-ventura ne se lit pas : gh n'est pas connecté sur la machine du projet. Dernière lecture le 31 décembre à 14:32.",
    "charlouze-bb ne se lit pas : le quota de GitHub est épuisé. Aucune lecture n'a encore réussi.",
  ]);
  expect(slot.getByText("Le boss de l'enjeu")).toBeTruthy();
});

it("redemande sa vue à son rythme tant qu'elle est affichée, et dès qu'elle l'est de nouveau", async () => {
  const slot = render(() => view());
  await waitFor(() => expect(slot.rpc).toHaveBeenCalledTimes(1));

  await act(() => vi.advanceTimersByTimeAsync(ASK_PERIOD_MS));
  expect(slot.rpc).toHaveBeenCalledTimes(2);

  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(() => vi.advanceTimersByTimeAsync(3 * ASK_PERIOD_MS));
  expect(slot.rpc).toHaveBeenCalledTimes(2);

  hidden.mockReturnValue(false);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(slot.rpc).toHaveBeenCalledTimes(3);

  slot.unmount();
  await vi.advanceTimersByTimeAsync(2 * ASK_PERIOD_MS);
  expect(slot.rpc).toHaveBeenCalledTimes(3);
});

it("garde ce qu'elle montrait quand le serveur ne répond plus, et le dit", async () => {
  let failing = false;
  const slot = render(() => {
    if (failing) throw new Error("bb redémarre");
    return view();
  });
  await slot.findByText("Le boss de l'enjeu");

  failing = true;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(slot.getByRole("alert").textContent).toBe("Le dashboard ne se met pas à jour : bb redémarre");
  expect(slot.getByText("Le boss de l'enjeu")).toBeTruthy();

  failing = false;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(slot.queryByRole("alert")).toBeNull();
});

describe("l'heure où bb relancera un thread qui attend une limite d'usage", () => {
  beforeEach(() => void vi.setSystemTime(new Date(2027, 0, 1, 12)));
  const usageLimitRetryAt = new Date(2027, 0, 1, 14, 5).getTime();
  const expected = "Limite d'usage atteinte · bb relance à 14 h 05";
  const usageLimited = workstream({ whoActs: "agent", stepName: "En reprise", detail: "Change spec", usageLimitRetryAt });

  it("se lit sur la carte du chantier, avant son détail, et disparaît quand bb le relance", async () => {
    let current = view({ withoutHuman: [usageLimited] });
    const slot = render(() => current, "en-cours");

    expect((await slot.findByRole("listitem")).textContent).toBe(`rocca-ventura#12En repriseLe boss de l'enjeu${expected}Change specGitHub ↗`);

    current = view({ withoutHuman: [{ ...usageLimited, usageLimitRetryAt: null }] });
    await act(() => slot.behavior.emitRealtime(DASHBOARD_CHANGED, {}));
    await waitFor(() => expect(slot.queryByText(expected)).toBeNull());
  });

  it("donne aussi le jour quand ce n'est pas aujourd'hui", async () => {
    const tomorrow = workstream({ usageLimitRetryAt: new Date(2027, 0, 2, 2, 5).getTime() });

    await render(() => view({ awaitingHuman: [tomorrow] })).findByText("Limite d'usage atteinte · bb relance le 2 janvier à 02 h 05");
  });

  it("se lit dans le Backlog, sur un chantier et sur le tri d'un projet", async () => {
    setWidth("desktop");
    const triage: ProjectTriage = { projectId: "proj_1", projectName: "rocca-ventura", tickets: [], working: true, usageLimitRetryAt, whoActs: "agent", action: null };
    const slot = render(() => view({ backlog: [{ name: "À trier", workstreams: [], projectTriages: [triage] }, { name: "À cadrer", workstreams: [usageLimited] }] }), "backlog");

    for (const row of await slot.findAllByRole("listitem")) expect(row.textContent).toContain(expected);
  });

  it("se lit sur la carte d'un thread sans chantier commencé", async () => {
    const thread: ThreadWithoutStartedWorkstream = { threadId: "thr_7", projectName: "rocca-ventura", title: "Une idée", whoActs: "agent", detail: null, usageLimitRetryAt, stepName: "En cadrage", action: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_7", place: "conversation" } } };
    const slot = render(() => view({ withoutHuman: [thread] }), "en-cours");

    expect((await slot.findByRole("listitem")).textContent).toBe(`rocca-venturaEn cadrageUne idée${expected}Ouvrir le thread`);
  });

  it("se lit sur la page du chantier, sur sa carte et à la ligne du thread", async () => {
    const thread = { id: "thr_1", title: "Reprise", state: "working" as const, usageLimitRetryAt, lastActiveAt: 1, place: "conversation" as const };
    const page: WorkstreamPage = { workstream: usageLimited, kindName: "Change spec", tickets: [], closedSubTicketsPending: false, closedSubTicketsFailure: null, lastAgentMessage: null, threads: [thread], links: [] };
    const slot = render(() => view(), "proj_1/12", undefined, undefined, () => ({ kind: "read", page }));

    expect((await slot.findByRole("region", { name: "Le boss de l'enjeu" })).textContent).toContain(expected);
    expect(within(slot.getByRole("region", { name: "Threads" })).getByRole("listitem").textContent).toBe(`Reprise${expected}Ouvrir`);
  });
});

describe("un échec", () => {
  const message = "« L'éditeur Unity ne répond pas. »";
  const brokenOff = workstream({ stepName: "En développement", brokenOff: "Développement", detail: message });

  it("se lit sur téléphone à la place de l'étape, avec la fin du dernier message de l'agent", async () => {
    const slot = render(() => view({ awaitingHuman: [brokenOff] }));

    expect((await slot.findByRole("listitem")).textContent).toBe(`rocca-ventura#12Échec · développementLe boss de l'enjeu${message}GitHub ↗`);
  });

  it("se lit sur bureau à la place de qui doit agir, dans la colonne de son étape", async () => {
    setWidth("desktop");
    const slot = render(() => view({ kanban: [{ name: "Développement", cards: [brokenOff] }] }));

    expect((await slot.findByRole("listitem")).textContent).toBe(`rocca-ventura#12ÉchecLe boss de l'enjeu${message}GitHub ↗`);
  });

  it("se lit sur la page du chantier", async () => {
    const page: WorkstreamPage = { workstream: brokenOff, kindName: "Lot", tickets: [], closedSubTicketsPending: false, closedSubTicketsFailure: null, lastAgentMessage: null, threads: [], links: [] };
    const slot = render(() => view(), "proj_1/12", undefined, undefined, () => ({ kind: "read", page }));

    expect((await slot.findByRole("region", { name: "Le boss de l'enjeu" })).textContent).toBe(`LotÉchec · développementLe boss de l'enjeu${message}GitHub ↗`);
  });
});

describe("lancer une étape", () => {
  const request = { projectId: "proj_1", workstreamId: "proj_1/12", step: "framing" as const };
  const toFrame = () => view({ awaitingHuman: [workstream({ stepName: "À cadrer", action: { label: "Cadrer", target: { kind: "launch", request } } })] });

  it("demande l'étape du chantier, montre que le lancement est en cours, puis ouvre le thread", async () => {
    let answer!: (result: LaunchResult) => void;
    const launchStep = vi.fn(() => new Promise<LaunchResult>((resolve) => (answer = resolve)));
    const slot = render(toFrame, "", undefined, launchStep);

    fireEvent.click(await slot.findByRole("button", { name: "Cadrer #12" }));

    const launching = await slot.findByRole("button", { name: "Lancement… #12" });
    expect(launching.hasAttribute("disabled")).toBe(true);
    fireEvent.click(launching);
    expect(launchStep.mock.calls).toEqual([[request]]);
    expect(slot.navigateCalls).toEqual([]);

    await act(async () => answer({ kind: "launched", threadId: "thr_neuf" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_neuf" }]);
  });

  it("met en file, le dit, et reste sur le dashboard", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("");
    const launchStep = vi.fn(async (): Promise<LaunchResult> => ({ kind: "queued" }));
    const action = { label: "Mettre en file", target: { kind: "launch" as const, request } };
    const slot = render(() => view({ backlog: [{ name: "Prêts à développer", workstreams: [workstream({ detail: "Développement de #2 en cours sur le projet", action })] }] }), "backlog", undefined, launchStep);

    fireEvent.click(await slot.findByRole("button", { name: "Mettre en file #12" }));

    await waitFor(() => expect(success).toHaveBeenCalledWith("#12 est en file"));
    expect(launchStep.mock.calls).toEqual([[request]]);
    expect(slot.navigateCalls).toEqual([]);
  });

  it("propose de relancer à côté d'ouvrir le thread arrêté, et mène au nouveau thread", async () => {
    const launchStep = vi.fn(async (): Promise<LaunchResult> => ({ kind: "launched", threadId: "thr_neuf" }));
    const stopped = workstream({
      action: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_1", place: "conversation" } },
      secondAction: { label: "Relancer", target: { kind: "launch", request } },
    });
    const slot = render(() => view({ awaitingHuman: [stopped] }), "", undefined, launchStep);

    expect(within(await slot.findByRole("listitem")).getAllByRole("button", { name: /#12/ }).map(({ textContent }) => textContent)).toEqual(["Ouvrir le thread", "Relancer"]);
    // Trois boutons ne tiennent pas dans une colonne.
    expect(slot.queryByRole("link", { name: "GitHub ↗ #12" })).toBeNull();
    fireEvent.click(slot.getByRole("button", { name: "Relancer #12" }));

    await waitFor(() => expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_neuf" }]));
    expect(launchStep.mock.calls).toEqual([[request]]);
  });

  it("met la commande suivante devant l'ouverture du thread arrêté, et mène à l'un comme à l'autre", async () => {
    const launchStep = vi.fn(async (): Promise<LaunchResult> => ({ kind: "launched", threadId: "thr_neuf" }));
    const stopped = workstream({
      action: { label: "Découper", target: { kind: "launch", request } },
      secondAction: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_1", place: "conversation" } },
    });
    const slot = render(() => view({ awaitingHuman: [stopped] }), "", undefined, launchStep);

    expect(within(await slot.findByRole("listitem")).getAllByRole("button", { name: /#12/ }).map(({ textContent }) => textContent)).toEqual(["Découper", "Ouvrir le thread"]);
    fireEvent.click(slot.getByRole("button", { name: "Ouvrir le thread #12" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_1" }]);
    expect(launchStep).not.toHaveBeenCalled();

    fireEvent.click(slot.getByRole("button", { name: "Découper #12" }));
    await waitFor(() => expect(slot.navigateCalls.at(-1)).toEqual({ method: "toThread", threadId: "thr_neuf" }));
    expect(launchStep.mock.calls).toEqual([[request]]);
  });

  it.each<[string, () => Promise<LaunchResult>, string]>([
    ["refuse", async () => ({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" }), "#12 n'est pas lancé : un thread s'occupe déjà de cette étape"],
    ["ne répond pas", () => Promise.reject(new Error("bb redémarre")), "#12 n'est pas lancé : bb redémarre"],
  ])("dit pourquoi, reste sur la page et rend l'action quand le serveur %s", async (_, launchStep, message) => {
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    const slot = render(toFrame, "", undefined, launchStep);

    fireEvent.click(await slot.findByRole("button", { name: "Cadrer #12" }));

    await waitFor(() => expect(error).toHaveBeenCalledWith(message));
    expect((await slot.findByRole("button", { name: "Cadrer #12" })).hasAttribute("disabled")).toBe(false);
    expect(slot.navigateCalls).toEqual([]);
  });
});

describe("la file", () => {
  const queued = (number: number, rank: number, reason: string | null = null) => {
    const action = { label: "Retirer", target: { kind: "withdraw" as const, withdrawal: { projectId: "proj_1", workstreamId: `proj_1/${number}` } } };
    return workstream({ id: `proj_1/${number}`, reference: `#${number}`, title: `Chantier ${number}`, whoActs: "waiting", queued: { rank, reason, action }, action });
  };
  const launchQueues = [{ projectId: "proj_1", projectName: "rocca-ventura", workstreams: [queued(538, 1, "il est bloqué par #3"), queued(310, 2)] }];
  const rowsOf = (section: HTMLElement) => within(section).getAllByRole("listitem").map(({ textContent }) => textContent);

  it("se lit sur bureau sous les développements : le rang, et pourquoi un chantier ne part pas", async () => {
    setWidth("desktop");
    const slot = render(() => view({ launchQueues, kanban: [{ name: "Prêt", cards: [] }, { name: "Développement", cards: [workstream()], withLaunchQueues: true }] }));

    const column = await slot.findByRole("region", { name: "Développement 1" });
    expect(rowsOf(within(column).getByRole("region", { name: "En file 2" }))).toEqual(["1Chantier 538#538 · il est bloqué par #3Retirer", "2Chantier 310#310Retirer"]);
    expect(slot.getAllByRole("region", { name: /En file/ })).toHaveLength(1);

    fireEvent.click(slot.getByRole("button", { name: "Chantier 310" }));
    expect(slot.navigateCalls).toMatchObject([{ method: "toPluginPanel" }]);
  });

  it("se compte dans le bandeau du téléphone, et se lit dans « En cours », même seule", async () => {
    const home = render(() => view({ onlyInQueueCount: 2, withoutHuman: [workstream({ id: "proj_1/1", whoActs: "agent" })] }));
    expect((await home.findByRole("button", { name: "Voir les chantiers en cours" })).parentElement!.textContent).toBe("L'agent travaille sur 1 chantier2 autres en fileVoir");
    cleanup();

    const awaiting = render(() => view({ onlyInQueueCount: 1 }));
    expect((await awaiting.findByRole("button", { name: "Voir les chantiers en cours" })).parentElement!.textContent).toBe("1 chantier en fileVoir");
    cleanup();

    const underway = render(() => view({ launchQueues }), "en-cours");
    expect(rowsOf(await underway.findByRole("region", { name: "En file 2" }))).toHaveLength(2);
    expect(underway.queryByText(/Aucun chantier n'avance/)).toBeNull();
  });

  it("laisse retirer un chantier, et dit pourquoi si le serveur ne répond pas", async () => {
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    const withdrawLaunch = vi.fn<(request: unknown) => Promise<null>>(async () => null);
    const slot = render(() => view({ launchQueues }), "en-cours", undefined, undefined, undefined, withdrawLaunch);

    fireEvent.click(await slot.findByRole("button", { name: "Retirer #310" }));
    await waitFor(() => expect(withdrawLaunch.mock.calls).toEqual([[{ projectId: "proj_1", workstreamId: "proj_1/310" }]]));
    expect(error).not.toHaveBeenCalled();

    withdrawLaunch.mockRejectedValueOnce(new Error("bb redémarre"));
    fireEvent.click(slot.getByRole("button", { name: "Retirer #538" }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("#538 n'est pas retiré de la file : bb redémarre"));
  });

  it("se dit aussi au Backlog, avec le rang, la raison et de quoi en sortir", async () => {
    const slot = render(() => view({ backlog: [{ name: "Prêts à développer", workstreams: [queued(310, 2, "bb a refusé de créer le thread (machine éteinte)")] }] }), "backlog");

    await slot.findByText("En file au rang 2 · bb a refusé de créer le thread (machine éteinte)");
    expect(slot.getByRole("button", { name: "Retirer #310" })).toBeTruthy();
  });

  it("ne répète pas sur une carte le ticket qui la bloque", async () => {
    const slot = render(() => view({ awaitingHuman: [{ ...queued(538, 1, "il est bloqué par #3"), blockedBy: [{ reference: "#3", url: "u3" }] }] }));

    await slot.findByText("En file au rang 1");
    expect(slot.queryByText(/il est bloqué/)).toBeNull();
  });
});

describe("la page d'un chantier", () => {
  const ticket = (number: number, state: WorkstreamPage["tickets"][number]["state"] = "open", detail: string | null = null) => ({ reference: `#${number}`, url: `u${number}`, title: `Ticket ${number}`, state, detail });
  const page = (facts: Partial<WorkstreamPage> = {}): WorkstreamPageReading => ({
    kind: "read",
    page: {
      workstream: workstream({ stepName: "En développement" }),
      kindName: "Change spec",
      lastAgentMessage: null,
      tickets: [],
      closedSubTicketsPending: false,
      closedSubTicketsFailure: null,
      threads: [],
      links: [{ name: "La change spec", detail: "#12", label: "Lire", url: "u12" }],
      ...facts,
    },
  });
  const renderPage = (reading: () => WorkstreamPageReading, search?: string, dashboard = view()) => {
    const getWorkstreamPage = vi.fn(reading);
    return { ...render(() => dashboard, "proj_1/12", search, undefined, getWorkstreamPage), getWorkstreamPage };
  };
  const rows = (region: HTMLElement) => within(region).getAllByRole("listitem").map(({ textContent }) => textContent);
  const backlog = [{ name: "À cadrer", workstreams: [workstream(), workstream({ id: "proj_2/3", projectId: "proj_2", title: "Trois" })] }];

  it("se lit : étape, action, tickets, threads et liens vers GitHub", async () => {
    const now = Date.now();
    const slot = renderPage(() =>
      page({
        workstream: workstream({ stepName: "En développement", detail: "Le thread s'est arrêté", action: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_1", place: "conversation" } } }),
        tickets: [ticket(401, "awaitingAnswer", "il manque ta réponse"), ticket(400, "inPullRequest", "dans la pull request"), ticket(402, "open", "après #400"), ticket(403), ticket(404, "closed", "fermé")],
        threads: [
          { id: "thr_1", title: "Développement", state: "stopped", usageLimitRetryAt: null, lastActiveAt: now - 2 * 3_600_000, place: "conversation" },
          { id: "thr_2", title: "Revue", state: "awaitingHuman", usageLimitRetryAt: null, lastActiveAt: now - 20 * 60_000, place: "guidedReview" },
          { id: "thr_3", title: "Grilling", state: "archived", usageLimitRetryAt: null, lastActiveAt: 1, place: "conversation" },
        ],
      }),
    );

    expect((await slot.findByRole("region", { name: "Le boss de l'enjeu" })).textContent).toBe("Change specEn développementLe boss de l'enjeuLe thread s'est arrêtéOuvrir le threadGitHub ↗");
    expect(slot.getWorkstreamPage).toHaveBeenCalledWith({ projectId: "proj_1", number: 12 });

    const tickets = slot.getByRole("region", { name: "Tickets" });
    expect(within(tickets).getByRole("heading", { name: "Tickets 1 sur 5" })).toBeTruthy();
    expect(rows(tickets)).toEqual(["○Ticket 401#401 · il manque ta réponseRépondre ↗", "●Ticket 400#400 · dans la pull request", "○Ticket 402#402 · après #400"]);
    expect(links(tickets).slice(0, 2)).toEqual([["Ticket 401", "u401"], ["Répondre ↗", "u401"]]);
    fireEvent.click(within(tickets).getByRole("button", { name: "Voir les 2 autres" }));
    expect(rows(tickets).slice(3)).toEqual(["○Ticket 403#403", "✓Ticket 404#404 · fermé"]);

    const threads = slot.getByRole("region", { name: "Threads" });
    expect(rows(threads)).toEqual(["DéveloppementArrêté depuis 2 hOuvrir", "RevueT'attend depuis 20 minOuvrir"]);
    fireEvent.click(within(threads).getByRole("button", { name: "1 thread archivé" }));
    expect(rows(threads)[2]).toBe("GrillingArchivéOuvrir");
    fireEvent.click(within(threads).getByRole("button", { name: "Ouvrir Grilling" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_3" }]);

    expect(links(slot.getByRole("region", { name: "Sur GitHub" }))).toEqual([["Lire ↗", "u12"]]);
  });

  describe("le dernier message de l'agent", () => {
    // Le nombre de lignes du message, que jsdom ne sait pas mesurer, et la place qu'il a, replié.
    const measure = (lineCount: number) => {
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(lineCount);
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(Math.min(lineCount, 10));
      vi.stubGlobal("ResizeObserver", class { constructor(private onResize: () => void) {} observe() { this.onResize(); } unobserve() {} disconnect() {} });
      Element.prototype.scrollIntoView = () => {};
    };

    it("se lit en entier quand il est court, avant les tickets", async () => {
      measure(10);
      const slot = renderPage(() => page({ lastAgentMessage: "Découpée en 5 tickets", tickets: [ticket(1)] }));

      const section = await slot.findByRole("region", { name: "Dernier message" });
      expect(within(section).getByText("Découpée en 5 tickets")).toBeTruthy();
      expect(within(section).queryByRole("button")).toBeNull();
      expect(slot.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(["Le boss de l'enjeu", "Dernier message", "Tickets", "Sur GitHub"]);
    });

    it("se replie quand il est long, se déplie et se replie à la demande", async () => {
      measure(11);
      const slot = renderPage(() => page({ lastAgentMessage: "Un long compte rendu" }));

      const fold = await slot.findByRole("button", { name: "Lire la suite" });
      expect(fold.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(fold);
      fireEvent.click(slot.getByRole("button", { name: "Réduire", expanded: true }));
      expect(slot.getByRole("button", { name: "Lire la suite", expanded: false })).toBeTruthy();
    });

    it("n'a pas de section sans thread arrêté", async () => {
      const slot = renderPage(() => page());

      await slot.findByRole("region", { name: "Sur GitHub" });
      expect(slot.queryByRole("region", { name: "Dernier message" })).toBeNull();
    });
  });

  it("se lit pour un chantier fini, sans action à lancer", async () => {
    const slot = renderPage(() => page({ workstream: workstream({ whoActs: "waiting", stepName: "Fini" }), lastAgentMessage: "Il reste à relire la doc" }));

    expect((await slot.findByRole("region", { name: "Le boss de l'enjeu" })).textContent).toBe("Change specFiniLe boss de l'enjeuGitHub ↗");
    expect(within(slot.getByRole("region", { name: "Dernier message" })).getByText("Il reste à relire la doc")).toBeTruthy();
  });

  it("montre tous les tickets où il manque une réponse, et n'en replie pas un seul", async () => {
    const awaiting = [1, 2, 3, 4].map((number) => ticket(number, "awaitingAnswer"));
    const slot = renderPage(() => page({ tickets: [...awaiting, ticket(5)] }));

    expect(rows(await slot.findByRole("region", { name: "Tickets" }))).toHaveLength(5);
    expect(slot.queryByRole("button", { name: /Voir les/ })).toBeNull();
  });

  it("dit que les tickets fermés ne se lisent pas, sans vider le reste", async () => {
    const slot = renderPage(() => page({ tickets: [ticket(1)], closedSubTicketsFailure: "noAnswer" }));

    expect((await slot.findByRole("status")).textContent).toBe("Les tickets fermés ne se lisent pas : GitHub ne répond pas.");
    expect(slot.getByRole("heading", { name: "Tickets 1 ouvert" })).toBeTruthy();
    expect(slot.getByText("Ticket 1")).toBeTruthy();
  });

  it("garde ce qu'elle montrait quand le serveur ne répond plus, et le dit", async () => {
    let failing = false;
    const slot = renderPage(() => {
      if (failing) throw new Error("bb redémarre");
      return page();
    });
    await slot.findByText("Change spec");

    failing = true;
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(slot.getByRole("alert").textContent).toBe("Ce chantier ne se met pas à jour : bb redémarre");
    expect(slot.getByText("Change spec")).toBeTruthy();
  });

  it.each<[string, WorkstreamPageReading, string]>([
    ["n'est plus au dashboard", { kind: "gone" }, "Ce chantier n'est plus au dashboard."],
    ["se lit encore", { kind: "unread", failure: null }, "Lecture du chantier…"],
    ["n'a jamais pu être lu", { kind: "unread", failure: "notConnected" }, "Ce chantier n'a pas pu être lu : gh n'est pas connecté sur la machine du projet."],
  ])("dit qu'un chantier %s", async (_, reading, message) => {
    await renderPage(() => reading).findByText(message);
  });

  it.each(["phone", "desktop"] as const)("s'ouvre depuis une carte de l'accueil et du Backlog, dont elle garde le filtre (%s)", async (device) => {
    setWidth(device);
    const home = render(() => view({ kanban: [{ name: "Cadrage", cards: [workstream()] }] }));
    fireEvent.click(await home.findByRole("button", { name: "Le boss de l'enjeu" }));
    expect(home.navigateCalls).toMatchObject([{ options: { subPath: "proj_1/12", experimental_search: undefined, replace: false } }]);
    cleanup();

    const slot = render(() => view({ backlog }), "backlog", "?projet=proj_1");
    fireEvent.click(await slot.findByRole("button", { name: "Le boss de l'enjeu" }));
    expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "proj_1/12", experimental_search: "projet=proj_1&vue=backlog", replace: false } }]);
  });

  it("prend tout l'écran sur téléphone, et ramène au Backlog avec son filtre", async () => {
    const slot = renderPage(() => page(), "?projet=proj_1&vue=backlog", view({ backlog }));

    const back = await slot.findByRole("button", { name: "#12, revenir en arrière" });
    await waitFor(() => expect(back.textContent).toBe("‹rocca-ventura#12"));
    expect(slot.queryByRole("region", { name: /À cadrer/ })).toBeNull();
    fireEvent.click(back);
    expect(slot.navigateCalls).toMatchObject([{ options: { subPath: "backlog", experimental_search: "projet=proj_1" } }]);
  });

  it("s'ouvre sur bureau à côté du Backlog filtré, où sa carte se détache, et se ferme sans perdre le filtre", async () => {
    setWidth("desktop");
    const slot = renderPage(() => page(), "?projet=proj_1&vue=backlog", view({ backlog }));

    await slot.findByRole("complementary", { name: "Chantier #12" });
    const cards = await slot.findByRole("region", { name: "À cadrer 1" });
    expect(within(cards).getByRole("button", { name: "Le boss de l'enjeu" }).getAttribute("aria-current")).toBe("true");
    expect(slot.getByRole("button", { name: "Backlog, revenir à l'accueil" })).toBeTruthy();

    fireEvent.click(slot.getByRole("button", { name: "Filtrer · 1 sur 2" }));
    fireEvent.click(slot.getByRole("checkbox", { name: "charlouze-bb" }));
    fireEvent.click(slot.getByRole("button", { name: "Fermer le chantier" }));
    expect(slot.navigateCalls).toMatchObject([
      { options: { subPath: "proj_1/12", experimental_search: "vue=backlog", replace: true } },
      { options: { subPath: "backlog", experimental_search: "projet=proj_1", replace: false } },
    ]);
  });
});
