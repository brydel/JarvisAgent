import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Inspection } from "../../src/api";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const bouton = (zone: Page | Locator, name: string) => zone.getByRole("button", { name, exact: true });
const objectif = (page: Page, name: string) => page.getByRole("heading", { level: 2, name, exact: true });
const livrables = (page: Page) => page.getByRole("button", { name: /Lire le livrable/ });

async function sansDebordement(page: Page, zone = page.getByRole("main")) {
  await page.evaluate(() => document.fonts.ready);
  for (const element of [page.locator("html"), zone]) {
    await expect.poll(() => element.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function ouvrirDemo(page: Page, largeur: number) {
  const appels: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.startsWith("/api/")) appels.push(chemin);
  });
  await page.setViewportSize({ width: largeur, height: 844 });
  await page.goto("/v2/?demo=1&vue=missions");
  await expect(page.getByRole("heading", { level: 1, name: "Missions", exact: true })).toBeVisible();
  await expect(objectif(page, "Refondre l'accueil du Studio")).toBeVisible();
  await sansDebordement(page);
  return appels;
}

async function nouvelleMission(page: Page, titre: string) {
  await bouton(page, "Nouvelle mission").click();
  const dialogue = page.getByRole("dialog", { name: "Nouvelle mission" });
  await dialogue.getByRole("textbox", { name: /Objectif/ }).fill(titre);
  await expect(bouton(dialogue, "Recherche")).toHaveAttribute("aria-pressed", "true");
  const conception = bouton(dialogue, "Conception");
  await expect(conception).toHaveAttribute("aria-pressed", "false");
  await conception.click();
  await expect(conception).toHaveAttribute("aria-pressed", "true");
  return dialogue;
}

async function deplierTache(page: Page, role: string) {
  const tache = page.getByRole("button", { name: role }).and(page.locator("[aria-expanded]"));
  await expect(tache).toBeVisible();
  if (await tache.getAttribute("aria-expanded") === "true") await tache.click();
  await expect(tache).toHaveAttribute("aria-expanded", "false");
  await tache.click();
  await expect(tache).toHaveAttribute("aria-expanded", "true");
}

for (const largeur of [390, 320]) {
  test(`démo à ${largeur} px, composer une équipe de trois rôles puis suivre chaque tâche sans API`, async ({ page }) => {
    const appels = await ouvrirDemo(page, largeur);
    const titre = "Concevoir et rédiger un guide pour la première visite du Studio";
    const dialogue = await nouvelleMission(page, titre);
    const redaction = bouton(dialogue, "Rédaction");
    const qualite = bouton(dialogue, "Qualité");
    await redaction.click();
    await expect(redaction).toHaveAttribute("aria-pressed", "true");
    await expect(qualite).toHaveAttribute("aria-pressed", "false");
    await expect(qualite).toBeDisabled();
    await redaction.click();
    await expect(qualite).toBeEnabled();
    await qualite.click();
    await expect(qualite).toHaveAttribute("aria-pressed", "true");
    await expect(redaction).toBeDisabled();
    await sansDebordement(page, dialogue);

    await bouton(dialogue, "Simuler la mission").click();
    await expect(dialogue).toBeHidden();
    await expect(page).toHaveURL(url => url.searchParams.get("vue") === "missions"
      && /^MI-.+/.test(url.searchParams.get("mission") ?? "") && url.searchParams.get("mission") !== "MI-demo00000001");
    await expect(objectif(page, titre)).toBeVisible();
    for (const role of ["Recherche", "Conception", "Qualité"]) await deplierTache(page, role);
    await expect(page.getByRole("button", { name: /Rédaction/ }).and(page.locator("[aria-expanded]"))).toHaveCount(0);
    await sansDebordement(page);
    expect(appels).toEqual([]);
  });
}

test("démo, approuver une demande puis vérifier que seule la confirmation annule la mission", async ({ page }) => {
  const appels = await ouvrirDemo(page, 390);
  const examiner = bouton(page, "Examiner la demande");
  await examiner.click();
  await bouton(page, "Approuver").click();
  await expect(bouton(page, "Approuver")).toBeHidden();
  await expect(examiner).toBeHidden();

  await page.reload();
  await expect(examiner).toBeVisible();
  const annuler = bouton(page, "Annuler la mission");
  const confirmation = page.getByRole("dialog", { name: "Annuler la mission" });
  await annuler.click();
  await expect(confirmation).toBeVisible();
  await sansDebordement(page, confirmation);
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(examiner).toBeVisible();
  await annuler.click();
  await bouton(confirmation, "Confirmer l’annulation").click();
  await expect(confirmation).toBeHidden();
  await expect(annuler).toBeHidden();
  await expect(page.getByText("Annulée", { exact: true }).first()).toBeVisible();
  expect(appels).toEqual([]);
});

test("démo, lire un livrable puis demander et clôturer sa relecture", async ({ page }) => {
  const appels = await ouvrirDemo(page, 320);
  await livrables(page).first().click();
  const lecture = page.getByRole("dialog", { name: "Lire le livrable" });
  await bouton(lecture, "Demander une relecture").click();
  await lecture.getByRole("textbox", { name: "Avis de relecture" }).fill("Le cadrage est complet.");
  await sansDebordement(page, lecture);
  await bouton(lecture, "Valider le livrable").click();
  await expect(lecture).toBeHidden();
  await livrables(page).first().click();
  await expect(lecture).toContainText("Livrable validé · Le cadrage est complet.");
  await expect(bouton(lecture, "Nouvelle relecture")).toBeVisible();
  expect(appels).toEqual([]);
});

test("l’exécutant factice livre une analyse par rôle et la mission ouvre sa carte sur le Board", async ({ page }) => {
  await ouvrir(page);
  await page.goto("/v2/?vue=missions");
  await expect(page.getByRole("heading", { level: 1, name: "Missions", exact: true })).toBeVisible();
  const titre = "Comparer deux parcours d’accueil dans le Studio";
  const dialogue = await nouvelleMission(page, titre);
  const creation = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v2/missions");
  await bouton(dialogue, "Lancer la mission").click();
  const reponse = await creation;
  expect(reponse.request().postDataJSON()).toMatchObject({ objectif: titre, equipe: ["recherche", "conception"] });
  expect(reponse.ok()).toBe(true);
  const { mission_id, objet_id } = await reponse.json() as { mission_id: string; objet_id: string };
  await expect(page).toHaveURL(url => url.searchParams.get("vue") === "missions" && url.searchParams.get("mission") === mission_id);
  await expect(objectif(page, titre)).toBeVisible();

  // Le serveur Playwright enrôle un exécutant « analyse ». Les réglages d’analyse automatique concernent les dépôts.
  await expect(livrables(page)).toHaveCount(2, { timeout: 30_000 });
  const inspection = await page.request.get(`/api/missions/${mission_id}/inspection`);
  expect(inspection.ok()).toBe(true);
  const { taches, artefacts } = await inspection.json() as Inspection;
  expect(taches.map(t => t.travail?.role_documentaire).sort()).toEqual(["conception", "recherche"]);
  expect(artefacts).toHaveLength(2);
  for (const tache of taches) {
    expect(tache).toMatchObject({ type: "analyse_document", capacites: ["analyse"], statut: "SUCCEEDED" });
    expect(artefacts.find(a => a.tache_id === tache.id)).toMatchObject({ factice: 1, contenu: expect.stringMatching(/FACTICE/) });
  }
  await sansDebordement(page);
  await livrables(page).first().click();
  const lecture = page.getByRole("dialog", { name: "Lire le livrable" });
  await expect(lecture.locator("pre")).toContainText("FACTICE");
  await bouton(lecture, "Demander une relecture").click();
  await lecture.getByRole("textbox", { name: "Avis de relecture" }).fill("Citer les sources.");
  await bouton(lecture, "Demander des corrections").click();
  await expect(lecture).toBeHidden();
  await page.reload();
  await livrables(page).filter({ hasText: "Corrections demandées" }).click();
  await expect(lecture).toContainText("Citer les sources.");
  await bouton(lecture, "Fermer").click();
  await bouton(page, "Voir sur le Board").click();
  await expect(page.locator(`.react-flow__node.selected[data-id="${objet_id}"]`)).toBeVisible();
  await bouton(page, "Ouvrir la fiche").click();
  await bouton(page, "Suivre la mission").click();
  await expect(page).toHaveURL(url => url.searchParams.get("mission") === mission_id);
  await expect(objectif(page, titre)).toBeVisible();
});

test("un identifiant hors projet ne déclenche aucune inspection de la mission demandée", async ({ page }) => {
  await ouvrir(page);
  const autre = await page.request.post("/api/v2/missions", {
    headers: { "X-Jarvis-Studio": "1" }, data: { espace: "Autre-projet", objectif: "Confidentiel hors projet" },
  });
  expect(autre.ok()).toBe(true);
  const { mission_id } = await autre.json() as { mission_id: string };
  const inspections: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.endsWith("/inspection")) inspections.push(chemin);
  });
  for (const id of ["MI-000000000000", mission_id]) {
    await page.goto(`/v2/?vue=missions&mission=${id}`);
    await expect(page.getByText(/Mission introuvable dans ce projet/)).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("Confidentiel hors projet");
    expect(inspections).not.toContain(`/api/missions/${id}/inspection`);
  }
});

test("une réponse perdue après création de l’équipe se reprend après réception de la carte par le flux", async ({ page }) => {
  await ouvrir(page);
  const espace = "Reprise-equipe";
  await page.goto("/v2/?vue=missions&espace=" + espace);
  const titre = "Préparer la documentation publique";
  const dialogue = await nouvelleMission(page, titre);
  const corps: unknown[] = [];
  const missions: string[] = [];
  await page.route("**/api/v2/missions", async route => {
    const r = await route.fetch();
    expect(r.ok()).toBe(true);
    missions.push((await r.json()).mission_id);
    corps.push(route.request().postDataJSON());
    if (missions.length === 1) await route.abort("failed");
    else await route.fulfill({ response: r });
  });
  const lancer = bouton(dialogue, "Lancer la mission");
  await lancer.click();
  await expect(dialogue.getByRole("alert")).toContainText("Connexion interrompue");
  // La carte est arrivée derrière la fenêtre. Recalculer sa place provoquerait un conflit d’idempotence.
  await expect(page.locator(".mc-hero h2")).toHaveText(titre);
  await lancer.click();
  await expect(dialogue).toBeHidden();
  expect(corps).toHaveLength(2);
  expect(corps[1]).toEqual(corps[0]);
  expect(missions[0]).toBe(missions[1]);
  await expect(page).toHaveURL(url => url.searchParams.get("mission") === missions[0]);
});

test("une nouvelle mission reçue en direct ne détourne pas la consultation en cours", async ({ page }) => {
  await ouvrir(page);
  const espace = "Suivi-partage";
  const creer = async (objectif: string) => {
    const reponse = await page.request.post("/api/v2/missions", {
      headers: { "X-Jarvis-Studio": "1" }, data: { espace, objectif },
    });
    expect(reponse.ok()).toBe(true);
    return (await reponse.json()).mission_id as string;
  };
  const premiere = await creer("Premier rapport");
  // Attendre la fin du premier travail avant de mesurer les lectures. Sa propre progression
  // déclencherait à juste titre une nouvelle inspection.
  await expect.poll(async () => {
    const rep = await page.request.get(`/api/missions/${premiere}/inspection`);
    return (await rep.json() as Inspection).statut;
  }, { timeout: 30_000 }).toBe("SUCCEEDED");
  const lectures: string[] = [];
  page.on("request", req => {
    const chemin = new URL(req.url()).pathname;
    if (chemin.endsWith("/inspection") || chemin === "/api/evenements") lectures.push(chemin);
  });
  await page.goto("/v2/?vue=missions&espace=" + espace);
  await expect(objectif(page, "Premier rapport")).toBeVisible();
  await creer("Étudier la faisabilité");
  const liste = bouton(page, "Choisir une mission");
  await expect(liste).toHaveText("2");
  // La chronologie est incluse dans l’inspection. L’arrivée d’une autre mission ne doit pas la recharger.
  await expect(page.locator(".mc-tache").first()).toBeVisible();
  expect(lectures).toEqual([`/api/missions/${premiere}/inspection`]);
  await expect(objectif(page, "Premier rapport")).toBeVisible();
  await liste.click();
  await page.getByRole("button", { name: /Étudier la faisabilité/ }).click();
  await expect(objectif(page, "Étudier la faisabilité")).toBeVisible();
  await page.getByRole("searchbox").fill("premier rapport");
  await page.getByRole("button", { name: /Premier rapport/ }).click();
  await expect(objectif(page, "Premier rapport")).toBeVisible();
  await page.goBack();
  await expect(objectif(page, "Étudier la faisabilité")).toBeVisible();
});
