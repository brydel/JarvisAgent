import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EtatAutomatisations } from "../../src/automatisations/types";
import type { Historique } from "../../src/laboratoire/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce", actionTimeout: 10_000 });
const accueil = "/v2/?demo=1&vue=board";
const demo = accueil + "&direction=1";
const api = "/api/v2/automatisations";
const libelle = "Composer une équipe";
const direction = (page: Page) => page.getByRole("dialog", { name: libelle, exact: true });
const orchestre = (page: Page) => page.getByRole("dialog", { name: "Chef d’orchestre", exact: true });
const bouton = (zone: Locator, name: string) => zone.getByRole("button", { name, exact: true });
const appliquer = (d: Locator) => bouton(d, "Appliquer au brouillon");
const labo = (d: Locator) => d.getByRole("switch", { name: "Tenir compte du Laboratoire" });
const choix = (d: Locator) => d.locator(".rd-specialite h3");

function surveiller(page: Page) {
  const appels: string[] = [], erreurs: string[] = [];
  page.on("request", r => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/")) appels.push(r.method() + " " + url.pathname);
  });
  page.on("pageerror", e => erreurs.push(e.message));
  return { appels, erreurs };
}

async function dimensions(page: Page) {
  const d = direction(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: .99 });
  for (const zone of [page.locator("html"), d, d.locator(".rd-direction")])
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await d.locator("button:visible, summary:visible, select:visible").evaluateAll(elements => elements.filter(el => {
    const r = el.getBoundingClientRect();
    return r.left < -1 || r.right > innerWidth + 1 || (el.tagName !== "SELECT" && el.scrollWidth > el.clientWidth + 1);
  }).map(el => el.getAttribute("aria-label") ?? el.textContent))).toEqual([]);
}

for (const [width, height] of [[320, 640], [390, 844], [740, 375], [768, 620], [1440, 900]] as const) {
  test("Équipe hors ligne, décisions et réglages à " + width + " px", async ({ page }) => {
    await page.setViewportSize({ width, height });
    if (width === 768 || width === 390) await page.addInitScript(() =>
      localStorage.setItem("jarvis.board.preferences.v1", JSON.stringify({ theme: "jour" })));
    const traces = surveiller(page);
    await page.goto(demo);
    const d = direction(page);
    await expect(choix(d)).toHaveText("Contrôler la cohérence");
    await page.context().setOffline(true);
    await expect(d.getByRole("img", { name: /9 fois sur 10 cartes/ })).toBeVisible();
    await expect(d).toContainText("4 rôles · 3 vagues · 6 essais max.");
    await dimensions(page);
    await labo(d).click();
    await expect(choix(d)).toHaveText("Vérifier les risques");
    await expect(d.locator('[data-role="qualite"]')).toHaveAttribute("aria-pressed", "true");
    await labo(d).click();
    await expect(choix(d)).toHaveText("Contrôler la cohérence");
    await d.getByText("Comprendre l’exemple").click();
    await expect(d).toContainText("Intervalle de Wilson à 95 %");
    await dimensions(page);
    await d.locator('[data-role="redaction"]').click();
    await expect(choix(d)).toHaveText("Synthétiser");
    await expect(d.getByRole("img", { name: /6 fois sur 10 cartes/ })).toBeVisible();
    await expect(d).toContainText("Les votes ne suffisent pas");
    await d.getByLabel("Spécialité pour Rédaction").selectOption({ label: "Adapter au public" });
    await expect(choix(d)).toHaveText("Adapter au public");
    await bouton(d, "Réglages").click();
    await d.getByLabel("Rôles simultanés").selectOption("1");
    await d.getByLabel("Budget d’essais").selectOption("4");
    await d.getByLabel("Motifs du Laboratoire").selectOption("cout");
    await expect(d).toContainText("4 rôles · 4 vagues · 4 essais max.");
    await expect(d).toContainText("Aucun duel comparable");
    await expect(choix(d)).toHaveText("Adapter au public");
    await d.getByText("Comment les choix sont-ils faits ?").click();
    await dimensions(page);
    await bouton(d, "Rétablir la suggestion").click();
    await expect(choix(d)).toHaveText("Synthétiser");
    await appliquer(d).click();
    await bouton(orchestre(page), "Annuler la proposition").click();
    await bouton(orchestre(page), libelle).click();
    await expect(d).toContainText("4 rôles · 3 vagues · 6 essais max.");
    await expect(choix(d)).toHaveText("Contrôler la cohérence");
    expect(traces).toEqual({ appels: [], erreurs: [] });
  });
}

test("La carte, la palette et le chef d’orchestre ouvrent le même conseiller", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(accueil);
  const d = direction(page), o = orchestre(page);
  const carte = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  await carte.hover();
  await bouton(carte, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: libelle, exact: true }).click();
  await expect(d).toBeVisible();
  const fond = page.locator("#racine");
  await expect(fond).toHaveCSS("filter", /blur\(/);
  await expect(d).toHaveCSS("filter", "none");
  expect(await d.evaluate(el => getComputedStyle(el, "::backdrop").backdropFilter)).toBe("none");
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  await expect(page).toHaveURL(/direction=1/);
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/direction=/);
  await expect(fond).toHaveCSS("filter", "none");
  await expect(fond).toHaveCSS("will-change", "auto");
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill("recommander une équipe");
  await recherche.press("Enter");
  await expect(d).toBeVisible();
  await bouton(d, "Retour").click();
  await expect(fond).toHaveCSS("filter", "none");
  const objectif = o.getByRole("textbox", { name: "Objectif", exact: true });
  await objectif.fill("Préparer une présentation");
  await bouton(o, libelle).click();
  await d.getByLabel("Objectif de l’équipe").fill("Chiffrer les frais puis rédiger un rapport");
  await page.keyboard.press("Enter");
  await expect(d).toContainText("2 rôles");
  await expect(d).not.toContainText("Votes fictifs");
  await page.keyboard.press("Escape");
  await bouton(d, "Rester").click();
  await appliquer(d).click();
  await expect(objectif).toHaveValue("Chiffrer les frais puis rédiger un rapport");
  await bouton(o, "Annuler la proposition").click();
  await expect(objectif).toHaveValue("Préparer une présentation");
  await expect(bouton(o, "Enregistrer")).toBeEnabled();
  expect(traces).toEqual({ appels: [], erreurs: [] });
});

test("Décider au Laboratoire, reprendre un profil à la demande et revenir au verdict", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(accueil + "&laboratoire=1");
  const l = page.getByRole("dialog", { name: "Laboratoire d’évaluation" }), d = direction(page);
  await expect(bouton(l, libelle)).toHaveCount(0);
  await bouton(l, "Décider").click();
  await l.locator(".rlab-choix button").nth(1).click();
  await bouton(l, "Confirmer le choix").click();
  await bouton(l, libelle).click();
  await expect(d.locator(".rd-reprise")).toContainText("Simulation · Recherche");
  await bouton(d, "Reprendre ce profil").click();
  await expect(d.locator(".rd-origine")).toContainText("Recherche · Ton choix");
  await bouton(d, "Retour").click();
  await expect(l.getByRole("status")).toContainText("Variante B");
  await bouton(l, "Réviser").click();
  await bouton(l, "Égalité").click();
  await bouton(l, "Confirmer le choix").click();
  await expect(l.getByRole("status")).toContainText("Égalité");
  await expect(bouton(l, libelle)).toHaveCount(0);
  expect(traces).toEqual({ appels: [], erreurs: [] });
});

async function creerNote(page: Page) {
  await ouvrir(page);
  const r = await page.request.post("/api/v2/objets", { headers: { "X-Jarvis-Studio": "1" }, data: {
    type: "note", espace: "accueil", meta: { titre: "Équipe Dahlia" }, contenu: "Le pilote ouvre le 7 avril.", analyser: false,
  } });
  expect(r.ok()).toBe(true);
  return (await r.json()).objet_id as string;
}

test("Préparer un duel depuis un rôle, conserver le brouillon et choisir le profil après relecture", async ({ page }) => {
  const traces = surveiller(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(demo);
  const d = direction(page), l = page.getByRole("dialog", { name: "Laboratoire d’évaluation" });
  await bouton(d, "Réglages").click();
  await d.getByLabel("Budget d’essais").selectOption("4");
  await bouton(d, "Réglages").click();
  await d.locator('[data-role="redaction"]').click();
  await bouton(d, "Préparer un essai").click();
  await expect(l.getByLabel("Carte source")).toHaveValue("BO-demo-note");
  await expect(l.getByLabel("Objectif commun")).toHaveValue("Préparer le lancement de Roseline");
  await expect(l.getByLabel("Critères de réussite")).toHaveValue("");
  await expect(l.getByLabel("Rôle A")).toHaveValue("redaction");
  await expect(l.getByLabel("Rôle B")).toHaveValue("redaction");
  await expect(l.getByLabel("Compétence A")).toHaveValue("synthetiser");
  await expect(l.getByLabel("Compétence B")).toHaveValue("vulgariser");
  await expect(l.getByLabel("Fournisseur A")).toHaveValue("factice");
  await expect(l).toContainText("Mémoire commune · 0 / 3");
  await bouton(l, "Mon équipe").click();
  await expect(d).toContainText("4 essais max.");
  await expect(d.locator('[data-role="redaction"]')).toHaveAttribute("aria-pressed", "true");
  await bouton(d, "Préparer un essai").click();
  await l.getByLabel("Critères de réussite").fill("Le calendrier du lancement");
  await bouton(l, "Mon équipe").click();
  await bouton(l, "Garder").click();
  await bouton(l, "Relire avant envoi").click();
  await expect(bouton(l, "Lancer la simulation")).toBeDisabled();
  await l.getByRole("checkbox").check();
  await bouton(l, "Lancer la simulation").click();
  await bouton(l, "Décider").click();
  await l.locator(".rlab-choix button").nth(1).click();
  await bouton(l, "Confirmer le choix").click();
  await bouton(l, libelle).click();
  await expect(d).toContainText("4 essais max.");
  await expect(d.locator(".rd-reprise")).toContainText("Simulation · Rédaction · Adapter au public");
  await expect(choix(d)).toHaveText("Synthétiser");
  await bouton(d, "Reprendre ce profil").click();
  await expect(choix(d)).toHaveText("Adapter au public");
  await dimensions(page);
  await appliquer(d).click();
  await expect(bouton(orchestre(page), "Annuler la proposition")).toBeEnabled();
  expect(traces).toEqual({ appels: [], erreurs: [] });
});

test("Une carte verrouillée ne permet ni proposition applicable ni essai", async ({ page }) => {
  const id = await creerNote(page);
  const verrou = await page.request.post("/api/v2/objets/lot", { headers: { "X-Jarvis-Studio": "1" },
    data: { modifications: [{ id, champs: { verrouille: true } }] } });
  expect((await verrou.json()).resultats).toMatchObject([{ id, ok: true }]);
  const traces = surveiller(page);
  await page.goto("/v2/?vue=board&direction=1&carte=" + id);
  const d = direction(page);
  await expect(d.getByRole("alert")).toContainText("Déverrouille");
  await expect(d.getByLabel("Objectif de l’équipe")).toBeDisabled();
  await expect(appliquer(d)).toBeDisabled();
  await expect(bouton(d, "Préparer un essai")).toHaveCount(0);
  expect(traces.appels.filter(t => t.startsWith("POST"))).toEqual([]);
});

test("Historique et Atelier pleins, seuls les profils pertinents sont proposés et la version choisie est revérifiée", async ({ page }) => {
  const id = await creerNote(page);
  const traces = surveiller(page);
  await page.setViewportSize({ width: 320, height: 640 });
  const versions = Array.from({ length: 640 }, (_, i) => {
    const numero = Math.floor(i / 20);
    return { id: "CP-" + String(numero).padStart(12, "0"), version: 20 - i % 20, cree: 640 - i,
      role: "qualite", competence: "auditer", nom: "Relecture approfondie des hypothèses du lot " + numero,
      mots: "exigences", consigne: "Contrôle chaque écart par rapport aux exigences.",
      requis: "source", interdits: "", maximum: 80 };
  });
  const donnees = historique(40);
  donnees.incomplet = true;
  for (const e of donnees.essais) e.variantes[1] = { ...e.variantes[0], atelier: { id: versions[0]!.id, version: 3 } };
  await page.route("**/api/v2/automatisations/laboratoire?*", r => r.fulfill({ json: donnees }));
  await page.route("**/api/v2/automatisations/atelier?*", r => r.fulfill({ json: { versions } }));
  await page.goto("/v2/?vue=board&direction=1&carte=" + id);
  const d = direction(page);
  await d.getByLabel("Objectif de l’équipe").fill("Évaluer le pilote Dahlia");
  await bouton(d, "Proposer").click();
  await expect(choix(d)).toHaveText("Vérifier les risques");
  await expect(d).toContainText("Historique partiel");
  await expect(d.getByRole("img", { name: /40 fois sur 40 cartes/ })).toBeVisible();
  await expect(d.locator('optgroup[label="Atelier"] option')).toHaveCount(33);
  await dimensions(page);
  await d.getByLabel("Spécialité pour Qualité").selectOption({ label: versions[0]!.nom + " · v3" });
  await expect(choix(d)).toContainText("· v3");
  await d.getByText("Contraintes de la version").click();
  await expect(d).toContainText("À inclure · source");
  await dimensions(page);
  versions[17]!.consigne = "Cette consigne est différente de celle relue.";
  await appliquer(d).click();
  await expect(d.getByRole("alert")).toContainText("Atelier a changé");
  await expect(d.getByRole("alert")).toBeInViewport();
  expect(traces.appels.filter(t => t.startsWith("POST"))).toEqual([]);
  expect(traces.erreurs).toEqual([]);
});

test("Un parcours enregistré entre la proposition et son application reste intact", async ({ page }) => {
  const id = await creerNote(page);
  await page.goto("/v2/?vue=board&direction=1&carte=" + id);
  const d = direction(page);
  await bouton(d, "Essayer avec un budget").click();
  await bouton(d, "Proposer").click();
  await expect(appliquer(d)).toBeEnabled();
  const envoi = await page.request.post(api, { headers: { "X-Jarvis-Studio": "1" }, data: { espace: "accueil",
    action: "enregistrer", version: 0, plan: { source_id: id, declencheur: "manuel", conditions: [], mode: "toutes",
      roles: ["qualite"], nom: "Priorité concurrente", active: false } } });
  expect(envoi.ok()).toBe(true);
  await appliquer(d).click();
  await expect(d.getByRole("alert")).toContainText("parcours a changé");
  const etat: EtatAutomatisations = await (await page.request.get(api + "?espace=accueil")).json();
  expect(etat.automatisations.find(a => a.source_id === id)).toMatchObject({ nom: "Priorité concurrente", version: 1 });
});

function historique(n: number): Historique {
  return { incomplet: false, connexions: [], essais: Array.from({ length: n }, (_, i) => ({
    mission_id: "MI-" + String(i).padStart(12, "0"), source_id: "BO-" + String(i).padStart(12, "0"),
    statut: "SUCCEEDED", simulation: false, cree: i + 1, objectif: "Pilote Dahlia HistoriqueSeulement",
    variantes: [{ role: "qualite", competence: "auditer", fournisseur: "codex" },
      { role: "qualite", competence: "coherence", fournisseur: "codex" }],
    verdict: { cree: i + 1, choix: "b", motif: "preuves", revision: 1 },
  })) };
}

test("Dans Studio, relecture à l’application et enregistrement explicite sans exporter l’historique", async ({ page }) => {
  const id = await creerNote(page);
  const traces = surveiller(page);
  let donnees = historique(8);
  await page.route("**/api/v2/automatisations/laboratoire?*", r => r.fulfill({ json: donnees }));
  await page.goto("/v2/?vue=board&direction=1&carte=" + id);
  const d = direction(page), o = orchestre(page);
  const ecritures = () => traces.appels.filter(a => a.startsWith("POST"));
  await d.getByLabel("Objectif de l’équipe").fill("Évaluer le pilote Dahlia");
  await bouton(d, "Proposer").click();
  await expect(choix(d)).toHaveText("Contrôler la cohérence");
  await d.getByText(/Voir les décisions/).click();
  await expect(d.locator(".rd-preuves li")).toHaveCount(8);
  await expect(d).not.toContainText("HistoriqueSeulement");
  donnees = historique(2);
  await appliquer(d).click();
  await expect(d.getByRole("alert")).toContainText("Les résultats ont changé");
  await expect(choix(d)).toHaveText("Vérifier les risques");
  await expect(d).toContainText("au moins cinq choix");
  await d.getByLabel("Spécialité pour Qualité").selectOption({ label: "Contrôler la cohérence" });
  await appliquer(d).click();
  await expect(bouton(o, "Enregistrer")).toBeEnabled();
  expect(ecritures()).toEqual([]);
  const enregistrement = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(o, "Enregistrer").click();
  const resultat = await enregistrement;
  expect(resultat.status()).toBe(200);
  expect(resultat.request().postData()).not.toMatch(/HistoriqueSeulement|fournisseur|codex|motif|verdict|mission_id/);
  await expect(bouton(o, "Préparer")).toBeEnabled();
  const etat: EtatAutomatisations = await (await page.request.get(api + "?espace=accueil")).json();
  const enregistre = etat.automatisations.find(a => a.source_id === id)!;
  expect(enregistre).toMatchObject({ roles: ["qualite"], nom: "Évaluer le pilote Dahlia", declencheur: "manuel",
    orchestre: { autonomie: "vague", budget: 1, memoire: { qualite: { competence: "coherence", preuves: [] } } } });
  expect(etat.executions.some(e => e.automatisation_id === enregistre.id)).toBe(false);
  await bouton(o, libelle).click();
  await expect(d).toContainText("Choix conservé");
  await d.getByLabel("Objectif de l’équipe").fill("Rechercher des faits puis rédiger le rapport");
  await bouton(d, "Proposer").click();
  await expect(appliquer(d)).toBeDisabled();
  await d.getByRole("checkbox", { name: /Je confirme/ }).check();
  await expect(appliquer(d)).toBeEnabled();
  expect(ecritures()).toEqual(["POST " + api]);
  expect(traces.erreurs).toEqual([]);
});

test("Un historique incohérent bloque la proposition puis la relecture peut aboutir", async ({ page }) => {
  const id = await creerNote(page);
  let panne = true;
  await page.route("**/api/v2/automatisations/laboratoire?*", r =>
    r.fulfill({ json: panne ? { ...historique(10), texte: "Privé" } : historique(0) }));
  await page.goto("/v2/?vue=board&direction=1&carte=" + id);
  const d = direction(page);
  await expect(d.getByRole("alert")).toContainText("incohérente");
  await expect(d).not.toContainText("Privé");
  await expect(appliquer(d)).toBeDisabled();
  panne = false;
  await bouton(d, "Réessayer").click();
  await bouton(d, "Essayer avec un budget").click();
  await bouton(d, "Proposer").click();
  await expect(d).toContainText("Aucun duel comparable");
  await expect(appliquer(d)).toBeEnabled();
});

test("Un verdict simulé peut être repris explicitement dans son projet sans devenir une préférence", async ({ page }, info) => {
  await ouvrir(page);
  const headers = { "X-Jarvis-Studio": "1" };
  const nom = "Groupe & décisions " + info.workerIndex;
  const r = await page.request.post("/api/v2/espaces", { headers, data: { nom, brief: "Le pilote ouvre le 7 avril." } });
  expect(r.ok()).toBe(true);
  const { objet_id, espace } = await r.json();
  const projet = encodeURIComponent(espace);
  const lien = "/v2/?vue=board&espace=" + projet + "&carte=" + objet_id;
  await page.goto(lien + "&laboratoire=1");
  const l = page.getByRole("dialog", { name: "Laboratoire d’évaluation" }), d = direction(page), o = orchestre(page);
  const objectif = "Résumer le lancement du pilote";
  await l.getByLabel("Objectif commun").fill(objectif);
  await l.getByLabel("Critères de réussite").fill("Ouverture du pilote");
  await bouton(l, "Relire avant envoi").click();
  await l.getByRole("checkbox").check();
  await bouton(l, "Lancer la simulation").click();
  await expect(bouton(l, "Décider")).toBeVisible({ timeout: 20_000 });
  await bouton(l, "Décider").click();
  await l.locator(".rlab-choix button").first().click();
  await bouton(l, "Confirmer le choix").click();
  await expect(bouton(l, libelle)).toBeEnabled();
  const traces = surveiller(page);
  await bouton(l, libelle).click();
  await expect(d.getByLabel("Objectif de l’équipe")).toHaveValue("");
  await expect(d.locator(".rd-reprise")).toContainText("Simulation · Rédaction");
  await bouton(d, "Reprendre l’objectif et le profil").click();
  await expect(d.getByLabel("Objectif de l’équipe")).toHaveValue(objectif);
  await expect(d).toContainText("Rédaction · Ton choix");
  await expect(d).toContainText("Aucun duel comparable");
  await appliquer(d).click();
  await expect(bouton(o, "Enregistrer")).toBeEnabled();
  expect(traces.appels.filter(a => a.startsWith("POST"))).toEqual([]);
  await bouton(o, "Enregistrer").click();
  await expect(bouton(o, "Préparer")).toBeEnabled();
  const etat: EtatAutomatisations = await (await page.request.get(api + "?espace=" + projet)).json();
  expect(etat.automatisations).toMatchObject([{ source_id: objet_id, nom: objectif, roles: ["redaction"],
    orchestre: { memoire: { redaction: { competence: "synthetiser", preuves: [] } }, autonomie: "vague" } }]);
  expect(etat.executions).toEqual([]);
  const ailleurs: EtatAutomatisations = await (await page.request.get(api + "?espace=accueil")).json();
  expect(ailleurs.automatisations.some(a => a.source_id === objet_id)).toBe(false);
  // Après révision le profil appartient à un autre rôle que celui qui est déjà configuré.
  await page.goto(lien + "&laboratoire=1");
  await bouton(l, "Réviser").click();
  await l.locator(".rlab-choix button").nth(1).click();
  await bouton(l, "Confirmer le choix").click();
  await bouton(l, libelle).click();
  await bouton(d, "Ajouter le rôle Recherche").click();
  await expect(d).toContainText("2 rôles");
  await expect(d).toContainText("sans passage ni dépendance");
  await expect(appliquer(d)).toBeDisabled();
  await d.getByRole("checkbox", { name: /budget plus élevé/ }).check();
  await appliquer(d).click();
  await bouton(o, "Enregistrer").click();
  await expect(bouton(o, "Préparer")).toBeEnabled();
  const suite: EtatAutomatisations = await (await page.request.get(api + "?espace=" + projet)).json();
  expect(suite.automatisations).toMatchObject([{ roles: ["redaction", "recherche"], version: 2,
    orchestre: { budget: 2, dependances: { redaction: [], recherche: [] }, memoire: {
      redaction: { competence: "synthetiser", preuves: [] }, recherche: { competence: "recouper", preuves: [] },
    } } }]);
  expect(suite.executions).toEqual([]);
  expect(traces.erreurs).toEqual([]);
});
