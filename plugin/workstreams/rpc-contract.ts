// Ce que l'app du dashboard demande au serveur.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { DashboardView } from "./reader";

export const workstreamsRpcContract = defineRpcContract({
  // Une vue ne passe le contrat que si elle est du JSON strict : on la décrit sans la redéfinir.
  getDashboard: { input: z.object({}).strict(), output: z.custom<DashboardView>(() => true) },
});
