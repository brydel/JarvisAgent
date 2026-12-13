import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EtatAutomatisations } from "../../src/automatisations/types";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const api = "/api/v2/automatisations";
const headers = { "X-Jarvis-Studio": "1" };
const bouton = (zone: Page | Locator, name: string) => zone.getByRole("button", { name, exact: true });
const dialogue = (page: Page) => page.getByRole("dialog", { name: "Automatisations", exact: true });
const champ = (d: Locator, name: string) => d.getByRole("combobox", { name, exact: true });
const objectif = (d: Locator) => d.getByRole("textbox", { name: "Objectif" });
const etape = (d: Locator, numero: number) => d.getByRole("status").filter({ hasText: "Valider l’étape " + numero });

async function verifierDimensions(page: Page, d: Locator) {
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), page.locator(".subbar"), d]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

for (const width of [320, 390, 1440]) {
  test(`Démo à ${width} px, chaque étape attend son accord et reste locale`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    const appels: string[] = [];
    page.on("request", r => {
      const chemin = new URL(r.url()).pathname;
      if (chemin.startsWith("/api/")) appels.push(chemin);
    });
    await page.goto("/v2/?demo=1&vue=board&automatisations=1");
    const d = dialogue(page);
    await expect(champ(d, "Carte source")).toHaveValue("BO-demo-note");
    await expect(objectif(d)).toHaveValue("Préparer le lancement de Roseline");
    await expect(champ(d, "Déclencheur")).toHaveValue("priorite");
    await expect(d.getByRole("status")).toHaveText("Conditions réunies");
    await expect(d.getByRole("listitem")).toHaveCount(3);
    await verifierDimensions(page, d);
    await bouton(d, "Préparer").click();
    await expect(etape(d, 1)).toBeVisible();
    await expect(d.getByLabel("Document à valider")).toContainText("Préparer le lancement de Roseline");
    await verifierDimensions(page, d);
    for (const numero of [2, 3]) {
      await bouton(d, "Approuver").click();
      await expect(etape(d, numero)).toBeVisible();
      await expect(d.getByLabel("Document à valider")).toContainText("Livrable accepté de l’étape précédente");
    }
    await bouton(d, "Approuver").click();
    await expect(d.getByRole("status")).toHaveText("Parcours terminé");
    await expect(d.getByText(/Exemple simulé/)).toBeVisible();
    await verifierDimensions(page, d);
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(page).not.toHaveURL(/automatisations=/);
    const entree = bouton(page, "Automatisations");
    await expect(entree).toBeInViewport({ ratio: 1 });
    await entree.click();
    await bouton(d, "Fermer les automatisations").click();
    await expect(entree).toBeFocused();
    expect(appels).toEqual([]);
  });
}

test("Menu de carte, brouillon et palette de commandes", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board");
  const lien = page.locator('.react-flow__node[data-id="BO-demo-lien"]');
  await lien.hover();
  await bouton(lien, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: "Automatisations" }).click();
  const d = dialogue(page);
  await expect(champ(d, "Carte source")).toHaveValue("BO-demo-lien");
  await objectif(d).fill("Relire le bilan");
  await champ(d, "Ajouter une étape").selectOption("qualite");
  await bouton(d, "Monter Qualité").click();
  await expect(d.getByRole("listitem").first()).toContainText("Qualité");
  await page.keyboard.press("Escape");
  await bouton(d, "Rester").click();
  await expect(objectif(d)).toHaveValue("Relire le bilan");
  await bouton(d, "Fermer les automatisations").click();
  await bouton(d, "Quitter").click();
  await expect(d).toBeHidden();
  await page.keyboard.press("Control+k");
  const commande = page.getByRole("combobox", { name: "Chercher une commande" });
  await commande.fill("Automatisations");
  await commande.press("Enter");
  await expect(champ(d, "Carte source")).toHaveValue("BO-demo-lien");
  await expect(objectif(d)).toHaveValue("");
  await expect(page).toHaveURL(/automatisations=1/);
});

async function configurer(page: Page) {
  await ouvrir(page);
  const r = await page.request.post("/api/v2/objets", { headers, data: {
    type: "note", x: 140, y: 120, largeur: 336, hauteur: 222, meta: { titre: "Nouvelle collection" },
    contenu: "Trois formats de carnet à comparer", analyser: false, priorite: "P1",
  } });
  expect(r.ok()).toBe(true);
  const id: string = (await r.json()).objet_id;
  await page.reload();
  await expect(page.locator(`.react-flow__node[data-id="${id}"]`)).toBeVisible();
  await bouton(page, "Automatisations").click();
  const d = dialogue(page);
  await champ(d, "Carte source").selectOption(id);
  await objectif(d).fill("Comparer les formats");
  return { d, id };
}

async function executions(page: Page, id: string) {
  const r = await page.request.get(api + "?espace=accueil");
  expect(r.ok()).toBe(true);
  const etat: EtatAutomatisations = await r.json();
  return etat.executions.filter(e => e.plan.source_id === id);
}

async function missions(page: Page) {
  const r = await page.request.get("/api/v2/board");
  expect(r.ok()).toBe(true);
  const board: EtatBoard = await r.json();
  return board.objets.filter(o => o.type === "mission").map(o => o.mission_id);
}

async function changerPriorite(page: Page, id: string) {
  const r = await page.request.post("/api/v2/objets/lot", { headers, data: {
    modifications: [{ id, champs: { priorite: "P2" } }],
  } });
  expect(r.ok()).toBe(true);
  expect((await r.json()).resultats).toMatchObject([{ id, ok: true }]);
}

test("Une validation crée une seule mission sur le Board, refuser la suite conserve son livrable", async ({ page }) => {
  const { d, id } = await configurer(page);
  await champ(d, "Ajouter une étape").selectOption("redaction");
  await bouton(d, "Enregistrer").click();
  await bouton(d, "Préparer").click();
  await expect(etape(d, 1)).toBeVisible();
  await expect(d.getByLabel("Document à valider")).toContainText("Trois formats de carnet à comparer");
  expect(await missions(page)).toEqual([]);
  const complets: string[] = [];
  page.on("request", r => {
    if (new URL(r.url()).pathname === "/api/v2/board") complets.push(r.url());
  });
  await bouton(d, "Approuver").click();
  await expect(page.locator(".react-flow__node-mission")).toHaveCount(1);
  await expect(etape(d, 2)).toBeVisible({ timeout: 20000 });
  expect(complets).toEqual([]);
  await expect(d.getByLabel("Document à valider")).toContainText("Livrable accepté de l’étape précédente");
  await bouton(d, "Refuser").click();
  await expect(d.getByRole("status")).toHaveText("Refusée");
  const ids = await missions(page);
  expect(ids).toHaveLength(1);
  expect(await executions(page, id)).toMatchObject([{ statut: "refusee", etape: 1, missions: ids }]);
});

test("Le changement de priorité prépare une validation, puis l’accord permet de lire le livrable", async ({ page }) => {
  const { d, id } = await configurer(page);
  await champ(d, "Déclencheur").selectOption("priorite");
  await bouton(d, "P2").click();
  await expect(d.getByRole("status")).toContainText("Manque");
  await bouton(d, "Enregistrer").click();
  await bouton(d, "Préparer").click();
  await expect(d.getByRole("status")).toHaveText("Conditions non remplies");
  await bouton(d, "Fermer les automatisations").click();
  await changerPriorite(page, id);
  expect(await executions(page, id)).toMatchObject([{ statut: "validation", missions: [] }, { statut: "ignoree" }]);
  expect(await missions(page)).toEqual([]);
  await bouton(page, "Examiner").click();
  await expect(etape(d, 1)).toBeVisible();
  await bouton(d, "Approuver").click();
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20000 });
  await expect(d.locator("pre")).toContainText("[FACTICE");
  expect(await missions(page)).toHaveLength(1);
});

test("Une modification concurrente de la source bloque l’accord et laisse le refus possible", async ({ page }) => {
  const { d, id } = await configurer(page);
  await bouton(d, "Enregistrer").click();
  await bouton(d, "Préparer").click();
  await expect(etape(d, 1)).toBeVisible();
  await changerPriorite(page, id);
  const resultat = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(d, "Approuver").click();
  expect((await resultat).status()).toBe(409);
  await expect(d.getByRole("alert")).toBeVisible();
  await bouton(d, "Actualiser l’activité").click();
  await expect(bouton(d, "Approuver")).toBeDisabled();
  await expect(d.getByLabel("Document à valider")).toHaveCount(0);
  await bouton(d, "Refuser").click();
  await expect(d.getByRole("status")).toHaveText("Refusée");
  expect(await missions(page)).toEqual([]);
});
