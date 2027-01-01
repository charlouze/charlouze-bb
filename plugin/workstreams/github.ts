// La lecture d'un projet sur GitHub, par le `gh` de l'humain, pour l'entrée hôte. Elle ne fait que lire, et traduit ce que dit GitHub
// dans les mots du glossaire. Les règles sont au lecteur, et ce que le plugin reconnaît du framework, à `framework.ts`.
import { z } from "zod";
import { runGh } from "../lib/gh";
import { answeredUrl, followsFramework, isAgentText, readLabels } from "./framework";
import type { Repository } from "./host-contract";
import type { Author, ClosedSubTicketsReading, NumbersReading, ProjectFailure, ProjectReading, PullRequest, Ticket, TicketOrPullRequest } from "./model";
import { needsDiscussion } from "./reader";

// Les sous-tickets et les fils de tout coûteraient 133 points de quota par lecture ; le parent et le compte des sous-tickets, 5.
// shortcut: 50 blocages, 50 tickets fermés et 50 reviews au plus par élément ; à paginer si un projet en a plus.
const PROJECT_QUERY = `query($owner: String!, $name: String!, $withTickets: Boolean!, $withPullRequests: Boolean!, $ticketsAfter: String, $pullRequestsAfter: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    nameWithOwner
    agents: object(expression: "HEAD:AGENTS.md") { ... on Blob { text } }
    claude: object(expression: "HEAD:CLAUDE.md") { ... on Blob { text } }
    issues(first: 100, after: $ticketsAfter, states: OPEN) @include(if: $withTickets) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt updatedAt
        labels(first: 50) { nodes { name } }
        parent { number repository { nameWithOwner } }
        subIssuesSummary { total }
        blockedBy(first: 50) { nodes { number url state repository { nameWithOwner } } }
        comments(last: 1) { nodes { author { __typename login } body } }
      }
    }
    pullRequests(first: 50, after: $pullRequestsAfter, states: OPEN) @include(if: $withPullRequests) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url updatedAt isDraft mergeable
        closingIssuesReferences(first: 50) { nodes { number repository { nameWithOwner } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        reviews(last: 50, states: [APPROVED, CHANGES_REQUESTED, DISMISSED]) { nodes { author { __typename login } state } }
      }
    }
  }
}`;

// shortcut: les 100 derniers fils, reviews et commentaires ; à paginer si une pull request en a plus.
const DISCUSSION_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(last: 100) { nodes { isResolved comments(last: 20) { nodes { author { __typename login } body state } } } }
      reviews(last: 100) { nodes { author { __typename login } body url state } }
      comments(last: 100) { nodes { author { __typename login } body url } }
    }
  }
}`;

// GitHub n'accepte pas plus de 100 sous-tickets par ticket. shortcut: sans les sous-tickets fermés d'un sous-ticket ; à lire si un projet en imbrique.
const CLOSED_SUB_TICKETS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    issue(number: $number) {
      subIssues(first: 100) { nodes { number title url state labels(first: 50) { nodes { name } } repository { nameWithOwner } } }
    }
  }
}`;

/** Cent numéros coûtent un point de quota. */
const NUMBERS_PER_QUERY = 100;
/** Le plus grand nombre que GitHub sait lire : au-delà, il refuse toute la requête. */
const MAX_NUMBER = 2 ** 31 - 1;
/** Un alias par numéro : GitHub n'en lit pas plusieurs d'un coup autrement. */
const numbersQuery = (numbers: number[]) => `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${numbers.map((number) => `n${number}: issueOrPullRequest(number: ${number}) { ...found }`).join("\n    ")}
  }
}
fragment found on IssueOrPullRequest {
  __typename
  ... on Issue { number title url closedAt labels(first: 50) { nodes { name } } parent { number repository { nameWithOwner } } repository { nameWithOwner } }
  ... on PullRequest { number title url closedAt closingIssuesReferences(first: 50) { nodes { number repository { nameWithOwner } } } repository { nameWithOwner } }
}`;

const nodes = <Node extends z.ZodType>(node: Node) => z.object({ nodes: z.array(node) });
const page = <Node extends z.ZodType>(node: Node) => nodes(node).extend({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) });
const inRepository = z.object({ nameWithOwner: z.string() });
// `null` : un compte supprimé.
const authorSchema = z.object({ __typename: z.string(), login: z.string() }).nullable();
const messageSchema = z.object({ author: authorSchema, body: z.string() });
const instructionsSchema = z.object({ text: z.string().nullish() }).nullable();

const issueSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  labels: nodes(z.object({ name: z.string() })),
  parent: z.object({ number: z.number(), repository: inRepository }).nullable(),
  subIssuesSummary: z.object({ total: z.number() }),
  blockedBy: nodes(z.object({ number: z.number(), url: z.string(), state: z.string(), repository: inRepository })),
  comments: nodes(messageSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const pullRequestSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  isDraft: z.boolean(),
  mergeable: z.string(),
  // `null` : aucune CI.
  commits: nodes(z.object({ commit: z.object({ statusCheckRollup: z.object({ state: z.string() }).nullable() }) })),
  closingIssuesReferences: nodes(z.object({ number: z.number(), repository: inRepository })),
  reviews: nodes(z.object({ author: authorSchema, state: z.enum(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]) })),
  updatedAt: z.string(),
});
const projectSchema = z.object({
  viewer: z.object({ login: z.string() }),
  repository: z.object({
    nameWithOwner: z.string(),
    agents: instructionsSchema,
    claude: instructionsSchema,
    issues: page(issueSchema).optional(),
    pullRequests: page(pullRequestSchema).optional(),
  }),
});
const discussionSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      reviewThreads: nodes(z.object({ isResolved: z.boolean(), comments: nodes(messageSchema.extend({ state: z.string() })) })),
      reviews: nodes(messageSchema.extend({ url: z.string(), state: z.string() })),
      comments: nodes(messageSchema.extend({ url: z.string() })),
    }),
  }),
});
const closedSubTicketsSchema = z.object({
  repository: inRepository.extend({
    issue: z.object({ subIssues: nodes(issueSchema.pick({ number: true, title: true, url: true, labels: true }).extend({ state: z.string(), repository: inRepository })) }),
  }),
});
const closable = { closedAt: z.string().nullable(), repository: inRepository };
const foundSchema = z.discriminatedUnion("__typename", [
  issueSchema.pick({ number: true, title: true, url: true, labels: true, parent: true }).extend({ __typename: z.literal("Issue"), ...closable }),
  pullRequestSchema.pick({ number: true, title: true, url: true, closingIssuesReferences: true }).extend({ __typename: z.literal("PullRequest"), ...closable }),
]);
/** `null` : un numéro introuvable. */
const numbersSchema = z.object({ repository: z.record(z.string(), foundSchema.nullable()) });
/** Ce que `gh` écrit quand GitHub refuse : des erreurs GraphQL, ou un message seul. */
const refusalSchema = z.object({ message: z.string().default(""), errors: z.array(z.object({ type: z.string().default(""), path: z.array(z.unknown()).default([]), message: z.string().default("") })).default([]) });

const LAST_REVIEWS = { APPROVED: "approved", CHANGES_REQUESTED: "changesRequested", DISMISSED: "dismissed" } as const;

class ReadError extends Error {
  constructor(readonly failure: ProjectFailure) {
    super(failure);
  }
}

/** Les tickets et les pull requests ouverts de ce dépôt, tous ou aucun : un échec, d'où qu'il vienne, se dit. */
export const readProject = (repository: Repository, signal: AbortSignal): Promise<ProjectReading> => orFailure(readPages(repository, signal));

/** Les sous-tickets fermés de ces tickets, tous ou aucun, avec le même échec. */
export const readClosedSubTickets = (repository: Repository, mainTickets: number[], signal: AbortSignal): Promise<ClosedSubTicketsReading> => orFailure(readClosedSubIssues(repository, mainTickets, signal));

/** Les tickets et les pull requests de ces numéros, sans ceux qui sont introuvables, tous ou aucun, avec le même échec. */
export const readNumbers = (repository: Repository, numbers: number[], signal: AbortSignal): Promise<NumbersReading> => orFailure(readFound(repository, numbers, signal));

async function orFailure<Reading>(reading: Promise<Reading>): Promise<Reading | { kind: "failed"; failure: ProjectFailure }> {
  try {
    return await reading;
  } catch (cause) {
    if (cause instanceof ReadError) return { kind: "failed", failure: cause.failure };
    throw cause;
  }
}

async function readPages({ owner, name }: Repository, signal: AbortSignal): Promise<ProjectReading> {
  const tickets: Ticket[] = [];
  const pullRequests: PullRequest[] = [];
  const target = ["-f", `owner=${owner}`, "-f", `name=${name}`];
  // Le curseur de la page à lire, `undefined` quand il n'y en a plus ; la première n'en a pas.
  let ticketsAfter: string | null | undefined = null;
  let pullRequestsAfter: string | null | undefined = null;
  while (ticketsAfter !== undefined || pullRequestsAfter !== undefined) {
    const { viewer, repository }: z.infer<typeof projectSchema> = await query(projectSchema, PROJECT_QUERY, signal, [
      ...target,
      ...["-F", `withTickets=${ticketsAfter !== undefined}`, "-F", `withPullRequests=${pullRequestsAfter !== undefined}`],
      ...(ticketsAfter ? ["-f", `ticketsAfter=${ticketsAfter}`] : []),
      ...(pullRequestsAfter ? ["-f", `pullRequestsAfter=${pullRequestsAfter}`] : []),
    ]);
    if (![repository.agents, repository.claude].some((instructions) => followsFramework(instructions?.text ?? ""))) return { kind: "withoutFramework" };

    const { issues, pullRequests: opened, nameWithOwner } = repository;
    tickets.push(...(issues?.nodes ?? []).map((issue) => toTicket(issue, nameWithOwner, viewer.login)));
    for (const node of opened?.nodes ?? []) {
      const pullRequest = toPullRequest(node, nameWithOwner, viewer.login);
      if (needsDiscussion(pullRequest)) pullRequest.discussion = await readDiscussion([...target, "-F", `number=${node.number}`], viewer.login, signal);
      pullRequests.push(pullRequest);
    }
    ticketsAfter = nextPage(issues);
    pullRequestsAfter = nextPage(opened);
  }
  return { kind: "read", tickets, pullRequests };
}

async function readClosedSubIssues({ owner, name }: Repository, mainTickets: number[], signal: AbortSignal): Promise<ClosedSubTicketsReading> {
  const tickets: Extract<ClosedSubTicketsReading, { kind: "read" }>["tickets"] = [];
  for (const mainTicket of mainTickets) {
    const { nameWithOwner, issue } = (await query(closedSubTicketsSchema, CLOSED_SUB_TICKETS_QUERY, signal, ["-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${mainTicket}`])).repository;
    const closed = issue.subIssues.nodes.filter(({ state, repository }) => state === "CLOSED" && repository.nameWithOwner === nameWithOwner);
    tickets.push(...closed.map(({ number, title, url, labels }) => ({ number, title, url, kind: readLabels(labels.nodes.map(({ name }) => name)).kind })));
  }
  return { kind: "read", tickets };
}

async function readFound({ owner, name }: Repository, numbers: number[], signal: AbortSignal): Promise<NumbersReading> {
  const found: TicketOrPullRequest[] = [];
  const possible = numbers.filter((number) => number > 0 && number <= MAX_NUMBER);
  for (let start = 0; start < possible.length; start += NUMBERS_PER_QUERY) {
    const { repository } = await query(numbersSchema, numbersQuery(possible.slice(start, start + NUMBERS_PER_QUERY)), signal, ["-f", `owner=${owner}`, "-f", `name=${name}`]);
    found.push(...Object.values(repository).flatMap((node) => (node === null ? [] : toTicketOrPullRequest(node))));
  }
  return { kind: "read", found };
}

const nextPage = (page: { pageInfo: { hasNextPage: boolean; endCursor: string | null } } | undefined) => (page?.pageInfo.hasNextPage ? (page.pageInfo.endCursor ?? undefined) : undefined);

/** La réponse de GitHub à cette requête, ou la raison de son absence. */
async function query<Data>(schema: z.ZodType<Data>, text: string, signal: AbortSignal, variables: string[]): Promise<Data> {
  const { stdout, failureIfUnreadable } = await runGh(["api", "graphql", "-f", `query=${text}`, ...variables], signal);
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new ReadError(failureIfUnreadable);
  }
  const refusal = refusalSchema.safeParse(json).data ?? { message: "", errors: [] };
  const { message } = refusal;
  // Introuvable dans le dépôt, un numéro laisse sa place vide : au schéma de dire s'il l'accepte.
  const errors = refusal.errors.filter(({ type, path }) => !(type === "NOT_FOUND" && path.length > 1));
  if (errors.some(({ type }) => type === "RATE_LIMITED") || /rate limit/i.test(message)) throw new ReadError("quotaExhausted");
  if (errors.some(({ type }) => type === "NOT_FOUND")) throw new ReadError("repositoryNotFound");
  const response = schema.safeParse((json as { data?: unknown } | null)?.data);
  if (errors.length > 0 || !response.success) throw new ReadError(failureIfUnreadable);
  return response.data;
}

/** L'agent se reconnaît à son texte même sous le compte de l'humain ; l'humain est le compte de `gh`. */
function authorOf({ author, body }: z.infer<typeof messageSchema>, humanLogin: string): Author {
  if (author?.__typename === "Bot" || isAgentText(body)) return "agent";
  return author?.login === humanLogin ? "human" : "other";
}

/** Un parent ou un ticket fermé d'un autre dépôt ne compte pas. */
const parentIn = (repository: string, parent: z.infer<typeof issueSchema>["parent"]) => (parent?.repository.nameWithOwner === repository ? parent.number : null);
const closedIn = (repository: string, { nodes }: z.infer<typeof pullRequestSchema>["closingIssuesReferences"]) =>
  nodes.filter((ticket) => ticket.repository.nameWithOwner === repository).map(({ number }) => number);

function toTicketOrPullRequest(node: z.infer<typeof foundSchema>): TicketOrPullRequest {
  const { number, title, url, repository } = node;
  const known = { number, title, url, closedAt: node.closedAt === null ? null : Date.parse(node.closedAt) };
  if (node.__typename === "PullRequest") return { type: "pullRequest", ...known, closes: closedIn(repository.nameWithOwner, node.closingIssuesReferences) };
  return { type: "ticket", ...known, kind: readLabels(node.labels.nodes.map(({ name }) => name)).kind, parent: parentIn(repository.nameWithOwner, node.parent) };
}

function toTicket(issue: z.infer<typeof issueSchema>, repository: string, humanLogin: string): Ticket {
  const { number, title, url, parent } = issue;
  return {
    number,
    title,
    url,
    ...readLabels(issue.labels.nodes.map(({ name }) => name)),
    parent: parentIn(repository, parent),
    subTicketCount: issue.subIssuesSummary.total,
    blockers: issue.blockedBy.nodes.map((blocker) => ({
      reference: `${blocker.repository.nameWithOwner === repository ? "" : blocker.repository.nameWithOwner}#${blocker.number}`,
      url: blocker.url,
      open: blocker.state === "OPEN",
    })),
    lastCommentByHuman: issue.comments.nodes.some((comment) => authorOf(comment, humanLogin) === "human"),
    openedAt: Date.parse(issue.createdAt),
    updatedAt: Date.parse(issue.updatedAt),
  };
}

function toPullRequest(node: z.infer<typeof pullRequestSchema>, repository: string, humanLogin: string): PullRequest {
  const { number, title, url } = node;
  const lastReview = node.reviews.nodes.filter(({ author }) => author?.login === humanLogin).at(-1);
  return {
    number,
    title,
    url,
    draft: node.isDraft,
    // UNKNOWN : GitHub calcule encore, la lecture suivante le dira.
    conflicting: node.mergeable === "CONFLICTING",
    ciFailing: node.commits.nodes.some(({ commit }) => ["FAILURE", "ERROR"].includes(commit.statusCheckRollup?.state ?? "")),
    closes: closedIn(repository, node.closingIssuesReferences),
    lastReview: lastReview ? LAST_REVIEWS[lastReview.state] : null,
    discussion: null,
    updatedAt: Date.parse(node.updatedAt),
  };
}

async function readDiscussion(variables: string[], humanLogin: string, signal: AbortSignal): Promise<PullRequest["discussion"]> {
  const { reviewThreads, reviews, comments } = (await query(discussionSchema, DISCUSSION_QUERY, signal, variables)).repository.pullRequest;
  const answered = comments.nodes.filter((comment) => authorOf(comment, humanLogin) === "agent").map(({ body }) => answeredUrl(body));
  // GitHub rend aussi à l'humain la review qu'il écrit encore : elle n'est pas postée.
  const posted = ({ state }: { state: string }) => state !== "PENDING";
  // Une review sans texte ne porte que des fils, ou une réponse dans un fil.
  const messages = [...reviews.nodes.filter((review) => posted(review) && review.body.trim() !== ""), ...comments.nodes];
  return {
    reviewThreads: reviewThreads.nodes.map(({ isResolved, comments }) => {
      const last = comments.nodes.filter(posted).at(-1);
      return { resolved: isResolved, lastMessageBy: last ? authorOf(last, humanLogin) : "other" };
    }),
    messages: messages.map((message) => ({ by: authorOf(message, humanLogin), answered: answered.includes(message.url) })),
  };
}
