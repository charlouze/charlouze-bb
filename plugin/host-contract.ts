// Ce que le serveur demande à l'entrée hôte du plugin, qui s'exécute sur la machine du thread ou du projet.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { githubReadingSchema } from "./guided-review/reader";
import { workstreamsHostContract } from "./workstreams/host-contract";

export const hostContract = defineRpcContract({
  /** Les reviews de la pull request à laquelle mène ce lien, quel que soit le dépôt où travaille le thread. */
  readReviews: {
    input: z.object({ pullRequestUrl: z.string().min(1) }).strict(),
    output: githubReadingSchema,
    experimental_retryable: true,
  },
  ...workstreamsHostContract,
});
