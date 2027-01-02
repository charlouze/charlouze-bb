// Le serveur du plugin Charlouze : il branche le dashboard, que sert `workstreams/server.ts`, et sert lui-même les séances.
// Pour elles, c'est un adaptateur mince entre bb et deux lecteurs, celui du grilling et celui de la revue guidée.
// Il lit le transcript, le fichier d'état et les métadonnées du plugin pour le thread, les donne aux lecteurs, et stocke, sous
// la forme que chaque lecteur lui rend, ce que l'app lui confie, la note de la fin du grilling et la review que l'entrée hôte lit.
// Il sert tout thread, quel que soit son provider, y injecte la consigne du grilling, et ne tient que deux règles, parce qu'elles
// lisent le timeline et les événements de bb : quel message de l'agent est terminé, et quand GitHub se lit.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { VIEW_CHANGED } from "./channel";
import { hostContract } from "./host-contract";
import {
  answerSchema,
  decisionRulesText,
  finishedPatch,
  readGrilling,
  seriesFormatText,
  signalsFinished,
  stateFileSchemaText,
  unsentAnswerPatch,
  unvalidatedTextPatch,
  type GrillingInput,
  type GrillingView,
} from "./grilling/reader";
import {
  postedReviewPatch,
  pullRequestUrlToRead,
  readGuidedReview,
  reviewEventSchema,
  reviewEventPatch,
  unsentVerdictSchema,
  unsentVerdictsPatch,
  verdictTextKindSchema,
  verdictTextPatch,
  type GithubReading,
  type GuidedReviewInput,
  type GuidedReviewView,
} from "./guided-review/reader";
import { AGENT_WORKING, type ThreadStatus } from "./lib/thread-status";
import { readSittingExpectation, type SittingExpectation } from "./sitting";
import type { MetadataPatch, ThreadMessage } from "./thread";
import { workstreamsRpcContract } from "./workstreams/rpc-contract";
import { serveWorkstreams } from "./workstreams/server";

const STATE_FILE = "grilling.json";

/**
 * La consigne du grilling (D22 et D23 de #13), injectée dans tout thread : le format des séries, le
 * schéma du fichier d'état et les règles des décisions viennent du lecteur.
 */
const GRILLING_INSTRUCTIONS = `Quand tu mènes un grilling (les séries de questions des skills \`grilling\` ou \`domain-modeling\`), le plugin Charlouze de bb lit tes séries dans le transcript. Tiens-en le format à la lettre, et tiens pour lui un fichier d'état.

Le format des séries :

${seriesFormatText}

Le fichier d'état : \`${STATE_FILE}\`, à la racine du dossier \`$BB_THREAD_STORAGE\`.

- Réécris-le en entier, en JSON, à chaque changement de ce qu'il contient : jamais de modification partielle.
- Il ne reprend ni les questions posées ni leurs réponses : le transcript seul en fait foi.
- Ni le grilling ni \`/to-spec\` n'en dépendent : ce que le grilling règle reste dans la conversation, comme sans bb.
- Hors grilling, ne le crée pas.

Quand y tenir les décisions et la fin du grilling :

${decisionRulesText}

Son schéma, en JSON Schema :

\`\`\`json
${stateFileSchemaText}
\`\`\``;

const threadInput = z.object({ threadId: z.string().min(1) }).strict();
const questionInput = threadInput.extend({ seriesId: z.string().min(1), number: z.number().int().positive() }).strict();
/** Un élément de la revue, et le message auquel répond ce qui s'enregistre. */
const itemInput = z.object({ key: z.string().regex(/^[EV]\d+$/), messageId: z.string().min(1) });

// Une vue ne passe le contrat que si elle est du JSON strict : on la décrit sans la redéfinir.
const viewOutput = z.custom<GrillingView>(() => true);
const guidedReviewOutput = z.custom<GuidedReviewView>(() => true);

export const rpcContract = defineRpcContract({
  getView: { input: threadInput, output: viewOutput },
  getGuidedReview: { input: threadInput, output: guidedReviewOutput },
  saveAnswer: { input: questionInput.extend({ answer: answerSchema }).strict(), output: z.null() },
  saveUnvalidatedText: { input: questionInput.extend({ text: z.string() }).strict(), output: z.null() },
  saveVerdicts: {
    input: threadInput.extend({ verdicts: z.array(itemInput.extend({ verdict: unsentVerdictSchema }).strict()).min(1) }).strict(),
    output: z.null(),
  },
  saveVerdictText: { input: threadInput.extend({ ...itemInput.shape, kind: verdictTextKindSchema, text: z.string() }).strict(), output: z.null() },
  /** L'événement choisi pour la review, et le message qui montre la soumission. */
  saveReviewEvent: { input: threadInput.extend({ messageId: z.string().min(1), event: reviewEventSchema }).strict(), output: z.null() },
  ...workstreamsRpcContract,
});

interface ConversationRow {
  kind: string;
  role?: string;
  initiator?: string;
  messageSeq?: number;
  startedAt?: number;
  sourceSeqStart?: number;
  text?: string;
  workKind?: string;
  childRows?: ConversationRow[];
}

/**
 * Les messages de l'humain et de l'agent principal, dans l'ordre du thread.
 * Les lignes des sous-agents (sous une délégation) n'en sont pas.
 */
function toMessages(rows: ConversationRow[]): ThreadMessage[] {
  return rows.flatMap((row): ThreadMessage[] => {
    if (row.kind === "conversation" && typeof row.text === "string" && typeof row.messageSeq === "number" && typeof row.startedAt === "number") {
      const message = { id: String(row.messageSeq), text: row.text, startedAt: row.startedAt };
      if (row.role === "assistant") return [{ ...message, author: "agent" }];
      if (row.role === "user" && row.initiator === "user") return [{ ...message, author: "human" }];
      return [];
    }
    if (row.workKind === "delegation") return [];
    return toMessages(row.childRows ?? []);
  });
}

const startOf = (row: ConversationRow): number => row.sourceSeqStart ?? -Infinity;

/**
 * Les messages terminés du thread : tous, sauf celui que l'agent écrit encore.
 * Un message est terminé dès qu'une entrée de premier niveau le suit dans le thread : message, appel d'outil, délégation.
 * Les lignes filles d'une délégation ne sont pas des entrées du thread.
 * La dernière entrée commencée du thread, si elle est un message de l'agent, est en cours d'écriture tant que l'agent l'écrit ;
 * elle est terminée dès que l'agent a fini de l'écrire et s'est arrêté, même si un sous-agent en arrière-plan travaille encore.
 */
export function finishedMessages(rows: ConversationRow[], agentWriting: boolean): ThreadMessage[] {
  // À égalité, la dernière ligne l'emporte : sans début connu, c'est la dernière du timeline.
  const latest = agentWriting
    ? rows.reduce<ConversationRow | undefined>((a, b) => (a === undefined || startOf(b) >= startOf(a) ? b : a), undefined)
    : undefined;
  const writing = latest?.kind === "conversation" && latest.role === "assistant" ? latest : undefined;
  return toMessages(rows.filter((row) => row !== writing));
}

async function readTimeline(bb: BbPluginApi, threadId: string, options: { includeNestedRows?: "true" } = {}): Promise<ConversationRow[]> {
  const pages: ConversationRow[][] = [];
  let before = null as { anchorId: string; anchorSeq: number } | null;
  do {
    const page = await bb.sdk.threads.timeline({
      threadId,
      segmentLimit: "100",
      ...options,
      ...(before === null ? {} : { beforeAnchorId: before.anchorId, beforeAnchorSeq: String(before.anchorSeq) }),
    });
    pages.unshift(page.rows as ConversationRow[]);
    before = page.timelinePage.olderCursor;
  } while (before !== null);
  return pages.flat();
}

/** Le contenu du fichier d'état du thread, ou `null` quand il est absent ou ne se lit pas. */
async function readStateFileContent(bb: BbPluginApi, threadId: string): Promise<string | null> {
  try {
    const { hostId, storageRootPath } = await bb.sdk.threads.storageLocation({ threadId });
    const separator = storageRootPath.includes("\\") ? "\\" : "/";
    const file = await bb.sdk.files.read({ hostId, path: `${storageRootPath}${separator}${STATE_FILE}` });
    return file.contentEncoding === "base64" ? Buffer.from(file.content, "base64").toString("utf8") : file.content;
  } catch {
    // Absent ou illisible, le fichier compte comme absent : l'onglet garde ce que dit le transcript.
    return null;
  }
}

// Les événements de tour qui disent si l'agent principal écrit ; `turn/mainRun/updated` n'est documenté que par son schéma.
const TURN_EVENTS = ["turn/started", "turn/input/accepted", "turn/mainRun/updated"] as const;
type TurnEvent = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["events"]["list"]>>[number];

/**
 * L'agent écrit tant que le thread travaille et que son dernier événement de tour n'est pas l'arrêt de l'agent principal
 * (`turn/mainRun/updated` à `idle`), qu'un sous-agent en arrière-plan peut suivre sans que le thread cesse de travailler.
 * Sans cet arrêt, que Codex ne signale pas, ou sans dernier événement, l'agent écrit : le message en cours n'est lu qu'à la
 * fin du travail du thread.
 */
function agentWriting(status: ThreadStatus, lastTurnEvent: TurnEvent | null): boolean {
  if (!AGENT_WORKING.includes(status)) return false;
  return !(lastTurnEvent?.type === "turn/mainRun/updated" && lastTurnEvent.data.state === "idle");
}

/**
 * Le dernier événement de tour du thread, ou `null` quand il n'y en a pas ou que le journal ne se lit pas :
 * l'agent compte alors comme écrivant, et le message en cours n'est lu qu'à la fin du travail du thread.
 */
async function readLastTurnEvent(bb: BbPluginApi, threadId: string): Promise<TurnEvent | null> {
  try {
    const [last] = await bb.sdk.threads.events.list({ threadId, types: TURN_EVENTS, order: "desc", limit: "1" });
    return last ?? null;
  } catch {
    return null;
  }
}

/** Le texte des messages qui attendent dans la file de bb. */
async function readQueuedMessages(bb: BbPluginApi, threadId: string): Promise<string[]> {
  const queued = await bb.sdk.threads.queuedMessages.list({ threadId });
  return queued.map(({ content }) => content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"));
}

/** Les messages terminés d'un thread dont le statut est `status`. */
async function readMessages(bb: BbPluginApi, threadId: string, status: ThreadStatus): Promise<ThreadMessage[]> {
  const [rows, lastTurnEvent] = await Promise.all([
    readTimeline(bb, threadId),
    AGENT_WORKING.includes(status) ? readLastTurnEvent(bb, threadId) : null,
  ]);
  return finishedMessages(rows, agentWriting(status, lastTurnEvent));
}

/** Ce que les deux lecteurs lisent du thread. */
async function readThread(bb: BbPluginApi, threadId: string): Promise<GuidedReviewInput> {
  const thread = await bb.sdk.threads.get({ threadId });
  const [messages, metadata, queuedMessages] = await Promise.all([
    readMessages(bb, threadId, thread.status),
    bb.sdk.threads.getPluginMetadata({ threadId }),
    thread.queuedMessageCount > 0 ? readQueuedMessages(bb, threadId) : [],
  ]);
  return { messages, metadata, agentWorking: AGENT_WORKING.includes(thread.status), queuedMessages };
}

/** Ce que le lecteur du grilling lit du thread. */
async function readInput(bb: BbPluginApi, threadId: string): Promise<GrillingInput> {
  const [thread, stateFileContent] = await Promise.all([readThread(bb, threadId), readStateFileContent(bb, threadId)]);
  return { ...thread, stateFileContent };
}

/** Ce qu'une séance attend de l'humain dans ce thread. Seule la fin d'un grilling demande le fichier d'état : sans série en cours, il ne se lit pas. */
async function readThreadExpectation(bb: BbPluginApi, threadId: string): Promise<SittingExpectation> {
  const thread = await readThread(bb, threadId);
  const expectation = readSittingExpectation(thread);
  return expectation.currentSeries === null ? expectation : readSittingExpectation({ ...thread, stateFileContent: await readStateFileContent(bb, threadId) });
}

export default async function plugin(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({ contract: hostContract });
  /** La lecture de GitHub en cours, par thread : l'agent vient de s'y arrêter. */
  const reviewReadings = new Map<string, Promise<void>>();
  const signal = (threadId: string) => bb.realtime.publish(VIEW_CHANGED, { threadId });

  /** Écrit sans rien relire : bb fusionne le changement avec ce qui est stocké. */
  const patchMetadata = async (threadId: string, patch: MetadataPatch) => {
    await bb.sdk.threads.updatePluginMetadata({ threadId, ...patch });
    signal(threadId);
    void workstreams.sittingChanged(threadId);
    return null;
  };
  const workstreams = serveWorkstreams(
    bb,
    {
      readRemote: (path, hostId) => host.call("readRemote", { path }, { hostId }),
      readProject: (repository, hostId) => host.call("readProject", repository, { hostId }),
      readClosedSubTickets: (repository, mainTickets, hostId) => host.call("readClosedSubTickets", { repository, mainTickets }, { hostId }),
      readNumbers: (repository, numbers, hostId) => host.call("readNumbers", { repository, numbers }, { hostId }),
    },
    // Codex replie ses tours terminés, et avec eux les commandes de l'agent.
    (threadId) => readTimeline(bb, threadId, { includeNestedRows: "true" }),
    (threadId) => readThreadExpectation(bb, threadId),
  );

  bb.rpc.register(rpcContract, {
    getView: async ({ threadId }) => readGrilling(await readInput(bb, threadId)),
    getGuidedReview: async ({ threadId }) => readGuidedReview({ ...(await readThread(bb, threadId)), readingReviews: reviewReadings.has(threadId) }),
    saveAnswer: ({ threadId, seriesId, number, answer }) => patchMetadata(threadId, unsentAnswerPatch(seriesId, number, answer)),
    saveUnvalidatedText: ({ threadId, seriesId, number, text }) => patchMetadata(threadId, unvalidatedTextPatch(seriesId, number, text)),
    saveVerdicts: ({ threadId, verdicts }) => patchMetadata(threadId, unsentVerdictsPatch(verdicts)),
    saveVerdictText: ({ threadId, key, kind, messageId, text }) => patchMetadata(threadId, verdictTextPatch(key, kind, messageId, text)),
    saveReviewEvent: ({ threadId, messageId, event }) => patchMetadata(threadId, reviewEventPatch({ messageId, event })),
    ...workstreams.handlers,
  });

  bb.agents.configure(() => ({ tools: [], skills: [], instructions: GRILLING_INSTRUCTIONS }));

  /** Les reviews de cette pull request, lues par `gh` sur la machine du thread ; un échec, d'où qu'il vienne, se dit. */
  const readReviews = async (threadId: string, pullRequestUrl: string): Promise<GithubReading> => {
    try {
      const { environmentId } = await bb.sdk.threads.get({ threadId });
      if (environmentId === null) throw new Error("le thread n'a pas d'environnement");
      const { hostId } = await bb.sdk.environments.get({ environmentId });
      return await host.call("readReviews", { pullRequestUrl }, { hostId });
    } catch (cause) {
      bb.log.warn(`Reviews illisibles : ${cause instanceof Error ? cause.message : String(cause)}`);
      return { kind: "failed", failure: "unknown" };
    }
  };
  const onThreadChange = ({ thread }: { thread: { id: string } }) => signal(thread.id);
  /** Le lecteur dit quelle pull request lire sur GitHub, et ce qu'il faut en garder. */
  const notePostedReview = async (threadId: string) => {
    const input = await readThread(bb, threadId);
    const pullRequestUrl = pullRequestUrlToRead(input);
    if (pullRequestUrl !== null) await patchMetadata(threadId, postedReviewPatch(input, await readReviews(threadId, pullRequestUrl)));
  };
  // Une lecture attend la précédente du même thread, dont le résultat arriverait sinon après le sien. L'app est prévenue une fois
  // la lecture notée comme en cours, puis par ce qu'elle stocke ou par son échec.
  const onStop = ({ thread: { id } }: { thread: { id: string } }) => {
    const reading = (reviewReadings.get(id) ?? Promise.resolve()).then(async () => {
      const failure = await notePostedReview(id).then(() => null, String);
      if (reviewReadings.get(id) === reading) reviewReadings.delete(id);
      if (failure === null) return;
      bb.log.warn(`Review postée non notée : ${failure}`);
      signal(id);
    });
    reviewReadings.set(id, reading);
    signal(id);
    return reading;
  };
  bb.events.on("thread.idle", onStop);
  bb.events.on("thread.failed", onStop);
  bb.events.on("experimental_thread.events", onThreadChange);
  // La fin du grilling se note quand l'agent s'arrête ; le lecteur dit s'il y a une note à écrire.
  const noteFinished = async ({ thread }: { thread: { id: string } }) => {
    // Hors d'une fin signalée, pas de seconde lecture du thread entier, que `onStop` lit déjà.
    if (!signalsFinished(await readStateFileContent(bb, thread.id))) return;
    const patch = finishedPatch(await readInput(bb, thread.id));
    if (patch !== null) await patchMetadata(thread.id, patch);
  };
  bb.events.on("thread.idle", noteFinished);
  bb.events.on("thread.failed", noteFinished);
  // Le retrait d'un message en file n'écrit rien dans le thread : sans ce signal, un envoi retiré agent arrêté resterait en cours.
  bb.events.on("message.cancelled", ({ entry }) => signal(entry.threadId));
}
