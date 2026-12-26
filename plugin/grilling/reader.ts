// Le lecteur du grilling : pur, sans rien de bb. Il lit les messages du thread et rend la vue du grilling.
// Il tient aussi la forme sous laquelle les réponses non envoyées et la note de la fin du grilling sont stockées, et le
// schéma du fichier d'état : ils ne sont décrits qu'ici.
import { z } from "zod";

export interface ThreadMessage {
  id: string;
  author: "human" | "agent";
  text: string;
}

export interface Question {
  number: number;
  title: string;
  /** Le corps sans la liste de choix qui le clôt ; le corps entier quand la question est sans choix. */
  bodyBeforeChoices: string;
  /** Les choix, dans leur ordre ; aucun, ou au moins deux. */
  choices: Choice[];
  recommendation: string;
  /** L'étiquette du choix recommandé, ou `null` quand la recommandation n'en désigne aucun. */
  recommendedChoiceLabel: string | null;
  /**
   * La raison de la recommandation : ce qui suit l'étiquette du choix recommandé, ou le « Oui » d'une question sans
   * choix ; la recommandation entière quand elle ne s'ouvre sur aucun des deux.
   */
  recommendationReason: string;
}

/** Un choix : son étiquette, `A` ou `1`, et son texte. */
export interface Choice {
  label: string;
  text: string;
}

export interface Series {
  id: string;
  /** Le texte du message avant sa première question ; vide quand il n'y en a pas. */
  textBefore: string;
  questions: Question[];
  /** Le texte du message après sa dernière recommandation ; vide quand il n'y en a pas. */
  textAfter: string;
}

/** Une réponse : « Oui », qui accepte la recommandation d'une question sans choix, un choix par son étiquette, ou une réponse libre. */
export const answerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("yes") }).strict(),
  z.object({ kind: z.literal("choice"), label: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("free"), text: z.string().refine((text) => text.trim() !== "") }).strict(),
]);
export type Answer = z.infer<typeof answerSchema>;

/** Le nom d'une question, dans l'interface, dans le message de réponse et dans les clés des métadonnées : `Q4`. */
export const questionKey = (number: number) => `Q${number}`;

/** L'état de la réponse à une question : aucune, non envoyée, ou envoyée, telle que l'humain l'a écrite. */
export type AnswerState =
  | { kind: "none" }
  | { kind: "unsent"; unsentAnswer: Answer }
  | { kind: "sent"; sentAnswer: string };

export interface CurrentSeriesQuestion extends Question {
  answerState: AnswerState;
  /** Ce que contient le champ de sa réponse libre : le texte pas encore validé, sinon celui de sa réponse libre, sinon rien. */
  freeAnswerText: string;
  /**
   * Le numéro de la question qu'ouvre une réponse à celle-ci : la première sans réponse qui la suit, sinon la première
   * laissée sans réponse ; `null` quand il n'en reste aucune (D13 de #69).
   */
  openedByAnswer: number | null;
}

export interface CurrentSeries extends Pick<Series, "textBefore" | "textAfter"> {
  seriesId: string;
  questions: CurrentSeriesQuestion[];
  /** Combien de ses questions ont une réponse, envoyée ou non. */
  answeredCount: number;
  /** Combien de ses questions n'ont pas de réponse. */
  unansweredCount: number;
  /** Le message de réponse à envoyer, ou `null` tant qu'une question n'a pas de réponse : la série ne peut pas partir. */
  answerMessage: string | null;
  /** Le numéro de la première question sans réponse, ouverte d'abord ; `null` quand toutes en ont une. */
  firstUnanswered: number | null;
}

export interface GrillingInput {
  messages: ThreadMessage[];
  /** Les métadonnées du plugin pour le thread, telles que stockées, sans garantie de forme. */
  metadata?: unknown;
  /** Le contenu du fichier d'état, ou rien quand il est absent ; sans garantie de forme. */
  stateFileContent?: string | null;
  /** Vrai tant que l'agent travaille : son tour n'est pas fini. */
  agentWorking?: boolean;
  /** Le texte de chaque message qui attend dans la file de bb. */
  queuedMessages?: string[];
}

/**
 * Le schéma du fichier d'état (D22 de #13), dont le lecteur est le seul propriétaire : la consigne en est tirée.
 * Les questions posées et leurs réponses n'y sont pas : le transcript seul en fait foi (D23 de #13).
 */
// Les champs inconnus sont ignorés, pas refusés : un ajout de l'agent ne coûte pas tout le fichier.
const stateFileSchema = z.object({
  version: z.literal(1),
  decisions: z
    .array(
      z.object({
        subject: z.string().describe("Ce que l'on cherche à trancher, en quelques mots. Il ne change plus : c'est à lui que l'on reconnaît la décision."),
        text: z.string().describe("Ce que l'on décide, en une phrase : d'abord ce que tu recommandes, puis ce que l'on retient ; pour une décision abandonnée, pourquoi elle l'est. Sans « Recommandation : » ni rappel du statut, que le plugin montre à côté."),
        status: z
          .enum(["discussed", "settled", "abandoned"])
          .describe("« discussed » tant qu'il reste quelque chose à demander, « settled » une fois réglée, « abandoned » une fois abandonnée."),
        questions: z.array(z.number()).describe("Les numéros de toutes les questions qui portent sur elle : 4 pour Q4."),
      }),
    )
    .default([])
    .describe("Les décisions du grilling, quel que soit leur statut."),
  pending: z
    .array(
      z.object({
        title: z.string().describe("Le titre de la question, tel qu'elle sera posée."),
        waitsFor: z.string().describe("Ce qu'elle attend : « la réponse à Q3 », « la fin de l'exploration »."),
      }),
    )
    .default([])
    .describe("Les questions en attente : celles que tu ne peux pas encore poser."),
  terms: z
    .array(
      z.object({
        name: z.string(),
        definition: z.string(),
        avoid: z.array(z.string()).default([]).describe("Les mots à éviter pour ce terme."),
        status: z.enum(["agreed", "discussed"]).describe("« agreed » une fois réglé, « discussed » tant qu'il est discuté."),
      }),
    )
    .default([])
    .describe("Les termes du glossaire, réglés ou en discussion."),
  adrs: z
    .array(z.object({ title: z.string(), summary: z.string() }))
    .default([])
    .describe("Les ADR proposées."),
  finishedAfter: z
    .number()
    .nullable()
    .default(null)
    .describe("Le numéro de la dernière question posée, quand tu signales la fin du grilling ; `null` avant."),
});
type StateFile = z.infer<typeof stateFileSchema>;

/** Le schéma du fichier d'état, en JSON Schema, que la consigne donne à l'agent. */
export const stateFileSchemaText = JSON.stringify(z.toJSONSchema(stateFileSchema, { io: "input" }), null, 2);

/**
 * Le format des séries que la consigne demande à l'agent : plus strict que ce que le lecteur accepte, ceinture et bretelles.
 */
export const seriesFormatText = `- Chaque question s'ouvre sur l'en-tête exact \`❓ **Qn** - **titre** : corps\` : le numéro seul dans son gras, le titre seul dans le sien, un tiret entre les deux, un deux-points après.
- Aucune annotation dans l'en-tête, ni dans le gras ni hors du gras : « à préciser », « sans réponse » ou toute autre mention va en tête du corps, après le deux-points. Jamais \`❓ **Q2 (à préciser)**\` ni \`❓ **Q14** *(sans réponse)*\`.
- Les réponses que tu proposes au choix closent le corps, juste avant la recommandation : \`A. …\`, \`B. …\`, au moins deux, dans l'ordre, un choix par ligne et rien après le dernier. Mets une ligne vide avant chaque choix et avant la recommandation : sans elle, le fil les affiche à la suite, en un seul paragraphe. La fin du corps leur est réservée : aucune autre liste étiquetée n'y va.
- La recommandation suit le corps, sur une ligne qui commence par \`➡️\`, et tient en un seul paragraphe. Quand la question a des choix, elle s'ouvre sur l'étiquette d'un seul choix, suivie d'un point puis de la raison : \`➡️ B. …\`.
- Les questions sont séparées par une ligne \`---\`.
- La numérotation se poursuit dans tout le thread, d'une série à l'autre : ne réemploie jamais un numéro. Une question posée ne change plus ; pour revenir sur un point, pose une nouvelle question, sous un nouveau numéro.`;

/** Quand l'agent tient les décisions et la fin du grilling dans le fichier d'état (D24 à D28 de #69). */
export const decisionRulesText = `- Toute question que tu poses porte sur au moins une décision, nouvelle ou existante. Avant de poser une série, mets le fichier à jour : chaque question y est, par son numéro, dans \`questions\` de chacune de ses décisions.
- Une décision naît \`discussed\` avec la première question qui porte sur elle. Son texte est ta recommandation jusqu'à la première réponse qui permet d'en retenir quelque chose, puis ce que l'on en retient.
- À chaque réponse, avant toute autre chose, réécris le texte et le statut des décisions qu'elle touche. Une réponse règle sa question, pas forcément ses décisions.
- Une décision passe à \`settled\` dès qu'elle est tranchée et qu'il ne reste rien à demander à son sujet : ne demande pas à l'humain de le confirmer.
- Une décision passe à \`abandoned\` quand elle devient sans objet, ou quand l'humain arrête le grilling avant de la trancher ; son texte dit alors pourquoi. Si une question de la série en cours porte sur elle, attends d'abord la réponse. Ne retire jamais une décision du fichier.
- Quand un nouvel avis de l'humain vise une décision réglée ou abandonnée, pose la question qu'il amène et remets cette même décision à \`discussed\`, sans en créer une autre : ajoute-lui le numéro de la question, et garde son texte jusqu'à la réponse.
- Le grilling est fini quand il ne reste ni décision \`discussed\` ni question à poser : \`finishedAfter\` reçoit alors le numéro de la dernière question posée. Il reste \`null\` tant qu'une décision est \`discussed\`, et le redevient si tu poses une nouvelle série.`;

const NO_STATE_FILE: StateFile = { version: 1, decisions: [], pending: [], terms: [], adrs: [], finishedAfter: null };

/** Le fichier d'état lu ; un fichier absent, illisible ou d'une version inconnue vaut un fichier vide. */
function parseStateFile(content: string | null | undefined): StateFile {
  if (content == null) return NO_STATE_FILE;
  try {
    return stateFileSchema.safeParse(JSON.parse(content)).data ?? NO_STATE_FILE;
  } catch {
    return NO_STATE_FILE;
  }
}

export type PendingQuestion = StateFile["pending"][number];
export type Term = StateFile["terms"][number];
export type Adr = StateFile["adrs"][number];

/** Une question posée, de n'importe quelle série. Sa réponse est `null` tant que l'humain n'en a pas envoyé. */
export interface AskedQuestion extends Question {
  sentAnswer: SentAnswer | null;
  /** Vrai quand l'humain y a répondu sans avoir encore envoyé la série. */
  hasUnsentAnswer: boolean;
}

/** Une question passée : posée, et hors de la série en cours, que l'humain y ait répondu ou non. */
export interface PastQuestion extends AskedQuestion {
  /** Le sujet de chacune de ses décisions, dans l'ordre de la vue. */
  decisionSubjects: string[];
}

/** Une décision, telle que le fichier d'état la donne, avec ses questions déjà posées, dans l'ordre du thread. */
export interface Decision extends Omit<StateFile["decisions"][number], "questions"> {
  questions: AskedQuestion[];
}

export interface SentAnswer {
  /** La réponse envoyée, telle que l'humain l'a écrite. */
  text: string;
  /** La réponse qui se comprend sans la question : « Oui » suivi de la recommandation acceptée, une étiquette du texte de son choix (D35 de #69). */
  selfContained: string;
}

/** La ligne du grilling, qui dit où il en est : une forme par moment (D29 de #69). */
export type GrillingLine =
  | { kind: "currentSeries"; series: CurrentSeries }
  /** `sentCount` : combien de réponses la dernière série a reçues. */
  | { kind: "answersSent"; sentCount: number }
  /** `settledCount` : combien de décisions sont réglées. */
  | { kind: "finished"; settledCount: number };

/**
 * La vue du grilling d'un thread. La série en cours est la dernière, tant que l'une de ses questions n'a pas de réponse
 * envoyée ; sinon `null`. Les décisions, les questions en attente, les termes et les ADR viennent du fichier d'état seul.
 */
export interface GrillingView {
  series: Series[];
  /** Ne dit rien de la fin du grilling : quand l'humain l'arrête sans répondre à toutes ses questions, la série reste en cours. */
  currentSeries: CurrentSeries | null;
  /**
   * `null` avant la première série, et après la fin du grilling dès que l'humain a écrit un autre message. La fin y passe
   * avant la série en cours : la ligne peut être `finished` alors que `currentSeries` ne vaut pas `null`.
   */
  grillingLine: GrillingLine | null;
  /** Les décisions, celle de la question la plus récente d'abord ; les abandonnées après les autres. */
  decisions: Decision[];
  pending: PendingQuestion[];
  /** Les questions passées, la plus récente d'abord. */
  past: PastQuestion[];
  terms: Term[];
  adrs: Adr[];
  /** Vrai tant que l'agent ou l'un de ses sous-agents travaille, comme `GrillingInput.agentWorking` le dit. */
  agentWorking: boolean;
  /** Vrai quand un message qui répond à une question de la série en cours attend dans la file de bb. */
  answerMessageQueued: boolean;
}

/**
 * Les séries du thread, dans l'ordre de ses messages, et les réponses envoyées à leurs questions.
 * Un message de l'agent est une série s'il se découpe entièrement en questions ; sinon il reste un message ordinaire.
 * Un message de l'humain répond à chaque question déjà posée, de n'importe quelle série, dont le numéro ouvre l'une de
 * ses lignes et qui n'a pas encore de réponse envoyée ; une réponse envoyée ne change plus (D7 à D10 de #69).
 */
function readSeries(messages: ThreadMessage[]) {
  const series: Series[] = [];
  // Par question et non par numéro : dans un ancien thread, un numéro peut servir deux fois.
  const sentAnswers = new Map<Question, string>();
  for (const message of messages) {
    if (message.author === "human") {
      const answers = answersByNumber(message.text);
      for (const question of series.flatMap((s) => s.questions)) {
        const answer = answers.get(question.number);
        if (answer !== undefined && !sentAnswers.has(question)) sentAnswers.set(question, answer);
      }
      continue;
    }
    const split = splitSeries(message.text);
    if (split !== null) series.push({ id: message.id, ...split });
  }
  return { series, sentAnswers };
}

/** Lit les messages du thread, dans leur ordre, et rend la vue du grilling. */
export function readGrilling({
  messages,
  metadata,
  stateFileContent,
  agentWorking = false,
  queuedMessages = [],
}: GrillingInput): GrillingView {
  const { decisions: storedDecisions, pending, terms, adrs, finishedAfter } = parseStateFile(stateFileContent);
  const { series, sentAnswers } = readSeries(messages);
  const last = series.at(-1);
  const current = last?.questions.some((q) => !sentAnswers.has(q)) ? currentSeries(last, sentAnswers, metadata) : null;
  const answerMessageQueued = queuedMessages.some((text) => {
    const answers = answersByNumber(text);
    return current?.questions.some((q) => q.answerState.kind !== "sent" && answers.has(q.number)) ?? false;
  });
  const asked = series.flatMap(({ id, questions }) =>
    questions.map((question, position): AskedQuestion => {
      const text = sentAnswers.get(question);
      return {
        ...question,
        sentAnswer: text === undefined ? null : { text, selfContained: selfContainedAnswer(question, text) },
        hasUnsentAnswer: current?.seriesId === id && current.questions[position]!.answerState.kind === "unsent",
      };
    }),
  );
  const decisions = readDecisions(storedDecisions, asked);
  const past = asked
    .slice(0, asked.length - (current?.questions.length ?? 0))
    .map((question): PastQuestion => ({
      ...question,
      decisionSubjects: decisions.filter(({ questions }) => questions.includes(question)).map(({ subject }) => subject),
    }))
    .reverse();
  const grillingLine = readGrillingLine({ messages, metadata, finishedAfter, series, current, decisions });
  return { series, currentSeries: current, grillingLine, decisions, pending, past, terms, adrs, agentWorking, answerMessageQueued };
}

/** Si la fin du grilling vaut : `finishedAfter` désigne la dernière question posée, qu'une nouvelle série remplace. */
const isFinished = (finishedAfter: number | null, series: Series[]): finishedAfter is number =>
  finishedAfter !== null && series.at(-1)?.questions.at(-1)?.number === finishedAfter;

/** La ligne du grilling, dans la forme que demande le moment. */
function readGrillingLine({
  messages,
  metadata,
  finishedAfter,
  series,
  current,
  decisions,
}: Pick<GrillingInput, "messages" | "metadata"> & {
  finishedAfter: number | null;
  series: Series[];
  current: CurrentSeries | null;
  decisions: Decision[];
}): GrillingLine | null {
  const last = series.at(-1);
  if (last === undefined) return null;
  // La fin passe avant la série en cours : l'humain peut arrêter le grilling sans répondre à toutes ses questions.
  if (isFinished(finishedAfter, series)) {
    const noted = isRecord(metadata) ? metadata[finishedKey(finishedAfter)] : undefined;
    if (noted !== undefined && noted !== lastHumanMessageId(messages)) return null;
    return { kind: "finished", settledCount: decisions.filter(({ status }) => status === "settled").length };
  }
  return current === null ? { kind: "answersSent", sentCount: last.questions.length } : { kind: "currentSeries", series: current };
}

/** L'id du dernier message de l'humain ; vide quand il n'a encore rien écrit. */
const lastHumanMessageId = (messages: ThreadMessage[]) => messages.filter(({ author }) => author === "human").at(-1)?.id ?? "";

const finishedKey = (finishedAfter: number) => `finished/${questionKey(finishedAfter)}`;

/** Si le fichier d'état signale une fin du grilling, seul cas où `finishedPatch` peut rendre une note : sinon, inutile de lire le thread. */
export const signalsFinished = (stateFileContent: string | null) => parseStateFile(stateFileContent).finishedAfter !== null;

/**
 * La note de la fin du grilling, à stocker quand l'agent s'arrête : le dernier message de l'humain, dont le suivant fait
 * disparaître la ligne du grilling (D31 de #69). `null` quand le grilling n'est pas fini, ou que cette fin est déjà notée.
 */
export function finishedPatch(input: GrillingInput): MetadataPatch | null {
  const { finishedAfter } = parseStateFile(input.stateFileContent);
  if (!isFinished(finishedAfter, readSeries(input.messages).series)) return null;
  const key = finishedKey(finishedAfter);
  if (isRecord(input.metadata) && key in input.metadata) return null;
  return { set: { [key]: lastHumanMessageId(input.messages) } };
}

/** Les décisions du fichier d'état et leurs questions posées ; un numéro qui sert deux fois désigne la dernière de ses questions. */
function readDecisions(stored: StateFile["decisions"], asked: AskedQuestion[]): Decision[] {
  const lastByNumber = new Map(asked.map((question) => [question.number, question]));
  // Sans question posée, une décision vaut -1 : elle passe après les autres.
  const recency = ({ questions }: Decision) => questions.length === 0 ? -1 : asked.indexOf(questions.at(-1)!);
  return stored
    .map(({ questions: numbers, ...decision }) => ({
      ...decision,
      questions: asked.filter((question) => numbers.includes(question.number) && lastByNumber.get(question.number) === question),
    }))
    .sort((a, b) => Number(a.status === "abandoned") - Number(b.status === "abandoned") || recency(b) - recency(a));
}

/** La réponse envoyée, complétée quand elle n'est que « oui » ou l'étiquette d'un choix, gras et ponctuation mis à part. */
function selfContainedAnswer({ choices, recommendation, recommendedChoiceLabel }: Question, sentAnswer: string): string {
  const bare = sentAnswer.replace(/^[\s*_(]+|[\s*_).,:;!…]+$/g, "").toLowerCase();
  const choice = choices.find(({ label }) => label.toLowerCase() === bare);
  if (choice !== undefined) return `${choice.label} · ${choice.text}`;
  if (bare !== "oui") return sentAnswer;
  const recommendedChoice = choices.find(({ label }) => label === recommendedChoiceLabel);
  if (recommendedChoice !== undefined) return `Oui · ${recommendedChoice.label}. ${recommendedChoice.text}`;
  const lead = splitRecommendationLead(recommendation);
  if (lead?.label === "Oui") return lead.rest === "" ? "Oui" : `Oui · ${lead.rest}`;
  // « Oui pour le moment » se lit déjà comme la réponse.
  return /^(\*\*)?oui(?!\p{L})/iu.test(recommendation) ? recommendation : `Oui · ${recommendation}`;
}

/** Les débuts de ligne `Qn` suivis d'un non-chiffre, après `>`, espaces et `**` (D8 de #69). */
const ANSWER_LINE = /^(?:\s|>|\*\*)*Q(\d+)(?!\d)(.*)$/;
/** Ce qui précède la réponse sur la ligne de son numéro : `**` fermant, un titre ` - **…**`, puis `:`, `.` ou `)`, que le gras peut contenir. */
const ANSWER_LEAD = /^\**\s*(?:-\s*\*\*.*?\*\*)?\s*[:.)]?(?:\*\*(?=\s|$))?\s*/;
const QUOTE = /^\s*>\s?/;

/**
 * Les réponses d'un message de l'humain, par numéro de question (D8 de #69) : le reste de la ligne du numéro, ou, s'il est vide,
 * les lignes suivantes jusqu'au prochain numéro, citations retirées. Un numéro que ne suit aucun texte n'y est pas ; d'un
 * numéro répété, la dernière réponse compte.
 */
function answersByNumber(text: string): Map<number, string> {
  const found: { number: number; answer: string; following: string[] }[] = [];
  for (const line of text.split("\n")) {
    const match = ANSWER_LINE.exec(line);
    if (match === null) found.at(-1)?.following.push(line.replace(QUOTE, ""));
    else found.push({ number: Number(match[1]), answer: match[2]!.replace(ANSWER_LEAD, "").trim(), following: [] });
  }
  return new Map(
    found
      .map(({ number, answer, following }) => [number, answer || following.join("\n").trim()] as const)
      .filter(([, answer]) => answer !== ""),
  );
}

/** Un changement des métadonnées du plugin pour un thread : `set` fusionne, `remove` efface. */
export interface MetadataPatch {
  set?: Record<string, Answer | string>;
  remove?: string[];
}

// Une clé par question pour sa réponse, une autre pour son texte pas encore validé : deux écritures qui se croisent
// n'effacent rien.
const unsentAnswerKey = (seriesId: string, number: number) => `unsentAnswer/${seriesId}/${questionKey(number)}`;
const unvalidatedTextKey = (seriesId: string, number: number) => `unvalidatedText/${seriesId}/${questionKey(number)}`;

/** Donne à une question sa réponse non envoyée, qui remplace la précédente et efface le texte pas encore validé. */
export const unsentAnswerPatch = (seriesId: string, number: number, answer: Answer): MetadataPatch => ({
  set: { [unsentAnswerKey(seriesId, number)]: answer },
  remove: [unvalidatedTextKey(seriesId, number)],
});

/** Garde le texte pas encore validé d'une réponse libre ; vide, il s'oublie. */
export const unvalidatedTextPatch = (seriesId: string, number: number, text: string): MetadataPatch =>
  text === ""
    ? { remove: [unvalidatedTextKey(seriesId, number)] }
    : { set: { [unvalidatedTextKey(seriesId, number)]: text } };

/** La réponse stockée `answer` si la question la propose : l'un de ses choix, « Oui » sans choix, ou une réponse libre ; sinon `null`. */
function answerTo({ choices }: Question, answer: Answer | undefined): Answer | null {
  if (answer === undefined) return null;
  if (answer.kind === "yes") return choices.length === 0 ? answer : null;
  if (answer.kind === "choice") return choices.some((choice) => choice.label === answer.label) ? answer : null;
  return answer;
}

/** La série en cours `series`, avec l'état de la réponse à chacune de ses questions. */
function currentSeries(series: Series, sentAnswers: Map<Question, string>, metadata: unknown): CurrentSeries {
  const stored = isRecord(metadata) ? metadata : {};
  const states = series.questions.map((question): AnswerState => {
    const sentAnswer = sentAnswers.get(question);
    if (sentAnswer !== undefined) return { kind: "sent", sentAnswer };
    const unsentAnswer = answerTo(question, answerSchema.safeParse(stored[unsentAnswerKey(series.id, question.number)]).data);
    return unsentAnswer === null ? { kind: "none" } : { kind: "unsent", unsentAnswer };
  });
  const unanswered = series.questions.filter((_, position) => states[position]!.kind === "none");
  const questions = series.questions.map((question, position) => {
    const answerState = states[position]!;
    const text = stored[unvalidatedTextKey(series.id, question.number)];
    const others = unanswered.filter((other) => other.number !== question.number);
    const next = others.find((other) => series.questions.indexOf(other) > position) ?? others[0];
    return {
      ...question,
      answerState,
      freeAnswerText: typeof text === "string" ? text : freeTextOf(answerState),
      openedByAnswer: next?.number ?? null,
    };
  });
  return {
    seriesId: series.id,
    textBefore: series.textBefore,
    questions,
    textAfter: series.textAfter,
    answeredCount: questions.length - unanswered.length,
    unansweredCount: unanswered.length,
    answerMessage: unanswered.length === 0 ? composeAnswerMessage(questions) : null,
    firstUnanswered: unanswered[0]?.number ?? null,
  };
}

const freeTextOf = (state: AnswerState) =>
  state.kind === "unsent" && state.unsentAnswer.kind === "free" ? state.unsentAnswer.text : "";

/** Le message de réponse : une ligne par question sans réponse envoyée, dans l'ordre (D14 de #69). */
const composeAnswerMessage = (questions: CurrentSeriesQuestion[]) =>
  questions
    .flatMap(({ number, answerState }) =>
      answerState.kind === "unsent" ? [`${questionKey(number)} : ${composeAnswer(answerState.unsentAnswer)}`] : [],
    )
    .join("\n");

function composeAnswer(answer: Answer): string {
  if (answer.kind === "yes") return "oui";
  if (answer.kind === "choice") return answer.label;
  return answer.text.trim().replace(/\s*\n\s*/g, " ");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const QUESTION_START = /❓️?\s*\*\*Q/;
// ❓ **Qn<annotation en gras>** <*annotation en italique*> -|–|— **titre** <:> corps (D5 de #13)
const QUESTION_HEADER = /^❓️?\s*\*\*Q(\d+)([^*]*)\*\*\s*((?:\*[^*]+\*|_[^_]+_)\s*)?[-–—]\s*\*\*(.+?)\*\*\s*:?\s*(.*)$/;
const RECOMMENDATION = /^➡️?\s*/;
const SEPARATOR = /^\s*---\s*$/;
// <retrait><puce> A. texte : l'étiquette, son point ou sa parenthèse, et un gras qui les entoure ou s'ouvre avant elle.
const CHOICE = /^(\s*)([-*+]\s+)?(\*\*)?([A-Z]|\d+)(?:[.)](\*\*)?|(\*\*)[.)])\s+(\S.*)$/;
const BULLET = /^\s*[-*+]\s/;
// L'étiquette qui ouvre une recommandation est suivie d'une ponctuation ou de rien : « A priori » n'en est pas une.
const RECOMMENDATION_LEAD = /^(\*\*)?([A-Z]|\d+|Oui)(\*\*)?\s*(?:[.):,;–—-](\*\*)?(?:\s+|$)|$)/;

/** Les questions du message et le texte qui les entoure, s'il se découpe entièrement au format des séries, sinon null (D5 et D6 de #13). */
function splitSeries(text: string): Omit<Series, "id"> | null {
  const lines = text.split("\n");
  const starts = lines.flatMap((line, index) => (QUESTION_START.test(line) ? [index] : []));
  if (starts.length === 0) return null;
  const questions: Question[] = [];
  let textAfter = "";
  for (const [k, start] of starts.entries()) {
    const isLast = k === starts.length - 1;
    const parsed = parseQuestion(lines.slice(start, isLast ? undefined : starts[k + 1]), isLast);
    if (parsed === null) return null;
    questions.push(parsed.question);
    textAfter = parsed.textAfter;
  }
  return { textBefore: withoutOuterSeparators(lines.slice(0, starts[0])), questions, textAfter };
}

/** Le texte de ces lignes, sans les --- ni les lignes vides qui le séparent des questions. */
function withoutOuterSeparators(lines: string[]): string {
  const isText = (line: string | undefined) => line !== undefined && line.trim() !== "" && !SEPARATOR.test(line);
  let [start, end] = [0, lines.length];
  while (end > 0 && !isText(lines[end - 1])) end--;
  while (start < end && !isText(lines[start])) start++;
  return lines.slice(start, end).join("\n");
}

/** L'étiquette, le texte et la forme d'une ligne qui ouvre un choix, ou `null`. */
function parseChoiceLine(line: string) {
  const match = CHOICE.exec(line);
  if (match === null) return null;
  const [, indent, bullet, opened, label, closedAfter, closedBefore, text] = match;
  const closed = (closedAfter ?? closedBefore) !== undefined;
  if (closed && opened === undefined) return null;
  // « **A. Titre** suite » : le gras se rouvre après l'étiquette.
  return { indent: indent!.length, bulleted: bullet !== undefined, label: label!, text: opened && !closed ? `**${text}` : text! };
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * Vrai quand `first`, que précèdent les lignes `before`, continue une liste déjà ouverte ou la détaille : un élément de la
 * même forme le précède, ou un élément moins en retrait le contient.
 */
function continuesList(before: string[], first: NonNullable<ReturnType<typeof parseChoiceLine>>): boolean {
  const isNumber = (label: string) => /\d/.test(label);
  let indent = first.indent;
  for (const line of [...before].reverse()) {
    if (line.trim() === "" || indentOf(line) > indent) continue;
    indent = indentOf(line);
    const choice = parseChoiceLine(line);
    if (choice !== null || BULLET.test(line))
      return indent < first.indent || (choice === null ? first.bulleted : isNumber(choice.label) === isNumber(first.label));
    // Un paragraphe sans retrait clôt toute liste qui le précède.
    if (indent === 0) return false;
  }
  return false;
}

/** La liste de choix dont `lines[start]` est le premier, si elle va jusqu'à la dernière ligne ; sinon `null`. */
function choicesFrom(lines: string[], start: number): Choice[] | null {
  const first = parseChoiceLine(lines[start]!);
  if (first === null || (first.label !== "A" && first.label !== "1")) return null;
  if (continuesList(lines.slice(0, start), first)) return null;
  const choices: Choice[] = [];
  for (const line of lines.slice(start)) {
    if (line.trim() === "" || indentOf(line) > first.indent) {
      choices.at(-1)!.text += `\n${line}`;
      continue;
    }
    const choice = parseChoiceLine(line);
    const expected = first.label === "1" ? String(choices.length + 1) : String.fromCharCode("A".charCodeAt(0) + choices.length);
    if (choice?.label !== expected) return null;
    choices.push({ label: choice.label, text: choice.text });
  }
  return choices.length < 2 ? null : choices.map(({ label, text }) => ({ label, text: text.trim() }));
}

/** Sépare d'un corps la liste de choix qui le clôt (D2 de #69) ; une liste qui ne se lit pas ainsi y reste. */
function splitChoices(lines: string[]): Pick<Question, "bodyBeforeChoices" | "choices"> {
  for (const start of lines.keys()) {
    const choices = choicesFrom(lines, start);
    if (choices !== null) return { bodyBeforeChoices: lines.slice(0, start).join("\n").trim(), choices };
  }
  return { bodyBeforeChoices: lines.join("\n").trim(), choices: [] };
}

/** L'étiquette ou le « Oui » qui ouvre la recommandation, et ce qui le suit ; `null` quand elle ne s'ouvre pas ainsi. */
function splitRecommendationLead(recommendation: string): { label: string; rest: string } | null {
  const match = RECOMMENDATION_LEAD.exec(recommendation);
  if (match === null) return null;
  const [lead, opened, label, closedBefore, closedAfter] = match;
  const reopened = opened !== undefined && (closedBefore ?? closedAfter) === undefined ? "**" : "";
  return { label: label!, rest: reopened + recommendation.slice(lead.length) };
}

/** Le choix que désigne la recommandation, s'il y en a un, et sa raison (D3 de #69). */
function readRecommendation(recommendation: string, choices: Choice[]): Pick<Question, "recommendedChoiceLabel" | "recommendationReason"> {
  const lead = splitRecommendationLead(recommendation);
  const recommendedChoiceLabel = choices.find((choice) => choice.label === lead?.label)?.label ?? null;
  if (lead === null || (recommendedChoiceLabel === null && !(choices.length === 0 && lead.label === "Oui")))
    return { recommendedChoiceLabel, recommendationReason: recommendation };
  return { recommendedChoiceLabel, recommendationReason: lead.rest.replace(/^(\*\*)?./, (start) => start.toUpperCase()) };
}

/** La question et, pour la dernière, le texte qui suit sa recommandation. */
function parseQuestion(lines: string[], isLast: boolean): { question: Question; textAfter: string } | null {
  const header = QUESTION_HEADER.exec(lines[0]!);
  const recommendationAt = lines.findIndex((line) => RECOMMENDATION.test(line));
  if (header === null || recommendationAt < 1) return null;
  const [, number, boldAnnotation, italicAnnotation, title, bodyStart] = header;
  const bodyLines = [bodyStart!, ...lines.slice(1, recommendationAt)];
  const body = bodyLines.join("\n").trim();
  const fromRecommendation = [lines[recommendationAt]!.replace(RECOMMENDATION, ""), ...lines.slice(recommendationAt + 1)];
  // La dernière recommandation s'arrête à son paragraphe : la suite est le texte final du message.
  const recommendationEnd = fromRecommendation.findIndex(
    (line) => SEPARATOR.test(line) || (isLast && line.trim() === ""),
  );
  // Une question qui n'est pas la dernière se clôt par --- ; le texte entre --- et la question suivante est ignoré (D5 de #13).
  if (!isLast && recommendationEnd === -1) return null;
  const recommendationLines = recommendationEnd === -1 ? fromRecommendation : fromRecommendation.slice(0, recommendationEnd);
  const recommendation = recommendationLines.join("\n").trim();
  if (title!.trim() === "" || body === "" || recommendation === "") return null;
  const annotation = [boldAnnotation!.trim(), italicAnnotation?.trim() ?? ""].filter((part) => part !== "").join(" ");
  const bodyLead = annotation === "" ? "" : annotation + (bodyStart!.trim() === "" ? "\n\n" : " ");
  const { bodyBeforeChoices, choices } = splitChoices(bodyLines);
  return {
    question: {
      number: Number(number),
      title: title!.trim(),
      bodyBeforeChoices: (bodyLead + bodyBeforeChoices).trim(),
      choices,
      recommendation,
      ...readRecommendation(recommendation, choices),
    },
    textAfter: !isLast || recommendationEnd === -1 ? "" : withoutOuterSeparators(fromRecommendation.slice(recommendationEnd)),
  };
}
