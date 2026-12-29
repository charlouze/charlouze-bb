// Le format de `/guided-review` : pur, il lit dans un message de l'agent les éléments et les couches qu'il présente. Ce format est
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

interface PresentedItemHeader {
  /** Le nom de l'élément, `E4`, ou `V2` pour une vérification manuelle. */
  key: string;
  title: string;
  tickets: Ticket[];
  /** Vrai quand l'agent y répond à un commentaire que l'humain a laissé dans une review précédente. */
  commentReply: boolean;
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

/** Ce qu'une review fait d'un élément : une demande dans son fil, un point refusé, une vérification échouée, un fil résolu, une case cochée, une vérification reportée. */
export type Outcome = "requested" | "refused" | "failed" | "resolved" | "checked" | "postponed";

/** La section d'une couche dans la soumission, telle qu'un message la montre. */
export interface ShownLayerSection {
  kind: "layerSection";
  /** Le numéro de la pull request de la couche. */
  layer: number;
  proposedEvent: ReviewEvent | null;
  /** Le message de la review, qui sera posté. */
  body: string;
  /** Combien d'éléments de la couche ont chaque issue. */
  outcomes: Record<Outcome, number>;
}

/** Vrai pour une vérification manuelle, faux pour un élément jugé sur le diff. */
export const isManualCheck = ({ key }: { key: string }) => key.startsWith("V");

const ITEM_START = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*(?:\*\*)?([EV]\d+)(?!\d)/u;
const LAYER_START = /^\s*📤️?\s*\*\*#(\d+)\*\*(?:\s*[-–—]\s*\*\*(.+?)\*\*)?/u;
// - ↩ E4 · le reste. Sur une vérification manuelle, ✗ dit un échec.
const OUTCOME_BY_MARK: Record<string, Outcome> = { "↩": "requested", "✓": "resolved", "☑": "checked", "✗": "refused", "⏸": "postponed" };
const OUTCOME_LINE = /^\s*[-*+]\s+(↩|✓|☑|✗|⏸)\uFE0F?\s*(?:\*\*)?([EV])\d/u;
// 🔎 **E4** - **titre** : le reste. Le titre peut contenir une mise en forme : il va jusqu'au dernier gras fermant que suit « : » ou la fin de la ligne.
const ITEM_HEADER = /^\s*(?:[-*+]\s+|#+\s+)?🔎️?\s*\*\*[EV]\d+\*\*\s*[-–—]\s*\*\*(.+)\*\*\s*(?::\s*(.*))?$/u;
// Le lien vient du texte de l'agent et devient cliquable : seul le https en est un.
const TICKET = /\[#(\d+)\]\((https:\/\/[^\s)]+)?/g;
const COMMENT_REPLY = /^réponse à ton commentaire(?!\p{L})/u;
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
export function splitAgentMessage(text: string): { parts: (PresentedItem | ShownLayerSection)[]; otherText: string } {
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

/** La couche dont la section s'ouvre à la première de ces lignes ; `sectionFollows` : une autre section la suit. */
function readLayerSection([header, ...lines]: MessageLine[], sectionFollows: boolean): ShownLayerSection {
  const [, layer, eventName] = LAYER_START.exec(header!.text)!;
  const outcomes: ShownLayerSection["outcomes"] = { requested: 0, refused: 0, failed: 0, resolved: 0, checked: 0, postponed: 0 };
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

/** Le titre et ce qui suit ses deux-points, que l'agent sépare par « · » : la mention d'une réponse à un commentaire, les tickets et le fichier. */
function readHeader(line: string): Omit<PresentedItemHeader, "key"> | null {
  const match = ITEM_HEADER.exec(line);
  if (match === null) return null;
  const rest = match[2] ?? "";
  return {
    // Le titre se montre dans un bouton, sans mise en forme.
    title: match[1]!.replace(/`([^`]*)`|\*+/g, "$1").trim(),
    tickets: [...rest.matchAll(TICKET)].map(([, number, url]) => ({ number: Number(number), url: url ?? null })),
    commentReply: COMMENT_REPLY.test(rest),
    location: /`([^`]+:\d+-\d+)`/.exec(rest)?.[1] ?? null,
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
