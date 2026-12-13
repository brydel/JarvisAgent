import { expect, test, type Page } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

const onglet = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Sections", exact: true }).getByRole("button", { name, exact: true });

async function ouvrirDemo(page: Page) {
  const appels: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.startsWith("/api/")) appels.push(chemin);
  });
  await page.goto("/v2/?demo=1&vue=board");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  return appels;
}

async function verifierLargeur(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  for (const zone of [page.locator("html"), page.locator(".product-nav")]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

test("la recherche au clavier suit le Board et reste propre à chaque projet", async ({ page }) => {
  const appels = await ouvrirDemo(page);
  const origine = await page.evaluate(() => performance.timeOrigin);
  const champ = page.getByRole("searchbox", { name: "Rechercher dans le Board" });
  await page.keyboard.press("/");
  await expect(champ).toBeFocused();
  await champ.fill("cadrage");
  await expect(page).toHaveURL(u => u.searchParams.get("q") === "cadrage");
  await onglet(page, "Missions").click();
  await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
  await onglet(page, "Board").click();
  await expect(champ).toHaveValue("cadrage");
  await expect(page).toHaveURL(u => u.searchParams.get("q") === "cadrage");

  await page.getByRole("button", { name: /^Board : .+\. Changer de projet/ }).click();
  await page.getByRole("menuitemradio", { name: /Campagne de lancement/ }).click();
  await expect(page).toHaveURL(u => u.searchParams.get("espace") === "Campagne de lancement" && !u.searchParams.has("q"));
  await expect(champ).toHaveValue("");
  await expect(page.locator('.react-flow__node[data-id="BO-demo-campagne-note"]')).toContainText("Brief de campagne");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(origine);
  await page.goBack();
  await expect(champ).toHaveValue("cadrage");
  await page.goForward();
  await expect(champ).toHaveValue("");
  expect(appels).toEqual([]);
});

for (const width of [1440, 390, 320]) {
  test(`navigation, thème et journal sans débordement à ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const appels = await ouvrirDemo(page);
    const barre = page.locator(".product-nav");
    const autres = barre.getByRole("button", { name: "Autres sections", exact: true });
    const journal = barre.getByRole("button", { name: "Journal des sessions", exact: true });
    await verifierLargeur(page);
    if (width <= 390) await expect(page.locator(".react-flow__node-image")).toBeInViewport({ ratio: 0.99 });
    await onglet(page, "Missions").click();
    await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
    await barre.getByRole("button", { name: "Passer au thème jour" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "jour");
    await verifierLargeur(page);

    await onglet(page, "Fichiers").click();
    await expect(page.getByRole("heading", { level: 1, name: "Fichiers" })).toBeVisible();
    await expect(barre.getByRole("button", { name: "Passer au thème nuit" })).toBeVisible();
    await autres.click();
    await expect(journal).toBeVisible();
    await journal.press("Escape");
    await expect(journal).toBeHidden();
    await expect(autres).toBeFocused();
    await autres.click();
    await journal.click();
    await expect(page).toHaveURL(u => u.searchParams.get("vue") === "fichiers" && u.searchParams.get("journal") === "1");
    await expect(page.getByRole("combobox", { name: "Type d’événement" })).toBeVisible();
    await verifierLargeur(page);
    await page.getByRole("button", { name: "Liste", exact: true }).click();
    await expect(page).toHaveURL(u => !u.searchParams.has("journal"));
    await autres.click();
    await journal.click();
    await expect(page.getByRole("combobox", { name: "Type d’événement" })).toBeVisible();
    await onglet(page, "Board").click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(page).toHaveURL(u => u.searchParams.get("vue") === "board" && !u.searchParams.has("journal"));

    const nom = "R".repeat(80);
    await page.goto("/v2/?demo=1&vue=board&espace=" + nom);
    await expect(page.getByRole("button", { name: `Board : ${nom}. Changer de projet` })).toBeVisible();
    await verifierLargeur(page);
    expect(appels).toEqual([]);
  });
}
