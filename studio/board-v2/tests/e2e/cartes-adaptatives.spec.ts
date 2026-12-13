import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const noeud = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const actions = (carte: Locator) => carte.getByRole("button", { name: "Actions de la carte", exact: true });
const vignette = (carte: Locator) => carte.locator(".carte-compacte");

async function menu(page: Page, carte: Locator) {
  await actions(carte).click();
  const liste = page.getByRole("menu", { name: "Actions de la carte", exact: true });
  await expect(liste).toBeVisible();
  return liste;
}

async function choisir(page: Page, carte: Locator, name: string) {
  const liste = await menu(page, carte);
  await liste.getByRole("menuitem", { name, exact: true }).click();
  await expect(liste).toBeHidden();
}

// Le zoom de React Flow change la taille à l’écran, les dimensions du canevas restent en unités CSS.
async function dimensions(carte: Locator, largeur: number, hauteur: number) {
  await expect(carte).toBeVisible();
  await expect.poll(() => carte.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([largeur, hauteur]);
}

test("les six formats de la démo et la vignette de la mission gardent les informations utiles", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board");
  const formats = [
    ["image", 332, 192], ["lien", 316, 182], ["pdf", 298, 178],
    ["mission", 370, 224], ["agents", 308, 224], ["note", 336, 222],
  ] as const;
  for (const [type, largeur, hauteur] of formats) {
    const carte = noeud(page, "BO-demo-" + type);
    await dimensions(carte, largeur, hauteur);
    await expect(vignette(carte)).toHaveCount(0);
  }

  const mission = noeud(page, "BO-demo-mission");
  await mission.click({ button: "right" });
  const liste = page.getByRole("menu", { name: "Actions de la sélection" });
  await liste.getByRole("menuitem", { name: "Vignette compacte", exact: true }).click();
  await dimensions(mission, 240, 96);
  await expect(vignette(mission).locator(".titre-compact")).toHaveText("Refondre l'accueil du Studio");
  const signal = vignette(mission).locator(".vignette-signal");
  await expect(signal).toBeVisible();
  await expect(signal).toHaveText("À valider");
  await expect(mission.getByText("Attend ta décision", { exact: true })).toBeHidden();
  await choisir(page, mission, "Taille normale");
  await dimensions(mission, 370, 224);
  await expect(vignette(mission)).toHaveCount(0);
});

test("la taille personnalisée d’une note survit au rechargement, à l’annulation et au rétablissement", async ({ page }) => {
  await ouvrir(page);
  const contenu = "Livrer le prototype jeudi matin.";
  const meta = { titre: "Calendrier de livraison", couleur: "violet" };
  const normale = { largeur: 457, hauteur: 303 };
  const creation = await page.request.post("/api/v2/objets", {
    headers: { "X-Jarvis-Studio": "1" },
    data: { type: "note", x: 160, y: 200, ...normale, meta, contenu, analyser: false },
  });
  expect(creation.ok()).toBe(true);
  const { objet_id } = await creation.json();
  const note = noeud(page, objet_id);
  async function verifier(compact: boolean) {
    const taille = compact ? { largeur: 240, hauteur: 96 } : normale;
    await dimensions(note, taille.largeur, taille.hauteur);
    await expect(note.locator(".carte")).toHaveClass(/accent-violet/);
    if (compact) await expect(vignette(note).locator(".titre-compact")).toHaveText(meta.titre);
    else {
      await expect(vignette(note)).toHaveCount(0);
      await expect(note).toContainText(contenu);
    }
    // Attendre la sauvegarde avant de quitter la page ou d’annuler la dernière action.
    await expect.poll(async () => {
      const rep = await page.request.get("/api/v2/board");
      expect(rep.ok()).toBe(true);
      const objet = (await rep.json() as EtatBoard).objets.find(o => o.id === objet_id);
      return { ...objet, compact: Boolean(objet?.meta.compact) };
    }).toMatchObject({ ...taille, x: 160, y: 200, contenu, meta, compact });
  }
  await page.reload();
  await verifier(false);
  await choisir(page, note, "Vignette compacte");
  await verifier(true);
  await page.reload();
  await verifier(true);
  await choisir(page, note, "Taille normale");
  await verifier(false);
  await page.keyboard.press("Control+z");
  await verifier(true);
  await page.keyboard.press("Control+Shift+z");
  await verifier(false);
  await page.reload();
  await verifier(false);
});

test("le verrou empêche le changement de format et le redimensionnement de la carte sélectionnée", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board");
  const note = noeud(page, "BO-demo-note");
  await note.locator(".entete").click();
  const poignee = note.locator(".react-flow__resize-control.handle.bottom.right");
  await expect(poignee).toBeVisible();
  await choisir(page, note, "Verrouiller");
  await expect(note.locator(".carte")).toHaveClass(/verrouillee/);
  await expect(poignee).toBeHidden();
  const liste = await menu(page, note);
  await expect(liste.getByRole("menuitem", { name: /Vignette compacte/ })).toBeDisabled();
  await dimensions(note, 336, 222);
  await liste.getByRole("menuitem", { name: "Déverrouiller", exact: true }).click();
  await expect(note.locator(".carte")).not.toHaveClass(/verrouillee/);
  await choisir(page, note, "Vignette compacte");
  await dimensions(note, 240, 96);
  await choisir(page, note, "Verrouiller");
  await expect(vignette(note)).toHaveClass(/verrouillee/);
  await expect((await menu(page, note)).getByRole("menuitem", { name: /Taille normale/ })).toBeDisabled();
});

for (const width of [320, 390]) {
  test(`à ${width} px, la photo, sa miniature et le menu de format tiennent sur le téléphone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/v2/?demo=1&vue=board");
    await page.evaluate(() => document.fonts.ready);
    const mission = noeud(page, "BO-demo-mission");
    await expect(mission).toBeInViewport({ ratio: 0.99 });
    await expect(mission.locator(".signal-mission").getByText("Accord requis", { exact: true })).toBeVisible();
    const photo = noeud(page, "BO-demo-image");
    await expect(photo).toBeInViewport({ ratio: 0.99 });
    const liste = await menu(page, photo);
    await expect(liste).toBeInViewport({ ratio: 0.99 });
    await liste.getByRole("menuitem", { name: "Vignette compacte", exact: true }).click();
    await dimensions(photo, 240, 96);
    const compacte = vignette(photo);
    const miniature = compacte.locator(".vignette-image img[alt='']");
    await expect(miniature).toBeVisible();
    await expect.poll(() => miniature.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(compacte.locator(".titre-compact")).toHaveText("Photo d'ouverture");
    await expect(compacte.locator(".vignette-signal")).toHaveText(/1920\s*×\s*1080/);
    for (const zone of [compacte, miniature, actions(photo)]) await expect(zone).toBeInViewport({ ratio: 0.99 });
    for (const zone of [page.locator("html"), compacte]) {
      await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await choisir(page, photo, "Taille normale");
    await dimensions(photo, 332, 192);
    await expect(photo).toBeInViewport({ ratio: 0.99 });
  });
}
