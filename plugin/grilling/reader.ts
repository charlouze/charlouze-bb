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
  /** La série où la question est posée : ses réponses non envoyées y sont stockées. */
  seriesId: string;
  /** La réponse non envoyée, ou `null` tant qu'il n'y en a pas : la question partira « en suspens ». */
  unsentAnswer: Answer | null;
}

export interface CurrentSeries {
  /** Les séries réunies dans la série en cours, dans leur ordre. */
  seriesIds: string[];
  questions: CurrentSeriesQuestion[];
  answeredCount: number;
  /** Le message de réponse que « Envoyer la série » envoie (D12). */
  answerMessage: string;
}

export interface GrillingInput {
  messages: ThreadMessage[];
  /** Les réponses non envoyées telles que stockées, sans garantie de forme. */
  unsentAnswers?: unknown;
}

/**
 * La vue du grilling d'un thread : ses séries, dans l'ordre, et la série en cours.
 * La série en cours réunit les dernières séries, qui se suivent sans message de l'humain entre elles : `null` dès
 * qu'un message de l'humain suit la dernière, ou quand le thread n'a pas de série.
 */
export interface GrillingView {
  series: Series[];
  currentSeries: CurrentSeries | null;
}

/**
 * Lit les messages du thread, dans leur ordre, et rend la vue du grilling (D5, D6, D12).
 * Un message de l'agent est une série s'il se découpe entièrement en questions ; sinon il reste du texte brut.
 * Les séries qui se suivent sans message de l'humain entre elles forment la série en cours ;
 * `currentSeries` vaut `null` dès qu'un message de l'humain suit la dernière série.
 */
export function readGrilling({ messages, unsentAnswers }: GrillingInput): GrillingView {
  const series: Series[] = [];
  let seriesInCurrent: Series[] = [];
  for (const message of messages) {
    if (message.author === "human") {
      seriesInCurrent = [];
      continue;
    }
    const questions = splitSeries(message.text);
    if (questions === null) continue;
    series.push({ id: message.id, questions });
    seriesInCurrent.push(series.at(-1)!);
  }
  return { series, currentSeries: seriesInCurrent.length === 0 ? null : readCurrentSeries(seriesInCurrent, unsentAnswers) };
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

/**
 * Les clés à effacer pour oublier les réponses non envoyées de la série en cours, une fois envoyée.
 * Les réponses sont stockées sous la série où chaque question est posée : une clé par série réunie.
 */
export const unsentAnswerKeys = (seriesIds: string[]): string[] => seriesIds;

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

/**
 * La série en cours, faite des séries `seriesInCurrent` : les questions d'une série s'ajoutent à celles des précédentes,
 * et celle qui porte le numéro ou le titre d'une question d'une série précédente la remplace, à sa place. Chaque
 * question lit ses réponses sous sa propre série : une question remplacée n'emporte pas la réponse donnée à l'ancienne.
 */
function readCurrentSeries(seriesInCurrent: Series[], unsentAnswers: unknown): CurrentSeries {
  let questions: CurrentSeriesQuestion[] = [];
  for (const { id, questions: asked } of seriesInCurrent) {
    const stored = storedAnswers(unsentAnswers, id);
    for (const question of asked) {
      questions = addQuestion(questions, { ...question, seriesId: id, unsentAnswer: stored[questionKey(question.number)] ?? null });
    }
  }
  return {
    seriesIds: seriesInCurrent.map((series) => series.id),
    questions,
    answeredCount: questions.filter((q) => q.unsentAnswer !== null).length,
    answerMessage: questions.map((q) => `${questionKey(q.number)} : ${composeAnswer(q.unsentAnswer)}`).join("\n"),
  };
}

/**
 * Les questions de la série en cours, une fois `added` posée : elle prend la place de la première question d'une série
 * précédente qui porte son numéro ou son titre, et en efface une autre qui porterait l'un ou l'autre ; sinon elle s'ajoute.
 */
function addQuestion(questions: CurrentSeriesQuestion[], added: CurrentSeriesQuestion): CurrentSeriesQuestion[] {
  const replaces = (q: CurrentSeriesQuestion) =>
    q.seriesId !== added.seriesId && (q.number === added.number || q.title === added.title);
  const at = questions.findIndex(replaces);
  if (at === -1) return [...questions, added];
  return questions.map((q, index) => (index === at ? added : q)).filter((q) => !replaces(q));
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
