// Le serveur du plugin Grilling : un adaptateur mince entre bb et le lecteur du grilling.
// Il lit le transcript et les réponses non envoyées, les donne au lecteur, et stocke ce que l'app lui confie, sans règle.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { VIEW_CHANGED } from "./channel";
import { answerSchema, readGrilling, unsentAnswerKeys, withUnsentAnswer, type GrillingView, type ThreadMessage } from "./grilling/reader";

const threadInput = z.object({ threadId: z.string().min(1) }).strict();
const seriesInput = threadInput.extend({ seriesId: z.string().min(1) }).strict();

// La vue ne passe le contrat que si elle est du JSON strict : on la décrit sans la redéfinir.
const viewOutput = z.custom<GrillingView>(() => true);

export const rpcContract = defineRpcContract({
  getView: { input: threadInput, output: viewOutput },
  saveAnswer: {
    input: seriesInput.extend({ number: z.number().int().positive(), answer: answerSchema }).strict(),
    output: z.null(),
  },
  clearSeries: { input: seriesInput, output: z.null() },
});

interface ConversationRow {
  kind: string;
  role?: string;
  initiator?: string;
  messageSeq?: number;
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
  return readGrilling({ messages: toMessages(rows), unsentAnswers, agentWorking: AGENT_WORKING.includes(thread.status) });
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
    async clearSeries({ threadId, seriesId }) {
      await bb.sdk.threads.updatePluginMetadata({ threadId, remove: unsentAnswerKeys(seriesId) });
      signal(threadId);
      return null;
    },
  });

  const onThreadChange = ({ thread }: { thread: { id: string } }) => signal(thread.id);
  bb.events.on("thread.idle", onThreadChange);
  bb.events.on("thread.failed", onThreadChange);
  bb.events.on("experimental_thread.events", onThreadChange);
}
