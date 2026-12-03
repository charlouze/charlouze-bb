// Le serveur du plugin Grilling : un adaptateur mince entre bb et le lecteur du grilling.
// Il lit le transcript et les réponses non envoyées, les donne au lecteur, et stocke ce que l'app lui confie.
// Il ne tient qu'une règle, parce qu'elle lit le timeline de bb : quel message de l'agent est terminé.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { VIEW_CHANGED } from "./channel";
import { answerSchema, readGrilling, unsentAnswerKeys, withUnsentAnswer, type GrillingView, type ThreadMessage } from "./grilling/reader";

const threadInput = z.object({ threadId: z.string().min(1) }).strict();
const seriesInput = threadInput.extend({ seriesId: z.string().min(1) }).strict();
const currentSeriesInput = threadInput.extend({ seriesIds: z.array(z.string().min(1)).min(1) }).strict();

// La vue ne passe le contrat que si elle est du JSON strict : on la décrit sans la redéfinir.
const viewOutput = z.custom<GrillingView>(() => true);

export const rpcContract = defineRpcContract({
  getView: { input: threadInput, output: viewOutput },
  saveAnswer: {
    input: seriesInput.extend({ number: z.number().int().positive(), answer: answerSchema }).strict(),
    output: z.null(),
  },
  clearSeries: { input: currentSeriesInput, output: z.null() },
});

interface ConversationRow {
  kind: string;
  role?: string;
  initiator?: string;
  messageSeq?: number;
  sourceSeqStart?: number;
  text?: string;
  workKind?: string;
  childRows?: ConversationRow[];
}

/**
 * Les messages de l'humain et de l'agent principal, dans l'ordre du thread.
 * Les lignes des sous-agents (sous une délégation) ne sont pas des messages du grilling.
 */
function toMessages(rows: ConversationRow[]): ThreadMessage[] {
  return rows.flatMap((row): ThreadMessage[] => {
    if (row.kind === "conversation" && typeof row.text === "string" && typeof row.messageSeq === "number") {
      if (row.role === "assistant") return [{ id: String(row.messageSeq), author: "agent", text: row.text }];
      if (row.role === "user" && row.initiator === "user") return [{ id: String(row.messageSeq), author: "human", text: row.text }];
      return [];
    }
    if (row.workKind === "delegation") return [];
    return toMessages(row.childRows ?? []);
  });
}

/** Le début le plus récent d'une ligne et de ses lignes filles, celles d'un sous-agent comprises. */
const lastStart = (row: ConversationRow): number =>
  Math.max(row.sourceSeqStart ?? -Infinity, ...(row.childRows ?? []).map(lastStart));

/**
 * Les messages terminés du thread : tous, sauf celui que l'agent écrit encore.
 * Un message est terminé dès que quelque chose le suit dans le thread, à toute profondeur, sous-agents compris :
 * tant que l'agent travaille, seul le dernier élément commencé du thread, s'il est un message de l'agent, est en cours d'écriture.
 */
export function finishedMessages(rows: ConversationRow[], agentWorking: boolean): ThreadMessage[] {
  // À égalité, la dernière ligne l'emporte : sans début connu, c'est la dernière du timeline.
  const latest = agentWorking
    ? rows.reduce<ConversationRow | undefined>((a, b) => (a === undefined || lastStart(b) >= lastStart(a) ? b : a), undefined)
    : undefined;
  const writing = latest?.kind === "conversation" && latest.role === "assistant" ? latest : undefined;
  return toMessages(rows.filter((row) => row !== writing));
}

async function readTimeline(bb: BbPluginApi, threadId: string): Promise<ConversationRow[]> {
  const pages: ConversationRow[][] = [];
  let before = null as { anchorId: string; anchorSeq: number } | null;
  do {
    const page = await bb.sdk.threads.timeline({
      threadId,
      segmentLimit: "100",
      ...(before === null ? {} : { beforeAnchorId: before.anchorId, beforeAnchorSeq: String(before.anchorSeq) }),
    });
    pages.unshift(page.rows as ConversationRow[]);
    before = page.timelinePage.olderCursor;
  } while (before !== null);
  return pages.flat();
}

type ThreadStatus = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["get"]>>["status"];
// Les statuts où l'agent peut encore écrire son dernier message ; thread.idle et thread.failed, abonnés plus bas, en signalent la fin.
const AGENT_WORKING: readonly ThreadStatus[] = ["active", "starting", "stopping"];

async function readView(bb: BbPluginApi, threadId: string): Promise<GrillingView> {
  const [rows, unsentAnswers, thread] = await Promise.all([
    readTimeline(bb, threadId),
    bb.sdk.threads.getPluginMetadata({ threadId }),
    bb.sdk.threads.get({ threadId }),
  ]);
  return readGrilling({ messages: finishedMessages(rows, AGENT_WORKING.includes(thread.status)), unsentAnswers });
}

export default async function plugin(bb: BbPluginApi) {
  const signal = (threadId: string) => bb.realtime.publish(VIEW_CHANGED, { threadId });

  bb.rpc.register(rpcContract, {
    getView: ({ threadId }) => readView(bb, threadId),
    async saveAnswer({ threadId, seriesId, number, answer }) {
      const stored = await bb.sdk.threads.getPluginMetadata({ threadId });
      await bb.sdk.threads.updatePluginMetadata({ threadId, set: withUnsentAnswer(stored, seriesId, number, answer) });
      signal(threadId);
      return null;
    },
    async clearSeries({ threadId, seriesIds }) {
      await bb.sdk.threads.updatePluginMetadata({ threadId, remove: unsentAnswerKeys(seriesIds) });
      signal(threadId);
      return null;
    },
  });

  const onThreadChange = ({ thread }: { thread: { id: string } }) => signal(thread.id);
  bb.events.on("thread.idle", onThreadChange);
  bb.events.on("thread.failed", onThreadChange);
  bb.events.on("experimental_thread.events", onThreadChange);
}
