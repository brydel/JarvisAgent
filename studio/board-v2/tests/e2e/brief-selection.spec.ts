import { expect, test, type Page } from "@playwright/test";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const barre = (page: Page) => page.getByRole("toolbar", { name: "Sélection", exact: true });
const carte = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

async function lireBoard(page: Page): Promise<EtatBoard> {
  const reponse = await page.request.get("/api/v2/board");
  expect(reponse.ok()).toBe(true);
  return reponse.json();
}

async function deposerNote(page: Page, titre: string, contenu: string, x: number): Promise<string> {
  const reponse = await page.request.post("/api/v2/objets", {
    headers: { "X-Jarvis-Studio": "1" },
    data: { type: "note", meta: { titre }, contenu, analyser: false, x, y: 200, largeur: 408, hauteur: 320 },
  });
  expect(reponse.ok()).toBe(true);
  return (await reponse.json()).objet_id;
}

async function preparer(page: Page) {
  await barre(page).getByRole("button", { name: "Préparer une mission avec la sélection", exact: true }).click();
  const dialogue = page.getByRole("dialog", { name: "Préparer une mission" });
  await expect(dialogue.getByRole("heading", { level: 2, name: "Préparer une mission" })).toBeVisible();
  return dialogue;
}

async function selectionReelle(page: Page) {
  await ouvrir(page);
  const source = await deposerNote(page, "Calendrier", "Livraison le 15 mai.", 160);
  const autre = await deposerNote(page, "Budget", "Plafond de 800 euros.", 660);
  await page.reload();
  const avant = await lireBoard(page);
  const mutations: string[] = [];
  page.on("request", req => {
    const chemin = new URL(req.url()).pathname;
    if (chemin.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(req.method())) {
      mutations.push(req.method() + " " + chemin);
    }
  });
  await carte(page, source).locator(".entete").click();
  await carte(page, autre).locator(".entete").click({ modifiers: ["Control"] });
  await expect(barre(page)).toContainText("2 objets");
  const dialogue = await preparer(page);
  await expect(dialogue.getByRole("button", { name: "Retirer Calendrier" })).toBeVisible();
  await expect(dialogue.getByRole("button", { name: "Retirer Budget" })).toBeVisible();
  return { dialogue, avant, source, mutations };
}

test("la mission utilise uniquement la source retenue et le contexte relu", async ({ page }) => {
  const { dialogue, avant, source, mutations } = await selectionReelle(page);
  const objectif = "Préparer la livraison";
  const contexte = "Prévoir deux jours de vérification.";
  const extrait = "Livraison avancée au 12 mai.";
  await dialogue.getByRole("textbox", { name: /Objectif/ }).fill(objectif);
  await dialogue.locator("textarea[name=contexte]").fill(contexte);
  await dialogue.getByRole("button", { name: "Retirer Budget" }).click();
  await dialogue.getByRole("button", { name: "Modifier l’extrait de Calendrier" }).click();
  await dialogue.getByRole("textbox", { name: "Extrait de Calendrier" }).fill(extrait);
  await dialogue.getByRole("textbox", { name: "Titre transmis" }).fill("Planning public");
  await dialogue.getByRole("button", { name: "Voir le contexte transmis" }).click();
  const apercu = dialogue.locator(".brief-apercu pre");
  await expect(apercu).toBeVisible();
  await expect(apercu).toContainText(contexte);
  await expect(apercu).toContainText(extrait);
  await expect(apercu).toContainText("Planning public");
  await expect(apercu).not.toContainText(/Calendrier|Budget|800 euros|15 mai/);
  const transmis = await apercu.textContent();
  expect(mutations).toEqual([]);

  const reponse = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v2/missions");
  await dialogue.getByRole("button", { name: "Lancer la mission", exact: true }).click();
  const resultat = await reponse;
  expect(resultat.ok()).toBe(true);
  const demande = resultat.request().postDataJSON();
  expect(demande).toMatchObject({ objectif, contexte: transmis, operation_id: expect.stringMatching(/\S/) });
  expect(demande.sources).toEqual([{ id: source, version: avant.objets.find(o => o.id === source)!.version }]);
  const { objet_id, mission_id } = await resultat.json();
  await expect(dialogue).toBeHidden();
  await expect(carte(page, objet_id)).toContainText(objectif);
  expect(mutations).toEqual(["POST /api/v2/missions"]);

  await page.reload();
  await expect(carte(page, objet_id)).toBeVisible();
  // L’exécutant peut déjà avoir relié le livrable à la mission. Seuls les liens entrants sont des sources.
  await expect(page.locator('.react-flow__edge[aria-label*="Source du brief"]')).toHaveCount(1);
  const apres = await lireBoard(page);
  expect(apres.objets.find(o => o.id === objet_id)).toMatchObject({ type: "mission", mission_id });
  expect(apres.liens.filter(l => l.cible_id === objet_id)).toEqual([
    expect.objectContaining({ source_id: source, style: "defaut", libelle: "Source du brief" }),
  ]);
  await page.getByRole("region", { name: "Sources du brief" }).getByRole("button", { name: "Calendrier" }).click();
  await expect(carte(page, source)).toHaveClass(/selected/);
  expect(apres.objets.find(o => o.id === source)?.contenu).toBe("Livraison le 15 mai.");
});

test("annuler après un retrait laisse les deux notes intactes sans créer de mission", async ({ page }) => {
  const { dialogue, avant, mutations } = await selectionReelle(page);
  await dialogue.getByRole("textbox", { name: /Objectif/ }).fill("Vérifier les délais");
  await dialogue.getByRole("button", { name: "Retirer Calendrier" }).click();
  await dialogue.getByRole("button", { name: "Annuler" }).click();
  await expect(dialogue).toBeHidden();
  const apres = await lireBoard(page);
  expect(apres.objets).toEqual(avant.objets);
  expect(apres.liens).toEqual([]);
  expect(mutations).toEqual([]);
});

test("à 390 px, la simulation relie le brief à une note de démo sans appeler l’API", async ({ page }) => {
  const appels: string[] = [];
  page.on("request", req => {
    const chemin = new URL(req.url()).pathname;
    if (chemin.startsWith("/api/")) appels.push(chemin);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/v2/?demo=1&vue=projets");
  await page.getByRole("button", { name: "Direction artistique" }).click();
  await page.getByRole("button", { name: "Créer le projet" }).click();
  const notes = page.locator(".react-flow__node-note");
  await expect(notes).toHaveCount(1);
  await notes.getByText("Brief du projet", { exact: true }).click();
  const dialogue = await preparer(page);
  await expect(dialogue.getByRole("button", { name: "Retirer Brief du projet" })).toBeVisible();
  await dialogue.getByRole("textbox", { name: /Objectif/ }).fill("Comparer deux couvertures");
  await dialogue.getByRole("button", { name: "Voir le contexte transmis" }).click();
  await expect(dialogue.locator(".brief-apercu pre")).toContainText("revue Hiver");
  for (const zone of [page.locator("html"), dialogue]) {
    expect(await zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await dialogue.getByRole("button", { name: "Simuler la mission" }).click();
  await expect(dialogue).toBeHidden();
  await expect(notes).toHaveCount(2);
  await expect(notes.filter({ hasText: "Mission (démo)" })).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveAttribute("aria-label", /Source du brief/);
  expect(appels).toEqual([]);
});

test("un téléphone peut réunir deux cartes sans clavier et conserver les modifications de chaque extrait", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/v2/?demo=1&vue=board");
  await page.locator(".react-flow__node-image").first().click({ position: { x: 95, y: 68 } });
  const dialogue = await preparer(page);
  await page.setViewportSize({ width: 320, height: 660 });
  // Le défilement du corps doit s’arrêter avant les boutons fixes.
  expect(await dialogue.evaluate(d => d.scrollHeight - d.clientHeight)).toBeLessThanOrEqual(1);
  await dialogue.getByRole("button", { name: "Modifier l’extrait de Photo" }).click();
  await dialogue.getByRole("textbox", { name: "Extrait de Photo" }).fill("Un ciel rose");
  const ajout = dialogue.getByRole("button", { name: "Ajouter une source" });
  await ajout.click();
  const recherche = dialogue.getByRole("searchbox");
  await recherche.fill("cadrage");
  await recherche.press("Escape");
  await expect(dialogue).toBeVisible();
  await ajout.click();
  await recherche.fill("cadrage");
  await dialogue.getByRole("button", { name: "Ajouter Note de cadrage" }).click();
  await dialogue.getByRole("button", { name: "Synthèse" }).click();
  await dialogue.getByRole("button", { name: "Voir le contexte transmis" }).click();
  const apercu = dialogue.locator("pre");
  await expect(apercu).toBeInViewport();
  await expect(apercu).toContainText("Un ciel rose");
  await expect(apercu).toContainText("Note de cadrage");
  await expect(apercu).not.toContainText("montagne.jpg");
  await dialogue.getByRole("button", { name: "Simuler la mission" }).click();
  await expect(page.getByRole("region", { name: "Sources du brief" }).getByRole("button")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge[aria-label*='Source du brief']")).toHaveCount(2);
});

test("après une réponse perdue, réessayer dans le dialogue retrouve la même mission", async ({ page }) => {
  const { dialogue } = await selectionReelle(page);
  const ids: string[] = [];
  await page.route("**/api/v2/missions", async route => {
    const resultat = await route.fetch();
    expect(resultat.ok()).toBe(true);
    ids.push((await resultat.json()).objet_id);
    if (ids.length === 1) await route.abort("failed");
    else await route.fulfill({ response: resultat });
  });
  await dialogue.getByRole("button", { name: "Synthèse" }).click();
  const lancer = dialogue.getByRole("button", { name: "Lancer la mission" });
  await lancer.click();
  await expect(dialogue.getByRole("alert")).toContainText("Connexion interrompue");
  await lancer.click();
  await expect(dialogue).toBeHidden();
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect((await lireBoard(page)).objets.filter(o => o.type === "mission")).toHaveLength(1);
});
