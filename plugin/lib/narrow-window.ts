// La largeur de la fenêtre, commune aux deux contextes : sans rien de bb.
import { useSyncExternalStore } from "react";

/** Le seuil de max-md, sous lequel bb prend sa forme de téléphone. */
export const NARROW_WINDOW_QUERY = "(width < 48rem)";
const narrowWindowQuery = () => window.matchMedia(NARROW_WINDOW_QUERY);

/** Si la fenêtre est celle d'un téléphone ; à jour quand la largeur franchit le seuil. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = narrowWindowQuery();
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => narrowWindowQuery().matches,
  );
}
