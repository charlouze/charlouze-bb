// Le lecteur du grilling : pur, sans rien de bb. Il lit les messages du thread et rend la vue du grilling.
// Il tient aussi la forme sous laquelle les réponses non envoyées sont stockées : elle n'est décrite qu'ici.
import { z } from "zod";

export interface ThreadMessage {
  id: string;
  author: "human" | "agent";
  text: string;
}

export interface Question {
  number: number;
  title: string;
  body: string;
  recommendation: string;
}

export interface Series {
  id: string;
  questions: Question[];
}

/** Une réponse donnée dans la bannière : « Oui », qui accepte la recommandation, ou une réponse libre. */
export const answerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("yes") }).strict(),
  z.object({ kind: z.literal("free"), text: z.string().refine((text) => text.trim() !== "") }).strict(),
]);
export type Answer = z.infer<typeof answerSchema>;

/** La clé d'une question parmi les réponses non envoyées d'une série : `Q4`. */
export const questionKey = (number: number) => `Q${number}`;

export interface CurrentSeriesQuestion extends Question {
  /** La réponse non envoyée, ou `null` tant qu'il n'y en a pas : la question partira « en suspens ». */
  unsentAnswer: Answer | null;
  /** Le texte dont « Discuter » pré-remplit le composer : le préfixe d'un message de discussion (D15). */
  discussionPrefix: string;
  /**
   * La discussion de la question, dans l'ordre (D16) : chaque message de discussion, sans son préfixe,
   * suivi des messages de l'agent qui lui répondent.
   */
  discussion: ThreadMessage[];
}

export interface CurrentSeries {
  id: string;
  questions: CurrentSeriesQuestion[];
  answeredCount: number;
  /** Le message de réponse que « Envoyer la série » envoie (D12). */
  answerMessage: string;
}

export interface GrillingInput {
  messages: ThreadMessage[];
  /** Les réponses non envoyées telles que stockées, sans garantie de forme. */
  unsentAnswers?: unknown;
  /** L'agent travaille encore : son dernier message peut être en cours d'écriture. */
  agentWorking?: boolean;
}

/** Une décision réglée : une question dont la réponse lue n'est pas « en suspens » (D9). */
export interface SettledDecision {
  seriesId: string;
  number: number;
  title: string;
  /** La réponse lue dans le message de réponse, ou dans la dernière ligne « Je reviens sur Qn » qui la remplace. */
  answer: string;
  /** Le texte dont choisir la décision pré-remplit le composer : « Je reviens sur Qn : » (D19). */
  revisitPrefix: string;
}

/**
 * Une section de l'onglet Grilling, dans l'ordre de l'onglet (D18). Une section vide n'est jamais rendue.
 * Les sections venues du fichier d'état s'ajoutent à cette union.
 */
export type TabSection =
  | { kind: "settled"; decisions: SettledDecision[] }
  /** Les questions de la série en cours qui ont une réponse non envoyée (D20). */
  | { kind: "currentSeries"; questions: CurrentSeriesQuestion[] };

/**
 * La vue du grilling d'un thread : ses séries, dans l'ordre, la série en cours et les sections de l'onglet.
 * La série en cours est la dernière série, tant que son message de réponse ne la suit pas : `null` dès qu'il la suit,
 * ou quand le thread n'a pas de série.
 */
export interface GrillingView {
  series: Series[];
  currentSeries: CurrentSeries | null;
  tab: TabSection[];
}

/**
 * Lit les messages du thread, dans leur ordre, et rend la vue du grilling (D5 à D9, D12, D16, D18 à D20).
 * Un message de l'agent est une série s'il se découpe entièrement en questions ; sinon il reste du texte brut.
 * Le message de réponse d'une série est le premier message de l'humain qui la suit sans s'ouvrir sur le préfixe
 * d'un message de discussion : ses réponses y sont lues, et `currentSeries` vaut `null` s'il suit la dernière.
 * Un message de discussion d'une question absente de la série ne la ferme pas, mais n'est rattaché à aucune question,
 * ni les messages de l'agent qui le suivent.
 * Tant que l'agent travaille, son dernier message n'est pas lu : il n'est peut-être pas terminé.
 */
export function readGrilling({ messages, unsentAnswers, agentWorking = false }: GrillingInput): GrillingView {
  const finishedMessages = agentWorking && messages.at(-1)?.author === "agent" ? messages.slice(0, -1) : messages;
  const series: Series[] = [];
  const settled: SettledDecision[] = [];
  let answered = false;
  let discussions = new Map<number, ThreadMessage[]>();
  // La discussion où vont les messages de l'agent : celle du dernier message de discussion, tant que la série est en cours.
  let openDiscussion: ThreadMessage[] | null = null;
  for (const message of finishedMessages) {
    if (message.author === "human") {
      const lines = answerLines(message.text);
      const number = answered ? undefined : discussionMessageQuestion(message.text);
      const last = series.at(-1);
      if (number === undefined && !answered && last !== undefined) settled.push(...settledDecisions(last, lines));
      applyRevisits(settled, lines);
      if (number === undefined) {
        answered = true;
        openDiscussion = null;
        continue;
      }
      if (!series.at(-1)?.questions.some((q) => q.number === number)) {
        openDiscussion = null;
        continue;
      }
      openDiscussion = discussions.get(number) ?? [];
      discussions.set(number, openDiscussion);
      openDiscussion.push({ ...message, text: message.text.replace(DISCUSSION_PREFIX, "") });
      continue;
    }
    const questions = splitSeries(message.text);
    if (questions === null) {
      openDiscussion?.push(message);
      continue;
    }
    replaceAskedAgain(series, settled, questions);
    // Une série qui suit une discussion devient la série en cours : la dernière série l'emporte.
    series.push({ id: message.id, questions });
    answered = false;
    discussions = new Map();
    openDiscussion = null;
  }
  const last = series.at(-1);
  const currentSeries = answered || last === undefined ? null : readCurrentSeries(last, unsentAnswers, discussions);
  return { series, currentSeries, tab: tabSections(settled, currentSeries) };
}

/** Les sections de l'onglet, dans son ordre ; chacune n'y entre que si elle a du contenu (D18). */
function tabSections(settled: SettledDecision[], currentSeries: CurrentSeries | null): TabSection[] {
  const unsent = currentSeries?.questions.filter((q) => q.unsentAnswer !== null) ?? [];
  return [
    ...(settled.length > 0 ? [{ kind: "settled" as const, decisions: settled }] : []),
    ...(unsent.length > 0 ? [{ kind: "currentSeries" as const, questions: unsent }] : []),
  ];
}

interface AnswerLine {
  number: number;
  /** Une ligne « Je reviens sur Qn », qui remplace la réponse d'une décision réglée (D9). */
  revisit: boolean;
  answer: string;
}

/** Le préfixe dont choisir une décision réglée pré-remplit le composer (D19) ; `ANSWER_LINE` le reconnaît. */
const revisitPrefix = (number: number) => `Je reviens sur ${questionKey(number)} : `;
/** Les débuts de ligne `Qn` suivis d'un non-chiffre, après `>`, espaces et `**`, ou `Je reviens sur Qn` (D8, D9). */
const ANSWER_LINE = /^(?:\s|>|\*\*)*([Jj]e reviens sur\s+)?Q(\d+)(?!\d)(.*)$/;
/** Ce qui précède la réponse sur la ligne de son numéro : `**` fermant, un titre ` - **…**` et `:`. */
const ANSWER_LEAD = /^\**\s*(?:-\s*\*\*.*?\*\*)?\s*:?\s*/;
const QUOTE = /^\s*>\s?/;

/**
 * Les lignes de réponse d'un message de l'humain (D8) : le reste de la ligne du numéro, ou, s'il est vide,
 * les lignes suivantes jusqu'au prochain numéro, citations retirées.
 */
function answerLines(text: string): AnswerLine[] {
  const found: (AnswerLine & { following: string[] })[] = [];
  for (const line of text.split("\n")) {
    const match = ANSWER_LINE.exec(line);
    if (match === null) {
      found.at(-1)?.following.push(line.replace(QUOTE, ""));
      continue;
    }
    const [, revisit, number, rest] = match;
    found.push({ number: Number(number), revisit: revisit !== undefined, answer: rest!.replace(ANSWER_LEAD, "").trim(), following: [] });
  }
  return found.map(({ following, ...line }) => ({ ...line, answer: line.answer || following.join("\n").trim() }));
}

const isSettled = (answer: string) => answer !== "" && !answer.toLowerCase().startsWith(deferred);

/** Les décisions réglées par le message de réponse de `series` (D8, D9). */
function settledDecisions(series: Series, lines: AnswerLine[]): SettledDecision[] {
  const answers = new Map(lines.filter((line) => !line.revisit).map((line) => [line.number, line.answer]));
  return series.questions.flatMap((question) => {
    const answer = answers.get(question.number) ?? "";
    if (!isSettled(answer)) return [];
    const { number, title } = question;
    return [{ seriesId: series.id, number, title, answer, revisitPrefix: revisitPrefix(number) }];
  });
}

/**
 * Remplace, dans `settled`, la réponse de chaque décision réglée qu'une ligne « Je reviens sur Qn » vise :
 * la dernière réglée de ce numéro (D9). Une ligne « en suspens » la retire de `settled` ; une ligne vide ne fait rien.
 */
function applyRevisits(settled: SettledDecision[], lines: AnswerLine[]): void {
  for (const line of lines.filter((l) => l.revisit)) {
    const at = settled.map((decision) => decision.number).lastIndexOf(line.number);
    if (at === -1 || line.answer === "") continue;
    if (isSettled(line.answer)) settled[at] = { ...settled[at]!, answer: line.answer };
    else settled.splice(at, 1);
  }
}

/** Retire des séries de `series` les questions sans décision réglée que `asked` repose sous le même titre (D7). */
function replaceAskedAgain(series: Series[], settled: SettledDecision[], asked: Question[]): void {
  const titles = new Set(asked.map((q) => q.title));
  for (const earlier of series) {
    earlier.questions = earlier.questions.filter(
      (q) => !titles.has(q.title) || settled.some((d) => d.seriesId === earlier.id && d.number === q.number),
    );
  }
}

/** Le préfixe d'un message de discussion de la question `number` (D15) ; `DISCUSSION_PREFIX` le reconnaît. */
const discussionPrefix = (number: number) => `Sur ${questionKey(number)}, pas encore une réponse : `;
const DISCUSSION_PREFIX = /^\s*Sur Q(\d+), pas encore une réponse :\s*/;

/**
 * Le numéro de la question que discute le message de discussion `text`, ou `undefined` s'il ne s'ouvre pas sur
 * le préfixe. La question peut être absente de la série.
 */
function discussionMessageQuestion(text: string): number | undefined {
  const match = DISCUSSION_PREFIX.exec(text);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Les réponses non envoyées d'une série, une fois `answer` donnée à la question `number`, à écrire sous `seriesId`.
 * `stored` est ce qui est stocké, sans garantie de forme ; les réponses invalides y sont laissées de côté.
 */
export function withUnsentAnswer(
  stored: unknown,
  seriesId: string,
  number: number,
  answer: Answer,
): Record<string, Record<string, Answer>> {
  return { [seriesId]: { ...storedAnswers(stored, seriesId), [questionKey(number)]: answer } };
}

/** Les clés à effacer pour oublier les réponses non envoyées d'une série, une fois la série envoyée. */
export const unsentAnswerKeys = (seriesId: string): string[] => [seriesId];

/** Les réponses valides stockées pour une série, par clé de question. */
function storedAnswers(stored: unknown, seriesId: string): Record<string, Answer> {
  const forSeries = isRecord(stored) ? stored[seriesId] : undefined;
  if (!isRecord(forSeries)) return {};
  return Object.fromEntries(
    Object.entries(forSeries).flatMap(([key, value]) => {
      const answer = answerSchema.safeParse(value);
      return answer.success ? [[key, answer.data]] : [];
    }),
  );
}

function readCurrentSeries(
  series: Series,
  unsentAnswers: unknown,
  discussions: Map<number, ThreadMessage[]>,
): CurrentSeries {
  const stored = storedAnswers(unsentAnswers, series.id);
  const questions = series.questions.map((question) => ({
    ...question,
    unsentAnswer: stored[questionKey(question.number)] ?? null,
    discussionPrefix: discussionPrefix(question.number),
    discussion: discussions.get(question.number) ?? [],
  }));
  return {
    id: series.id,
    questions,
    answeredCount: questions.filter((q) => q.unsentAnswer !== null).length,
    answerMessage: questions.map((q) => `${questionKey(q.number)} : ${composeAnswer(q.unsentAnswer)}`).join("\n"),
  };
}

const deferred = "en suspens";

function composeAnswer(answer: Answer | null): string {
  if (answer === null) return deferred;
  if (answer.kind === "yes") return "oui";
  return answer.text.trim().replace(/\s*\n\s*/g, " ");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const QUESTION_START = /❓️?\s*\*\*Q/;
// ❓ **Qn<annotation en gras>** <*annotation en italique*> -|–|— **titre** <:> corps (D5)
const QUESTION_HEADER = /^❓️?\s*\*\*Q(\d+)([^*]*)\*\*\s*((?:\*[^*]+\*|_[^_]+_)\s*)?[-–—]\s*\*\*(.+?)\*\*\s*:?\s*(.*)$/;
const RECOMMENDATION = /^➡️?\s*/;
const SEPARATOR = /^\s*---\s*$/;

/** Les questions du message s'il se découpe entièrement au format des séries, sinon null (D5, D6). */
function splitSeries(text: string): Question[] | null {
  const lines = text.split("\n");
  const starts = lines.flatMap((line, index) => (QUESTION_START.test(line) ? [index] : []));
  if (starts.length === 0) return null;
  const questions: Question[] = [];
  for (const [k, start] of starts.entries()) {
    const isLast = k === starts.length - 1;
    const question = parseQuestion(lines.slice(start, isLast ? undefined : starts[k + 1]), isLast);
    if (question === null) return null;
    questions.push(question);
  }
  return questions;
}

function parseQuestion(lines: string[], isLast: boolean): Question | null {
  const header = QUESTION_HEADER.exec(lines[0]!);
  const recommendationAt = lines.findIndex((line) => RECOMMENDATION.test(line));
  if (header === null || recommendationAt < 1) return null;
  const [, number, boldAnnotation, italicAnnotation, title, bodyStart] = header;
  const body = [bodyStart!, ...lines.slice(1, recommendationAt)].join("\n").trim();
  const fromRecommendation = [lines[recommendationAt]!.replace(RECOMMENDATION, ""), ...lines.slice(recommendationAt + 1)];
  // La dernière recommandation s'arrête à son paragraphe : la suite est le texte final du message.
  const recommendationEnd = fromRecommendation.findIndex(
    (line) => SEPARATOR.test(line) || (isLast && line.trim() === ""),
  );
  // Une question qui n'est pas la dernière se clôt par --- ; le texte entre --- et la question suivante est ignoré (D5).
  if (!isLast && recommendationEnd === -1) return null;
  const recommendationLines = recommendationEnd === -1 ? fromRecommendation : fromRecommendation.slice(0, recommendationEnd);
  const recommendation = recommendationLines.join("\n").trim();
  if (title!.trim() === "" || body === "" || recommendation === "") return null;
  const annotation = [boldAnnotation!.trim(), italicAnnotation?.trim() ?? ""].filter((part) => part !== "").join(" ");
  const bodyLead = annotation === "" ? "" : annotation + (bodyStart!.trim() === "" ? "\n\n" : " ");
  return { number: Number(number), title: title!.trim(), body: bodyLead + body, recommendation };
}
