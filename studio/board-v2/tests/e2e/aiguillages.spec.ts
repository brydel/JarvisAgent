import { expect, test, type Locator, type Page } from "@playwright/test";
import type { CritereAiguillage, EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

const branches = ["oui", "non"] as const;
type Branche = typeof branches[number];
type Cartes = Record<"source" | Branche, string>;
const demo: Cartes = { source: "BO-demo-note", oui: "BO-demo-mission", non: "BO-demo-pdf" };
const api = "/api/v2/aiguillages";
const headers = { "X-Jarvis-Studio": "1" };
const bouton = (zone: Page | Locator, name: string) => zone.getByRole("button", { name, exact: true });
const champ = (d: Locator, name: string) => d.getByRole("combobox", { name, exact: true });
const dialogue = (page: Page) => page.getByRole("dialog", { name: "Connexions", exact: true });

async function editer(page: Page, source: string) {
  const entree = bouton(page, "Connexions");
  await expect(entree).toBeInViewport();
  await entree.click();
  const d = dialogue(page);
  await expect(d).toBeVisible();
  await expect.poll(() => d.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await champ(d, "Carte source").selectOption(source);
  return d;
}

async function verifierChamps(d: Locator, cartes: Cartes, critere: CritereAiguillage) {
  await expect(champ(d, "Carte source")).toHaveValue(cartes.source);
  await expect(champ(d, "Condition")).toHaveValue(critere);
  await expect(champ(d, "Si oui")).toHaveValue(cartes.oui);
  await expect(champ(d, "Sinon")).toHaveValue(cartes.non);
}

async function apercu(d: Locator, active: Branche) {
  for (const branche of branches) {
    await expect(d.locator(`[data-branche="${branche}"][data-active]`)).toHaveAttribute("data-active", String(branche === active));
  }
}

async function canevas(page: Page, active: Branche) {
  for (const branche of branches) {
    await expect(page.locator(`button.aiguillage-lien[data-branche="${branche}"]`))
      .toHaveAttribute("data-etat", branche === active ? "active" : "inactive");
  }
}

async function sansDebordement(page: Page, d: Locator) {
  await expect(d).toBeInViewport({ ratio: 0.99 });
  for (const zone of [page.locator("html"), d]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

async function retirer(page: Page, d: Locator) {
  await bouton(d, "Retirer la règle").click();
  await expect(bouton(d, "Confirmer le retrait")).toBeVisible();
  await sansDebordement(page, d);
  await bouton(d, "Confirmer le retrait").click();
  await expect(d).toBeHidden();
  await expect(page.locator("button.aiguillage-lien")).toHaveCount(0);
}

for (const width of [320, 390, 1440]) {
  test(`Connexions à ${width} px : simulation locale, annulation, enregistrement et retrait`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    const ecritures: string[] = [];
    page.on("request", r => {
      const chemin = new URL(r.url()).pathname;
      if (chemin.startsWith("/api/") && ["POST", "PUT", "PATCH", "DELETE"].includes(r.method())) ecritures.push(chemin);
    });
    await page.goto("/v2/?demo=1&vue=board&connexions=1");
    const d = dialogue(page);
    await verifierChamps(d, demo, "p1");
    await page.evaluate(() => document.fonts.ready);
    await sansDebordement(page, d);
    await apercu(d, "oui");
    await champ(d, "Condition").selectOption("p2");
    await apercu(d, "non");
    await bouton(d, "Tester la règle").click();
    await bouton(d, "Simuler oui").click();
    await apercu(d, "oui");
    await bouton(d, "Simuler non").click();
    await apercu(d, "non");
    await sansDebordement(page, d);
    if (width === 1440) await canevas(page, "oui");
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();

    await editer(page, demo.source);
    await verifierChamps(d, demo, "p1");
    await apercu(d, "oui");
    await champ(d, "Condition").selectOption("p2");
    // Une simulation opposée au résultat réel ne doit pas devenir l’état enregistré.
    await bouton(d, "Tester la règle").click();
    await bouton(d, "Simuler oui").click();
    await apercu(d, "oui");
    await bouton(d, "Enregistrer").click();
    await expect(d).toBeHidden();
    if (width === 1440) await canevas(page, "non");

    await editer(page, demo.source);
    await verifierChamps(d, demo, "p2");
    await apercu(d, "non");
    await page.keyboard.press("Escape");
    await expect(bouton(page, "Connexions")).toBeFocused();
    await editer(page, demo.source);
    await retirer(page, d);
    expect(ecritures).toEqual([]);
  });
}

async function lire(page: Page): Promise<EtatBoard> {
  const r = await page.request.get("/api/v2/board");
  expect(r.ok()).toBe(true);
  return r.json();
}

async function enregistrer(page: Page) {
  const reponse = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === "POST");
  await bouton(dialogue(page), "Enregistrer").click();
  return reponse;
}

async function preparer(page: Page): Promise<Cartes> {
  await ouvrir(page);
  async function note(titre: string, x: number, y: number) {
    const r = await page.request.post("/api/v2/objets", { headers, data: {
      type: "note", x, y, largeur: 336, hauteur: 222, meta: { titre }, contenu: titre, analyser: false, priorite: "P1",
    } });
    expect(r.ok()).toBe(true);
    return (await r.json()).objet_id as string;
  }
  const source = await note("Relecture du catalogue", 120, 280);
  const oui = await note("Traitement immédiat", 620, 95);
  const non = await note("Prochaine édition", 620, 490);
  await page.reload();
  await expect(page.locator(".react-flow__node-note")).toHaveCount(3);
  const d = await editer(page, source);
  await champ(d, "Condition").selectOption("p1");
  await champ(d, "Si oui").selectOption(oui);
  await champ(d, "Sinon").selectOption(non);
  await apercu(d, "oui");
  await bouton(d, "Tester la règle").click();
  await bouton(d, "Simuler non").click();
  await apercu(d, "non");
  expect((await lire(page)).liens).toHaveLength(0);
  expect((await enregistrer(page)).ok()).toBe(true);
  await expect(d).toBeHidden();
  await canevas(page, "oui");
  return { source, oui, non };
}

async function verifierRelations(page: Page, cartes: Cartes, critere: CritereAiguillage | null, active: Branche | null) {
  const { objets, liens } = await lire(page);
  expect(liens).toHaveLength(2);
  for (const branche of branches) {
    const lien = liens.find(l => l.source_id === cartes.source && l.cible_id === cartes[branche]);
    expect(lien?.style).toBe(critere ? "alimente" : "defaut");
    expect(lien?.regle || "").toBe(critere ? `${critere}:${branche}` : "");
    const cible = objets.find(o => o.id === cartes[branche]);
    expect(cible).toBeDefined();
    expect(cible?.relations?.alimentee_par.map(r => [r.id, r.lien_id]) ?? [])
      .toEqual(active === branche ? [[cartes.source, lien?.id]] : []);
  }
  return liens.map(l => l.id).sort();
}

test("la priorité redirige le contenu, le retrait conserve les deux liens simples", async ({ page }) => {
  const cartes = await preparer(page);
  const ids = await verifierRelations(page, cartes, "p1", "oui");
  const source = page.locator(`.react-flow__node[data-id="${cartes.source}"]`);
  await bouton(source, "Actions de la carte").click();
  await page.getByRole("menuitemradio", { name: "P2", exact: true }).click();
  await expect.poll(async () => (await lire(page)).objets.find(o => o.id === cartes.source)?.priorite).toBe("P2");
  await canevas(page, "non");
  await verifierRelations(page, cartes, "p1", "non");
  await page.reload();
  await canevas(page, "non");
  await verifierRelations(page, cartes, "p1", "non");
  const d = await editer(page, cartes.source);
  await verifierChamps(d, cartes, "p1");
  await apercu(d, "non");
  await retirer(page, d);
  expect(await verifierRelations(page, cartes, null, null)).toEqual(ids);
});

test("un conflit protège les deux branches et permet de récupérer la règle concurrente", async ({ page }) => {
  const cartes = await preparer(page);
  const d = await editer(page, cartes.source);
  await champ(d, "Condition").selectOption("p3");
  const { espace, liens } = await lire(page);
  const versions = Object.fromEntries(liens.map(l => [l.id, l.version]));
  // La seconde écriture passe juste avant la requête du formulaire, après la préparation de son brouillon.
  let concurrent = false;
  await page.route("**" + api, async route => {
    const r = await page.request.post(api, { headers, data: {
      espace, source_id: cartes.source, critere: "p2", oui_id: cartes.oui, non_id: cartes.non, versions,
    } });
    concurrent = r.ok();
    await route.continue();
  }, { times: 1 });
  const r = await enregistrer(page);
  expect(concurrent).toBe(true);
  expect(r.request().postDataJSON()).toMatchObject({ critere: "p3", versions });
  expect(r.status()).toBe(409);
  await expect(d.getByRole("alert")).toBeVisible();
  await verifierRelations(page, cartes, "p2", "non");
  await bouton(d, "Actualiser la règle").click();
  await verifierChamps(d, cartes, "p2");
  await apercu(d, "non");
});

test("au clavier, une branche ouvre sa règle et le critère de fin ne s’applique qu’au travail suivi", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board");
  const lien = page.locator("button.aiguillage-lien[data-branche=non]");
  await lien.focus();
  await page.keyboard.press("Enter");
  const d = dialogue(page);
  await verifierChamps(d, demo, "p1");
  await expect(champ(d, "Condition").locator("option[value=termine]")).toHaveJSProperty("disabled", true);
  await bouton(d, "Inverser les destinations").click();
  await verifierChamps(d, { source: demo.source, oui: demo.non, non: demo.oui }, "p1");
  await champ(d, "Carte source").selectOption("BO-demo-mission");
  await champ(d, "Condition").selectOption("termine");
  await champ(d, "Si oui").selectOption("BO-demo-audio");
  await expect(champ(d, "Sinon")).toHaveValue("");
  await apercu(d, "non");
  await expect(d.getByRole("status")).toHaveText("Aucune carte ne recevra le contexte.");
  await bouton(d, "Enregistrer").click();
  await expect(d).toBeHidden();
  await expect(page.locator("button.aiguillage-lien[data-branche=oui][data-etat=inactive]")).toHaveCount(1);
  await editer(page, "BO-demo-mission");
  await verifierChamps(d, { source: demo.oui, oui: "BO-demo-audio", non: "" }, "termine");
});

test("un grand Board permet de chercher dans toutes les cartes sans monter des milliers d’options", async ({ page }) => {
  await page.goto("/v2/?demo=1&vue=board&charge=1000&connexions=1");
  const d = dialogue(page);
  await expect(d).toBeVisible();
  await expect(d.locator("option")).toHaveCount(4);
  const ouvrirRecherche = bouton(d, "Si oui");
  await ouvrirRecherche.click();
  const recherche = page.getByRole("dialog", { name: "Si oui", exact: true });
  await expect(recherche).toBeVisible();
  await expect(recherche.locator(".cx-liste button")).toHaveCount(21);
  await bouton(recherche, "Page suivante").click();
  await expect(recherche.getByRole("status")).toHaveText(/^21–40 sur/);
  const champFiltre = recherche.getByRole("searchbox", { name: "Rechercher une carte" });
  await champFiltre.fill("carte 999");
  await expect(recherche.getByRole("status")).toHaveText("1–1 sur 1");
  await champFiltre.press("Enter");
  await expect(recherche).toBeHidden();
  await expect(ouvrirRecherche).toHaveText("Carte 999");
  await bouton(d, "Carte source").click();
  const depart = page.getByRole("dialog", { name: "Carte source", exact: true });
  await depart.getByRole("searchbox").fill("REGLE");
  await expect(depart.getByRole("status")).toHaveText("1–1 sur 1");
  await page.keyboard.press("Escape");
  await expect(depart).toBeHidden();
  await expect(d).toBeVisible();
});
