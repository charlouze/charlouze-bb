// La lecture du remote d'un dépôt, par `git`, pour l'entrée hôte : bb ne le lit qu'en créant un projet ou en changeant ses sources.
import { execFile } from "node:child_process";
import type { RemoteReading } from "./host-contract";

/** `git` sort avec ce code quand le dépôt n'a pas ce remote. */
const NO_SUCH_REMOTE = 2;

/** L'adresse du remote `origin`, celui que bb lit aussi ; `null` sans remote ou sans dépôt. */
export const readRemote = (path: string, signal: AbortSignal) =>
  new Promise<RemoteReading>((resolve) =>
    // En anglais, pour reconnaître son message.
    execFile("git", ["-C", path, "remote", "get-url", "origin"], { env: { ...process.env, LC_ALL: "C" }, signal }, (error, stdout, stderr) => {
      if (error === null) resolve({ kind: "read", url: stdout.trim() });
      else if (error.code === NO_SUCH_REMOTE || /not a git repository/.test(stderr)) resolve({ kind: "read", url: null });
      else if (error.code === "ABORT_ERR") resolve({ kind: "failed", reason: "git n'a pas répondu" });
      else resolve({ kind: "failed", reason: stderr.trim() || error.message });
    }),
  );
