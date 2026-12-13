import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Inspection } from "../../src/api";
import type { EtatAutomatisations, PlanAuto, Preuve, ResultatMemoire } from "../../src/automatisations/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const api = "/api/v2/automatisations";
const chercher = api + "/memoire";
const headers = { "X-Jarvis-Studio": "1" };
const objectif = "Comparer les contraintes de lancement";
const competence = "Compétence · Comparer les options — Compare les options selon leurs avantages, leurs contraintes et leurs compromis.";
const dialogue = (page: Page) => page.locator("dialog.ra-dialogue[open]");
const memoire = (page: Page) => page.getByRole("dialog", { name: "Mémoire contextuelle", exact: true });
const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const champ = (zone: Locator) => zone.getByRole("searchbox", { name: "Rechercher dans la mémoire" });
const choix = (zone: Locator) => zone.getByRole("combobox", { name: "Compétence" });
const activation = (zone: Locator) => zone.getByRole("switch", { name: "Activer la compétence" });
const preuve = ({ id, empreinte }: Preuve) => ({ id, empreinte });

async function verifierDimensions(page: Page) {
  const d = dialogue(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: 0.99 });
  // La liste élargit son fond dans la marge du panneau. Vérifier ses contrôles et la zone qui défile.
  for (const zone of [page.locator("html"), d, ...await d.locator(".rm-profil, .rm-barre, .rm-liste").all()]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function relire(page: Page, role: string) {
  const d = dialogue(page);
  await expect(d.getByRole("status")).toHaveText("Valider la vague 1");
  await bouton(d, "Voir " + role).click();
  const document = d.getByLabel("Document à valider pour " + role, { exact: true });
  await expect(document).toContainText("Source · note");
  await expect(document).not.toContainText("<<<");
  const apercu = (await document.textContent())!;
  await bouton(d, "Voir le texte exact").click();
  await expect(document).toContainText("<<<SOURCE · note");
  const exact = (await document.textContent())!;
  await bouton(d, "Revenir à l’aperçu").click();
  await expect(document).toHaveText(apercu);
  return { apercu, exact };
}

for (const width of [320, 390, 1440]) {
  test(`Mémoire hors ligne à ${width} px, un passage ajouté active la compétence du seul rôle choisi`, async ({ page }) => {
    const appels: string[] = [];
    page.on("request", r => {
      if (new URL(r.url()).pathname.startsWith("/api/")) appels.push(r.url());
    });
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    await page.goto("/v2/?demo=1&vue=board&memoire=1");
    const m = memoire(page);
    await expect(m).toBeVisible();
    await page.context().setOffline(true);
    await bouton(m, "Recherche").click();
    await expect(bouton(m, "Recherche")).toHaveAttribute("aria-pressed", "true");
    await expect(activation(m)).not.toBeChecked();
    await expect(choix(m)).toHaveValue("recouper");
    await verifierDimensions(page);
    await champ(m).fill("conception");
    await bouton(m, "Ajouter Décisions de conception").first().click();
    await expect(activation(m)).toBeChecked();
    await expect(activation(m)).toBeDisabled();
    await choix(m).selectOption("comparer");
    await m.getByText("Qui reçoit quoi ?", { exact: true }).click();
    await expect(m.getByText(/Destinataires directs du rapport/)).toContainText("Rédaction");
    await bouton(m, "Rédaction").click();
    await expect(activation(m)).not.toBeChecked();
    await expect(bouton(m, "Retirer Décisions de conception")).toHaveCount(0);
    await activation(m).click();
    await bouton(m, "Recherche").click();
    await expect(choix(m)).toHaveValue("comparer");
    await expect(bouton(m, "Retirer Décisions de conception")).toBeVisible();
    await verifierDimensions(page);
    await bouton(m, "Voir l’orchestre").click();
    const d = dialogue(page);
    await expect(d).toHaveAccessibleName("Chef d’orchestre");
    await bouton(d, "Enregistrer").click();
    await bouton(d, "Préparer").click();
    const lecture = await relire(page, "Recherche");
    expect(lecture.apercu).toContain("Décisions de conception");
    expect(lecture.exact).toContain(competence);
    expect(lecture.exact).toContain("<<<MÉMOIRE · [BO-demo-decisions]");
    expect(lecture.exact).toContain("L’accueil montre la progression des missions.");
    await verifierDimensions(page);
    await bouton(d, "Approuver la vague").click();
    await expect(d.getByRole("status")).toHaveText("Valider la vague 2");
    await bouton(d, "Voir le texte exact").click();
    const texte = d.getByLabel("Document à valider pour Rédaction");
    await expect(texte).toContainText("Compétence · Synthétiser");
    await expect(texte).toContainText("<<<LIVRABLE · Recherche");
    await expect(texte).not.toContainText("<<<MÉMOIRE");
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(page).not.toHaveURL(/memoire=/);
    expect(appels).toEqual([]);
  });
}

test("Le planificateur ouvre les sources du brouillon et une nouvelle proposition réinitialise les accès", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board&planifier=1");
  const d = dialogue(page), m = memoire(page);
  await bouton(d, "Préparer un lancement").click();
  await bouton(d, "Proposer un plan").click();
  await bouton(d, "Choisir les sources").click();
  await bouton(m, "Recherche").click();
  await champ(m).fill("conception");
  const detail = m.getByRole("button", { name: /^Détail .*Décisions de conception/ }).first();
  await detail.click();
  await expect(m.locator(".rm-citation")).toContainText("Correspondances · Recherche");
  await bouton(m, "Ajouter Décisions de conception").click();
  await bouton(m, "Voir l’orchestre").click();
  await expect(bouton(d, "Configurer Recherche")).toHaveAccessibleDescription(/Recouper les sources · 1 passage/);
  await bouton(d, "Planifier").click();
  await bouton(d, "Préparer un lancement").click();
  await bouton(d, "Proposer un plan").click();
  await expect(d.getByText(/sans les compétences et passages/)).toBeVisible();
  await bouton(d, "Choisir les sources").click();
  await expect(activation(m)).not.toBeChecked();
  await expect(m.getByText("Aucun passage", { exact: false })).toBeVisible();
  await expect(m.getByRole("button", { name: /^Retirer / })).toHaveCount(0);
});

async function poster<T>(page: Page, route: string, data: object): Promise<T> {
  const r = await page.request.post(route, { headers, data });
  expect(r.ok(), route).toBe(true);
  return r.json();
}

async function note(page: Page, titre: string, contenu: string, espace = "accueil") {
  const r = await poster<{ objet_id: string }>(page, "/api/v2/objets",
    { type: "note", espace, meta: { titre }, contenu, analyser: false });
  return r.objet_id;
}

async function enregistrer(page: Page, source_id: string, preuves?: Preuve[]) {
  const plan: PlanAuto = {
    source_id, nom: objectif, declencheur: "manuel", conditions: [], mode: "toutes", active: true,
    roles: ["recherche", "conception"], orchestre: {
      dependances: { recherche: [], conception: [] }, parallele: 2, budget: 2, autonomie: "vague",
      memoire: preuves ? { recherche: { competence: "comparer", preuves } } : undefined,
    },
  };
  const etat = await poster<EtatAutomatisations>(page, api, { action: "enregistrer", espace: "accueil", version: 0, plan });
  return etat.automatisations.find(a => a.source_id === source_id)!;
}

async function execution(page: Page, source: string) {
  const r = await page.request.get(api + "?espace=accueil");
  expect(r.ok()).toBe(true);
  const etat: EtatAutomatisations = await r.json();
  const executions = etat.executions.filter(e => e.plan.source_id === source);
  expect(executions).toHaveLength(1);
  return executions[0]!;
}

async function rechercher(page: Page, texte: string): Promise<ResultatMemoire> {
  const resultat = page.waitForResponse(r => new URL(r.url()).pathname === chercher &&
    r.request().postDataJSON().recherche === texte);
  await champ(memoire(page)).fill(texte);
  const r = await resultat;
  expect(r.status()).toBe(200);
  return r.json();
}

test("Le périmètre est celui du projet et les deux tâches factices reçoivent exactement leur document relu", async ({ page }) => {
  await ouvrir(page);
  const id = await note(page, "Brief Safran", "Comparer deux scénarios de mise en ligne.");
  const extrait = "Le pilote Safran accueillera 45 personnes en novembre.";
  const passage = await note(page, "Capacité du pilote", extrait);
  await note(page, "Autre projet", "Safran confidentiel, 980 places en décembre.", "Autre-projet");
  await enregistrer(page, id);
  const ecritures: string[] = [];
  page.on("request", r => {
    const route = new URL(r.url()).pathname;
    if (route.startsWith("/api/") && route !== chercher && r.method() === "POST") ecritures.push(route);
  });
  await page.goto("/v2/?vue=board&memoire=1&carte=" + id);
  const m = memoire(page), d = dialogue(page);
  await bouton(m, "Recherche").click();
  const suggestions = await rechercher(page, "safran");
  expect(suggestions.propositions).toHaveLength(1);
  const p = suggestions.propositions[0]!;
  expect(p).toMatchObject({ id: passage, carte_id: passage, nature: "note", extrait: expect.stringContaining(extrait),
    empreinte: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(JSON.stringify(suggestions)).not.toContain("confidentiel");
  await bouton(m, "Détail " + p.citation).click();
  await expect(m.getByText(p.citation, { exact: true })).toBeVisible();
  await bouton(m, "Ajouter " + p.titre).click();
  await choix(m).selectOption("comparer");
  await bouton(m, "Voir l’orchestre").click();
  await bouton(d, "Mémoire contextuelle").click();
  await expect(bouton(m, "Retirer " + p.titre)).toBeVisible();
  await bouton(m, "Voir l’orchestre").click();
  expect(ecritures).toEqual([]);
  const sauvegarde = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(d, "Enregistrer").click();
  const r = await sauvegarde;
  expect(r.status()).toBe(200);
  expect(r.request().postDataJSON().plan.orchestre.memoire).toEqual({
    recherche: { competence: "comparer", preuves: [preuve(p)] },
  });
  await bouton(d, "Préparer").click();
  const recherche = await relire(page, "Recherche");
  expect(recherche.apercu).toContain(p.citation);
  expect(recherche.apercu).toContain(extrait);
  expect(recherche.exact).toContain(competence);
  expect(recherche.exact).toContain("SOURCE>>>\n\n<<<MÉMOIRE · " + p.citation + "\n" + p.extrait + "\nMÉMOIRE>>>");
  const conception = await relire(page, "Conception");
  expect(conception.exact).not.toMatch(/MÉMOIRE|Compétence ·|45 personnes/);
  const attente = await execution(page, id);
  expect(attente.missions).toEqual([]);
  const documents = { recherche: recherche.exact, conception: conception.exact };
  expect(attente.orchestration?.documents).toEqual(documents);
  await bouton(d, "Approuver la vague").click();
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20_000 });
  const fin = await execution(page, id);
  expect(fin.missions).toHaveLength(1);
  const inspection = await page.request.get("/api/missions/" + fin.missions[0] + "/inspection");
  expect(inspection.ok()).toBe(true);
  const mission: Inspection = await inspection.json();
  expect(mission.taches).toHaveLength(2);
  expect(Object.fromEntries(mission.taches.map(t => [t.travail?.role_documentaire, t.travail?.document]))).toEqual(documents);
  expect(mission.artefacts.map(a => a.factice)).toEqual([1, 1]);
});

test("Un fichier indexé et deux notes gardent l’ordre de sélection et le plafond de trois passages", async ({ page }) => {
  await ouvrir(page);
  await page.goto("/v2/?vue=fichiers");
  await page.locator('input[type="file"]').setInputFiles("public/demo/plan-produit.pdf");
  const inspecteur = page.getByRole("complementary", { name: "Inspecteur du fichier" });
  await expect(bouton(inspecteur, "Page PDF suivante")).toBeEnabled();
  await bouton(inspecteur, "Indexer le fichier").click();
  await expect(inspecteur.getByText("Indexé", { exact: true })).toBeVisible();
  const id = await note(page, "Plan produit", "Vérifier les prochaines étapes.");
  for (const lieu of ["Québec", "Laval", "Gatineau"]) await note(page, lieu, "Le projet Ardoise se déploie à " + lieu + ".");
  await enregistrer(page, id);
  await page.goto("/v2/?vue=board&memoire=1&carte=" + id);
  const m = memoire(page);
  await bouton(m, "Recherche").click();
  const pdf = (await rechercher(page, "Approbations humaines")).propositions[0]!;
  expect(pdf).toMatchObject({ id: expect.stringMatching(/^FR-/), nature: "fichier", extrait: expect.stringContaining("Approbations humaines") });
  await bouton(m, "Ajouter " + pdf.titre).first().click();
  await expect(bouton(m, "Retirer " + pdf.titre)).toBeVisible();
  const suivant = await rechercher(page, "Ardoise");
  expect(suivant.selection.map(preuve)).toEqual([preuve(pdf)]);
  await bouton(m, "Ajouter Laval").click();
  await bouton(m, "Ajouter Québec").click();
  await expect(bouton(m, "Ajouter Gatineau")).toBeDisabled();
  await bouton(m, "Retirer Laval").click();
  await bouton(m, "Ajouter Gatineau").click();
  await bouton(m, "Voir l’orchestre").click();
  await bouton(dialogue(page), "Enregistrer").click();
  await bouton(dialogue(page), "Préparer").click();
  const { exact } = await relire(page, "Recherche");
  const citations = exact.split("\n").filter(l => l.startsWith("<<<MÉMOIRE · "));
  expect(citations).toEqual(["<<<MÉMOIRE · " + pdf.citation, expect.stringContaining("Québec"), expect.stringContaining("Gatineau")]);
  expect(exact).toContain(pdf.extrait);
  expect(exact).not.toContain("Laval");
});

test("Une preuve modifiée après relecture empêche le lancement et peut être retirée", async ({ page }) => {
  await ouvrir(page);
  const id = await note(page, "Lancement", "Comparer les coûts.");
  const budget = await note(page, "Budget", "Le plafond du projet Acajou est de 420 dollars.");
  const resultat = await poster<ResultatMemoire>(page, chercher, {
    espace: "accueil", source_id: id, nom: objectif, role: "recherche", consigne: "", recherche: "Acajou",
    competence: "comparer", preuves: [],
  });
  const plan = await enregistrer(page, id, [preuve(resultat.propositions[0]!)]);
  await poster(page, api, { action: "preparer", espace: "accueil", id: plan.id, version: plan.version, operation_id: "acajou" });
  await page.goto("/v2/?vue=board&orchestre=1&carte=" + id);
  const d = dialogue(page);
  await bouton(d, "Suivre").click();
  expect((await relire(page, "Recherche")).exact).toContain("420 dollars");
  await poster(page, "/api/v2/objets/" + budget + "/texte", { espace: "accueil", version: 1, contenu: "Le plafond passe à 510 dollars." });
  const refus = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(d, "Approuver la vague").click();
  expect((await refus).status()).toBe(409);
  await expect(d.getByRole("alert").first()).toBeVisible();
  const attente = await execution(page, id);
  expect(attente.statut).toBe("validation");
  expect(attente.missions).toEqual([]);
  expect(attente.orchestration?.documents).toEqual({});
  await bouton(d, "Refuser").click();
  await expect(d.getByRole("status")).toHaveText("Refusée");
  await page.goto("/v2/?vue=board&memoire=1&carte=" + id);
  const m = memoire(page);
  await expect(m).toContainText(/à revoir/i);
  await m.getByRole("button", { name: /^Retirer / }).first().click();
  await expect(m).not.toContainText(/à revoir/i);
  await bouton(m, "Voir l’orchestre").click();
  await expect(bouton(d, "Enregistrer")).toBeEnabled();
});
