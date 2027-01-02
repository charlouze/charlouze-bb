// Ce que le serveur demande à l'entrée hôte pour le dashboard. L'entrée hôte s'exécute sur la machine du projet.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { closedSubTicketsReadingSchema, numbersReadingSchema, projectReadingSchema } from "./model";

const repositorySchema = z.object({ owner: z.string().min(1), name: z.string().min(1) }).strict();
/** Un dépôt de GitHub. */
export type Repository = z.infer<typeof repositorySchema>;

const remoteReadingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), url: z.string().nullable() }).strict(),
  z.object({ kind: z.literal("failed"), reason: z.string() }).strict(),
]);
/** L'adresse du remote d'un dépôt, `null` s'il n'en a pas, ou ce que dit l'échec de sa lecture. */
export type RemoteReading = z.infer<typeof remoteReadingSchema>;

export const workstreamsHostContract = defineRpcContract({
  /** Le remote `origin` du dépôt qui est à ce chemin. */
  readRemote: {
    input: z.object({ path: z.string().min(1) }).strict(),
    output: remoteReadingSchema,
    experimental_retryable: true,
  },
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
  /** Les tickets et les pull requests de ces numéros, ouverts ou fermés. */
  readNumbers: {
    input: z.object({ repository: repositorySchema, numbers: z.array(z.number()) }).strict(),
    output: numbersReadingSchema,
    experimental_retryable: true,
  },
});
