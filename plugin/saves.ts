// Les écritures d'une surface, l'une après l'autre : un texte parti avant une réponse ou un verdict ne peut pas arriver après
// et revenir. Un texte s'enregistre quand la frappe marque une pause, et au plus tard quand la surface disparaît.
import { useEffect, useRef } from "react";
import { reportError } from "./thread-view";

const TEXT_SAVE_DELAY_MS = 400;

export function useSaves() {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const unsavedText = useRef<{ id: string; write: () => Promise<unknown>; timer: ReturnType<typeof setTimeout> } | null>(null);

  const enqueue = (write: () => Promise<unknown>) => {
    const done = last.current.then(write);
    last.current = done.catch(() => {});
    return done;
  };
  const flushText = () => {
    if (unsavedText.current === null) return;
    const { write, timer } = unsavedText.current;
    clearTimeout(timer);
    unsavedText.current = null;
    enqueue(write).catch(reportError);
  };
  /** Enregistre par `write` le texte du champ `id`, à la prochaine pause ; une frappe plus récente du même champ le remplace. */
  const saveText = (id: string, write: () => Promise<unknown>) => {
    if (unsavedText.current?.id === id) clearTimeout(unsavedText.current.timer);
    else flushText();
    unsavedText.current = { id, write, timer: setTimeout(flushText, TEXT_SAVE_DELAY_MS) };
  };
  /** Enregistre par `write` tout de suite, après le texte en attente ; finit une fois l'écriture faite. */
  const save = (write: () => Promise<unknown>) => {
    flushText();
    return enqueue(write);
  };
  // `flushText` ne lit que des références : celle du premier rendu vaut pour les suivants.
  useEffect(() => {
    window.addEventListener("pagehide", flushText);
    return () => {
      window.removeEventListener("pagehide", flushText);
      flushText();
    };
  }, []);
  return { saveText, save };
}
