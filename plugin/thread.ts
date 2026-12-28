// Ce que les lecteurs du plugin partagent, sans rien de bb : un message du thread, et un changement des métadonnées du plugin.
import type { z } from "zod";

export interface ThreadMessage {
  id: string;
  author: "human" | "agent";
  text: string;
  /** Quand son auteur a commencé à l'écrire, en millisecondes Unix. */
  startedAt: number;
}

/** Un changement des métadonnées du plugin pour un thread : `set` fusionne, `remove` efface. */
export interface MetadataPatch {
  set?: Record<string, z.core.util.JSONType>;
  remove?: string[];
}
