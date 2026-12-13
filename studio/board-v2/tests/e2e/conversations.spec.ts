import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Discussion, Envoi, Nature, Recu } from "../../src/conversations/types";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const api = "/api/v2/conversations";
const bouton = (zone: Page | Locator, name: string) => zone.getByRole("button", { name, exact: true });
const message = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const tour = (page: Page, question: string) => page.locator(".cv-tour").filter({ hasText: question });
const selection = (page: Page) => page.locator(".react-flow__node.selected");
const attendrePost = (page: Page, chemin: string) =>
  page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === chemin);

async function sansDebordement(page: Page, zone = page.getByRole("main")) {
  await page.evaluate(() => document.fonts.ready);
  for (const element of [page.locator("html"), zone]) {
    await expect.poll(() => element.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function discussion(page: Page, espace: string, fil: string): Promise<Discussion> {
  const r = await page.request.get(api, { params: { espace, fil } });
  expect(r.ok()).toBe(true);
  return r.json();
}

async function envoyer(page: Page, question: string) {
  await message(page).fill(question);
  const post = attendrePost(page, api);
  await bouton(page, "Envoyer").click();
  const r = await post;
  expect(r.ok()).toBe(true);
  const envoi = r.request().postDataJSON() as Envoi;
  const recu = await r.json() as Recu;
  expect(envoi).toMatchObject({ question, operation_id: expect.stringMatching(/\S/) });
  await expect(page).toHaveURL(u => u.searchParams.get("vue") === "conversations" && u.searchParams.get("fil") === recu.fil);
  await expect(tour(page, question)).toContainText("FACTICE", { timeout: 30_000 });
  return { envoi, recu };
}

const actions = {
  tache: { ouvrir: "Créer une tâche", confirmer: "Créer la tâche", voir: "Voir la tâche", titre: "Tester le parcours mobile" },
  decision: { ouvrir: "Retenir une décision", confirmer: "Enregistrer la décision", voir: "Voir la décision", titre: "Priorité au mobile" },
};
const contenu = "Vérifier la navigation au clavier sur un écran étroit.";

async function preparerCarte(page: Page, article: Locator, nature: Nature) {
  const action = actions[nature];
  await bouton(article, action.ouvrir).click();
  const dialogue = page.getByRole("dialog", { name: action.ouvrir, exact: true });
  await dialogue.getByRole("textbox", { name: "Titre" }).fill(action.titre);
  await dialogue.getByRole("textbox", { name: "Contenu" }).fill(contenu);
  await sansDebordement(page, dialogue);
  return dialogue;
}

for (const largeur of [390, 320]) {
  test(`démo à ${largeur} px, mention et carte jointe hors ligne puis conversion sur le Board`, async ({ page }) => {
    const appels: string[] = [];
    page.on("request", r => {
      const chemin = new URL(r.url()).pathname;
      if (chemin.startsWith("/api/")) appels.push(chemin);
    });
    await page.setViewportSize({ width: largeur, height: 844 });
    await page.goto("/v2/?vue=conversations&demo=1");
    await expect(page.getByRole("heading", { level: 1, name: "Conversations", exact: true })).toBeVisible();
    await expect(page.getByText("Un accueil plus humain", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await sansDebordement(page);
    await page.context().setOffline(true);
    await bouton(page, "Nouvelle conversation").click();
    await expect(page).toHaveURL(u => u.searchParams.get("fil") === "nouveau");
    const champ = message(page);
    const role = largeur === 390 ? "Conception" : "Qualité";
    if (largeur === 390) {
      await bouton(page, "Mentionner un agent").click();
      for (const nom of ["Recherche", "Conception", "Rédaction", "Qualité"]) await expect(bouton(page, nom)).toBeVisible();
      await bouton(page, role).click();
    } else {
      await champ.pressSequentially("@qua");
      await expect(bouton(page, role)).toBeVisible();
      await champ.press("Enter");
      await expect(champ).toBeFocused();
      await expect(champ).not.toHaveValue(/@qua/i);
    }
    await expect(page.locator(".cv-tour")).toHaveCount(0);
    await bouton(page, "Joindre une carte").click();
    const pieces = page.getByRole("dialog", { name: "Joindre une carte" });
    await pieces.getByRole("searchbox").fill("Note de cadrage");
    await sansDebordement(page, pieces);
    await pieces.getByRole("button", { name: /^Note de cadrage/ }).click();
    await expect(pieces).toBeHidden();
    const question = "Que faut-il vérifier avant de publier cet accueil sur mobile ?";
    await champ.fill(question);
    await bouton(page, "Envoyer").click();
    const article = tour(page, question);
    await expect(article).toContainText(role);
    await expect(article).toContainText("Note de cadrage");
    await sansDebordement(page);
    const nature = largeur === 390 ? "decision" : "tache";
    const action = actions[nature];
    const dialogue = await preparerCarte(page, article, nature);
    await bouton(dialogue, action.confirmer).click();
    await expect(dialogue).toBeHidden();
    await expect(bouton(article, action.voir)).toBeVisible();
    // Les ressources locales du Board peuvent être chargées à la première visite.
    await page.context().setOffline(false);
    await bouton(article, action.voir).click();
    await expect(page).toHaveURL(u => u.searchParams.get("vue") === "board" && !u.searchParams.has("fil"));
    await expect(selection(page)).toContainText(action.titre);
    expect(appels).toEqual([]);
  });
}

test("discuter d’une note, conserver la réponse et retrouver le fil depuis la tâche", async ({ page }) => {
  await ouvrir(page);
  const note = await page.request.post("/api/v2/objets", {
    headers: { "X-Jarvis-Studio": "1" },
    data: { type: "note", meta: { titre: "Recette mobile" }, contenu: "Écran de 320 pixels.", analyser: false,
      x: 200, y: 160, largeur: 408, hauteur: 320 },
  });
  expect(note.ok()).toBe(true);
  const id = (await note.json()).objet_id;
  await page.reload();
  await page.locator(`.react-flow__node[data-id="${id}"] .entete`).click();
  const fiche = page.getByRole("dialog", { name: "Fiche de la carte" });
  await bouton(page, "Ouvrir la fiche").click();
  await bouton(fiche, "En discuter").click();
  await bouton(page, "Mentionner un agent").click();
  await bouton(page, "Rédaction").click();
  const question = "Rédige un critère de validation pour cet écran.";
  const { envoi, recu } = await envoyer(page, question);
  expect(envoi).toMatchObject({ espace: "accueil", fil: null, role: "redaction",
    sources: [{ id, version: 1, titre: "Recette mobile", extrait: expect.stringContaining("Écran de 320 pixels.") }] });
  const article = tour(page, question);
  let conversions = 0;
  page.on("request", r => {
    if (r.method() === "POST" && new URL(r.url()).pathname === api + "/carte") conversions++;
  });
  await preparerCarte(page, article, "decision");
  await page.keyboard.press("Escape");
  await expect(bouton(article, "Retenir une décision")).toBeVisible();
  expect(conversions).toBe(0);

  const cartes: Partial<Record<Nature, string>> = {};
  for (const nature of ["tache", "decision"] as const) {
    const action = actions[nature];
    const dialogue = await preparerCarte(page, article, nature);
    const post = attendrePost(page, api + "/carte");
    await bouton(dialogue, action.confirmer).click();
    const r = await post;
    expect(r.ok()).toBe(true);
    expect(r.request().postDataJSON()).toMatchObject({ espace: envoi.espace, tour: recu.id, nature,
      titre: action.titre, contenu, operation_id: expect.stringMatching(/\S/) });
    cartes[nature] = (await r.json()).objet_id;
    await expect(dialogue).toBeHidden();
    await expect(bouton(article, action.voir)).toBeVisible();
  }
  expect(conversions).toBe(2);
  const etat = await discussion(page, envoi.espace, recu.fil);
  expect(etat.tours).toHaveLength(1);
  expect(etat.tours[0]).toMatchObject({ ...recu, question, statut: "SUCCEEDED", role: envoi.role, sources: envoi.sources,
    tache_id: cartes.tache, decision_id: cartes.decision, reponse: expect.stringContaining("FACTICE") });
  const board = await page.request.get("/api/v2/board");
  expect(board.ok()).toBe(true);
  const { objets } = await board.json() as EtatBoard;
  for (const nature of ["tache", "decision"] as const) {
    expect(objets.find(o => o.id === cartes[nature])).toMatchObject({ type: nature === "tache" ? "tache" : "note",
      contenu, mission_id: null, meta: { titre: actions[nature].titre, origine: "conversation", tour_id: recu.id, conversation_id: recu.fil, nature } });
  }
  await page.reload();
  await expect(bouton(article, "Voir la décision")).toBeVisible();
  await bouton(article, "Voir la tâche").click();
  await expect(selection(page)).toHaveAttribute("data-id", cartes.tache!);
  await bouton(page, "Ouvrir la fiche").click();
  await bouton(fiche, "Terminer la tâche").click();
  await bouton(fiche, "Rouvrir la tâche").click();
  await expect(bouton(fiche, "Terminer la tâche")).toBeVisible();
  await bouton(fiche, "Conversation d’origine").click();
  await expect(page).toHaveURL(u => u.searchParams.get("fil") === recu.fil && u.searchParams.get("tour") === recu.id);
  await expect(bouton(article, "Voir la tâche")).toBeVisible();
});

test("deux échanges conservent le même fil et restent privés au projet après rechargement", async ({ page }) => {
  await ouvrir(page);
  await bouton(page.getByRole("navigation", { name: "Sections" }), "Conversations").click();
  await bouton(page, "Nouvelle conversation").click();
  const premier = await envoyer(page, "Identifier les sources du dossier Liseron.");
  const suite = await envoyer(page, "Résumer les éléments à confirmer.");
  const { fil } = premier.recu;
  expect(suite.envoi.fil).toBe(fil);
  expect(suite.recu.fil).toBe(fil);
  expect(suite.recu.id).not.toBe(premier.recu.id);
  await page.reload();
  await expect(page.locator(".cv-tour")).toHaveCount(2);
  await expect(tour(page, premier.envoi.question)).toContainText("FACTICE");
  await expect(tour(page, suite.envoi.question)).toContainText("FACTICE");

  const espace = "Autre-projet";
  const lecture = page.waitForResponse(r => {
    const u = new URL(r.url());
    return u.pathname === api && u.searchParams.get("espace") === espace && u.searchParams.get("fil") === fil;
  });
  await page.goto(`/v2/?vue=conversations&espace=${espace}&fil=${fil}`);
  const refus = await lecture;
  expect(refus.status()).toBe(404);
  expect(await refus.text()).not.toContain("Liseron");
  await expect(page.getByRole("main")).not.toContainText("Liseron");
  await expect(page.locator(".cv-tour")).toHaveCount(0);
});

test("un reçu perdu après enregistrement permet de réessayer sans doubler le message ni la mission", async ({ page }) => {
  await ouvrir(page);
  const espace = "Reprise-discussion";
  await page.goto(`/v2/?vue=conversations&espace=${espace}&fil=nouveau`);
  const envois: Envoi[] = [];
  const recus: Recu[] = [];
  await page.route("**/api/v2/conversations", async route => {
    if (route.request().method() !== "POST") return route.continue();
    envois.push(route.request().postDataJSON());
    const r = await route.fetch();
    expect(r.ok()).toBe(true);
    recus.push(await r.json());
    if (recus.length === 1) return route.abort("failed");
    await route.fulfill({ response: r });
  });
  const question = "Quelles étapes restent à documenter ?";
  await message(page).fill(question);
  await bouton(page, "Envoyer").click();
  await expect(page.getByRole("alert")).toContainText("Connexion interrompue");
  await expect(message(page)).toHaveValue(question);
  await bouton(page, "Envoyer").click();
  await expect(tour(page, question)).toContainText("FACTICE", { timeout: 30_000 });
  expect(envois).toHaveLength(2);
  expect(envois[0]?.operation_id).toMatch(/\S/);
  expect(envois[1]).toEqual(envois[0]);
  expect(recus[1]).toEqual(recus[0]);
  const etat = await discussion(page, espace, recus[0]!.fil);
  expect(etat.tours).toHaveLength(1);
  expect(etat.tours[0]).toMatchObject({ ...recus[0], question });
});

test("les extraits sont relus et les réglages de confidentialité restent propres au fil", async ({ page }) => {
  await ouvrir(page);
  const espace = "Contexte-discussion";
  const titre = "Plan de diffusion";
  const note = await page.request.post("/api/v2/objets", {
    headers: { "X-Jarvis-Studio": "1" },
    data: { espace, type: "note", contenu: "Brouillon privé à écarter.", meta: { titre }, analyser: false },
  });
  expect(note.ok()).toBe(true);
  await page.goto("/v2/?vue=conversations&fil=nouveau&espace=" + espace);
  await bouton(page, "Joindre une carte").click();
  await page.getByRole("dialog").getByRole("button", { name: /Plan de diffusion/ }).click();
  await bouton(page, "Contexte et réglages").click();
  const options = page.getByRole("dialog", { name: "Contexte et réglages" });
  await options.getByRole("checkbox").uncheck();
  await options.getByLabel("Extrait transmis").fill("Uniquement le passage relu.");
  await bouton(options, "Terminé").click();
  const a = await envoyer(page, "Quelles données sont disponibles ?");
  expect(a.envoi.sources[0]?.extrait).toBe("Uniquement le passage relu.");
  expect(JSON.stringify(a.envoi)).not.toContain("Brouillon privé");
  const b = await envoyer(page, "Étudie une deuxième piste.");
  expect(b.envoi).toMatchObject({ fil: a.recu.fil, contexte: "", sources: [] });
  await bouton(page, "Contexte et réglages").click();
  await expect(options.getByRole("checkbox")).not.toBeChecked();
  await options.getByRole("checkbox").check();
  await options.locator("summary").click();
  await expect(options.locator("pre")).toContainText(a.envoi.question);
  await bouton(options, "Terminé").click();
  await bouton(page, "Nouvelle conversation").click();
  await expect(page.locator(".cv-tour")).toHaveCount(0);
  await bouton(page, "Contexte et réglages").click();
  await expect(options.locator("pre")).toHaveCount(0);
});
