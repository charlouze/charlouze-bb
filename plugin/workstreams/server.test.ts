import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import plugin from "../server";
import { DASHBOARD_CHANGED } from "./channel";
import type { DashboardView, ProjectReading } from "./reader";

let now: number;
beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

const project = (id: string, gitRemoteUrl: string | null, sources = [{ hostId: "h1", path: `/${id}`, isDefault: true }]) => ({ id, name: `projet ${id}`, kind: "standard", gitRemoteUrl, sources });
const read = (title: string): ProjectReading => ({
  kind: "read",
  tickets: [{ number: 1, title, url: "u", kind: null, labelStep: "triage", setAside: false, parent: null, subTicketCount: 0, blockers: [], lastCommentByHuman: false }],
  pullRequests: [],
});

/** Un plugin chargé sur un hôte factice, où GitHub répond `readings`, par nom de dépôt, et où chaque lecture se note. */
async function load(projects: object[], readings: Record<string, () => ProjectReading | Promise<ProjectReading>>) {
  const calls: string[] = [];
  const { bb, harness } = createFakePluginHost({
    experimental_callHostRpc: ({ method, input, hostId }) => {
      const { owner, name } = input as { owner: string; name: string };
      calls.push(`${method} ${owner}/${name} sur ${hostId}`);
      return readings[name]!();
    },
    sdk: { projects: { list: async () => projects as never } },
  });
  await plugin(bb);
  const getDashboard = async () => (await harness.callRpc("getDashboard", {})) as DashboardView;
  const signals = () => harness.realtimeSignals.filter(({ channel }) => channel === DASHBOARD_CHANGED).length;
  /** La vue une fois finies les lectures que sa demande lance. */
  const settled = async (readingCount = 1) => {
    const before = signals();
    await getDashboard();
    await vi.waitFor(() => expect(signals()).toBe(before + readingCount));
    return getDashboard();
  };
  return { calls, getDashboard, settled, signals };
}
const titles = (view: DashboardView) => view.steps.flatMap(({ workstreams }) => workstreams.map(({ title }) => title));
const later = (seconds: number) => (now += seconds * 1000);

it("lit chaque projet de GitHub sur sa machine, et laisse les autres projets", async () => {
  const { calls, settled } = await load(
    [
      project("a", "https://github.com/moi/un.git"),
      project("b", "git@github.com:moi/deux.js.git", [
        { hostId: "h1", path: "/b", isDefault: false },
        { hostId: "h2", path: "/b", isDefault: true },
      ]),
      project("c", "ssh://git@github.com/moi/trois"),
      project("d", "https://gitlab.com/moi/quatre.git"),
      project("e", null),
      project("f", "https://github.com/moi/six", []),
      project("g", "https://evil.test/github.com/moi/sept"),
    ],
    { un: () => read("Un"), "deux.js": () => read("Deux"), trois: () => ({ kind: "withoutFramework" }) },
  );

  const view = await settled(3);

  expect(titles(view)).toEqual(["Un", "Deux"]);
  expect(calls).toEqual(["readProject moi/un sur h1", "readProject moi/deux.js sur h2", "readProject moi/trois sur h1"]);
});

it("répond sans attendre GitHub, dit ce qu'il lit encore, et prévient l'app quand c'est lu", async () => {
  let answer!: (reading: ProjectReading) => void;
  const { getDashboard, signals } = await load([project("a", "https://github.com/moi/un")], { un: () => new Promise((resolve) => (answer = resolve)) });

  expect(await getDashboard()).toEqual({ steps: [], unreadable: [], firstReadingPending: true });
  expect(signals()).toBe(0);

  answer(read("Un"));
  await vi.waitFor(() => expect(signals()).toBe(1));
  expect(titles(await getDashboard())).toEqual(["Un"]);
});

it("partage une lecture entre plusieurs écrans, pendant qu'elle dure puis pendant 30 secondes", async () => {
  let title = "Avant";
  const { calls, getDashboard, settled } = await load([project("a", "https://github.com/moi/un")], { un: async () => read(title) });

  await Promise.all([getDashboard(), getDashboard(), settled()]);
  title = "Après";
  later(30);
  expect(titles(await getDashboard())).toEqual(["Avant"]);
  expect(calls).toHaveLength(1);

  later(1);
  expect(titles(await settled())).toEqual(["Après"]);
  expect(calls).toHaveLength(2);
});

it("ne lit rien tant qu'aucune page ne le demande", async () => {
  const { calls } = await load([project("a", "https://github.com/moi/un")], { un: () => read("Un") });

  expect(calls).toEqual([]);
});

it.each<[string, () => ProjectReading, string]>([
  ["que gh ne lit pas", () => ({ kind: "failed", failure: "notConnected" }), "notConnected"],
  [
    "dont la machine ne répond pas",
    () => {
      throw new Error("machine éteinte");
    },
    "unknown",
  ],
])("garde la dernière lecture d'un projet %s, avec son heure et la raison, et relit les autres", async (_, fail, failure) => {
  const answers = { un: () => read("Un"), deux: () => read("Deux") };
  const { settled } = await load([project("a", "https://github.com/moi/un"), project("b", "https://github.com/moi/deux")], { un: () => answers.un(), deux: () => answers.deux() });
  await settled(2);

  answers.un = fail as never;
  answers.deux = () => read("Deux, relu");
  later(60);
  const view = await settled(2);

  expect(titles(view)).toEqual(["Un", "Deux, relu"]);
  expect(view.unreadable).toEqual([{ id: "a", name: "projet a", failure, readAt: 1_000_000 }]);

  answers.un = () => read("Un, relu");
  later(60);
  expect(await settled(2)).toMatchObject({ unreadable: [], steps: [{ workstreams: [{ title: "Un, relu" }, {}] }] });
});
