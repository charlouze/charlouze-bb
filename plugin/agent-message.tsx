// Un texte de l'agent : ce qu'il a écrit avant ou après les questions de la série en cours, montré quand le panneau couvre le
// thread, sa réponse sous un élément de la revue guidée, ou son dernier message sur la page d'un chantier.
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";

/** La hauteur d'un texte réduit : elle borne aussi un tableau, dont `line-clamp` ne compte pas les lignes, et laisse place aux marges entre ses paragraphes. */
const FOLDED_CLASSES = { 3: "line-clamp-3 max-h-[calc(3lh+1.5rem)]", 10: "line-clamp-10 max-h-[calc(10lh+3rem)]" };

/** Un texte de l'agent, réduit au-delà de `foldedLines` lignes, que seul l'humain déplie ou replie, ou entier avec `whole` ; rien pour un texte vide. Sans `label`, ce qui l'entoure le nomme. */
export function AgentMessage({ label, text, whole = false, foldedLines = 3 }: { label?: string; text: string; whole?: boolean; foldedLines?: keyof typeof FOLDED_CLASSES }) {
  const content = useRef<HTMLDivElement>(null);
  const [unfolded, setUnfolded] = useState(whole);
  const [foldable, setFoldable] = useState(false);

  useEffect(() => {
    const element = content.current;
    // Déplié, le texte n'est pas coupé : rien à mesurer, il reste repliable.
    if (element === null || unfolded) return;
    const observer = new ResizeObserver(() => {
      // Caché avec sa vue, il ne mesure rien : il garde son bouton, et ce qui le suit ne bougera pas à son retour.
      if (element.clientHeight > 0) setFoldable(element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, unfolded]);

  const toggle = () => {
    setUnfolded(!unfolded);
    // Safari n'ancre pas le défilement : replié, un long message disparaîtrait au-dessus de l'écran.
    if (unfolded) requestAnimationFrame(() => content.current?.scrollIntoView({ block: "nearest" }));
  };

  if (text === "") return null;
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-lg bg-surface-recessed-solid px-3 py-2.5">
      {label !== undefined && (
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <MessageIcon />
          {label}
        </div>
      )}
      <div
        ref={content}
        className={cn(
          "w-full text-sm leading-(--text-sm--line-height) text-foreground",
          !unfolded && FOLDED_CLASSES[foldedLines],
        )}
      >
        <Markdown content={text} className="text-sm leading-(--text-sm--line-height)" />
      </div>
      {foldable && (
        <button
          type="button"
          aria-expanded={unfolded}
          onClick={toggle}
          className="relative cursor-pointer rounded-sm text-xs font-medium text-timeline-accent after:absolute after:-inset-x-3 after:-inset-y-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {unfolded ? "Réduire" : "Lire la suite"}
        </button>
      )}
    </div>
  );
}

/** L'icône « Message » de la maquette. */
function MessageIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4 shrink-0"
    >
      <path d="M8 9h8M8 12.5h5M7 4h10a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-5l-4.5 3.5V17H7a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z" />
    </svg>
  );
}
