import { expect, test } from '@playwright/test';

test('opens a document version, inspects a cited passage, compares, and queues a section edit', async ({
  page,
}) => {
  const first = {
    id: 'example-version-1',
    type: 'model_card',
    version: 1,
    createdAt: '2026-01-15T09:00:00.000Z',
    approvalState: 'APPROVED',
    lifecycleStatus: 'SUPERSEDED',
  };
  const second = {
    ...first,
    id: 'example-version-2',
    version: 2,
    createdAt: '2026-02-15T09:00:00.000Z',
    lifecycleStatus: 'CURRENT',
    approvalState: 'DRAFT',
    formats: ['pdf', 'docx'],
    frameworkKey: 'model-card',
  };
  const citation = {
    artifactId: 'fixture-evidence',
    version: 2,
    citationKey: 'FIXTURE-1',
    passageId: 'p1',
    originalName: 'training-note.txt',
    location: 'Line 3',
    text: 'A reviewer compared the labels with the policy.',
    extractedAt: '2026-02-15T09:00:00.000Z',
    reviewStatus: 'APPROVED',
    source: 'Signed training record',
    requirementIds: ['req-1'],
  };
  await page.route('**/api/projects', (route) =>
    route.fulfill({
      json: [
        {
          id: 'example-project',
          name: 'Fictional recruitment system',
          viewerRole: 'OWNER',
          documents: [second, first],
        },
      ],
    }),
  );
  await page.route('**/api/documents/example-version-2/traceability', (route) =>
    route.fulfill({
      json: {
        requirements: [
          {
            obligationId: 'req-1',
            title: 'Review training data',
            legalReference: 'Annex IV 2(d)',
          },
        ],
        sections: [
          {
            id: 'model-details',
            title: 'Model details',
            claims: [
              {
                id: 'model-details:1',
                claimType: 'CUSTOMER_ASSERTION',
                text: 'A training reviewer checked the data.',
                evidenceReferences: [citation],
              },
            ],
            regulatoryReferences: [{ reference: 'Annex IV 2(d)' }],
            missingInformation: [{ description: 'Record the review date.' }],
          },
        ],
        evidence: [citation],
        decisions: [],
      },
    }),
  );
  await page.route(
    '**/api/documents/example-version-2/download?format=*',
    (route) =>
      route.fulfill({
        contentType: 'application/pdf',
        body: '%PDF-1.7',
      }),
  );
  await page.route(
    '**/api/documents/example-version-2/compare/example-version-1',
    (route) =>
      route.fulfill({
        json: {
          version: 2,
          baseVersion: 1,
          sourceSnapshotChanged: true,
          classificationChanged: false,
          changedProfileFields: [],
          changedInputSections: ['model_info'],
          changedRequirementIds: [],
          sections: [
            {
              id: 'model-details',
              title: 'Model details',
              change: 'CHANGED',
              evidenceChanged: true,
              requirementsChanged: false,
            },
          ],
        },
      }),
  );
  await page.route(
    '**/api/projects/example-project/generate/example-version-2/regenerate',
    (route) => {
      expect(route.request().postDataJSON()).toEqual({
        sectionId: 'model-details',
        replacementText: 'A corrected synthetic statement.',
      });
      return route.fulfill({
        status: 202,
        json: { runId: 'fixture-run', operationId: 'fixture-op' },
      });
    },
  );
  await page.goto('/documents?version=example-version-2');
  const dialog = page.getByRole('dialog', { name: 'Model Card' });
  await expect(
    dialog.getByRole('button', { name: 'Download DOCX' }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'FIXTURE-1 v2' }).click();
  const details = dialog.getByRole('region', { name: 'Citation details' });
  await expect(details.getByText('training-note.txt · v2')).toBeVisible();
  await expect(details.getByText(citation.text)).toBeVisible();
  await expect(
    details.getByText(
      'Linked requirements · Annex IV 2(d) · Review training data',
    ),
  ).toBeVisible();
  await dialog.getByLabel('Compare versions').selectOption('example-version-1');
  await expect(
    dialog.getByText('Model details · changed · evidence changed'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Edit section' }).click();
  await dialog
    .getByLabel('Replacement text')
    .fill('A corrected synthetic statement.');
  await dialog.getByRole('button', { name: 'Save as new draft' }).click();
  await expect(dialog.getByText('Revision queued.')).toBeVisible();
});
