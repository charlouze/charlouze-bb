// L'état de chaque envoi, tenu une seule fois par thread et par envoi, hors des composants : la bannière et l'onglet montrent
// le même, et il survit à la fermeture du panneau. Il dure jusqu'à ce que le transcript contienne le message : bb peut
// l'accepter et le garder en file tant que l'agent travaille.
// Il compte aussi, par envoi, ce qui s'enregistre encore : le message partirait sans.
// Un envoi est désigné par `sendingId`, unique dans son thread, que choisit celui qui envoie.
import { useSyncExternalStore } from "react";
import type { Refetch } from "./thread-view";

type Sending =
  | { phase: "submitting" | "failed" }
  /** `strandedSince` : depuis quand plus rien n'amènera le message ; `null` tant qu'il peut arriver. */
  | { phase: "accepted"; strandedSince: number | null };

const sendings = new Map<string, Sending>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const sendingKey = (threadId: string, sendingId: string) => `${threadId}/${sendingId}`;

function setSending(key: string, sending: Sending | null) {
  if (sending === null) sendings.delete(key);
  else sendings.set(key, sending);
  listeners.forEach((listener) => listener());
}

type SendingState = "inProgress" | "failed" | null;

function stateOf(threadId: string, sendingId: string): SendingState {
  const sending = sendings.get(sendingKey(threadId, sendingId));
  if (sending === undefined) return null;
  return sending.phase === "failed" ? "failed" : "inProgress";
}

/** Où en est l'envoi : en cours, échoué, ou `null` quand rien n'est parti. */
export const useSending = (threadId: string, sendingId: string): SendingState => useSyncExternalStore(subscribe, () => stateOf(threadId, sendingId));

/** Combien de ces envois en sont à `state`. */
export const useSendingCount = (threadId: string, sendingIds: string[], state: SendingState): number =>
  useSyncExternalStore(subscribe, () => sendingIds.filter((id) => stateOf(threadId, id) === state).length);

/** Combien d'enregistrements sont en cours, par envoi ; un envoi qui n'en attend aucun n'y est pas. */
const savesInProgress = new Map<string, number>();

function countSaves(key: string, change: 1 | -1) {
  const count = (savesInProgress.get(key) ?? 0) + change;
  if (count === 0) savesInProgress.delete(key);
  else savesInProgress.set(key, count);
  listeners.forEach((listener) => listener());
}

const REREAD_DELAY_MS = 2000;

async function rereadLater(key: string, refetch: Refetch) {
  do await new Promise((resolve) => setTimeout(resolve, REREAD_DELAY_MS));
  while (!(await refetch({ silent: true })));
  countSaves(key, -1);
}

/**
 * Enregistre par `save` ce que l'envoi emportera, puis relit la vue par `refetch`. L'envoi attend que la vue le contienne : d'ici
 * là, le message partirait sans. Une relecture ratée ne retient que l'envoi, et se redemande jusqu'à réussir.
 */
export async function whileSaving(threadId: string, sendingId: string, save: () => Promise<unknown>, refetch: Refetch): Promise<void> {
  const key = sendingKey(threadId, sendingId);
  countSaves(key, 1);
  let reread = true;
  try {
    await save();
    reread = await refetch();
  } finally {
    if (reread) countSaves(key, -1);
    else void rereadLater(key, refetch);
  }
}

/** Vrai tant que quelque chose que l'envoi emportera s'enregistre. */
export const useSaving = (threadId: string, sendingId: string): boolean =>
  useSyncExternalStore(subscribe, () => savesInProgress.has(sendingKey(threadId, sendingId)));

/** Envoie par `submit`, qui rejette quand bb refuse le message ; l'échec est retenu, puis rejeté à son tour. */
export async function startSending(threadId: string, sendingId: string, submit: () => Promise<void>): Promise<void> {
  const key = sendingKey(threadId, sendingId);
  setSending(key, { phase: "submitting" });
  try {
    await submit();
    setSending(key, { phase: "accepted", strandedSince: null });
  } catch (cause) {
    setSending(key, { phase: "failed" });
    throw cause;
  }
}

/**
 * Le temps laissé à bb entre la sortie de file d'un message et le démarrage de l'agent : pendant ce temps, le message n'est
 * plus en file, l'agent ne travaille pas et le transcript n'a pas encore le message.
 */
const DISPATCH_MARGIN_MS = 2000;

/**
 * Suit un envoi dont le message n'est pas encore dans le transcript, à chaque vue lue, demandée à `requestedAt`.
 * `queued` : le message est dans la file, et l'envoi est donc en cours même si rien n'en est retenu, après un rechargement par exemple.
 * `canArrive` : l'agent travaille, ou le message est en file. Sinon, le message a été retiré de la file : une fois que
 * `refetch` le confirme, l'envoi est oublié, et peut repartir.
 */
export function followSending(
  threadId: string,
  sendingId: string,
  { canArrive, queued = false, requestedAt, refetch }: { canArrive: boolean; queued?: boolean; requestedAt: number; refetch: () => void },
) {
  const key = sendingKey(threadId, sendingId);
  const sending = sendings.get(key);
  if (queued && sending === undefined) setSending(key, { phase: "accepted", strandedSince: null });
  if (sending?.phase !== "accepted") return;
  if (canArrive) {
    sending.strandedSince = null;
  } else if (sending.strandedSince === null) {
    sending.strandedSince = Date.now();
    // Un peu après la marge : la relecture doit être demandée une fois celle-ci écoulée.
    setTimeout(refetch, DISPATCH_MARGIN_MS + 100);
  } else if (requestedAt >= sending.strandedSince + DISPATCH_MARGIN_MS) {
    setSending(key, null);
  }
}
