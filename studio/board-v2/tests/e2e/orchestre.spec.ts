import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EtatAutomatisations, PlanAuto } from "../../src/automatisations/types";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const demo = "/v2/?demo=1&vue=board";
const api = "/api/v2/automatisations";
const headers = { "X-Jarvis-Studio": "1" };
const bouton = (zone: Locator | Page, name: string) => zone.getByRole("button", { name, exact: true });
const editeur = (page: Page) => page.getByRole("dialog", { name: "Chef d’orchestre", exact: true });
const dialogue = (page: Page) => page.locator("dialog.ra-dialogue[open]");

async function verifierDimensions(page: Page) {
  const d = dialogue(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), d]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

for (const width of [320, 390, 1440]) {
  test(`Démo à ${width} px, trois validations pour quatre rôles sans appel au serveur`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    const appels: string[] = [];
    page.on("request", r => {
      const chemin = new URL(r.url()).pathname;
      if (chemin.startsWith("/api/")) appels.push(chemin);
    });
    await page.goto(demo + "&orchestre=1");
    const d = dialogue(page);
    await expect(editeur(page)).toBeVisible();
    await expect(bouton(d, "Par vague")).toHaveAttribute("aria-pressed", "true");
    await expect(d.getByRole("textbox", { name: "Objectif" })).toHaveValue("Préparer le lancement de Roseline");
    await expect(d.locator(".ro-compteur strong")).toHaveText(["2", "6"]);
    const graphe = d.getByRole("region", { name: "Graphe des dépendances" });
    await expect(graphe).toContainText("Note de cadrage");
    await expect(graphe.locator(".ro-rangee")).toHaveCount(3);
    await expect(graphe.locator(".ro-fils path")).toHaveCount(5);
    for (const role of ["Recherche", "Conception", "Rédaction", "Qualité"]) {
      await expect(bouton(graphe, "Configurer " + role)).toBeVisible();
    }
    await verifierDimensions(page);
    await bouton(d, "Enregistrer").click();
    await bouton(d, "Préparer").click();
    for (const numero of [1, 2, 3]) {
      await expect(d.getByRole("status")).toHaveText("Valider la vague " + numero);
      const apercu = d.locator(".ro-document");
      await expect(apercu).toContainText("Source · note");
      await expect(apercu).not.toContainText("<<<");
      if (numero === 1) {
        await expect(apercu).toBeInViewport();
        await bouton(d, "Voir le texte exact").click();
        await expect(apercu).toContainText("<<<SOURCE · note");
        await bouton(d, "Revenir à l’aperçu").click();
      }
      if (numero === 2) await expect(apercu).toContainText("Livrable · Conception");
      await verifierDimensions(page);
      await bouton(d, "Approuver la vague").click();
    }
    await expect(d.getByRole("status")).toHaveText("Parcours terminé");
    await expect(d.getByLabel("Livrable de Qualité")).toContainText("Qualité · Exemple simulé");
    await bouton(d, "Voir Conception").click();
    await expect(d.getByLabel("Livrable de Conception")).toContainText("Conception · Exemple simulé");
    await verifierDimensions(page);
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(page).not.toHaveURL(/orchestre=/);
    expect(appels).toEqual([]);
  });
}

test("À 320 px, passer de quatre vagues à quatre rôles en parallèle garde les titres lisibles", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(demo + "&orchestre=1");
  const d = dialogue(page);
  await bouton(d, "Réduire le parallélisme").click();
  await expect(d.locator(".ro-rangee")).toHaveCount(4);
  await verifierDimensions(page);
  for (const [role, parents] of [["Rédaction", ["Recherche", "Conception"]], ["Qualité", ["Rédaction"]]] as const) {
    await bouton(d, "Configurer " + role).click();
    for (const parent of parents) await bouton(d, "Recevoir " + parent).click();
    await bouton(d, "Pilotage").click();
  }
  for (let i = 0; i < 3; i++) await bouton(d, "Augmenter le parallélisme").click();
  await expect(d.locator(".ro-rangee")).toHaveCount(1);
  const titres = d.locator(".ro-rangee strong");
  await expect(titres).toHaveCount(4);
  expect(await titres.evaluateAll(liste => liste.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent))).toEqual([]);
  await verifierDimensions(page);
});

test("Le pilotage permet de limiter le parallélisme, régler les dépendances et confirmer le parcours entier", async ({ page }) => {
  await page.goto(demo + "&orchestre=1");
  const d = dialogue(page);
  await bouton(d, "Chemin critique").click();
  await expect(d.getByText("Recherche → Rédaction → Qualité")).toBeVisible();
  await bouton(d, "Chemin critique").click();
  await bouton(d, "Réduire le parallélisme").click();
  await expect(bouton(d, "Réduire le parallélisme")).toBeDisabled();
  await expect(d.locator(".ro-rangee")).toHaveCount(4);
  await expect(bouton(d, "Passer à 2 pour gagner 1 vague")).toBeVisible();
  await bouton(d, "Ajouter un essai").click();
  await expect(d.locator(".ro-compteur strong")).toHaveText(["1", "7"]);
  await bouton(d, "Configurer Rédaction").click();
  await expect(bouton(d, "Recevoir Qualité")).toBeDisabled();
  const reception = bouton(d, "Recevoir Recherche");
  await expect(reception).toHaveAttribute("aria-pressed", "true");
  await reception.click();
  await expect(reception).toHaveAttribute("aria-pressed", "false");
  await expect(d.locator(".ro-fils path")).toHaveCount(4);
  await bouton(d, "Pilotage").click();
  await bouton(d, "Parcours entier").click();
  await bouton(d, "Enregistrer").click();
  await bouton(d, "Préparer").click();
  await bouton(d, "Autoriser le parcours").click();
  await expect(d.getByRole("status")).toHaveText("Valider la vague 1");
  await expect(d.getByText(/4 vagues · 7 essais maximum/)).toBeVisible();
  await bouton(d, "Confirmer le parcours").click();
  await expect(d.getByRole("status")).toHaveText("Parcours terminé");
});

test("La palette et le menu de carte ouvrent le Chef d’orchestre sans remplacer le parcours classique", async ({ page }) => {
  await page.goto(demo);
  const d = dialogue(page);
  await bouton(page, "Automatisations").click();
  await bouton(d, "Orchestre").click();
  await expect(editeur(page)).toBeVisible();
  await bouton(d, "Parcours").click();
  await expect(d.getByRole("textbox", { name: "Objectif" })).toHaveValue("Préparer le lancement de Roseline");
  await expect(bouton(d, "Préparer")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();

  const note = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  await note.hover();
  await bouton(note, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: "Chef d’orchestre" }).click();
  await expect(editeur(page)).toBeVisible();
  await expect(page).toHaveURL(/orchestre=1/);
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  await page.goto(demo);
  await expect(bouton(page, "Automatisations")).toBeVisible();
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill("chef d'orchestre");
  await recherche.press("Enter");
  await expect(editeur(page)).toBeVisible();
  await expect(page).toHaveURL(/orchestre=1/);
});

// Serveur Playwright isolé. Seul l’exécutant factice du serveur de test traite les missions.
async function lire(page: Page, id: string) {
  const r = await page.request.get(api + "?espace=accueil");
  expect(r.ok()).toBe(true);
  const etat: EtatAutomatisations = await r.json();
  const executions = etat.executions.filter(e => e.plan.source_id === id);
  expect(executions).toHaveLength(1);
  return executions[0]!;
}

async function missions(page: Page) {
  const r = await page.request.get("/api/v2/board");
  expect(r.ok()).toBe(true);
  const board: EtatBoard = await r.json();
  return board.objets.filter(o => o.type === "mission");
}

async function envoyer(page: Page, nom: string) {
  const attente = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(dialogue(page), nom).click();
  const reponse = await attente;
  expect(reponse.status()).toBe(200);
  return reponse.request().postDataJSON();
}

async function preparer(page: Page, autonomie: "vague" | "parcours") {
  await ouvrir(page);
  const note = await page.request.post("/api/v2/objets", { headers, data: {
    type: "note", x: 120, y: 160, largeur: 336, hauteur: 222, meta: { titre: "Contenu du catalogue" },
    contenu: "Trois formats de carnets", analyser: false, priorite: "P1",
  } });
  expect(note.ok()).toBe(true);
  const id: string = (await note.json()).objet_id;
  const plan: PlanAuto = {
    source_id: id, nom: "Comparer les formats", declencheur: "manuel", mode: "toutes", conditions: ["texte"],
    roles: ["recherche", "conception", "redaction", "qualite"], active: true,
    orchestre: {
      parallele: 2, budget: 6, autonomie,
      dependances: { recherche: [], conception: [], redaction: ["recherche", "conception"], qualite: ["redaction"] },
    },
  };
  const enregistrement = await page.request.post(api, { headers, data: { espace: "accueil", action: "enregistrer", version: 0, plan } });
  expect(enregistrement.ok()).toBe(true);
  await page.goto("/v2/?vue=board&orchestre=1&carte=" + id);
  await expect(editeur(page)).toBeVisible();
  const demande = await envoyer(page, "Préparer");
  expect(demande.action).toBe("preparer");
  return { id, demande, d: dialogue(page) };
}

test("Une mission par vague, relecture des seules dépendances directes et protection contre les doublons", async ({ page }) => {
  const { id, demande, d } = await preparer(page, "vague");
  const initiale = await lire(page, id);
  expect(initiale).toMatchObject({ statut: "validation", etape: 0, missions: [], orchestration: {
    vagues: [["recherche", "conception"], ["redaction"], ["qualite"]], critique: ["recherche", "redaction", "qualite"],
    essais: { recherche: 2, conception: 2, redaction: 1, qualite: 1 }, consommes: 0, continu: false,
    documents: { recherche: expect.stringContaining("Trois formats de carnets"), conception: expect.stringContaining("Trois formats de carnets") },
  } });
  // Si la réponse de préparation s’est perdue, la même opération retrouve la même exécution.
  const reprise = await page.request.post(api, { headers, data: demande });
  expect(reprise.ok()).toBe(true);
  expect((await lire(page, id)).id).toBe(initiale.id);
  expect(await missions(page)).toHaveLength(0);

  const premiere = await envoyer(page, "Approuver la vague");
  expect(premiere).toMatchObject({ action: "approuver_vague", id: initiale.id, version: initiale.version, continu: false });
  const doublon = await page.request.post(api, { headers, data: premiere });
  expect(doublon.status()).toBe(409);
  await expect(d.getByRole("status")).toHaveText("Valider la vague 2", { timeout: 20000 });
  const seconde = await lire(page, id);
  expect(seconde).toMatchObject({ statut: "validation", etape: 1, orchestration: { consommes: 2 } });
  const redaction = seconde.orchestration!.documents.redaction!;
  expect(redaction).toContain("LIVRABLE · Recherche");
  expect(redaction).toContain("LIVRABLE · Conception");
  const document = d.getByLabel("Document à valider pour Rédaction");
  await expect(document).toContainText("Livrable · Recherche");
  await expect(document).toContainText("Livrable · Conception");
  await bouton(d, "Voir le texte exact").click();
  expect(await document.textContent()).toBe(redaction);
  expect(await missions(page)).toHaveLength(1);

  await envoyer(page, "Approuver la vague");
  await expect(d.getByRole("status")).toHaveText("Valider la vague 3", { timeout: 20000 });
  const qualite = (await lire(page, id)).orchestration!.documents.qualite!;
  expect(qualite).toContain("LIVRABLE · Rédaction");
  expect(qualite).not.toMatch(/LIVRABLE · (Recherche|Conception)/);
  await bouton(d, "Voir le texte exact").click();
  expect(await d.getByLabel("Document à valider pour Qualité").textContent()).toBe(qualite);
  await envoyer(page, "Approuver la vague");
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20000 });
  const fin = await lire(page, id);
  expect(fin).toMatchObject({ statut: "terminee", orchestration: { consommes: 4, documents: {} } });
  await expect(d.getByLabel("Livrable de Qualité")).toContainText("[FACTICE");
  await bouton(d, "Voir Recherche").click();
  await expect(d.getByLabel("Livrable de Recherche")).toContainText("[FACTICE");
  await expect(d.getByLabel("Livrable de Qualité")).toHaveCount(0);
  expect(fin.missions).toHaveLength(3);
  expect((await missions(page)).map(o => o.mission_id).sort()).toEqual([...fin.missions].sort());
});

test("Une autorisation du parcours lance les trois vagues après confirmation explicite", async ({ page }) => {
  const { id, d } = await preparer(page, "parcours");
  await bouton(d, "Autoriser le parcours").click();
  expect(await missions(page)).toHaveLength(0);
  const accord = await envoyer(page, "Confirmer le parcours");
  expect(accord).toMatchObject({ action: "approuver_vague", continu: true });
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 25000 });
  const fin = await lire(page, id);
  expect(fin.missions).toHaveLength(3);
  expect(fin.orchestration?.consommes).toBe(4);
});

test("Suspendre la suite laisse finir la vague en cours puis rend la décision à l’utilisateur", async ({ page }) => {
  const { id, d } = await preparer(page, "parcours");
  const pause = process.env.JARVIS_E2E_PAUSE!;
  fs.writeFileSync(pause, "", { flag: "wx" });
  try {
    await bouton(d, "Autoriser le parcours").click();
    await envoyer(page, "Confirmer le parcours");
    await envoyer(page, "Suspendre la suite");
    expect(await lire(page, id)).toMatchObject({ statut: "en_cours", etape: 0, orchestration: { continu: false } });
  } finally {
    fs.unlinkSync(pause);
  }
  await expect(d.getByRole("status")).toHaveText("Valider la vague 2", { timeout: 20000 });
  await bouton(d, "Refuser").click();
  await expect.poll(async () => (await lire(page, id)).statut).toBe("refusee");
  expect(await missions(page)).toHaveLength(1);
});
