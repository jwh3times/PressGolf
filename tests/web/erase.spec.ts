import { expect, test } from '@playwright/test';
import { FROZEN_NOW, expectAccessible, expectScreen } from './app';

/**
 * A signed-out phone that still holds a season of its own (#485): the sign-in
 * screen offers to erase it, asks first, and once it's erased offers nothing.
 *
 * A bag is put straight into the live dataset's storage, once per tab, so a
 * reload after the erase shows what the phone holds then. The key and version
 * are the ones `src/store/persistence.ts` writes; if they change, the control
 * doesn't show and every test here fails at its first step.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(
      'press:live:data',
      JSON.stringify({ version: 5, clubs: [{ id: 'driver', name: 'Driver', carry: 235 }] }),
    );
  });
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Erase this phone’s data' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});

test('sign in, with this phone’s data', async ({ page }) => {
  await page.getByRole('button', { name: 'Erase this phone’s data' }).scrollIntoViewIfNeeded();
  await expectScreen(page, 'sign-in-erase');
  await expectAccessible(page);
});

test('erasing this phone’s data from sign in', async ({ page }) => {
  await page.getByRole('button', { name: 'Erase this phone’s data' }).click();
  await expect(page.getByRole('heading', { name: 'Erase this phone’s data?' })).toBeVisible();
  // Where the tap left the page varies, so the confirmation is put at the bottom of the view.
  await page.getByRole('button', { name: 'Cancel' }).evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await expectScreen(page, 'sign-in-erase-confirm');
  await expectAccessible(page);

  // Cancel changes nothing.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Erase this phone’s data' }).click();

  await page.getByRole('button', { name: 'Erase', exact: true }).click();
  await expect(page.getByText('This phone’s data is erased.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erase this phone’s data' })).toHaveCount(0);

  // It stays erased.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erase this phone’s data' })).toHaveCount(0);
});
