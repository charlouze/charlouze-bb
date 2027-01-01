// Le lecteur de la revue guidée : pur, sans rien de bb. Il lit les messages du thread, élément par élément, et rend la vue de
// la revue, que l'app affiche sans rien recalculer. `format.ts` lit pour lui ce que l'agent présente.
// Il décide aussi quelle pull request lire sur GitHub, et quelle review y est celle de la soumission.
// Il tient enfin la forme sous laquelle les verdicts non envoyés, le texte pas encore validé, l'événement choisi et les
// reviews postées sont stockés, et écrit le message des verdicts et celui qui fait poster la review là où il les relit.
import { z } from "zod";
import { ghFailureSchema } from "../lib/gh-failure";
import type { MetadataPatch, ThreadMessage } from "../thread";
import {
  isManualCheck,
  REVIEW_EVENT_NAMES,
  reviewEventSchema,
  splitAgentMessage,
  type PresentedFullItem,
  type PresentedItem,
  type PresentedTrivialItem,
  type PresentedUnreadableItem,
  type ReviewEvent,
  type ShownSubmission,
} from "./format";

export { isManualCheck, REVIEW_EVENT_NAMES, reviewEventSchema };
export type { DesignChoice, DiffLine, ExcerptRow, LabelledText, Note, NotePart, Outcome, ProposedVerdict, ReviewEvent, Ticket } from "./format";

export interface GuidedReviewInput {
  messages: ThreadMessage[];
  /** Les métadonnées du plugin pour le thread, telles que stockées, sans garantie de forme. */
  metadata?: unknown;
  /** Vrai tant que l'agent travaille : son tour n'est pas fini. */
  agentWorking?: boolean;
  /** Le texte de chaque message qui attend dans la file de bb. */
  queuedMessages?: string[];
  /** Vrai pendant que le serveur lit la pull request sur GitHub, une fois l'agent arrêté. */
  readingReviews?: boolean;
}

const requiredText = z.string().refine((text) => text.trim() !== "");
/**
 * Un verdict non envoyé : le verdict proposé adopté, ou, sur un élément jugé sur le diff, un « ok » que l'agent ne proposait pas ou
 * une demande écrite par l'humain ; sur une vérification manuelle, sa réussite, son échec ou son report, dont le texte peut être vide.
 */
export const unsentVerdictSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("adopted") }).strict(),
  z.object({ kind: z.literal("ok") }).strict(),
  z.object({ kind: z.literal("changeRequest"), text: requiredText }).strict(),
  z.object({ kind: z.literal("passed") }).strict(),
  z.object({ kind: z.literal("failed"), text: requiredText }).strict(),
  z.object({ kind: z.literal("postponed"), text: z.string() }).strict(),
]);
export type UnsentVerdict = z.infer<typeof unsentVerdictSchema>;

/** Les verdicts que l'humain écrit : une demande, un échec, la raison d'un report. */
export const verdictTextKindSchema = z.enum(["changeRequest", "failed", "postponed"]);
export type VerdictTextKind = z.infer<typeof verdictTextKindSchema>;

/** Pourquoi les reviews de la pull request ne se lisent pas : l'échec de `gh`, ou la pull request introuvable. */
export const readFailureSchema = z.enum([...ghFailureSchema.options, "pullRequestNotFound"]);
export type ReadFailure = z.infer<typeof readFailureSchema>;

/** Ce que rend une lecture de la pull request sur GitHub : le compte connecté et les reviews qui y sont postées, par n'importe qui, ou l'échec. */
export const githubReadingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("read"),
    account: z.string(),
    reviews: z.array(
      z.object({
        /** `null` quand le compte n'existe plus. */
        author: z.string().nullable(),
        /** En millisecondes Unix, comme l'heure d'un message. */
        postedAt: z.number(),
        url: z.string(),
        /** `dismissed` : révoquée, son événement est perdu. */
        event: z.union([reviewEventSchema, z.literal("dismissed")]),
      }),
    ),
  }),
  z.object({ kind: z.literal("failed"), failure: readFailureSchema }),
]);
export type GithubReading = z.infer<typeof githubReadingSchema>;

/** Un verdict tel qu'un message le porte : ce qu'il vaut, et ce qui y est écrit. */
export interface WrittenVerdict {
  kind: "ok" | "changeRequest" | "failed" | "postponed";
  text: string;
}

interface ReviewItemBase {
  /** Le dernier verdict que l'humain a envoyé. */
  sentVerdict: WrittenVerdict | null;
  /** Le verdict que l'humain a donné sans l'avoir encore envoyé, tel qu'il partira. */
  unsentVerdict: WrittenVerdict | null;
  /** Vrai quand son verdict est envoyé, qu'un envoi l'a accepté s'il est trivial, ou qu'une soumission montrée après lui l'a clos, en suspens ou non. */
  judged: boolean;
  /** Vrai quand l'humain l'a mis en suspens sans le juger depuis : il n'attend pas de verdict, jusqu'à ce que l'agent le présente de nouveau ou que l'humain rouvre le trivial. */
  onHold: boolean;
  /** De quoi juger l'élément, ou `null` quand il ne se juge pas : trivial, ou déjà jugé. */
  judging: Judging | null;
  /** Les échanges que l'humain peut ouvrir sur l'élément, `null` pour les autres. */
  exchanges: Record<ExchangeKind, Exchange | null>;
  /** La dernière réponse de l'agent à un échange sur l'élément. */
  agentReply: string | null;
}

/** Demander des détails, dire que l'environnement ne permet pas une vérification manuelle, ou rouvrir un trivial. */
export type ExchangeKind = "details" | "environmentBlocked" | "reopening";

/** Un message sur un élément, qui part aussitôt et ne le juge pas. */
export interface Exchange {
  /** Le message, que `composeExchange` complète d'une précision. */
  message: string;
  /** Ce qui désigne cet envoi dans le thread : il change dès qu'un échange sur l'élément arrive. */
  sendingId: string;
  /** Vrai tant que le message peut encore arriver : l'agent travaille, ou le message attend dans la file. */
  canArrive: boolean;
  /** Vrai quand le message attend dans la file. */
  queued: boolean;
}

export interface Judging {
  /** Le message auquel le verdict répond, à enregistrer avec lui. */
  messageId: string;
  /** Le message auquel les textes de `verdictTexts` répondent, à enregistrer avec eux : le même jusqu'à l'envoi, même quand `messageId` change. */
  verdictTextMessageId: string;
  /** Le texte de l'humain pour chaque verdict qui en porte un, validé ou non ; vide quand il n'en a pas écrit. */
  verdictTexts: Record<VerdictTextKind, string>;
  /** L'élément à ouvrir une fois celui-ci jugé, ou `null`. */
  openedByVerdict: string | null;
  /** L'élément à ouvrir une fois celui-ci adopté avec tous les « ok » de son paquet, ou `null`. */
  openedByAdoption: string | null;
}

/** Un élément présenté en entier. */
export interface FullItem extends ReviewItemBase, PresentedFullItem {}

/** Un élément trivial, avec la raison de l'agent. */
export interface TrivialItem extends ReviewItemBase, PresentedTrivialItem {
  /** Vrai quand l'humain l'a rouvert : les verdicts attendent que l'agent le présente en entier. */
  reopened: boolean;
  /** Vrai quand l'envoi des verdicts l'accepte : ni jugé, ni rouvert, ni en suspens. */
  acceptedBySending: boolean;
  /** Vrai quand son en-tête nomme ce qui couvre son choix de conception. */
  coveredDesignChoice: boolean;
}

/** Un élément dont seul le numéro se lit, montré en texte brut. */
export interface UnreadableItem extends ReviewItemBase, PresentedUnreadableItem {}

export type ReviewItem = FullItem | TrivialItem | UnreadableItem;

/** La ligne de la revue : combien d'éléments ont un verdict, envoyé ou non, parmi ceux qui en attendent un, combien de triviaux restent, et combien d'éléments, triviaux compris, sont en suspens. */
export interface ReviewLine {
  verdictCount: number;
  expectedCount: number;
  trivialCount: number;
  onHoldCount: number;
}

/** L'envoi des verdicts. */
export interface VerdictSending {
  /** Ce qui désigne cet envoi dans le thread : il change dès qu'un message de verdicts arrive. */
  sendingId: string;
  /** Le message à envoyer, ou `null` tant qu'il manque un verdict, qu'un trivial rouvert n'est pas présenté en entier ou qu'il n'y a rien à envoyer. */
  message: string | null;
  /** Combien d'éléments, hors triviaux, attendent encore un verdict. */
  missingCount: number;
  /** Combien de triviaux rouverts attendent que l'agent les présente en entier. */
  reopenedTrivialCount: number;
  unsentCount: number;
  /** Combien de triviaux l'envoi accepte. */
  acceptedTrivialCount: number;
  /** Combien d'entre eux portent sur un choix de conception, couvert ou non. */
  acceptedDesignChoiceCount: number;
  /** Vrai tant qu'un message de verdicts peut encore arriver : l'agent travaille, ou le message attend dans la file. */
  canArrive: boolean;
  /** Vrai quand le message de ces verdicts attend dans la file, même si l'app ne le sait plus ou si un autre message de verdicts est arrivé avant. */
  queued: boolean;
}

/** Ce que fait l'agent tant que la review est attendue. */
export type AwaitedKind = "posting" | "replying";

/**
 * Où en est la review : à poster ; attendue, tant que l'agent la poste (`posting`, sur le message qui la fait poster) ou répond à
 * un autre message de l'humain qui suit la soumission (`replying`) ; d'état inconnu, quand GitHub ne se lit pas ou n'est pas lu
 * depuis ce message (`notRead`) ; ou postée, sans événement quand elle était déjà révoquée à la lecture.
 */
export type Posting =
  | { kind: "toPost" }
  | { kind: "awaited"; agentIs: AwaitedKind }
  | { kind: "unread"; failure: ReadFailure | "notRead" }
  | ({ kind: "posted" } & PostedReview);

export interface PostedReview {
  event: ReviewEvent | null;
  url: string;
}

/** La review, telle que l'agent la montre avant de la poster, puis postée. */
export interface Submission extends Pick<ShownSubmission, "pullRequest" | "body" | "outcomes" | "resolvedCount" | "checkedCount"> {
  /** Le message de l'agent qui la montre, à enregistrer avec l'événement choisi. */
  messageId: string;
  /** L'événement choisi par l'humain ou, à défaut, celui que propose l'agent. */
  event: ReviewEvent;
  /** Faux quand la review porte une demande ou un échec. */
  approvable: boolean;
  posting: Posting;
  /** Vrai quand la review est postée et que l'humain a écrit depuis : la ligne de la revue n'a plus rien à dire. */
  lineHidden: boolean;
  /** L'envoi du message qui la fait poster, suivi comme celui des verdicts ; sans message quand elle n'est pas à poster. `sendingId` change aussi quand l'agent la montre de nouveau. */
  sending: Pick<VerdictSending, "sendingId" | "message" | "canArrive" | "queued">;
}

/**
 * Où en est la revue guidée : pas ouverte, tant que l'agent n'a ni présenté d'élément ni montré de soumission ; au jugement, tant
 * qu'un élément y est ouvert ; puis à la soumission, même une fois sa review postée.
 */
export type GuidedReviewStage = { kind: "notOpened" } | { kind: "judging"; reviewLine: ReviewLine } | { kind: "submission"; submission: Submission };

/** La vue de la revue guidée d'un thread. Chaque liste suit l'ordre où l'agent a présenté ses éléments pour la première fois. */
export interface GuidedReviewView {
  stage: GuidedReviewStage;
  /** Les choix de conception présentés en entier, quel que soit leur verdict proposé. */
  fullDesignChoices: FullItem[];
  /** Les autres demandes proposées, et les éléments sans verdict proposé. */
  proposedChangeRequests: (FullItem | UnreadableItem)[];
  proposedOks: FullItem[];
  /** Par paquet, les « ok » proposés sans verdict, que l'humain peut adopter ensemble. */
  adoptableOks: Record<"fullDesignChoices" | "proposedOks", FullItem[]>;
  coveredDesignChoices: TrivialItem[];
  /** Les triviaux qui ne sont pas des choix de conception couverts. */
  otherTrivialItems: TrivialItem[];
  manualChecks: (FullItem | UnreadableItem)[];
  /** L'élément à ouvrir quand l'humain ouvre la revue : le premier, choix de conception présenté en entier, puis demande proposée, puis vérification manuelle, qui attend un verdict. */
  firstOpened: string | null;
  sending: VerdictSending;
}

/** Tous les éléments de la vue, liste après liste. */
export const itemsOf = ({
  fullDesignChoices,
  proposedChangeRequests,
  proposedOks,
  coveredDesignChoices,
  otherTrivialItems,
  manualChecks,
}: GuidedReviewView): ReviewItem[] => [
  ...fullDesignChoices,
  ...proposedChangeRequests,
  ...proposedOks,
  ...coveredDesignChoices,
  ...otherTrivialItems,
  ...manualChecks,
];

/** Ce que le thread dit d'un élément : sa dernière présentation, et ce qui l'a suivie. */
interface ItemHistory {
  presented: PresentedItem;
  sentVerdict: WrittenVerdict | null;
  onHold: boolean;
  /** Vrai quand une soumission a suivi sa dernière présentation. */
  closedBySubmission: boolean;
  /**
   * Les messages auxquels un verdict non envoyé peut encore répondre, le dernier étant celui d'un nouveau verdict : depuis eux, le
   * verdict proposé n'a pas changé, aucun verdict n'est parti et l'humain n'a pas laissé l'élément en suspens. Un verdict stocké
   * pour un autre message est périmé.
   */
  verdictMessageIds: string[];
  /** Le message auquel les textes pas encore validés répondent : le premier qui attend un verdict depuis le dernier envoi ou la dernière soumission. */
  verdictTextMessageId: string | null;
  /** Pour un élément trivial : accepté par un message de verdicts qui l'a suivi. */
  accepted: boolean;
  /** Pour un élément trivial : rouvert par l'humain, donc plus accepté par un envoi, jusqu'à sa présentation en entier. */
  reopened: boolean;
  /** Le dernier message de l'humain qui échange sur l'élément. */
  lastExchangeMessageId: string | null;
  agentReply: string | null;
}

/** Lit les messages du thread, dans leur ordre, et rend la vue de la revue guidée. */
export function readGuidedReview({
  messages,
  metadata,
  agentWorking = false,
  queuedMessages = [],
  readingReviews = false,
}: GuidedReviewInput): GuidedReviewView {
  const stored = storedValues(metadata);
  const threadHistories = readHistories(messages, stored);
  const histories = [...threadHistories.histories.values()];
  const activity = { agentWorking, queuedMessages, readingReviews };
  const items = histories.map((history) => reviewItemOf(history, threadHistories, stored, activity));
  const trivialItems = items.filter((item) => item.kind === "trivial");
  const lists = listsOf(items);
  const designChoicesThenChangeRequests = [...lists.fullDesignChoices, ...lists.proposedChangeRequests];
  linkToNext(designChoicesThenChangeRequests, lists.adoptableOks);
  linkToNext(lists.manualChecks, lists.adoptableOks);

  const open = items.filter((_, index) => !histories[index]!.closedBySubmission);
  const notOnHold = open.filter(({ onHold }) => !onHold);
  const expected = notOnHold.filter(({ kind }) => kind !== "trivial");
  const missingCount = expected.filter(isMissingVerdict).length;
  const unsent = items.filter(({ unsentVerdict }) => unsentVerdict !== null);
  const acceptable = trivialItems.filter(({ acceptedBySending }) => acceptedBySending);
  const reopenedTrivialCount = trivialItems.filter(({ judged, onHold }) => !judged && !onHold).length - acceptable.length;
  const lines = composeVerdictLines(unsent, acceptable);
  const reviewLine = {
    verdictCount: expected.length - missingCount,
    expectedCount: expected.length,
    trivialCount: notOnHold.length - expected.length,
    onHoldCount: open.length - notOnHold.length,
  };
  const { submission } = threadHistories;
  return {
    stage:
      open.length > 0
        ? { kind: "judging", reviewLine }
        : submission !== null
          ? { kind: "submission", submission: submissionOf(submission, threadHistories, stored, activity) }
          : { kind: "notOpened" },
    ...lists,
    firstOpened: [...designChoicesThenChangeRequests, ...lists.manualChecks].find(isMissingVerdict)?.key ?? null,
    sending: {
      sendingId: `verdicts-after/${threadHistories.lastVerdictMessageId ?? threadHistories.openingMessageId}`,
      message: missingCount > 0 || reopenedTrivialCount > 0 || lines.length === 0 ? null : lines.join("\n"),
      missingCount,
      reopenedTrivialCount,
      unsentCount: unsent.length,
      acceptedTrivialCount: acceptable.length,
      acceptedDesignChoiceCount: acceptable.filter(({ designChoice }) => designChoice !== null).length,
      canArrive: agentWorking || queuedMessages.some((text) => verdictLines(text).length > 0),
      queued: lines.length > 0 && queuedMessages.some((text) => lines.every((line) => text.split("\n").includes(line))),
    },
  };
}

/** Range les éléments : ceux jugés sur le diff dans le premier paquet qui leur convient, les vérifications manuelles à part. */
function listsOf(items: ReviewItem[]): Omit<GuidedReviewView, "stage" | "firstOpened" | "sending"> {
  const trivialItems = items.filter((item) => item.kind === "trivial");
  const nonTrivialItems = items.filter((item) => item.kind !== "trivial");
  const diffItems = nonTrivialItems.filter((item) => !isManualCheck(item));
  const fullDesignChoices = diffItems.filter((item) => item.kind === "full").filter(({ designChoice }) => designChoice !== null);
  const otherDiffItems = diffItems.filter((item) => item.kind === "unreadable" || item.designChoice === null);
  const proposedOks = otherDiffItems.filter(isProposedOk);
  return {
    fullDesignChoices,
    proposedChangeRequests: otherDiffItems.filter((item) => !isProposedOk(item)),
    proposedOks,
    adoptableOks: {
      fullDesignChoices: fullDesignChoices.filter(isProposedOk).filter(isMissingVerdict),
      proposedOks: proposedOks.filter(isMissingVerdict),
    },
    coveredDesignChoices: trivialItems.filter(({ coveredDesignChoice }) => coveredDesignChoice),
    otherTrivialItems: trivialItems.filter(({ coveredDesignChoice }) => !coveredDesignChoice),
    manualChecks: nonTrivialItems.filter(isManualCheck),
  };
}

/** Écrit, dans chaque élément à juger de la liste, ceux qu'ouvrent son verdict et son adoption : le suivant sans verdict, ou à défaut le premier laissé. */
function linkToNext(list: ReviewItem[], adoptableOks: GuidedReviewView["adoptableOks"]) {
  list.forEach(({ judging }, position) => {
    if (judging === null) return;
    const missing = [...list.slice(position + 1), ...list.slice(0, position)].filter(isMissingVerdict);
    judging.openedByVerdict = missing[0]?.key ?? null;
    judging.openedByAdoption = missing.find((item) => !adoptableOks.fullDesignChoices.some((ok) => ok === item))?.key ?? null;
  });
}

/** Ce qui se passe dans le thread au-delà de ses messages. */
type ThreadActivity = Required<Pick<GuidedReviewInput, "agentWorking" | "queuedMessages" | "readingReviews">>;

/** L'élément tel que la vue le montre ; `linkToNext` y ajoute ceux qu'ouvrent son verdict et son adoption, qui dépendent des autres. */
function reviewItemOf(
  history: ItemHistory,
  { openingMessageId }: Histories,
  stored: StoredValues,
  { agentWorking, queuedMessages }: ThreadActivity,
): ReviewItem {
  const { presented, sentVerdict, closedBySubmission, accepted, verdictMessageIds, verdictTextMessageId, lastExchangeMessageId, agentReply } = history;
  const queuedKeysIn = (pattern: RegExp) => queuedMessages.flatMap((text) => keysIn(text, pattern));
  const queuedReopening = queuedKeysIn(REOPENING_LINE).includes(presented.key);
  // Rouvert dès que le message est en file : les verdicts qui le suivraient accepteraient le trivial.
  const reopened = history.reopened || queuedReopening || queuedKeysIn(REPLIED_EXCHANGE_LINE).includes(presented.key);
  const judged = closedBySubmission || accepted || sentVerdict !== null;
  const judgeable = !judged && presented.kind !== "trivial";
  const given = judgeable ? storedVerdict(stored, history) : null;
  const onHold = history.onHold && given === null && !(presented.kind === "trivial" && queuedReopening);
  const exchange = (kind: ExchangeKind, possible: boolean): Exchange | null => {
    if (!possible) return null;
    const message = EXCHANGE_MESSAGES[kind](presented.key);
    const queued = queuedMessages.some((text) => text.split("\n").some((line) => line === message || line.startsWith(`${message} `)));
    return { message, sendingId: `${kind}/${presented.key}/after/${lastExchangeMessageId ?? openingMessageId}`, canArrive: agentWorking || queued, queued };
  };
  return {
    ...(presented.kind === "trivial"
      ? { ...presented, reopened, acceptedBySending: !judged && !onHold && !reopened, coveredDesignChoice: isCoveredDesignChoice(presented) }
      : presented),
    sentVerdict,
    unsentVerdict: given && readWrittenVerdict(composeVerdict(given, presented), presented),
    judged,
    onHold,
    judging: judgeable
      ? {
          messageId: verdictMessageIds.at(-1)!,
          verdictTextMessageId: verdictTextMessageId!,
          verdictTexts: verdictTextsOf(stored, history, given),
          openedByVerdict: null,
          openedByAdoption: null,
        }
      : null,
    exchanges: {
      details: exchange("details", judgeable && presented.kind === "full"),
      environmentBlocked: exchange("environmentBlocked", judgeable && isManualCheck(presented)),
      reopening: exchange("reopening", !judged && (onHold || !reopened) && presented.kind === "trivial"),
    },
    agentReply,
  };
}

/** La soumission, une fois tous les éléments clos. */
function submissionOf(
  shown: LastSubmission,
  { lastPostingMessageId, lastHumanMessageId }: Histories,
  stored: StoredValues,
  { agentWorking, queuedMessages, readingReviews }: ThreadActivity,
): Submission {
  const { messageId, pullRequest, body, outcomes, resolvedCount, checkedCount, proposedEvent } = shown;
  const reading = storedReading(stored);
  /** La lecture de GitHub qui a suivi le dernier message de l'humain. */
  const lastReading = reading?.messageId === lastHumanMessageId ? reading : null;
  const agentIs = lastPostingMessageId === lastHumanMessageId ? "posting" : "replying";
  const posting = postingOf(shown, stored, lastReading, agentWorking || readingReviews ? agentIs : null);
  // L'agent ne demande des changements que pour une demande ou un échec : il y en a, même si aucune ligne ne se lit ainsi.
  const approvable = proposedEvent !== "requestChanges" && outcomes.every(({ kind }) => kind === "postponed");
  // Un événement qui ne se lit pas vaut une demande de changements dès que la review porte une demande ou un échec.
  const wanted = storedEvent(stored, shown) ?? proposedEvent ?? (approvable ? "comment" : "requestChanges");
  const event = wanted === "approve" && !approvable ? "requestChanges" : wanted;
  const postingQueued = queuedMessages.some((text) => POSTING_LINE.test(text));
  return {
    messageId,
    pullRequest,
    body,
    outcomes,
    resolvedCount,
    checkedCount,
    event,
    approvable,
    posting,
    lineHidden: posting.kind === "posted" && lastReading === null,
    sending: {
      sendingId: `review-after/${lastPostingMessageId}/${messageId}`,
      message: posting.kind === "toPost" ? composePostingMessage(event) : null,
      canArrive: agentWorking || postingQueued,
      queued: postingQueued,
    },
  };
}

/** Vrai quand l'en-tête du trivial nomme ce qui couvre son choix de conception. */
const isCoveredDesignChoice = ({ designChoice }: PresentedTrivialItem) =>
  designChoice !== null && designChoice.adrs.length + designChoice.validatedChoices.length > 0;

const isProposedOk = (item: ReviewItem): item is FullItem => item.kind === "full" && item.proposedVerdict.kind === "ok";

const isMissingVerdict = ({ judged, onHold, unsentVerdict }: ReviewItem) => !judged && !onHold && unsentVerdict === null;

/** Les lignes du message des verdicts, une par élément ; les triviaux n'y ont la leur que quand il n'y a rien d'autre. */
const composeVerdictLines = (unsent: ReviewItem[], acceptable: TrivialItem[]): string[] =>
  unsent.length > 0 ? unsent.map(({ key, unsentVerdict }) => `${key} : ${unsentVerdict!.text}`) : acceptable.map(({ key }) => `${key} : oui`);

/** La soumission, et le message qui la montre. */
type LastSubmission = Omit<ShownSubmission, "kind"> & {
  messageId: string;
  shownAt: number;
  /** Vrai quand un message de l'humain la suit : l'agent a pu poster la review. */
  followed: boolean;
};

/** Ce que le thread dit de la revue guidée en cours : une nouvelle revue repart de `newGuidedReview`, sans rien en garder. */
interface GuidedReviewHistory {
  /**
   * Le message qui ouvre la revue guidée en cours, `null` pour la première du thread : tant qu'aucun verdict n'y est envoyé, ou
   * aucun échange sur l'élément, l'identifiant de leur envoi en part, pour ne pas reprendre celui de la précédente.
   */
  openingMessageId: string | null;
  histories: Map<string, ItemHistory>;
  lastVerdictMessageId: string | null;
  /** La dernière soumission que montre la revue en cours. */
  submission: LastSubmission | null;
  /** Les éléments sur lesquels porte le dernier message de l'humain, et ce que l'agent a écrit depuis, hors éléments. */
  keysAwaitingReply: string[];
  replies: string[];
}

const newGuidedReview = (openingMessageId: string | null): GuidedReviewHistory => ({
  openingMessageId,
  histories: new Map(),
  lastVerdictMessageId: null,
  submission: null,
  keysAwaitingReply: [],
  replies: [],
});

interface Histories extends GuidedReviewHistory {
  // Ceux du thread, qu'une nouvelle revue garde : la lecture de GitHub et l'envoi d'une review se rapportent à eux.
  lastPostingMessageId: string | null;
  lastHumanMessageId: string | null;
}

/** La dernière revue du thread : chacun de ses éléments et sa soumission. */
function readHistories(messages: ThreadMessage[], stored: StoredValues): Histories {
  let guidedReview = newGuidedReview(null);
  let lastPostingMessageId: string | null = null;
  let lastHumanMessageId: string | null = null;
  for (const message of messages) {
    if (message.author === "agent") {
      guidedReview = readAgentMessage(message, guidedReview, stored);
      continue;
    }
    readHumanMessage(message, guidedReview);
    if (POSTING_LINE.test(message.text)) lastPostingMessageId = message.id;
    lastHumanMessageId = message.id;
  }
  return { ...guidedReview, lastPostingMessageId, lastHumanMessageId };
}

function readHumanMessage({ id, text }: ThreadMessage, guidedReview: GuidedReviewHistory) {
  guidedReview.keysAwaitingReply = readExchanges(id, text, guidedReview.histories);
  guidedReview.replies = [];
  if (readVerdicts(id, text, guidedReview.histories)) guidedReview.lastVerdictMessageId = id;
  if (guidedReview.submission !== null) guidedReview.submission.followed = true;
}

/**
 * Note ce que l'agent présente, et rend la revue en cours : la même, ou une nouvelle, qu'ouvre ce qu'il présente après une
 * soumission dont la review est connue comme postée.
 */
function readAgentMessage({ id, text, startedAt }: ThreadMessage, guidedReview: GuidedReviewHistory, stored: StoredValues): GuidedReviewHistory {
  const { parts, otherText } = splitAgentMessage(text);
  let current = guidedReview;
  for (const part of parts) {
    if (current.submission !== null && storedPostedReview(stored, current.submission) !== null) current = newGuidedReview(id);
    if (part.kind === "submission") showSubmission(current, id, startedAt, part);
    else presentItem(current.histories, id, part);
  }
  if (otherText !== "") {
    current.replies.push(otherText);
    for (const key of current.keysAwaitingReply) current.histories.get(key)!.agentReply = current.replies.join("\n\n");
  }
  // Les messages qui suivent parlent de la soumission, plus de l'échange.
  if (parts.some(({ kind }) => kind === "submission")) current.keysAwaitingReply = [];
  return current;
}

/** La soumission remplace la précédente et clôt tous les éléments présentés jusque-là. */
function showSubmission(guidedReview: GuidedReviewHistory, messageId: string, shownAt: number, { kind: _, ...shown }: ShownSubmission) {
  guidedReview.submission = { ...shown, messageId, shownAt, followed: false };
  for (const history of guidedReview.histories.values())
    Object.assign(history, { closedBySubmission: true, verdictMessageIds: [], verdictTextMessageId: null, reopened: false, agentReply: null });
}

/**
 * La dernière présentation d'un élément remplace les précédentes, et il n'est plus en suspens. Présenté de nouveau autrement qu'en
 * trivial, il perd son verdict envoyé : il en attend un autre.
 */
function presentItem(histories: Map<string, ItemHistory>, messageId: string, presented: PresentedItem) {
  const previous = histories.get(presented.key);
  const unchanged = previous !== undefined && proposalOf(previous.presented) === proposalOf(presented);
  histories.set(presented.key, {
    presented,
    sentVerdict: presented.kind === "trivial" ? (previous?.sentVerdict ?? null) : null,
    onHold: false,
    closedBySubmission: false,
    verdictMessageIds: [...(unchanged ? previous.verdictMessageIds : []), messageId],
    verdictTextMessageId: previous?.verdictTextMessageId ?? messageId,
    accepted: false,
    reopened: presented.kind === "trivial" && (previous?.reopened ?? false),
    lastExchangeMessageId: previous?.lastExchangeMessageId ?? null,
    agentReply: previous?.agentReply ?? null,
  });
}

/** Le verdict proposé, à comparer à celui d'une autre présentation du même élément. */
const proposalOf = (item: PresentedItem) => (item.kind === "full" ? `${item.proposedVerdict.kind} : ${item.proposedVerdict.text}` : item.kind);

const REOPENING_LINE = /^\s*Je rouvre\s+(?:\*\*)?(E\d+)(?!\d)/i;
/** Un échange auquel l'agent répond, montré sous l'élément ; une réouverture n'en montre pas. */
const REPLIED_EXCHANGE_LINE = /^\s*Sur\s+(?:\*\*)?([EV]\d+)(?:\*\*)?\s*,\s*pas encore un verdict\s*:/i;

const EXCHANGE_MESSAGES: Record<ExchangeKind, (key: string) => string> = {
  details: (key) => `Sur ${key}, pas encore un verdict : donne-moi plus de détails.`,
  environmentBlocked: (key) => `Sur ${key}, pas encore un verdict : l'environnement ne permet pas de la faire.`,
  reopening: (key) => `Je rouvre ${key}`,
};

/** Le message d'un échange, suivi de la précision de l'humain ; sur une ligne, pour qu'aucune ne s'y lise comme un verdict. */
export const composeExchange = (message: string, remark: string): string => `${message} ${onOneLine(remark)}`.trim();

/** Les éléments que nomment les lignes de cette forme. */
const keysIn = (text: string, pattern: RegExp): string[] => text.split("\n").flatMap((line) => pattern.exec(line)?.[1]!.toUpperCase() ?? []);

/** Note les échanges d'un message de l'humain, et rend les éléments sous lesquels montrer la réponse de l'agent. Le framework rouvre aussi un trivial dont l'humain discute. */
function readExchanges(id: string, text: string, histories: Map<string, ItemHistory>): string[] {
  const presentedKeysIn = (pattern: RegExp) => keysIn(text, pattern).filter((key) => histories.has(key));
  const keysAwaitingReply = presentedKeysIn(REPLIED_EXCHANGE_LINE);
  const reopeningKeys = presentedKeysIn(REOPENING_LINE);
  for (const key of [...keysAwaitingReply, ...reopeningKeys]) {
    const history = histories.get(key)!;
    history.lastExchangeMessageId = id;
    if (history.presented.kind !== "trivial") continue;
    Object.assign(history, { reopened: true, accepted: false, sentVerdict: null });
    // Discuter d'un trivial en suspens l'y laisse, jusqu'à ce que l'agent le présente de nouveau.
    if (reopeningKeys.includes(key)) history.onHold = false;
  }
  return keysAwaitingReply;
}

/** Applique aux éléments les verdicts d'un message de l'humain ; vrai quand il porte au moins un verdict, qui accepte alors les triviaux qu'il ne nomme pas. */
function readVerdicts(id: string, text: string, histories: Map<string, ItemHistory>): boolean {
  const lines = verdictLines(text).filter(([key]) => histories.has(key));
  let hasVerdict = false;
  for (const [key, verdict] of lines) {
    const history = histories.get(key)!;
    const sentVerdict = readWrittenVerdict(verdict, history.presented);
    // Un verdict donné après « en suspens » répond à ce message.
    history.verdictMessageIds = sentVerdict === null ? [id] : [];
    history.verdictTextMessageId = sentVerdict === null ? (history.verdictTextMessageId ?? id) : null;
    history.sentVerdict = sentVerdict;
    history.onHold = sentVerdict === null;
    history.accepted = false;
    hasVerdict ||= sentVerdict !== null;
  }
  if (!hasVerdict) return false;
  for (const [key, history] of histories)
    if (history.presented.kind === "trivial" && !history.reopened && !history.onHold && !lines.some(([named]) => named === key))
      Object.assign(history, { accepted: true, verdictTextMessageId: null });
  return true;
}

// Une clé par élément pour son verdict, une autre pour chacun de ses textes : deux écritures qui se croisent n'effacent rien.
// Chaque valeur garde le message auquel elle répond, qui dit si elle vaut encore : rien n'est à effacer.
const unsentVerdictKey = (key: string) => `unsentVerdict/${key}`;
const verdictTextKey = (key: string, kind: VerdictTextKind) => `${kind}Text/${key}`;

/** Donne à chaque élément son verdict non envoyé, qui remplace le précédent. */
export const unsentVerdictsPatch = (given: { key: string; messageId: string; verdict: UnsentVerdict }[]): MetadataPatch => ({
  set: Object.fromEntries(given.map(({ key, messageId, verdict }) => [unsentVerdictKey(key), { messageId, verdict }])),
});

/** Garde le texte pas encore validé d'un verdict ; vide, il s'oublie. */
export const verdictTextPatch = (key: string, kind: VerdictTextKind, messageId: string, text: string): MetadataPatch =>
  text === "" ? { remove: [verdictTextKey(key, kind)] } : { set: { [verdictTextKey(key, kind)]: { messageId, text } } };

/** Garde l'événement que l'humain choisit ; le message qui montre la soumission dit s'il vaut encore. */
export const reviewEventPatch = (chosen: { messageId: string; event: ReviewEvent }): MetadataPatch => ({ set: { [REVIEW_EVENT_KEY]: chosen } });
const REVIEW_EVENT_KEY = "reviewEvent";
const storedEventSchema = z.object({ messageId: z.string(), event: reviewEventSchema });

// Une clé par soumission, jamais remplacée : le thread entier se relit à chaque fois, et une revue finie doit le rester quand la
// suivante a sa propre review. La dernière lecture dit à quel message de l'humain l'agent répondait, et si elle a échoué.
const postedReviewKey = ({ messageId }: LastSubmission) => `postedReview/${messageId}`;
const storedPostedReviewSchema = z.object({ event: reviewEventSchema.nullable(), url: z.string() });
const READING_KEY = "reviewReading";
const storedReadingSchema = z.object({ messageId: z.string(), failure: readFailureSchema.nullable() });

type StoredValues = Record<string, unknown>;
const storedValues = (metadata: unknown): StoredValues => z.record(z.string(), z.unknown()).safeParse(metadata).data ?? {};
const storedReading = (stored: StoredValues) => storedReadingSchema.safeParse(stored[READING_KEY]).data;

const storedPostedReview = (stored: StoredValues, submission: LastSubmission): PostedReview | null =>
  storedPostedReviewSchema.safeParse(stored[postedReviewKey(submission)]).data ?? null;

function storedEvent(stored: StoredValues, { messageId }: LastSubmission): ReviewEvent | null {
  const { data } = storedEventSchema.safeParse(stored[REVIEW_EVENT_KEY]);
  return data?.messageId === messageId ? data.event : null;
}

/** `lastReading` : la lecture qui a suivi le dernier message de l'humain. `agentIs` : ce que fait l'agent tant qu'elle viendra encore, sinon `null`. */
function postingOf(
  submission: LastSubmission,
  stored: StoredValues,
  lastReading: ReturnType<typeof storedReading> | null,
  agentIs: AwaitedKind | null,
): Posting {
  const posted = storedPostedReview(stored, submission);
  if (posted !== null) return { kind: "posted", ...posted };
  if (!submission.followed) return { kind: "toPost" };
  // Sans lecture, la review est peut-être postée : la dire à poster la ferait poster deux fois.
  if (!lastReading) return agentIs === null ? { kind: "unread", failure: "notRead" } : { kind: "awaited", agentIs };
  return lastReading.failure === null ? { kind: "toPost" } : { kind: "unread", failure: lastReading.failure };
}

/** La soumission dont la review a pu être postée sans que le plugin l'ait lue, et le dernier message de l'humain. */
function submissionToRead({ messages, metadata }: GuidedReviewInput) {
  const stored = storedValues(metadata);
  const { submission, lastHumanMessageId } = readHistories(messages, stored);
  if (submission === null || !submission.followed || storedPostedReview(stored, submission) !== null) return null;
  return { submission, lastHumanMessageId: lastHumanMessageId! };
}

/** Le lien de la pull request à lire sur GitHub quand l'agent s'arrête, ou `null` quand il n'y a rien à lire. */
export const pullRequestUrlToRead = (input: GuidedReviewInput): string | null => submissionToRead(input)?.submission.pullRequest.url ?? null;

/** Ce qu'il faut stocker de la lecture de `pullRequestUrlToRead(input)` : son échec, ou la review, la première que le compte de l'humain a postée depuis que l'agent a montré la soumission. */
export function postedReviewPatch(input: GuidedReviewInput, reading: GithubReading): MetadataPatch {
  const toRead = submissionToRead(input);
  if (toRead === null) return {};
  const { submission, lastHumanMessageId } = toRead;
  const readingValue = { messageId: lastHumanMessageId, failure: reading.kind === "failed" ? reading.failure : null };
  const [first] =
    reading.kind === "failed"
      ? []
      : reading.reviews
          .filter(({ author, postedAt }) => author === reading.account && postedAt >= submission.shownAt)
          .sort((a, b) => a.postedAt - b.postedAt);
  const posted = first === undefined ? {} : { [postedReviewKey(submission)]: { event: first.event === "dismissed" ? null : first.event, url: first.url } };
  return { set: { ...posted, [READING_KEY]: readingValue } };
}

const composePostingMessage = (event: ReviewEvent) => `Poste la review : ${REVIEW_EVENT_NAMES[event]}`;
/** La ligne par laquelle l'humain fait poster la review, avec ou sans événement, qu'elle vienne du plugin ou du composer. */
const POSTING_LINE = new RegExp(`^\\s*Poste la review(?:\\s*:\\s*(?:${Object.values(REVIEW_EVENT_NAMES).join("|")}))?[\\s.!]*$`, "im");

const storedVerdictSchema = z.object({ messageId: z.string(), verdict: unsentVerdictSchema });
const storedTextSchema = z.object({ messageId: z.string(), text: z.string() });

/** Le verdict non envoyé d'un élément, ou `null` quand il est absent, périmé, ou qu'il adopte un verdict que l'agent ne propose pas. */
function storedVerdict(stored: StoredValues, { presented, verdictMessageIds }: ItemHistory): UnsentVerdict | null {
  const { data } = storedVerdictSchema.safeParse(stored[unsentVerdictKey(presented.key)]);
  if (data === undefined || !verdictMessageIds.includes(data.messageId)) return null;
  return data.verdict.kind === "adopted" && presented.kind !== "full" ? null : data.verdict;
}

function verdictTextsOf(stored: StoredValues, { presented, verdictTextMessageId }: ItemHistory, given: UnsentVerdict | null): Judging["verdictTexts"] {
  const textOf = (kind: VerdictTextKind) => {
    const { data } = storedTextSchema.safeParse(stored[verdictTextKey(presented.key, kind)]);
    if (data !== undefined && data.messageId === verdictTextMessageId) return data.text;
    return given?.kind === kind ? given.text : "";
  };
  return { changeRequest: textOf("changeRequest"), failed: textOf("failed"), postponed: textOf("postponed") };
}

// E4 : <verdict>, ou Je reviens sur E4 : <verdict>, le numéro en gras ou non.
const VERDICT_LINE = /^\s*(?:Je reviens sur\s+)?(?:\*\*)?([EV]\d+)(?:\*\*)?\s*:(?:\*\*)?\s*(\S.*)$/i;

/** Les verdicts d'un message de l'humain, dans l'ordre de ses lignes. */
const verdictLines = (text: string): [key: string, verdict: string][] =>
  text.split("\n").flatMap((line) => {
    const match = VERDICT_LINE.exec(line);
    return match === null ? [] : [[match[1]!.toUpperCase(), match[2]!.trim()] as [string, string]];
  });

/** Un verdict écrit sans sa ponctuation finale ni ses majuscules : `OK !` se lit `ok`. */
const bareVerdict = (text: string) => text.replace(/[\s.!]+$/, "").toLowerCase();
/** Ce qui ne se lit ni comme une demande ni comme un échec. */
const KEYWORD = /^(?:en suspens|oui|ok(?:\s*:.*)?)$/;
/** Ce qui, sur une vérification manuelle, se lit comme un report. */
const POSTPONEMENT = /^reportée?(?!\p{L})/u;

/** Ce que vaut le verdict écrit, ou `null` pour `en suspens`, qui n'en est pas un : `oui` adopte le verdict proposé, et tout autre texte que `ok` ou un report demande un changement, ou dit l'échec d'une vérification manuelle. */
function readWrittenVerdict(text: string, item: PresentedItem): WrittenVerdict | null {
  const bare = bareVerdict(text);
  if (bare === "en suspens") return null;
  if (bare === "oui") {
    const proposed = item.kind === "full" ? item.proposedVerdict.kind : "ok";
    return { kind: proposed === "okIf" ? "ok" : proposed, text };
  }
  if (KEYWORD.test(bare)) return { kind: "ok", text };
  if (!isManualCheck(item)) return { kind: "changeRequest", text };
  return { kind: POSTPONEMENT.test(bare) ? "postponed" : "failed", text };
}

const onOneLine = (text: string) => text.trim().replace(/\s*[\r\n\u2028\u2029]\s*/g, " ");

/**
 * Ce qui s'écrit pour un verdict, sur une ligne. Une demande ou un échec qui se lirait autrement, comme « ok », se cite :
 * `Demander : « ok »`, à la façon du framework, ou `Échec : « ok »`.
 */
function composeVerdict(verdict: UnsentVerdict, item: PresentedItem): string {
  const proposed = item.kind === "full" ? item.proposedVerdict.kind : null;
  if (verdict.kind === "adopted") return "oui";
  if (verdict.kind === "ok") return "ok";
  // Quand l'agent ne propose pas « ok », il lirait un « ok » nu comme ce que l'humain a observé, donc comme un échec.
  if (verdict.kind === "passed") return proposed === "ok" || proposed === "okIf" ? "oui" : "ok : la vérification passe";
  const line = onOneLine(verdict.text);
  const bare = bareVerdict(line);
  if (verdict.kind === "changeRequest") return KEYWORD.test(bare) ? `Demander : « ${line} »` : line;
  if (verdict.kind === "failed") return KEYWORD.test(bare) || POSTPONEMENT.test(bare) ? `Échec : « ${line} »` : line;
  return line === "" && proposed === "postponed" ? "oui" : `reportée : ${line || "sans raison donnée"}`;
}
