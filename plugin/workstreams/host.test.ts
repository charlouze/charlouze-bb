import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import hostEntry from "../host";

// Le dossier où vit un faux `gh`, seul programme que l'entrée hôte trouve.
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "faux-gh-"));
  vi.stubEnv("PATH", directory);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true });
});

/** Ce que GitHub répond, ou un script à la place. */
type Answer = object | string;
/** Un `gh` qui donne ces réponses l'une après l'autre ; rend les variables, les options et les jetons de chaque appel. */
function fakeGh(...answers: Answer[]) {
  const calls = join(directory, "calls.jsonl");
  const scripts = answers.map((answer) => (typeof answer === "string" ? answer : `process.stdout.write(${JSON.stringify(JSON.stringify(answer))});`));
  writeFileSync(
    join(directory, "gh"),
    `#!${process.execPath}
const fs = require("fs");
const n = fs.existsSync(${JSON.stringify(calls)}) ? fs.readFileSync(${JSON.stringify(calls)}, "utf8").trim().split("\\n").length : 0;
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: process.argv.slice(2), tokens: [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean) }) + "\\n");
[${scripts.map((script) => `() => { ${script} }`).join(",\n")}][n]();`,
  );
  chmodSync(join(directory, "gh"), 0o755);
  return () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []).map((line) => {
    const { args, tokens } = JSON.parse(line) as { args: string[]; tokens: string[] };
    return { variables: args.filter((arg) => /^\w+=/.test(arg) && !arg.startsWith("query=")), query: args.find((arg) => arg.startsWith("query=")), tokens };
  });
}
const readProject = () => experimental_createHostEntryHarness(hostEntry).experimental_call("readProject", { owner: "charlouze", name: "charlouze-bb" });
async function readTicketsAndPullRequests() {
  const reading = await readProject();
  if (reading.kind !== "read") throw new Error(`illisible : ${JSON.stringify(reading)}`);
  return reading;
}
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", name), "utf8")) as object;

const human = { __typename: "User", login: "moi" };
const app = { __typename: "Bot", login: "une-app" };
const page = (nodes: object[], endCursor: string | null = null) => ({ pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes });
/** La réponse de GitHub à la lecture d'un projet qui suit le framework, sous le compte `moi`. */
const project = (repository: object) => ({
  data: {
    viewer: { login: "moi" },
    repository: { nameWithOwner: "charlouze/charlouze-bb", agents: { text: "## charlouze-skills\n" }, claude: null, issues: page([]), pullRequests: page([]), ...repository },
  },
});
const issue = (number: number, facts: object = {}) => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/charlouze/charlouze-bb/issues/${number}`,
  labels: { nodes: [] },
  parent: null,
  subIssuesSummary: { total: 0 },
  blockedBy: { nodes: [] },
  comments: { nodes: [] },
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-02T10:00:00Z",
  ...facts,
});
const pullRequest = (number: number, facts: object = {}) => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/charlouze/charlouze-bb/pull/${number}`,
  isDraft: false,
  mergeable: "MERGEABLE",
  commits: { nodes: [] },
  closingIssuesReferences: { nodes: [] },
  reviews: { nodes: [] },
  updatedAt: "2026-12-02T10:00:00Z",
  ...facts,
});
const labels = (...names: string[]) => ({ labels: { nodes: names.map((name) => ({ name })) } });
const ci = (state: string | null) => ({ commits: { nodes: [{ commit: { statusCheckRollup: state && { state } } }] } });
const reviews = (...states: [author: object | null, state: string][]) => ({ reviews: { nodes: states.map(([author, state]) => ({ author, state })) } });

describe("la lecture du remote d'un dépôt", () => {
  const systemPath = process.env.PATH;
  const readRemote = (repositoryPath: string) => experimental_createHostEntryHarness(hostEntry).experimental_call("readRemote", { path: repositoryPath });
  const git = (...args: string[]) => execFileSync("git", ["-C", directory, ...args]);
  beforeEach(() => {
    vi.stubEnv("PATH", systemPath);
    // Le dossier temporaire ne dépend ni d'un dépôt qui le contiendrait, ni des réglages de qui lance les tests.
    vi.stubEnv("GIT_CEILING_DIRECTORIES", tmpdir());
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  });

  it("rend celui qui s'appelle origin", async () => {
    git("init", "-q");
    git("remote", "add", "autre", "https://github.com/moi/autre.git");
    expect(await readRemote(directory)).toEqual({ kind: "read", url: null });

    git("remote", "add", "origin", "git@github.com:moi/un.git");
    expect(await readRemote(directory)).toEqual({ kind: "read", url: "git@github.com:moi/un.git" });
  });

  it("n'en trouve pas dans un dossier sans dépôt, quelle que soit la langue de git", async () => {
    vi.stubEnv("LC_ALL", "fr_FR.UTF-8");

    expect(await readRemote(directory)).toEqual({ kind: "read", url: null });
  });

  it("dit pourquoi elle échoue : dossier absent, git absent", async () => {
    expect(await readRemote(join(directory, "absent"))).toEqual({ kind: "failed", reason: expect.stringContaining("absent") });

    vi.stubEnv("PATH", directory);
    expect(await readRemote(directory)).toEqual({ kind: "failed", reason: expect.stringContaining("ENOENT") });
  });

  it("n'attend pas sans fin un git qui ne répond pas", async () => {
    writeFileSync(join(directory, "git"), `#!${process.execPath}\nsetInterval(() => {}, 1000);`);
    chmodSync(join(directory, "git"), 0o755);
    vi.stubEnv("PATH", directory);
    const timeout = AbortSignal.timeout;
    const shortened = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout.call(AbortSignal, 200));

    expect(await readRemote(directory)).toEqual({ kind: "failed", reason: "git n'a pas répondu" });
    shortened.mockRestore();
  });
});

describe("la lecture d'un projet", () => {
  it("dit si la CI échoue sur le dernier commit d'une pull request, et non qu'elle tourne ou manque", async () => {
    const states = ["FAILURE", "ERROR", "PENDING", "SUCCESS", null];
    fakeGh(project({ pullRequests: page(states.map((state, index) => pullRequest(index + 1, ci(state)))) }));

    expect((await readTicketsAndPullRequests()).pullRequests.map(({ ciFailing }) => ciFailing)).toEqual([true, true, false, false, false]);
  });

  it("dit quand un ticket a été ouvert, et quand lui ou une pull request a bougé pour la dernière fois", async () => {
    fakeGh(project({ issues: page([issue(1)]), pullRequests: page([pullRequest(9, { updatedAt: "2026-12-03T10:00:00Z" })]) }));

    const { tickets, pullRequests } = await readTicketsAndPullRequests();

    expect(tickets).toMatchObject([{ openedAt: Date.UTC(2026, 11, 1, 10), updatedAt: Date.UTC(2026, 11, 2, 10) }]);
    expect(pullRequests).toMatchObject([{ updatedAt: Date.UTC(2026, 11, 3, 10) }]);
  });

  it("traduit une vraie réponse de GitHub dans les mots du glossaire", async () => {
    fakeGh(fixture("project-charlouze-bb.json"));

    const { tickets, pullRequests } = await readTicketsAndPullRequests();

    expect(tickets.map(({ number, kind, labelStep, parent, subTicketCount }) => [number, kind, labelStep, parent, subTicketCount])).toEqual([
      [9, null, "framing", null, 0],
      [11, "wayfinderMap", "triage", null, 12],
      [111, null, "triage", null, 0],
      [142, null, "triage", null, 0],
      [159, "changeSpec", "development", 11, 11],
      [162, null, "development", 159, 0],
    ]);
    expect(tickets[5]!.blockers).toEqual([
      { reference: "#161", url: "https://github.com/charlouze/charlouze-bb/issues/161", open: true },
      { reference: "#160", url: "https://github.com/charlouze/charlouze-bb/issues/160", open: true },
    ]);
    // Un ticket d'un autre dépôt, fermé.
    expect(tickets[3]!.blockers).toEqual([{ reference: "charlouze/charlouze-skills#276", url: "https://github.com/charlouze/charlouze-skills/issues/276", open: false }]);
    expect(pullRequests.find(({ number }) => number === 171)).toEqual({
      number: 171,
      title: "Voir les chantiers de tous les projets et lancer leurs étapes",
      url: "https://github.com/charlouze/charlouze-bb/pull/171",
      draft: true,
      conflicting: false,
      ciFailing: false,
      closes: [160, 161],
      lastReview: null,
      discussion: null,
      updatedAt: Date.UTC(2026, 11, 31, 21, 30, 18),
    });
  });

  it("lit sous le compte de l'humain, sans les jetons de l'environnement, et en une requête quand tout tient sur une page", async () => {
    vi.stubEnv("GH_TOKEN", "a");
    vi.stubEnv("GITHUB_TOKEN", "b");
    const calls = fakeGh(project({}));

    await readTicketsAndPullRequests();

    expect(calls()).toMatchObject([{ variables: ["owner=charlouze", "name=charlouze-bb", "withTickets=true", "withPullRequests=true"], tokens: [] }]);
  });

  it("lit toutes les pages, sans relire ce qui est déjà lu en entier", async () => {
    const calls = fakeGh(
      project({ issues: page([issue(1)], "t1"), pullRequests: page([pullRequest(9)], "p1") }),
      project({ issues: page([issue(2)], "t2"), pullRequests: page([pullRequest(8)]) }),
      project({ issues: page([issue(3)]), pullRequests: undefined }),
    );

    const { tickets, pullRequests } = await readTicketsAndPullRequests();

    expect(tickets.map(({ number }) => number)).toEqual([1, 2, 3]);
    expect(pullRequests.map(({ number }) => number)).toEqual([9, 8]);
    expect(calls().map(({ variables }) => variables.slice(2))).toEqual([
      ["withTickets=true", "withPullRequests=true"],
      ["withTickets=true", "withPullRequests=true", "ticketsAfter=t1", "pullRequestsAfter=p1"],
      ["withTickets=true", "withPullRequests=false", "ticketsAfter=t2"],
    ]);
  });

  it.each([
    ["dans l'AGENTS.md", { agents: { text: "# A\n\n## charlouze-skills\n" }, claude: null }, "read"],
    ["dans le CLAUDE.md", { agents: null, claude: { text: "## charlouze-skills\r\n\r\nLanguage" } }, "read"],
    ["nulle part", { agents: { text: "On parle de ## charlouze-skills" }, claude: null }, "withoutFramework"],
    ["nulle part, sans aucune consigne", { agents: null, claude: null }, "withoutFramework"],
  ])("reconnaît le framework à sa section : %s", async (_, instructions, kind) => {
    fakeGh(project(instructions));

    expect((await readProject()).kind).toBe(kind);
  });

  it("lit les labels : le premier dans l'ordre des étapes compte, et l'absence de label d'état vaut à trier", async () => {
    fakeGh(project({ issues: page([issue(1, labels("ready-for-agent", "needs-info")), issue(2, labels("bug", "lot")), issue(3, labels("wontfix"))]) }));

    const { tickets } = await readTicketsAndPullRequests();

    expect(tickets.map(({ kind, labelStep, setAside }) => [kind, labelStep, setAside])).toEqual([
      [null, "clarification", false],
      ["batch", "triage", false],
      [null, "triage", true],
    ]);
  });

  it("ne tient pour un parent qu'un ticket du même dépôt, et ne garde que les tickets du dépôt qu'une pull request ferme", async () => {
    const here = { nameWithOwner: "charlouze/charlouze-bb" };
    const elsewhere = { nameWithOwner: "charlouze/autre" };
    fakeGh(
      project({
        issues: page([issue(1, { parent: { number: 5, repository: elsewhere } }), issue(2, { parent: { number: 5, repository: here } })]),
        pullRequests: page([pullRequest(9, { closingIssuesReferences: { nodes: [{ number: 1, repository: here }, { number: 2, repository: elsewhere }] } })]),
      }),
    );

    const { tickets, pullRequests } = await readTicketsAndPullRequests();

    expect(tickets.map(({ parent }) => parent)).toEqual([null, 5]);
    expect(pullRequests[0]!.closes).toEqual([1]);
  });

  it.each([
    ["de l'humain", human, "Oui, en bleu", true],
    ["de l'agent, sous son application", app, "Quelle couleur ?", false],
    ["de l'agent, sous le compte de l'humain", human, "🤖 Quelle couleur ?", false],
    ["du tri, sous le compte de l'humain", human, "> *This was generated by AI during triage.*\n\nQuelle couleur ?", false],
    ["d'un tiers", { __typename: "User", login: "autre" }, "Bleu", false],
    ["d'un compte supprimé", null, "Bleu", false],
  ])("reconnaît un dernier commentaire %s", async (_, author, body, expected) => {
    fakeGh(project({ issues: page([issue(1, { comments: { nodes: [{ author, body }] } })]) }));

    expect((await readTicketsAndPullRequests()).tickets[0]!.lastCommentByHuman).toBe(expected);
  });

  it.each([
    ["CONFLICTING", true],
    ["MERGEABLE", false],
    // GitHub calcule encore.
    ["UNKNOWN", false],
  ])("lit %s comme un conflit : %s", async (mergeable, conflicting) => {
    fakeGh(project({ pullRequests: page([pullRequest(9, { mergeable })]) }));

    expect((await readTicketsAndPullRequests()).pullRequests[0]!.conflicting).toBe(conflicting);
  });

  it("ne retient que la dernière review de l'humain, et ne lit pas la discussion sans demande de changements", async () => {
    const calls = fakeGh(
      project({
        pullRequests: page([
          pullRequest(7, reviews([human, "CHANGES_REQUESTED"], [human, "APPROVED"], [app, "CHANGES_REQUESTED"])),
          pullRequest(8, reviews([human, "APPROVED"], [human, "DISMISSED"])),
          pullRequest(9, reviews([{ __typename: "User", login: "autre" }, "APPROVED"], [null, "APPROVED"])),
        ]),
      }),
    );

    expect((await readTicketsAndPullRequests()).pullRequests.map(({ lastReview }) => lastReview)).toEqual(["approved", "dismissed", null]);
    expect(calls()).toHaveLength(1);
  });

  it("lit la discussion d'une pull request dont la dernière review de l'humain demande des changements", async () => {
    const calls = fakeGh(
      { data: { ...project({ pullRequests: page([pullRequest(222, reviews([{ __typename: "User", login: "charlouze" }, "CHANGES_REQUESTED"])), pullRequest(9)]) }).data, viewer: { login: "charlouze" } } },
      fixture("discussion-222.json"),
    );

    const [first, second] = (await readTicketsAndPullRequests()).pullRequests;

    expect(calls()[1]!.variables).toEqual(["owner=charlouze", "name=charlouze-bb", "number=222"]);
    expect(first!.discussion!.reviewThreads).toHaveLength(3);
    // Les deux demandes de changements ont leur réponse ; la review qui approuve n'en a pas. Les reviews sans texte ne sont pas des messages.
    expect(first!.discussion!.messages.filter(({ by }) => by === "human")).toEqual([
      { by: "human", answered: true },
      { by: "human", answered: true },
      { by: "human", answered: false },
    ]);
    expect(second!.discussion).toBeNull();
  });

  it("ne tient pour une réponse que le lien qui ouvre seul le commentaire de l'agent, et ignore la review que l'humain n'a pas postée", async () => {
    const comment = (url: string, author: object, body: string) => ({ author, body, url });
    fakeGh(project({ pullRequests: page([pullRequest(9, reviews([human, "CHANGES_REQUESTED"]))]) }), {
      data: {
        repository: {
          pullRequest: {
            // L'humain écrit encore une review : elle n'est pas postée.
            reviewThreads: {
              nodes: [
                { isResolved: false, comments: { nodes: [{ author: human, body: "Et là ?", state: "SUBMITTED" }] } },
                { isResolved: false, comments: { nodes: [{ author: app, body: "🤖 Fait.", state: "SUBMITTED" }, { author: human, body: "Pas tout à", state: "PENDING" }] } },
                { isResolved: false, comments: { nodes: [{ author: human, body: "Ah, et", state: "PENDING" }] } },
              ],
            },
            reviews: { nodes: [{ author: human, body: "Encore un", url: "u0", state: "PENDING" }] },
            comments: {
              nodes: [
                comment("u1", human, "Renomme"),
                comment("u2", human, "Déplace"),
                comment("u3", app, "🤖 u1\n\n> Renomme\n\nFait."),
                comment("u4", app, "🤖 Vu, voir u2"),
              ],
            },
          },
        },
      },
    });

    const [read] = (await readTicketsAndPullRequests()).pullRequests;

    expect(read!.discussion).toEqual({
      reviewThreads: [
        { resolved: false, lastMessageBy: "human" },
        { resolved: false, lastMessageBy: "agent" },
        { resolved: false, lastMessageBy: "other" },
      ],
      messages: [
        { by: "human", answered: true },
        { by: "human", answered: false },
        { by: "agent", answered: false },
        { by: "agent", answered: false },
      ],
    });
  });
});

describe("un projet illisible", () => {
  const failing = (body: string, exitCode = 1) => `process.stdout.write(${JSON.stringify(body)}); process.exitCode = ${exitCode};`;

  it.each([
    ["gh non connecté", `console.error("gh auth login"); process.exitCode = 4;`, "notConnected"],
    ["pas de réseau", `console.error("error connecting to api.github.com"); process.exitCode = 1;`, "noAnswer"],
    ["le dépôt introuvable", failing(`{"data":{"repository":null},"errors":[{"type":"NOT_FOUND","message":"Could not resolve to a Repository"}]}`), "repositoryNotFound"],
    ["le quota épuisé", failing(`{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded for user ID 1."}]}`), "quotaExhausted"],
    ["le quota épuisé, refusé d'emblée", failing(`{"message":"You have exceeded a secondary rate limit.","status":"403"}`), "quotaExhausted"],
    ["une autre erreur", failing(`{"errors":[{"type":"FORBIDDEN","message":"Non"}]}`), "unknown"],
    ["une réponse inattendue", failing(`{"data":{"viewer":null}}`, 0), "unknown"],
    ["du texte", failing("<html>", 0), "unknown"],
  ])("dit la raison : %s", async (_, script, failure) => {
    fakeGh(script);

    expect(await readProject()).toEqual({ kind: "failed", failure });
  });

  it("dit que gh est absent", async () => {
    expect(await readProject()).toEqual({ kind: "failed", failure: "ghMissing" });
  });

  it("échoue en entier quand une page suivante ne se lit pas", async () => {
    fakeGh(project({ issues: page([issue(1)], "t1") }), `console.error("error connecting to api.github.com"); process.exitCode = 1;`);

    expect(await readProject()).toEqual({ kind: "failed", failure: "noAnswer" });
  });

  it("n'attend pas sans fin un gh qui ne répond pas", async () => {
    fakeGh("setInterval(() => {}, 1000);");
    const timeout = AbortSignal.timeout;
    const shortened = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout.call(AbortSignal, 200));

    expect(await readProject()).toEqual({ kind: "failed", failure: "noAnswer" });
    // Sous le délai que bb laisse à l'appel, qui échouerait sinon sans raison.
    expect(shortened.mock.calls[0]![0]).toBeLessThan(30_000);
    shortened.mockRestore();
  });
});

describe("la lecture des sous-tickets fermés d'un chantier", () => {
  const readClosedSubTickets = (...mainTickets: number[]) =>
    experimental_createHostEntryHarness(hostEntry).experimental_call("readClosedSubTickets", { repository: { owner: "charlouze", name: "charlouze-bb" }, mainTickets });
  const subIssue = (number: number, facts: object = {}) => ({ number, title: `Ticket ${number}`, url: `u${number}`, state: "CLOSED", ...labels(), repository: { nameWithOwner: "charlouze/charlouze-bb" }, ...facts });
  const subIssues = (...nodes: object[]) => ({ data: { repository: { nameWithOwner: "charlouze/charlouze-bb", issue: { subIssues: { nodes } } } } });

  it("rend ceux de chaque ticket principal, sans les ouverts ni ceux d'un autre dépôt", async () => {
    const calls = fakeGh(
      subIssues(subIssue(160), subIssue(161, { state: "OPEN" }), subIssue(5, { repository: { nameWithOwner: "charlouze/charlouze-skills" } })),
      subIssues(subIssue(20, labels("change-spec"))),
    );

    expect(await readClosedSubTickets(159, 11)).toEqual({
      kind: "read",
      tickets: [
        { number: 160, title: "Ticket 160", url: "u160", kind: null },
        { number: 20, title: "Ticket 20", url: "u20", kind: "changeSpec" },
      ],
    });
    expect(calls().map(({ variables }) => variables)).toEqual([159, 11].map((number) => ["owner=charlouze", "name=charlouze-bb", `number=${number}`]));
  });

  it("dit pourquoi elle échoue", async () => {
    fakeGh(`console.error("error connecting to api.github.com"); process.exitCode = 1;`);

    expect(await readClosedSubTickets(159)).toEqual({ kind: "failed", failure: "noAnswer" });
  });
});

describe("la lecture de numéros donnés", () => {
  const repository = { nameWithOwner: "charlouze/charlouze-bb" };
  const foreign = { nameWithOwner: "charlouze/charlouze-skills" };
  const readNumbers = (numbers: number[]) =>
    experimental_createHostEntryHarness(hostEntry).experimental_call("readNumbers", { repository: { owner: "charlouze", name: "charlouze-bb" }, numbers });
  const ticket = (number: number, facts: object = {}) => ({ __typename: "Issue", number, title: `Ticket ${number}`, url: `u${number}`, closedAt: null, ...labels(), parent: null, repository, ...facts });
  const pullRequest = (number: number, facts: object = {}) => ({ __typename: "PullRequest", number, title: `Pull request ${number}`, url: `u${number}`, closedAt: null, closingIssuesReferences: { nodes: [] }, repository, ...facts });

  it("dit de chacun s'il est fermé et quand, son genre, son parent, et les tickets qu'une pull request ferme", async () => {
    fakeGh({
      data: {
        repository: {
          n159: ticket(159, { closedAt: "2026-12-30T10:00:00Z", ...labels("change-spec"), parent: { number: 11, repository } }),
          n160: ticket(160, { parent: { number: 5, repository: foreign } }),
          n173: pullRequest(173, { closedAt: "2026-12-31T10:00:00Z", closingIssuesReferences: { nodes: [{ number: 159, repository }, { number: 4, repository: foreign }] } }),
        },
      },
    });

    expect(await readNumbers([159, 160, 173])).toEqual({
      kind: "read",
      found: [
        { type: "ticket", number: 159, title: "Ticket 159", url: "u159", closedAt: Date.parse("2026-12-30T10:00:00Z"), kind: "changeSpec", parent: 11 },
        { type: "ticket", number: 160, title: "Ticket 160", url: "u160", closedAt: null, kind: null, parent: null },
        { type: "pullRequest", number: 173, title: "Pull request 173", url: "u173", closedAt: Date.parse("2026-12-31T10:00:00Z"), closes: [159] },
      ],
    });
  });

  it("laisse un numéro introuvable, et rend les autres", async () => {
    const answer = { data: { repository: { n1: ticket(1), n999999: null } }, errors: [{ type: "NOT_FOUND", path: ["repository", "n999999"], message: "Could not resolve to an issue or pull request" }] };
    fakeGh(`process.stdout.write(${JSON.stringify(JSON.stringify(answer))}); process.exitCode = 1;`);

    expect(await readNumbers([1, 999999])).toMatchObject({ kind: "read", found: [{ number: 1 }] });
  });

  it("ne demande pas un numéro que GitHub refuserait avec tous les autres", async () => {
    const calls = fakeGh({ data: { repository: { n1: ticket(1) } } });

    expect(await readNumbers([0, 99_999_999_999, 1])).toMatchObject({ found: [{ number: 1 }] });
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.query).not.toMatch(/number: (0|99999999999)\)/);
  });

  it("en demande cent à la fois", async () => {
    const calls = fakeGh({ data: { repository: { n1: ticket(1) } } }, { data: { repository: { n101: ticket(101) } } });

    expect(await readNumbers(Array.from({ length: 101 }, (_, index) => index + 1))).toMatchObject({ found: [{ number: 1 }, { number: 101 }] });
    expect(calls()).toHaveLength(2);
  });

  it("dit pourquoi elle échoue", async () => {
    const answer = { data: { repository: null }, errors: [{ type: "NOT_FOUND", path: ["repository"], message: "Could not resolve to a Repository" }] };
    fakeGh(`process.stdout.write(${JSON.stringify(JSON.stringify(answer))}); process.exitCode = 1;`);

    expect(await readNumbers([1])).toEqual({ kind: "failed", failure: "repositoryNotFound" });
  });
});
