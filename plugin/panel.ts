// Le seul module de l'app qui parle aux API expérimentales du panneau de bb : il ouvre un onglet du plugin sur une cible, dit si
// le panneau couvre le thread et le ferme. Si ces API changent, la parade vit ici seule.
import { useEffect, useSyncExternalStore } from "react";
import { experimental_useAppPanel, experimental_useFixedTabTarget, experimental_usePanelTabs, type JsonValue } from "@get-bb/plugin-sdk/app";

const TAB_VIEW_IDS = ["questions", "decisions", "terms", "adrs"] as const;
/** Une vue de l'onglet Grilling. */
export type TabViewId = (typeof TAB_VIEW_IDS)[number];
const isTabViewId = (value: JsonValue): value is TabViewId => TAB_VIEW_IDS.some((id) => id === value);

/** L'onglet Grilling, à enregistrer tel quel : il accepte pour cible une vue. */
export const grillingTab = {
  id: "grilling",
  context: { kind: "thread" },
  availability: "fixed",
  experimental_target: { validate: isTabViewId },
} as const;

/** L'onglet Revue, à enregistrer tel quel : il s'ouvre sans cible. */
export const guidedReviewTab = { id: "guided-review", context: { kind: "thread" }, availability: "fixed" } as const;

/** Un onglet du plugin, qui s'ouvre sur une cible : pour l'onglet Grilling, une vue. */
interface PluginTab<Target extends JsonValue> {
  id: string;
  context: { kind: "thread" };
  availability: "fixed";
  experimental_target: { validate: (value: JsonValue) => value is Target };
}

/** Ouvre `tab` sur une cible : bb le garde monté, et le rouvrirait sinon sur ce qu'il montrait en dernier. Rend faux si bb le refuse. */
export function useOpenTab<Target extends JsonValue>(tab: PluginTab<Target>): (target: Target) => boolean {
  const panel = experimental_useAppPanel();
  return (target) => panel.openTab({ tab, target });
}

/** Ouvre l'onglet Revue. Rend faux si bb le refuse. */
export function useOpenGuidedReviewTab(): () => boolean {
  const panel = experimental_useAppPanel();
  return () => panel.openTab({ tab: guidedReviewTab });
}

/** Donne à `show` la cible sur laquelle `tab` est ouvert, une fois par ouverture. */
export function useTabTarget<Target extends JsonValue>(tab: PluginTab<Target>, show: (target: Target) => void) {
  const state = experimental_useFixedTabTarget(tab);
  useEffect(() => {
    if (state === null) return;
    show(state.target);
    state.clear();
  }, [state?.sequence]);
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

/** Rend de nouveau le composant qui l'appelle quand un onglet du panneau apparaît ou disparaît. */
export const useFollowPanelTabs = () => void experimental_usePanelTabs();

/** Ferme le panneau. */
export function useClosePanel(): () => void {
  const panel = experimental_useAppPanel();
  return () => void panel.close();
}

/** Ferme le panneau quand il couvre le thread, sur téléphone : le composer revient sous les yeux. */
export function useClosePanelOverThread(): () => void {
  const closePanel = useClosePanel();
  const overThread = usePanelOverThread();
  return () => {
    if (overThread) closePanel();
  };
}
