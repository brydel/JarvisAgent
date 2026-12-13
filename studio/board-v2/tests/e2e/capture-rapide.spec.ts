import { expect, test, type Page } from "@playwright/test";
import type { EtatBoard } from "../../src/types";
import { ouvrir } from "./outils";

test.use({ reducedMotion: "reduce" });

async function objets(page: Page) {
  const reponse = await page.request.get("/api/v2/board");
  expect(reponse.ok()).toBe(true);
  return ((await reponse.json()) as EtatBoard).objets;
}

test("double-clic sur le fond, abandon puis création d’une note annulable sans analyse", async ({ page }) => {
  await ouvrir(page);
  const fond = page.locator(".react-flow__pane");
  // Hors de l’invitation centrale du Board vide et des barres flottantes.
  const position = { x: 260, y: 180 };
  const dialogue = page.getByRole("dialog", { name: "Saisie rapide" });
  const champ = dialogue.getByRole("textbox", { name: "Contenu" });
  await fond.dblclick({ position });
  await expect(champ).toBeFocused();
  await expect(champ).toHaveAttribute("maxlength", "1000");
  await expect(dialogue.getByRole("button", { name: "Poser" })).toBeDisabled();
  await champ.fill("Brouillon abandonné");
  await champ.press("Escape");
  await expect(dialogue).toBeHidden();
  expect(await objets(page)).toHaveLength(0);

  await fond.dblclick({ position });
  await expect(champ).toHaveValue("");
  await expect(dialogue.getByRole("radio", { name: "Note", exact: true })).toBeChecked();
  const contenu = "Couverture d’hiver\nLaisser le ciel libre pour le titre.";
  await champ.fill(contenu);
  const envoi = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v2/objets");
  await champ.press("Control+Enter");
  const reponse = await envoi;
  expect(reponse.ok()).toBe(true);
  expect(reponse.request().postDataJSON()).toMatchObject({ type: "note", contenu, analyser: false });
  const { objet_id } = await reponse.json();
  await expect(dialogue).toBeHidden();
  const note = page.locator(`.react-flow__node-note[data-id="${objet_id}"]`);
  await expect(note).toContainText("Laisser le ciel libre pour le titre.");
  expect(await objets(page)).toEqual([expect.objectContaining({ id: objet_id, type: "note", contenu })]);
  await page.keyboard.press("Control+z");
  await expect.poll(() => objets(page)).toHaveLength(0);
  await expect(note).toHaveCount(0);
});

test("à 320 px, poser un pense-bête en démo sans débordement", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/v2/?demo=1");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await page.getByRole("button", { name: "Saisie rapide", exact: true }).click();
  const dialogue = page.getByRole("dialog", { name: "Saisie rapide" });
  await expect(dialogue).toBeInViewport({ ratio: 0.99 });
  await dialogue.getByText("Pense-bête", { exact: true }).click();
  await expect(dialogue.getByRole("radio", { name: "Pense-bête" })).toBeChecked();
  const texte = "Relire la légende";
  await dialogue.getByRole("textbox", { name: "Contenu" }).fill(texte);
  for (const zone of [page.locator("html"), dialogue]) {
    await expect.poll(() => zone.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const poser = dialogue.getByRole("button", { name: "Poser" });
  await expect(poser).toBeInViewport({ ratio: 0.99 });
  await poser.click();
  await expect(dialogue).toBeHidden();
  await expect(page.locator(".react-flow__node-adhesif").filter({ hasText: texte })).toBeVisible();
});
