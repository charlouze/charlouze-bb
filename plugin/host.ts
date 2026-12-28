// L'entrée hôte du plugin : elle lit les reviews d'une pile sur GitHub, par le `gh` de l'humain, sur la machine du thread. Elle ne
// fait que lire, et traduit les états de GitHub : aucun n'en sort tel quel.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { GithubReading, ReadFailure } from "./guided-review/reader";
import { hostContract } from "./host-contract";

/** Sous les 30 secondes que bb laisse à l'appel : au-delà, il échouerait sans dire pourquoi. */
const ANSWER_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

const EVENT_BY_STATE = { COMMENTED: "comment", CHANGES_REQUESTED: "requestChanges", APPROVED: "approve", DISMISSED: "dismissed" } as const;

const reviewSchema = z.object({
  author: z.object({ login: z.string() }).nullable(),
  submittedAt: z.string().nullable(),
  url: z.string(),
  // PENDING : un brouillon que son auteur n'a pas posté.
  state: z.enum(["COMMENTED", "CHANGES_REQUESTED", "APPROVED", "DISMISSED", "PENDING"]),
});
const responseSchema = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }),
    repository: z.record(z.string(), z.object({ reviews: z.object({ nodes: z.array(reviewSchema) }) }).nullable()),
  }),
  errors: z.array(z.object({ type: z.string().optional() })).default([]),
});

/** Une seule requête pour toute la pile. shortcut: les 100 dernières reviews de chaque couche ; à paginer si une couche en reçoit plus depuis sa soumission. */
const queryOf = (layers: number[]) => `query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
${layers.map((layer) => `    pr${layer}: pullRequest(number: ${layer}) { ...reviews }`).join("\n")}
  }
}
fragment reviews on PullRequest { reviews(last: 100) { nodes { author { login } submittedAt url state } } }`;

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    readReviews: async ({ cwd, layers }, { signal }) => {
      // Un répertoire disparu donnerait la même erreur que `gh` absent.
      if (!existsSync(cwd)) return failed("unknown");
      const { error, stdout, stderr } = await runGh(cwd, queryOf(layers), signal);
      // Une pull request introuvable fait échouer `gh`, qui rend quand même les autres.
      return readResponse(stdout, layers) ?? failed(failureOf(error, stderr));
    },
  },
});

const failed = (failure: ReadFailure): GithubReading => ({ kind: "failed", failure });

type GhError = { code?: number | string | null };

function runGh(cwd: string, query: string, signal: AbortSignal) {
  // Le compte est celui de l'humain : un jeton de l'environnement serait celui de l'agent.
  const { GH_TOKEN: _, GITHUB_TOKEN: __, ...env } = process.env;
  // `gh` remplace {owner} et {repo} par le dépôt du répertoire courant.
  const args = ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=${query}`];
  return new Promise<{ error: GhError | null; stdout: string; stderr: string }>((resolve) =>
    execFile(
      "gh",
      args,
      { cwd, env, signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]), maxBuffer: MAX_OUTPUT_BYTES },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }),
    ),
  );
}

function failureOf(error: GhError | null, stderr: string): ReadFailure {
  if (error?.code === "ENOENT") return "ghMissing";
  if (error?.code === "ABORT_ERR") return "noAnswer";
  // 4 : `gh` n'a aucun compte ; 401 : son jeton ne vaut plus.
  if (error?.code === 4 || /HTTP 401/.test(stderr)) return "notConnected";
  return /error connecting to|timeout|timed out/i.test(stderr) ? "noAnswer" : "unknown";
}

/** La réponse de GitHub, ou `null` quand elle ne se lit pas ou porte une autre erreur qu'une pull request introuvable. */
function readResponse(stdout: string, layers: number[]): GithubReading | null {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return null;
  }
  const { data: response } = responseSchema.safeParse(json);
  if (response === undefined || response.errors.some(({ type }) => type !== "NOT_FOUND")) return null;
  const { viewer, repository } = response.data;
  const reviewsOf = (layer: number) => repository[`pr${layer}`]?.reviews.nodes;
  return {
    kind: "read",
    account: viewer.login,
    reviews: layers.flatMap((layer) =>
      (reviewsOf(layer) ?? []).flatMap(({ author, submittedAt, url, state }) =>
        state === "PENDING" || submittedAt === null
          ? []
          : [{ layer, author: author?.login ?? null, postedAt: Date.parse(submittedAt), url, event: EVENT_BY_STATE[state] }],
      ),
    ),
    notFoundLayers: layers.filter((layer) => reviewsOf(layer) === undefined),
  };
}
