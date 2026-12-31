import type { BbPluginApi } from "@get-bb/plugin-sdk";

export type ThreadStatus = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["get"]>>["status"];
/** Les statuts où l'agent travaille, sous-agents en arrière-plan compris. */
export const AGENT_WORKING: readonly ThreadStatus[] = ["active", "starting", "stopping"];
