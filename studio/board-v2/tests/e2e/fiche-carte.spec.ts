import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const onglet = (fiche: Locator, name: string) => fiche.getByRole("tab", { name, exact: true });
const carte = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

async function ouvrirFiche(page: Page) {
  const selection = page.getByRole("toolbar", { name: "Sélection", exact: true });
  await bouton(selection, "Ouvrir la fiche").click();
  const fiche = page.getByRole("dialog", { name: "Fiche de la carte", exact: true });
  await expect(fiche).toBeVisible();
  return fiche;
}

async function lireBoard(page: Page): Promise<EtatBoard> {
  const reponse = await page.request.get("/api/v2/board");
  expect(reponse.ok()).toBe(true);
  return reponse.json();
}

async function ouvrirDemo(page: Page, largeur: number, selection = "") {
  const appels: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.startsWith("/api/")) appels.push(chemin);
  });
  await page.setViewportSize({ width: largeur, height: 844 });
  await page.goto("/v2/?demo=1&vue=board" + (selection ? "&carte=" + selection : ""));
  return appels;
}

async function verifierLargeur(page: Page, dialogue: Locator) {
  await page.evaluate(() => document.fonts.ready);
  for (const zone of [page.locator("html"), dialogue]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function creerCalendrier(page: Page): Promise<string> {
  await ouvrir(page);
  const creation = await page.request.post("/api/v2/objets", {
    headers: { "X-Jarvis-Studio": "1" },
    data: { type: "note", meta: { titre: "Calendrier" }, contenu: "Lundi matin", analyser: false,
      x: 200, y: 160, largeur: 408, hauteur: 320 },
  });
  expect(creation.ok()).toBe(true);
  return (await creation.json()).objet_id;
}

test("enregistrer et restaurer une note ne charge ses versions qu’à la demande et ne lance aucune mission", async ({ page }) => {
  const id = await creerCalendrier(page);
  const contenu = async () => (await lireBoard(page)).objets.find(o => o.id === id)?.contenu;
  const lectures: string[] = [];
  const lancements: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.endsWith("/versions")) lectures.push(chemin);
    if (requete.method() === "POST" && /\/(missions|contextualiser)$/.test(chemin)) lancements.push(chemin);
  });

  await page.reload();
  const note = carte(page, id);
  await note.locator(".entete").click();
  const fiche = await ouvrirFiche(page);
  await bouton(fiche, "Modifier le texte").click();
  const texte = fiche.getByRole("textbox", { name: "Contenu de la carte" });
  await expect(texte).toHaveValue("Lundi matin");
  await texte.fill("Vendredi soir");
  await bouton(fiche, "Enregistrer").click();
  await expect.poll(contenu).toBe("Vendredi soir");
  await expect(note).toContainText("Vendredi soir");
  expect(lectures).toEqual([]);

  await onglet(fiche, "Versions").click();
  await bouton(fiche, "Version 1").click();
  expect(lectures).toContain(`/api/v2/objets/${id}/versions`);
  await expect(fiche.locator("del").first()).toBeVisible();
  await expect(fiche.locator("ins").first()).toBeVisible();
  await bouton(fiche, "Restaurer cette version").click();
  const confirmer = bouton(fiche, "Confirmer la restauration");
  await expect(confirmer).toBeVisible();
  expect(await contenu()).toBe("Vendredi soir");
  await confirmer.click();
  await expect.poll(contenu).toBe("Lundi matin");
  await expect(note).toContainText("Lundi matin");
  await page.keyboard.press("Escape");
  await expect(fiche).toBeHidden();
  await page.reload();
  await expect(note).toContainText("Lundi matin");
  const apres = await lireBoard(page);
  expect(apres.objets).toEqual([expect.objectContaining({ id, contenu: "Lundi matin", mission_id: null })]);
  expect(lancements).toEqual([]);
});

test("à 390 px, le commentaire sur une image devient un contexte de mission sans envoi", async ({ page }) => {
  const appels = await ouvrirDemo(page, 390);
  await carte(page, "BO-demo-image").click({ position: { x: 95, y: 68 } });
  const fiche = await ouvrirFiche(page);
  await onglet(fiche, "Discussion").click();
  const commentaire = "Conserver le ciel rose et recadrer la montagne.";
  await fiche.getByRole("textbox", { name: "Nouveau commentaire" }).fill(commentaire);
  await bouton(fiche, "Commenter").click();
  await expect(fiche.getByText(commentaire, { exact: true })).toBeVisible();
  await verifierLargeur(page, fiche);
  await bouton(fiche, "Préparer une mission avec ce commentaire").click();
  const mission = page.getByRole("dialog", { name: "Préparer une mission" });
  await expect(mission.locator("textarea[name=contexte]")).toHaveValue(/Conserver le ciel rose et recadrer la montagne\./);
  await verifierLargeur(page, mission);
  await page.keyboard.press("Escape");
  await expect(mission).toBeHidden();
  await expect(page.locator(".react-flow__node-note").filter({ hasText: "Mission (démo)" })).toHaveCount(0);
  expect(appels).toEqual([]);
});

test("à 320 px, la mémoire et les versions précédentes de la note restent dans la fiche", async ({ page }) => {
  const appels = await ouvrirDemo(page, 320, "BO-demo-note");
  await expect(carte(page, "BO-demo-note")).toHaveClass(/selected/);
  const fiche = await ouvrirFiche(page);
  const memoire = onglet(fiche, "Mémoire");
  await memoire.click();
  await expect(memoire).toHaveAttribute("aria-selected", "true");
  await verifierLargeur(page, fiche);
  await onglet(fiche, "Versions").click();
  await expect(bouton(fiche, "Version 2")).toBeVisible();
  await expect(bouton(fiche.getByRole("tabpanel"), "Version 3")).toHaveCount(0);
  await bouton(fiche, "Version 1").click();
  await expect(fiche.locator("ins").first()).toBeVisible();
  await expect(fiche.locator("del").first()).toBeVisible();
  await verifierLargeur(page, fiche);
  await bouton(fiche, "Restaurer cette version").click();
  await bouton(fiche, "Confirmer la restauration").click();
  await expect(memoire).toHaveAttribute("aria-selected", "true");
  await expect(fiche.getByRole("heading", { name: "Note de cadrage" })).toBeFocused();
  await expect(bouton(fiche, "Version 4")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fiche).toBeHidden();
  expect(appels).toEqual([]);
});

test("Ctrl+Entrée ouvre la fiche et un conflit conserve le brouillon jusqu’à sa reprise explicite", async ({ page }) => {
  const id = await creerCalendrier(page);
  await page.reload();
  const note = carte(page, id);
  await note.locator(".entete").click();
  await expect(note).toHaveClass(/selected/);
  await page.keyboard.press("Control+Enter");
  const fiche = page.getByRole("dialog", { name: "Fiche de la carte", exact: true });
  await bouton(fiche, "Modifier le texte").click();
  const texte = fiche.getByRole("textbox", { name: "Contenu de la carte" });
  const enregistrer = bouton(fiche, "Enregistrer");
  const brouillon = "Mardi après-midi";
  const externe = "Mercredi matin";
  await texte.fill(brouillon);

  // Le second auteur écrit pendant le premier envoi. Le serveur tranche le conflit.
  const chemin = `/api/v2/objets/${id}/texte`;
  await page.route(chemin, async route => {
    const { espace, version } = route.request().postDataJSON();
    const concurrent = await page.request.post(chemin, {
      headers: { "X-Jarvis-Studio": "1" },
      data: { espace, version, contenu: externe },
    });
    expect(concurrent.ok()).toBe(true);
    await route.continue();
  }, { times: 1 });
  const reponse = () => page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === chemin);
  const conflit = reponse();
  await enregistrer.click();
  expect((await conflit).status()).toBe(409);
  await expect(texte).toHaveValue(brouillon);
  await expect(fiche.getByText(externe, { exact: true })).toBeVisible();
  await expect(enregistrer).toBeDisabled();
  const courante = async () => (await lireBoard(page)).objets.find(o => o.id === id)!;
  const distante = await courante();
  expect(distante.contenu).toBe(externe);

  await bouton(fiche, "Reprendre mon brouillon sur cette version").click();
  await expect(texte).toHaveValue(brouillon);
  await expect(enregistrer).toBeEnabled();
  expect((await courante()).contenu).toBe(externe);
  const reprise = reponse();
  await enregistrer.click();
  const resultat = await reprise;
  expect(resultat.ok()).toBe(true);
  expect(resultat.request().postDataJSON()).toMatchObject({ version: distante.version, contenu: brouillon });
  await expect(note).toContainText(brouillon);
  expect((await courante()).contenu).toBe(brouillon);
});

test("les brouillons de discussion restent distincts quand on parcourt des fiches liées", async ({ page }) => {
  const appels = await ouvrirDemo(page, 1440, "BO-demo-note");
  const fiche = await ouvrirFiche(page);
  const titre = fiche.getByRole("heading", { level: 2 });
  const champ = fiche.getByRole("textbox", { name: "Nouveau commentaire" });
  const ouvrirDocument = async () => {
    await onglet(fiche, "Mémoire").click();
    await fiche.getByRole("button", { name: /Cadre du projet.*Plan produit/ }).click();
    await expect(titre).toHaveText("Plan produit v1.0.pdf");
    await onglet(fiche, "Discussion").click();
  };
  const pourNote = "Préciser les critères de réussite.";
  const pourDocument = "Ajouter une légende au schéma.";
  await expect(titre).toHaveText("Note de cadrage");
  await onglet(fiche, "Discussion").click();
  await champ.fill(pourNote);
  await ouvrirDocument();
  await expect(champ).toHaveValue("");
  await champ.fill(pourDocument);
  await bouton(fiche, "Fiche précédente").click();
  await expect(titre).toHaveText("Note de cadrage");
  await onglet(fiche, "Discussion").click();
  await expect(champ).toHaveValue(pourNote);
  await ouvrirDocument();
  await expect(champ).toHaveValue(pourDocument);
  expect(appels).toEqual([]);
});

test("le panneau et la fiche partagent le brouillon et le compteur en démo", async ({ page }) => {
  const appels = await ouvrirDemo(page, 1440, "BO-demo-note");
  const panneau = page.getByRole("complementary", { name: "Panneau contextuel" });
  const ongletFil = panneau.getByRole("tab", { name: /Commentaires/ });
  await expect(carte(page, "BO-demo-note")).toHaveClass(/selected/);
  await ongletFil.click();
  const zone = panneau.getByRole("textbox", { name: "Nouveau commentaire" });
  const texte = "À relire avec l’équipe.";
  await zone.fill(texte);
  const fiche = await ouvrirFiche(page);
  await onglet(fiche, "Discussion").click();
  await expect(fiche.getByRole("textbox")).toHaveValue(texte);
  await bouton(fiche, "Commenter").click();
  await expect(fiche.getByText(texte, { exact: true })).toBeVisible();
  await bouton(fiche, "Fermer la fiche").click();
  await expect(zone).toHaveValue("");
  await expect(ongletFil.locator(".compte")).toHaveText("1");
  await expect(panneau.getByText(texte, { exact: true })).toBeVisible();
  expect(appels).toEqual([]);
});
