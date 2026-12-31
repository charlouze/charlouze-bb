// L'adresse du dashboard, qui porte la page et le filtre du Backlog, et la barre de titre de bb au-dessus de lui : son titre, qui
// ramène à l'accueil, et la place où chaque page pose ses boutons.
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";

export const DASHBOARD_PATH = "chantiers";
/** Les pages qui ne sont pas l'accueil, par leur sous-chemin. */
const PAGE_TITLES = { "en-cours": "En cours", backlog: "Backlog" };
type DashboardPage = "" | keyof typeof PAGE_TITLES;

/** Ce que bb donne à chaque page. `experimental_search` manque aux types du SDK installé, que bb précède. */
export interface DashboardAddress {
  subPath: string;
  experimental_search?: string;
}

/** Ouvre une page du dashboard, l'accueil par défaut. `replace` : sans laisser d'entrée à l'historique du navigateur. */
export function useOpenPage() {
  const navigate = useBbNavigate();
  return (page: DashboardPage = "", search?: string, replace = false) => {
    const options = { subPath: page, experimental_search: search, replace };
    navigate.toPluginPanel(DASHBOARD_PATH, options);
  };
}

export function HeaderTitle({ subPath }: DashboardAddress) {
  const openPage = useOpenPage();
  const title = subPath in PAGE_TITLES ? PAGE_TITLES[subPath as keyof typeof PAGE_TITLES] : null;
  if (title === null) return <span className="truncate font-semibold">Chantiers</span>;
  return (
    <button type="button" aria-label={`${title}, revenir à l'accueil`} onClick={() => openPage()} className="cursor-pointer truncate rounded-md font-semibold focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
      ‹ {title}
    </button>
  );
}

// bb rend la barre de titre à part de la page : elle ne connaît ni sa page ni son filtre. La page y rend donc elle-même ses boutons.
let slots: HTMLElement[] = [];
const listeners = new Set<() => void>();
const setSlots = (next: HTMLElement[]) => {
  slots = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function registerSlot(slot: HTMLDivElement) {
  setSlots([...slots, slot]);
  return () => setSlots(slots.filter((known) => known !== slot));
}

/** La place des boutons, à droite de la barre de titre. */
export const HeaderButtonsSlot = () => <div ref={registerSlot} className="flex items-center gap-2" />;

/** Rend ces boutons dans la barre de titre de la même page : bb peut en montrer deux côte à côte. */
export function HeaderButtons({ children }: { children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const slot = nearest(anchor, useSyncExternalStore(subscribe, () => slots));
  return (
    <>
      <span ref={setAnchor} hidden />
      {slot && createPortal(children, slot)}
    </>
  );
}

function nearest(from: HTMLElement | null, candidates: HTMLElement[]): HTMLElement | null {
  for (let element = from; element !== null; element = element.parentElement) {
    const found = candidates.find((candidate) => element.contains(candidate));
    if (found) return found;
  }
  return null;
}
