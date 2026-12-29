// L'entrée hôte du plugin : elle lit les reviews d'une pull request sur GitHub, par le `gh` de l'humain, sur la machine du thread. Elle ne
// fait que lire, et traduit les états de GitHub : aucun n'en sort tel quel.
import { execFile } from "node:child_process";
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
    // `null` quand le lien ne mène à rien, sans reviews quand il mène à autre chose qu'une pull request.
    resource: z.object({ reviews: z.object({ nodes: z.array(reviewSchema) }).optional() }).nullable(),
  }),
  errors: z.array(z.unknown()).default([]),
});

/** GitHub résout le lien lui-même. shortcut: les 100 dernières reviews ; à paginer si une pull request en reçoit plus depuis sa soumission. */
const QUERY = `query($url: URI!) {
  viewer { login }
  resource(url: $url) { ... on PullRequest { reviews(last: 100) { nodes { author { login } submittedAt url state } } } }
}`;

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    readReviews: async ({ pullRequestUrl }, { signal }) => {
      const { error, stdout, stderr } = await runGh(pullRequestUrl, signal);
      return readResponse(stdout) ?? failed(failureOf(error, stderr));
    },
  },
});

const failed = (failure: ReadFailure): GithubReading => ({ kind: "failed", failure });

type GhError = { code?: number | string | null };

function runGh(pullRequestUrl: string, signal: AbortSignal) {
  // Le compte est celui de l'humain : un jeton de l'environnement serait celui de l'agent.
  const { GH_TOKEN: _, GITHUB_TOKEN: __, ...env } = process.env;
  // `-f` et non `-F`, qui interpréterait le lien.
  const args = ["api", "graphql", "-f", `query=${QUERY}`, "-f", `url=${pullRequestUrl}`];
  return new Promise<{ error: GhError | null; stdout: string; stderr: string }>((resolve) =>
    execFile(
      "gh",
      args,
      { env, signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]), maxBuffer: MAX_OUTPUT_BYTES },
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

/** La réponse de GitHub, ou `null` quand elle ne se lit pas ou porte une erreur. */
function readResponse(stdout: string): GithubReading | null {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return null;
  }
  const { data: response } = responseSchema.safeParse(json);
  if (response === undefined || response.errors.length > 0) return null;
  const { viewer, resource } = response.data;
  if (!resource?.reviews) return failed("pullRequestNotFound");
  return {
    kind: "read",
    account: viewer.login,
    reviews: resource.reviews.nodes.flatMap(({ author, submittedAt, url, state }) =>
      state === "PENDING" || submittedAt === null ? [] : [{ author: author?.login ?? null, postedAt: Date.parse(submittedAt), url, event: EVENT_BY_STATE[state] }],
    ),
  };
}
