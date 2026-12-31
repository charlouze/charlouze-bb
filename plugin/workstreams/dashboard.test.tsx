// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DASHBOARD_CHANGED } from "./channel";
import type { DashboardView, Workstream } from "./reader";
import type { LaunchResult } from "./rpc-contract";

const app = await loadPluginApp(() => import("../app"));
const panel = app.navPanels[0]!;

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const workstream = (facts: Partial<Workstream> = {}): Workstream => ({
  id: "proj_1/12",
  projectName: "rocca-ventura",
  reference: "#12",
  title: "Le boss de l'enjeu",
  whoActs: "human",
  detail: null,
  action: null,
  stepName: "Prêt à développer",
  url: "https://github.com/moi/rocca/issues/12",
  blockedBy: [],
  awaitingAnswer: [],
  ...facts,
});
const view = (facts: Partial<DashboardView> = {}): DashboardView => ({ steps: [{ name: "Développement", workstreams: [workstream()] }], unreadable: [], firstReadingPending: false, ...facts });

/** La page, et le nombre de fois où elle a demandé sa vue. */
function render(getDashboard: () => DashboardView, launchStep: (request: unknown) => Promise<LaunchResult> = async () => ({ kind: "refused", reason: "" })) {
  const rpc = vi.fn(getDashboard);
  const slot = renderSlot(panel, { subPath: "" }, { rpc: { getDashboard: rpc, launchStep } as never });
  return { ...slot, rpc };
}
const links = (element: HTMLElement) => within(element).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

it("s'ouvre par « Chantiers » dans la navigation de bb", () => {
  expect(panel).toMatchObject({ title: "Chantiers", path: "chantiers" });
});

it("range les chantiers par étape, et mène de chaque carte à GitHub", async () => {
  const slot = render(() =>
    view({
      steps: [
        { name: "Revue", workstreams: [workstream({ id: "proj_2/9", projectName: "charlouze-bb", reference: "PR #9", title: "Prévenir", stepName: "À relire", url: "https://github.com/moi/bb/pull/9" })] },
        { name: "Développement", workstreams: [workstream({ detail: "Lot · 7 tickets" }), workstream({ id: "proj_1/13" })] },
      ],
    }),
  );

  const review = await slot.findByRole("region", { name: "Revue 1" });
  expect(within(review).getByRole("listitem").textContent).toBe("charlouze-bbPR #9À toiPrévenirÀ relireGitHub ↗");
  expect(links(review)).toEqual([["GitHub ↗", "https://github.com/moi/bb/pull/9"]]);
  const development = slot.getByRole("region", { name: "Développement 2" });
  expect(within(development).getAllByRole("listitem")).toHaveLength(2);
  expect(within(development).getByText("Prêt à développer · Lot · 7 tickets")).toBeTruthy();
});

it("dit le ticket qui bloque un chantier, et les sous-tickets où il manque une réponse", async () => {
  const slot = render(() =>
    view({
      steps: [
        {
          name: "Développement",
          workstreams: [workstream({ blockedBy: [{ reference: "#3", url: "u3" }], awaitingAnswer: [{ reference: "#4", url: "u4" }, { reference: "#5", url: "u5" }] })],
        },
      ],
    }),
  );

  const card = await slot.findByRole("listitem");
  expect(card.textContent).toContain("Bloqué par #3");
  expect(card.textContent).toContain("Il manque ta réponse sur #4, #5");
  expect(links(card).slice(0, 3)).toEqual([["#3", "u3"], ["#4", "u4"], ["#5", "u5"]]);
});

it("dit qui doit agir et pourquoi, et mène au thread ou à GitHub", async () => {
  const slot = render(() =>
    view({
      steps: [
        {
          name: "Cadrage",
          workstreams: [
            workstream({ stepName: "En cadrage", detail: "Une série de 3 questions t'attend", action: { label: "Répondre", target: { kind: "thread", threadId: "thr_1", place: "currentSeries" } } }),
            workstream({ id: "proj_1/13", reference: "#13", stepName: "À fusionner", action: { label: "Voir la CI", target: { kind: "github", url: "u13" } } }),
            workstream({ id: "proj_1/14", whoActs: "agent" }),
            workstream({ id: "proj_1/15", whoActs: "waiting" }),
          ],
        },
      ],
    }),
  );

  const [first, second, third, fourth] = await slot.findAllByRole("listitem");
  expect(first!.textContent).toContain("À toi");
  expect(within(first!).getByText("En cadrage · Une série de 3 questions t'attend")).toBeTruthy();
  expect(third!.textContent).toContain("Agent");
  expect(fourth!.textContent).toContain("Attente");
  expect(links(second!)[0]).toEqual(["Voir la CI", "u13"]);

  fireEvent.click(within(first!).getByRole("button", { name: "Répondre #12" }));
  expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_1" }]);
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

it("dit ce qu'elle lit encore, puis qu'il n'y a rien", async () => {
  let current = view({ steps: [], firstReadingPending: true });
  const slot = render(() => current);
  await slot.findByText("Lecture de GitHub…");
  expect(slot.queryByText(/Aucun chantier/)).toBeNull();

  current = view({ steps: [] });
  await act(() => slot.behavior.emitRealtime(DASHBOARD_CHANGED, {}));

  await slot.findByText("Aucun chantier dans les projets qui suivent le framework.");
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
  const toFrame = () => view({ steps: [{ name: "Cadrage", workstreams: [workstream({ stepName: "À cadrer", action: { label: "Cadrer", target: { kind: "launch", request } } })] }] });

  it("demande l'étape du chantier, montre que le lancement est en cours, puis ouvre le thread", async () => {
    let answer!: (result: LaunchResult) => void;
    const launchStep = vi.fn(() => new Promise<LaunchResult>((resolve) => (answer = resolve)));
    const slot = render(toFrame, launchStep);

    fireEvent.click(await slot.findByRole("button", { name: "Cadrer #12" }));

    const launching = await slot.findByRole("button", { name: "Lancement… #12" });
    expect(launching.hasAttribute("disabled")).toBe(true);
    fireEvent.click(launching);
    expect(launchStep.mock.calls).toEqual([[request]]);
    expect(slot.navigateCalls).toEqual([]);

    await act(async () => answer({ kind: "launched", threadId: "thr_neuf" }));
    expect(slot.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_neuf" }]);
  });

  it.each<[string, () => Promise<LaunchResult>, string]>([
    ["refuse", async () => ({ kind: "refused", reason: "un thread s'occupe déjà de cette étape" }), "#12 n'est pas lancé : un thread s'occupe déjà de cette étape"],
    ["ne répond pas", () => Promise.reject(new Error("bb redémarre")), "#12 n'est pas lancé : bb redémarre"],
  ])("dit pourquoi, reste sur la page et rend l'action quand le serveur %s", async (_, launchStep, message) => {
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    const slot = render(toFrame, launchStep);

    fireEvent.click(await slot.findByRole("button", { name: "Cadrer #12" }));

    await waitFor(() => expect(error).toHaveBeenCalledWith(message));
    expect((await slot.findByRole("button", { name: "Cadrer #12" })).hasAttribute("disabled")).toBe(false);
    expect(slot.navigateCalls).toEqual([]);
  });
});
