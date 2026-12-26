// Le lecteur du grilling : pur, sans rien de bb. Il lit les messages du thread et rend la vue du grilling.
// Il tient aussi la forme sous laquelle les réponses non envoyées sont stockées, et le schéma du fichier d'état : ils ne
// sont décrits qu'ici.
import { z } from "zod";

export interface ThreadMessage {
  id: string;
  author: "human" | "agent";
  text: string;
}

export interface Question {
  number: number;
  title: string;
  /** Le corps entier, choix compris. */
  body: string;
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

/** Une version d'une question, telle que l'agent l'a écrite. */
type QuestionVersion = Pick<Question, "title" | "body" | "recommendation">;

/**
 * Deux questions sont la même quand leur titre, leur corps et leur recommandation le sont, aux blancs des extrémités
 * près : la question qui en remplace une garde alors sa réponse non envoyée (D5 de #34).
 */
const sameQuestion = (a: Question, b: Question) =>
  a.title.trim() === b.title.trim() && a.body.trim() === b.body.trim() && a.recommendation.trim() === b.recommendation.trim();

export interface Series {
  id: string;
  questions: Question[];
}

/**
 * Une entrée de la discussion d'une question, avec son auteur : un message, ou la série de l'agent qui repose la
 * question discutée, dont elle garde le texte autour des questions, la version qu'elle remplace et la sienne, dont
 * l'écran montre le diff (#51).
 */
export type DiscussionEntry =
  | (ThreadMessage & { kind: "message" })
  | {
      kind: "askingAgain";
      id: string;
      author: "agent";
      /** Le texte de la série avant sa première question. */
      textBefore: string;
      /** Le numéro sous lequel la question est reposée. */
      number: number;
      /** La version de la question juste avant cette série. */
      replaced: QuestionVersion;
      /** La version que cette série pose : la suivante la remplacera, chaque entrée gardant son propre diff. */
      askedAgain: QuestionVersion;
      /** Le texte de la série après sa dernière recommandation. */
      textAfter: string;
    };

/** Une réponse : « Oui », qui accepte la recommandation d'une question sans choix, un choix par son étiquette, ou une réponse libre. */
export const answerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("yes") }).strict(),
  z.object({ kind: z.literal("choice"), label: z.string().min(1) }).strict(),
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
  /**
   * La discussion de la question, dans l'ordre (D16) : chaque message de discussion, sans son préfixe,
   * suivi des messages de l'agent qui lui répondent, chacun une entrée « message » avec son auteur, et de chaque série
   * qui repose la question, une entrée « askingAgain » de l'agent.
   */
  discussion: DiscussionEntry[];
  /** Les questions qu'elle remplace, de près ou de loin : questionFor la trouve par l'une d'elles. */
  replaced: QuestionRef[];
  /** Vrai quand le dernier message de la discussion vient de l'humain et que l'agent travaille : « L'agent répond… » (D7). */
  agentReplying: boolean;
  /** Les sous-questions suggérées par le fichier d'état, chacune avec son message prêt à envoyer (D17). */
  suggestedSubQuestions: SuggestedSubQuestion[];
  /** Le numéro de la question qu'ouvre une réponse à celle-ci : la première sans réponse qui la suit, sinon elle-même. */
  openedByAnswer: number;
}

/** Une question de la série en cours, par sa série et son numéro. */
type QuestionRef = { seriesId: string; number: number };

/** La question de la série en cours que vise `ref` : elle-même, ou celle qui la remplace, de près ou de loin. */
export function questionFor(series: CurrentSeries, ref: QuestionRef): CurrentSeriesQuestion | undefined {
  const isRef = (q: QuestionRef) => q.seriesId === ref.seriesId && q.number === ref.number;
  return series.questions.find((q) => isRef(q) || q.replaced.some(isRef));
}

/** Une question de la série en cours en cours de lecture : ce qui suit attend sa discussion entière. */
type QuestionBeingRead = Omit<CurrentSeriesQuestion, "suggestedSubQuestions" | "agentReplying" | "openedByAnswer">;

export interface CurrentSeries {
  /** Les séries réunies dans la série en cours, dans leur ordre. */
  seriesIds: string[];
  questions: CurrentSeriesQuestion[];
  answeredCount: number;
  /** La série peut être envoyée : dès qu'une de ses questions a une réponse. */
  canSend: boolean;
  /** Le message de réponse que « Envoyer la série » envoie (D12). */
  answerMessage: string;
  /** Le numéro de la question qu'ouvre la bannière : la première sans réponse, sinon la première. */
  openedFromBanner: number;
}

export interface GrillingInput {
  messages: ThreadMessage[];
  /** Les métadonnées du plugin pour le thread, telles que stockées, sans garantie de forme. */
  metadata?: unknown;
  /** Le contenu du fichier d'état, ou rien quand il est absent ; sans garantie de forme. */
  stateFileContent?: string | null;
  /** Vrai tant que l'agent travaille : son tour n'est pas fini. */
  agentWorking?: boolean;
}

/**
 * Le schéma du fichier d'état (D22), dont le lecteur est le seul propriétaire : la consigne en est tirée.
 * Les questions posées et leurs réponses n'y sont pas : le transcript seul en fait foi (D23).
 */
// Les champs inconnus sont ignorés, pas refusés : un ajout de l'agent ne coûte pas tout le fichier.
const stateFileSchema = z.object({
  version: z.literal(1),
  pending: z
    .array(
      z.object({
        title: z.string().describe("Le titre de la question, tel qu'elle sera posée."),
        waitsFor: z.string().describe("Ce qu'elle attend : « Q3 », « exploration : … »."),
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
  suggestedSubQuestions: z
    .record(z.string(), z.array(z.string()))
    .default({})
    .describe("Pour une question de la série en cours, par son numéro (« Q5 »), des sous-questions pour en discuter."),
});
type StateFile = z.infer<typeof stateFileSchema>;

/** Le schéma du fichier d'état, en JSON Schema, que la consigne donne à l'agent. */
export const stateFileSchemaText = JSON.stringify(z.toJSONSchema(stateFileSchema, { io: "input" }), null, 2);

/**
 * Le format des séries que la consigne demande à l'agent : plus strict que ce que le lecteur accepte, ceinture et bretelles.
 */
export const seriesFormatText = `- Chaque question s'ouvre sur l'en-tête exact \`❓ **Qn** - **titre** : corps\` : le numéro seul dans son gras, le titre seul dans le sien, un tiret entre les deux, un deux-points après.
- Aucune annotation dans l'en-tête, ni dans le gras ni hors du gras : « à préciser », « sans réponse » ou toute autre mention va en tête du corps, après le deux-points. Jamais \`❓ **Q2 (à préciser)**\` ni \`❓ **Q14** *(sans réponse)*\`.
- La recommandation suit le corps, sur une ligne qui commence par \`➡️\`, et tient en un seul paragraphe.
- Les questions sont séparées par une ligne \`---\`.
- Une série que tu poses avant la réponse de l'humain s'ajoute à la série en cours : poursuis sa numérotation. Une question qui y reprend le numéro ou le titre d'une question déjà posée la remplace.
- Une question que tu reposes garde exactement son titre : c'est par lui que le plugin la reconnaît, même une fois sa série répondue.
- Après un message de discussion (« Sur Qn, pas encore une réponse : … »), réponds en texte. Ne repose la question discutée au format des séries que si la discussion la change : elle remplacera l'ancienne dans la série en cours, à sa place, et ne gardera la réponse déjà donnée que si son titre, son corps et sa recommandation restent les mêmes.`;

const NO_STATE_FILE: StateFile = { version: 1, pending: [], terms: [], adrs: [], suggestedSubQuestions: {} };

/** Le fichier d'état lu ; un fichier absent, illisible ou d'une version inconnue vaut un fichier vide. */
function parseStateFile(content: string | null | undefined): StateFile {
  if (content == null) return NO_STATE_FILE;
  try {
    return stateFileSchema.safeParse(JSON.parse(content)).data ?? NO_STATE_FILE;
  } catch {
    return NO_STATE_FILE;
  }
}

/** Une sous-question suggérée et le message de discussion de sa question qui la reprend (D17). */
export interface SuggestedSubQuestion {
  text: string;
  message: string;
}

export type PendingQuestion = StateFile["pending"][number];
export type Term = StateFile["terms"][number];
export type Adr = StateFile["adrs"][number];

/** Une décision réglée : une question dont la réponse lue n'est pas « en suspens » (D9). */
export interface SettledDecision {
  seriesId: string;
  number: number;
  title: string;
  /** La réponse lue dans le message de réponse, ou dans la dernière ligne « Je reviens sur Qn » qui la remplace. */
  answer: string;
}

/**
 * Une section de l'onglet Grilling, dans l'ordre de l'onglet (D18). Une section vide n'est jamais rendue.
 * En attente, Termes et ADR viennent du fichier d'état seul (D21).
 */
export type TabSection =
  | { kind: "settled"; decisions: SettledDecision[] }
  /** Toutes les questions de la série en cours, répondues ou non (D11). */
  | { kind: "currentSeries"; questions: CurrentSeriesQuestion[] }
  | { kind: "pending"; questions: PendingQuestion[] }
  | { kind: "terms"; terms: Term[] }
  | { kind: "adrs"; adrs: Adr[] };

/**
 * La vue du grilling d'un thread : ses séries, dans l'ordre, la série en cours et les sections de l'onglet.
 * La série en cours réunit les dernières séries, qui se suivent sans message de réponse entre elles : `null` dès que
 * le message de réponse suit la dernière, ou quand le thread n'a pas de série.
 */
export interface GrillingView {
  series: Series[];
  currentSeries: CurrentSeries | null;
  tab: TabSection[];
  /** Vrai tant que l'agent ou l'un de ses sous-agents travaille, comme `GrillingInput.agentWorking` le dit. */
  agentWorking: boolean;
}

/**
 * Lit les messages du thread, dans leur ordre, et rend la vue du grilling (D5 à D9, D12, D16 à D23 de #13 ; D2 et D13 de #34).
 * Un message de l'agent est une série s'il se découpe entièrement en questions ; sinon il reste du texte brut.
 * Les séries qui se suivent sans message de réponse entre elles forment la série en cours. Son message de réponse est
 * le premier message de l'humain qui suit l'une d'elles sans s'ouvrir sur le préfixe d'un message de discussion, et dont
 * une ligne de réponse, hors « Je reviens sur Qn », porte le numéro de l'une de ses questions : les réponses à toutes
 * ses questions y sont lues, et `currentSeries` vaut alors `null`. Un autre message de l'humain ne la ferme pas, mais
 * ses lignes « Je reviens sur Qn » s'appliquent et il clôt la discussion ouverte. Un message de discussion d'une
 * question absente de la série en cours ne la ferme pas, mais n'est rattaché à aucune question, ni les messages de
 * l'agent qui le suivent.
 */
export function readGrilling({ messages, metadata, stateFileContent, agentWorking = false }: GrillingInput): GrillingView {
  const stateFile = parseStateFile(stateFileContent);
  const series: Series[] = [];
  const settled: SettledDecision[] = [];
  let seriesIds: string[] = [];
  // Les questions de la série en cours, au fil de sa lecture : un message de discussion y cherche sa question.
  let questions: QuestionBeingRead[] = [];
  // La discussion où vont les messages de l'agent : celle du dernier message de discussion, jusqu'à la prochaine série
  // qui ne repose pas la question discutée.
  let openDiscussion: DiscussionEntry[] | null = null;
  for (const message of messages) {
    if (message.author === "human") {
      const lines = answerLines(message.text);
      const number = seriesIds.length === 0 ? undefined : discussionMessageQuestion(message.text);
      const isAnswerMessage = number === undefined && answersCurrentSeries(lines, questions);
      // Le message de réponse règle avant qu'une ligne « Je reviens sur Qn » du même message vise ce qu'il règle.
      if (isAnswerMessage) settled.push(...settledDecisions(questions, lines));
      applyRevisits(settled, lines);
      if (isAnswerMessage) {
        seriesIds = [];
        questions = [];
      }
      if (number === undefined) {
        openDiscussion = null;
        continue;
      }
      openDiscussion = questions.find((q) => q.number === number)?.discussion ?? null;
      openDiscussion?.push({ kind: "message", ...message, text: message.text.replace(DISCUSSION_PREFIX, "") });
      continue;
    }
    const split = splitSeries(message.text);
    if (split === null) {
      openDiscussion?.push({ kind: "message", ...message });
      continue;
    }
    const { questions: asked, textBefore, textAfter } = split;
    const discussed = questions.find((q) => q.discussion === openDiscussion);
    // Dans la série en cours, addQuestion remplace ; replaceAskedAgain ne touche qu'aux séries déjà répondues.
    replaceAskedAgain(series.filter((s) => !seriesIds.includes(s.id)), settled, asked);
    const added = { id: message.id, questions: asked };
    series.push(added);
    seriesIds.push(added.id);
    const stored = storedAnswers(metadata, added.id);
    for (const question of asked) {
      questions = addQuestion(questions, {
        ...question,
        seriesId: added.id,
        unsentAnswer: answerTo(question, stored[questionKey(question.number)]),
        discussion: [],
        replaced: [],
      });
    }
    // La question qui remplace la question discutée en garde la discussion (addQuestion) : la série y entre, ouverte.
    const askedAgain = discussed && questions.find((q) => q.seriesId === added.id && q.discussion === openDiscussion);
    if (!askedAgain) {
      openDiscussion = null;
      continue;
    }
    const { title, body, recommendation } = discussed;
    askedAgain.discussion.push({
      kind: "askingAgain",
      id: message.id,
      author: "agent",
      textBefore,
      number: askedAgain.number,
      replaced: { title, body, recommendation },
      askedAgain: { title: askedAgain.title, body: askedAgain.body, recommendation: askedAgain.recommendation },
      textAfter,
    });
  }
  const current = seriesIds.length === 0 ? null : currentSeries(seriesIds, questions, stateFile, agentWorking);
  return { series, currentSeries: current, tab: tabSections(settled, current, stateFile), agentWorking };
}

/** Les sections de l'onglet, dans son ordre ; chacune n'y entre que si elle a du contenu (D18, D21). */
function tabSections(settled: SettledDecision[], currentSeries: CurrentSeries | null, stateFile: StateFile): TabSection[] {
  return [
    ...(settled.length > 0 ? [{ kind: "settled" as const, decisions: settled }] : []),
    ...(currentSeries === null ? [] : [{ kind: "currentSeries" as const, questions: currentSeries.questions }]),
    ...(stateFile.pending.length > 0 ? [{ kind: "pending" as const, questions: stateFile.pending }] : []),
    ...(stateFile.terms.length > 0 ? [{ kind: "terms" as const, terms: stateFile.terms }] : []),
    ...(stateFile.adrs.length > 0 ? [{ kind: "adrs" as const, adrs: stateFile.adrs }] : []),
  ];
}

interface AnswerLine {
  number: number;
  /** Une ligne « Je reviens sur Qn », qui remplace la réponse d'une décision réglée (D9). */
  revisit: boolean;
  answer: string;
}

/** Le message d'un retour sur la décision réglée `number`, composé du texte de son champ (D10) ; `ANSWER_LINE` le reconnaît. */
export const revisitMessage = (number: number, text: string) => `Je reviens sur ${questionKey(number)} : ${text}`;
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

/** Les décisions réglées par le message de réponse de la série en cours, dont `questions` sont les questions (D8, D9). */
function settledDecisions(questions: QuestionBeingRead[], lines: AnswerLine[]): SettledDecision[] {
  const answers = new Map(lines.filter((line) => !line.revisit).map((line) => [line.number, line.answer]));
  return questions.flatMap((question) => {
    const answer = answers.get(question.number) ?? "";
    if (!isSettled(answer)) return [];
    const { seriesId, number, title } = question;
    return [{ seriesId, number, title, answer }];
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

/**
 * Retire des séries déjà répondues `series` les questions que `asked` repose sous le même titre, et de `settled`
 * leurs décisions réglées : la reposer dit que la décision n'était pas prise (#34, D1 et D14).
 */
function replaceAskedAgain(series: Series[], settled: SettledDecision[], asked: Question[]): void {
  const titles = new Set(asked.map((q) => q.title));
  for (const earlier of series) {
    const replaced = earlier.questions.filter((q) => titles.has(q.title)).map((q) => q.number);
    earlier.questions = earlier.questions.filter((q) => !replaced.includes(q.number));
    for (let at = settled.length - 1; at >= 0; at--) {
      if (settled[at]!.seriesId === earlier.id && replaced.includes(settled[at]!.number)) settled.splice(at, 1);
    }
  }
}

/** Le message de discussion de la question `number`, composé du texte de son champ (D6) ; `DISCUSSION_PREFIX` le reconnaît. */
export const discussionMessage = (number: number, text: string) => `Sur ${questionKey(number)}, pas encore une réponse : ${text}`;
const DISCUSSION_PREFIX = /^\s*Sur Q(\d+), pas encore une réponse :\s*/;

/**
 * Le numéro de la question que discute le message de discussion `text`, ou `undefined` s'il ne s'ouvre pas sur
 * le préfixe. La question peut être absente de la série en cours.
 */
function discussionMessageQuestion(text: string): number | undefined {
  const match = DISCUSSION_PREFIX.exec(text);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Vrai quand une ligne de réponse, hors « Je reviens sur Qn », porte le numéro d'une question de la série en cours :
 * hors message de discussion, le message est alors son message de réponse (D2 de #34).
 */
const answersCurrentSeries = (lines: AnswerLine[], questions: QuestionBeingRead[]) =>
  lines.some((line) => !line.revisit && questions.some((q) => q.number === line.number));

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

/** La réponse stockée `answer` si la question la propose : l'un de ses choix, « Oui » sans choix, ou une réponse libre ; sinon `null`. */
function answerTo({ choices }: Question, answer: Answer | undefined): Answer | null {
  if (answer === undefined) return null;
  if (answer.kind === "yes") return choices.length === 0 ? answer : null;
  if (answer.kind === "choice") return choices.some((choice) => choice.label === answer.label) ? answer : null;
  return answer;
}

/** Les sous-questions suggérées de `question`, sous son numéro dans le fichier d'état, sauf celles déjà parties dans sa discussion (D17). */
function suggestedSubQuestions(question: QuestionBeingRead, stateFile: StateFile): SuggestedSubQuestion[] {
  const key = questionKey(question.number);
  // Object.hasOwn : une question n'hérite pas des sous-questions d'une clé du prototype.
  const suggested = Object.hasOwn(stateFile.suggestedSubQuestions, key) ? stateFile.suggestedSubQuestions[key]! : [];
  // Comparé au blanc près : le message envoyé n'a plus le préfixe de discussion, mais peut garder des blancs.
  const sentTexts = new Set(
    question.discussion.flatMap((entry) => (entry.kind === "message" && entry.author === "human" ? [entry.text.trim()] : [])),
  );
  return suggested
    .filter((text) => !sentTexts.has(text.trim()))
    .map((text) => ({ text, message: discussionMessage(question.number, text) }));
}

/** La série en cours, une fois toutes ses questions lues : chacune y reçoit ses sous-questions suggérées. */
function currentSeries(
  seriesIds: string[],
  read: QuestionBeingRead[],
  stateFile: StateFile,
  agentWorking: boolean,
): CurrentSeries {
  const questions = read.map((question, position) => ({
    ...question,
    suggestedSubQuestions: suggestedSubQuestions(question, stateFile),
    agentReplying: agentWorking && question.discussion.at(-1)?.author === "human",
    openedByAnswer: read.find((q, index) => index > position && q.unsentAnswer === null)?.number ?? question.number,
  }));
  const answeredCount = questions.filter((q) => q.unsentAnswer !== null).length;
  return {
    seriesIds,
    questions,
    answeredCount,
    canSend: answeredCount > 0,
    answerMessage: questions.map((q) => `${questionKey(q.number)} : ${composeAnswer(q.unsentAnswer)}`).join("\n"),
    openedFromBanner: (questions.find((q) => q.unsentAnswer === null) ?? questions[0]!).number,
  };
}

/**
 * Les questions de la série en cours, une fois `added` posée : elle prend la place de la première question d'une série
 * précédente qui porte son numéro ou son titre, et en efface une autre qui porterait l'un ou l'autre ; sinon elle s'ajoute.
 * La question qui en remplace une garde sa discussion, qui l'a souvent fait reposer : le même tableau, où readGrilling
 * continue d'écrire et par lequel il la reconnaît ; elle garde aussi la trace des questions qu'elle remplace. Elle
 * n'emporte sa réponse non envoyée que si elle est la même question ; une réponse stockée sous sa propre série l'emporte.
 */
function addQuestion(questions: QuestionBeingRead[], added: QuestionBeingRead): QuestionBeingRead[] {
  const replaces = (q: QuestionBeingRead) =>
    q.seriesId !== added.seriesId && (q.number === added.number || q.title === added.title);
  const at = questions.findIndex(replaces);
  if (at === -1) return [...questions, added];
  const former = questions[at]!;
  const unsentAnswer = added.unsentAnswer ?? (sameQuestion(former, added) ? former.unsentAnswer : null);
  const replaced = questions.filter(replaces).flatMap((q) => [...q.replaced, { seriesId: q.seriesId, number: q.number }]);
  const replacing = { ...added, unsentAnswer, discussion: former.discussion, replaced };
  return questions.map((q, index) => (index === at ? replacing : q)).filter((q) => !replaces(q));
}

const deferred = "en suspens";

function composeAnswer(answer: Answer | null): string {
  if (answer === null) return deferred;
  if (answer.kind === "yes") return "oui";
  if (answer.kind === "choice") return answer.label;
  return answer.text.trim().replace(/\s*\n\s*/g, " ");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const QUESTION_START = /❓️?\s*\*\*Q/;
// ❓ **Qn<annotation en gras>** <*annotation en italique*> -|–|— **titre** <:> corps (D5)
const QUESTION_HEADER = /^❓️?\s*\*\*Q(\d+)([^*]*)\*\*\s*((?:\*[^*]+\*|_[^_]+_)\s*)?[-–—]\s*\*\*(.+?)\*\*\s*:?\s*(.*)$/;
const RECOMMENDATION = /^➡️?\s*/;
const SEPARATOR = /^\s*---\s*$/;
// <retrait><puce> A. texte : l'étiquette, son point ou sa parenthèse, et un gras qui les entoure ou s'ouvre avant elle.
const CHOICE = /^(\s*)([-*+]\s+)?(\*\*)?([A-Z]|\d+)(?:[.)](\*\*)?|(\*\*)[.)])\s+(\S.*)$/;
const BULLET = /^\s*[-*+]\s/;
// L'étiquette qui ouvre une recommandation est suivie d'une ponctuation ou de rien : « A priori » n'en est pas une.
const RECOMMENDATION_LEAD = /^(\*\*)?([A-Z]|\d+|Oui)(\*\*)?\s*(?:[.):,;–—-](\*\*)?(?:\s+|$)|$)/;

/**
 * Les questions du message s'il se découpe entièrement au format des séries, avec son texte avant la première question
 * et après la dernière recommandation, sinon null (D5, D6).
 */
function splitSeries(text: string): { textBefore: string; questions: Question[]; textAfter: string } | null {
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
  return { textBefore: lines.slice(0, starts[0]).join("\n").trim(), questions, textAfter };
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

/** Le choix que désigne la recommandation, s'il y en a un, et sa raison (D3 de #69). */
function readRecommendation(recommendation: string, choices: Choice[]): Pick<Question, "recommendedChoiceLabel" | "recommendationReason"> {
  const [lead, opened, label, closedBefore, closedAfter] = RECOMMENDATION_LEAD.exec(recommendation) ?? [];
  const recommendedChoiceLabel = choices.find((choice) => choice.label === label)?.label ?? null;
  if (lead === undefined || (recommendedChoiceLabel === null && !(choices.length === 0 && label === "Oui")))
    return { recommendedChoiceLabel, recommendationReason: recommendation };
  const reason = recommendation.slice(lead.length);
  const reopened = opened !== undefined && (closedBefore ?? closedAfter) === undefined ? "**" : "";
  return { recommendedChoiceLabel, recommendationReason: reopened + reason.charAt(0).toUpperCase() + reason.slice(1) };
}

/** La question et, pour la dernière, le texte qui suit sa recommandation, sans le --- qui l'en sépare. */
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
  // Une question qui n'est pas la dernière se clôt par --- ; le texte entre --- et la question suivante est ignoré (D5).
  if (!isLast && recommendationEnd === -1) return null;
  const recommendationLines = recommendationEnd === -1 ? fromRecommendation : fromRecommendation.slice(0, recommendationEnd);
  const recommendation = recommendationLines.join("\n").trim();
  if (title!.trim() === "" || body === "" || recommendation === "") return null;
  const annotation = [boldAnnotation!.trim(), italicAnnotation?.trim() ?? ""].filter((part) => part !== "").join(" ");
  const bodyLead = annotation === "" ? "" : annotation + (bodyStart!.trim() === "" ? "\n\n" : " ");
  const following = recommendationEnd === -1 ? [] : fromRecommendation.slice(recommendationEnd);
  const textAt = following.findIndex((line) => line.trim() !== "");
  const { bodyBeforeChoices, choices } = splitChoices(bodyLines);
  return {
    question: {
      number: Number(number),
      title: title!.trim(),
      body: bodyLead + body,
      bodyBeforeChoices: (bodyLead + bodyBeforeChoices).trim(),
      choices,
      recommendation,
      ...readRecommendation(recommendation, choices),
    },
    textAfter: following.slice(SEPARATOR.test(following[textAt] ?? "") ? textAt + 1 : 0).join("\n").trim(),
  };
}
