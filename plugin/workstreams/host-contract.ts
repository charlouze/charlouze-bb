// Ce que le serveur demande à l'entrée hôte pour le dashboard. L'entrée hôte s'exécute sur la machine du projet.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { closedSubTicketsReadingSchema, projectReadingSchema } from "./reader";

const repositorySchema = z.object({ owner: z.string().min(1), name: z.string().min(1) }).strict();
/** Un dépôt de GitHub. */
export type Repository = z.infer<typeof repositorySchema>;

export const workstreamsHostContract = defineRpcContract({
  /** Les tickets et les pull requests ouverts d'un dépôt de GitHub, dans les mots du glossaire. */
  readProject: {
    input: repositorySchema,
    output: projectReadingSchema,
    experimental_retryable: true,
  },
  /** Le détail d'un chantier : les sous-tickets fermés de ses tickets principaux, que la lecture du projet ne rend pas. */
  readClosedSubTickets: {
    input: z.object({ repository: repositorySchema, mainTickets: z.array(z.number().int().positive()) }).strict(),
    output: closedSubTicketsReadingSchema,
    experimental_retryable: true,
  },
});
