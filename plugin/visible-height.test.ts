import { describe, expect, it } from "vitest";
import { visibleHeightAbove } from "./visible-height";

describe("visibleHeightAbove", () => {
  it("compte du haut du viewport visuel jusqu'au bas de l'élément, en paysage sans clavier", () => {
    expect(visibleHeightAbove(275, { offsetTop: 0, height: 375 })).toBe(275);
  });

  it("suit le viewport visuel quand le clavier l'a réduit et décalé dans la page", () => {
    expect(visibleHeightAbove(650, { offsetTop: 300, height: 400 })).toBe(350);
  });

  it("s'arrête au bas visible quand le bas de l'élément est sous le clavier", () => {
    expect(visibleHeightAbove(700, { offsetTop: 0, height: 400 })).toBe(400);
  });

  it("vaut zéro quand l'élément est entièrement au-dessus de ce qui est visible", () => {
    expect(visibleHeightAbove(100, { offsetTop: 300, height: 400 })).toBe(0);
  });
});
