import { test, expect } from '@playwright/test';

function watchRequests(page, baseURL) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== baseURL || url.pathname.startsWith('/api/') || request.method() !== 'GET') {
      errors.push(request.url());
    }
  });
  page.on('response', response => { if (response.status() >= 400) errors.push(response.url()); });
  return errors;
}

for (const width of [320, 1440]) {
  test('de la présentation aux projets sans compte à ' + width + ' px', async ({ page, baseURL }) => {
    const errors = watchRequests(page, baseURL);
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const create = page.getByRole('banner').getByRole('link', { name: 'Créer un projet' });
    await expect(create).toBeInViewport({ ratio: 1 });
    await expect(create).toHaveAccessibleDescription('Démo sans compte');
    await expect(page.getByText('Démo sans compte', { exact: true })).toBeVisible();
    expect(await page.locator('html').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    await page.getByRole('button', { name: 'Agrandir la démo' }).click();
    await expect(page.locator('#expanded')).toBeVisible();
    await page.keyboard.press('Escape');
    await create.click();
    await expect(page).toHaveURL('/v2/?demo=1&vue=projets');
    await expect(page.getByText('Mode démo', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Nouveau projet' }).click();
    const dialog = page.getByRole('dialog');
    const brief = 'Préparer une couverture de livre.';
    await dialog.getByLabel('Nom du projet').fill('Album polaire');
    await dialog.getByLabel('Brief du projet').fill(brief);
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(page).toHaveURL(url => url.searchParams.get('demo') === '1' && url.searchParams.get('vue') === 'board');
    await expect(page.getByText(brief, { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    expect(await page.context().cookies()).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('accès direct à la copie du Board en mode démo, sans fragment', async ({ page, baseURL }) => {
  const errors = watchRequests(page, baseURL);
  await page.goto('/v2/?demo=0#fragment-a-retirer');
  await expect(page).toHaveURL('/v2/?demo=1&vue=projets');
  const csp = page.locator('meta[http-equiv="Content-Security-Policy"]');
  await expect(csp).toHaveAttribute('content', /connect-src 'self';/);
  await expect(page.getByText('Mode démo', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('accès direct au laboratoire sans réseau externe ni sauvegarde des réponses', async ({ page, baseURL }) => {
  const errors = watchRequests(page, baseURL);
  await page.goto('/v2/?demo=0&vue=board&laboratoire=1#fragment-a-retirer');
  await expect(page).toHaveURL('/v2/?demo=1&vue=board&laboratoire=1');
  const labo = page.getByRole('dialog', { name: 'Laboratoire d’évaluation' });
  await expect(labo.getByRole('img', { name: '3 critères étayés sur 4' })).toBeVisible();
  await labo.getByRole('button', { name: 'Modifier l’exemple' }).click();
  const reponse = labo.getByRole('textbox', { name: 'Réponse A' });
  await reponse.fill((await reponse.inputValue()).replace('15 000', '12 500'));
  await labo.getByRole('button', { name: 'Comparer localement' }).click();
  await expect(labo.getByRole('img', { name: '4 critères étayés sur 4' })).toHaveCount(2);
  await page.reload();
  await expect(labo.getByRole('img', { name: '3 critères étayés sur 4' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
  expect(errors).toEqual([]);
});

test('équipe de démonstration, sans envoi ni mémorisation des choix', async ({ page, baseURL }) => {
  const errors = watchRequests(page, baseURL);
  await page.goto('/v2/?demo=0&vue=board&direction=1#fragment-a-retirer');
  await expect(page).toHaveURL('/v2/?demo=1&vue=board&direction=1');
  const equipe = page.getByRole('dialog', { name: 'Composer une équipe' });
  const avis = equipe.getByRole('img', { name: /9 fois sur 10 cartes/ });
  await expect(avis).toBeVisible();
  await expect(equipe).toContainText('Votes fictifs');
  await equipe.getByRole('switch', { name: 'Tenir compte du Laboratoire' }).click();
  await expect(equipe.getByRole('heading', { name: 'Vérifier les risques' })).toBeVisible();
  await equipe.getByRole('button', { name: 'Appliquer au brouillon' }).click();
  await expect(page.getByRole('button', { name: 'Annuler la proposition' })).toBeVisible();
  await page.reload();
  await expect(avis).toBeVisible();
  await expect(equipe.getByRole('heading', { name: 'Contrôler la cohérence' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
  expect(errors).toEqual([]);
});
