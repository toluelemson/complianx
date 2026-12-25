import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('public checker result survives sign-in and imports the assessment into the selected workspace', async ({ page }) => {
  await page.goto('/demo/loan-approval-ai');
  await expect(page.getByRole('heading', { name: 'Loan approval example' })).toBeVisible();
  await page.getByRole('button', { name: 'Run demo assessment' }).click();
  await expect(page).toHaveURL(/\/eu-ai-act-checker\/results\/public_[a-f0-9]{20}$/);
  const resultPath = new URL(page.url()).pathname;
  const resultId = resultPath.split('/').pop();
  await expect(page.getByText('Human review required', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to register' }).click();
  await expect(page).toHaveURL(new RegExp(`/login\\?result=${resultId}$`));
  await page.getByLabel('Email').fill('e2e-user@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('e2e-test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(new RegExp(`${resultPath}$`));
  await page.getByLabel('AI system name').fill('Checker registration fixture');
  await page.getByRole('button', { name: 'Register system' }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+\/ai-system-profile$/);
  const projectPath = new URL(page.url()).pathname;
  await page.reload();
  await expect(page.getByLabel(/system name/i)).toHaveValue('Checker registration fixture');
  // Reopen the result and import again: the same workspace project must be reused.
  await page.goto(resultPath);
  await page.getByLabel('AI system name').fill('Checker registration fixture');
  await page.getByRole('button', { name: 'Register system' }).click();
  await expect(page).toHaveURL(new RegExp(`${projectPath.replace('/ai-system-profile','/overview')}$`));
});
