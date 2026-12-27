import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import hostEntry from "./host";

// Le dossier où vit un faux `gh`, seul programme que l'entrée hôte trouve ; il sert aussi de répertoire de travail.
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
  const record = `require("fs").writeFileSync(${JSON.stringify(call)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), tokens: [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean) }));`;
  writeFileSync(path, `#!${process.execPath}\n${record}\n${script}`);
  chmodSync(path, 0o755);
  return () => JSON.parse(readFileSync(call, "utf8")) as { args: string[]; cwd: string; tokens: string[] };
}
const answer = (fixture: string, exitCode = 0) =>
  `process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(import.meta.dirname, "guided-review/fixtures", fixture))})); process.exitCode = ${exitCode};`;
const readReviews = (layers = [222], cwd = directory) => experimental_createHostEntryHarness(hostEntry).experimental_call("readReviews", { cwd, layers });

it("lit toutes les reviews de la pile en une requête, et traduit leur état", async () => {
  const call = fakeGh(answer("reviews-222-230.json"));

  const reading = await readReviews([222, 223, 230]);

  if (reading.kind !== "read") throw new Error("illisible");
  expect(reading).toMatchObject({ account: "charlouze", notFoundLayers: [] });
  expect(new Set(reading.reviews.map(({ layer }) => layer))).toEqual(new Set([222, 223, 230]));
  expect(new Set(reading.reviews.map(({ event }) => event))).toEqual(new Set(["comment", "requestChanges", "approve", "dismissed"]));
  expect(reading.reviews[1]).toEqual({
    layer: 222,
    author: "charlouze",
    postedAt: Date.parse("2026-12-26T12:45:17Z"),
    url: "https://github.com/charlouze/charlouze-skills/pull/222#pullrequestreview-6514484181",
    event: "requestChanges",
  });
  expect(call().args.slice(0, 2)).toEqual(["api", "graphql"]);
  expect(call().args.at(-1)).toMatch(/^query=query\(.*pr222: .*pr223: .*pr230: /s);
});

it("lit sous le compte de l'humain, dans le répertoire du thread", async () => {
  vi.stubEnv("GH_TOKEN", "a");
  vi.stubEnv("GITHUB_TOKEN", "b");
  const call = fakeGh(answer("reviews-222-230.json"));

  await readReviews();

  expect(call()).toMatchObject({ tokens: [], cwd: directory });
});

it("garde les autres couches quand une pull request est introuvable", async () => {
  fakeGh(answer("reviews-unknown-pr.json", 1));

  expect(await readReviews([224])).toEqual({ kind: "read", account: "charlouze", reviews: [], notFoundLayers: [224] });
});

it("écarte un brouillon de review, et garde celle d'un compte supprimé", async () => {
  const review = { author: null, submittedAt: "2026-12-26T12:45:17Z", url: "u", state: "APPROVED" };
  const nodes = [{ ...review, submittedAt: null, state: "PENDING" }, review];
  fakeGh(`console.log(${JSON.stringify(JSON.stringify({ data: { viewer: { login: "moi" }, repository: { pr1: { reviews: { nodes } } } } }))})`);

  expect(await readReviews([1])).toMatchObject({ reviews: [{ author: null, event: "approve" }] });
});

it.each([
  ["non connecté", `console.error("To get started with GitHub CLI, please run:  gh auth login"); process.exitCode = 4;`, "notConnected"],
  ["au jeton périmé", `console.error("gh: Bad credentials (HTTP 401)"); process.exitCode = 1;`, "notConnected"],
  ["sans réseau", `console.error("error connecting to api.github.com"); process.exitCode = 1;`, "noAnswer"],
  ["hors d'un dépôt", `console.error('error parsing "owner" value: failed to run git'); process.exitCode = 1;`, "unknown"],
  ["qui répond autre chose", `console.log('{"data":{"viewer":null}}')`, "unknown"],
  ["dont la réponse porte une autre erreur", `console.log('{"data":{"viewer":{"login":"moi"},"repository":{"pr222":null}},"errors":[{"type":"FORBIDDEN"}]}'); process.exitCode = 1;`, "unknown"],
])("dit l'échec d'un gh %s", async (_, script, failure) => {
  fakeGh(script);

  expect(await readReviews()).toEqual({ kind: "failed", failure });
});

it("dit que gh est absent, sans le confondre avec un répertoire disparu", async () => {
  expect(await readReviews()).toEqual({ kind: "failed", failure: "ghMissing" });
  expect(await readReviews([222], join(directory, "disparu"))).toEqual({ kind: "failed", failure: "unknown" });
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
