import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ouvrir } from "./outils";
import type { VersionAtelier } from "../../src/automatisations/types";
import type { Historique } from "../../src/laboratoire/types";

test.use({ reducedMotion: "reduce", actionTimeout: 10_000 });
const demo = "/v2/?demo=1&vue=board&laboratoire=1";
const board = "/v2/?vue=board&laboratoire=1";
const api = "/api/v2/automatisations/laboratoire";
const atelier = "/api/v2/automatisations/atelier";
const labo = (page: Page) => page.getByRole("dialog", { name: "Laboratoire d’évaluation", exact: true });
const bouton = (d: Locator, name: string) => d.getByRole("button", { name, exact: true });
const champ = (d: Locator, name: string) => d.getByLabel(name, { exact: true });
const verifierA = (d: Locator) => d.getByRole("img", { name: "3 critères étayés sur 4" });

async function dimensions(page: Page) {
  const d = labo(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(d).toBeInViewport({ ratio: .99 });
  for (const zone of [page.locator("html"), d]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const horsCadre = await d.locator("button:visible, summary:visible, input:visible, textarea:visible, select:visible")
    .evaluateAll(elements => elements.filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.left < -1 || rect.right > innerWidth + 1;
    }).map(el => el.getAttribute("aria-label") ?? el.textContent));
  expect(horsCadre).toEqual([]);
}

function surveiller(page: Page) {
  const appels: string[] = [], erreurs: string[] = [], fuites: string[] = [];
  page.on("pageerror", e => erreurs.push(e.message));
  page.on("request", r => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/") && r.method() === "POST") appels.push(url.pathname);
    if ([...url.searchParams.values(), r.postData() ?? ""].some(t => t.includes("LocalUniquement"))) fuites.push(url.pathname);
  });
  return { appels, erreurs, fuites };
}

for (const [width, height] of [[1440, 900], [768, 620], [740, 375], [390, 844], [320, 640]] as const) {
  test("De la synthèse au passage et aux mesures sans débordement à " + width + " px", async ({ page }) => {
    await page.setViewportSize({ width, height });
    const traces = surveiller(page);
    await page.goto(demo);
    const d = labo(page);
    await expect(verifierA(d)).toBeAttached();
    await expect(d.getByRole("img", { name: "4 critères étayés sur 4" })).toBeAttached();
    await expect(d.getByText("75 %", { exact: true })).toBeVisible();
    await dimensions(page);
    await d.getByRole("button", { name: /Voir les preuves/ }).click();
    const preuve = d.locator(".rlab-detail");
    await expect(preuve).toContainText("Valeur à vérifier");
    await expect(preuve).toContainText("15 000 $ CA");
    await expect(preuve).toContainText("12 500 $ CA");
    await dimensions(page);
    await bouton(d, "Réponse B").click();
    await d.getByRole("button", { name: /Lina valide/ }).click();
    await expect(preuve).toContainText("Compte rendu du 3 juin");
    await expect(preuve).toContainText("Concordance");
    await d.getByText(/Critères de réussite ·/).click();
    await expect(d.locator(".rlab-critere")).toHaveCount(4);
    await bouton(d, "Mesures").click();
    await expect(d.getByRole("table")).toContainText("0,0124 $");
    await d.getByText("Comparer critère par critère").click();
    await dimensions(page);
    await bouton(d, "A · Budget du pilote · À vérifier").click();
    await expect(preuve).toContainText("15 000 $ CA");
    await bouton(d, "Mesures").click();
    await d.getByText("Estimer avec mes tarifs").click();
    await champ(d, "Entrée A").fill("2,5");
    await champ(d, "Sortie A").fill("10");
    await expect(d.locator("output").first()).toHaveText("≈ 0,00434 $");
    await d.getByText("Comment lire ces résultats ?").click();
    await expect(d.getByText(/peut manquer une contradiction/)).toBeVisible();
    await dimensions(page);
    await bouton(d, "Décider").click();
    await expect(bouton(d, "Confirmer le choix")).toBeDisabled();
    await dimensions(page);
    await bouton(d, "Retour").click();
    await bouton(d, "Améliorer").click();
    await dimensions(page);
    await bouton(d, "Retour").click();
    await bouton(d, "Nouvel essai").click();
    await dimensions(page);
    await bouton(d, "Coller deux réponses").click();
    await dimensions(page);
    expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
  });
}

for (const tirage of [0, 255]) {
  test("Verdict à l’aveugle puis révision avec tirage " + tirage, async ({ page }) => {
    await page.addInitScript(valeur => {
      const original = crypto.getRandomValues.bind(crypto);
      Object.defineProperty(crypto, "getRandomValues", { value: (tableau: Uint8Array) =>
        tableau instanceof Uint8Array && tableau.length === 1 ? tableau.fill(valeur) : original(tableau) });
    }, tirage);
    const traces = surveiller(page);
    await page.goto(demo);
    const d = labo(page);
    await bouton(d, "Lecture à l’aveugle").click();
    await expect(d).not.toContainText(/Rédaction|Recherche|75 %|Valeur à vérifier|0,0124/);
    await expect(bouton(d, "Mesures")).toBeDisabled();
    await expect(bouton(d, "Preuves")).toBeDisabled();
    await expect(d.locator(".rlab-config").first()).toContainText(tirage === 0 ? "12 500 $ CA" : "15 000 $ CA");
    await bouton(d, "Décider").click();
    await expect(d).not.toContainText(/Rédaction|Recherche/);
    await d.getByRole("button", { name: /Réponse A/ }).click();
    await bouton(d, "Confirmer le choix").click();
    await expect(d.getByRole("status")).toContainText("Ta réponse A correspond à la variante " + (tirage === 0 ? "B." : "A."));
    await expect(d.getByRole("status")).toContainText(tirage === 0 ? "Variante B" : "Variante A");
    await bouton(d, "Réviser").click();
    await bouton(d, "Égalité").click();
    await champ(d, "Motif").selectOption("incertain");
    await bouton(d, "Confirmer le choix").click();
    await expect(d.getByRole("status")).toContainText("Égalité · Écart insuffisant");
    await bouton(d, "Historique des essais").click();
    await d.getByRole("button", { name: /pilote à Montréal.*Égalité/ }).click();
    await bouton(d, "Réviser").click();
    await d.getByText("Décisions précédentes").click();
    await expect(d.locator("details")).toContainText(tirage === 0 ? "Variante B" : "Variante A");
    expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
  });
}

test("Corriger un montant localement, conserver la saisie et l’effacer explicitement", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(demo);
  const d = labo(page);
  await bouton(d, "Modifier l’exemple").click();
  const texte = champ(d, "Réponse A");
  await texte.fill((await texte.inputValue()).replace("15 000", "12 500"));
  await page.keyboard.press("Escape");
  await bouton(d, "Rester").click();
  await bouton(d, "Comparer localement").click();
  await expect(d.getByRole("img", { name: "4 critères étayés sur 4" })).toHaveCount(2);
  await expect(d).toContainText("Lecture locale");
  await expect(d).not.toContainText("0,0124");
  await bouton(d, "Historique des essais").click();
  await bouton(d, "Garder").click();
  await bouton(d, "Nouvel essai").click();
  await bouton(d, "Effacer").click();
  await bouton(d, "Coller deux réponses").click();
  await expect(champ(d, "Réponse A")).toHaveValue("");
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

test("Du constat au brouillon puis à la relecture d’une version partagée par la personne", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(demo);
  const d = labo(page);
  await bouton(d, "Améliorer").click();
  await expect(d).toContainText("Rattache chaque chiffre");
  await bouton(d, "Ouvrir le brouillon").click();
  const a = page.getByRole("dialog", { name: "Atelier de compétences" });
  await expect(champ(a, "Consigne")).toHaveValue(/Rattache chaque chiffre/);
  await expect(champ(a, "Consigne")).not.toHaveValue(/15 000/);
  await bouton(a, "Tester").click();
  await expect(champ(a, "Texte d’essai")).toHaveValue(/15 000/);
  await bouton(a, "Vérifier le texte").click();
  await bouton(a, "Partager au projet").click();
  await bouton(a, "Confirmer le partage").click();
  await bouton(a, "Comparer cette version").click();
  await expect(d).toContainText("Tester la nouvelle version");
  await expect(champ(d, "Compétence A")).toHaveValue("synthetiser");
  await expect(champ(d, "Compétence B")).toHaveValue(/\/1$/);
  await expect(champ(d, "Objectif commun")).toHaveValue(/Montréal/);
  await expect(champ(d, "Réponse B")).toHaveValue("");
  await champ(d, "Réponse B").fill((await champ(d, "Réponse A").inputValue()).replace("15 000", "12 500"));
  await bouton(d, "Comparer localement").click();
  await expect(verifierA(d)).toBeAttached();
  await expect(d.getByRole("img", { name: "4 critères étayés sur 4" })).toBeAttached();
  await expect(d).toContainText("· v1");
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

async function poster<T>(page: Page, url: string, data: object): Promise<T> {
  const r = await page.request.post(url, { headers: { "X-Jarvis-Studio": "1" }, data: { espace: "accueil", ...data } });
  expect(r.ok(), url).toBe(true);
  return r.json();
}

async function note(page: Page, contenu: string) {
  const { objet_id } = await poster<{ objet_id: string }>(page, "/api/v2/objets", { type: "note", contenu, analyser: false });
  return objet_id;
}
async function historique(page: Page): Promise<Historique> {
  return (await page.request.get(api + "?espace=accueil")).json();
}

async function definir(d: Locator) {
  await champ(d, "Objectif commun").fill("Évaluer les informations du dossier");
  await champ(d, "Critères de réussite").fill("Point de contrôle privé\nBudget du projet");
}

async function relire(d: Locator) {
  await bouton(d, "Relire avant envoi").click();
  await expect(d).toContainText("Relire les deux documents");
  await expect(bouton(d, "Lancer la simulation")).toBeDisabled();
  await expect(d.locator(".rlab-document")).toHaveCount(2);
  await expect(d).not.toContainText("Point de contrôle privé");
  await d.getByRole("checkbox").check();
}

test("Session Studio, aucune saisie locale ne traverse l’API, même en changeant de mode", async ({ page }) => {
  await ouvrir(page);
  const id = await note(page, "Mission du jour");
  const traces = surveiller(page);
  await page.goto(board + "&carte=" + id);
  const d = labo(page);
  await bouton(d, "Coller deux réponses").click();
  await champ(d, "Objectif commun").fill("Objectif LocalUniquement");
  await champ(d, "Critères de réussite").fill("Critère LocalUniquement");
  await champ(d, "Texte de référence").fill("Texte LocalUniquement");
  await champ(d, "Réponse A").fill("Réponse LocalUniquement");
  await champ(d, "Réponse B").fill("Autre réponse LocalUniquement");
  await bouton(d, "Sur le Board").click();
  await expect(champ(d, "Objectif commun")).toHaveValue("");
  await definir(d);
  await relire(d);
  await bouton(d, "Modifier").click();
  await bouton(d, "Coller deux réponses").click();
  await expect(champ(d, "Critères de réussite")).toHaveValue("Critère LocalUniquement");
  await bouton(d, "Comparer localement").click();
  await bouton(d, "Décider").click();
  await bouton(d, "Égalité").click();
  await bouton(d, "Confirmer le choix").click();
  await expect(d.getByRole("status")).toContainText("Égalité");
  expect((await historique(page)).essais).toEqual([]);
  expect(traces).toEqual({ appels: [api], erreurs: [], fuites: [] });
});

test("Même carte, mêmes preuves, deux versions immuables et une décision conservée dans Studio", async ({ page }) => {
  await ouvrir(page);
  const source = await note(page, "Le budget du projet est de 14 000 euros.");
  const preuve = await note(page, "Le lot Obsidienne est prêt le 11 juin.");
  const fiche = { nom: "Synthèse Obsidienne", role: "redaction", competence: "synthetiser",
    consigne: "Distingue les faits des priorités.", mots: "Obsidienne", maximum: 10, requis: "validation", interdits: "" };
  const un = await poster<VersionAtelier>(page, atelier, { fiche });
  const deux = await poster<VersionAtelier>(page, atelier, { fiche: { ...fiche, consigne: "Relie les faits aux pièces validées." },
    origine: { id: un.id, version: un.version } });
  const actions: string[] = [];
  page.on("request", r => {
    if (new URL(r.url()).pathname === api && r.method() === "POST") actions.push(r.postDataJSON().action);
  });
  await page.goto("/v2/?vue=board&atelier=1&carte=" + source);
  const a = page.getByRole("dialog", { name: "Atelier de compétences" });
  await bouton(a, "Bibliothèque").click();
  await bouton(a, fiche.nom).click();
  await bouton(a, "Comparer au laboratoire").click();
  const d = labo(page);
  await expect(champ(d, "Compétence A")).toHaveValue(un.id + "/1");
  await expect(champ(d, "Compétence B")).toHaveValue(deux.id + "/2");
  await definir(d);
  await d.getByText(/Mémoire commune/).click();
  await champ(d, "Chercher un passage").fill("Obsidienne");
  await bouton(d, "Chercher").click();
  await d.locator(".rlab-passage", { hasText: "Obsidienne" }).click();
  await relire(d);
  const docs = d.locator(".rlab-document");
  await expect(docs.nth(0)).toContainText("v1 — Distingue les faits");
  await expect(docs.nth(1)).toContainText("v2 — Relie les faits");
  for (const i of [0, 1]) await expect(docs.nth(i)).toContainText("[" + preuve + "]");
  expect(actions).toEqual(["preparer"]);
  expect((await historique(page)).essais).toHaveLength(0);
  await bouton(d, "Lancer la simulation").click();
  await expect(bouton(d, "Mesures")).toBeVisible({ timeout: 20000 });
  await bouton(d, "Mesures").click();
  await expect(d).toContainText("Seule la version change");
  await expect(d).toContainText("exclues des préférences");
  await d.getByText("Contraintes des compétences").click();
  await expect(d.getByText(/Termes manquants · validation/).first()).toBeVisible();
  await bouton(d, "Décider").click();
  await expect(d.locator("option[value=cout]")).toHaveJSProperty("disabled", true);
  await bouton(d, "Aucune des deux").click();
  await champ(d, "Motif").selectOption("consignes");
  await bouton(d, "Confirmer le choix").click();
  await expect(d.getByRole("status")).toContainText("Aucune des deux");
  const h = await historique(page);
  expect(h.essais).toHaveLength(1);
  expect(h.essais[0]).toMatchObject({ source_id: source, simulation: true,
    verdict: { revision: 1, choix: "aucun", motif: "consignes" } });
  expect(actions.filter(x => x === "lancer" || x === "decider")).toEqual(["lancer", "decider"]);
  const donnees = await (await page.request.get("/api/v2/board")).json();
  const carte = donnees.objets.find((o: { mission_id?: string }) => o.mission_id === h.essais[0]?.mission_id);
  expect(carte.mission.laboratoire).toBe(true);
  expect(carte.artefacts).toEqual([]);
  await page.goto("/v2/?vue=board&carte=" + carte.id);
  await page.getByRole("button", { name: "Ouvrir la comparaison du laboratoire" }).click();
  await expect(d.getByRole("status")).toContainText("Respect des consignes");
  await page.goto(board + "&carte=" + carte.id);
  await expect(d.getByRole("status")).toContainText("Respect des consignes");
  await bouton(d, "Rejouer").click();
  await expect(champ(d, "Carte source")).toHaveValue(source);
  await expect(champ(d, "Compétence A")).toHaveValue(un.id + "/1");
  await expect(d).toContainText("Mémoire commune · 1 / 3");
  expect(actions.filter(x => x === "lancer")).toHaveLength(1);
});

test("Une source corrigée après l’aperçu oblige à relire les deux documents", async ({ page }) => {
  await ouvrir(page);
  const id = await note(page, "Le budget du projet est de 14 000 euros.");
  await page.goto(board + "&carte=" + id);
  const d = labo(page);
  await definir(d);
  await relire(d);
  await poster(page, "/api/v2/objets/" + id + "/texte", { version: 1, contenu: "Le budget est de 12 000 euros." });
  await bouton(d, "Lancer la simulation").click();
  await expect(d.getByRole("alert")).toContainText("changé");
  expect((await historique(page)).essais).toHaveLength(0);
  await bouton(d, "Modifier").click();
  await relire(d);
  await expect(d.locator(".rlab-document").first()).toContainText("12 000 euros");
});

test("Une personne peut interrompre la comparaison avant son exécution", async ({ page }) => {
  await ouvrir(page);
  const id = await note(page, "Pilote à Ottawa");
  const pause = process.env.JARVIS_E2E_PAUSE!;
  fs.writeFileSync(pause, "pause");
  try {
    await page.goto(board + "&carte=" + id);
    const d = labo(page);
    await definir(d);
    await relire(d);
    await bouton(d, "Lancer la simulation").click();
    await bouton(d, "Arrêter l’essai").click();
    await bouton(d, "Poursuivre").click();
    await bouton(d, "Arrêter l’essai").click();
    await bouton(d, "Confirmer l’arrêt").click();
    await expect(d).toContainText("Comparaison incomplète");
    await expect(bouton(d, "Décider")).toHaveCount(0);
    expect((await historique(page)).essais[0]?.statut).toBe("CANCELLED");
  } finally {
    fs.unlinkSync(pause);
  }
});

test("Depuis une carte, ouvrir le laboratoire par le menu puis la palette, sans lancer de mission", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto("/v2/?demo=1&vue=board");
  const d = labo(page), carte = page.locator('.react-flow__node[data-id="BO-demo-note"]');
  await carte.hover();
  await bouton(carte, "Actions de la carte").click();
  await page.getByRole("menuitem", { name: "Laboratoire d’évaluation", exact: true }).click();
  await expect(d).toBeVisible();
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  await expect(page).toHaveURL(/laboratoire=1/);
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
  await expect(page).not.toHaveURL(/laboratoire=/);
  await page.keyboard.press("Control+k");
  const recherche = page.getByRole("combobox", { name: "Chercher une commande" });
  await recherche.fill("comparer agents");
  await recherche.press("Enter");
  await expect(d).toBeVisible();
  await expect(page).toHaveURL(/carte=BO-demo-note/);
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

test("Une réponse longue ne reçoit aucun score si la lecture est incomplète", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(demo);
  const d = labo(page);
  await bouton(d, "Modifier l’exemple").click();
  await champ(d, "Réponse A").fill("Le budget du pilote est de 12 500 $ CA. ".repeat(120) + "Le budget est de 15 000 $ CA.");
  await bouton(d, "Comparer localement").click();
  await expect(d.getByRole("img", { name: "Lecture insuffisante" })).toBeVisible();
  await expect(d.getByRole("img", { name: "4 critères étayés sur 4" })).toHaveCount(1);
  const a = d.locator(".rlab-variante").first();
  await expect(a).toContainText("Analyse partielle");
  await expect(a).not.toContainText("%");
  await expect(d.locator(".rlab-signal")).toContainText("Lecture partielle");
  await bouton(d, "Examiner la réponse A").click();
  await expect(d).toContainText("Une limite de longueur a été atteinte.");
  await dimensions(page);
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

test("Une valeur suspecte passe avant les formulations vagues et on peut isoler les alertes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const traces = surveiller(page);
  await page.goto(demo);
  const d = labo(page);
  await bouton(d, "Modifier l’exemple").click();
  const source = d.getByRole("textbox", { name: "Texte de référence", exact: true });
  const a = champ(d, "Réponse A");
  await source.fill((await source.inputValue()) + "\nLes équipes signent le règlement.\nLe lieu est accessible.");
  await a.fill("Le soleil se couche. Les tarifs sont inconnus.\n" + await a.inputValue() +
    "\nLes équipes signent le règlement. Le lieu est accessible.");
  await bouton(d, "Comparer localement").click();
  await expect(d.locator(".rlab-signal")).toContainText("Valeur à vérifier");
  await bouton(d, "Améliorer").click();
  await expect(d.locator(".rlab-detail")).toContainText("Rattache chaque chiffre");
  await bouton(d, "Retour").click();
  await d.getByRole("button", { name: /Voir les preuves/ }).click();
  const liste = d.getByRole("group", { name: "Phrases de la réponse" }).getByRole("button");
  await expect(liste).toHaveCount(8);
  await bouton(d, "À vérifier · 3").click();
  await expect(liste).toHaveCount(3);
  await expect(d.locator(".rlab-detail")).toContainText("15 000 $ CA");
  await dimensions(page);
  await d.getByText(/Critères de réussite ·/).click();
  await d.locator(".rlab-critere").first().click();
  await expect(liste).toHaveCount(8);
  await expect(d.locator(".rlab-detail")).toContainText("Le pilote de Roseline ouvre à Montréal");
  await bouton(d, "À vérifier · 3").click();
  await expect(liste).toHaveCount(3);
  await expect(d.locator(".rlab-detail")).toContainText("Le soleil se couche.");
  await bouton(d, "Réponse B").click();
  await expect(liste).toHaveCount(4);
  await dimensions(page);
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

test("Refuser un collage trop long préserve le texte et avertit au lieu de le couper", async ({ page }) => {
  const traces = surveiller(page);
  await page.goto(demo);
  const d = labo(page);
  await bouton(d, "Modifier l’exemple").click();
  const a = champ(d, "Réponse A");
  const initial = await a.inputValue();
  const annule = await a.evaluate(champ => {
    const pressePapiers = new DataTransfer();
    pressePapiers.setData("text/plain", "LocalUniquement".repeat(2000));
    return !champ.dispatchEvent(new ClipboardEvent("paste", { clipboardData: pressePapiers, bubbles: true, cancelable: true }));
  });
  expect(annule).toBe(true);
  await expect(d.getByRole("alert")).toContainText("Texte trop long");
  await expect(a).toHaveValue(initial);
  await a.fill(initial.replace("15 000", "12 500"));
  await expect(d.getByRole("alert")).toHaveCount(0);
  await bouton(d, "Comparer localement").click();
  await expect(d.getByRole("img", { name: "4 critères étayés sur 4" })).toHaveCount(2);
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});

test("Un millier de cartes, vingt résultats et la correspondance exacte en premier au clavier", async ({ page }) => {
  const traces = surveiller(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(demo + "&charge=1000");
  const d = labo(page);
  await bouton(d, "Nouvel essai").click();
  const source = bouton(d, "Carte source");
  await expect(d.locator("select[aria-label='Carte source']")).toHaveCount(0);
  await source.click();
  const recherche = page.getByRole("dialog", { name: "Carte source", exact: true });
  const filtre = recherche.getByRole("searchbox", { name: "Rechercher une carte" });
  const lignes = recherche.locator(".cx-liste button");
  await expect(lignes).toHaveCount(20);
  await bouton(recherche, "Page suivante").click();
  await expect(recherche.getByRole("status")).toHaveText(/^21–40 sur/);
  await filtre.fill("càrte   96");
  await expect(lignes.first()).toHaveText("Carte 96Note");
  await expect(lignes.nth(1)).toBeVisible();
  await filtre.press("Enter");
  await expect(recherche).toBeHidden();
  await expect(source).toHaveText("Carte 96");
  await source.click();
  await filtre.fill("bo-charge996");
  await expect(lignes).toHaveCount(1);
  await filtre.press("Escape");
  await expect(recherche).toBeHidden();
  await expect(source).toHaveText("Carte 96");
  await dimensions(page);
  expect(traces).toEqual({ appels: [], erreurs: [], fuites: [] });
});
