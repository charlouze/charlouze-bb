// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NARROW_WINDOW_QUERY } from "../lib/narrow-window";
import { DASHBOARD_CHANGED } from "./channel";
import type { DashboardView, ProjectTriage, Workstream } from "./reader";
import type { LaunchResult } from "./rpc-contract";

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
  detail: null,
  action: null,
  relaunch: null,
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
  backlog: [],
  projects: [{ id: "proj_1", name: "rocca-ventura" }, { id: "proj_2", name: "charlouze-bb" }],
  unreadable: [],
  firstReadingPending: false,
  ...facts,
});

/** La page et sa barre de titre, à cette adresse, et le nombre de fois où elle a demandé sa vue. */
function render(getDashboard: () => DashboardView, subPath = "", search?: string, launchStep: (request: unknown) => Promise<LaunchResult> = async () => ({ kind: "refused", reason: "" })) {
  const rpc = vi.fn(getDashboard);
  const { component: Page, headerContent: Buttons, experimental_headerTitle: Title } = panel as Required<typeof panel>;
  const component = (address: { subPath: string }) => (
    <>
      <Title {...address} />
      <Buttons {...address} />
      <Page {...address} />
    </>
  );
  const slot = renderSlot({ component }, { subPath, experimental_search: search }, { rpc: { getDashboard: rpc, launchStep } as never });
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
        kanban: [{ name: "Fusion", workstreams: [] }],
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

it("montre sur bureau un kanban, colonnes vides comprises, où l'étiquette dit qui doit agir", async () => {
  setWidth("desktop");
  const slot = render(() =>
    view({
      withoutHuman: [workstream()],
      kanban: [
        { name: "Cadrage", workstreams: [workstream(), workstream({ id: "proj_1/13", whoActs: "agent" }), workstream({ id: "proj_1/14", whoActs: "waiting" })] },
        { name: "Prêt", workstreams: [] },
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
      whoActs: "human",
      action: { label: "Trier les 2", target: { kind: "launch", request: { projectId: "proj_1", step: "triage" }, inactive: false } },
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

it("redemande sa vue chaque minute tant qu'elle est affichée, et dès qu'elle l'est de nouveau", async () => {
  const slot = render(() => view());
  await waitFor(() => expect(slot.rpc).toHaveBeenCalledTimes(1));

  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(slot.rpc).toHaveBeenCalledTimes(2);

  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(() => vi.advanceTimersByTimeAsync(180_000));
  expect(slot.rpc).toHaveBeenCalledTimes(2);

  hidden.mockReturnValue(false);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(slot.rpc).toHaveBeenCalledTimes(3);

  slot.unmount();
  await vi.advanceTimersByTimeAsync(120_000);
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

describe("lancer une étape", () => {
  const request = { projectId: "proj_1", workstreamId: "proj_1/12", step: "framing" as const };
  const toFrame = () => view({ awaitingHuman: [workstream({ stepName: "À cadrer", action: { label: "Cadrer", target: { kind: "launch", request, inactive: false } } })] });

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

  it("montre une action inactive, sans rien demander au serveur, quand un autre développement l'empêche", async () => {
    const launchStep = vi.fn();
    const action = { label: "Développer", target: { kind: "launch" as const, request, inactive: true } };
    const slot = render(() => view({ backlog: [{ name: "Prêts à développer", workstreams: [workstream({ whoActs: "waiting", detail: "Développement de #2 en cours sur le projet", action })] }] }), "backlog", undefined, launchStep);

    const button = await slot.findByRole("button", { name: "Développer #12" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(launchStep).not.toHaveBeenCalled();
    expect(slot.getByText("#12 · Développement de #2 en cours sur le projet")).toBeTruthy();
  });

  it("propose de relancer à côté d'ouvrir le thread arrêté, et mène au nouveau thread", async () => {
    const launchStep = vi.fn(async (): Promise<LaunchResult> => ({ kind: "launched", threadId: "thr_neuf" }));
    const stopped = workstream({
      action: { label: "Ouvrir le thread", target: { kind: "thread", threadId: "thr_1", place: "conversation" } },
      relaunch: { label: "Relancer", target: { kind: "launch", request, inactive: false } },
    });
    const slot = render(() => view({ awaitingHuman: [stopped] }), "", undefined, launchStep);

    expect(within(await slot.findByRole("listitem")).getAllByRole("button").map(({ textContent }) => textContent)).toEqual(["Ouvrir le thread", "Relancer"]);
    // Trois boutons ne tiennent pas dans une colonne.
    expect(slot.queryByRole("link", { name: "GitHub ↗ #12" })).toBeNull();
    fireEvent.click(slot.getByRole("button", { name: "Relancer #12" }));

    await waitFor(() => expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_neuf" }]));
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
