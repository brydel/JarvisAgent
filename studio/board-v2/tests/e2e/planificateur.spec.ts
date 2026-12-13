import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Inspection } from "../../src/api";
import type { EtatAutomatisations } from "../../src/automatisations/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const demo = "/v2/?demo=1&vue=board";
const api = "/api/v2/automatisations";
const titre = "Planifier avec Roseline";
const initial = "Préparer le lancement de Roseline";
const objectif = "Comparer les offres, puis rédiger une synthèse et vérifier les chiffres";
const redaction = "Rédige deux paragraphes et conclus par le coût annuel en dollars canadiens.";
const roles = ["Recherche", "Rédaction", "Qualité"];
const dialogue = (page: Page) => page.locator("dialog.ra-dialogue[open]");
const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const demande = (page: Page) => dialogue(page).getByRole("textbox", { name: "Décris ton objectif" });

async function dimensions(page: Page) {
  const d = dialogue(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), d, ...await d.locator(".ro-schema").all()]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function proposer(page: Page) {
  const d = dialogue(page);
  await expect(d).toHaveAccessibleName(titre);
  await demande(page).fill(objectif);
  await bouton(d, "Proposer un plan").click();
  const vagues = d.locator(".ro-schema .ro-rangee");
  await expect(vagues).toHaveCount(3);
  await expect(vagues.locator("strong")).toHaveText(roles);
  await dimensions(page);
}

async function appliquer(page: Page) {
  const d = dialogue(page);
  await bouton(d, "Utiliser ce plan").click();
  await expect(d).toHaveAccessibleName("Chef d’orchestre");
  await expect(bouton(d, "Par vague")).toHaveAttribute("aria-pressed", "true");
  await expect(d.getByRole("textbox", { name: "Objectif", exact: true })).toHaveValue(objectif);
  await expect(bouton(d, "Préparer")).toHaveCount(0);
}

async function personnaliser(page: Page) {
  const d = dialogue(page);
  const consignes: string[] = [];
  for (const role of roles) {
    await bouton(d, "Configurer " + role).click();
    const champ = d.getByRole("textbox", { name: "Consigne de " + role });
    await expect(champ).toHaveValue(/\S/);
    if (role === "Rédaction") await champ.fill(redaction);
    consignes.push(await champ.inputValue());
    await bouton(d, "Pilotage").click();
  }
  expect(new Set(consignes).size).toBe(roles.length);
  return consignes;
}

async function verifierDocument(page: Page, indice: number, consigne: string) {
  const d = dialogue(page);
  await expect(d.getByRole("status")).toHaveText("Valider la vague " + (indice + 1), { timeout: 20_000 });
  const document = d.getByLabel("Document à valider pour " + roles[indice], { exact: true });
  await expect(document).toContainText(consigne);
  await expect(document).toContainText("Source · note");
  await expect(document).not.toContainText("<<<");
  if (indice) await expect(document).toContainText("Livrable · " + roles[indice - 1]);
  await bouton(d, "Voir le texte exact").click();
  await expect(document).toContainText("<<<SOURCE · note");
  const brut = (await document.textContent())!;
  expect(brut.split("\n").filter(l => l.startsWith("Consigne · "))).toEqual(["Consigne · " + consigne]);
  await bouton(d, "Revenir à l’aperçu").click();
  await expect(document).toContainText(consigne);
  return brut;
}

for (const width of [320, 390, 1440]) {
  test(`Démo à ${width} px, de la demande aux trois livrables sans requête API`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    const appels: string[] = [];
    page.on("request", r => {
      if (new URL(r.url()).pathname.startsWith("/api/")) appels.push(r.url());
    });
    await page.goto(demo + "&planifier=1");
    await expect(demande(page)).toHaveValue(initial);
    await dimensions(page);
    await page.context().setOffline(true);
    const d = dialogue(page);
    await proposer(page);
    await appliquer(page);
    const consignes = await personnaliser(page);
    await dimensions(page);
    await bouton(d, "Enregistrer").click();
    await bouton(d, "Préparer").click();
    for (const [i, consigne] of consignes.entries()) {
      await verifierDocument(page, i, consigne);
      await dimensions(page);
      await bouton(d, "Approuver la vague").click();
    }
    await expect(d.getByRole("status")).toHaveText("Parcours terminé");
    await expect(d.getByLabel("Livrable de Qualité")).toContainText("Qualité · Exemple simulé");
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(page).not.toHaveURL(/planifier=/);
    expect(appels).toEqual([]);
  });
}

test("Replanifier depuis l’orchestre rétablit la validation manuelle et permet d’annuler", async ({ page }) => {
  await page.goto(demo + "&orchestre=1");
  const d = dialogue(page);
  await bouton(d, "Parcours entier").click();
  await bouton(d, "Planifier").click();
  await expect(demande(page)).toHaveValue(initial);
  await proposer(page);
  await bouton(d, "Ajuster la demande").click();
  await expect(demande(page)).toHaveValue(objectif);
  await demande(page).fill(objectif + " pour le comité");
  await bouton(d, "Proposer un plan").click();
  await bouton(d, "Utiliser ce plan").click();
  await expect(bouton(d, "Par vague")).toHaveAttribute("aria-pressed", "true");
  await bouton(d, "Parcours").click();
  const champ = d.getByRole("textbox", { name: "Objectif", exact: true });
  const declencheur = d.getByRole("combobox", { name: "Déclencheur" });
  await expect(champ).toHaveValue(objectif + " pour le comité");
  await expect(declencheur).toHaveValue("manuel");
  await bouton(d, "Annuler").click();
  await expect(champ).toHaveValue(initial);
  await expect(declencheur).toHaveValue("priorite");
});

test("Une demande à préciser peut être corrigée au clavier sans lancement ni enregistrement", async ({ page }) => {
  await page.goto(demo + "&planifier=1");
  const d = dialogue(page);
  const champ = demande(page);
  await champ.fill("x".repeat(161));
  await expect(bouton(d, "Proposer un plan")).toBeDisabled();
  await expect(d.getByRole("alert")).toContainText("160");
  await champ.fill("Pour demain");
  await champ.press("Control+Enter");
  await expect(d.getByRole("alert")).toBeVisible();
  await expect(bouton(d, "Utiliser ce plan")).toHaveCount(0);
  await champ.fill("Comparer les offres et rédiger une synthèse avant de publier en ligne");
  await champ.press("Control+Enter");
  await expect(d.locator(".ro-schema .ro-rangee strong")).toHaveText(["Recherche", "Rédaction"]);
  await expect(d.getByText(/actions externes/)).toBeVisible();
  await bouton(d, "Détail Recherche").click();
  await expect(d.getByText(/« Comparer les offres »/)).toBeVisible();
  await page.keyboard.press("Escape");
  await bouton(d, "Rester").click();
  await expect(bouton(d, "Utiliser ce plan")).toBeEnabled();
  await page.keyboard.press("Escape");
  await bouton(d, "Quitter").click();
  await expect(d).toBeHidden();
});

test("Le menu de la carte et la palette donnent accès au planificateur", async ({ page }) => {
  await page.goto(demo);
  const note = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  await note.hover();
  await bouton(note, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: titre, exact: true }).click();
  await expect(dialogue(page)).toHaveAccessibleName(titre);
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  await expect(demande(page)).toHaveValue(initial);
  await page.goto(demo);
  await expect(note).toBeVisible();
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill(titre);
  await recherche.press("Enter");
  await expect(dialogue(page)).toHaveAccessibleName(titre);
  await expect(page).toHaveURL(/planifier=1/);
});

test("Serveur isolé, aucune écriture avant enregistrement puis une consigne par rôle effectivement exécutée", async ({ page }) => {
  await ouvrir(page);
  const note = await page.request.post("/api/v2/objets", { headers: { "X-Jarvis-Studio": "1" }, data: {
    type: "note", meta: { titre: "Abonnements" }, contenu: "Offre A à 15 $ et offre B à 20 $ par mois.", analyser: false,
  } });
  expect(note.ok()).toBe(true);
  const id: string = (await note.json()).objet_id;
  const ecritures: string[] = [];
  page.on("request", r => {
    const chemin = new URL(r.url()).pathname;
    if (chemin.startsWith("/api/") && !["GET", "HEAD"].includes(r.method())) ecritures.push(chemin);
  });
  await page.goto("/v2/?vue=board&planifier=1&carte=" + id);
  const d = dialogue(page);
  await proposer(page);
  await appliquer(page);
  const consignes = await personnaliser(page);
  expect(ecritures).toEqual([]);

  async function envoyer(nom: string) {
    const reponse = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
    await bouton(d, nom).click();
    const r = await reponse;
    expect(r.status()).toBe(200);
    return r.request().postDataJSON();
  }
  async function lire() {
    const r = await page.request.get(api + "?espace=accueil");
    expect(r.ok()).toBe(true);
    const etat: EtatAutomatisations = await r.json();
    const executions = etat.executions.filter(e => e.plan.source_id === id);
    expect(executions).toHaveLength(1);
    return executions[0]!;
  }
  const envoi = await envoyer("Enregistrer");
  expect(envoi).toMatchObject({ action: "enregistrer", version: 0, plan: {
    source_id: id, declencheur: "manuel", roles: ["recherche", "redaction", "qualite"],
    orchestre: { autonomie: "vague", consignes: { recherche: consignes[0], redaction, qualite: consignes[2] } },
  } });
  expect(ecritures).toEqual([api]);
  expect((await envoyer("Préparer")).action).toBe("preparer");
  const textes = [];
  for (const [i, role] of (["recherche", "redaction", "qualite"] as const).entries()) {
    const brut = await verifierDocument(page, i, consignes[i]!);
    const e = await lire();
    expect(e.missions).toHaveLength(i);
    expect(e.orchestration?.documents).toEqual({ [role]: brut });
    textes.push(brut);
    expect(await envoyer("Approuver la vague")).toMatchObject({
      action: "approuver_vague", id: e.id, version: e.version, continu: false,
    });
  }
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20_000 });
  const fin = await lire();
  expect(fin.missions).toHaveLength(3);
  for (const [i, mid] of fin.missions.entries()) {
    const reponse = await page.request.get("/api/missions/" + mid + "/inspection");
    expect(reponse.ok()).toBe(true);
    const mission: Inspection = await reponse.json();
    expect(mission.taches.map(t => t.travail?.document)).toEqual([textes[i]]);
  }
});

test("Changer la source garde la demande et les réglages limitent les tâches et les essais", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(demo + "&planifier=1");
  const d = dialogue(page);
  const texte = "Analyser les besoins et proposer une solution puis rédiger la note";
  await demande(page).fill(texte);
  await bouton(d, "Carte source").click();
  const sources = page.getByRole("dialog", { name: "Carte source", exact: true });
  await sources.getByRole("button", { name: /Décisions de conception/ }).click();
  await expect(demande(page)).toHaveValue(texte);
  await d.getByText("Réglages du plan").click();
  await bouton(d, "1").click();
  await d.getByRole("checkbox", { name: "Prévoir des reprises en cas d’échec" }).uncheck();
  await dimensions(page);
  await bouton(d, "Proposer un plan").click();
  await expect(d.locator(".ro-source")).toHaveText("Décisions de conception");
  await expect(d.locator(".ro-rangee")).toHaveCount(3);
  await expect(d.locator(".rp-bilan")).toContainText("3 essais max.");
  await bouton(d, "Utiliser ce plan").click();
  await expect(d.locator(".ro-compteur strong")).toHaveText(["1", "3"]);
  await bouton(d, "Enregistrer").click();
  await bouton(d, "Préparer").click();
  await expect(d.locator(".ro-document")).toContainText("L’accueil montre la progression");
  await expect(d.locator(".ro-document")).not.toContainText("Afficher le Board dès l’ouverture");
});
