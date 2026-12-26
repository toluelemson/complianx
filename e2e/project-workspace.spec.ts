import { expect, test, type Page } from '@playwright/test';

async function logIn(page: Page) {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('the first stage click keeps the project header and keyboard focus while loading', async ({
  page,
}) => {
  await page.goto('/projects/e2e-project/overview');
  await expect(
    page.getByRole('heading', { name: 'System details' }),
  ).toBeVisible();
  const stages = page.getByRole('navigation', { name: 'Project stages' });
  const header = await stages.elementHandle();
  const review = stages.getByRole('link', { name: '4. Review' });
  let releaseModule!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });
  await page.route(
    /\/ProjectReviewPage(?:\.tsx|-[\w-]+\.js)(?:\?.*)?$/,
    async (route) => {
      await pending;
      await route.continue();
    },
  );

  try {
    await review.focus();
    await review.press('Enter');
    await expect(page).toHaveURL(/\/review-approval$/);
    await expect(page.getByRole('main').getByRole('status')).toHaveText(
      'Loading section…',
    );
    await expect(review).toHaveAttribute('aria-current', 'page');
    await expect(review).toBeFocused();
    await expect(
      page.getByRole('heading', { name: 'E2E support assistant' }),
    ).toBeVisible();
  } finally {
    releaseModule();
  }

  await expect(
    page.getByRole('heading', { name: 'Review and approval flow' }),
  ).toBeVisible();
  await expect(review).toBeFocused();
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'System details' }),
  ).toBeVisible();
  expect(await header.evaluate((element) => element.isConnected)).toBe(true);
});

test('Mia adds a few helpful details about her AI helper', async ({ page }) => {
  await logIn(page);
  await page.goto('/projects/e2e-project/ai-system-profile');

  await expect(
    page.getByRole('heading', { name: 'AI system profile' }),
  ).toBeVisible();
  await page
    .locator('textarea[name="intendedUse"]')
    .fill('Answers routine customer-support questions with human escalation.');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
});

test('Mia adds a file and leaves a note for her team', async ({ page }) => {
  await logIn(page);
  await page.goto('/projects/e2e-project/evidence');

  await page.getByRole('button', { name: 'Upload evidence' }).click();
  const fileInput = page.locator('input[type="file"]');
  await expect(fileInput).toBeEnabled();
  const fileName = `evaluation-summary-${Date.now()}.txt`;
  const note = `E2E: ${fileName} is ready for review.`;
  await fileInput.setInputFiles({
    name: fileName,
    mimeType: 'text/plain',
    buffer: Buffer.from('E2E evaluation evidence.'),
  });
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.getByRole('heading', { name: fileName })).toBeVisible();
  await page.getByRole('button', { name: 'Preview ' + fileName }).click();
  await expect(page.getByText('E2E evaluation evidence.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await page.goto('/projects/e2e-project/messages');
  await page.getByPlaceholder('Ask a question or leave a note…').fill(note);
  await page.getByRole('button', { name: 'Post message' }).click();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
});
