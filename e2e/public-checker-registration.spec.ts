import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('public checker result survives sign-in and imports the assessment into the selected workspace', async ({
  page,
}) => {
  await page.goto('/demo/loan-approval-ai');
  await expect(
    page.getByRole('heading', { name: 'Loan approval example' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Run demo assessment' }).click();
  await expect(page).toHaveURL(
    /\/eu-ai-act-checker\/results\/public_[a-f0-9]{20}$/,
  );
  const resultPath = new URL(page.url()).pathname;
  const resultId = resultPath.split('/').pop();
  await expect(
    page.getByText('Human review required', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Potentially high-risk system' }),
  ).toBeVisible();
  await page.getByText('Legal references', { exact: true }).click();
  await expect(page.getByRole('link', { name: /Article 6/ })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toBe(
    `neuraldocx-audit-check-${resultId}.pdf`,
  );
  await page.getByRole('link', { name: 'Submit your system' }).click();
  await expect(
    page.getByRole('checkbox', { name: /Include a link/ }),
  ).toBeChecked();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(new RegExp(`${resultPath}$`));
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
  await expect(page.getByLabel(/system name/i)).toHaveValue(
    'Checker registration fixture',
  );
  // Reopen the result and import again: the same workspace project must be reused.
  await page.goto(resultPath);
  await page.getByLabel('AI system name').fill('Checker registration fixture');
  await page.getByRole('button', { name: 'Register system' }).click();
  await expect(page).toHaveURL(
    new RegExp(`${projectPath.replace('/ai-system-profile', '/overview')}$`),
  );
});

test('the public checker removes hidden answers when the system is outside scope', async ({
  page,
}) => {
  await page.goto('/eu-ai-act-checker');
  await page.getByRole('button', { name: 'Yes', exact: true }).first().click();
  await page.getByRole('button', { name: 'Yes', exact: true }).nth(1).click();
  await page.getByRole('radio', { name: /We build/ }).check();
  await page.getByRole('button', { name: 'No', exact: true }).first().click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  const submitted = page.waitForRequest((request) =>
    request.url().endsWith('/public/eu-ai-act/assess'),
  );
  await page.getByRole('button', { name: 'See what applies' }).click();
  expect((await submitted).postDataJSON().answers).toEqual({
    is_ai_system: false,
  });
  await expect(
    page.getByRole('heading', {
      name: 'Likely outside the AI system definition',
    }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Edit answers' }).click();
  await expect(
    page.getByRole('button', { name: 'No', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('a guest can edit the report outline and keep the draft after sign-in', async ({
  page,
}) => {
  await page.goto('/demo/eu-ai-act-report');
  await page.getByLabel('AI system name').fill('Loan routing example');
  await expect(
    page.getByRole('heading', { name: 'Loan routing example' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign in to generate' }).click();
  await page.getByLabel('Email').fill('e2e-user@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('e2e-test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/demo\/eu-ai-act-report$/);
  await expect(page.getByLabel('AI system name')).toHaveValue(
    'Loan routing example',
  );
  await expect(
    page.getByRole('button', { name: 'Generate preview' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByLabel('AI system name')).toHaveValue(
    'NorthStar Credit Decision Engine',
  );
});
