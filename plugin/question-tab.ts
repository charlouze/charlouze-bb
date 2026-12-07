// Le seul module de l'app qui parle aux API expérimentales du panneau de bb : il ouvre l'onglet
// Grilling sur une question, rend la question qu'il cible, dit si le panneau couvre le thread et le ferme alors.
// Si ces API changent, la parade vit ici seule.
import { useSyncExternalStore } from "react";
import { experimental_useAppPanel, experimental_useFixedTabTarget, type JsonValue } from "@get-bb/plugin-sdk/app";

/** Une question de la série en cours : sa série et son numéro. */
export type QuestionTarget = { seriesId: string; number: number };

const isQuestionTarget = (value: JsonValue): value is QuestionTarget =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof value.seriesId === "string" &&
  Number.isInteger(value.number);

/** L'onglet Grilling, à enregistrer tel quel : il accepte pour cible une question. */
export const grillingTab = {
  id: "grilling",
  context: { kind: "thread" },
  availability: "fixed",
  experimental_target: { validate: isQuestionTarget },
} as const;

/** Ouvre l'onglet Grilling sur une question ; à défaut, sans cible, sur ses sections, où Série en cours la liste. */
export function useOpenQuestion(): (question: QuestionTarget) => void {
  const panel = experimental_useAppPanel();
  const open = (target?: QuestionTarget) => {
    // L'API est expérimentale : qu'elle refuse ou qu'elle jette, la parade est la même, l'onglet sans cible.
    try {
      return panel.openTab({ tab: grillingTab, target });
    } catch {
      return false;
    }
  };
  // Seuls la série et le numéro partent en cible : une question entière n'a rien à faire dans l'état de l'onglet.
  return ({ seriesId, number }) => {
    if (!open({ seriesId, number })) open();
  };
}

/** La question que cible l'onglet, et de quoi revenir à ses sections ; rien sans cible. */
export function useQuestionTarget(): { target: QuestionTarget; clear: () => void } | null {
  const state = experimental_useFixedTabTarget(grillingTab);
  return state && { target: state.target, clear: state.clear };
}

/** Sous ce seuil, celui de max-md, le panneau couvre le thread. */
export const OVER_THREAD_QUERY = "(width < 48rem)";
const overThreadQuery = () => window.matchMedia(OVER_THREAD_QUERY);

/** Si le panneau couvre le thread, sur téléphone ; à jour quand la largeur franchit le seuil. */
export function usePanelOverThread(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = overThreadQuery();
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => overThreadQuery().matches,
  );
}

/** Ferme le panneau quand il couvre le thread, sur téléphone : le composer revient sous les yeux. */
export function useClosePanelOverThread(): () => void {
  const panel = experimental_useAppPanel();
  const overThread = usePanelOverThread();
  return () => {
    if (overThread) panel.close();
  };
}
