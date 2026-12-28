// Ce que le serveur demande à l'entrée hôte du plugin, qui s'exécute sur la machine du thread.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { githubReadingSchema } from "./guided-review/reader";

export const hostContract = defineRpcContract({
  /** Les reviews de ces pull requests, dans le dépôt GitHub du répertoire `cwd`. */
  readReviews: {
    input: z.object({ cwd: z.string().min(1), layers: z.array(z.number().int().positive()).min(1) }).strict(),
    output: githubReadingSchema,
    experimental_retryable: true,
  },
});
