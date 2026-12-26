import { expect, test, type Page } from '@playwright/test';

async function logIn(page: Page) {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('Mia sees what needs fixing before asking for a review', async ({
  page,
}) => {
  await logIn(page);
  await page.goto('/projects/e2e-project/review-approval');
  await expect(
    page.getByRole('heading', { name: 'Review and approval flow' }),
  ).toBeVisible();
  await expect(
    page.getByText('Complete the submission checks below.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Send for review' }),
  ).toBeDisabled();
});

test('legacy bookmarks preserve project context and documentation remains editable', async ({
  page,
}) => {
  await page.goto('/ai-systems/e2e-project?companyId=e2e-company#workflow');
  await expect(page).toHaveURL(
    /\/projects\/e2e-project\?companyId=e2e-company#workflow$/,
  );
  await expect(
    page.getByRole('navigation', { name: 'Project stages' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('navigation', { name: 'Project stages' }),
  ).toBeVisible();
  await page.goto('/projects/e2e-project/documents');
  await expect(page).toHaveURL(/\/projects\/e2e-project\/compliance-package/);
  await page.getByRole('link', { name: 'Prepare technical documents' }).click();
  await expect(page).toHaveURL(
    /compliance-workspace\?section=review_generate#documents/,
  );
  await expect(
    page.getByRole('heading', { name: 'Review and approval flow' }),
  ).toBeVisible();
});

test('a report blocker opens the specific requirement and the dashboard keeps its filters', async ({
  page,
}) => {
  await page.goto('/dashboard');
  const search = page.getByRole('searchbox', { name: 'Search systems' });
  await search.fill('E2E support assistant');
  await page
    .getByRole('link', { name: /E2E support assistant/ })
    .first()
    .click();
  await page.getByRole('link', { name: '5. Report' }).click();
  await expect(
    page.getByRole('button', { name: 'Create export' }),
  ).toBeDisabled();
  const blocker = page
    .getByRole('listitem')
    .filter({ hasText: 'E2E requirement control' })
    .first();
  await blocker.getByRole('link', { name: 'Open requirement' }).click();
  await expect(
    page.getByRole('heading', { name: 'E2E requirement control' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'AI systems', exact: true }).click();
  await expect(search).toHaveValue('E2E support assistant');
  await expect(page.getByRole('row')).toHaveCount(2);
});
