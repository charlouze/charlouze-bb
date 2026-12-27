// Le lecteur de la revue guidée : pur, sans rien de bb. Il lit les messages du thread, élément par élément, et rend la vue de
// la revue, que l'app affiche sans rien recalculer. Le format des éléments est fixé par le framework : aucune consigne ne le demande.
// Il décide aussi quelles couches lire sur GitHub, et quelle review est celle de chacune.
// Il tient enfin la forme sous laquelle les verdicts non envoyés, le texte pas encore validé, les événements choisis et les
// reviews postées sont stockés, et écrit le message des verdicts et celui qui fait poster les reviews là où il les relit.
import { z } from "zod";
import type { MetadataPatch, ThreadMessage } from "../thread";

export interface GuidedReviewInput {
  messages: ThreadMessage[];
  /** Les métadonnées du plugin pour le thread, telles que stockées, sans garantie de forme. */
  metadata?: unknown;
  /** Vrai tant que l'agent travaille : son tour n'est pas fini. */
  agentWorking?: boolean;
  /** Le texte de chaque message qui attend dans la file de bb. */
  queuedMessages?: string[];
  /** Vrai pendant que le serveur lit les reviews sur GitHub, une fois l'agent arrêté. */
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

/** L'événement d'une review. */
export const reviewEventSchema = z.enum(["comment", "requestChanges", "approve"]);
export type ReviewEvent = z.infer<typeof reviewEventSchema>;

/** Le nom de chaque événement, dans la soumission de l'agent, dans le message qui fait poster et dans l'interface. */
export const REVIEW_EVENT_NAMES: Record<ReviewEvent, string> = {
  comment: "Commenter",
  requestChanges: "Demander des changements",
  approve: "Approuver",
};

/** Pourquoi les reviews d'une couche ne se lisent pas : `gh` absent, `gh` non connecté, pas de réponse, pull request introuvable, ou tout autre échec. */
export const readFailureSchema = z.enum(["ghMissing", "notConnected", "noAnswer", "pullRequestNotFound", "unknown"]);
export type ReadFailure = z.infer<typeof readFailureSchema>;

/** Ce qu'une lecture de GitHub rend pour des couches : le compte connecté et les reviews qui y sont postées, par n'importe qui, ou l'échec. */
export const githubReadingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("read"),
    account: z.string(),
    reviews: z.array(
      z.object({
        layer: z.number(),
        /** `null` quand le compte n'existe plus. */
        author: z.string().nullable(),
        /** En millisecondes Unix, comme l'heure d'un message. */
        postedAt: z.number(),
        url: z.string(),
        /** `dismissed` : révoquée, son événement est perdu. */
        event: z.union([reviewEventSchema, z.literal("dismissed")]),
      }),
    ),
    /** Les couches dont la pull request est introuvable. */
    notFoundLayers: z.array(z.number()),
  }),
  z.object({ kind: z.literal("failed"), failure: readFailureSchema }),
]);
export type GithubReading = z.infer<typeof githubReadingSchema>;

/** Une ligne d'un extrait. `number` est `null` quand l'extrait ne donne pas les numéros de ses lignes. */
export interface DiffLine {
  kind: "added" | "removed" | "context";
  number: number | null;
  text: string;
}

/** Un morceau d'une note : du texte, ou un diff que la note cite. */
export type NotePart = { kind: "text"; text: string } | { kind: "diff"; lines: DiffLine[] };

/** Une note sur des lignes de l'extrait ; `lines` les nomme comme l'agent : `L41`, `L69-72`. */
export interface Note {
  lines: string;
  parts: NotePart[];
}

/** L'extrait, dans l'ordre où il se lit : chaque note vient sous la dernière ligne qu'elle commente, ou à la fin. */
export type ExcerptRow = ({ row: "line" } & DiffLine) | ({ row: "note" } & Note);

/** Un texte de l'élément, « Enjeu » ou « Avis » par exemple ; `label` est `null` pour un texte que l'agent n'étiquette pas. */
export interface LabelledText {
  label: string | null;
  text: string;
}

/** Le verdict proposé. Trois sont ceux d'une vérification manuelle : `okIf`, elle passe si l'humain voit ce que dit `text`, `failed` et `postponed`. */
export interface ProposedVerdict {
  kind: "ok" | "okIf" | "changeRequest" | "failed" | "postponed";
  /** Ce que l'agent écrit après le verdict : la demande, ce qu'il faut voir, l'échec, la raison ; vide quand il n'ajoute rien. */
  text: string;
}

/** Un verdict tel qu'un message le porte : ce qu'il vaut, et ce qui y est écrit. */
export interface WrittenVerdict {
  kind: "ok" | "changeRequest" | "failed" | "postponed";
  text: string;
}

interface ReviewItemBase {
  /** Le nom de l'élément, `E4`, ou `V2` pour une vérification manuelle. */
  key: string;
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
}

interface ReviewItemHeader {
  title: string;
  /** Le numéro de la pull request de sa couche, ou `null` quand l'agent ne la donne pas. */
  layer: number | null;
  /** Le fichier et ses lignes, `chemin:41-41`, ou `null` pour un élément qui ne vise aucune ligne. */
  location: string | null;
}

/** Un élément présenté en entier. */
export interface FullItem extends ReviewItemBase, ReviewItemHeader {
  kind: "full";
  excerpt: ExcerptRow[];
  texts: LabelledText[];
  proposedVerdict: ProposedVerdict;
}

/** Un élément trivial, avec la raison de l'agent. */
export interface TrivialItem extends ReviewItemBase, ReviewItemHeader {
  kind: "trivial";
  reason: string;
  /** Vrai quand l'humain l'a rouvert : les verdicts attendent que l'agent le présente en entier. */
  reopened: boolean;
}

/** Un élément dont seul le numéro se lit, montré en texte brut. */
export interface UnreadableItem extends ReviewItemBase {
  kind: "unreadable";
  text: string;
}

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
  /** Vrai tant qu'un message de verdicts peut encore arriver : l'agent travaille, ou le message attend dans la file. */
  canArrive: boolean;
  /** Vrai quand le message de ces verdicts attend dans la file, même si l'app ne le sait plus ou si un autre message de verdicts est arrivé avant. */
  queued: boolean;
}

/** Ce qu'une review fait d'un élément : une demande dans son fil, un point refusé, une vérification échouée, un fil résolu, une case cochée, une vérification reportée. */
export type Outcome = "requested" | "refused" | "failed" | "resolved" | "checked" | "postponed";

/**
 * Où en est la review d'une couche : à poster ; attendue, tant que l'agent répond à un message de l'humain qui suit sa section ;
 * illisible sur GitHub, ou pas lue depuis ce message (`notRead`) ; ou postée, sans événement quand elle était déjà révoquée à la lecture.
 */
export type Posting = { kind: "toPost" } | { kind: "awaited" } | { kind: "unread"; failure: ReadFailure | "notRead" } | ({ kind: "posted" } & PostedReview);

export interface PostedReview {
  event: ReviewEvent | null;
  url: string;
}

/** La review d'une couche, telle que l'agent la montre avant de la poster. */
export interface LayerReview {
  /** Le numéro de la pull request de la couche. */
  layer: number;
  /** Le message de l'agent qui montre la couche, à enregistrer avec l'événement choisi. */
  messageId: string;
  /** Le message de la review, qui sera posté. */
  body: string;
  /** Combien d'éléments de la couche ont chaque issue. */
  outcomes: Record<Outcome, number>;
  /** L'événement choisi par l'humain ou, à défaut, celui que propose l'agent. */
  event: ReviewEvent;
  /** Faux quand la review porte une demande ou un échec. */
  approvable: boolean;
  /** Vrai quand le geste qui approuve toutes les couches approuvables changerait celle-ci. */
  approvableTogether: boolean;
  posting: Posting;
}

/** Ce que fait l'agent tant que des reviews sont attendues. */
export type AwaitedKind = "posting" | "replying";

/**
 * Où en est la soumission entière, que chaque surface met en texte. Tant que des reviews sont attendues, l'agent les poste
 * (`posting`, sur le message qui les fait poster) ou répond à un autre message (`replying`) ; ensuite, l'état d'au moins une
 * couche est inconnu, ou toutes sont lues : aucune postée, une partie, ou toutes.
 */
export type SubmissionState =
  | { kind: AwaitedKind | "toPost" | "partlyPosted" | "posted" }
  | { kind: "unread"; failure: ReadFailure | "notRead" };

/** Les reviews de la pile, postées ou non, de la couche la plus basse à la plus haute. */
export interface Submission {
  layerReviews: LayerReview[];
  toPostCount: number;
  postedCount: number;
  state: SubmissionState;
  /** Vrai quand toutes les reviews sont postées et que l'humain a écrit depuis : la ligne de la revue n'a plus rien à dire. */
  lineHidden: boolean;
  /** L'envoi du message qui fait poster celles qui restent, suivi comme celui des verdicts ; sans message quand aucune n'est à poster, et tant qu'une autre reste à lire. `sendingId` change aussi quand l'agent montre une couche de nouveau. */
  sending: Pick<VerdictSending, "sendingId" | "message" | "canArrive" | "queued">;
}

/** La vue de la revue guidée d'un thread. Chaque liste suit l'ordre où l'agent a présenté ses éléments pour la première fois. */
export interface GuidedReviewView {
  /** Combien d'éléments l'agent a présentés dans le thread, clos ou non. */
  itemCount: number;
  /** Les demandes proposées, et les éléments sans verdict proposé. */
  proposedChangeRequests: (FullItem | UnreadableItem)[];
  proposedOks: FullItem[];
  /** Les « ok » proposés sans verdict, que l'humain peut adopter ensemble. */
  adoptableOks: FullItem[];
  trivialItems: TrivialItem[];
  manualChecks: (FullItem | UnreadableItem)[];
  /** `null` avant le premier élément, et quand une soumission a clos tous les éléments : la ligne dit alors où en est `submission`. */
  reviewLine: ReviewLine | null;
  /** `null` tant qu'un élément est ouvert au jugement, et quand l'agent n'a montré aucune couche. */
  submission: Submission | null;
  /** L'élément à ouvrir quand l'humain ouvre la revue : le premier, demande proposée puis vérification manuelle, qui attend un verdict. */
  firstOpened: string | null;
  sending: VerdictSending;
}

type PresentedItem = Presented<FullItem> | Presented<TrivialItem> | Presented<UnreadableItem>;
type Presented<Item> = Omit<Item, keyof ReviewItemBase | "reopened"> & Pick<ReviewItemBase, "key">;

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
  const { histories: byKey, lastVerdictMessageId, layerSections, lastSubmissionMessageId, lastPostingMessageId, lastHumanMessageId } = readHistories(messages, stored);
  const histories = [...byKey.values()];
  const queuedKeysIn = (pattern: RegExp) => queuedMessages.flatMap((text) => keysIn(text, pattern));
  const queuedReopeningKeys = queuedKeysIn(REOPENING_LINE);
  const queuedReopenedKeys = [...queuedKeysIn(REPLIED_EXCHANGE_LINE), ...queuedReopeningKeys];
  const items = histories.map((history): ReviewItem => {
    const { presented, sentVerdict, closedBySubmission, accepted, verdictMessageIds, verdictTextMessageId, lastExchangeMessageId, agentReply } = history;
    // Rouvert dès que le message est en file : les verdicts qui le suivraient accepteraient le trivial.
    const reopened = history.reopened || queuedReopenedKeys.includes(presented.key);
    const judged = closedBySubmission || accepted || sentVerdict !== null;
    const judgeable = !judged && presented.kind !== "trivial";
    const given = judgeable ? storedVerdict(stored, history) : null;
    const onHold = history.onHold && given === null && !(presented.kind === "trivial" && queuedReopeningKeys.includes(presented.key));
    const exchange = (kind: ExchangeKind, possible: boolean): Exchange | null => {
      if (!possible) return null;
      const message = EXCHANGE_MESSAGES[kind](presented.key);
      const queued = queuedMessages.some((text) => text.split("\n").some((line) => line === message || line.startsWith(`${message} `)));
      return { message, sendingId: `${kind}/${presented.key}/after/${lastExchangeMessageId}`, canArrive: agentWorking || queued, queued };
    };
    return {
      ...(presented.kind === "trivial" ? { ...presented, reopened } : presented),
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
          }
        : null,
      exchanges: {
        details: exchange("details", judgeable && presented.kind === "full"),
        environmentBlocked: exchange("environmentBlocked", judgeable && isManualCheck(presented)),
        reopening: exchange("reopening", !judged && (onHold || !reopened) && presented.kind === "trivial"),
      },
      agentReply,
    };
  });
  const trivialItems = items.filter((item) => item.kind === "trivial");
  const nonTrivialItems = items.filter((item) => item.kind !== "trivial");
  const manualChecks = nonTrivialItems.filter(isManualCheck);
  const proposedOks = nonTrivialItems.filter((item): item is FullItem => !isManualCheck(item) && item.kind === "full" && item.proposedVerdict.kind === "ok");
  const proposedChangeRequests = nonTrivialItems.filter((item) => !isManualCheck(item) && !proposedOks.some((ok) => ok === item));
  for (const list of [proposedChangeRequests, manualChecks])
    list.forEach(({ judging }, position) => {
      const others = [...list.slice(position + 1), ...list.slice(0, position)];
      if (judging !== null) judging.openedByVerdict = others.find(isMissingVerdict)?.key ?? null;
    });

  const open = items.filter((_, index) => !histories[index]!.closedBySubmission);
  const notOnHold = open.filter(({ onHold }) => !onHold);
  const expected = notOnHold.filter(({ kind }) => kind !== "trivial");
  const missingCount = expected.filter(isMissingVerdict).length;
  const unsent = items.filter(({ unsentVerdict }) => unsentVerdict !== null);
  const unjudgedTrivials = trivialItems.filter(({ judged, onHold }) => !judged && !onHold);
  const acceptable = unjudgedTrivials.filter(({ reopened }) => !reopened);
  const reopenedTrivialCount = unjudgedTrivials.length - acceptable.length;
  const lines = composeVerdictLines(unsent, acceptable);
  const reading = storedReading(stored);
  /** La lecture de GitHub qui a suivi le dernier message de l'humain. */
  const lastReading = reading?.messageId === lastHumanMessageId ? reading : null;
  const layerReviews = layerSections.map((section) => layerReviewOf(section, stored, postingOf(section, stored, lastReading, agentWorking || readingReviews)));
  const toPost = layerReviews.filter(({ posting }) => posting.kind === "toPost");
  const postedCount = layerReviews.filter(({ posting }) => posting.kind === "posted").length;
  // Une couche encore à lire est peut-être à poster aussi : rien ne part sans elle. Une lecture qui a échoué, elle, ne retient pas les autres.
  const readingAwaited = layerReviews.some(({ posting }) => posting.kind === "awaited" || (posting.kind === "unread" && posting.failure === "notRead"));
  const postingQueued = queuedMessages.some((text) => POSTING_LINE.test(text));
  return {
    itemCount: items.length,
    proposedChangeRequests,
    proposedOks,
    adoptableOks: proposedOks.filter(isMissingVerdict),
    trivialItems,
    manualChecks,
    reviewLine:
      open.length === 0
        ? null
        : {
            verdictCount: expected.length - missingCount,
            expectedCount: expected.length,
            trivialCount: notOnHold.length - expected.length,
            onHoldCount: open.length - notOnHold.length,
          },
    submission:
      items.length === 0 || open.length > 0 || layerReviews.length === 0
        ? null
        : {
            layerReviews,
            toPostCount: toPost.length,
            postedCount,
            state: submissionStateOf(layerReviews, lastPostingMessageId === lastHumanMessageId ? "posting" : "replying"),
            lineHidden: postedCount === layerReviews.length && lastReading === null,
            sending: {
              sendingId: `reviews-after/${lastPostingMessageId}/${lastSubmissionMessageId}`,
              message: toPost.length === 0 || readingAwaited ? null : composePostingMessage(toPost),
              canArrive: agentWorking || postingQueued,
              queued: postingQueued,
            },
          },
    firstOpened: [...proposedChangeRequests, ...manualChecks].find(isMissingVerdict)?.key ?? null,
    sending: {
      sendingId: `verdicts-after/${lastVerdictMessageId}`,
      message: missingCount > 0 || reopenedTrivialCount > 0 || lines.length === 0 ? null : lines.join("\n"),
      missingCount,
      reopenedTrivialCount,
      unsentCount: unsent.length,
      acceptedTrivialCount: acceptable.length,
      canArrive: agentWorking || queuedMessages.some((text) => verdictLines(text).length > 0),
      queued: lines.length > 0 && queuedMessages.some((text) => lines.every((line) => text.split("\n").includes(line))),
    },
  };
}

/** Vrai pour une vérification manuelle, faux pour un élément jugé sur le diff. */
export const isManualCheck = ({ key }: { key: string }) => key.startsWith("V");
const isMissingVerdict = ({ judged, onHold, unsentVerdict }: ReviewItem) => !judged && !onHold && unsentVerdict === null;

/** Les lignes du message des verdicts, une par élément ; les triviaux n'y ont la leur que quand il n'y a rien d'autre. */
const composeVerdictLines = (unsent: ReviewItem[], acceptable: TrivialItem[]): string[] =>
  unsent.length > 0 ? unsent.map(({ key, unsentVerdict }) => `${key} : ${unsentVerdict!.text}`) : acceptable.map(({ key }) => `${key} : oui`);

/** La section d'une couche dans la soumission, et le message qui la montre. */
type LayerSection = Pick<LayerReview, "layer" | "messageId" | "body" | "outcomes"> & {
  proposedEvent: ReviewEvent | null;
  shownAt: number;
  /** Vrai quand un message de l'humain la suit : l'agent a pu poster la review. */
  followed: boolean;
};

interface Histories {
  histories: Map<string, ItemHistory>;
  lastVerdictMessageId: string | null;
  /** Les couches de la soumission, à la place où l'agent les a montrées d'abord ; aucune une fois qu'un élément suit une soumission toute postée. */
  layerSections: LayerSection[];
  /** Le dernier message de l'agent qui montre une couche. */
  lastSubmissionMessageId: string | null;
  lastPostingMessageId: string | null;
  lastHumanMessageId: string | null;
}

/**
 * Chaque élément et chaque couche du thread : la dernière présentation remplace les précédentes. Présenté de nouveau autrement
 * qu'en trivial, un élément perd son verdict envoyé : il en attend un autre. Présenté de nouveau, il n'est plus en suspens.
 */
function readHistories(messages: ThreadMessage[], stored: StoredValues): Histories {
  const histories = new Map<string, ItemHistory>();
  const layerSections = new Map<number, LayerSection>();
  let lastVerdictMessageId: string | null = null;
  let lastSubmissionMessageId: string | null = null;
  let lastPostingMessageId: string | null = null;
  let lastHumanMessageId: string | null = null;
  /** Les éléments sur lesquels porte le dernier message de l'humain, et ce que l'agent a écrit depuis, hors éléments. */
  let keysAwaitingReply: string[] = [];
  let replies: string[] = [];
  for (const { id, author, text, startedAt } of messages) {
    if (author === "human") {
      keysAwaitingReply = readExchanges(id, text, histories);
      replies = [];
      if (readVerdicts(id, text, histories)) lastVerdictMessageId = id;
      if (POSTING_LINE.test(text)) lastPostingMessageId = id;
      lastHumanMessageId = id;
      for (const section of layerSections.values()) section.followed = true;
      continue;
    }
    const { parts, otherText } = splitAgentMessage(text);
    for (const part of parts) {
      if (part.kind === "layerSection") {
        const { kind: _, ...section } = part;
        layerSections.set(section.layer, { ...section, messageId: id, shownAt: startedAt, followed: false });
        lastSubmissionMessageId = id;
        for (const history of histories.values()) Object.assign(history, { closedBySubmission: true, verdictMessageIds: [], verdictTextMessageId: null, reopened: false, agentReply: null });
        continue;
      }
      // Une autre revue commence : ses reviews ne se mêlent pas à celles de la précédente.
      if ([...layerSections.values()].every((section) => storedPostedReview(stored, section) !== null)) layerSections.clear();
      const previous = histories.get(part.key);
      const unchanged = previous !== undefined && proposalOf(previous.presented) === proposalOf(part);
      histories.set(part.key, {
        presented: part,
        sentVerdict: part.kind === "trivial" ? (previous?.sentVerdict ?? null) : null,
        onHold: false,
        closedBySubmission: false,
        verdictMessageIds: [...(unchanged ? previous.verdictMessageIds : []), id],
        verdictTextMessageId: previous?.verdictTextMessageId ?? id,
        accepted: false,
        reopened: part.kind === "trivial" && (previous?.reopened ?? false),
        lastExchangeMessageId: previous?.lastExchangeMessageId ?? null,
        agentReply: previous?.agentReply ?? null,
      });
    }
    if (otherText !== "") {
      replies.push(otherText);
      for (const key of keysAwaitingReply) histories.get(key)!.agentReply = replies.join("\n\n");
    }
    // Les messages qui suivent parlent de la soumission, plus de l'échange.
    if (parts.some(({ kind }) => kind === "layerSection")) keysAwaitingReply = [];
  }
  return {
    histories,
    lastVerdictMessageId,
    layerSections: [...layerSections.values()],
    lastSubmissionMessageId,
    lastPostingMessageId,
    lastHumanMessageId,
  };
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

/** Donne à chaque couche l'événement que l'humain choisit ; le message qui la montre dit s'il vaut encore. */
export const reviewEventsPatch = (chosen: { layer: number; messageId: string; event: ReviewEvent }[]): MetadataPatch => ({
  set: Object.fromEntries(chosen.map(({ layer, messageId, event }) => [reviewEventKey(layer), { messageId, event }])),
});
const reviewEventKey = (layer: number) => `reviewEvent/${layer}`;
const storedEventSchema = z.object({ messageId: z.string(), event: reviewEventSchema });

// Une clé par section : une review postée ne vaut que pour la section à laquelle elle répond, et reste quand la couche est
// montrée de nouveau. La dernière lecture dit à quel message de l'humain l'agent répondait, et quelles couches ne se sont pas lues.
const postedReviewKey = ({ layer, messageId }: LayerSection) => `postedReview/${layer}/${messageId}`;
const storedPostedReviewSchema = z.object({ event: reviewEventSchema.nullable(), url: z.string() });
const READING_KEY = "reviewsReading";
const storedReadingSchema = z.object({ messageId: z.string(), failures: z.record(z.string(), readFailureSchema) });

type StoredValues = Record<string, unknown>;
const storedValues = (metadata: unknown): StoredValues => z.record(z.string(), z.unknown()).safeParse(metadata).data ?? {};
const storedReading = (stored: StoredValues) => storedReadingSchema.safeParse(stored[READING_KEY]).data;

const storedPostedReview = (stored: StoredValues, section: LayerSection): PostedReview | null =>
  storedPostedReviewSchema.safeParse(stored[postedReviewKey(section)]).data ?? null;

/** `lastReading` : la lecture qui a suivi le dernier message de l'humain. `awaited` : elle viendra, l'agent répond encore ou elle a lieu. */
function postingOf(section: LayerSection, stored: StoredValues, lastReading: ReturnType<typeof storedReading> | null, awaited: boolean): Posting {
  const posted = storedPostedReview(stored, section);
  if (posted !== null) return { kind: "posted", ...posted };
  if (!section.followed) return { kind: "toPost" };
  // Sans lecture, la review est peut-être postée : la dire à poster la ferait poster deux fois.
  if (!lastReading) return awaited ? { kind: "awaited" } : { kind: "unread", failure: "notRead" };
  const failure = lastReading.failures[section.layer];
  return failure === undefined ? { kind: "toPost" } : { kind: "unread", failure };
}

/** Les couches dont la review a pu être postée sans que le plugin l'ait lue. */
function sectionsToRead({ messages, metadata }: GuidedReviewInput) {
  const stored = storedValues(metadata);
  const { histories, layerSections, lastHumanMessageId } = readHistories(messages, stored);
  const sections = histories.size === 0 ? [] : layerSections.filter((section) => section.followed && storedPostedReview(stored, section) === null);
  return { sections, lastHumanMessageId };
}

/** Les couches à lire sur GitHub quand l'agent s'arrête, ou `null` quand il n'y a rien à lire. */
export function layersToRead(input: GuidedReviewInput): number[] | null {
  const { sections } = sectionsToRead(input);
  return sections.length === 0 ? null : sections.map(({ layer }) => layer);
}

/** Ce qu'il faut stocker de la lecture de `layersToRead(input)` : la review de chaque couche, la première que le compte de l'humain y a postée depuis que l'agent l'a montrée, et les couches qui ne se lisent pas. */
export function postedReviewsPatch(input: GuidedReviewInput, reading: GithubReading): MetadataPatch {
  const { sections, lastHumanMessageId } = sectionsToRead(input);
  const failureOf = (layer: number): ReadFailure | null =>
    reading.kind === "failed" ? reading.failure : reading.notFoundLayers.includes(layer) ? "pullRequestNotFound" : null;
  const failures = sections.flatMap(({ layer }) => {
    const failure = failureOf(layer);
    return failure === null ? [] : [[layer, failure]];
  });
  const posted = sections.flatMap((section) => {
    const { layer, shownAt } = section;
    if (reading.kind === "failed") return [];
    const [first] = reading.reviews
      .filter((review) => review.layer === layer && review.author === reading.account && review.postedAt >= shownAt)
      .sort((a, b) => a.postedAt - b.postedAt);
    return first === undefined ? [] : [[postedReviewKey(section), { event: first.event === "dismissed" ? null : first.event, url: first.url }]];
  });
  return { set: { ...Object.fromEntries(posted), [READING_KEY]: { messageId: lastHumanMessageId!, failures: Object.fromEntries(failures) } } };
}

function layerReviewOf({ proposedEvent, shownAt: _, followed: __, ...section }: LayerSection, stored: StoredValues, posting: Posting): LayerReview {
  const { requested, refused, failed } = section.outcomes;
  // L'agent ne demande des changements que pour une demande ou un échec : il y en a, même si aucune ligne ne se lit ainsi.
  const approvable = proposedEvent !== "requestChanges" && requested + refused + failed === 0;
  const { data } = storedEventSchema.safeParse(stored[reviewEventKey(section.layer)]);
  const wanted = data?.messageId === section.messageId ? data.event : proposedEvent;
  const event = approvable ? (wanted ?? "comment") : wanted === "comment" ? "comment" : "requestChanges";
  return { ...section, event, approvable, approvableTogether: posting.kind === "toPost" && approvable && event !== "approve", posting };
}

/** `awaitedAs` : ce que fait l'agent si des reviews sont attendues. */
function submissionStateOf(layerReviews: LayerReview[], awaitedAs: AwaitedKind): SubmissionState {
  const postings = layerReviews.map(({ posting }) => posting);
  if (postings.some(({ kind }) => kind === "awaited")) return { kind: awaitedAs };
  const unread = postings.find((posting) => posting.kind === "unread");
  if (unread !== undefined) return { kind: "unread", failure: unread.failure };
  if (postings.every(({ kind }) => kind === "posted")) return { kind: "posted" };
  return { kind: postings.some(({ kind }) => kind === "posted") ? "partlyPosted" : "toPost" };
}

const composePostingMessage = (layerReviews: LayerReview[]) =>
  `Poste les reviews : ${layerReviews.map(({ layer, event }) => `#${layer} ${REVIEW_EVENT_NAMES[event]}`).join(" · ")}`;
/** La ligne par laquelle l'humain fait poster les reviews, qu'elle vienne du plugin ou du composer. */
const POSTING_LINE = /^\s*Poste les reviews\s*:.*#\d/im;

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

const ITEM_START = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*(?:\*\*)?([EV]\d+)(?!\d)/u;
const LAYER_START = /^\s*📤️?\s*\*\*#(\d+)\*\*(?:\s*[-–—]\s*\*\*(.+?)\*\*)?/u;
// - ↩ E4 · le reste. Sur une vérification manuelle, ✗ dit un échec.
const OUTCOME_BY_MARK: Record<string, Outcome> = { "↩": "requested", "✓": "resolved", "☑": "checked", "✗": "refused", "⏸": "postponed" };
const OUTCOME_LINE = /^\s*[-*+]\s+(↩|✓|☑|✗|⏸)\uFE0F?\s*(?:\*\*)?([EV])\d/u;
// 🔎 **E4** - **titre** : le reste. Le titre peut contenir une mise en forme : il va jusqu'au premier gras fermant que suit « : ».
const ITEM_HEADER = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*\*\*[EV]\d+\*\*\s*[-–—]\s*\*\*(.+?)\*\*\s*:\s*(.*)$/u;
const TRIVIAL_VERDICT = /^(.*?)\s*➡️?\s*ok\s*:\s*(\S.*)$/u;
const PROPOSED_VERDICT = /^\s*➡️?\s*(?=\S)/u;
const SEPARATOR = /^\s*---\s*$/;

/** Une ligne d'un message ; `quoted` est vrai dans un bloc de code, ses clôtures comprises : rien ne s'y présente et rien n'y coupe. */
interface MessageLine {
  text: string;
  quoted: boolean;
}

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;

/**
 * L'indice de la ligne qui ferme le bloc de code ouvert à `start`, ou `null` quand aucun ne s'y ouvre ou qu'il ne se ferme pas.
 * Une clôture plus en retrait que l'ouverture ne ferme rien : c'est une ligne de contexte d'un diff de Markdown.
 */
function fenceEnd(lines: string[], start: number): number | null {
  const opening = FENCE.exec(lines[start]!);
  if (opening === null) return null;
  const end = lines.findIndex((line, index) => {
    const closing = index > start ? FENCE.exec(line) : null;
    return closing !== null && closing[1]!.length <= opening[1]!.length && closing[2]!.startsWith(opening[2]!) && closing[3]!.trim() === "";
  });
  return end === -1 ? null : end;
}

function readLines(text: string): MessageLine[] {
  const lines = text.split("\n");
  let quotedUntil = -1;
  return lines.map((line, index) => {
    if (index > quotedUntil) quotedUntil = fenceEnd(lines, index) ?? quotedUntil;
    return { text: line, quoted: index <= quotedUntil };
  });
}

/** Ce qu'un message de l'agent présente, dans l'ordre : ses éléments, et les couches de sa soumission. `otherText` est ce qu'il écrit hors d'eux. */
function splitAgentMessage(text: string): { parts: (PresentedItem | ShownLayerSection)[]; otherText: string } {
  const lines = readLines(text);
  const starts = lines.flatMap((line, index) =>
    !line.quoted && (ITEM_START.test(line.text) || LAYER_START.test(line.text)) ? [index] : [],
  );
  const others = [lines.slice(0, starts[0])];
  const parts = starts.map((start, k) => {
    const following = lines.slice(start, starts[k + 1]);
    const key = ITEM_START.exec(lines[start]!.text)?.[1];
    if (key === undefined) {
      const next = starts[k + 1];
      return readLayerSection(following, next !== undefined && LAYER_START.test(lines[next]!.text));
    }
    const { item, lineCount } = readItem(key, following);
    others.push(following.slice(lineCount));
    return item;
  });
  return { parts, otherText: others.map(withoutOuterSeparators).filter((other) => other !== "").join("\n\n") };
}

type ShownLayerSection = Omit<LayerSection, "messageId" | "shownAt" | "followed"> & { kind: "layerSection" };

/** La couche dont la section s'ouvre à la première de ces lignes ; `sectionFollows` : une autre section la suit. */
function readLayerSection([header, ...lines]: MessageLine[], sectionFollows: boolean): ShownLayerSection {
  const [, layer, eventName] = LAYER_START.exec(header!.text)!;
  const outcomes: LayerReview["outcomes"] = { requested: 0, refused: 0, failed: 0, resolved: 0, checked: 0, postponed: 0 };
  const outcomeAt = lines.findIndex(({ text, quoted }) => !quoted && OUTCOME_LINE.test(text));
  for (const { text, quoted } of lines) {
    const [, mark, type] = (!quoted && OUTCOME_LINE.exec(text)) || [];
    if (mark !== undefined) outcomes[mark === "✗" && type === "V" ? "failed" : OUTCOME_BY_MARK[mark]!]++;
  }
  const text = joinLines(outcomeAt === -1 ? lines : lines.slice(0, outcomeAt)).replace(/^\*\*Message\s*:?\*\*\s*:?\s*/, "");
  return {
    kind: "layerSection",
    layer: Number(layer),
    proposedEvent: reviewEventSchema.options.find((event) => REVIEW_EVENT_NAMES[event].toLowerCase() === eventName?.trim().toLowerCase()) ?? null,
    // Sans ligne d'élément ni section qui la suive, rien ne sépare le message de ce que l'agent écrit après la soumission.
    body: outcomeAt === -1 && !sectionFollows ? text.split(/\n\s*\n/)[0]! : text.replace(/\n\s*---$/, ""),
    outcomes,
  };
}

/** Le texte de ces lignes, sans les `---` qui le séparent des éléments voisins. */
function withoutOuterSeparators(lines: MessageLine[]): string {
  const written = lines.map(({ text }) => text.trim() !== "" && !SEPARATOR.test(text));
  return joinLines(lines.slice(Math.max(written.indexOf(true), 0), written.lastIndexOf(true) + 1));
}

/** L'élément qui s'ouvre à la première de ces lignes, et combien il en prend. */
function readItem(key: string, following: MessageLine[]): { item: PresentedItem; lineCount: number } {
  const separator = following.findIndex(({ text, quoted }) => !quoted && SEPARATOR.test(text));
  const lines = separator === -1 ? following : following.slice(0, separator);
  const trivial = readTrivialItem(key, lines[0]!.text);
  if (trivial !== null) return { item: trivial, lineCount: 1 };
  const full = readFullItem(key, lines);
  if (full !== null) return full;
  const unreadable = unreadableLines(lines);
  return { item: { kind: "unreadable", key, text: joinLines(unreadable) }, lineCount: unreadable.length };
}

/** Les lignes d'un élément illisible ; celui d'une ligne de liste s'arrête à son paragraphe, que suit un autre texte du message. */
function unreadableLines(lines: MessageLine[]): MessageLine[] {
  const blank = /^\s*[-*+]\s/.test(lines[0]!.text) ? lines.findIndex(({ text }) => text.trim() === "") : -1;
  return blank === -1 ? lines : lines.slice(0, blank);
}

const joinLines = (lines: MessageLine[]) => lines.map(({ text }) => text).join("\n").trim();

/** Le titre et ce qui suit ses deux-points : le genre, la couche et le fichier, que l'agent sépare par « · ». */
function readHeader(line: string): (ReviewItemHeader & { rest: string }) | null {
  const match = ITEM_HEADER.exec(line);
  if (match === null) return null;
  const rest = match[2]!;
  const layer = /(?:^|·)\s*#(\d+)/.exec(rest)?.[1];
  return {
    // Le titre se montre dans un bouton, sans mise en forme.
    title: match[1]!.replace(/`([^`]*)`|\*+/g, "$1").trim(),
    layer: layer === undefined ? null : Number(layer),
    location: /`([^`]+:\d+-\d+)`/.exec(rest)?.[1] ?? null,
    rest,
  };
}

function readTrivialItem(key: string, line: string): Presented<TrivialItem> | null {
  const [, headerLine, reason] = TRIVIAL_VERDICT.exec(line) ?? [];
  const header = headerLine === undefined ? null : readHeader(headerLine);
  if (header === null) return null;
  const { rest: _, ...shown } = header;
  return { kind: "trivial", key, ...shown, reason: reason! };
}

function readFullItem(key: string, lines: MessageLine[]): { item: Presented<FullItem>; lineCount: number } | null {
  const header = readHeader(lines[0]!.text);
  const verdictAt = lines.findIndex(({ text, quoted }) => !quoted && PROPOSED_VERDICT.test(text));
  if (header === null || verdictAt < 1) return null;
  const { rest: _, ...shown } = header;
  const blank = lines.findIndex(({ text, quoted }, index) => index > verdictAt && !quoted && text.trim() === "");
  const verdictEnd = blank === -1 ? lines.length : blank;
  const verdictText = joinLines(lines.slice(verdictAt, verdictEnd)).replace(PROPOSED_VERDICT, "");
  const proposedVerdict = isManualCheck({ key }) ? readProposedCheckVerdict(verdictText) : readProposedVerdict(verdictText);
  return { item: { kind: "full", key, ...shown, ...readBody(lines.slice(1, verdictAt)), proposedVerdict }, lineCount: verdictEnd };
}

/** Le verdict proposé. Tout texte que le format ne prévoit pas est une demande : l'humain le lira avant d'accepter. */
function readProposedVerdict(text: string): ProposedVerdict {
  const match = /^\**(ok si|ok|reportée|demander)(?!\p{L})\**\s*[:,.]?\s*(.*)$/isu.exec(text);
  if (match === null) return { kind: "changeRequest", text };
  const kinds = { "ok si": "okIf", ok: "ok", reportée: "postponed", demander: "changeRequest" } as const;
  return { kind: kinds[match[1]!.toLowerCase() as keyof typeof kinds], text: match[2]! };
}

/**
 * Le verdict proposé d'une vérification manuelle. Après un échec, l'agent la présente de nouveau avec cet échec pour verdict proposé,
 * sans mot fixe devant : tout ce qui n'a pas exactement la forme d'un autre verdict en est un, « ok, mais le bouton reste gris » compris.
 */
function readProposedCheckVerdict(text: string): ProposedVerdict {
  const okIf = /^\**ok si\**\s+(.*)$/isu.exec(text);
  if (okIf !== null) return { kind: "okIf", text: okIf[1]! };
  const match = /^\**(ok|reportée)\**\s*(?::\s*(.*)|\.?)$/isu.exec(text);
  if (match === null) return { kind: "failed", text };
  return { kind: match[1]!.toLowerCase() === "ok" ? "ok" : "postponed", text: match[2] ?? "" };
}

const NOTE_START = /^[-*+]\s+(?:\*\*)?L(\d+)(?:\s*[-–,]\s*L?(\d+))?(?:\*\*)?\s*:\s*(.*)$/;
const LABEL = /^\*\*(Enjeu|Avis|Environnement|À faire|À regarder)\s*:?\*\*\s*:?\s*(.*)$/;

/** L'extrait, ses notes et les textes d'un élément. Ce que le format ne prévoit pas y reste, en texte sans étiquette. */
function readBody(lines: MessageLine[]): Pick<FullItem, "excerpt" | "texts"> {
  const diff: DiffLine[] = [];
  const notes: { start: number; end: number; lines: string[] }[] = [];
  const texts: { label: string | null; lines: string[] }[] = [];
  /** Où va une ligne qui n'ouvre rien : la note ou le texte en cours. */
  let current: string[] | null = null;
  for (let index = 0; index < lines.length; index++) {
    const { text, quoted } = lines[index]!;
    const label = quoted ? null : LABEL.exec(text);
    const note = quoted || texts.length > 0 ? null : NOTE_START.exec(text);
    if (label !== null) {
      texts.push({ label: label[1]!, lines: (current = [label[2]!]) });
    } else if (note !== null) {
      notes.push({ start: Number(note[1]), end: Number(note[2] ?? note[1]), lines: (current = [note[3]!]) });
    } else if (quoted && texts.length === 0 && !/^\s/.test(text)) {
      const end = fenceEnd(lines.map((line) => line.text), index)!;
      diff.push(...readDiff(lines.slice(index + 1, end).map((line) => line.text)));
      index = end;
      current = null;
    } else if (current !== null && (texts.length > 0 || quoted || text.trim() === "" || /^\s/.test(text))) {
      current.push(text);
    } else if (text.trim() !== "") {
      texts.push({ label: null, lines: (current = [text]) });
    }
  }
  return {
    excerpt: placeNotes(
      diff,
      notes.map(({ start, end, lines }) => ({ start, end, note: { lines: start === end ? `L${start}` : `L${start}-${end}`, parts: readNoteParts(lines) } })),
    ),
    texts: texts.map(({ label, lines }) => ({ label, text: lines.join("\n").trim() })),
  };
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
/** La marque de l'agent pour des lignes sautées : les numéros ne se suivent plus. */
const SKIPPED = /^\s*\[(?:…|\.\.\.)\]\s*$/;

/** Les lignes d'un extrait, numérotées depuis les en-têtes `@@` : du nouveau fichier, ou de l'ancien pour une ligne retirée. */
function readDiff(lines: string[]): DiffLine[] {
  let removedNumber: number | null = null;
  let number: number | null = null;
  return lines.flatMap((line): DiffLine[] => {
    const hunk = HUNK.exec(line);
    if (hunk !== null) {
      [removedNumber, number] = [Number(hunk[1]), Number(hunk[2])];
      return [];
    }
    if (SKIPPED.test(line)) {
      [removedNumber, number] = [null, null];
      return [{ kind: "context", number, text: line.trim() }];
    }
    if (line.startsWith("\\")) return [{ kind: "context", number: null, text: line }];
    const kind = line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "context";
    const shown = { kind, number: kind === "removed" ? removedNumber : number, text: line.replace(/^[-+ ]/, "") } as const;
    if (removedNumber !== null && kind !== "added") removedNumber++;
    if (number !== null && kind !== "removed") number++;
    return [shown];
  });
}

/** Place chaque note sous la dernière ligne qu'elle commente, du nouveau fichier d'abord ; sans numéro qui y mène, sous l'extrait. */
function placeNotes(diff: DiffLine[], notes: { start: number; end: number; note: Note }[]): ExcerptRow[] {
  const placed = notes.map(({ start, end, note }) => {
    const commented = (removed: boolean) =>
      diff.reduce(
        (last, { kind, number }, index) =>
          (kind === "removed") === removed && number !== null && start <= number && number <= end ? index : last,
        -1,
      );
    const inNewFile = commented(false);
    const under = inNewFile === -1 ? commented(true) : inNewFile;
    return { under: under === -1 ? diff.length - 1 : under, row: { row: "note", ...note } as const };
  });
  const notesUnder = (index: number) => placed.filter(({ under }) => under === index).map(({ row }) => row);
  return [...notesUnder(-1), ...diff.flatMap((line, index): ExcerptRow[] => [{ row: "line", ...line }, ...notesUnder(index)])];
}

/** Le texte d'une note et les diffs qu'elle cite, sans le retrait qui les range sous sa puce. */
function readNoteParts(indented: string[]): NotePart[] {
  const lines = indented.map((line, index) => (index === 0 ? line : line.replace(/^ {1,2}/, "")));
  const parts: NotePart[] = [];
  let text: string[] = [];
  const flush = () => {
    const joined = text.join("\n").trim();
    if (joined !== "") parts.push({ kind: "text", text: joined });
    text = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const end = FENCE.exec(lines[index]!)?.[3]!.trim() === "diff" ? fenceEnd(lines, index) : null;
    if (end === null) {
      text.push(lines[index]!);
      continue;
    }
    flush();
    parts.push({ kind: "diff", lines: readDiff(lines.slice(index + 1, end)) });
    index = end;
  }
  flush();
  return parts;
}
