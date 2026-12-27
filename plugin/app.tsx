// L'app du plugin Charlouze : la ligne du grilling, au-dessus du composer, et l'onglet Grilling du panneau du
// thread. Elle n'interprète rien : la vue du lecteur lui donne les questions, les réponses et le message à envoyer.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { GrillingTab } from "./grilling-tab";
import { GrillingLine } from "./grilling-line";
import { useGrillingView } from "./grilling-view";
import { grillingTab } from "./panel";

export default definePluginApp((app) => {
  app.composer.customize({
    id: "grilling-series",
    scopes: ["thread"],
    banners: [{ id: "grilling-line", chrome: "card", component: GrillingLine }],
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
});
