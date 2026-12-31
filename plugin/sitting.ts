// Ce que Séances partage d'un thread avec les autres contextes, et rien de plus : ce qu'une séance y attend de l'humain, et où l'on peut
// l'y faire arriver. Pur, sans rien de bb.
import { readGrilling, type GrillingInput } from "./grilling/reader";
import { readGuidedReview } from "./guided-review/reader";

export interface SittingExpectation {
  /** La série en cours, et combien de ses questions n'ont pas de réponse, envoyée ou non ; `null` sans elle, ou une fois le grilling fini. */
  currentSeries: { unansweredCount: number } | null;
  /** La revue guidée, combien de ses éléments attendent un verdict, et si sa review est connue comme postée ; `null` sans elle. */
  guidedReview: { unjudgedCount: number; reviewPosted: boolean } | null;
}

/** Où l'humain peut arriver dans un thread : sur ce qu'une séance attend de lui, ou sur la conversation. */
export type ArrivalPlace = "currentSeries" | "guidedReview" | "conversation";

export function readSittingExpectation(input: GrillingInput): SittingExpectation {
  // La ligne du grilling, et non la série : l'humain peut arrêter un grilling sans répondre à toutes ses questions.
  const { grillingLine } = readGrilling(input);
  const { stage, sending } = readGuidedReview(input);
  return {
    currentSeries: grillingLine?.kind === "currentSeries" ? { unansweredCount: grillingLine.series.unansweredCount } : null,
    guidedReview:
      stage.kind === "notOpened"
        ? null
        : { unjudgedCount: sending.missingCount, reviewPosted: stage.kind === "submission" && stage.submission.posting.kind === "posted" },
  };
}
