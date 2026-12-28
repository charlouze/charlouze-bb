// Un texte que l'humain écrit sur plusieurs lignes puis valide : Entrée ajoute une ligne, seul le bouton valide.
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { COARSE_POINTER_TEXT_BASE_CLASS } from "@/components/ui/coarse-pointer-sizing";
import { cn } from "@/lib/utils";

export function ValidatedTextField({
  label,
  placeholder,
  text,
  autoFocus,
  optional = false,
  disabled = false,
  onType,
  onValidate,
}: {
  label: string;
  placeholder: string;
  text: string;
  autoFocus?: boolean;
  /** Vrai quand un texte vide se valide aussi. */
  optional?: boolean;
  /** Vrai quand le texte part déjà : il ne se change ni ne se valide plus. */
  disabled?: boolean;
  onType: (text: string) => void;
  onValidate: () => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const keepVisible = () => {
    if (field.current?.contains(document.activeElement)) field.current.scrollIntoView({ block: "nearest" });
  };
  // Le champ grandit avec son texte, et le clavier d'un téléphone réduit la fenêtre : dans les deux cas, il reste visible.
  useEffect(keepVisible, [text]);
  useEffect(() => {
    // Une image plus tard : bb a alors remis la page en place.
    const onResize = () => requestAnimationFrame(keepVisible);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", onResize);
    return () => viewport?.removeEventListener("resize", onResize);
  }, []);
  return (
    <div
      ref={field}
      className="flex scroll-mb-3 gap-2 rounded-md border border-input bg-card py-2 pr-2 pl-3 focus-within:ring-1 focus-within:ring-ring"
    >
      <textarea
        aria-label={label}
        value={text}
        readOnly={disabled}
        onChange={(event) => onType(event.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        rows={2}
        className={cn(
          "field-sizing-content max-h-40 min-h-[38px] min-w-0 flex-1 resize-none bg-transparent placeholder:text-subtle-foreground focus:outline-none",
          COARSE_POINTER_TEXT_BASE_CLASS,
        )}
      />
      <Button type="button" size="sm" className="self-end" disabled={disabled || (!optional && text.trim() === "")} onClick={onValidate}>
        Valider
      </Button>
    </div>
  );
}
