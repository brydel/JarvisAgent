import { expect, test } from "@playwright/test";
import { ouvrir } from "./outils";

test("les décisions du Board ouvrent la bonne mission sans approuver ni modifier le projet", async ({ page }) => {
  await ouvrir(page);
  const projet = "Decisions-e2e";
  async function mission(espace: string, objectif: string, x: number) {
    const reponse = await page.request.post("/api/v2/missions", {
      headers: { "X-Jarvis-Studio": "1" }, data: { espace, objectif, x, y: 100 },
    });
    expect(reponse.ok()).toBe(true);
    return await reponse.json() as { mission_id: string; objet_id: string };
  }
  const cadrage = await mission(projet, "Préparer le cadrage", 100);
  const synthese = await mission(projet, "Relire la synthèse", 640);
  const autre = await mission("Autre-e2e", "Projet confidentiel", 100);

  // Seule la réponse globale des approbations est simulée. Les cartes et leur inspection sont réelles.
  const demande = (id: string, mission_id: string, type: string) => ({
    id, mission_id, type, niveau: "L2", tache_id: "TA-" + id, demandeur: "studio", travail: "", cree: 1700000000,
  });
  const relecture = demande("AP-2", synthese.mission_id, "tests");
  const approbations = [
    demande("AP-1", cadrage.mission_id, "recherche"), relecture, relecture,
    demande("AP-3", autre.mission_id, "design"), demande("AP-4", synthese.mission_id, "analyse_document"),
  ];
  await page.route("**/api/approbations", route => route.fulfill({ json: { approbations } }));
  await page.goto("/v2/?vue=board&espace=" + projet);
  const cloche = page.getByRole("button", { name: "Décisions du projet (3)" });
  const liste = page.getByRole("dialog", { name: "Décisions du projet" });
  await expect(cloche).toBeVisible();
  const mutations: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.startsWith("/api/") && !["GET", "HEAD"].includes(requete.method())) mutations.push(chemin);
  });

  await cloche.press("Enter");
  await expect(liste.getByRole("button")).toHaveCount(3);
  await expect(liste).not.toContainText("Projet confidentiel");
  await expect(liste).not.toContainText("Design");
  await expect(liste.getByRole("button", { name: /Relire la synthèse.*Tests/ })).toHaveCount(1);
  await expect(liste.getByRole("button", { name: /Relire la synthèse.*Analyse du document/ })).toHaveCount(1);
  await expect(liste.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(liste).toBeHidden();
  await expect(cloche).toBeFocused();

  await cloche.click();
  await liste.getByRole("button", { name: /Relire la synthèse.*Tests/ }).click();
  await expect(liste).toBeHidden();
  await expect(page.locator(`.react-flow__node.selected[data-id="${synthese.objet_id}"]`)).toBeVisible();
  const panneau = page.getByRole("complementary", { name: "Panneau contextuel" });
  await expect(panneau).toContainText("Relire la synthèse");
  await expect(panneau.getByRole("button", { name: "Approuver" }).first()).toBeVisible();
  expect(mutations).toEqual([]);
});

test("la démonstration garde la décision dans l’onglet, sans requête API", async ({ page }) => {
  const requetes: string[] = [];
  page.on("request", requete => {
    const chemin = new URL(requete.url()).pathname;
    if (chemin.startsWith("/api/")) requetes.push(chemin);
  });
  await page.goto("/v2/?demo=1&vue=board");
  const cloche = page.getByRole("button", { name: "Décisions du projet (1)" });
  await cloche.click();
  await page.getByRole("dialog", { name: "Décisions du projet" }).getByRole("button").click();
  const mission = page.locator('.react-flow__node[data-id="BO-demo-mission"]');
  await expect(mission).toHaveClass(/selected/);
  await expect(cloche).toBeVisible();
  await page.getByRole("button", { name: "Refuser", exact: true }).click();
  await expect(cloche).toBeHidden();
  await expect(mission).not.toContainText("Attend ta décision");
  const navigation = page.getByRole("navigation", { name: "Sections", exact: true });
  await navigation.getByRole("button", { name: "Missions" }).click();
  await navigation.getByRole("button", { name: "Board" }).click();
  await expect(mission).toHaveClass(/selected/);
  await expect(cloche).toBeHidden();
  await expect(page.getByRole("button", { name: "Refuser", exact: true })).toBeHidden();
  await page.reload();
  await expect(cloche).toBeVisible();
  expect(requetes).toEqual([]);
});
