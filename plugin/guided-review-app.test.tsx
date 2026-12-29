// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ComponentType } from "react";
import type { ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIEW_CHANGED } from "./channel";
import { readGrilling, unsentAnswerPatch } from "./grilling/reader";
import { postedReviewsPatch, readGuidedReview, reviewEventsPatch, unsentVerdictsPatch, verdictTextPatch, type VerdictTextKind } from "./guided-review/reader";
import { OVER_THREAD_QUERY } from "./panel";
import type { MetadataPatch, ThreadMessage } from "./thread";

const app = await loadPluginApp(() => import("./app"));
type Tab = { id: string; component: ComponentType<ExperimentalThreadTabProps>; useVisible: (props: { threadId: string }) => boolean };
const tabs = app.tabs as unknown as Tab[];
const tab = tabs.find(({ id }) => id === "guided-review")!;
const [grillingLine, reviewLine] = app.composerCustomizations.map(({ banners }) => banners![0]!);

let mediaListeners: (() => void)[] = [];
/** La largeur de la fenêtre, que jsdom n'a pas : sur un téléphone, le panneau couvre le thread. */
function setWidth(device: "phone" | "desktop") {
  const matchMedia = (query: string) => ({
    matches: query === OVER_THREAD_QUERY && device === "phone",
    addEventListener: (_: string, listener: () => void) => mediaListeners.push(listener),
    removeEventListener: (_: string, listener: () => void) => (mediaListeners = mediaListeners.filter((l) => l !== listener)),
  });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });
  act(() => mediaListeners.forEach((listener) => listener()));
}
// Un thread par test : l'app garde l'envoi de chaque thread hors de ses composants.
let threadId: string;
let threadCount = 0;
/** Les éléments amenés à l'écran, que jsdom ne fait pas défiler. */
let scrolledTo: string[] = [];
beforeEach(() => {
  threadId = `thr_review_${++threadCount}`;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as never;
  scrolledTo = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this.textContent!);
  };
  setWidth("desktop");
});
afterEach(() => {
  cleanup();
  mediaListeners = [];
});

const agent = (id: string, text: string): ThreadMessage => ({ id, author: "agent", text, startedAt: 0 });
const human = (id: string, text: string): ThreadMessage => ({ id, author: "human", text, startedAt: 0 });
const fixture = (path: string) => readFileSync(`${import.meta.dirname}/${path}`, "utf8");
const presentation = agent("666", fixture("guided-review/fixtures/review-thr_qntpmg6yb9-02.assistant.txt"));
const checks = agent("700", fixture("guided-review/fixtures/review-synthetique-verifications.assistant.txt"));
const submission = agent("900", "📤 **#222** - **Commenter**\n\n**Message** : Relu.");

type Activity = { agentWorking?: boolean; queuedMessages?: string[] };
/** Un serveur en mémoire : les métadonnées du thread, où `set` fusionne et `remove` efface, et la vue relue à chaque appel. */
function serverOf(messages: ThreadMessage[], activity: Activity = {}) {
  const metadata: Record<string, unknown> = {};
  const patch = ({ set = {}, remove = [] }: MetadataPatch) => {
    Object.assign(metadata, set);
    for (const key of remove) delete metadata[key];
    return null;
  };
  return {
    metadata,
    /** Ce que stocke l'arrêt de l'agent, une fois GitHub lu. */
    readReviews: (reading: Parameters<typeof postedReviewsPatch>[1]) => patch(postedReviewsPatch({ messages, metadata }, reading)),
    getView: () => readGrilling({ messages, metadata, ...activity }),
    getGuidedReview: () => readGuidedReview({ messages, metadata, ...activity }),
    saveVerdicts: ({ verdicts }: { verdicts: Parameters<typeof unsentVerdictsPatch>[0] }) => patch(unsentVerdictsPatch(verdicts)),
    saveVerdictText: ({ key, kind, messageId, text }: Record<"key" | "messageId" | "text", string> & { kind: VerdictTextKind }) =>
      patch(verdictTextPatch(key, kind, messageId, text)),
    saveReviewEvents: ({ events }: { events: Parameters<typeof reviewEventsPatch>[0] }) => patch(reviewEventsPatch(events)),
  };
}
type Server = ReturnType<typeof serverOf>;
type ComposerOptions = NonNullable<Parameters<typeof renderSlot>[2]>["composer"];
const render = (component: unknown, source: ThreadMessage[] | Server, props = {}, composer?: ComposerOptions) => {
  const { metadata: _, readReviews: __, ...rpc } = Array.isArray(source) ? serverOf(source) : source;
  return renderSlot(component as never, props as never, {
    rpc: rpc as never,
    composer,
    context: { threadId },
    experimental_panel: { openTab: () => true, close: () => true },
  });
};
const renderLine = (source: ThreadMessage[] | Server, composer?: ComposerOptions) => render(reviewLine, source, {}, composer);
const renderTab = (source: ThreadMessage[] | Server, composer?: ComposerOptions) => render(tab, source, { threadId, environment: null }, composer);
type Slot = ReturnType<typeof renderLine>;

/** La bannière dépliée. */
async function renderUnfolded(source: ThreadMessage[] | Server, composer?: ComposerOptions): Promise<Slot> {
  const slot = renderLine(source, composer);
  fireEvent.click(await slot.findByRole("button", { name: "Reprendre" }));
  return slot;
}
const listNames = (slot: Slot) => slot.getAllByRole("list").map((list) => list.getAttribute("aria-label")).filter((name) => name !== null);
const card = (slot: Slot, key: string) => slot.getByRole("button", { name: new RegExp(`^${key} · `) });
const contentOf = (slot: Slot, key: string) => card(slot, key).closest("li")!;
const openCards = (slot: Slot) =>
  slot
    .queryAllByRole("button", { expanded: true })
    .map((button) => /^([EV]\d+) · /.exec(button.textContent!)?.[1])
    .filter((key) => key !== undefined);

const request = (key: string) => `🔎 **${key}** - **Titre**\n\n**Enjeu** : x\n\n➡️ Demander : « Fais x »\n\n---`;
const proposedOk = (key: string) => `🔎 **${key}** - **Titre**\n\n**Enjeu** : x\n\n➡️ ok\n\n---`;
const trivial = (key: string) => `- 🔎 **${key}** - **Titre** ➡️ ok : rien.`;
const gestures = (slot: Slot) => {
  const group = slot.queryByRole("group", { name: /^Juger/ });
  return group === null ? [] : within(group).getAllByRole("button").map((button) => button.textContent);
};
const gesture = async (slot: Slot, name: string) => fireEvent.click(await slot.findByRole("button", { name }));
const field = (slot: Slot) => slot.getByRole("textbox", { name: /^(Ta demande|Ce que tu as vu|Pourquoi reporter)/ }) as HTMLTextAreaElement;
// L'hôte de test ne garde pas le texte envoyé : les tests du lecteur vérifient le message, ceux du composer son envoi.
const sendButton = (slot: Slot) => slot.getByRole("button", { name: "Envoyer les verdicts" }) as HTMLButtonElement;

describe("ligne de la revue", () => {
  it("n'existe pas avant le premier élément, arrive avec lui sans rien ouvrir, et laisse la place à la soumission", async () => {
    const messages = [agent("1", "Je lis la pile.")];
    const slot = renderLine(messages);
    await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(1));
    expect(slot.queryByRole("button")).toBeNull();

    messages.push(presentation);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Revue · 0 verdict sur 10");
    expect(slot.queryByRole("list")).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    messages.push(human("800", "E1 : oui\nE3 : oui"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Revue · 2 verdicts sur 10");

    messages.push(submission);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Soumission à poster · 1 review");
    expect(slot.queryByText(/^Revue/)).toBeNull();
    expect(slot.queryByRole("list")).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  it("compte les triviaux quand aucun élément n'attend de verdict", async () => {
    const slot = renderLine([agent("1", "- 🔎 **E1** - **Titre** ➡️ ok : rien.")]);

    await slot.findByText("Revue · 1 trivial");
  });

  it("ne dit plus que l'envoi a échoué quand il n'y a plus de message à réessayer", async () => {
    const messages = [agent("1", request("E1"))];
    const slot = await renderUnfolded(messages, { submittingBlockedReason: "Hors ligne" });
    await gesture(slot, "Demander");
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false));
    fireEvent.click(sendButton(slot));
    await slot.findByRole("alert");
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));
    expect(slot.getByRole("alert").textContent).toBe("L'envoi a échoué");

    messages.push(agent("2", request("E2")));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await slot.findByText("Revue · 1 verdict sur 2");
    expect(slot.queryByRole("alert")).toBeNull();
  });

  it("compte les éléments en suspens quand il ne reste qu'eux", async () => {
    const slot = renderLine([checks, human("701", "V1 : en suspens\nV2 : en suspens\nV3 : en suspens")]);

    await slot.findByText("Revue · 3 en suspens");
  });

  it("mène à l'onglet Revue quand le panneau couvre le thread, sans rien déplier", async () => {
    setWidth("phone");
    const slot = await renderUnfolded([presentation]);

    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "openTab", options: { tab: { id: "guided-review" } } }]);
    expect(slot.queryByRole("list")).toBeNull();
  });

  it("se montre dans le même thread que celle du grilling", async () => {
    const messages = [agent("1", "❓ **Q1** - **Nom** : lequel ?\n➡️ Oui."), presentation];

    await render(grillingLine, messages).findByText("Série en cours · 0 réponse sur 1");
    await renderLine(messages).findByText("Revue · 0 verdict sur 10");
  });
});

describe.each([
  ["bannière", renderUnfolded, "desktop"],
  ["onglet Revue", renderTab, "phone"],
] as const)("éléments, dans %s", (_, renderItems, device) => {
  const open = async (source: ThreadMessage[] | Server, composer?: ComposerOptions) => {
    setWidth(device);
    const slot = await renderItems(source, composer);
    await waitFor(() => expect(slot.queryAllByRole("list")).not.toEqual([]));
    return slot;
  };

  it("montre les demandes, puis les ok, puis les triviaux repliés, puis les vérifications, la première demande ouverte", async () => {
    const slot = await open([presentation, checks]);

    expect(openCards(slot)).toEqual(["E1"]);
    expect(slot.getByRole("heading", { name: /^Triviaux/ }).textContent).toContain("15 · acceptés à l'envoi");
    fireEvent.click(slot.getByRole("button", { name: /^Triviaux/ }));
    expect(listNames(slot)).toEqual(["Demandes proposées", "Proposés ok", "Triviaux", "Vérifications manuelles"]);
    expect(within(slot.getByRole("list", { name: "Triviaux" })).getAllByRole("button")).toHaveLength(15);
  });

  it("ouvre un élément avec son extrait, sa note, son enjeu, son avis et sa demande, et replie le précédent", async () => {
    const slot = await open([presentation]);
    fireEvent.click(card(slot, "E22"));

    expect(openCards(slot)).toEqual(["E22"]);
    expect(scrolledTo.at(-1)).toMatch(/^E22 · /);
    expect(contentOf(slot, "E22").textContent).toMatch(
      /#219 ↗.*#220 ↗.*0004-completer-matt-par-consignes\.md:12-12.*`implement-spec`.*L12.*Amendement proposé.*Enjeu.*Avis.*Demande proposée.*applique-le tel quel/s,
    );

    fireEvent.click(card(slot, "E22"));
    expect(openCards(slot)).toEqual([]);
  });

  it("montre les numéros des tickets sur l'élément replié et, ouvert, leurs liens hors du bouton qui le déplie", async () => {
    const slot = await open([presentation, checks]);
    fireEvent.click(slot.getByRole("button", { name: /^Triviaux/ }));
    const links = () => slot.queryAllByRole("link").map((link) => [link.textContent, link.getAttribute("href"), link.closest("button")]);
    const ticketLink = (repository: string, number: number) => [`#${number} ↗`, `https://github.com/charlouze/${repository}/issues/${number}`, null];

    expect(card(slot, "E22").textContent).toContain("#219 #220");
    fireEvent.click(card(slot, "E22"));
    expect(card(slot, "E22").textContent).not.toContain("#219");
    expect(links()).toEqual([ticketLink("charlouze-skills", 219), ticketLink("charlouze-skills", 220)]);

    expect(card(slot, "E2").textContent).toContain("#214");
    fireEvent.click(card(slot, "E2"));
    expect(links()).toEqual([ticketLink("charlouze-skills", 214)]);

    expect(card(slot, "V1").textContent).toContain("#98");
    fireEvent.click(card(slot, "V1"));
    expect(links()).toEqual([ticketLink("charlouze-bb", 98)]);

    fireEvent.click(card(slot, "E19"));
    expect(links()).toEqual([]);
  });

  it("montre sans lien un ticket dont le lien n'est pas en https", async () => {
    const slot = await open([agent("1", "🔎 **E1** - **Titre** : [#14](javascript:alert%281%29)\n\n**Enjeu** : x\n\n➡️ Demander : « Fais x »")]);

    expect(openCards(slot)).toEqual(["E1"]);
    expect(contentOf(slot, "E1").textContent).toContain("#14");
    expect(slot.queryByRole("link")).toBeNull();
  });

  it("dit qu'un élément est une réponse à un commentaire, replié ou ouvert", async () => {
    const slot = await open([presentation]);
    const commentReplies = () => ["E1", "E3", "E25"].filter((key) => contentOf(slot, key).textContent!.includes("réponse à ton commentaire"));

    expect(commentReplies()).toEqual(["E3", "E25"]);
    fireEvent.click(card(slot, "E25"));
    expect(commentReplies()).toEqual(["E3", "E25"]);
  });

  it("double du signe la couleur d'une ligne de diff", async () => {
    const slot = await open([presentation]);

    const line = (text: string) => slot.getByText(text).parentElement!.textContent;
    expect(line("What each one is for:")).toBe("-What each one is for:");
    expect(line("Two lines carry a value this setup fills in:")).toBe("+Two lines carry a value this setup fills in:");
  });

  it("montre quoi faire et quoi regarder pour une vérification manuelle", async () => {
    const slot = await open([checks]);

    expect(openCards(slot)).toEqual(["V1"]);
    expect(contentOf(slot, "V1").textContent).toMatch(/Environnement.*À faire.*À regarder.*Enjeu.*Avis.*ok si.*dès l'envoi/s);
  });

  it("montre un élément illisible en texte brut, et le verdict que l'humain a envoyé", async () => {
    const slot = await open([agent("1", "🔎 **E1** sans **titre**"), human("2", "E1 : renomme-le")]);
    expect(card(slot, "E1").textContent).toContain("demande");

    fireEvent.click(card(slot, "E1"));

    expect(slot.getByText("🔎 **E1** sans **titre**")).toBeTruthy();
    expect(contentOf(slot, "E1").textContent).toContain("Ton verdictrenomme-le");
  });

  it("montre « en suspens » l'élément que l'humain remet à plus tard, replié ou ouvert, et ouvre le suivant", async () => {
    const slot = await open([presentation, human("800", "E1 : en suspens")]);

    expect(openCards(slot)).toEqual(["E22"]);
    expect(card(slot, "E1").textContent).toMatch(/^○.*en suspens$/);

    fireEvent.click(card(slot, "E1"));
    expect(contentOf(slot, "E1").textContent).toMatch(/en suspens$/);
    expect(contentOf(slot, "E1").textContent).not.toContain("Ton verdict");
  });

  it("laisse juger un élément en suspens, même quand il n'y a rien à envoyer", async () => {
    const slot = await open([agent("1", request("E1")), human("2", "E1 : en suspens")]);
    expect(openCards(slot)).toEqual([]);
    expect(slot.queryByRole("button", { name: "Envoyer les verdicts" })).toBeNull();

    fireEvent.click(card(slot, "E1"));
    await gesture(slot, "ok, ne rien demander");

    await slot.findByText("1 verdict");
    expect(sendButton(slot).disabled).toBe(false);
    expect(card(slot, "E1").textContent).toMatch(/ok$/);
    fireEvent.click(card(slot, "E1"));
    expect(contentOf(slot, "E1").textContent).toMatch(/Ton verdictok$/);
  });

  it("envoie les autres verdicts sans attendre celui d'un élément en suspens, dont la liste garde son nom", async () => {
    const slot = await open([agent("1", `${request("E1")}\n\n${proposedOk("E2")}`), human("2", "E1 : en suspens")]);
    fireEvent.click(slot.getByRole("button", { name: "Adopter l'ok" }));

    await slot.findByText("1 verdict");
    expect(listNames(slot)).toEqual(["Demandes proposées", "ok"]);
    fireEvent.click(sendButton(slot));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });

  it("envoie les verdicts des autres vérifications sans attendre celle en suspens, qui se juge encore", async () => {
    const slot = await open([agent("1", `${proposedOk("V1")}\n\n${proposedOk("V2")}`), human("2", "V1 : en suspens")]);
    expect(openCards(slot)).toEqual(["V2"]);
    await gesture(slot, "OK");
    await slot.findByText("1 verdict");
    expect(sendButton(slot).disabled).toBe(false);

    fireEvent.click(card(slot, "V1"));
    await gesture(slot, "OK");
    await slot.findByText("2 verdicts");
    fireEvent.click(sendButton(slot));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });

  it("offre sous l'élément ouvert les gestes qui le jugent, selon ce que l'agent propose", async () => {
    const slot = await open([agent("1", `${request("E1")}\n\n${proposedOk("E2")}\n\n🔎 **E3** illisible\n\n${trivial("E4")}`), checks]);
    const gesturesOn = (key: string) => {
      if (!openCards(slot).includes(key)) fireEvent.click(card(slot, key));
      return gestures(slot);
    };

    expect(gesturesOn("E1")).toEqual(["Demander", "ok, ne rien demander", "Autre demande…", "Détails"]);
    expect(gesturesOn("E2")).toEqual(["OK", "Demander…", "Détails"]);
    expect(gesturesOn("E3")).toEqual(["ok", "Autre demande…"]);
    fireEvent.click(slot.getByRole("button", { name: /^Triviaux/ }));
    expect(gesturesOn("E4")).toEqual([]);
    expect(gesturesOn("V1")).toEqual(["OK", "Échec…", "Banc bloqué…", "Reporter…", "Détails"]);
    fireEvent.click(card(slot, "V1"));
    expect(slot.getByText("Il manque 6 verdicts")).toBeTruthy();
  });

  it("ouvre la demande suivante dès qu'une est jugée, puis rend l'envoi quand il n'en reste plus", async () => {
    const slot = await open([agent("1", `${request("E1")}\n\n${request("E2")}\n\n${proposedOk("E3")}`)]);

    await gesture(slot, "Demander");
    await waitFor(() => expect(openCards(slot)).toEqual(["E2"]));
    await waitFor(() => expect(document.activeElement).toBe(card(slot, "E2")));
    expect(card(slot, "E1").textContent).toMatch(/demande$/);

    await gesture(slot, "ok, ne rien demander");
    await waitFor(() => expect(openCards(slot)).toEqual([]));
    expect(card(slot, "E2").textContent).toMatch(/ok$/);
    expect(slot.getByText("Il manque 1 verdict")).toBeTruthy();
    expect(sendButton(slot).disabled).toBe(true);
  });

  it("garde sous les yeux la demande de l'agent pendant que l'humain écrit la sienne, et la retrouve à la réouverture", async () => {
    const slot = await open([agent("1", request("E1"))]);
    await gesture(slot, "Autre demande…");
    expect(slot.getByText("L'agent proposait").parentElement!.textContent).toContain("« Fais x »");
    expect(document.activeElement).toBe(field(slot));

    fireEvent.change(field(slot), { target: { value: "Fais y\net z" } });
    fireEvent.click(slot.getByRole("button", { name: "Retour" }));
    await gesture(slot, "Autre demande…");
    fireEvent.click(slot.getByRole("button", { name: "Valider" }));

    await slot.findByText("1 verdict");
    fireEvent.click(card(slot, "E1"));
    expect(contentOf(slot, "E1").textContent).toContain("Ton verdictFais y et z");
    await gesture(slot, "Autre demande…");
    expect(field(slot).value).toBe("Fais y\net z");
  });

  it("retrouve le texte pas encore validé quand la revue se referme et se rouvre", async () => {
    const server = serverOf([agent("1", request("E1"))]);
    const slot = await open(server);
    await gesture(slot, "Autre demande…");
    fireEvent.change(field(slot), { target: { value: "Fais y" } });
    cleanup();
    await act(async () => {});

    const again = await open(server);
    await gesture(again, "Autre demande…");
    expect(field(again).value).toBe("Fais y");
    expect(again.getByRole("button", { name: "Valider" })).toBeTruthy();
  });

  it("juge les vérifications l'une après l'autre : OK, échec avec son texte, report sans raison", async () => {
    const check = (key: string) => proposedOk(key).replace("➡️ ok", "➡️ ok si ça marche");
    const slot = await open([agent("1", `${check("V1")}\n\n${check("V2")}\n\n${check("V3")}`)]);
    const validate = () => slot.getByRole("button", { name: "Valider" }) as HTMLButtonElement;

    await gesture(slot, "OK");
    await waitFor(() => expect(openCards(slot)).toEqual(["V2"]));

    await gesture(slot, "Échec…");
    expect(document.activeElement).toBe(field(slot));
    expect(validate().disabled).toBe(true);
    fireEvent.change(field(slot), { target: { value: "Rien ne se passe" } });
    fireEvent.click(validate());
    await waitFor(() => expect(openCards(slot)).toEqual(["V3"]));

    await gesture(slot, "Reporter…");
    expect(field(slot).value).toBe("");
    fireEvent.click(validate());
    await slot.findByText("3 verdicts");
    expect(["V1", "V2", "V3"].map((key) => card(slot, key).textContent!.match(/(ok|échec|reportée)$/)![0])).toEqual(["ok", "échec", "reportée"]);
    fireEvent.click(card(slot, "V3"));
    expect(contentOf(slot, "V3").textContent).toContain("Ton verdictreportée : sans raison donnée");
  });

  it("montre la raison de l'agent quand il propose de reporter, et fait confirmer l'échec qu'il propose", async () => {
    const check = (key: string, verdict: string) => proposedOk(key).replace("➡️ ok", `➡️ ${verdict}`);
    const slot = await open([agent("1", `${check("V1", "reportée : E3 y touche")}\n\n${check("V2", "Le bouton reste gris.")}`)]);
    await gesture(slot, "Reporter…");
    expect(slot.getByText("L'agent proposait").parentElement!.textContent).toContain("E3 y touche");
    fireEvent.click(slot.getByRole("button", { name: "Valider" }));
    await waitFor(() => expect(openCards(slot)).toEqual(["V2"]));

    expect(contentOf(slot, "V2").textContent).toContain("Échec proposéLe bouton reste gris.");
    expect(gestures(slot)).toEqual(["Confirmer l'échec", "OK", "Échec…", "Banc bloqué…", "Reporter…", "Détails"]);
    await gesture(slot, "Confirmer l'échec");
    await slot.findByText("2 verdicts");
    expect(["V1", "V2"].map((key) => card(slot, key).textContent!.match(/(échec|reportée)$/)![0])).toEqual(["reportée", "échec"]);
  });

  it.each(["Échec…", "Reporter…"])("retrouve le texte pas encore validé sous « %s »", async (name) => {
    const server = serverOf([checks]);
    const slot = await open(server);
    await gesture(slot, name);
    fireEvent.change(field(slot), { target: { value: "Pas en" } });
    cleanup();
    await act(async () => {});

    const again = await open(server);
    await gesture(again, name);
    expect(field(again).value).toBe("Pas en");
  });

  it("garde la frappe pas encore enregistrée quand l'agent propose un autre verdict", async () => {
    const messages = [agent("1", request("E1"))];
    const slot = await open(serverOf(messages));
    await gesture(slot, "Autre demande…");
    fireEvent.change(field(slot), { target: { value: "Fais y" } });

    messages.push(agent("2", request("E1").replace("Fais x", "Fais z")));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await waitFor(() => expect(slot.getByText("L'agent proposait").parentElement!.textContent).toContain("« Fais z »"));
    expect(field(slot).value).toBe("Fais y");
  });

  it("adopte d'un geste les ok proposés, sans changer un verdict déjà donné", async () => {
    const slot = await open([agent("1", [request("E1"), proposedOk("E2"), proposedOk("E3"), proposedOk("E4")].join("\n\n"))]);
    fireEvent.click(card(slot, "E3"));
    await gesture(slot, "Demander…");
    fireEvent.change(field(slot), { target: { value: "Renomme-le" } });
    fireEvent.click(slot.getByRole("button", { name: "Valider" }));
    // Le verdict s'enregistre encore : l'adoption l'écraserait.
    expect((slot.getByRole("button", { name: "Adopter les 3 ok" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(await slot.findByRole("button", { name: "Adopter les 2 ok" }));

    await slot.findByText("Il manque 1 verdict");
    expect(["E2", "E3", "E4"].map((key) => card(slot, key).textContent!.match(/(ok|demande)$/)![0])).toEqual(["ok", "demande", "ok"]);
    expect(slot.queryByRole("button", { name: /^Adopter/ })).toBeNull();
  });

  it("n'envoie pas un verdict remplacé tant que la vue n'a pas été relue avec le nouveau", async () => {
    const server = serverOf([agent("1", request("E1"))]);
    let readable = true;
    const getGuidedReview = () => {
      if (!readable) throw new Error("Hors ligne");
      return server.getGuidedReview();
    };
    const slot = await open({ ...server, getGuidedReview });
    await gesture(slot, "Demander");
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false));
    fireEvent.click(card(slot, "E1"));

    readable = false;
    await gesture(slot, "ok, ne rien demander");
    await waitFor(() => expect(server.getGuidedReview().sending.message).toBe("E1 : ok"));
    expect(sendButton(slot).disabled).toBe(true);

    readable = true;
    await waitFor(() => expect(sendButton(slot).disabled).toBe(false), { timeout: 4000 });
    expect(card(slot, "E1").textContent).toMatch(/ok$/);
  });

  it("envoie tous les verdicts en un message, et dit d'abord combien de triviaux il accepte", async () => {
    const slot = await open([agent("1", `${trivial("E1")}\n${trivial("E2")}\n\n${request("E3")}\n\n${proposedOk("E4")}`)], { text: "mon brouillon" });
    await gesture(slot, "Demander");
    fireEvent.click(await slot.findByRole("button", { name: "Adopter l'ok" }));
    await slot.findByText("2 verdicts, 2 triviaux acceptés");
    expect(listNames(slot)).toEqual(["Demandes", "ok"]);

    fireEvent.click(sendButton(slot));

    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.inspection.composer.text).toBe("mon brouillon");
    const closed = device === "phone" ? [{ method: "close" }] : [];
    await waitFor(() => expect(slot.inspection.experimental_panelCalls).toMatchObject(closed));
  });

  it("annonce un envoi refusé, garde les verdicts, que l'humain peut changer, et le panneau ouvert, puis réessaie", async () => {
    const composer: NonNullable<ComposerOptions> = { text: "mon brouillon", submittingBlockedReason: "Hors ligne" };
    const slot = await open([agent("1", request("E1"))], composer);
    await gesture(slot, "Demander");
    await slot.findByText("1 verdict");

    fireEvent.click(sendButton(slot));
    expect((await slot.findByRole("alert")).textContent).toBe("L'envoi a échoué. Les verdicts sont gardés.");
    expect(slot.inspection.composer.text).toBe("mon brouillon");
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    fireEvent.click(card(slot, "E1"));
    await gesture(slot, "ok, ne rien demander");
    delete composer.submittingBlockedReason;
    fireEvent.click(await slot.findByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });

  it("demande des détails d'un geste, garde le verdict, le texte et le panneau, puis montre la réponse sous l'élément", async () => {
    const messages = [agent("1", `${request("E1")}\n\n${request("E2")}`)];
    const slot = await open(serverOf(messages, { agentWorking: true }), { text: "mon brouillon" });
    await gesture(slot, "Demander");
    await waitFor(() => expect(openCards(slot)).toEqual(["E2"]));
    await gesture(slot, "Autre demande…");
    fireEvent.change(field(slot), { target: { value: "Fais y" } });
    fireEvent.click(slot.getByRole("button", { name: "Retour" }));

    await gesture(slot, "Détails");
    // Le message attend que l'agent ait fini : le geste ne part pas deux fois, et l'élément se juge toujours.
    expect(((await slot.findByRole("button", { name: "Envoi en cours…" })) as HTMLButtonElement).disabled).toBe(true);
    expect(gestures(slot)).toEqual(["Demander", "ok, ne rien demander", "Autre demande…", "Envoi en cours…"]);
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.inspection.composer.text).toBe("mon brouillon");
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    messages.push(human("2", "Sur E2, pas encore un verdict : donne-moi plus de détails."), agent("3", "Parce que x."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    expect((await slot.findByText("Réponse de l'agent")).parentElement!.textContent).toContain("Parce que x.");
    expect(contentOf(slot, "E2").textContent).toContain("Parce que x.");
    expect(gestures(slot)).toContain("Détails");
    expect(card(slot, "E1").textContent).toMatch(/demande$/);
    await gesture(slot, "Autre demande…");
    expect(field(slot).value).toBe("Fais y");
  });

  it("annonce une question qui n'est pas partie, et la réessaie", async () => {
    const composer: NonNullable<ComposerOptions> = { text: "", submittingBlockedReason: "Hors ligne" };
    const slot = await open([agent("1", request("E1"))], composer);
    await gesture(slot, "Détails");
    expect((await slot.findByRole("alert")).textContent).toBe("Le message n'est pas parti.");

    delete composer.submittingBlockedReason;
    await gesture(slot, "Réessayer");
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.queryByRole("alert")).toBeNull();
  });

  it("signale un banc bloqué, sans précision ou avec celle qu'un envoi refusé a gardée", async () => {
    const composer: NonNullable<ComposerOptions> = { text: "", submittingBlockedReason: "Hors ligne" };
    const slot = await open([checks], composer);
    const blocker = () => slot.getByRole("textbox", { name: "Ce qui bloque V1" }) as HTMLTextAreaElement;
    await gesture(slot, "Banc bloqué…");
    expect(document.activeElement).toBe(blocker());
    fireEvent.change(blocker(), { target: { value: "Pas de réseau" } });
    await gesture(slot, "Valider");
    expect((await slot.findByRole("alert")).textContent).toBe("Le message n'est pas parti.");
    expect(blocker().value).toBe("Pas de réseau");

    delete composer.submittingBlockedReason;
    fireEvent.change(blocker(), { target: { value: "" } });
    await gesture(slot, "Valider");

    await waitFor(() => expect(gestures(slot)).toContain("Détails"));
    expect(slot.inspection.composer.submits).toHaveLength(1);
    expect(openCards(slot)).toEqual(["V1"]);
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  it("ne ferme pas le texte d'un échec commencé pendant que le signalement part", async () => {
    // Un composer encore bloqué retient l'envoi quelques images.
    const frames: FrameRequestCallback[] = [];
    const requestFrame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    const composer: NonNullable<ComposerOptions> = { text: "", submittingBlockedReason: "Pas encore rendu" };
    const slot = await open([checks], composer);
    await gesture(slot, "Banc bloqué…");
    await gesture(slot, "Valider");
    await gesture(slot, "Retour");
    await gesture(slot, "Échec…");
    delete composer.submittingBlockedReason;
    requestFrame.mockRestore();
    await act(async () => frames.forEach((callback) => callback(0)));

    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    await act(async () => {});
    expect(field(slot).getAttribute("aria-label")).toBe("Ce que tu as vu sur V1");
  });

  it("rouvre un trivial, et n'envoie plus rien tant que l'agent ne l'a pas présenté en entier", async () => {
    const messages = [agent("1", `${trivial("E1")}\n${trivial("E2")}\n\n${proposedOk("E3")}`)];
    const slot = await open(serverOf(messages, { agentWorking: true }));
    await gesture(slot, "Adopter l'ok");
    await slot.findByText("1 verdict, 2 triviaux acceptés");
    fireEvent.click(slot.getByRole("button", { name: /^Triviaux/ }));
    fireEvent.click(card(slot, "E2"));
    expect(contentOf(slot, "E2").textContent).toContain("Raisonrien.");

    await gesture(slot, "Rouvrir");
    // Avant même que le message arrive : les verdicts accepteraient sinon le trivial.
    await slot.findByText("1 trivial rouvert, pas encore présenté");
    expect(sendButton(slot).disabled).toBe(true);
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    messages.push(human("2", "Je rouvre E2"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await waitFor(() => expect(contentOf(slot, "E2").querySelectorAll("button")).toHaveLength(1));
    expect(sendButton(slot).disabled).toBe(true);
    expect(slot.getByRole("heading", { name: /^Triviaux/ }).textContent).toContain("2 · 1 accepté à l'envoi");
    fireEvent.click(card(slot, "E2"));
    expect(card(slot, "E2").textContent).toMatch(/rouvert$/);

    messages.push(agent("3", proposedOk("E2")));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    fireEvent.click(await slot.findByRole("button", { name: "Adopter l'ok" }));
    await slot.findByText("2 verdicts, 1 trivial accepté");
    expect(sendButton(slot).disabled).toBe(false);
  });

  it("n'ouvre pas l'élément qui arrive", async () => {
    const messages = [presentation];
    const slot = await open(messages);
    fireEvent.click(card(slot, "E1"));

    messages.push(checks);
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await waitFor(() => expect(card(slot, "V1")).toBeTruthy());
    expect(openCards(slot)).toEqual([]);
  });
});

describe("envoi en cours", () => {
  const viewChanged = (slot: Slot) => slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

  it("ne laisse changer aucun verdict, et finit quand le message arrive", async () => {
    const messages = [agent("1", `${request("E1")}\n\n${proposedOk("E2")}`)];
    const activity: Activity = { agentWorking: true };
    const slot = await renderUnfolded(serverOf(messages, activity));
    await gesture(slot, "Demander");
    await gesture(slot, "Adopter l'ok");
    await slot.findByText("2 verdicts");
    fireEvent.click(sendButton(slot));
    await slot.findByRole("button", { name: "Envoi en cours…" });

    messages.push(agent("2", proposedOk("E3")));
    await viewChanged(slot);
    await waitFor(() => expect(card(slot, "E3")).toBeTruthy());
    fireEvent.click(card(slot, "E1"));
    expect(openCards(slot)).toEqual(["E1"]);
    expect(gestures(slot)).toEqual([]);
    expect(slot.queryByRole("button", { name: /^Adopter/ })).toBeNull();
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));
    expect(slot.getByText("Envoi en cours…")).toBeTruthy();

    messages.push(human("3", "E1 : oui\nE2 : oui"));
    await viewChanged(slot);
    await slot.findByText("Revue · 2 verdicts sur 3");
  });

  it("dure quand un autre message de verdicts arrive avant lui, ou que la page se recharge, et finit s'il quitte la file", async () => {
    const messages = [agent("1", `${proposedOk("E1")}\n\n${proposedOk("E2")}`), human("2", "E1 : ok")];
    const activity: Activity = { queuedMessages: ["E2 : oui"] };
    const server = serverOf(messages, activity);
    Object.assign(server.metadata, unsentVerdictsPatch([{ key: "E2", messageId: "1", verdict: { kind: "adopted" } }]).set);
    const slot = await renderUnfolded(server);
    expect(((await slot.findByRole("button", { name: "Envoi en cours…" })) as HTMLButtonElement).disabled).toBe(true);

    vi.useFakeTimers();
    activity.queuedMessages = [];
    await viewChanged(slot);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    vi.useRealTimers();
    expect(sendButton(slot).disabled).toBe(false);
  });

  it("ne se mêle pas à celui de la série, dans le même thread : chacun part et échoue pour lui", async () => {
    // Le même message pose la question et présente l'élément : leurs identifiants d'envoi restent distincts.
    const server = serverOf([agent("1", `❓ **Q1** - **Nom** : lequel ?\n➡️ Oui.\n\n---\n\n${proposedOk("E1")}`)], { agentWorking: true });
    Object.assign(server.metadata, unsentAnswerPatch("1", 1, { kind: "yes" }).set, unsentVerdictsPatch([{ key: "E1", messageId: "1", verdict: { kind: "adopted" } }]).set);
    const series = render(grillingLine, server);
    fireEvent.click(await series.findByRole("button", { name: "Répondre" }));
    const review = renderLine(server, { submittingBlockedReason: "Hors ligne" });
    const inReview = within(review.container);
    const inSeries = within(series.container);
    fireEvent.click(await inReview.findByRole("button", { name: "Reprendre" }));

    fireEvent.click(await inSeries.findByRole("button", { name: "Envoyer la série" }));
    fireEvent.click(await inReview.findByRole("button", { name: "Envoyer les verdicts" }));

    await inReview.findByRole("alert");
    expect(inSeries.queryByRole("alert")).toBeNull();
    expect(inSeries.getByRole("button", { name: "Envoi en cours…" })).toBeTruthy();
    expect(series.inspection.composer.submits).toHaveLength(1);
    expect(review.inspection.composer.submits).toEqual([]);
  });
});

describe.each([
  ["bannière", renderLine, "desktop"],
  ["onglet Revue", renderTab, "phone"],
] as const)("soumission, dans %s", (_, renderSubmission, device) => {
  const realSubmission = agent("776", fixture("guided-review/fixtures/review-thr_qntpmg6yb9-05.assistant.txt"));
  const open = async (source: ThreadMessage[] | Server, composer?: ComposerOptions) => {
    setWidth(device);
    const slot = renderSubmission(source, composer);
    if (device === "desktop") fireEvent.click(await slot.findByRole("button", { name: "Relire" }));
    await slot.findByRole("list", { name: "Soumission" });
    return slot;
  };
  const eventOf = (slot: Slot, layer: number) => slot.getByRole("combobox", { name: `Événement de #${layer}` }) as HTMLSelectElement;
  const chosen = (slot: Slot) => slot.getAllByRole("combobox").map((select) => (select as HTMLSelectElement).value);
  const postButton = (slot: Slot) => slot.getByRole("button", { name: device === "phone" ? "Poster les 8" : "Poster les 8 reviews" }) as HTMLButtonElement;

  it("montre la review de chaque couche : son bilan, son message et l'événement proposé", async () => {
    const slot = await open([presentation, realSubmission]);

    expect(within(slot.getByRole("list", { name: "Soumission" })).getAllByRole("listitem").map((review) => /^#\d+ ([^R]*)/.exec(review.textContent!)![1])).toEqual([
      expect.stringMatching(/^1 demande · 1 résolu/),
      expect.stringMatching(/^3 résolus/),
      expect.stringMatching(/^aucun élément/),
      expect.stringMatching(/^5 résolus/),
      expect.stringMatching(/^4 résolus/),
      expect.stringMatching(/^2 résolus · 1 case cochée/),
      expect.stringMatching(/^2 demandes · 4 résolus/),
      expect.stringMatching(/^1 refusé · 1 résolu/),
    ]);
    expect(slot.getByText("Relu : aucun point d'attention, rien à demander.")).toBeTruthy();
    expect(chosen(slot)).toEqual(["requestChanges", "comment", "comment", "comment", "comment", "comment", "requestChanges", "requestChanges"]);
    expect(slot.getByText("Rien n'est encore posté")).toBeTruthy();
  });

  it("n'offre pas d'approuver une couche qui porte une demande", async () => {
    const slot = await open([presentation, realSubmission]);
    const canApprove = (layer: number) => !(within(eventOf(slot, layer)).getByRole("option", { name: "Approuver" }) as HTMLOptionElement).disabled;

    expect([222, 223, 229, 230].map(canApprove)).toEqual([false, true, false, false]);
  });

  it("retrouve l'événement choisi après un rechargement, et approuve d'un geste les autres couches sans demande", async () => {
    const server = serverOf([presentation, realSubmission]);
    const slot = await open(server);
    fireEvent.change(eventOf(slot, 223), { target: { value: "approve" } });
    await waitFor(() => expect(eventOf(slot, 223).value).toBe("approve"));
    cleanup();

    const again = await open(server);
    expect(eventOf(again, 223).value).toBe("approve");
    fireEvent.click(again.getByRole("button", { name: device === "phone" ? "Approuver les 4" : "Approuver les 4 couches sans demande" }));

    await waitFor(() =>
      expect(chosen(again)).toEqual(["requestChanges", "approve", "approve", "approve", "approve", "approve", "requestChanges", "requestChanges"]),
    );
    expect(again.queryByRole("button", { name: /^Approuver/ })).toBeNull();
  });

  it("fait tout poster d'un message, garde le brouillon et laisse le panneau ouvert", async () => {
    const messages = [presentation, realSubmission];
    const activity: Activity = { agentWorking: true };
    const slot = await open(serverOf(messages, activity), { text: "mon brouillon" });

    fireEvent.click(postButton(slot));

    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(slot.inspection.composer.text).toBe("mon brouillon");
    expect(slot.getAllByText("en cours")).toHaveLength(8);
    expect(slot.queryAllByRole("combobox")).toEqual([]);
    expect(slot.queryByRole("button", { name: /^Approuver/ })).toBeNull();
    expect((slot.getByRole("button", { name: "Envoi en cours…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(slot.inspection.experimental_panelCalls).toEqual([]);

    messages.push(human("800", "Poste les reviews : #222 Demander des changements · #223 Commenter"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await waitFor(() => expect(slot.queryByRole("button", { name: "Envoi en cours…" })).toBeNull());
    expect(slot.getAllByText("en cours")).toHaveLength(8);
    expect(slot.getAllByText("Envoi des reviews en cours…").length).toBeGreaterThan(0);
    expect(slot.queryByRole("button", { name: /^Poster/ })).toBeNull();
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  const reviewOf = (layer: number, event: "comment" | "requestChanges" | "approve" | "dismissed") =>
    ({ layer, author: "moi", postedAt: 1, url: `https://github.com/r/${layer}`, event }) as const;
  /** La soumission une fois l'agent arrêté, après cette lecture de GitHub. */
  async function openAfterPosting(reading: Parameters<Server["readReviews"]>[0]) {
    const messages = [presentation, realSubmission, human("800", "approuve")];
    const server = serverOf(messages);
    server.readReviews(reading);
    setWidth(device);
    const slot = renderSubmission(server);
    if (device === "desktop") fireEvent.click(await slot.findByRole("button", { name: "Voir" }));
    await slot.findByRole("list", { name: "Soumission" });
    return slot;
  }

  it("montre le lien des reviews postées après un arrêt, et ne fait poster que celles qui restent", async () => {
    const reviews = [reviewOf(222, "requestChanges"), reviewOf(223, "comment"), reviewOf(225, "approve"), reviewOf(226, "dismissed"), reviewOf(227, "comment"), reviewOf(228, "comment")];
    const slot = await openAfterPosting({ kind: "read", account: "moi", reviews, notFoundLayers: [] });

    expect(slot.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["changements demandés ↗", "https://github.com/r/222"],
      ["commentée ↗", "https://github.com/r/223"],
      ["approuvée ↗", "https://github.com/r/225"],
      ["postée ↗", "https://github.com/r/226"],
      ["commentée ↗", "https://github.com/r/227"],
      ["commentée ↗", "https://github.com/r/228"],
    ]);
    expect(slot.getAllByText("pas encore postée")).toHaveLength(2);
    expect(slot.getAllByText("6 postées sur 8").length).toBeGreaterThan(0);

    fireEvent.click(slot.getByRole("button", { name: device === "phone" ? "Poster les 2" : "Poster les 2 reviews" }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });

  it("dit que GitHub ne se lit pas, sans rien annoncer à poster, et renvoie au fil", async () => {
    const slot = await openAfterPosting({ kind: "failed", failure: "ghMissing" });

    expect(slot.getByRole("alert").textContent).toBe("GitHub ne se lit pas : gh n'est pas installé sur la machine du thread. Regarde dans le fil ce qui est posté.");
    expect(slot.getAllByText("état inconnu")).toHaveLength(8);
    expect(slot.queryByText("Rien n'est encore posté")).toBeNull();
    expect(slot.queryByRole("button", { name: /^Poster/ })).toBeNull();
    if (device === "desktop") return;
    fireEvent.click(slot.getByRole("button", { name: "Voir le fil" }));
    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "close" }]);
  });

  it("ne fait rien poster pendant que l'agent répond, même quand il a déjà montré de nouveau une couche", async () => {
    setWidth(device);
    const shown = (layer: number) => agent(`9${layer}`, `📤 **#${layer}** - **Commenter**\n\n**Message** : Relu.`);
    const messages = [presentation, shown(5), shown(6), human("960", "Reformule le message de #5"), { ...shown(5), id: "970" }];
    const slot = renderSubmission(serverOf(messages, { agentWorking: true }));
    if (device === "desktop") {
      await slot.findByText("L'agent répond…");
      fireEvent.click(slot.getByRole("button", { name: "Voir" }));
    }
    await slot.findByRole("list", { name: "Soumission" });

    expect(slot.getAllByText("L'agent répond…").length).toBeGreaterThan(0);
    expect(slot.queryByText("Rien n'est encore posté")).toBeNull();
    expect(slot.queryByRole("button", { name: /^Poster/ })).toBeNull();
  });

  it("dit ce qui reste à poster et ce qui ne se lit pas quand une seule pull request est introuvable", async () => {
    const slot = await openAfterPosting({ kind: "read", account: "moi", reviews: [reviewOf(223, "comment")], notFoundLayers: [222] });

    expect(slot.getByRole("alert").textContent).toBe("Une pull request est introuvable sur GitHub. Regarde dans le fil ce qui est posté.");
    expect((slot.getByRole("button", { name: /^Poster les 6/ }) as HTMLButtonElement).disabled).toBe(false);
    if (device === "desktop") expect(slot.getByText("6 reviews à poster · 1 postée · 1 d'état inconnu")).toBeTruthy();
  });

  it("ne fait pas poster sous l'événement remplacé tant que la vue n'a pas été relue avec le nouveau", async () => {
    const server = serverOf([presentation, realSubmission]);
    let readable = true;
    const getGuidedReview = () => {
      if (!readable) throw new Error("Hors ligne");
      return server.getGuidedReview();
    };
    const slot = await open({ ...server, getGuidedReview });

    readable = false;
    fireEvent.change(eventOf(slot, 223), { target: { value: "approve" } });
    await waitFor(() => expect(server.getGuidedReview().submission!.sending.message).toContain("#223 Approuver"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(postButton(slot).disabled).toBe(true);

    readable = true;
    await waitFor(() => expect(postButton(slot).disabled).toBe(false), { timeout: 4000 });
    expect(eventOf(slot, 223).value).toBe("approve");
  });

  it("annonce un envoi refusé, garde les événements choisis, puis réessaie", async () => {
    const composer: NonNullable<ComposerOptions> = { submittingBlockedReason: "Hors ligne" };
    const slot = await open([presentation, realSubmission], composer);
    fireEvent.change(eventOf(slot, 223), { target: { value: "approve" } });
    await waitFor(() => expect(postButton(slot).disabled).toBe(false));
    fireEvent.click(postButton(slot));

    expect((await slot.findByRole("alert")).textContent).toBe("L'envoi a échoué. Les événements choisis sont gardés.");
    expect(eventOf(slot, 223).value).toBe("approve");

    delete composer.submittingBlockedReason;
    fireEvent.click(slot.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  });
});

describe("ligne de la revue, une fois la soumission montrée", () => {
  it("dit combien de reviews sont postées, disparaît au message suivant de l'humain, et revient avec un nouvel élément", async () => {
    const messages = [presentation, submission, human("910", "approuve")];
    const server = serverOf(messages);
    server.readReviews({ kind: "read", account: "moi", reviews: [{ layer: 222, author: "moi", postedAt: 1, url: "u", event: "comment" }], notFoundLayers: [] });
    const slot = renderLine(server);
    await slot.findByText("1 review postée");
    expect(slot.getByRole("button", { name: "Voir" })).toBeTruthy();

    messages.push(human("920", "Merci"));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await waitFor(() => expect(slot.queryByRole("button")).toBeNull());

    messages.push(agent("930", proposedOk("E99")));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Revue · 0 verdict sur 1");
  });

  it("ne dit plus que l'envoi a échoué une fois toutes les reviews postées après un « approuve » écrit dans le composer, même quand l'agent montre une couche de nouveau", async () => {
    const messages = [presentation, submission];
    const server = serverOf(messages);
    const slot = renderLine(server, { submittingBlockedReason: "Hors ligne" });
    fireEvent.click(await slot.findByRole("button", { name: "Relire" }));
    fireEvent.click(slot.getByRole("button", { name: "Poster la review" }));
    await slot.findByRole("alert");
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));
    expect(slot.getByRole("alert").textContent).toBe("L'envoi a échoué");

    messages.push(human("910", "approuve"));
    server.readReviews({ kind: "read", account: "moi", reviews: [{ layer: 222, author: "moi", postedAt: 1, url: "u", event: "comment" }], notFoundLayers: [] });
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await slot.findByText("1 review postée");
    expect(slot.queryByRole("alert")).toBeNull();

    messages.push(human("920", "Reprends le message de #222"), { ...submission, id: "930" });
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Soumission à poster · 1 review");
    expect(slot.queryByRole("alert")).toBeNull();
  });

  it("dit que l'état des reviews est inconnu quand GitHub ne se lit pas", async () => {
    const server = serverOf([presentation, submission, human("910", "approuve")]);
    server.readReviews({ kind: "failed", failure: "noAnswer" });

    await renderLine(server).findByText("Reviews postées : état inconnu");
  });

  it("dit combien de reviews sont à poster, puis que l'envoi est en cours", async () => {
    const activity: Activity = {};
    const slot = renderLine(serverOf([presentation, submission], activity));
    fireEvent.click(await slot.findByRole("button", { name: "Relire" }));
    expect(slot.getByText("Soumission · 1 review, sous ton nom")).toBeTruthy();
    expect(slot.getByRole("button", { name: "Poster la review" })).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    activity.queuedMessages = ["Poste les reviews : #222 Commenter"];
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });

    await slot.findByText("Envoi des reviews en cours…");
    expect(slot.getByRole("button", { name: "Voir" })).toBeTruthy();
  });

  it("dit que l'envoi a échoué jusqu'à ce que l'agent montre une couche de nouveau", async () => {
    const messages = [presentation, submission];
    const slot = renderLine(messages, { submittingBlockedReason: "Hors ligne" });
    fireEvent.click(await slot.findByRole("button", { name: "Relire" }));
    fireEvent.click(slot.getByRole("button", { name: "Poster la review" }));
    await slot.findByRole("alert");
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    messages.push(agent("910", "Je reprends le message de #222."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    expect(slot.getByRole("alert").textContent).toBe("L'envoi a échoué");

    messages.push({ ...submission, id: "920" });
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    await slot.findByText("Soumission à poster · 1 review");
    expect(slot.queryByRole("alert")).toBeNull();
  });

  it("dit encore que l'envoi est en cours quand l'agent montre une couche de nouveau pendant que le message est en file", async () => {
    const messages = [presentation, submission];
    const activity: Activity = { agentWorking: true };
    const slot = renderLine(serverOf(messages, activity));
    fireEvent.click(await slot.findByRole("button", { name: "Relire" }));
    fireEvent.click(slot.getByRole("button", { name: "Poster la review" }));
    await slot.findByRole("button", { name: "Envoi en cours…" });
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));

    activity.queuedMessages = ["Poste les reviews : #222 Commenter"];
    messages.push(agent("910", "📤 **#223** - **Commenter**\n\n**Message** : Relu."));
    await slot.behavior.emitRealtime(VIEW_CHANGED, { threadId });
    fireEvent.click(slot.getByRole("button", { name: "Voir" }));
    await waitFor(() => expect(slot.getAllByText("en cours")).toHaveLength(2));
    fireEvent.click(slot.getByRole("button", { name: "Réduire" }));
    expect(slot.getByText("Envoi des reviews en cours…")).toBeTruthy();
  });

  it("mène à l'onglet Revue quand le panneau couvre le thread", async () => {
    setWidth("phone");
    const slot = renderLine([presentation, submission]);
    fireEvent.click(await slot.findByRole("button", { name: "Relire" }));

    expect(slot.inspection.experimental_panelCalls).toMatchObject([{ method: "openTab", options: { tab: { id: "guided-review" } } }]);
  });
});

describe("existence des onglets", () => {
  /** Quels onglets existent dans un thread de ces messages. */
  const visibleTabs = async (messages: ThreadMessage[]) => {
    const Probe = () => <output>{tabs.filter(({ useVisible }) => useVisible({ threadId })).map(({ id }) => id).join(" ")}</output>;
    const slot = render({ component: Probe }, messages);
    await act(async () => {});
    return { tabs: () => slot.getByRole("status").textContent, slot };
  };

  it("ne montre l'onglet Revue que quand le panneau couvre le thread, à partir du premier élément", async () => {
    const probe = await visibleTabs([presentation, submission]);
    expect(probe.tabs()).toBe("");
    expect(probe.slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["getView"]);

    setWidth("phone");
    await waitFor(() => expect(probe.tabs()).toBe("guided-review"));
    cleanup();

    expect((await visibleTabs([agent("1", "Bonjour.")])).tabs()).toBe("");
  });

  it("montre les deux onglets dans un thread qui a un grilling et une revue", async () => {
    setWidth("phone");
    const probe = await visibleTabs([agent("1", "❓ **Q1** - **Nom** : lequel ?\n➡️ Oui."), presentation]);

    await waitFor(() => expect(probe.tabs()).toBe("grilling guided-review"));
  });
});
