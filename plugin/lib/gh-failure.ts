// À part de `gh.ts`, que l'app ne peut pas importer : il lance un processus.
import { z } from "zod";

/** Pourquoi un appel à `gh` n'a rien rendu : `gh` absent, `gh` non connecté, pas de réponse, ou tout autre échec. */
export const ghFailureSchema = z.enum(["ghMissing", "notConnected", "noAnswer", "unknown"]);
export type GhFailure = z.infer<typeof ghFailureSchema>;
