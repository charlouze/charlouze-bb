// Ce que l'app du dashboard demande au serveur.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { launchRequestSchema, launchResultSchema, withdrawalSchema } from "./model";
import type { DashboardView, WorkstreamPageReading } from "./reader";

export const workstreamsRpcContract = defineRpcContract({
  // Une vue ne passe le contrat que si elle est du JSON strict : on la décrit sans la redéfinir.
  getDashboard: { input: z.object({}).strict(), output: z.custom<DashboardView>(() => true) },
  /** La page du chantier auquel appartient ce ticket ou cette pull request. */
  getWorkstreamPage: {
    input: z.object({ projectId: z.string().min(1), number: z.number().int().positive() }).strict(),
    output: z.custom<WorkstreamPageReading>(() => true),
  },
  /** Lance l'étape d'un chantier, ou le tri d'un projet, dans un nouveau thread, s'il est encore à lancer ; ou met le chantier en file. */
  launchStep: { input: launchRequestSchema, output: launchResultSchema },
  /** Retire un chantier de la file de son projet, s'il y est encore. */
  withdrawLaunch: { input: withdrawalSchema, output: z.null() },
});
