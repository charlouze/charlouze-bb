import { describe, expect, it } from "vitest";
import { grillingTab } from "./question-tab";

describe("cible de l'onglet Grilling", () => {
  const { validate } = grillingTab.experimental_target;

  it("accepte une question : sa série et son numéro", () => {
    expect(validate({ seriesId: "816", number: 17 })).toBe(true);
  });

  it.each([
    ["rien", null],
    ["un tableau", ["816", 17]],
    ["sans série", { number: 17 }],
    ["un numéro qui n'est pas entier", { seriesId: "816", number: 1.5 }],
    ["un numéro en texte", { seriesId: "816", number: "17" }],
  ])("refuse %s", (_, value) => {
    expect(validate(value)).toBe(false);
  });
});
