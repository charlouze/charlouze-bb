// L'arrivée dans un thread, là où l'humain doit agir : un autre contexte ouvre un thread sur une séance ou sur la conversation, sans
// rien savoir de l'onglet, de la ligne ni du panneau. bb ne porte pas cette cible dans l'adresse du thread : un relais la garde en mémoire.
import { useEffect, useSyncExternalStore } from "react";
import { useBbNavigate, type ExperimentalThreadHeaderRowProps } from "@get-bb/plugin-sdk/app";
import { grillingTab, useClosePanel, useFollowPanelTabs, useOpenGuidedReviewTab, useOpenTab, usePanelOverThread } from "./panel";
import type { ArrivalPlace } from "./sitting";

interface Arrival {
  threadId: string;
  place: ArrivalPlace;
}
let arrival: Arrival | null = null;
/** Au-delà, l'humain n'arrive plus : une série posée plus tard ne doit pas s'ouvrir sous ses yeux, ni la cible resservir à un autre passage. */
const ARRIVAL_MS = 15_000;
const listeners = new Set<() => void>();
function setArrival(next: Arrival | null) {
  arrival = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Ouvre un thread sur sa série en cours, sur sa revue guidée ou sur la conversation. */
export function useOpenThread(): (threadId: string, place: ArrivalPlace) => void {
  const navigate = useBbNavigate();
  return (threadId, place) => {
    const next = { threadId, place };
    setArrival(next);
    setTimeout(() => {
      if (arrival === next) setArrival(null);
    }, ARRIVAL_MS);
    navigate.toThread(threadId);
  };
}

/** Quand l'humain arrive dans ce thread, propose sa cible à `reach` à chaque rendu, jusqu'à ce qu'il rende vrai : elle ne sert qu'une fois. */
function useArrival(threadId: string, reach: (place: ArrivalPlace) => boolean) {
  const current = useSyncExternalStore(subscribe, () => arrival);
  useEffect(() => {
    // `arrival` et non `current` : un autre composant a pu y mener entre-temps.
    if (current !== null && current === arrival && current.threadId === threadId && reach(current.place)) setArrival(null);
  });
}

/** Quand l'humain arrive dans ce thread sur ce que montre une bannière, la déplie ; sauf si le panneau couvre le thread, où `ThreadArrival` ouvre l'onglet. */
export function useBannerArrival(threadId: string, place: Exclude<ArrivalPlace, "conversation">, unfold: () => void) {
  const overThread = usePanelOverThread();
  useArrival(threadId, (arrivedOn) => {
    if (arrivedOn !== place || overThread) return false;
    unfold();
    return true;
  });
}

/** Sous l'en-tête d'un thread, sans rien montrer : ouvre l'onglet quand le panneau couvre le thread, ou ferme le panneau. Sinon, la ligne se déplie elle-même. */
export function ThreadArrival({ threadId }: ExperimentalThreadHeaderRowProps) {
  const overThread = usePanelOverThread();
  const openGrillingTab = useOpenTab(grillingTab);
  const openGuidedReviewTab = useOpenGuidedReviewTab();
  const closePanel = useClosePanel();
  // Un onglet n'apparaît qu'une fois sa vue lue : bb refuse de l'ouvrir avant.
  useFollowPanelTabs();
  useArrival(threadId, (place) => {
    if (place === "conversation") {
      closePanel();
      return true;
    }
    if (!overThread) return false;
    return place === "currentSeries" ? openGrillingTab("questions") : openGuidedReviewTab();
  });
  return null;
}
