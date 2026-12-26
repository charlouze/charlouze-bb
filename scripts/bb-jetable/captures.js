// Montre la série ouverte sur desktop, sur mobile, puis sur mobile en thème sombre.
const page = await browser.getPage("main");
const attends = (ms) => new Promise((fini) => setTimeout(fini, ms));
const ouvre = async (taille) => {
  await page.setViewport(taille);
  await page.goto(adresse);
  await attends(3000);
  const trouve = await page.evaluate(() => {
    const bouton = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Répondre");
    bouton?.click();
    return bouton !== undefined;
  });
  console.log(`${taille.width} × ${taille.height} : ${trouve ? "série ouverte" : "bouton « Répondre » introuvable"}`);
  await attends(1200);
};

await ouvre({ width: 1440, height: 900 });
await page.shot({ type: "jpeg", maxEdge: 1440, quality: 75 });
await ouvre({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.shot({ type: "jpeg", maxEdge: 844, quality: 75 });
await page.evaluate(() => document.documentElement.classList.add("dark"));
await attends(500);
await page.shot({ type: "jpeg", maxEdge: 844, quality: 75 });
