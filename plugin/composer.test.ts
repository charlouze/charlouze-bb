import type { ComposerDraftReplacement, ComposerDraftSnapshot } from "@get-bb/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendText } from "./composer";

/**
 * Un composer comme celui de bb : `replace` change le brouillon tout de suite, mais l'état qui autorise l'envoi
 * n'est recalculé qu'au rendu suivant, à la prochaine image. Installe `requestAnimationFrame` pour ces images.
 */
function fakeComposer(initial: ComposerDraftSnapshot, { failSend = false, renders = true } = {}) {
  let draft = initial;
  let rendered = initial;
  const sent: ComposerDraftSnapshot[] = [];
  const composer = {
    get draft() {
      return draft;
    },
    replace(next: ComposerDraftReplacement) {
      draft = { ...next, attachments: next.attachments ?? draft.attachments };
    },
    get isSubmittingBlocked() {
      return rendered.text.trim() === "";
    },
    async submit() {
      if (composer.isSubmittingBlocked) throw new Error("Type a message first.");
      if (failSend) throw new Error("Network error");
      sent.push(draft);
      draft = { text: "", mentions: [], attachments: [] };
    },
  };
  // Chaque image rend le brouillon du moment.
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    if (renders) rendered = draft;
    callback();
  });
  return { composer, sent };
}

const empty: ComposerDraftSnapshot = { text: "", mentions: [], attachments: [] };
const humanDraft: ComposerDraftSnapshot = {
  text: "Une idée pour @plan",
  mentions: [{ from: 14, to: 19, label: "plan", kind: "path", path: "plan.md", source: "workspace", entryKind: "file" }],
  attachments: [{ type: "localImage", path: "/tmp/capture.png", name: "capture.png" }],
};

describe("envoyer un message par le composer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("envoie dès le premier appel depuis un composer vide, sans attendre que bb ait rendu le texte", async () => {
    const { composer, sent } = fakeComposer(empty);

    await sendText(composer, "Q1 : oui");

    expect(sent.map((d) => d.text)).toEqual(["Q1 : oui"]);
  });

  it("envoie le texte seul, puis remet le brouillon de l'humain, mentions et pièces jointes comprises", async () => {
    const { composer, sent } = fakeComposer(humanDraft);

    await sendText(composer, "Q1 : oui");

    expect(sent).toEqual([{ text: "Q1 : oui", mentions: [], attachments: [] }]);
    expect(composer.draft).toEqual(humanDraft);
  });

  it("remet le brouillon de l'humain quand l'envoi échoue", async () => {
    const { composer } = fakeComposer(humanDraft, { failSend: true });

    await expect(sendText(composer, "Q1 : oui")).rejects.toThrow("Network error");
    expect(composer.draft).toEqual(humanDraft);
  });

  it("finit par rejeter, brouillon de l'humain remis, quand bb ne rend jamais le nouveau texte", async () => {
    const { composer, sent } = fakeComposer(empty, { renders: false });

    await expect(sendText(composer, "Q1 : oui")).rejects.toThrow("Type a message first.");
    expect(sent).toEqual([]);
    expect(composer.draft).toEqual(empty);
  });

  it("envoie deux messages demandés ensemble l'un après l'autre, puis remet le brouillon de l'humain", async () => {
    const { composer, sent } = fakeComposer(humanDraft);

    await Promise.all([sendText(composer, "Q1 : oui"), sendText(composer, "E1 : oui")]);

    expect(sent.map(({ text }) => text)).toEqual(["Q1 : oui", "E1 : oui"]);
    expect(composer.draft).toEqual(humanDraft);
  });

  it("envoie le second message même quand le premier échoue", async () => {
    const { composer, sent } = fakeComposer(humanDraft);
    const submit = composer.submit;
    composer.submit = async () => {
      composer.submit = submit;
      throw new Error("Network error");
    };

    const [first, second] = await Promise.allSettled([sendText(composer, "Q1 : oui"), sendText(composer, "E1 : oui")]);

    expect([first.status, second.status]).toEqual(["rejected", "fulfilled"]);
    expect(sent.map(({ text }) => text)).toEqual(["E1 : oui"]);
    expect(composer.draft).toEqual(humanDraft);
  });
});
