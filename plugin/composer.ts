// L'envoi d'un message par le composer de bb, sans perdre le brouillon de l'humain.
import type { PluginComposerApi } from "@get-bb/plugin-sdk";

type Composer = Pick<PluginComposerApi, "draft" | "replace" | "submit" | "isSubmittingBlocked">;

/** Au-delà, submit part quand même, et rejette avec la raison de bb si l'envoi reste bloqué. */
const MAX_RENDER_FRAMES = 30;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Le dernier envoi demandé, fini une fois le brouillon de l'humain remis. */
let lastSend: Promise<unknown> = Promise.resolve();

/**
 * Envoie `text` tel quel par le composer, sans mention ni pièce jointe, puis y remet le brouillon de l'humain. Un envoi attend
 * la fin du précédent : la série et les verdicts peuvent partir ensemble, et le second prendrait le premier pour le brouillon.
 */
export function sendText(composer: Composer, text: string): Promise<void> {
  const sent = lastSend.then(() => sendAlone(composer, text));
  lastSend = sent.catch(() => {});
  return sent;
}

async function sendAlone(composer: Composer, text: string): Promise<void> {
  const draft = composer.draft;
  composer.replace({ text, mentions: [], attachments: [] });
  try {
    // shortcut: bb juge l'envoi sur l'état de son dernier rendu ; tant que le composer n'a pas rendu le nouveau
    // brouillon, submit le croit vide (« Type a message first. »). On attend ce rendu, au plus MAX_RENDER_FRAMES images ;
    // à retirer quand bb jugera submit sur le brouillon courant.
    for (let frame = 0; frame < MAX_RENDER_FRAMES && composer.isSubmittingBlocked; frame++) await nextFrame();
    await composer.submit();
  } finally {
    composer.replace(draft);
  }
}
