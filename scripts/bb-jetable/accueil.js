// Passe l'accueil d'un bb neuf, sans importer aucun projet de la machine.
const page = await browser.getPage("main");
const attends = (ms) => new Promise((fini) => setTimeout(fini, ms));
const clique = (motif) =>
  page.evaluate((motif) => {
    const boutons = [...document.querySelectorAll("button")];
    const bouton = boutons.filter((b) => !b.disabled && new RegExp(motif, "i").test(b.innerText.trim())).pop();
    bouton?.click();
    return bouton?.innerText ?? null;
  }, motif);
const decoche = () =>
  page.evaluate(() => {
    const coche = document.querySelector("[role=checkbox][aria-checked=true], input[type=checkbox]:checked");
    coche?.click();
    return coche !== null;
  });

await page.setViewport({ width: 1440, height: 900 });
await page.goto(adresse);
await attends(3000);
for (let etape = 0; etape < 6; etape++) {
  for (let i = 0; i < 30 && (await decoche()); i++) await attends(250);
  // « Import n projects » ne correspond pas : on ne le clique jamais.
  if ((await clique("^(continue|start using bb)")) === null) break;
  await attends(1500);
}
console.log(await page.evaluate(() => document.body.innerText.slice(0, 300)));
