import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readdir, stat } from 'node:fs/promises';

test('tous les exemples peuvent apparaître au chargement, le mélange change de projet', async ({ page }) => {
  await page.addInitScript(() => {
    const tirage = Number(new URL(location.href).searchParams.get('tirage'));
    Math.random = () => tirage;
  });
  for (const [tirage, scene] of [[0, 'hiver'], [0.5, 'dune'], [0.99, 'rivage']]) {
    await page.goto('/?tirage=' + tirage);
    const picker = page.getByRole('combobox');
    await expect(picker).toHaveValue(scene);
    await expect(page.locator('.workspace')).toHaveAttribute('data-scene', scene);
    await page.getByRole('button', { name: 'Autre projet au hasard' }).click();
    await expect(picker).not.toHaveValue(scene);
  }
});

test('les choix restent réversibles et propres à chaque projet', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Explorer le Board' }).click();
  await expect(page).toHaveURL(/#demo$/);
  const picker = page.getByRole('combobox');
  await picker.selectOption('hiver');
  await page.getByRole('button', { name: 'Valider la version 2' }).click();
  await expect(page.locator('.status')).toHaveText('Version 2 validée');
  await page.getByRole('button', { name: 'Missions' }).click();
  await expect(page.locator('.mission-state')).toHaveText('Version 2 validée');
  await page.getByRole('button', { name: 'Fichiers', exact: true }).click();
  await page.getByRole('button', { name: /Image originale/ }).click();
  await expect(page.locator('.versions [aria-pressed=true]')).toHaveText('Original');
  await picker.selectOption('dune');
  await expect(page.locator('.status')).toHaveText('À valider');
  await expect(page.locator('.poster')).toContainText('Dune');
  await picker.selectOption('hiver');
  await page.getByRole('button', { name: 'Annuler mon choix' }).click();
  await page.getByRole('button', { name: 'Garder l’original' }).click();
  await expect(page.locator('.status')).toHaveText('Original conservé');
  await page.reload();
  await picker.selectOption('hiver');
  await expect(page.locator('.status')).toHaveText('À valider');
});

test('le grand format conserve le projet, la vue et le focus', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox').selectOption('rivage');
  await page.locator('.nav-cta').click();
  const demo = page.locator('#expanded');
  await expect(demo).toBeVisible();
  await demo.getByRole('button', { name: 'Direction artistique' }).click();
  await expect(demo.locator('.sheet:visible')).toContainText('Rivage');
  await page.keyboard.press('Escape');
  await expect(page.locator('.nav-cta')).toBeFocused();
  const enlarge = page.getByRole('button', { name: 'Agrandir la démo' });
  await enlarge.click();
  await demo.getByRole('button', { name: 'Comparer sur le Board' }).click();
  await page.keyboard.press('Escape');
  await expect(enlarge).toBeFocused();
  await expect(page.locator('#embedded .poster')).toContainText('Rivage');
});

test('menu mobile, exemples et FAQ utilisables au clavier', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Menu' }).click();
  const product = page.getByRole('button', { name: 'Produit' });
  await expect(product).toBeFocused();
  await product.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-panel=missions]')).toBeVisible();
  await expect(page.locator('#navigation')).toBeHidden();
  await page.getByRole('link', { name: /Podcast/ }).click();
  await expect(page.locator('[data-panel=fichiers]')).toBeVisible();
  await expect(page.locator('[data-panel=fichiers]')).toContainText('Rivage');
  await page.locator('#questions summary').last().press('Enter');
  await expect(page.locator('#questions details[open]')).toContainText('sans inscription');
});

test('le film est chargé à la demande et s’arrête à la fermeture', async ({ page }) => {
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/');
  expect(requests.some(url => url.endsWith('.mp4'))).toBe(false);
  await page.getByRole('link', { name: 'Voir le film' }).click();
  const player = page.locator('#film video');
  await expect(player).toBeVisible();
  await expect.poll(() => player.evaluate(el => el.currentTime)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(player).toHaveJSProperty('paused', true);
  await expect(page.locator('.film-link')).toBeFocused();
});

for (const width of [320, 390, 768, 1024, 1440, 1920]) {
  test('aucun débordement à ' + width + ' px, y compris en grand format', async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    for (const scene of ['rivage', 'dune', 'hiver']) {
      await page.getByRole('combobox').selectOption(scene);
      for (const root of ['#embedded', '#expanded']) {
        if (root === '#expanded') await page.locator('#size').click();
        for (const target of ['html', root, '.toolbar', '.canvas', '.decision']) {
          const overflow = await page.locator(target).evaluate(el => el.scrollWidth - el.clientWidth);
          expect(overflow, scene + ' ' + target).toBeLessThanOrEqual(1);
        }
        if (root === '#expanded') await page.keyboard.press('Escape');
        await expect(page.locator('#embedded .workspace')).toBeVisible();
      }
    }
  });
}

test('pas d’appel aux agents, de pisteur ou de police distante', async ({ page }) => {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.hostname !== '127.0.0.1' || url.pathname.startsWith('/api') || req.method() !== 'GET') errors.push(req.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Activer le thème clair' }).click();
  await page.getByRole('button', { name: 'Valider la version 2' }).click();
  await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
  expect(errors).toEqual([]);
  const files = (await readdir('public', { recursive: true })).filter(f => !f.endsWith('.mp4'));
  const sizes = await Promise.all(files.map(async file => (await stat('public/' + file)).size));
  expect(sizes.reduce((sum, n) => sum + n, 0)).toBeLessThan(750_000);
});

for (const [width, theme] of [[1440, 'nuit'], [390, 'jour']]) {
  test('accessibilité automatisée du Board et des trois vues, thème ' + theme, async ({ page }) => {
    await page.setViewportSize({ width, height: 880 });
    await page.goto('/');
    if (theme === 'jour') await page.locator('#theme').click();
    await page.evaluate(() => document.fonts.ready);
    for (const panel of ['board', 'missions', 'fichiers']) {
      await page.locator('[data-view=' + panel + ']').click();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
    }
  });
}

test('aucune animation quand la réduction des mouvements est active', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.locator('#random').click();
  await page.locator('.versions [data-version="1"]').click();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('le film et les explications restent accessibles sans script', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  await page.goto(baseURL);
  await expect(page.getByRole('link', { name: 'Voir le film' })).toHaveAttribute('href', 'assets/roseline.mp4');
  await expect(page.locator('noscript')).toBeVisible();
  await page.locator('#questions summary').last().click();
  await expect(page.locator('#questions details[open] p')).toBeVisible();
  await page.close();
});
