// L'entrée hôte du plugin : elle lit GitHub par le `gh` de l'humain, les reviews d'une pull request sur la machine du thread, et un projet,
// pour le dashboard, sur la sienne, où elle lit aussi par `git` le remote que bb ne connaît pas. Elle ne fait que lire, et traduit les états de GitHub : aucun n'en sort tel quel.
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { GithubReading, ReadFailure } from "./guided-review/reader";
import { hostContract } from "./host-contract";
import { runGh } from "./lib/gh";
import { readClosedSubTickets, readNumbers, readProject } from "./workstreams/github";
import { readRemote } from "./workstreams/remote";

/** Sous les 30 secondes que bb laisse à l'appel : au-delà, il échouerait sans dire pourquoi. */
const ANSWER_TIMEOUT_MS = 20_000;
const withTimeout = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]);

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
      // `-f` et non `-F`, qui interpréterait le lien.
      const args = ["api", "graphql", "-f", `query=${QUERY}`, "-f", `url=${pullRequestUrl}`];
      const { stdout, failureIfUnreadable } = await runGh(args, withTimeout(signal));
      return readResponse(stdout) ?? failed(failureIfUnreadable);
    },
    readRemote: ({ path }, { signal }) => readRemote(path, withTimeout(signal)),
    readProject: (repository, { signal }) => readProject(repository, withTimeout(signal)),
    readClosedSubTickets: ({ repository, mainTickets }, { signal }) => readClosedSubTickets(repository, mainTickets, withTimeout(signal)),
    readNumbers: ({ repository, numbers }, { signal }) => readNumbers(repository, numbers, withTimeout(signal)),
  },
});

const failed = (failure: ReadFailure): GithubReading => ({ kind: "failed", failure });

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
