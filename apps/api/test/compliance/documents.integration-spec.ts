import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  type StreamableFile,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectsService } from '../../src/domains/ai-systems/application/projects/projects.service';
import { AuditService } from '../../src/domains/audit/application/audit.service';
import { DocumentClaimsService } from '../../src/domains/evidence/application/documents/document-claims.service';
import { EvidenceExtractionService } from '../../src/domains/evidence/application/extraction/evidence-extraction.service';
import type { LlmService } from '../../src/platform/ai/llm.service';
import { DocumentsService } from '../../src/domains/evidence/application/documents/documents.service';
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
  generation = new GeneratorService(
    prisma as never,
    projects,
    llm as never,
    pdf as never,
    new MonetizationService(prisma as never),
    new ReportCompositionService({
      renderHtml: (_title, markdown) => markdown,
    }),
    storage,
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
  );
  await documents.submitReview(first.id, owner.id, company.id);
  const approved = await documents.approve(first.id, reviewer.id, company.id);
  const originalBytes = await read(
    await documents.getDocumentForDownload(first.id, owner.id, company.id),
  );
  expect(createHash('sha256').update(originalBytes).digest('hex')).toBe(
    first.fileChecksum,
  );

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
