// L'adresse du dashboard, qui porte la page, le chantier ouvert et le filtre du Backlog, et la barre de titre de bb au-dessus de lui :
// son titre, qui ramène à l'accueil ou à la page d'où l'on vient, et la place où chaque page pose ses boutons.
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";

export const DASHBOARD_PATH = "chantiers";
/** Les pages qui ne sont pas l'accueil, par leur sous-chemin. */
const PAGE_TITLES = { "en-cours": "En cours", backlog: "Backlog", finis: "Finis" };
/** Le sous-chemin d'un chantier : l'identifiant bb de son projet et son numéro, qui font aussi son `id`. */
const WORKSTREAM_PATH = /^([^/]+)\/(\d+)$/;
/** Le paramètre d'adresse de la page d'où l'on a ouvert un chantier. Sans lui, c'est l'accueil. */
const ORIGIN_PARAM = "vue";

/** Ce que bb donne à chaque page. `experimental_search` manque aux types du SDK installé, que bb précède. */
export interface DashboardAddress {
  subPath: string;
  experimental_search?: string;
}

/** Ouvre une page du dashboard, l'accueil par défaut. `replace` : sans laisser d'entrée à l'historique du navigateur. */
export function useOpenPage() {
  const navigate = useBbNavigate();
  return (subPath = "", search?: string, replace = false) => {
    const options = { subPath, experimental_search: search, replace };
    navigate.toPluginPanel(DASHBOARD_PATH, options);
  };
}

/** Ce que dit cette adresse, et de quoi en changer sans perdre le filtre. */
export function useDashboardAddress({ subPath, experimental_search: search = "" }: DashboardAddress) {
  const openPage = useOpenPage();
  const [workstreamId, projectId, number] = WORKSTREAM_PATH.exec(subPath) ?? [];
  const viewPath = workstreamId === undefined ? subPath : (new URLSearchParams(search).get(ORIGIN_PARAM) ?? "");
  const open = (nextPath: string, change: (params: URLSearchParams) => void, replace?: boolean) => {
    const params = new URLSearchParams(search);
    change(params);
    openPage(nextPath, params.toString() || undefined, replace);
  };
  return {
    /** Le sous-chemin de la vue montrée, ou de celle d'où l'on a ouvert le chantier. */
    viewPath,
    search,
    opened: workstreamId === undefined ? null : { id: workstreamId, projectId: projectId!, number: Number(number) },
    openWorkstream: (id: string) => open(id, (params) => (viewPath === "" ? params.delete(ORIGIN_PARAM) : params.set(ORIGIN_PARAM, viewPath))),
    closeWorkstream: () => open(viewPath, (params) => params.delete(ORIGIN_PARAM)),
    /** Change la recherche sur place : le retour du navigateur ramène à la page précédente, et non au filtre précédent. */
    changeSearch: (change: (params: URLSearchParams) => void) => open(subPath, change, true),
  };
}

export type ReadAddress = ReturnType<typeof useDashboardAddress>;

// bb ne donne pas la recherche au titre : sur un chantier, c'est la page qui le pose.
export const HeaderTitle = ({ subPath }: DashboardAddress) => (WORKSTREAM_PATH.test(subPath) ? <HeaderTitleSlot /> : <PageTitle page={subPath} />);

export function PageTitle({ page }: { page: string }) {
  const openPage = useOpenPage();
  const title = page in PAGE_TITLES ? PAGE_TITLES[page as keyof typeof PAGE_TITLES] : null;
  if (title === null) return <span className="truncate font-semibold">Chantiers</span>;
  return (
    <button type="button" aria-label={`${title}, revenir à l'accueil`} onClick={() => openPage()} className="cursor-pointer truncate rounded-md font-semibold focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
      ‹ {title}
    </button>
  );
}

/** Une place dans la barre de titre, et de quoi la remplir depuis la page : bb rend cette barre à part, sans rien lui dire de la page ni de son filtre. */
function createHeaderSlot() {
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
  const Slot = () => <div ref={registerSlot} className="flex min-w-0 items-center gap-2" />;
  /** Rend son contenu dans la barre de titre de la même page : bb peut en montrer deux côte à côte. */
  function Fill({ children }: { children: ReactNode }) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const slot = nearest(anchor, useSyncExternalStore(subscribe, () => slots));
    return (
      <>
        <span ref={setAnchor} hidden />
        {slot && createPortal(children, slot)}
      </>
    );
  }
  return [Slot, Fill] as const;
}
/** La place des boutons, à droite de la barre de titre. */
export const [HeaderButtonsSlot, HeaderButtons] = createHeaderSlot();
/** La place du titre, quand un chantier est ouvert. */
const [HeaderTitleSlot, HeaderTitleContent] = createHeaderSlot();
export { HeaderTitleContent };

function nearest(from: HTMLElement | null, candidates: HTMLElement[]): HTMLElement | null {
  for (let element = from; element !== null; element = element.parentElement) {
    const found = candidates.find((candidate) => element.contains(candidate));
    if (found) return found;
  }
  return null;
}
