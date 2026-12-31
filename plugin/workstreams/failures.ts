// Pourquoi un projet ne se lit pas, tel que l'humain le lit. Sans dépendance à l'exécution : l'app l'importe sans charger le lecteur.
import type { ProjectFailure } from "./reader";

export const PROJECT_FAILURES: Record<ProjectFailure, string> = {
  ghMissing: "gh n'est pas installé sur la machine du projet",
  notConnected: "gh n'est pas connecté sur la machine du projet",
  noAnswer: "GitHub ne répond pas",
  repositoryNotFound: "son dépôt est introuvable sur GitHub avec le compte de gh",
  quotaExhausted: "le quota de GitHub est épuisé",
  unknown: "la lecture a échoué, le journal du plugin peut en dire plus",
};
