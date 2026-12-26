// L'état de l'envoi d'une série, tenu une seule fois par thread, hors des composants : la bannière et l'onglet montrent le même,
// et il survit à la fermeture du panneau. Il dure jusqu'à ce que le transcript contienne les réponses : bb peut accepter le
// message et le garder en file tant que l'agent travaille.
// Il compte aussi, par série, les réponses qui s'enregistrent encore : la série partirait sans elles.
import { useSyncExternalStore } from "react";
import type { GrillingView } from "./grilling/reader";

type Sending = { seriesId: string } & (
  | { phase: "submitting" | "failed" }
  /** `strandedSince` : depuis quand la vue dit que plus rien n'amènera les réponses ; `null` tant qu'elles peuvent arriver. */
  | { phase: "accepted"; strandedSince: number | null }
);

const sendings = new Map<string, Sending>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function setSending(threadId: string, sending: Sending | null) {
  if (sending === null) sendings.delete(threadId);
  else sendings.set(threadId, sending);
  listeners.forEach((listener) => listener());
}

/** Où en est l'envoi de la série : en cours, échoué, ou `null` quand rien n'est parti. */
export function useSeriesSending(threadId: string, seriesId: string): "inProgress" | "failed" | null {
  return useSyncExternalStore(subscribe, () => {
    const sending = sendings.get(threadId);
    if (sending?.seriesId !== seriesId) return null;
    return sending.phase === "failed" ? "failed" : "inProgress";
  });
}

/** Combien de réponses s'enregistrent encore, par thread et par série ; une série sans enregistrement en cours n'y est pas. */
const savesInProgress = new Map<string, number>();
const seriesKey = (threadId: string, seriesId: string) => `${threadId}/${seriesId}`;

function countSaves(key: string, change: 1 | -1) {
  const count = (savesInProgress.get(key) ?? 0) + change;
  if (count === 0) savesInProgress.delete(key);
  else savesInProgress.set(key, count);
  listeners.forEach((listener) => listener());
}

/** Enregistre une réponse par `save`, qui finit une fois que la vue où l'on répond la contient : d'ici là, la série partirait sans elle. */
export async function whileSavingAnswer(threadId: string, seriesId: string, save: () => Promise<void>): Promise<void> {
  const key = seriesKey(threadId, seriesId);
  countSaves(key, 1);
  try {
    await save();
  } finally {
    countSaves(key, -1);
  }
}

/** Vrai tant qu'une réponse de la série s'enregistre. */
export const useAnswerSaving = (threadId: string, seriesId: string): boolean =>
  useSyncExternalStore(subscribe, () => savesInProgress.has(seriesKey(threadId, seriesId)));

/** Envoie la série par `submit`, qui rejette quand bb refuse le message ; l'échec est retenu, puis rejeté à son tour. */
export async function sendSeries(threadId: string, seriesId: string, submit: () => Promise<void>): Promise<void> {
  setSending(threadId, { seriesId, phase: "submitting" });
  try {
    await submit();
    setSending(threadId, { seriesId, phase: "accepted", strandedSince: null });
  } catch (cause) {
    setSending(threadId, { seriesId, phase: "failed" });
    throw cause;
  }
}

/**
 * Le temps laissé à bb entre la sortie de file d'un message et le démarrage de l'agent : pendant ce temps, le message n'est
 * plus en file, l'agent ne travaille pas et le transcript n'a pas encore les réponses.
 */
const DISPATCH_MARGIN_MS = 2000;

/**
 * Suit l'envoi à chaque vue lue, demandée à `requestedAt`. L'agent arrêté sans que les réponses soient ni en file ni dans
 * le transcript, le message a été retiré de la file : une fois que `refetch` le confirme, la série redevient prête à envoyer.
 * Une série dont les réponses sont arrivées n'est plus la série en cours : son envoi ne se montre plus, sans rien changer ici.
 */
export function followSending(threadId: string, view: GrillingView, requestedAt: number, refetch: () => void) {
  const sending = sendings.get(threadId);
  if (sending?.phase !== "accepted" || view.currentSeries?.seriesId !== sending.seriesId) return;
  if (view.agentWorking || view.answerMessageQueued) {
    sending.strandedSince = null;
  } else if (sending.strandedSince === null) {
    sending.strandedSince = Date.now();
    // Un peu après la marge : la relecture doit être demandée une fois celle-ci écoulée.
    setTimeout(refetch, DISPATCH_MARGIN_MS + 100);
  } else if (requestedAt >= sending.strandedSince + DISPATCH_MARGIN_MS) {
    setSending(threadId, null);
  }
}
