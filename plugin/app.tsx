// L'app du plugin Charlouze : la page « Chantiers », l'arrivée dans un thread, la ligne du grilling et celle de la revue, au-dessus
// du composer, et les onglets Grilling et Revue du panneau du thread. Elle n'interprète rien : la vue de chaque lecteur lui donne ce
// qu'elle montre.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { GrillingTab } from "./grilling-tab";
import { GrillingLine } from "./grilling-line";
import { useGrillingView } from "./grilling-view";
import { GuidedReviewTab } from "./guided-review-tab";
import { useGuidedReviewView } from "./guided-review-view";
import { grillingTab, guidedReviewTab, usePanelOverThread } from "./panel";
import { ReviewLine } from "./review-line";
import { ThreadArrival } from "./thread-arrival";
import { dashboardPanel } from "./workstreams/dashboard";

export default definePluginApp((app) => {
  app.slots.navPanel(dashboardPanel);
  app.slots.experimental_threadHeaderRow({ id: "thread-arrival", component: ThreadArrival });
  app.composer.customize({
    id: "grilling-series",
    scopes: ["thread"],
    banners: [{ id: "grilling-line", chrome: "card", component: GrillingLine }],
  });
  app.composer.customize({
    id: "guided-review",
    scopes: ["thread"],
    banners: [{ id: "review-line", chrome: "card", component: ReviewLine }],
  });
  app.slots.experimental_tab({
    ...grillingTab,
    title: "Grilling",
    icon: "ListTodo",
    layout: "flush",
    component: GrillingTab,
    // shortcut: l'onglet et sa visibilité relisent chacun la vue ; à partager si le coût d'une lecture se fait sentir.
    useVisible: ({ threadId }) => (useGrillingView(threadId).view?.series.length ?? 0) > 0,
  });
  app.slots.experimental_tab({
    ...guidedReviewTab,
    title: "Revue",
    icon: "GitPullRequest",
    layout: "flush",
    component: GuidedReviewTab,
    // Ailleurs que par-dessus le thread, la revue se lit au-dessus du composer : l'onglet n'existe pas, et rien n'est lu pour lui.
    useVisible: ({ threadId }) => (useGuidedReviewView(usePanelOverThread() ? threadId : null).view?.stage.kind ?? "notOpened") !== "notOpened",
  });
});
