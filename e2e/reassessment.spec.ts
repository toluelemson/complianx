import { expect, test } from '@playwright/test';

test('Mia revises an approved disclosure and sees which requirement needs review', async ({
  page,
  request,
}) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'e2e-user@example.invalid', password: 'e2e-test-password' },
  });
  const { token } = (await login.json()) as { token: string };
  const creation = await request.post('/api/ai-systems', {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Company-Id': 'e2e-company',
    },
    data: {
      name: 'Loan approval',
      intendedUse: 'Assess loan applications',
      affectedPersons: 'Applicants',
      deploymentGeography: 'European Union',
      operatorRoles: ['provider'],
    },
  });
  expect(creation.ok()).toBeTruthy();
  const { id } = (await creation.json()) as { id: string };
  const assessment = `/projects/${id}/classification`;
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const chatbot = page.getByLabel(
    'People interact with it like a chatbot or assistant',
  );
  const generated = page.getByLabel(
    'It generates or manipulates synthetic content',
  );

  await page.goto(assessment);
  await page
    .getByRole('group', { name: 'Is this actually an AI system?' })
    .getByRole('button', { name: 'Yes' })
    .click();
  await button('Continue').click();
  await page
    .getByRole('checkbox', { name: /Essential private\/public services/ })
    .check();
  for (const name of [
    /Is the AI a safety component/,
    /For an Annex III use/,
    /Does the system provide, modify/,
  ]) {
    await page
      .getByRole('group', { name })
      .getByRole('button', { name: 'No' })
      .click();
  }
  await chatbot.check();
  await button('See what applies').click();
  await button('Mark reviewed').click();
  await expect(page.getByText('Human review recorded')).toBeVisible();
  await page.getByRole('link', { name: 'Continue to requirements' }).click();

  const notice = 'Transparency notice for affected people';
  const row = page.getByRole('button', { name: new RegExp(notice) });
  if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
  const detail = page.getByRole('article', { name: 'Requirement details' });
  await expect(
    detail.getByText('People interact with it like a chatbot or assistant'),
  ).toBeVisible();
  await button('Attach evidence').click();
  await page.getByLabel('Evidence file').setInputFiles({
    name: 'borrower-notice.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'The notice is shown before the applicant submits the form.',
    ),
  });
  await button('Upload and link').click();
  await expect(detail.getByText('Evidence linked.')).toBeVisible();
  await button('Request requirement review').click();
  await expect(button('Approve requirement')).toBeDisabled();
  await detail.getByText('Review evidence', { exact: true }).click();
  await button('Approve evidence').click();
  await button('Approve requirement').click();
  await expect(detail.getByText('Complete · Approved')).toBeVisible();

  await page.goto(assessment);
  await button('Start reassessment').click();
  await button('Continue').click();
  await expect(chatbot).toBeChecked();
  await chatbot.uncheck();
  await generated.check();
  await button('See what applies').click();
  await expect(page.getByText('0 added · 1 changed · 0 removed')).toBeVisible();
  await expect(page.getByText('Approval needs another review')).toBeVisible();
  await expect(page.getByText('Previous answer')).toBeVisible();
  await expect(page.getByText('Current answer')).toBeVisible();
  await page.getByRole('link', { name: 'Assign owner' }).click();
  await expect(detail.getByRole('heading', { name: notice })).toBeVisible();
  await expect(
    detail.getByText('It generates or manipulates synthetic content'),
  ).toBeVisible();
  await expect(
    detail.getByText('borrower-notice.txt', { exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByText('Under review · Ready for review'),
  ).toBeVisible();
});
