// Le format de `/guided-review` : pur, il lit dans un message de l'agent les éléments et la soumission qu'il présente. Ce format est
// fixé par le framework : aucune consigne ne le demande. Seul `reader.ts` s'en sert, et lui seul interprète la revue.
import { z } from "zod";

/** L'événement d'une review. */
export const reviewEventSchema = z.enum(["comment", "requestChanges", "approve"]);
export type ReviewEvent = z.infer<typeof reviewEventSchema>;

/** Le nom de chaque événement, dans la soumission de l'agent, dans le message qui fait poster et dans l'interface. */
export const REVIEW_EVENT_NAMES: Record<ReviewEvent, string> = {
  comment: "Commenter",
  requestChanges: "Demander des changements",
  approve: "Approuver",
};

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

/** Un ticket de l'élément ; `url` est `null` quand son lien n'est pas en `https`. */
export interface Ticket {
  number: number;
  url: string | null;
}

/** Ce qu'applique le choix de conception sur lequel porte l'élément, tel que l'agent l'écrit : `ADR 0001`, `C3`. Vide quand son en-tête ne nomme rien. */
export interface DesignChoice {
  adrs: string[];
  validatedChoices: string[];
}

interface PresentedItemHeader {
  /** Le nom de l'élément, `E4`, ou `V2` pour une vérification manuelle. */
  key: string;
  title: string;
  tickets: Ticket[];
  /** Vrai quand l'agent y répond à un commentaire que l'humain a laissé dans une review précédente. */
  commentReply: boolean;
  /** `null` quand l'élément ne porte pas sur un choix de conception. */
  designChoice: DesignChoice | null;
  /** Le fichier et ses lignes, `chemin:41-41`, ou `null` pour un élément qui ne vise aucune ligne. */
  location: string | null;
}

export interface PresentedFullItem extends PresentedItemHeader {
  kind: "full";
  excerpt: ExcerptRow[];
  texts: LabelledText[];
  proposedVerdict: ProposedVerdict;
}

export interface PresentedTrivialItem extends PresentedItemHeader {
  kind: "trivial";
  reason: string;
}

/** Un élément dont seul le numéro se lit. */
export interface PresentedUnreadableItem extends Pick<PresentedItemHeader, "key"> {
  kind: "unreadable";
  text: string;
}

/** Un élément tel que l'agent le présente dans un message. */
export type PresentedItem = PresentedFullItem | PresentedTrivialItem | PresentedUnreadableItem;

/** Ce que la review fait d'un élément et que l'humain relit avant de la faire poster : une demande, un point refusé, un échec ou un report. */
export interface Outcome {
  /** `requested` et `refused` sont toutes deux des demandes au sens du glossaire : `changeRequest`, qui les couvre, n'en nomme donc aucune. */
  kind: "requested" | "refused" | "failed" | "postponed";
  /** Le nom de l'élément, `E4` ou `V2`, ou `null` quand la ligne n'en donne pas : `text` garde alors tout ce qu'elle dit. */
  key: string | null;
  /** Le fichier et ses lignes, `chemin:41-41`, ou `null` quand la ligne n'en donne pas. */
  location: string | null;
  /** Le texte entier, sans les guillemets qui l'entourent ; vide quand l'agent n'en écrit pas. */
  text: string;
}

/** La soumission, telle qu'un message la montre. */
export interface ShownSubmission {
  kind: "submission";
  /** La pull request que vise la review. */
  pullRequest: { number: number; url: string };
  /** `null` quand l'événement ne se lit pas. */
  proposedEvent: ReviewEvent | null;
  /** Le message de la review, qui sera posté ; sans ligne d'élément, suivi de ce que l'agent écrit ensuite, que rien n'en distingue. */
  body: string;
  /** Dans l'ordre où l'agent les montre. */
  outcomes: Outcome[];
  resolvedCount: number;
  checkedCount: number;
}

/** Vrai pour une vérification manuelle, faux pour un élément jugé sur le diff. */
export const isManualCheck = ({ key }: { key: string }) => key.startsWith("V");

const ITEM_START = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*(?:\*\*)?([EV]\d+)(?!\d)/u;
// 📤 **Soumission** - **événement** : [PR #n](lien). Sans lien en https, la ligne n'ouvre rien : le message reste ordinaire.
const SUBMISSION_START = /^\s*📤️?\s*\*\*Soumission\*\*([^[]*):\s*\[[^\]]*#(\d+)\]\((https:\/\/[^\s)]+)\)/u;
// - ↩ E4 · le reste. Sur une vérification manuelle, ✗ dit un échec. Le numéro peut manquer : `outcomeStartsIn` dit quand.
const OUTCOME_LINE = /^\s*(?:[-*+]\s+)?(↩|✓|☑|✗|⏸)\uFE0F?\s*(?:(?:\*\*)?([EV]\d+)(?:\*\*)?\s*)?(.*)$/u;
// · `chemin:10-18` · refusé : le texte. Le fichier et le mot peuvent manquer.
const OUTCOME_DETAILS = /^(?:·\s*`([^`]+)`\s*)?(?:·\s*(?:refusé|échoué|reporté)e?\s*)?(?::\s*(.*))?$/su;
// 🔎 **E4** - **titre** : le reste. Le titre peut contenir une mise en forme : il va jusqu'au dernier gras fermant que suit « : » ou la fin de la ligne.
const ITEM_HEADER = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*\*\*[EV]\d+\*\*\s*[-–—]\s*\*\*(.+)\*\*\s*(?::\s*(.*))?$/u;
// Le lien vient du texte de l'agent et devient cliquable : seul le https en est un.
const TICKET = /\[#(\d+)\]\((https:\/\/[^\s)]+)?/g;
const COMMENT_REPLY = /^réponse à ton commentaire(?!\p{L})/u;
const DESIGN_CHOICE = /^choix de conception(?!\p{L})/u;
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
  const lines = text.split(/\r?\n/);
  let quotedUntil = -1;
  return lines.map((line, index) => {
    if (index > quotedUntil) quotedUntil = fenceEnd(lines, index) ?? quotedUntil;
    return { text: line, quoted: index <= quotedUntil };
  });
}

/** Ce qu'un message de l'agent présente, dans l'ordre : ses éléments et sa soumission. `otherText` est ce qu'il écrit hors d'eux. */
export function splitAgentMessage(text: string): { parts: (PresentedItem | ShownSubmission)[]; otherText: string } {
  const lines = readLines(text);
  const starts = lines.flatMap((line, index) =>
    !line.quoted && (ITEM_START.test(line.text) || SUBMISSION_START.test(line.text)) ? [index] : [],
  );
  const others = [lines.slice(0, starts[0])];
  const parts = starts.map((start, k) => {
    const following = lines.slice(start, starts[k + 1]);
    const key = ITEM_START.exec(lines[start]!.text)?.[1];
    if (key === undefined) return readSubmission(following);
    const { item, lineCount } = readItem(key, following);
    others.push(following.slice(lineCount));
    return item;
  });
  return { parts, otherText: others.map(withoutOuterSeparators).filter((other) => other !== "").join("\n\n") };
}

/** La soumission qui s'ouvre à la première de ces lignes. */
function readSubmission([header, ...lines]: MessageLine[]): ShownSubmission {
  const [, eventName, number, url] = SUBMISSION_START.exec(header!.text)!;
  const outcomeStarts = outcomeStartsIn(lines);
  const marked = outcomeStarts.map((start, k) => {
    const next = outcomeStarts[k + 1];
    // Entre deux lignes, tout est à la première ; après la dernière, l'agent écrit autre chose.
    return readOutcome(lines[start]!.text, next === undefined ? textContinuation(lines.slice(start)) : lines.slice(start + 1, next));
  });
  return {
    kind: "submission",
    pullRequest: { number: Number(number), url: url! },
    proposedEvent: reviewEventSchema.options.find((event) => REVIEW_EVENT_NAMES[event].toLowerCase() === eventName!.replace(/^[\s*–—-]+|[\s*]+$/g, "").toLowerCase()) ?? null,
    // Sans ligne d'élément, rien ne sépare le message de ce que l'agent écrit ensuite : tout se montre, pour ne rien cacher de ce qui sera posté.
    body: withoutOuterSeparators(lines.slice(0, outcomeStarts[0])).replace(/^\*\*Message\s*:?\*\*\s*:?\s*/, ""),
    outcomes: marked.filter((outcome) => typeof outcome !== "string"),
    resolvedCount: marked.filter((outcome) => outcome === "resolved").length,
    checkedCount: marked.filter((outcome) => outcome === "checked").length,
  };
}

/**
 * Où s'ouvre chaque ligne de la soumission. Sans numéro d'élément, `↩`, `✗` et `⏸` n'en ouvrent une qu'après `✓`, `☑` ou `⏸`, où une
 * demande ou un échec passerait inaperçu. Avant toute ligne, c'est le message de la review ; après `↩` ou `✗`, c'est la suite de leur texte.
 */
function outcomeStartsIn(lines: MessageLine[]): number[] {
  let openMark: string | null = null;
  return lines.flatMap(({ text, quoted }, index) => {
    const [, mark, key] = (quoted ? null : OUTCOME_LINE.exec(text)) ?? [];
    if (mark === undefined) return [];
    if (key === undefined && ("✓☑".includes(mark) || openMark === null || "↩✗".includes(openMark))) return [];
    openMark = mark;
    return [index];
  });
}

/** Ce que dit cette ligne, avec la suite de son texte ; un point résolu et une case cochée ne font que se compter. */
function readOutcome(line: string, continuation: MessageLine[]): Outcome | "resolved" | "checked" {
  const [, mark, key, rest] = OUTCOME_LINE.exec(line)!;
  if (mark === "✓") return "resolved";
  if (mark === "☑") return "checked";
  const kind = mark === "↩" ? "requested" : mark === "⏸" ? "postponed" : key !== undefined && isManualCheck({ key }) ? "failed" : "refused";
  const written = [rest!, ...withoutCommonIndent(continuation.map(({ text }) => text))].join("\n").trim();
  // Une ligne qui s'écarte du format garde tout ce qu'elle dit.
  const [, location = null, text = ""] = (key === undefined ? null : OUTCOME_DETAILS.exec(written)) ?? [undefined, undefined, written.replace(/^·\s*/, "")];
  return { kind, key: key ?? null, location, text: withoutOuterQuotes(text.trim()) };
}

/** Les lignes qui continuent le texte de la première : celles de sa citation « … », puis de son paragraphe, puis en retrait. */
function textContinuation([first, ...following]: MessageLine[]): MessageLine[] {
  const quoteDepth = (text: string) => text.split("«").length - text.split("»").length;
  const continuation: MessageLine[] = [];
  let openQuotes = quoteDepth(first!.text);
  let previous = first!;
  for (const line of following) {
    const indentedOrBlank = /^(?:\s|$)/.test(line.text);
    const sameParagraph = previous.text.trim() !== "" && !SEPARATOR.test(line.text);
    if (openQuotes <= 0 && !indentedOrBlank && !sameParagraph && !(line.quoted && previous.quoted)) break;
    openQuotes += quoteDepth(line.text);
    continuation.push(line);
    previous = line;
  }
  return continuation;
}

/** Ces lignes sans le retrait qui les range toutes sous leur puce : celui du code qu'elles citent reste. */
function withoutCommonIndent(lines: string[]): string[] {
  const indent = Math.min(...lines.filter((line) => line.trim() !== "").map((line) => line.search(/\S/)));
  return lines.map((line) => line.slice(indent));
}

/** Le texte sans ses guillemets, quand une seule citation le prend en entier : « un » ou « deux » les garde. */
function withoutOuterQuotes(text: string): string {
  const inner = /^«\s*(.*?)\s*»$/su.exec(text)?.[1];
  return inner === undefined || /^[^«]*»/.test(inner) ? text : inner;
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

/** Le titre et ce qui suit ses deux-points, que l'agent sépare par « · » : la mention d'une réponse à un commentaire, celle d'un choix de conception, les tickets et le fichier. */
function readHeader(line: string): Omit<PresentedItemHeader, "key"> | null {
  const match = ITEM_HEADER.exec(line);
  if (match === null) return null;
  const rest = match[2] ?? "";
  return {
    // Le titre se montre dans un bouton, sans mise en forme.
    title: match[1]!.replace(/`([^`]*)`|\*+/g, "$1").trim(),
    tickets: [...rest.matchAll(TICKET)].map(([, number, url]) => ({ number: Number(number), url: url ?? null })),
    commentReply: COMMENT_REPLY.test(rest),
    designChoice: readDesignChoice(rest),
    location: /`([^`]+:\d+-\d+)`/.exec(rest)?.[1] ?? null,
  };
}

/** Le choix de conception que mentionne l'en-tête, `choix de conception, ADR 0001, C3` ; une référence d'une autre forme est ignorée. */
function readDesignChoice(rest: string): DesignChoice | null {
  const mention = rest.split("·").map((part) => part.trim()).find((part) => DESIGN_CHOICE.test(part));
  if (mention === undefined) return null;
  const references = mention.split(",").map((reference) => reference.trim());
  return {
    adrs: references.filter((reference) => /^ADR \d{4}$/.test(reference)),
    validatedChoices: references.filter((reference) => /^C\d+$/.test(reference)),
  };
}

function readTrivialItem(key: string, line: string): PresentedTrivialItem | null {
  const [, headerLine, reason] = TRIVIAL_VERDICT.exec(line) ?? [];
  const header = headerLine === undefined ? null : readHeader(headerLine);
  if (header === null) return null;
  return { kind: "trivial", key, ...header, reason: reason! };
}

function readFullItem(key: string, lines: MessageLine[]): { item: PresentedFullItem; lineCount: number } | null {
  const header = readHeader(lines[0]!.text);
  const verdictAt = lines.findIndex(({ text, quoted }) => !quoted && PROPOSED_VERDICT.test(text));
  if (header === null || verdictAt < 1) return null;
  const blank = lines.findIndex(({ text, quoted }, index) => index > verdictAt && !quoted && text.trim() === "");
  const verdictEnd = blank === -1 ? lines.length : blank;
  const verdictText = joinLines(lines.slice(verdictAt, verdictEnd)).replace(PROPOSED_VERDICT, "");
  const proposedVerdict = isManualCheck({ key }) ? readProposedCheckVerdict(verdictText) : readProposedVerdict(verdictText);
  return { item: { kind: "full", key, ...header, ...readBody(lines.slice(1, verdictAt)), proposedVerdict }, lineCount: verdictEnd };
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
function readBody(lines: MessageLine[]): Pick<PresentedFullItem, "excerpt" | "texts"> {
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
