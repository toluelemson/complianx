import { expect, test, type Page } from '@playwright/test';

async function logIn(page: Page) {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('Mia marks the most important job to do first', async ({ page }) => {
  await logIn(page);
  await page.goto('/projects/e2e-project/requirements');

  const requirement = page.locator('article').filter({
    has: page.getByRole('heading', { name: 'E2E requirement control' }),
  });
  await expect(requirement).toHaveCount(1);
  const priority = requirement.getByLabel(
    'Priority for E2E requirement control',
  );
  await expect(priority).toHaveValue('MEDIUM');
  await priority.selectOption('HIGH');
  await expect(priority).toHaveValue('HIGH');
});

test('Mia opens a filtered requirement on mobile and returns to the same list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/projects/e2e-project/requirements');
  await page.getByRole('searchbox', { name: 'Search requirements' }).fill('E2E requirement');
  const row = page.getByRole('button', { name: /E2E requirement control/ });
  await row.click();
  const panel = page.getByRole('dialog', { name: 'E2E requirement control' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Attach evidence' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(page.getByRole('searchbox', { name: 'Search requirements' })).toHaveValue('E2E requirement');
  await expect(page.getByRole('button', { name: /Provider governance/ })).toHaveCount(0);
});
