import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const demo = "/v2/?demo=1&vue=projets";
const projet = (page: Page) => page.getByRole("button", { name: "Nouveau projet" });
const retour = (page: Page) => page.getByRole("button", { name: "Roseline, mes projets" });
const valider = (page: Page) => page.getByRole("button", { name: "Créer le projet" });
test.use({ reducedMotion: "reduce" });

test("modèle, navigation, recherche sans accents et doublon en démo", async ({ page }) => {
  const appels: string[] = [];
  page.on("request", r => { if (new URL(r.url()).pathname.startsWith("/api/")) appels.push(r.method()); });
  await page.goto(demo);
  await page.getByRole("button", { name: "Passer au thème jour" }).click();
  await page.getByRole("button", { name: "Étude de marché" }).click();
  await expect(page.getByLabel("Nom du projet")).toHaveValue("Étude Rivage");
  await expect(page.getByLabel("Contraintes")).toHaveValue(/Dater les sources/);
  await valider(page).click();
  await expect(page.locator(".react-flow__node")).toContainText("Comprendre les habitudes");
  await expect(page).toHaveURL(u => u.searchParams.get("carte")?.startsWith("BO-") === true);
  await retour(page).click();
  await expect(page.getByRole("button", { name: "Passer au thème nuit" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("searchbox");
  await expect(recherche).toBeFocused();
  await recherche.fill("etude");
  await page.getByRole("button", { name: "Vue grille" }).click();
  await expect(page.locator(".rl-grid .rl-row")).toHaveCount(1);
  await expect(page.locator(".rl-row")).toContainText("Étude Rivage");
  await projet(page).click();
  await page.getByLabel("Nom du projet").fill("  ÉTUDE RIVAGE  ");
  await expect(valider(page)).toBeDisabled();
  await page.getByRole("button", { name: "Ouvrir le projet existant" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.reload();
  await retour(page).click();
  await expect(page.locator(".rl-row")).toHaveCount(2);
  await expect(page.locator(".rl-list")).not.toContainText("Étude Rivage");
  expect(appels).toEqual([]);
});

test("clavier, validation et brouillons distincts", async ({ page }) => {
  await page.goto(demo);
  await projet(page).click();
  await valider(page).click();
  const nom = page.getByLabel("Nom du projet");
  await expect(nom).toBeFocused();
  await expect(nom).toHaveAttribute("aria-invalid", "true");
  await nom.fill("Atelier");
  await page.getByLabel("Brief du projet").fill("Une affiche");
  await page.getByText("Préciser le brief").click();
  await page.getByLabel("Contraintes").fill("Format A3");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(projet(page)).toBeFocused();
  await page.getByRole("button", { name: "Lancement de produit" }).click();
  await expect(nom).toHaveValue("Lancement de Dune");
  await page.getByRole("button", { name: "Annuler" }).click();
  await projet(page).click();
  await expect(nom).toHaveValue("Atelier");
  await expect(page.getByLabel("Contraintes")).toHaveValue("Format A3");
  await valider(page).click();
  await expect(page.locator(".react-flow__node")).toContainText("Format A3");
});

test("le guide permet de parcourir les trois étapes et de revenir au Board", async ({ page }) => {
  await page.goto(demo);
  await page.getByRole("button", { name: "Découvrir le Board" }).click();
  const suivant = page.getByRole("button", { name: "Suivant" });
  await suivant.click();
  await expect(page.getByRole("dialog")).toContainText("Reliez vos idées");
  await page.getByRole("button", { name: "Précédent" }).click();
  await expect(page.getByRole("dialog")).toContainText("Posez la première carte");
  await suivant.click();
  await suivant.click();
  await page.getByRole("button", { name: "Ouvrir le Board", exact: true }).click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const width of [320, 390, 820]) {
  test("la première carte tient dans le canevas sans panneau à " + width + " px", async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto(demo);
    await page.getByRole("button", { name: "Direction artistique" }).click();
    for (const zone of [page.locator(".rl-home"), page.getByRole("dialog")]) {
      expect(await zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await valider(page).click();
    await expect(page.locator(".react-flow__node")).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator(".panneau")).toBeHidden();
    await expect(page).toHaveURL(u => !u.searchParams.has("carte"));
    expect((await retour(page).locator("img:visible").boundingBox())!.width).toBeGreaterThan(80);
  });
}

test("session locale, reprise sur erreur et enregistrement unique sans mission", async ({ page }) => {
  const jeton = fs.readFileSync(process.env.JARVIS_E2E_JETON!, "utf8").trim();
  let essais = 0;
  await page.route("**/api/v2/espaces", async r => {
    if (r.request().method() === "POST" && ++essais === 1) {
      await r.fulfill({ status: 503, json: { erreur: "Espace indisponible" } });
    } else await r.continue();
  });
  await page.goto(`/v2/connexion?vue=projets#${jeton}`);
  await expect(page.getByText("Espace local", { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await projet(page).click();
  await page.getByLabel("Nom du projet").fill("  Café & Co  ");
  const texte = "Préparer le premier atelier.";
  await page.getByLabel("Brief du projet").fill(texte);
  await valider(page).click();
  await expect(page.getByRole("alert")).toContainText("Espace indisponible");
  await expect(page.getByLabel("Brief du projet")).toHaveValue(texte);
  await valider(page).click();
  await expect(page.locator(".react-flow__node")).toContainText(texte);
  await page.reload();
  await expect(page.locator(".react-flow__node")).toContainText(texte);
  expect(essais).toBe(2);
  const reponse = await page.request.get("/api/v2/board?espace=" + encodeURIComponent("Café & Co"));
  expect((await reponse.json()).objets).toEqual([
    expect.objectContaining({ type: "note", contenu: texte, mission_id: null }),
  ]);
  await retour(page).click();
  await expect(page.locator(".rl-row").filter({ hasText: "Café & Co" })).toHaveCount(1);
});
