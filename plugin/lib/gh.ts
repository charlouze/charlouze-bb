// L'appel au `gh` de l'humain, sur la machine où il s'exécute.
import { execFile } from "node:child_process";
import type { GhFailure } from "./gh-failure";

const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

type GhError = { code?: number | string | null };

/** Ce que `gh` écrit, même quand il échoue, et la raison à donner si cette sortie ne se lit pas. Un `signal` interrompu vaut une absence de réponse. */
export function runGh(args: string[], signal: AbortSignal) {
  // Le compte est celui de l'humain : un jeton de l'environnement serait celui de l'agent.
  const { GH_TOKEN: _, GITHUB_TOKEN: __, ...env } = process.env;
  return new Promise<{ stdout: string; failureIfUnreadable: GhFailure }>((resolve) =>
    execFile("gh", args, { env, signal, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => resolve({ stdout, failureIfUnreadable: failureOf(error, stderr) })),
  );
}

function failureOf(error: GhError | null, stderr: string): GhFailure {
  if (error?.code === "ENOENT") return "ghMissing";
  if (error?.code === "ABORT_ERR") return "noAnswer";
  // 4 : `gh` n'a aucun compte ; 401 : son jeton ne vaut plus.
  if (error?.code === 4 || /HTTP 401/.test(stderr)) return "notConnected";
  return /error connecting to|timeout|timed out/i.test(stderr) ? "noAnswer" : "unknown";
}
