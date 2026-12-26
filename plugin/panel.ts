// Le seul module de l'app qui parle aux API expérimentales du panneau de bb : il ouvre l'onglet Grilling, dit si le panneau
// couvre le thread et le ferme alors. Si ces API changent, la parade vit ici seule.
import { useSyncExternalStore } from "react";
import { experimental_useAppPanel } from "@get-bb/plugin-sdk/app";

/** L'onglet Grilling, à enregistrer tel quel. */
export const grillingTab = { id: "grilling", context: { kind: "thread" }, availability: "fixed" } as const;

/** Ouvre l'onglet Grilling. */
export function useOpenGrillingTab(): () => void {
  const panel = experimental_useAppPanel();
  return () => void panel.openTab({ tab: grillingTab });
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
