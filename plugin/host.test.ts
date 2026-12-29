import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import hostEntry from "./host";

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

/** Un `gh` qui note ses arguments et ses jetons, puis exécute `script`. */
function fakeGh(script: string) {
  const path = join(directory, "gh");
  const call = join(directory, "call.json");
  const record = `require("fs").writeFileSync(${JSON.stringify(call)}, JSON.stringify({ args: process.argv.slice(2), tokens: [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean) }));`;
  writeFileSync(path, `#!${process.execPath}\n${record}\n${script}`);
  chmodSync(path, 0o755);
  return () => JSON.parse(readFileSync(call, "utf8")) as { args: string[]; tokens: string[] };
}
const answer = (fixture: string, exitCode = 0) =>
  `process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(import.meta.dirname, "guided-review/fixtures", fixture))})); process.exitCode = ${exitCode};`;
const URL_222 = "https://github.com/charlouze/charlouze-skills/pull/222";
const readReviews = (pullRequestUrl = URL_222) => experimental_createHostEntryHarness(hostEntry).experimental_call("readReviews", { pullRequestUrl });
const response = (resource: unknown) => `console.log(${JSON.stringify(JSON.stringify({ data: { viewer: { login: "moi" }, resource } }))})`;

it("lit les reviews de la pull request par son lien, en une requête, et traduit leur état", async () => {
  const call = fakeGh(answer("reviews-222.json"));

  const reading = await readReviews();

  if (reading.kind !== "read") throw new Error("illisible");
  expect(reading.account).toBe("charlouze");
  expect(reading.reviews.map(({ event }) => event)).toEqual(["comment", "requestChanges", "comment", "comment", "requestChanges", "comment", "approve"]);
  expect(reading.reviews[1]).toEqual({
    author: "charlouze",
    postedAt: Date.parse("2026-12-26T12:45:17Z"),
    url: `${URL_222}#pullrequestreview-6514484181`,
    event: "requestChanges",
  });
  expect(call().args).toEqual(["api", "graphql", "-f", expect.stringMatching(/^query=query\(\$url: URI!\)/), "-f", `url=${URL_222}`]);
});

it("lit sous le compte de l'humain, sans les jetons de l'environnement", async () => {
  vi.stubEnv("GH_TOKEN", "a");
  vi.stubEnv("GITHUB_TOKEN", "b");
  const call = fakeGh(answer("reviews-222.json"));

  await readReviews();

  expect(call().tokens).toEqual([]);
});

// Ce que GitHub répond à un lien inconnu, et à celui d'une issue.
it.each([
  ["rien", null],
  ["autre chose qu'une pull request", {}],
])("dit la pull request introuvable quand son lien mène à %s", async (_, resource) => {
  fakeGh(response(resource));

  expect(await readReviews()).toEqual({ kind: "failed", failure: "pullRequestNotFound" });
});

it("écarte un brouillon de review, dit révoquée celle qui l'est, et garde celle d'un compte supprimé", async () => {
  const review = { author: null, submittedAt: "2026-12-26T12:45:17Z", url: "u", state: "APPROVED" };
  fakeGh(response({ reviews: { nodes: [{ ...review, submittedAt: null, state: "PENDING" }, review, { ...review, state: "DISMISSED" }] } }));

  expect(await readReviews()).toMatchObject({ reviews: [{ author: null, event: "approve" }, { author: null, event: "dismissed" }] });
});

it.each([
  ["non connecté", `console.error("To get started with GitHub CLI, please run:  gh auth login"); process.exitCode = 4;`, "notConnected"],
  ["au jeton périmé", `console.error("gh: Bad credentials (HTTP 401)"); process.exitCode = 1;`, "notConnected"],
  ["sans réseau", `console.error("error connecting to api.github.com"); process.exitCode = 1;`, "noAnswer"],
  ["qui répond autre chose", `console.log('{"data":{"viewer":null}}')`, "unknown"],
  ["dont la réponse porte une autre erreur", `console.log('{"data":{"viewer":{"login":"moi"},"resource":null},"errors":[{"type":"FORBIDDEN"}]}'); process.exitCode = 1;`, "unknown"],
])("dit l'échec d'un gh %s", async (_, script, failure) => {
  fakeGh(script);

  expect(await readReviews()).toEqual({ kind: "failed", failure });
});

it("dit que gh est absent", async () => {
  expect(await readReviews()).toEqual({ kind: "failed", failure: "ghMissing" });
});

it("n'attend pas sans fin un gh qui ne répond pas", async () => {
  fakeGh("setInterval(() => {}, 1000);");
  const timeout = AbortSignal.timeout;
  const shortened = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout.call(AbortSignal, 100));

  expect(await readReviews()).toEqual({ kind: "failed", failure: "noAnswer" });
  // Sous le délai que bb laisse à l'appel, qui échouerait sinon sans raison.
  expect(shortened.mock.calls[0]![0]).toBeLessThan(30_000);
  shortened.mockRestore();
});
