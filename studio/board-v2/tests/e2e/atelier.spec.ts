import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Inspection } from "../../src/api";
import type {
  EtatAtelier, EtatAutomatisations, FicheAtelier, PlanAuto, ResultatMemoire, VersionAtelier,
} from "../../src/automatisations/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const demo = "/v2/?demo=1&vue=board";
const api = "/api/v2/automatisations";
const catalogue = api + "/atelier";
const headers = { "X-Jarvis-Studio": "1" };
const atelier = (page: Page) => page.getByRole("dialog", { name: "Atelier de compétences", exact: true });
const registre = (page: Page) => page.getByRole("dialog", { name: "Registre de compétences", exact: true });
const orchestre = (page: Page) => page.getByRole("dialog", { name: "Chef d’orchestre", exact: true });
const suivi = (page: Page) => page.locator("dialog.ra-dialogue[open]");
const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const champ = (zone: Locator, name: string) => zone.getByLabel(name, { exact: true });

const fiche: FicheAtelier = {
  nom: "Point de livraison", role: "redaction", competence: "vulgariser", mots: "quartzite",
  consigne: "Nomme la décision et la personne responsable de la livraison.",
  maximum: 8, requis: "décision, responsable", interdits: "provisoire",
};
const consigneV2 = "Précise aussi la date de livraison.";
const exemple = "DECISION validée. Responsable du lot : Éloïse.";

async function rediger(a: Locator) {
  await champ(a, "Nom de la compétence").fill(fiche.nom);
  await champ(a, "Rôle").selectOption(fiche.role);
  await champ(a, "Compétence de base").selectOption(fiche.competence);
  await champ(a, "Consigne").fill(fiche.consigne);
  await champ(a, "Mots-clés").fill(fiche.mots);
  await a.getByText("Contraintes", { exact: true }).click();
  await champ(a, "Maximum de mots").fill(String(fiche.maximum));
  await champ(a, "Termes requis").fill(fiche.requis);
  await champ(a, "Termes interdits").fill(fiche.interdits);
}

async function verifier(a: Locator, texte: string, bilan: string) {
  await champ(a, "Texte d’essai").fill(texte);
  await bouton(a, "Vérifier le texte").click();
  await expect(a.getByText(bilan, { exact: true })).toBeVisible();
}

async function partager(a: Locator, version: number) {
  await bouton(a, "Tester").click();
  await verifier(a, exemple, "Essai réussi");
  await bouton(a, "Partager au projet").click();
  await bouton(a, "Confirmer le partage").click();
  await expect(a).toContainText("Version " + version + " partagée");
}

async function dimensions(page: Page) {
  const a = atelier(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(a).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), a]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const depassements = await a.locator("button:visible, summary:visible, input:visible, textarea:visible, select:visible")
    .evaluateAll(elements => elements.filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.left < -1 || rect.right > innerWidth + 1;
    }).map(el => el.getAttribute("aria-label") ?? el.textContent));
  expect(depassements).toEqual([]);
}

async function relire(page: Page, vague: number) {
  const d = suivi(page);
  await expect(d.getByRole("status")).toHaveText("Valider la vague " + vague);
  await bouton(d, "Voir le texte exact").click();
  const texte = champ(d, "Document à valider pour Rédaction");
  await expect(texte).toContainText("Compétence · Adapter au public —");
  await expect(texte).toContainText("Atelier · Point de livraison v1 — " + fiche.consigne +
    " | Maximum 8 mots | À inclure · décision, responsable | À éviter · provisoire");
  await expect(texte).not.toContainText(exemple);
  return (await texte.textContent())!;
}

for (const width of [320, 390, 1440]) {
  test(`Atelier hors ligne à ${width} px, de l’essai au document du seul rôle concerné`, async ({ page }) => {
    const appels: string[] = [];
    page.on("request", r => {
      if (new URL(r.url()).pathname.startsWith("/api/")) appels.push(r.url());
    });
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    await page.goto(demo + "&atelier=1");
    const a = atelier(page), o = orchestre(page), d = suivi(page);
    await expect(champ(a, "Nom de la compétence")).toBeVisible();
    await page.context().setOffline(true);
    await rediger(a);
    await dimensions(page);
    await bouton(a, "Tester").click();
    for (const [texte, motif] of [
      ["Décisions et responsables.", "Manque · décision, responsable"],
      ["Décision provisoire. Responsable identifié.", "À retirer · provisoire"],
      ["Décision prise avec la responsable de chaque équipe locale.", "9 mots sur 8"],
    ] as const) {
      await verifier(a, texte, "À corriger");
      await expect(a.getByText(motif, { exact: true })).toBeVisible();
      await expect(bouton(a, "Partager au projet")).toBeDisabled();
    }
    await dimensions(page);
    await verifier(a, exemple, "Essai réussi");
    await bouton(a, "Partager au projet").click();
    await dimensions(page);
    await bouton(a, "Confirmer le partage").click();
    await expect(a).toContainText("Version 1 partagée");
    await dimensions(page);
    await bouton(a, "Utiliser dans l’orchestre").click();
    await expect(champ(o, "Objectif")).toHaveValue("Préparer le lancement de Roseline");
    await bouton(o, "Enregistrer").click();
    await bouton(o, "Préparer").click();
    await expect(d.getByRole("status")).toHaveText("Valider la vague 1");
    for (const role of ["Recherche", "Conception"]) {
      await bouton(d, "Voir " + role).click();
      await bouton(d, "Voir le texte exact").click();
      await expect(champ(d, "Document à valider pour " + role)).not.toContainText("Atelier ·");
    }
    await bouton(d, "Approuver la vague").click();
    await relire(page, 2);
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(page).not.toHaveURL(/atelier=/);
    expect(appels).toEqual([]);
  });
}

test("Le menu et la palette ouvrent l’atelier et une fermeture accidentelle préserve le brouillon", async ({ page }) => {
  await page.goto(demo);
  const a = atelier(page), note = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  await note.hover();
  await bouton(note, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: "Atelier de compétences", exact: true }).click();
  await expect(a).toBeVisible();
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  await expect(page).toHaveURL(/atelier=1/);
  await champ(a, "Nom de la compétence").fill("Synthétiser");
  await expect(a.getByRole("alert")).toContainText(/réservé/);
  await expect(bouton(a, "Tester")).toBeDisabled();
  await champ(a, "Nom de la compétence").fill(fiche.nom);
  await bouton(a, "Voir le registre").click();
  await bouton(a, "Garder").click();
  await page.keyboard.press("Escape");
  await bouton(a, "Rester").click();
  await expect(champ(a, "Nom de la compétence")).toHaveValue(fiche.nom);
  await page.keyboard.press("Escape");
  await bouton(a, "Quitter").click();
  await expect(a).toBeHidden();
  await expect(page).not.toHaveURL(/atelier=/);
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill("créer une compétence");
  await recherche.press("Enter");
  await expect(a).toBeVisible();
  await expect(champ(a, "Nom de la compétence")).not.toHaveValue(fiche.nom);
});

test("La bibliothèque conserve la première version et la restaure dans un brouillon", async ({ page }) => {
  await page.goto(demo + "&atelier=1");
  const a = atelier(page);
  await rediger(a);
  await partager(a, 1);
  await bouton(a, "Bibliothèque").click();
  await bouton(a, fiche.nom).click();
  await bouton(a, "Créer une version").click();
  await expect(champ(a, "Consigne")).toHaveValue(fiche.consigne);
  await champ(a, "Consigne").fill(consigneV2);
  await partager(a, 2);
  await bouton(a, "Bibliothèque").click();
  await bouton(a, fiche.nom).click();
  await expect(a).toContainText(consigneV2);
  await bouton(a, "Version 1").click();
  await expect(a).toContainText(fiche.consigne);
  await bouton(a, "Restaurer cette version").click();
  await expect(champ(a, "Consigne")).toHaveValue(fiche.consigne);
  await partager(a, 3);
  await bouton(a, "Bibliothèque").click();
  await bouton(a, fiche.nom).click();
  await bouton(a, "Version 2").click();
  await expect(a).toContainText(consigneV2);
});

test("Le registre réserve la fiche au rôle publié et l’applique au plan proposé", async ({ page }) => {
  await page.goto(demo + "&registre=1");
  const r = registre(page), a = atelier(page), o = orchestre(page);
  await bouton(r, "Atelier de compétences").click();
  await rediger(a);
  await partager(a, 1);
  await bouton(a, "Voir le registre").click();
  await bouton(r, "Recherche").click();
  await expect(bouton(r, fiche.nom)).toHaveCount(0);
  await champ(r, "Objectif du registre").fill("Rédiger un bulletin de livraison");
  await bouton(r, "Proposer une équipe").click();
  await expect(bouton(r, "Rédaction")).toHaveAttribute("aria-pressed", "true");
  await bouton(r, fiche.nom).click();
  await expect(bouton(r, fiche.nom)).toHaveAttribute("aria-pressed", "true");
  await bouton(r, "Utiliser cette équipe").click();
  await bouton(o, "Enregistrer").click();
  await bouton(o, "Préparer").click();
  await relire(page, 1);
});

async function poster<T>(page: Page, route: string, data: object): Promise<T> {
  const r = await page.request.post(route, { headers, data: { espace: "accueil", ...data } });
  expect(r.ok(), route).toBe(true);
  return r.json();
}

async function note(page: Page, titre: string, contenu: string) {
  const { objet_id } = await poster<{ objet_id: string }>(page, "/api/v2/objets",
    { type: "note", meta: { titre }, contenu, analyser: false });
  return objet_id;
}

test("Seule la fiche confirmée est partagée et la mission reçoit la version relue malgré une nouvelle publication", async ({ page }) => {
  test.setTimeout(90_000);
  await ouvrir(page);
  const source_id = await note(page, "Livraison", "Les lots sont arrivés.");
  const preuve = await note(page, "Lot Quartzite", "Le lot Quartzite est prêt pour mercredi.");
  const plan: PlanAuto = {
    source_id, nom: "Rédiger un bulletin de livraison", declencheur: "manuel", conditions: [], mode: "toutes",
    roles: ["redaction"], active: true, orchestre: { dependances: { redaction: [] }, parallele: 1,
      budget: 1, autonomie: "vague", consignes: { redaction: "Réponds en français." } },
  };
  await poster(page, api, { action: "enregistrer", version: 0, plan });
  const ecritures: string[] = [];
  const fuites: string[] = [];
  page.on("request", r => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/") && r.method() === "POST") ecritures.push(url.pathname);
    if ([...url.searchParams.values(), r.postData() ?? ""].some(t => t.includes("Éloïse"))) fuites.push(url.pathname);
  });
  const reponse = (route: string) => page.waitForResponse(r => new URL(r.url()).pathname === route && r.request().method() === "POST");
  await page.goto("/v2/?vue=board&atelier=1&carte=" + source_id);
  const a = atelier(page), o = orchestre(page);
  await rediger(a);
  await bouton(a, "Tester").click();
  await verifier(a, exemple, "Essai réussi");
  await bouton(a, "Partager au projet").click();
  await expect(bouton(a, "Confirmer le partage")).toBeVisible();
  expect(ecritures).toEqual([]);
  const partage = reponse(catalogue);
  await bouton(a, "Confirmer le partage").click();
  const publication = await partage;
  expect(publication.status()).toBe(201);
  expect(publication.request().postDataJSON()).toEqual({ espace: "accueil", fiche });
  const premiere: VersionAtelier = await publication.json();
  expect(premiere).toMatchObject({ ...fiche, version: 1, id: expect.stringMatching(/^CP-[a-f0-9]{12}$/) });
  const origine = { id: premiere.id, version: 1 };
  await bouton(a, "Utiliser dans l’orchestre").click();
  await expect(champ(o, "Objectif")).toHaveValue(plan.nom);
  expect(ecritures).toEqual([catalogue]);

  const recherche = reponse(api + "/memoire");
  await bouton(o, "Mémoire contextuelle").click();
  const suggestions = await recherche;
  expect(suggestions.request().postDataJSON()).toMatchObject({ atelier: origine, role: "redaction", recherche: "" });
  const resultat: ResultatMemoire = await suggestions.json();
  expect(resultat.propositions.find(p => p.id === preuve)?.raisons).toContain("Compétence");
  const m = page.getByRole("dialog", { name: "Mémoire contextuelle", exact: true });
  await bouton(m, "Ajouter Lot Quartzite").click();
  await bouton(m, "Voir l’orchestre").click();
  const sauvegarde = reponse(api);
  await bouton(o, "Enregistrer").click();
  const enregistrement = await sauvegarde;
  expect(enregistrement.status()).toBe(200);
  expect(enregistrement.request().postDataJSON().plan.orchestre.memoire).toEqual({
    redaction: { atelier: origine, competence: fiche.competence, preuves: [{ id: preuve, empreinte: expect.any(String) }] },
  });

  const suivante = await poster<VersionAtelier>(page, catalogue, { origine, fiche: { ...fiche, consigne: consigneV2, maximum: 20 } });
  expect(suivante).toMatchObject({ id: premiere.id, version: 2, consigne: consigneV2, maximum: 20 });
  const etat: EtatAtelier = await (await page.request.get(catalogue + "?espace=accueil")).json();
  expect(etat.versions.filter(v => v.id === premiere.id)).toEqual([suivante, premiere]);
  await page.goto("/v2/?vue=board&registre=1&carte=" + source_id);
  const r = registre(page);
  for (const version of [1, 2]) {
    const choix = bouton(r, fiche.nom + " version " + version);
    await expect(choix).toHaveAttribute("aria-pressed", String(version === 1));
  }
  await bouton(r, "Annuler").click();
  await bouton(o, "Préparer").click();
  const document = await relire(page, 1);
  expect(document).toContain("Consigne · Réponds en français. | Atelier ·");
  expect(document).toContain("Le lot Quartzite est prêt pour mercredi.");
  expect(document).not.toContain(consigneV2);
  const d = suivi(page);
  await bouton(d, "Approuver la vague").click();
  await expect(d.getByRole("status")).toHaveText("Parcours terminé", { timeout: 20_000 });
  const bilan = d.locator("summary").filter({ hasText: /Contraintes .*Point de livraison v1/ });
  await expect(bilan).toBeVisible();
  await bilan.click();
  await expect(d.getByText(/Simulation · \d+ mots? sur 8\./)).toBeVisible();
  const automates: EtatAutomatisations = await (await page.request.get(api + "?espace=accueil")).json();
  const executions = automates.executions.filter(e => e.plan.source_id === source_id);
  expect(executions).toHaveLength(1);
  const missions = executions[0]!.missions;
  expect(missions).toHaveLength(1);
  const inspection = await page.request.get("/api/missions/" + missions[0] + "/inspection");
  expect(inspection.ok()).toBe(true);
  const mission: Inspection = await inspection.json();
  expect(mission.taches.map(t => t.travail?.document)).toEqual([document]);
  expect(mission.artefacts.map(a => a.factice)).toEqual([1]);
  expect(fuites).toEqual([]);
});
