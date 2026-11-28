import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  type StreamableFile,
} from '@nestjs/common';
import type { DocumentDraftSection } from '@complianx/contracts/ai-systems';
import { PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectsService } from '../../src/domains/ai-systems/application/projects/projects.service';
import { AuditService } from '../../src/domains/audit/application/audit.service';
import { DocumentClaimsService } from '../../src/domains/evidence/application/documents/document-claims.service';
import { EvidenceExtractionService } from '../../src/domains/evidence/application/extraction/evidence-extraction.service';
import type {
  DraftSectionDescriptor,
  LlmService,
} from '../../src/platform/ai/llm.service';
import { DocumentsService } from '../../src/domains/evidence/application/documents/documents.service';
import { StagedReportGenerationService } from '../../src/domains/reporting/application/report-generation/staged-report-generation.service';
import { DocumentGenerationRunsService } from '../../src/domains/reporting/application/report-generation/document-generation-runs.service';
import {
  ReportQueueUnavailable,
  type ReportGenerationQueueService,
  type ReportGenerationJob,
} from '../../src/domains/reporting/application/report-generation/report-generation-queue.service';
import { DocumentFormatsService } from '../../src/domains/reporting/application/report-generation/document-formats.service';
import { GeneratorService } from '../../src/domains/reporting/application/report-generation/generator.service';
import { ReportCompositionService } from '../../src/domains/reporting/application/report-generation/report-composition.service';
import { MonetizationService } from '../../src/domains/subscriptions/application/monetization.service';
import { LocalFileStorageService } from '../../src/platform/files/local-file-storage.service';

const url = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
if (
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !url.pathname.endsWith('_test')
) {
  throw new Error('A dedicated local *_test database is required');
}
const prisma = new PrismaClient();
const projects = new ProjectsService(prisma as never);
const audit = new AuditService(prisma as never);

const llm = {
  modelId: 'fixture-model',
  generateDraftSection: jest.fn(),
  renderDraft: () => 'Fictional revised draft',
  generateDraft: jest
    .fn()
    .mockImplementation(
      async (...[, , focus]: Parameters<LlmService['generateDraft']>) => ({
        markdown: `Fictional draft for ${String((focus('System overview').input.profile as { name: string }).name)}`,
        sections: [],
      }),
    ),
};
const pdf = {
  htmlToPdf: async (html: string, path: string) => {
    const bytes = Buffer.from(`%PDF-1.7\n${html}`);
    await writeFile(path, bytes, { flag: 'wx' });
    return bytes;
  },
};
let generation: GeneratorService;
let documents: DocumentsService;
let claims: DocumentClaimsService;
let storage: LocalFileStorageService;
const savedMonetization = process.env.MONETIZATION_ENABLED;
const savedFreeLimit = process.env.FREE_DOCS_PER_MONTH;

beforeAll(async () => {
  process.env.STORAGE_ROOT = await mkdtemp(
    join(tmpdir(), 'immutable-documents-test-'),
  );
  process.env.MONETIZATION_ENABLED = 'true';
  process.env.FREE_DOCS_PER_MONTH = '10';
  storage = new LocalFileStorageService();
  documents = new DocumentsService(prisma as never, projects, storage, audit);
  claims = new DocumentClaimsService(prisma as never, projects, audit);
  const composition = new ReportCompositionService({
    renderHtml: (_title, markdown) => markdown,
  });
  generation = new GeneratorService(
    prisma as never,
    projects,
    llm as never,
    new DocumentFormatsService(pdf as never, composition, storage),
    new MonetizationService(prisma as never),
    composition,
    audit,
    new EvidenceExtractionService(prisma as never, storage),
  );
});
afterAll(async () => {
  if (savedMonetization === undefined) delete process.env.MONETIZATION_ENABLED;
  else process.env.MONETIZATION_ENABLED = savedMonetization;
  if (savedFreeLimit === undefined) delete process.env.FREE_DOCS_PER_MONTH;
  else process.env.FREE_DOCS_PER_MONTH = savedFreeLimit;
  await prisma.$disconnect();
});

async function fixture() {
  const company = await prisma.company.create({
    data: { name: 'Fictional document company' },
  });
  const otherCompany = await prisma.company.create({
    data: { name: 'Separate project company' },
  });
  const [owner, reviewer, outsider] = await Promise.all(
    [company.id, company.id, otherCompany.id].map((companyId) =>
      prisma.user.create({
        data: {
          email: `${randomUUID()}@example.invalid`,
          passwordHash: 'fixture-value',
          companies: { create: { companyId, role: 'USER' } },
        },
      }),
    ),
  );
  const project = await prisma.project.create({
    data: {
      name: 'Fictional recruitment system',
      companyId: company.id,
      ownerId: owner.id,
      reviewerId: reviewer.id,
      sections: {
        create: {
          name: 'system_overview',
          content: { purpose: 'Fictional recruitment screening' },
        },
      },
    },
  });
  const pack = await prisma.compliancePackVersion.create({
    data: {
      key: `document-fixture-${randomUUID()}`,
      version: 'fixture-pack-1',
      ruleSetVersion: 'fixture-rules-1',
      status: 'PUBLISHED',
      questionPack: {},
      rulePack: {},
      legalRegistry: {},
    },
  });
  await prisma.assessment.create({
    data: {
      projectId: project.id,
      createdById: owner.id,
      packVersionId: pack.id,
      status: 'CLASSIFIED',
      answers: {},
      classifications: {
        create: {
          category: 'HIGH_RISK',
          reviewStatus: 'PENDING',
          resultSnapshot: { operator_roles: ['provider'] },
          reasoningTrace: [{ summary: 'Recruitment screening was selected.' }],
          legalReferences: ['Annex III(4)'],
          ambiguityFlags: ['Conflict requiring review'],
          missingInformation: ['Signed performance tests'],
          ruleSetVersion: 'fixture-rules-1',
        },
      },
    },
  });
  return { project, owner, reviewer, outsider, company, otherCompany };
}

async function read(file: StreamableFile) {
  const buffers: Buffer[] = [];
  for await (const chunk of file.getStream()) buffers.push(chunk as Buffer);
  return Buffer.concat(buffers);
}

it('preserves approved file bytes through concurrent downloads and regeneration', async () => {
  const { project, owner, reviewer, outsider, company, otherCompany } =
    await fixture();
  const options = { companyId: company.id };
  const [first] = await generation.generate(
    project.id,
    owner.id,
    ['technical_doc'],
    'first',
    options,
  );
  expect(first.version).toBe(1);
  expect(first.sourceSnapshotId).toEqual(expect.any(String));
  expect(first.regulatoryContentVersion).toBe('fixture-pack-1');
  expect(llm.generateDraft).toHaveBeenLastCalledWith(
    'technical',
    expect.objectContaining({
      category: 'HIGH_RISK',
      reviewStatus: 'PENDING',
      ruleSetVersion: 'fixture-rules-1',
      operatorRoles: ['provider'],
      missingInformation: ['Signed performance tests'],
    }),
    expect.any(Function),
    expect.any(Array),
    undefined,
  );
  await documents.submitReview(first.id, owner.id, company.id);
  const approved = await documents.approve(first.id, reviewer.id, company.id);
  const originalBytes = await read(
    await documents.getDocumentForDownload(first.id, owner.id, company.id),
  );
  expect(createHash('sha256').update(originalBytes).digest('hex')).toBe(
    first.fileChecksum,
  );

  const word = await read(
    await documents.getDocumentForDownload(
      first.id,
      owner.id,
      company.id,
      'docx',
    ),
  );
  const wordRecord = await prisma.documentFile.findUniqueOrThrow({
    where: { documentId_format: { documentId: first.id, format: 'docx' } },
  });
  expect(createHash('sha256').update(word).digest('hex')).toBe(
    wordRecord.checksum,
  );
  const wordMarkup = execFileSync(
    'unzip',
    [
      '-p',
      storage.resolve('documents', wordRecord.storageKey),
      'word/document.xml',
    ],
    { encoding: 'utf8' },
  );
  expect(wordMarkup).toContain('EU AI Act Documentation Package');
  expect(wordMarkup).toContain('Approval status at generation');
  expect(wordMarkup).toContain('Revision history');
  expect(wordMarkup).toContain('Fictional recruitment system');
  expect(wordMarkup).toContain('<w:tblHeader');
  await expect(
    documents.getDocumentForDownload(
      first.id,
      outsider.id,
      otherCompany.id,
      'docx',
    ),
  ).rejects.toThrow();

  await prisma.project.update({
    where: { id: project.id },
    data: { name: 'New project information' },
  });
  const duplicateCalls = await Promise.all([
    generation.generate(project.id, owner.id, ['technical_doc'], 'regen', {
      ...options,
      regeneratedFromId: first.id,
    }),
    generation.generate(project.id, owner.id, ['technical_doc'], 'regen', {
      ...options,
      regeneratedFromId: first.id,
    }),
  ]);
  const second = duplicateCalls[0][0];
  expect(duplicateCalls[1][0].id).toBe(second.id);
  expect(second).toMatchObject({
    version: 2,
    approvalState: 'DRAFT',
    regeneratedFromId: first.id,
  });
  expect(second.sourceSnapshotId).not.toBe(first.sourceSnapshotId);
  expect(second.fileChecksum).not.toBe(first.fileChecksum);
  expect(
    await prisma.companyUsage.findFirst({ where: { companyId: company.id } }),
  ).toMatchObject({
    docsGenerated: 2,
  });

  expect(
    await read(
      await documents.getDocumentForDownload(
        first.id,
        owner.id,
        company.id,
        'docx',
      ),
    ),
  ).toEqual(word);
  const parallelDownloads = await Promise.all(
    [owner.id, reviewer.id, owner.id].map(async (actorId) =>
      read(
        await documents.getDocumentForDownload(first.id, actorId, company.id),
      ),
    ),
  );
  expect(parallelDownloads).toEqual([
    originalBytes,
    originalBytes,
    originalBytes,
  ]);
  expect(
    await prisma.document.findUnique({ where: { id: first.id } }),
  ).toMatchObject({
    url: first.url,
    fileChecksum: first.fileChecksum,
    approvedAt: approved.approvedAt,
    approvedById: reviewer.id,
    approvalState: 'APPROVED',
    lifecycleStatus: 'SUPERSEDED',
  });
  await expect(
    documents.approve(first.id, reviewer.id, company.id),
  ).rejects.toBeInstanceOf(ConflictException);
  await expect(
    documents.getDocumentForDownload(first.id, outsider.id, otherCompany.id),
  ).rejects.toBeInstanceOf(ForbiddenException);
  await expect(
    generation.getRegenerationType(
      project.id,
      first.id,
      outsider.id,
      otherCompany.id,
    ),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(
    await read(
      await documents.getDocumentForDownload(second.id, owner.id, company.id),
    ),
  ).not.toEqual(originalBytes);
  expect(
    await prisma.auditEvent.count({
      where: { projectId: project.id, action: 'DOCUMENT_SUPERSEDED' },
    }),
  ).toBe(1);
  await expect(
    prisma.document.update({
      where: { id: first.id },
      data: { url: 'local-fixture.pdf' },
    }),
  ).rejects.toThrow('immutable');
  await documents.archive(first.id, owner.id, company.id);
  expect(
    await read(
      await documents.getDocumentForDownload(first.id, owner.id, company.id),
    ),
  ).toEqual(originalBytes);
});

it('allocates distinct versions for simultaneous generation operations', async () => {
  const { project, owner, company } = await fixture();
  await Promise.all(
    ['first', 'second'].map((id) =>
      generation.generate(project.id, owner.id, ['model_card'], id, {
        companyId: company.id,
      }),
    ),
  );
  const rows = await prisma.document.findMany({
    where: { projectId: project.id },
    orderBy: { version: 'asc' },
  });
  expect(
    rows.map(({ version, lifecycleStatus }) => ({ version, lifecycleStatus })),
  ).toEqual([
    { version: 1, lifecycleStatus: 'SUPERSEDED' },
    { version: 2, lifecycleStatus: 'CURRENT' },
  ]);
  expect(rows.every((doc) => storage.exists('documents', doc.url))).toBe(true);
});

it('returns a missing file error without repairing or modifying the version', async () => {
  const { project, owner, reviewer, company } = await fixture();
  const missing = await prisma.document.create({
    data: {
      projectId: project.id,
      type: 'model_card',
      url: `${randomUUID()}.pdf`,
    },
  });
  await expect(
    documents.getDocumentForDownload(missing.id, owner.id, company.id),
  ).rejects.toBeInstanceOf(NotFoundException);
  await expect(
    documents.approve(missing.id, reviewer.id, company.id),
  ).rejects.toBeInstanceOf(NotFoundException);
  expect(
    await prisma.document.findUnique({ where: { id: missing.id } }),
  ).toEqual(missing);
});

it('grounds a claim in an exact approved passage and records a human review', async () => {
  const { project, owner, reviewer, outsider, company, otherCompany } =
    await fixture();
  const section = await prisma.section.create({
    data: {
      projectId: project.id,
      name: 'human_oversight',
      content: { roles: 'Synthetic queue reviewer' },
    },
  });
  async function evidence(
    filename: string,
    text: string,
    version: number,
    expiresAt: Date | null,
  ) {
    const bytes = Buffer.from(text);
    const storedName = `${randomUUID()}.txt`;
    await storage.write('artifacts', storedName, bytes);
    return prisma.sectionArtifact.create({
      data: {
        sectionId: section.id,
        projectId: project.id,
        uploadedById: owner.id,
        originalName: filename,
        storedName,
        mimeType: 'text/plain',
        size: bytes.length,
        checksum: createHash('sha256').update(bytes).digest('hex'),
        citationKey: randomUUID(),
        version,
        status: 'APPROVED',
        reviewedAt: new Date(),
        reviewedById: reviewer.id,
        expiresAt,
      },
    });
  }
  const approved = await evidence(
    'oversight-record.txt',
    'Reviewer checked the proposed route.',
    1,
    null,
  );
  await evidence(
    'expired-record.txt',
    'Expired oversight instruction.',
    2,
    new Date(0),
  );
  llm.generateDraft.mockImplementationOnce(
    async (...[, , focus]: Parameters<LlmService['generateDraft']>) => {
      const scoped = focus('Human oversight');
      expect(scoped.evidence).toHaveLength(1);
      expect(scoped.evidence[0]).toMatchObject({
        artifactId: approved.id,
        passageId: 'p1',
      });
      return {
        markdown: 'Fixture draft for review',
        sections: [
          {
            id: 'human-oversight',
            title: 'Human oversight',
            regulatoryReferences: [],
            missingInformation: [],
            claims: [
              {
                id: 'human-oversight:1',
                text: 'A reviewer checked the route.',
                claimType: 'CUSTOMER_ASSERTION',
                supportStatus: 'UNSUPPORTED',
                requirementIds: [],
                evidenceReferences: [
                  {
                    artifactId: approved.id,
                    version: approved.version,
                    citationKey: approved.citationKey,
                    passageId: 'p1',
                  },
                ],
              },
            ],
          },
        ],
      };
    },
  );
  const [document] = await generation.generate(
    project.id,
    owner.id,
    ['technical_doc'],
    'grounded',
    { companyId: company.id },
  );
  const trace = await claims.traceability(document.id, owner.id, company.id);
  expect(trace.evidence).toEqual([
    expect.objectContaining({
      artifactId: approved.id,
      checksum: approved.checksum,
      location: 'Line 1',
      text: 'Reviewer checked the proposed route.',
      version: 1,
    }),
  ]);
  await expect(
    claims.traceability(document.id, outsider.id, otherCompany.id),
  ).rejects.toBeInstanceOf(ForbiddenException);
  await expect(
    documents.approve(document.id, reviewer.id, company.id),
  ).rejects.toMatchObject({
    response: expect.objectContaining({ code: 'CLAIMS_REVIEW_REQUIRED' }),
  });
  await expect(
    claims.review(
      document.id,
      'human-oversight:1',
      owner.id,
      company.id,
      'SUPPORTED',
      'Owner note',
    ),
  ).rejects.toBeInstanceOf(ForbiddenException);
  await expect(
    claims.review(
      document.id,
      'human-oversight:1',
      reviewer.id,
      company.id,
      'SUPPORTED',
      'I checked the exact source passage',
    ),
  ).resolves.toMatchObject({ decision: 'SUPPORTED' });
  await prisma.sectionArtifact.update({
    where: { id: approved.id },
    data: { expiresAt: new Date(0) },
  });
  await expect(
    documents.approve(document.id, reviewer.id, company.id),
  ).rejects.toMatchObject({
    response: expect.objectContaining({ code: 'CLAIM_EVIDENCE_STALE' }),
  });
  await expect(
    claims.review(
      document.id,
      'human-oversight:1',
      reviewer.id,
      company.id,
      'SUPPORTED',
      'Attempted confirmation',
    ),
  ).rejects.toBeInstanceOf(ConflictException);
  await expect(
    claims.review(
      document.id,
      'human-oversight:1',
      reviewer.id,
      company.id,
      'UNSUPPORTED',
      'Evidence expired',
    ),
  ).resolves.toMatchObject({
    decision: 'UNSUPPORTED',
    reviewerId: reviewer.id,
  });
  await expect(
    documents.approve(document.id, reviewer.id, company.id),
  ).resolves.toMatchObject({ approvalState: 'APPROVED' });
  expect(
    (await claims.traceability(document.id, reviewer.id, company.id)).decisions,
  ).toEqual([
    expect.objectContaining({
      decision: 'UNSUPPORTED',
      note: 'Evidence expired',
    }),
  ]);
});

it('reuses a persisted canonical draft when rendering fails and inputs change', async () => {
  const { project, owner, company } = await fixture();
  const operation = 'retry-saved-draft';
  const mock = jest
    .spyOn(pdf, 'htmlToPdf')
    .mockRejectedValueOnce(new Error('Fixture renderer stopped'));
  try {
    await expect(
      generation.generate(project.id, owner.id, ['model_card'], operation, {
        companyId: company.id,
      }),
    ).rejects.toThrow('Fixture renderer stopped');
    const staged = await prisma.documentGenerationDraft.findUniqueOrThrow({
      where: { operationKey: `${project.id}:${operation}:model_card` },
    });
    expect(staged.templateVersion).toBe('1.0.0');
    expect(staged.markdown).toContain(
      'Fictional draft for Fictional recruitment system',
    );
    expect(
      await prisma.document.count({ where: { projectId: project.id } }),
    ).toBe(0);
    const calls = llm.generateDraft.mock.calls.length;
    await prisma.section.updateMany({
      where: { projectId: project.id },
      data: { content: {} },
    });
    const [finished] = await generation.generate(
      project.id,
      owner.id,
      ['model_card'],
      operation,
      { companyId: company.id },
    );
    expect(llm.generateDraft.mock.calls).toHaveLength(calls);
    expect(finished.sourceSnapshotId).toBe(staged.sourceSnapshotId);
    expect(finished.version).toBe(1);
    await expect(
      prisma.documentGenerationDraft.update({
        where: { operationKey: staged.operationKey },
        data: { markdown: 'Different fixture text' },
      }),
    ).rejects.toThrow('immutable');
  } finally {
    mock.mockRestore();
  }
});

function runFixture(
  overrides: Partial<
    Pick<
      ReportGenerationQueueService,
      'workflowVersion' | 'enqueue' | 'status' | 'cancel'
    >
  > = {},
) {
  const jobs: ReportGenerationJob[] = [];
  const runs = new DocumentGenerationRunsService(prisma as never, projects, {
    async enqueue(job: ReportGenerationJob) {
      jobs.push(job);
      return { runId: `fixture-${job.attempt}`, operationId: job.operationId };
    },
    ...overrides,
  } as never);
  const execute = (job: ReportGenerationJob) =>
    runs.execute(job, (run, control) =>
      generation.generate(
        run.projectId,
        run.userId,
        run.documentTypes,
        run.operationId,
        {
          run: control,
          companyId: run.companyId ?? undefined,
          regeneratedFromId: run.regeneratedFromId ?? undefined,
          sectionId: run.sectionId ?? undefined,
          replacementText: run.replacementText ?? undefined,
        },
      ),
    );
  return { jobs, runs, execute };
}

function fixtureSection(
  { id, title, skip }: DraftSectionDescriptor,
  gap = 'Synthetic signed test record',
): DocumentDraftSection {
  return {
    id,
    title,
    templateSectionId: id,
    generationStatus: skip ?? 'GENERATED',
    claims: [],
    regulatoryReferences: [],
    missingInformation: [{ description: gap }],
  };
}

it('resumes a failed operation with its original inputs, preserves unaffected sections, and compares versions', async () => {
  const { project, owner, company, reviewer, outsider, otherCompany } =
    await fixture();
  const { runs, jobs, execute } = runFixture();
  const request = {
    projectId: project.id,
    userId: owner.id,
    companyId: company.id,
    operationId: 'durable-run',
    documentTypes: ['model_card'],
  };
  const list = () => runs.list(project.id, owner.id, company.id);
  await runs.enqueue(request);
  const generationId = jobs[0].generationId!;
  await expect(
    runs.list(project.id, outsider.id, otherCompany.id),
  ).rejects.toThrow();
  await expect(
    runs.cancel(project.id, generationId, outsider.id, otherCompany.id),
  ).rejects.toThrow();

  llm.generateDraft.mockImplementationOnce(
    async (
      ...[, , , template, control]: Parameters<LlmService['generateDraft']>
    ) => {
      const descriptor = template![0];
      await control!.recordUsage(descriptor.id, {
        inputTokens: 200,
        outputTokens: 20,
        estimatedCostUsd: 0.001,
      });
      await control!.save(fixtureSection(descriptor));
      throw new Error('Fixture section failed');
    },
  );
  await expect(execute(jobs[0])).rejects.toThrow('Fixture section failed');
  const [failed] = await list();
  expect(failed).toMatchObject({
    id: generationId,
    state: 'FAILED',
    completedSections: 1,
    completedDocuments: 0,
    usage: {
      inputTokens: 200,
      outputTokens: 20,
      modelCalls: 1,
      estimatedCostUsd: 0.001,
    },
  });
  await prisma.project.update({
    where: { id: project.id },
    data: { name: 'Updated fictional recruitment system' },
  });
  await runs.retry(project.id, generationId, owner.id, company.id);
  expect(jobs[1].attempt).toBe(2);
  await expect(execute(jobs[0])).resolves.toEqual({ documentIds: [] });

  llm.generateDraft.mockImplementationOnce(
    async (
      ...[, , focus, template, control]: Parameters<LlmService['generateDraft']>
    ) => {
      expect(focus('Model details').input.profile).toMatchObject({
        name: project.name,
      });
      expect(await control!.load(template![0].id)).toMatchObject({
        id: template![0].id,
      });
      const sections = [];
      for (const descriptor of template!) {
        sections.push(
          (await control!.load(descriptor.id)) ??
            (await control!.save(fixtureSection(descriptor))),
        );
      }
      return { markdown: 'First structured version', sections };
    },
  );
  const {
    documentIds: [baseId],
  } = await execute(jobs[1]);
  await expect(execute(jobs[1])).resolves.toEqual({ documentIds: [] });
  expect((await list())[0]).toMatchObject({
    state: 'COMPLETED',
    attempt: 2,
    completedSections: 5,
    completedDocuments: 1,
  });
  const prior = await claims.traceability(baseId, owner.id, company.id);

  const sectionId = prior.sections[0].id;
  await runs.enqueue({
    ...request,
    operationId: 'selective-run',
    sectionId,
    regeneratedFromId: baseId,
  });
  llm.generateDraft.mockImplementationOnce(
    async (
      ...[, , focus, template, control]: Parameters<LlmService['generateDraft']>
    ) => {
      expect(template?.map(({ id }) => id)).toEqual([sectionId]);
      expect(focus('Model details').input.profile).toMatchObject({
        name: 'Updated fictional recruitment system',
      });
      return {
        markdown: '',
        sections: [
          await control!.save(
            fixtureSection(template![0], 'Updated fixture gap'),
          ),
        ],
      };
    },
  );
  const {
    documentIds: [versionId],
  } = await execute(jobs[2]);
  const current = await claims.traceability(versionId, owner.id, company.id);
  expect(current.sections.slice(1)).toEqual(prior.sections.slice(1));
  expect(current.sections[0].missingInformation).toEqual([
    { description: 'Updated fixture gap' },
  ]);
  await expect(
    prisma.document.findUnique({ where: { id: versionId } }),
  ).resolves.toMatchObject({
    version: 2,
    approvalState: 'DRAFT',
    regeneratedFromId: baseId,
  });
  await expect(
    claims.compare(versionId, baseId, owner.id, company.id),
  ).resolves.toMatchObject({
    version: 2,
    baseVersion: 1,
    sourceSnapshotChanged: true,
    changedProfileFields: ['name'],
    sections: [
      expect.objectContaining({ id: sectionId, change: 'CHANGED' }),
      ...prior.sections
        .slice(1)
        .map(({ id }) => expect.objectContaining({ id, change: 'UNCHANGED' })),
    ],
  });
  await expect(
    claims.compare(versionId, baseId, outsider.id, otherCompany.id),
  ).rejects.toThrow();
  await documents.submitReview(versionId, owner.id, company.id);
  await documents.approve(versionId, reviewer.id, company.id);
  const editedText = 'A reviewer confirmed the fictional monitoring note.';
  await runs.enqueue({
    ...request,
    operationId: 'manual-edit',
    sectionId,
    regeneratedFromId: versionId,
    replacementText: editedText,
  });
  expect(jobs[3]).not.toHaveProperty('replacementText');
  const modelCallsBeforeEdit = llm.generateDraft.mock.calls.length;
  const {
    documentIds: [editedId],
  } = await execute(jobs[3]);
  expect(llm.generateDraft.mock.calls.length).toBe(modelCallsBeforeEdit);
  const edited = await claims.traceability(editedId, owner.id, company.id);
  expect(edited.sections.slice(1)).toEqual(current.sections.slice(1));
  expect(edited.sections[0]).toMatchObject({
    editedById: owner.id,
    generationStatus: 'EDITED',
    claims: [
      {
        text: editedText,
        claimType: 'CUSTOMER_ASSERTION',
        supportStatus: 'UNSUPPORTED',
        evidenceReferences: [],
      },
    ],
  });
  const [{ approvalState: editedState }, { approvalState: previousState }] =
    await Promise.all(
      [editedId, versionId].map((id) =>
        prisma.document.findUniqueOrThrow({ where: { id } }),
      ),
    );
  expect([editedState, previousState]).toEqual(['DRAFT', 'APPROVED']);
  expect(
    await prisma.document.count({ where: { projectId: project.id } }),
  ).toBe(3);
  expect(
    await prisma.companyUsage.findFirst({ where: { companyId: company.id } }),
  ).toMatchObject({ docsGenerated: 3 });
});

it('cancels active publication and releases its quota reservation', async () => {
  const { project, owner, company } = await fixture();
  const { runs, jobs, execute } = runFixture();
  await runs.enqueue({
    projectId: project.id,
    userId: owner.id,
    companyId: company.id,
    operationId: 'cancelled-run',
    documentTypes: ['model_card'],
  });
  const id = jobs[0].generationId!;
  llm.generateDraft.mockImplementationOnce(
    async (
      ...[, , , template, control]: Parameters<LlmService['generateDraft']>
    ) => {
      const section = await control!.save(fixtureSection(template![0]));
      await runs.cancel(project.id, id, owner.id, company.id);
      return { markdown: 'Unpublished fiction', sections: [section] };
    },
  );
  await expect(execute(jobs[0])).resolves.toEqual({ documentIds: [] });
  expect((await runs.list(project.id, owner.id, company.id))[0]).toMatchObject({
    id,
    state: 'CANCELLED',
    completedSections: 1,
    completedDocuments: 0,
  });
  expect(
    await prisma.document.count({ where: { projectId: project.id } }),
  ).toBe(0);
  expect(
    await prisma.documentQuotaReservation.findFirst({
      where: { companyId: company.id },
    }),
  ).toMatchObject({ status: 'RELEASED' });
});

it('keeps contradictory passages visible when a reviewer requests corrections', async () => {
  const { project, owner, reviewer, company } = await fixture();
  const section = await prisma.section.create({
    data: {
      name: 'human_oversight',
      projectId: project.id,
      content: { roles: 'Operations reviewer' },
    },
  });
  const records = [
    [
      'operator-guide.txt',
      'Oversight policy grants reviewers the ability to override the response.',
    ],
    [
      'test-record.txt',
      'The latest oversight test found that reviewers could not override the response.',
    ],
  ] as const;
  for (const [index, [originalName, text]] of records.entries()) {
    const bytes = Buffer.from(text);
    const storedName = `${randomUUID()}.txt`;
    await storage.write('artifacts', storedName, bytes);
    await prisma.sectionArtifact.create({
      data: {
        projectId: project.id,
        sectionId: section.id,
        uploadedById: owner.id,
        originalName,
        storedName,
        mimeType: 'text/plain',
        size: bytes.length,
        version: index + 1,
        citationKey: randomUUID(),
        checksum: createHash('sha256').update(bytes).digest('hex'),
        status: 'APPROVED',
        reviewedAt: new Date(),
        reviewedById: reviewer.id,
        source: 'Synthetic QA',
      },
    });
  }
  llm.generateDraft.mockImplementationOnce(
    async (...[, , focus]: Parameters<LlmService['generateDraft']>) => {
      const context = focus('Human oversight');
      expect(context.evidence).toHaveLength(2);
      return {
        markdown: 'Oversight verification requires review.',
        sections: [
          {
            id: 'oversight',
            title: 'Human oversight',
            missingInformation: [],
            regulatoryReferences: [],
            claims: [
              {
                id: 'oversight:1',
                text: 'Reviewers can override a response.',
                claimType: 'CUSTOMER_ASSERTION',
                supportStatus: 'UNSUPPORTED',
                requirementIds: [],
                evidenceReferences: context.evidence.map(
                  ({ artifactId, citationKey, version, passageId }) => ({
                    artifactId,
                    citationKey,
                    version,
                    passageId,
                  }),
                ),
              },
            ],
          },
        ],
      };
    },
  );
  const [document] = await generation.generate(
    project.id,
    owner.id,
    ['model_card'],
    'contradictory-evidence',
    { companyId: company.id },
  );
  await documents.submitReview(document.id, owner.id, company.id);
  await expect(
    documents.approve(document.id, reviewer.id, company.id),
  ).rejects.toMatchObject({
    response: expect.objectContaining({ code: 'CLAIMS_REVIEW_REQUIRED' }),
  });
  await claims.review(
    document.id,
    'oversight:1',
    reviewer.id,
    company.id,
    'UNSUPPORTED',
    'The operations test contradicts the guide. Reconcile the sources.',
  );
  await expect(
    documents.reject(document.id, reviewer.id, company.id),
  ).resolves.toMatchObject({ approvalState: 'REJECTED' });
  const trace = await claims.traceability(document.id, owner.id, company.id);
  expect(trace.decisions).toMatchObject([
    { claimId: 'oversight:1', decision: 'UNSUPPORTED' },
  ]);
  expect(trace.evidence.map(({ text }) => text).sort()).toEqual(
    records.map(([, text]) => text).sort(),
  );
});

it('uses frozen V2 inputs and resumes section, PDF, and publication operations independently', async () => {
  const { project, owner, company } = await fixture();
  const formats = new DocumentFormatsService(
    pdf as never,
    new ReportCompositionService({
      renderHtml: (_title, markdown) => markdown,
    }),
    storage,
  );
  const stages = new StagedReportGenerationService(
    prisma as never,
    projects,
    generation,
    new MonetizationService(prisma as never),
    llm as never,
    formats,
  );
  const run = await prisma.documentGenerationRun.create({
    data: {
      projectId: project.id,
      companyId: company.id,
      userId: owner.id,
      operationId: 'v2-steps',
      documentTypes: ['model_card'],
      totalSections: 5,
      workflowVersion: '2.0.0',
    },
  });
  const reference = {
    generationId: run.id,
    attempt: 1,
    operationId: run.operationId,
    projectId: project.id,
  };
  await expect(stages.snapshot(reference)).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    stages.prepare({ ...reference, projectId: 'other-tenant' }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    stages.prepare({ ...reference, attempt: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  const prepared = await Promise.all([
    stages.prepare(reference),
    stages.prepare(reference),
  ]);
  expect(prepared).toEqual([
    { generationId: run.id },
    { generationId: run.id },
  ]);
  expect(
    await prisma.documentQuotaReservation.count({
      where: { companyId: company.id, status: 'ACTIVE' },
    }),
  ).toBe(1);
  const frozen = await stages.snapshot(reference);
  await prisma.project.update({
    where: { id: project.id },
    data: { name: 'Changed during draft' },
  });
  await expect(stages.snapshot(reference)).resolves.toEqual(frozen);
  const snapshot = { ...reference, ...frozen };
  await expect(
    stages.obligations({ ...snapshot, snapshotId: 'another-project-snapshot' }),
  ).rejects.toMatchObject({ status: 409 });
  const obligations = await stages.obligations(snapshot);
  const plan = await stages.plan({ ...snapshot, ...obligations });
  const [document] = plan.documents;
  expect(document.documentType).toBe('model_card');
  expect(document.sections).toHaveLength(5);
  const sectionInput = {
    ...snapshot,
    documentType: document.documentType,
    sectionId: document.sections[0],
  };
  const context = await stages.sectionContext(sectionInput);
  await expect(stages.validate(snapshot)).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    stages.generateSection({ ...sectionInput, contextId: 'wrong-context' }),
  ).rejects.toMatchObject({ status: 409 });

  let markEntered!: () => void;
  let finishCall!: () => void;
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve;
  });
  const proceed = new Promise<void>((resolve) => {
    finishCall = resolve;
  });
  llm.generateDraftSection.mockImplementationOnce(
    async (
      ...[, descriptor, focus, control, attempts]: Parameters<
        LlmService['generateDraftSection']
      >
    ) => {
      expect(attempts).toBe(1);
      expect(focus(descriptor.title).input.profile).toMatchObject({
        name: project.name,
      });
      markEntered();
      await proceed;
      await control!.recordUsage(descriptor.id, {
        inputTokens: 100,
        outputTokens: 15,
        estimatedCostUsd: null,
      });
      return fixtureSection(descriptor);
    },
  );
  const input = { ...sectionInput, ...context };
  const original = stages.generateSection(input);
  await entered;
  try {
    await expect(stages.generateSection(input)).rejects.toMatchObject({
      status: 409,
      response: { code: 'STEP_BUSY' },
    });
  } finally {
    finishCall();
  }
  const persisted = await original;
  expect(Object.keys(persisted)).toEqual(['sectionResultId']);
  await expect(stages.generateSection(input)).resolves.toEqual(persisted);
  expect(llm.generateDraftSection).toHaveBeenCalledTimes(1);
  const checkpoint = await prisma.documentGenerationSection.findFirst({
    where: { generationId: run.id, sectionId: input.sectionId },
  });
  expect(checkpoint).toMatchObject({
    state: 'COMPLETED',
    modelCalls: 1,
    inputTokens: 100,
    leaseToken: null,
    section: { sourceSnapshotId: frozen.snapshotId },
  });

  for (const sectionId of document.sections.slice(1)) {
    const input = { ...sectionInput, sectionId };
    const context = await stages.sectionContext(input);
    llm.generateDraftSection.mockImplementationOnce(
      async (
        ...[, descriptor]: Parameters<LlmService['generateDraftSection']>
      ) => fixtureSection(descriptor),
    );
    await stages.generateSection({ ...input, ...context });
  }
  const validation = await stages.validate(snapshot);
  await expect(stages.validate(snapshot)).resolves.toEqual(validation);
  const assembly = {
    ...snapshot,
    ...validation,
    documentType: document.documentType,
  };
  const content = await stages.assemble(assembly);
  await expect(stages.assemble(assembly)).resolves.toEqual(content);

  const render = {
    ...reference,
    ...content,
    documentType: document.documentType,
    revision: 1,
  };
  const renderer = jest
    .spyOn(pdf, 'htmlToPdf')
    .mockRejectedValueOnce(new Error('Fixture PDF failure'));
  try {
    await expect(stages.render(render)).rejects.toThrow('Fixture PDF failure');
    expect(
      await prisma.document.count({ where: { projectId: project.id } }),
    ).toBe(0);
    const firstRendering = await stages.render(render);
    await expect(stages.render(render)).resolves.toEqual(firstRendering);
    expect(renderer).toHaveBeenCalledTimes(2);

    const stagingRecord =
      await prisma.documentGenerationRender.findUniqueOrThrow({
        where: { id: firstRendering.renderId },
      });
    await storage.remove('documents', `${stagingRecord.documentId}.pdf`);
    await expect(
      stages.finalize({ ...render, ...firstRendering }),
    ).resolves.toEqual({ status: 'RENDER_STALE' });

    const secondRevision = { ...render, revision: 2 };
    const secondRendering = await stages.render(secondRevision);
    await stages.fail({ ...reference, failureCode: 'FINALIZATION_FAILED' });
    await runFixture().runs.retry(project.id, run.id, owner.id, company.id);
    const retry = { ...reference, attempt: 2 };
    await stages.prepare(retry);
    await expect(stages.snapshot(retry)).resolves.toEqual(frozen);
    const resumedSnapshot = { ...retry, ...frozen };
    const resumedObligations = await stages.obligations(resumedSnapshot);
    await expect(
      stages.plan({ ...resumedSnapshot, ...resumedObligations }),
    ).resolves.toEqual(plan);
    await expect(stages.validate(resumedSnapshot)).resolves.toEqual(validation);
    const resumedAssembly = { ...assembly, ...retry };
    await expect(stages.assemble(resumedAssembly)).resolves.toEqual(content);
    const resumedRender = { ...secondRevision, ...retry };
    await expect(stages.render(resumedRender)).resolves.toEqual(
      secondRendering,
    );
    const publish = { ...resumedRender, ...secondRendering };
    // Expiry between preparation and finalization must recover the reservation in the transaction.
    await prisma.documentQuotaReservation.updateMany({
      where: { companyId: company.id },
      data: { expiresAt: new Date(0), month: '2000-01' },
    });
    const finalized = await stages.finalize(publish);
    expect(finalized).toMatchObject({ status: 'COMPLETED', version: 1 });
    await expect(stages.finalize(publish)).resolves.toEqual(finalized);
    await expect(stages.assemble(assembly)).rejects.toMatchObject({
      status: 409,
    });
    await expect(stages.assemble(resumedAssembly)).resolves.toEqual(content);
    await expect(stages.render(resumedRender)).resolves.toEqual(
      secondRendering,
    );
    expect(llm.generateDraftSection).toHaveBeenCalledTimes(
      document.sections.length,
    );
    const [row] = await prisma.document.findMany({
      where: { projectId: project.id },
    });
    expect(row).toMatchObject({
      operationId: run.operationId,
      sourceSnapshotId: frozen.snapshotId,
    });
    expect(
      await prisma.document.count({ where: { projectId: project.id } }),
    ).toBe(1);
    expect(
      await prisma.companyUsage.findFirst({ where: { companyId: company.id } }),
    ).toMatchObject({ docsGenerated: 1 });
    expect(
      await prisma.documentGenerationRun.findUnique({ where: { id: run.id } }),
    ).toMatchObject({
      state: 'COMPLETED',
      validationId: validation.validationId,
      validation: {
        valid: true,
        findings: expect.arrayContaining([
          {
            documentType: document.documentType,
            sectionId: document.sections[0],
            status: 'VALIDATED',
            missingInformation: 1,
            claimsForHumanReview: 0,
            empty: false,
          },
        ]),
      },
    });
  } finally {
    renderer.mockRestore();
  }
});

it('records a V2 terminal failure once and retains checkpoints while releasing quota', async () => {
  const { project, owner, company } = await fixture();
  const formats = new DocumentFormatsService(
    pdf as never,
    new ReportCompositionService({
      renderHtml: (_title, markdown) => markdown,
    }),
    storage,
  );
  const stages = new StagedReportGenerationService(
    prisma as never,
    projects,
    generation,
    new MonetizationService(prisma as never),
    llm as never,
    formats,
  );
  const run = await prisma.documentGenerationRun.create({
    data: {
      projectId: project.id,
      companyId: company.id,
      userId: owner.id,
      operationId: 'v2-terminal',
      documentTypes: ['model_card'],
      totalSections: 5,
      workflowVersion: '2.0.0',
    },
  });
  const reference = {
    generationId: run.id,
    projectId: project.id,
    operationId: run.operationId,
    attempt: 1,
  };
  await stages.prepare(reference);
  const snapshot = { ...reference, ...(await stages.snapshot(reference)) };
  const obligations = await stages.obligations(snapshot);
  const [document] = (await stages.plan({ ...snapshot, ...obligations }))
    .documents;
  const section = {
    ...snapshot,
    documentType: document.documentType,
    sectionId: document.sections[0],
  };
  const context = await stages.sectionContext(section);
  llm.generateDraftSection.mockImplementationOnce(
    async (...[, descriptor]: Parameters<LlmService['generateDraftSection']>) =>
      fixtureSection(descriptor),
  );
  await stages.generateSection({ ...section, ...context });
  const failure = { ...reference, failureCode: 'SECTION_GENERATION_FAILED' };
  await expect(stages.fail(failure)).resolves.toEqual({ recorded: true });
  await expect(stages.fail(failure)).resolves.toEqual({ recorded: true });
  expect(
    await prisma.documentGenerationRun.findUnique({ where: { id: run.id } }),
  ).toMatchObject({
    state: 'FAILED',
    failureCode: failure.failureCode,
  });
  expect(
    await prisma.documentQuotaReservation.findFirst({
      where: { companyId: company.id },
    }),
  ).toMatchObject({ status: 'RELEASED' });
  expect(
    await prisma.documentGenerationSection.findFirst({
      where: { generationId: run.id, sectionId: section.sectionId },
    }),
  ).toMatchObject({ state: 'COMPLETED' });
});

it('pins rollout to new runs and reconciles ambiguous dispatch, scoped progress and worker failures', async () => {
  const { project, owner, company, reviewer } = await fixture();
  const receipt = {
    runId: 'real-worker-id',
    operationId: 'v2-dispatch',
    workflowVersion: '2.0.0' as const,
  };
  const status = jest.fn().mockResolvedValue({ ...receipt, state: 'active' });
  const start = jest
    .fn()
    .mockRejectedValueOnce(new ReportQueueUnavailable(false))
    .mockResolvedValue(receipt);
  const cancel = jest.fn().mockResolvedValue(undefined);
  const { runs } = runFixture({
    workflowVersion: '2.0.0',
    enqueue: start,
    status,
    cancel,
  });
  const request = {
    projectId: project.id,
    companyId: company.id,
    userId: owner.id,
    operationId: receipt.operationId,
    documentTypes: ['model_card'],
  };
  const list = () => runs.list(project.id, owner.id, company.id);
  const { runId: id } = await runs.enqueue(request);
  await expect(runs.enqueue(request)).resolves.toMatchObject({ runId: id });
  expect(start).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({
      generationId: id,
      attempt: 1,
      workflowVersion: '2.0.0',
    }),
  );
  await expect(list()).resolves.toMatchObject([
    {
      id,
      runId: null,
      state: 'QUEUED',
      workflowVersion: '2.0.0',
      progress: 0,
      pendingSections: 5,
    },
  ]);
  await expect(
    runs.list(project.id, reviewer.id, company.id),
  ).rejects.toMatchObject({ status: 403 });

  const makeStale = () =>
    prisma.documentGenerationRun.update({
      where: { id },
      data: { updatedAt: new Date(0), workerCheckedAt: null },
    });
  await prisma.documentGenerationRun.update({
    where: { id },
    data: { state: 'RUNNING', phase: 'GENERATING' },
  });
  await prisma.documentGenerationSection.createMany({
    data: [
      {
        generationId: id,
        type: 'model_card',
        sectionId: 'done',
        state: 'COMPLETED',
        section: { id: 'done' },
      },
      {
        generationId: id,
        type: 'model_card',
        sectionId: 'busy',
        state: 'RUNNING',
        leaseUntil: new Date(Date.now() + 60_000),
      },
      {
        generationId: id,
        type: 'model_card',
        sectionId: 'failed',
        state: 'FAILED',
      },
    ],
  });
  await new MonetizationService(prisma as never).reserveDocumentsForProject(
    project.id,
    1,
    `${project.id}:${request.operationId}:model_card:${id}:1`,
  );
  await makeStale();
  await expect(list()).resolves.toMatchObject([
    {
      id,
      runId: receipt.runId,
      state: 'RUNNING',
      phase: 'GENERATING',
      completedSections: 1,
      failedSections: 1,
      runningSections: 1,
      pendingSections: 2,
      progress: 20,
      sections: [
        { sectionId: 'busy', state: 'RUNNING' },
        { sectionId: 'done', state: 'COMPLETED' },
        { sectionId: 'failed', state: 'FAILED' },
      ],
    },
  ]);
  await list();
  expect(status).toHaveBeenCalledTimes(1);
  expect(status).toHaveBeenCalledWith({
    generationId: id,
    projectId: project.id,
    operationId: request.operationId,
    attempt: 1,
  });

  status.mockRejectedValueOnce(new ReportQueueUnavailable(false));
  await makeStale();
  await expect(list()).resolves.toMatchObject([{ state: 'RUNNING' }]);
  status.mockResolvedValueOnce({ ...receipt, state: 'failed' });
  await makeStale();
  await expect(list()).resolves.toMatchObject([
    {
      state: 'FAILED',
      failureCode: 'WORKER_INTERRUPTED',
      completedSections: 1,
    },
  ]);
  expect(
    await prisma.documentQuotaReservation.findFirst({
      where: { companyId: company.id },
    }),
  ).toMatchObject({ status: 'RELEASED' });

  const rollback = runFixture({
    workflowVersion: '1.0.0',
    enqueue: start,
    status,
    cancel,
  }).runs;
  await rollback.retry(project.id, id, owner.id, company.id);
  expect(start).toHaveBeenLastCalledWith(
    expect.objectContaining({
      generationId: id,
      attempt: 2,
      workflowVersion: '2.0.0',
    }),
  );
  await expect(list()).resolves.toMatchObject([
    { state: 'QUEUED', completedSections: 1, failedSections: 0 },
  ]);
  await rollback.cancel(project.id, id, owner.id, company.id);
  expect(cancel).toHaveBeenCalledWith({
    generationId: id,
    projectId: project.id,
    operationId: request.operationId,
    attempt: 2,
  });
  await expect(list()).resolves.toMatchObject([
    { state: 'CANCELLED', runningSections: 0, completedSections: 1 },
  ]);
});

it('resubmits the same V2 reference if a dispatch failed before the worker saved it', async () => {
  const { project, owner, company } = await fixture();
  const operationId = 'v2-missed-dispatch';
  const start = jest
    .fn()
    .mockRejectedValueOnce(new ReportQueueUnavailable(false))
    .mockResolvedValue({
      runId: 'retried-worker',
      operationId,
      workflowVersion: '2.0.0',
    });
  const status = jest.fn().mockResolvedValue(null);
  const { runs } = runFixture({
    workflowVersion: '2.0.0',
    enqueue: start,
    status,
  });
  const { runId: id } = await runs.enqueue({
    projectId: project.id,
    companyId: company.id,
    userId: owner.id,
    operationId,
    documentTypes: ['model_card'],
  });
  await prisma.documentGenerationRun.update({
    where: { id },
    data: { updatedAt: new Date(0) },
  });
  const list = () => runs.list(project.id, owner.id, company.id);
  const [first, next] = await Promise.all([list(), list()]);
  expect([first[0].runId, next[0].runId]).toContain('retried-worker');
  expect(status).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
});
