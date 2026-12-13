import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Inspection } from "../../src/api";
import type { EtatAutomatisations, EtatRegistre } from "../../src/automatisations/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const api = "/api/v2/automatisations";
const demo = "/v2/?demo=1&vue=board";
const objectif = "Chiffrer le budget, puis vulgariser le rapport et contrôler les contradictions";
const equipe = [
  { role: "recherche", nom: "Recherche", competence: "chiffrer", titre: "Chiffrer le projet" },
  { role: "redaction", nom: "Rédaction", competence: "vulgariser", titre: "Adapter au public" },
  { role: "qualite", nom: "Qualité", competence: "coherence", titre: "Contrôler la cohérence" },
] as const;
const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const registre = (page: Page) => page.getByRole("dialog", { name: "Registre de compétences", exact: true });
const orchestre = (page: Page) => page.getByRole("dialog", { name: "Chef d’orchestre", exact: true });
const memoire = (page: Page) => page.getByRole("dialog", { name: "Mémoire contextuelle", exact: true });

async function proposer(page: Page) {
  const r = registre(page);
  await r.getByLabel("Objectif du registre").fill(objectif);
  await bouton(r, "Proposer une équipe").click();
  for (const { nom, titre } of equipe) {
    await bouton(r, nom).click();
    await expect(bouton(r, nom)).toHaveAttribute("aria-pressed", "true");
    await expect(bouton(r, titre)).toHaveAttribute("aria-pressed", "true");
  }
}

async function verifierDimensions(page: Page) {
  const r = registre(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(r).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), r]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const debordements = await r.locator("button:visible, summary:visible").evaluateAll(elements =>
    elements.filter(el => {
      const boite = el.getBoundingClientRect();
      return boite.left < -1 || boite.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1;
    }).map(el => el.textContent));
  expect(debordements).toEqual([]);
}

async function validerVagues(page: Page) {
  const d = page.locator("dialog.ra-dialogue[open]");
  await bouton(orchestre(page), "Préparer").click();
  const documents: string[] = [];
  for (const [index, { nom, titre }] of equipe.entries()) {
    await expect(d.getByRole("status")).toHaveText("Valider la vague " + (index + 1), { timeout: 20_000 });
    await bouton(d, "Voir le texte exact").click();
    const texte = d.getByLabel("Document à valider pour " + nom);
    await expect(texte).toContainText("Compétence · " + titre + " — ");
    await expect(texte).not.toContainText("<<<MÉMOIRE");
    if (index) await expect(texte).toContainText("<<<LIVRABLE · " + equipe[index - 1]!.nom);
    documents.push((await texte.textContent())!);
    await bouton(d, "Approuver la vague").click();
  }
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20_000 });
  return documents;
}

for (const width of [320, 390, 1440]) {
  test(`Registre hors ligne à ${width} px, trois spécialités du brouillon aux simulations`, async ({ page }) => {
    const appels: string[] = [];
    page.on("request", r => {
      if (new URL(r.url()).pathname.startsWith("/api/")) appels.push(r.url());
    });
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    await page.goto(demo + "&registre=1");
    const r = registre(page), m = memoire(page), o = orchestre(page);
    await expect(r.getByLabel("Objectif du registre")).toBeVisible();
    await page.context().setOffline(true);
    await verifierDimensions(page);
    await proposer(page);
    await verifierDimensions(page);
    await bouton(r, "Choisir les sources").click();
    await expect(m).toBeVisible();
    await expect(bouton(m, "Conception")).toHaveCount(0);
    for (const { nom, competence } of equipe) {
      await bouton(m, nom).click();
      await expect(m.getByRole("switch", { name: "Activer la compétence" })).toBeChecked();
      await expect(m.getByRole("combobox", { name: "Compétence" })).toHaveValue(competence);
    }
    await bouton(m, "Voir l’orchestre").click();
    await expect(o.getByRole("textbox", { name: "Objectif" })).toHaveValue(objectif);
    await bouton(o, "Enregistrer").click();
    await validerVagues(page);
    await page.getByRole("button", { name: "Voir le parcours", exact: true }).click();
    await bouton(o, "Configurer Rédaction").click();
    await bouton(o, "Registre de compétences").click();
    await expect(bouton(r, "Rédaction")).toHaveAttribute("aria-pressed", "true");
    await expect(bouton(r, "Adapter au public")).toHaveAttribute("aria-pressed", "true");
    await r.getByText("Résultats du projet", { exact: true }).click();
    await expect(r.getByText("Aucun résultat réel. · 1 simulation", { exact: true })).toBeVisible();
    await verifierDimensions(page);
    await page.keyboard.press("Escape");
    await expect(r).toBeHidden();
    await expect(page).not.toHaveURL(/registre=/);
    expect(appels).toEqual([]);
  });
}

test("Les menus de carte et la palette ouvrent le registre, même sur un écran étroit", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const note = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  for (const ouverture of ["actions", "clic droit"]) {
    await page.goto(demo + "&carte=BO-demo-note");
    // Le volet de détails mobile recouvre le bas de la note sélectionnée.
    const position = { x: 90, y: 18 };
    if (ouverture === "actions") {
      await note.hover({ position });
      await bouton(note, "Actions de la carte").click();
    } else await note.click({ button: "right", position });
    const menu = page.getByRole("menu");
    await expect(menu).toBeInViewport({ ratio: 0.99 });
    await menu.getByRole("menuitem", { name: "Registre de compétences", exact: true }).click();
    await expect(registre(page)).toBeVisible();
    await expect(page).toHaveURL(/carte=BO-demo-note/);
    await expect(page).toHaveURL(/registre=1/);
  }
  await page.goto(demo);
  await expect(note).toBeAttached();
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill("skills");
  await recherche.press("Enter");
  await expect(registre(page)).toBeVisible();
  await expect(page).toHaveURL(/registre=1/);
  await page.goto(demo + "&memoire=1&planifier=1&orchestre=1&automatisations=1&connexions=1&registre=1");
  await expect(registre(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/(registre|memoire|planifier|orchestre|automatisations|connexions)=/);
});

test("Changer une spécialité conserve le passage du rôle, recomposer l’équipe retire les accès", async ({ page }) => {
  await page.goto(demo + "&memoire=1");
  const r = registre(page), m = memoire(page), o = orchestre(page);
  await bouton(m, "Recherche").click();
  await m.getByRole("searchbox", { name: "Rechercher dans la mémoire" }).fill("conception");
  await bouton(m, "Ajouter Décisions de conception").first().click();
  await bouton(m, "Voir l’orchestre").click();
  await bouton(o, "Registre de compétences").click();
  await bouton(r, "Recherche").click();
  await expect(bouton(r, "Recouper les sources")).toHaveAttribute("aria-pressed", "true");
  await bouton(r, "Prioriser les actions").click();
  await bouton(r, "Choisir les sources").click();
  await bouton(m, "Recherche").click();
  await expect(m.getByRole("combobox", { name: "Compétence" })).toHaveValue("prioriser");
  await expect(bouton(m, "Retirer Décisions de conception")).toBeVisible();
  await bouton(m, "Rédaction").click();
  await expect(m.getByRole("switch", { name: "Activer la compétence" })).not.toBeChecked();
  await bouton(m, "Voir l’orchestre").click();
  await bouton(o, "Registre de compétences").click();
  await expect(r.getByText(/retire les passages du brouillon/)).toBeVisible();
  await proposer(page);
  await expect(r.getByText(/sans passage partagé/)).toBeVisible();
  await bouton(r, "Choisir les sources").click();
  await bouton(m, "Recherche").click();
  await expect(m.getByText(/Aucun passage/)).toBeVisible();
  await expect(m.getByRole("button", { name: /^Retirer / })).toHaveCount(0);
});

async function creerNote(page: Page) {
  await ouvrir(page);
  const note = await page.request.post("/api/v2/objets", { headers: { "X-Jarvis-Studio": "1" },
    data: { type: "note", espace: "accueil", meta: { titre: "Projet Myrtille" }, contenu: "Prévoir 550 euros.", analyser: false } });
  expect(note.ok()).toBe(true);
  const { objet_id }: { objet_id: string } = await note.json();
  return objet_id;
}

test("Après une réponse invalide, l’historique peut être écarté et le choix explicite reste prioritaire", async ({ page }) => {
  const id = await creerNote(page);
  const donnees: EtatRegistre = { competences: ["chiffrer", "recouper"], limite: 100, incomplet: true,
    mesures: [{ role: "recherche", competence: "chiffrer", acceptes: 7, echecs: 1, reprises: 1, simulations: 2 }] };
  let panne = true;
  await page.route("**/api/v2/automatisations/registre?*", route =>
    route.fulfill({ json: panne ? { ...donnees, contenu: "Texte à ne pas afficher" } : donnees }));
  await page.goto("/v2/?vue=board&registre=1&carte=" + id);
  const r = registre(page);
  await expect(r.getByRole("alert")).toContainText(/invalide/);
  await expect(r).not.toContainText("Texte à ne pas afficher");
  await r.getByLabel("Objectif du registre").fill("Étudier le projet");
  await expect(bouton(r, "Proposer une équipe")).toBeDisabled();
  await expect(bouton(r, "Utiliser cette équipe")).toBeDisabled();
  panne = false;
  await bouton(r, "Réessayer").click();
  await bouton(r, "Proposer une équipe").click();
  await expect(bouton(r, "Prioriser les actions")).toHaveCount(0);
  const chiffrer = bouton(r, "Chiffrer le projet"), recouper = bouton(r, "Recouper les sources");
  await expect(chiffrer).toHaveAttribute("aria-pressed", "true");
  await r.getByText("Résultats du projet", { exact: true }).click();
  await expect(r.getByText(/7 rapports acceptés · 1 échec · 1 reprise · 2 simulations/)).toBeVisible();
  await expect(r.getByText(/100 dernières exécutions/)).toBeVisible();
  const apprendre = r.getByRole("checkbox", { name: "Tenir compte des résultats réels" });
  await apprendre.uncheck();
  await expect(recouper).toHaveAttribute("aria-pressed", "true");
  await recouper.click();
  await apprendre.check();
  await expect(recouper).toHaveAttribute("aria-pressed", "true");
  await r.getByLabel("Objectif du registre").fill("Un tout autre projet");
  await expect(bouton(r, "Utiliser cette équipe")).toBeDisabled();
  await expect(bouton(r, "Choisir les sources")).toBeDisabled();
});

async function mesures(page: Page) {
  const r = await page.request.get(api + "/registre?espace=accueil");
  expect(r.ok()).toBe(true);
  const etat: EtatRegistre = await r.json();
  return etat.mesures;
}

test("Le registre reste en brouillon jusqu’à l’enregistrement et distingue les missions factices des succès", async ({ page }) => {
  test.setTimeout(90_000);
  const objet_id = await creerNote(page);
  const avant = await mesures(page);
  const ecritures: string[] = [];
  page.on("request", r => {
    const route = new URL(r.url()).pathname;
    if (route.startsWith("/api/") && r.method() === "POST") ecritures.push(route);
  });
  await page.goto("/v2/?vue=board&registre=1&carte=" + objet_id);
  const r = registre(page), o = orchestre(page);
  await proposer(page);
  await bouton(r, "Utiliser cette équipe").click();
  await expect(o.getByRole("textbox", { name: "Objectif" })).toHaveValue(objectif);
  await expect(bouton(o, "Configurer Conception")).toHaveCount(0);
  expect(ecritures).toEqual([]);
  const sauvegarde = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(o, "Enregistrer").click();
  const reponse = await sauvegarde;
  expect(reponse.status()).toBe(200);
  expect(reponse.request().postDataJSON().plan).toMatchObject({ source_id: objet_id, declencheur: "manuel",
    roles: equipe.map(c => c.role), orchestre: { autonomie: "vague", memoire: Object.fromEntries(
      equipe.map(({ role, competence }) => [role, { competence, preuves: [] }])) } });
  expect(await mesures(page)).toEqual(avant);
  const documents = await validerVagues(page);

  const etat: EtatAutomatisations = await (await page.request.get(api + "?espace=accueil")).json();
  const executions = etat.executions.filter(e => e.plan.source_id === objet_id);
  expect(executions).toHaveLength(1);
  const missions = executions[0]!.missions;
  expect(missions).toHaveLength(equipe.length);
  const apres = await mesures(page);
  expect(JSON.stringify(apres)).not.toMatch(/Myrtille|550 euros|BO-|MI-/);
  for (const [index, { role, competence }] of equipe.entries()) {
    const inspection = await page.request.get("/api/missions/" + missions[index] + "/inspection");
    expect(inspection.ok()).toBe(true);
    const mission: Inspection = await inspection.json();
    expect(mission.taches.map(t => t.travail?.document)).toEqual([documents[index]]);
    expect(mission.artefacts.map(a => a.factice)).toEqual([1]);
    const precedent = avant.find(m => m.role === role && m.competence === competence);
    expect(apres.filter(m => m.role === role && m.competence === competence)).toEqual([{
      role, competence, simulations: (precedent?.simulations ?? 0) + 1,
      acceptes: precedent?.acceptes ?? 0, echecs: precedent?.echecs ?? 0, reprises: precedent?.reprises ?? 0,
    }]);
  }
});
