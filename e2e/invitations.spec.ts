import { expect, test, type Page } from '@playwright/test';

async function logIn(page: Page) {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('Mia invites a friend to help', async ({ page }) => {
  await logIn(page);
  await page.goto('/company');

  await page.getByRole('button', { name: 'Invite a teammate' }).click();
  const email = `invite-${Date.now()}@example.invalid`;
  await page.getByPlaceholder('new.member@example.com').fill(email);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Invite' })
    .click();

  await expect(page.getByText(email)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy link' }).last(),
  ).toBeVisible();
});

test('switches between organizations and assigns a reviewer in the new workspace', async ({
  page,
}) => {
  const company = `Test organization ${Date.now()}`;
  await page.goto('/company');
  await page.getByRole('button', { name: 'Create organization' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create organization' });
  await dialog.getByRole('textbox').fill(company);
  await dialog.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Leave', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Invite a teammate' }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a teammate' });
  await invite
    .getByLabel('Email address')
    .fill('e2e-other-user@example.invalid');
  await invite.getByRole('button', { name: 'Invite' }).click();
  const role = page.getByLabel('Role for e2e-other-user@example.invalid');
  await role.selectOption('REVIEWER');
  await page.getByRole('button', { name: 'Save role' }).click();
  await expect(role).toHaveValue('REVIEWER');
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page.getByText('Register your first AI system')).toBeVisible();
  await page.getByRole('button', { name: 'Switch organization' }).click();
  await page.getByRole('button', { name: 'E2E Test Company' }).click();
  await expect(
    page.getByRole('link', { name: /E2E support assistant/ }).first(),
  ).toBeVisible();
  await expect(page.getByText('Register your first AI system')).toHaveCount(0);
});
