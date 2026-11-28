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
import { DocumentsService } from '../../src/domains/evidence/application/documents/documents.service';
import { GeneratorService } from '../../src/domains/reporting/application/report-generation/generator.service';
import { ReadinessService } from '../../src/domains/reporting/application/readiness/readiness.service';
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
  generate: jest
    .fn()
    .mockImplementation(
      async (_type, input) => `Fictional draft for ${input.profile.name}`,
    ),
};
const pdf = {
  htmlToPdf: async (html: string, path: string) => {
    const bytes = Buffer.from(`%PDF-1.7\n${html}`);
    await writeFile(path, bytes, { flag: 'wx' });
    return bytes;
  },
};
const readiness = {
  assess: jest.fn().mockReturnValue({
    status: 'ready',
    score: 100,
    missingCriticalFields: [],
    weakSections: [],
    summary: 'Fixture readiness',
  }),
};
let generation: GeneratorService;
let documents: DocumentsService;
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
  generation = new GeneratorService(
    prisma as never,
    projects,
    llm as never,
    pdf as never,
    new MonetizationService(prisma as never),
    readiness as unknown as ReadinessService,
    new ReportCompositionService({
      renderHtml: (_title, markdown) => markdown,
    }),
    storage,
    audit,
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
  expect(llm.generate).toHaveBeenLastCalledWith(
    'technical',
    expect.anything(),
    expect.objectContaining({
      category: 'HIGH_RISK',
      reviewStatus: 'PENDING',
      ruleSetVersion: 'fixture-rules-1',
      operatorRoles: ['provider'],
      missingInformation: ['Signed performance tests'],
    }),
    [],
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
