// Le lecteur de la revue guidée : pur, sans rien de bb. Il lit les messages du thread, élément par élément, et rend la vue de
// la revue, que l'app affiche sans rien recalculer. Le format des éléments est fixé par le framework : aucune consigne ne le demande.
import type { ThreadMessage } from "../thread";

export interface GuidedReviewInput {
  messages: ThreadMessage[];
}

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

/** Le verdict proposé. `okIf` est celui d'une vérification manuelle : elle passe si l'humain voit ce que dit `text`. */
export interface ProposedVerdict {
  kind: "ok" | "okIf" | "changeRequest" | "postponed";
  /** Ce que l'agent écrit après le verdict : la demande, ce qu'il faut voir, la raison ; vide quand il n'ajoute rien. */
  text: string;
}

/** Le dernier verdict que l'humain a envoyé pour un élément, et le texte qu'il a écrit. */
export interface SentVerdict {
  kind: "ok" | "changeRequest" | "failed" | "postponed";
  text: string;
}

interface ReviewItemBase {
  /** Le nom de l'élément, `E4`, ou `V2` pour une vérification manuelle. */
  key: string;
  sentVerdict: SentVerdict | null;
  /** Vrai quand son verdict est envoyé, ou qu'une soumission montrée après lui l'a clos, en suspens ou non. */
  judged: boolean;
  /** Vrai quand l'humain l'a mis en suspens : il n'attend pas de verdict, jusqu'à ce que l'agent le présente de nouveau. */
  onHold: boolean;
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
}

/** Un élément dont seul le numéro se lit, montré en texte brut. */
export interface UnreadableItem extends ReviewItemBase {
  kind: "unreadable";
  text: string;
}

export type ReviewItem = FullItem | TrivialItem | UnreadableItem;

/** La ligne de la revue : combien d'éléments ont un verdict envoyé, parmi ceux qui en attendent un, combien de triviaux restent, et combien d'éléments, triviaux compris, sont en suspens. */
export interface ReviewLine {
  verdictCount: number;
  expectedCount: number;
  trivialCount: number;
  onHoldCount: number;
}

/** La vue de la revue guidée d'un thread. Chaque liste suit l'ordre où l'agent a présenté ses éléments pour la première fois. */
export interface GuidedReviewView {
  /** Combien d'éléments l'agent a présentés dans le thread, clos ou non. */
  itemCount: number;
  /** Les demandes proposées, et les éléments sans verdict proposé. */
  proposedChangeRequests: (FullItem | UnreadableItem)[];
  proposedOks: FullItem[];
  trivialItems: TrivialItem[];
  manualChecks: (FullItem | UnreadableItem)[];
  /** `null` avant le premier élément, et quand une soumission a clos tous les éléments. */
  reviewLine: ReviewLine | null;
  /** L'élément à ouvrir quand l'humain ouvre la revue : le premier, demande proposée puis vérification manuelle, qui attend un verdict. */
  firstOpened: string | null;
}

type PresentedItem = Presented<FullItem> | Presented<TrivialItem> | Presented<UnreadableItem>;
type Presented<Item> = Omit<Item, "sentVerdict" | "judged" | "onHold">;

/** Ce que le thread dit d'un élément : sa dernière présentation, et ce qui l'a suivie. */
interface ItemHistory {
  presented: PresentedItem;
  sentVerdict: SentVerdict | null;
  onHold: boolean;
  /** Vrai quand une soumission a suivi sa dernière présentation. */
  closedBySubmission: boolean;
}

/** Lit les messages du thread, dans leur ordre, et rend la vue de la revue guidée. */
export function readGuidedReview({ messages }: GuidedReviewInput): GuidedReviewView {
  const histories = [...readHistories(messages).values()];
  const items = histories.map(
    ({ presented, sentVerdict, onHold, closedBySubmission }): ReviewItem => ({ ...presented, sentVerdict, judged: closedBySubmission || sentVerdict !== null, onHold }),
  );
  const trivialItems = items.filter((item) => item.kind === "trivial");
  const nonTrivialItems = items.filter((item) => item.kind !== "trivial");
  const manualChecks = nonTrivialItems.filter(isManualCheck);
  const proposedOks = nonTrivialItems.filter((item): item is FullItem => !isManualCheck(item) && item.kind === "full" && item.proposedVerdict.kind === "ok");
  const proposedChangeRequests = nonTrivialItems.filter((item) => !isManualCheck(item) && !proposedOks.some((ok) => ok === item));

  const open = histories.filter(({ closedBySubmission }) => !closedBySubmission);
  const notOnHold = open.filter(({ onHold }) => !onHold);
  const expected = notOnHold.filter(({ presented }) => presented.kind !== "trivial");
  return {
    itemCount: items.length,
    proposedChangeRequests,
    proposedOks,
    trivialItems,
    manualChecks,
    reviewLine:
      open.length === 0
        ? null
        : {
            verdictCount: expected.filter(({ sentVerdict }) => sentVerdict !== null).length,
            expectedCount: expected.length,
            trivialCount: notOnHold.length - expected.length,
            onHoldCount: open.length - notOnHold.length,
          },
    firstOpened: [...proposedChangeRequests, ...manualChecks].find(isMissingVerdict)?.key ?? null,
  };
}

const isManualCheck = ({ key }: { key: string }) => key.startsWith("V");
const isMissingVerdict = ({ judged, onHold }: ReviewItem) => !judged && !onHold;

/**
 * Chaque élément du thread, par son nom : la dernière présentation remplace les précédentes. Présenté de nouveau autrement qu'en
 * trivial, il perd son verdict envoyé : il en attend un autre. Présenté de nouveau, il n'est plus en suspens.
 */
function readHistories(messages: ThreadMessage[]): Map<string, ItemHistory> {
  const histories = new Map<string, ItemHistory>();
  for (const { author, text } of messages) {
    if (author === "human") {
      for (const [key, verdict] of verdictLines(text)) {
        const history = histories.get(key);
        if (history === undefined) continue;
        history.sentVerdict = readSentVerdict(verdict, history.presented);
        history.onHold = history.sentVerdict === null;
      }
      continue;
    }
    for (const part of splitAgentMessage(text)) {
      if (part === "submission") {
        for (const history of histories.values()) history.closedBySubmission = true;
        continue;
      }
      const previous = histories.get(part.key);
      histories.set(part.key, {
        presented: part,
        sentVerdict: part.kind === "trivial" ? (previous?.sentVerdict ?? null) : null,
        onHold: false,
        closedBySubmission: false,
      });
    }
  }
  return histories;
}

// E4 : <verdict>, ou Je reviens sur E4 : <verdict>, le numéro en gras ou non.
const VERDICT_LINE = /^\s*(?:Je reviens sur\s+)?(?:\*\*)?([EV]\d+)(?:\*\*)?\s*:(?:\*\*)?\s*(\S.*)$/i;

/** Les verdicts d'un message de l'humain, dans l'ordre de ses lignes. */
const verdictLines = (text: string): [key: string, verdict: string][] =>
  text.split("\n").flatMap((line) => {
    const match = VERDICT_LINE.exec(line);
    return match === null ? [] : [[match[1]!.toUpperCase(), match[2]!.trim()] as [string, string]];
  });

/** Ce que vaut le verdict écrit, ou `null` pour `en suspens`, qui n'en est pas un : `oui` adopte le verdict proposé, et tout autre texte que `ok` ou un report demande un changement. */
function readSentVerdict(text: string, item: PresentedItem): SentVerdict | null {
  const bare = text.replace(/[\s.!]+$/, "").toLowerCase();
  if (bare === "en suspens") return null;
  if (bare === "ok" || /^ok\s*:/.test(bare)) return { kind: "ok", text };
  if (bare === "oui") {
    const proposed = item.kind === "full" ? item.proposedVerdict.kind : "ok";
    return { kind: proposed === "okIf" ? "ok" : proposed, text };
  }
  if (!isManualCheck(item)) return { kind: "changeRequest", text };
  return { kind: /^reportée?(?!\p{L})/u.test(bare) ? "postponed" : "failed", text };
}

const ITEM_START = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*(?:\*\*)?([EV]\d+)(?!\d)/u;
const SUBMISSION_START = /^\s*📤️?\s*\*\*#\d+\*\*/u;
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

/** Ce qu'un message de l'agent présente, dans l'ordre : ses éléments, et la soumission pour chacune de ses sections. */
function splitAgentMessage(text: string): (PresentedItem | "submission")[] {
  const lines = readLines(text);
  const starts = lines.flatMap((line, index) =>
    !line.quoted && (ITEM_START.test(line.text) || SUBMISSION_START.test(line.text)) ? [index] : [],
  );
  return starts.map((start, k) => {
    const key = ITEM_START.exec(lines[start]!.text)?.[1];
    return key === undefined ? "submission" : readItem(key, lines.slice(start, starts[k + 1]));
  });
}

/** L'élément qui s'ouvre à la première de ces lignes ; ce qui le suit dans le message est ignoré. */
function readItem(key: string, following: MessageLine[]): PresentedItem {
  const separator = following.findIndex(({ text, quoted }) => !quoted && SEPARATOR.test(text));
  const lines = separator === -1 ? following : following.slice(0, separator);
  return readTrivialItem(key, lines[0]!.text) ?? readFullItem(key, lines) ?? { kind: "unreadable", key, text: unreadableText(lines) };
}

/** Le texte brut d'un élément ; celui d'une ligne de liste s'arrête à son paragraphe, que suit un autre texte du message. */
function unreadableText(lines: MessageLine[]): string {
  const blank = /^\s*[-*+]\s/.test(lines[0]!.text) ? lines.findIndex(({ text }) => text.trim() === "") : -1;
  return joinLines(blank === -1 ? lines : lines.slice(0, blank));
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

function readFullItem(key: string, lines: MessageLine[]): Presented<FullItem> | null {
  const header = readHeader(lines[0]!.text);
  const verdictAt = lines.findIndex(({ text, quoted }) => !quoted && PROPOSED_VERDICT.test(text));
  if (header === null || verdictAt < 1) return null;
  const { rest: _, ...shown } = header;
  const verdictEnd = lines.findIndex(({ text }, index) => index > verdictAt && text.trim() === "");
  const verdictText = joinLines(lines.slice(verdictAt, verdictEnd === -1 ? undefined : verdictEnd)).replace(PROPOSED_VERDICT, "");
  return { kind: "full", key, ...shown, ...readBody(lines.slice(1, verdictAt)), proposedVerdict: readProposedVerdict(verdictText) };
}

/** Le verdict proposé. Tout texte que le format ne prévoit pas est une demande : l'humain le lira avant d'accepter. */
function readProposedVerdict(text: string): ProposedVerdict {
  const match = /^\**(ok si|ok|reportée|demander)(?!\p{L})\**\s*[:,.]?\s*(.*)$/isu.exec(text);
  if (match === null) return { kind: "changeRequest", text };
  const kinds = { "ok si": "okIf", ok: "ok", reportée: "postponed", demander: "changeRequest" } as const;
  return { kind: kinds[match[1]!.toLowerCase() as keyof typeof kinds], text: match[2]! };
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
