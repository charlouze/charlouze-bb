// La hauteur réellement visible au-dessus d'un élément, clavier virtuel et paysage compris : sur iOS, ni dvh ni le
// viewport de mise en page ne suivent le clavier, seul window.visualViewport le fait.
import { useEffect, useState } from "react";

/** Ce que window.visualViewport donne de ce qui reste visible, clavier ôté, en coordonnées du viewport de mise en page. */
type VisibleViewport = Pick<VisualViewport, "offsetTop" | "height">;

/** La hauteur visible entre le haut du viewport visuel et `bottom`, le bas d'un élément ramené dans ce viewport. */
export function visibleHeightAbove(bottom: number, viewport: VisibleViewport): number {
  return Math.max(0, Math.min(bottom, viewport.offsetTop + viewport.height) - viewport.offsetTop);
}

/**
 * Le max-height CSS de `element` : 75 % de la hauteur réellement visible au-dessus de son bas sur téléphone, 60 % à partir
 * de 48rem de large, au plus 32rem, relu quand le clavier s'ouvre ou se ferme, quand l'écran tourne et à chaque
 * défilement, de la page ou d'un conteneur, qui déplace son bas. Sans visualViewport, ou avant la première mesure, la même
 * part de dvh en tient lieu.
 */
export function useVisibleMaxHeight(element: HTMLElement | null): string {
  const [visible, setVisible] = useState<number>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (element === null || viewport == null) return;
    const update = () => setVisible(visibleHeightAbove(element.getBoundingClientRect().bottom, viewport));
    // shortcut: un bas déplacé sans défilement ni redimensionnement, le composer qui grandit par exemple, attend
    // l'événement suivant ; à observer aussi si la bannière en déborde.
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("scroll", update, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("scroll", update, { capture: true });
    };
  }, [element]);
  // shortcut: le reste laisse la place à l'en-tête de bb au-dessus, qu'on ne mesure pas ; à remplacer par sa hauteur si bb
  // l'expose un jour. 48rem est le point md de Tailwind, celui du reste de la bannière.
  const ratio = window.matchMedia("(min-width: 48rem)").matches ? 0.6 : 0.75;
  return `min(32rem, ${visible === undefined ? `${ratio * 100}dvh` : `${ratio * visible}px`})`;
}
