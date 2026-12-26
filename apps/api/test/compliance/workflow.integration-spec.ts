import { PrismaClient } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ForbiddenException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AssessmentsService } from '../../src/domains/assessments/application/classification/assessments.service';
import { SectionsService } from '../../src/domains/assessments/application/sections/sections.service';
import { ProjectsService } from '../../src/domains/ai-systems/application/projects/projects.service';
import { AuditService } from '../../src/domains/audit/application/audit.service';
import { ReadinessReportService } from '../../src/domains/reporting/application/readiness-report/readiness-report.service';
import { LocalFileStorageService } from '../../src/platform/files/local-file-storage.service';
import { EvidenceExpiryScheduler } from '../../src/domains/notifications/application/evidence-expiry.scheduler';
import { NotificationsService } from '../../src/domains/notifications/application/notifications.service';
import { EuAiActClassificationService } from '../../src/domains/regulatory-frameworks/application/classification/eu-ai-act-classification.service';
import { PackLifecycleService } from '../../src/domains/regulatory-frameworks/application/pack-lifecycle.service';
import { ObligationEvidenceService } from '../../src/domains/evidence/application/obligation-evidence/obligation-evidence.service';

// Deliberately fail instead of skipping when the dedicated test DB is not supplied.
const url = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
if (
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !url.pathname.endsWith('_test')
)
  throw new Error('A dedicated local *_test database is required');
const prisma = new PrismaClient();
const projects = new ProjectsService(prisma as never);
const audit = new AuditService(prisma as never);
const assessments = new AssessmentsService(
  prisma as never,
  projects,
  new EuAiActClassificationService(prisma as never),
  audit,
);
let storage: LocalFileStorageService;
let reports: ReadinessReportService;

async function fixture() {
  const suffix = randomUUID();
  const [owner, reviewer, outsider, member] = await Promise.all(
    ['owner', 'reviewer', 'outsider', 'member'].map((role) =>
      prisma.user.create({
        data: {
          email: `${role}-${suffix}@example.invalid`,
          passwordHash: 'test-only',
        },
      }),
    ),
  );
  const company = await prisma.company.create({
    data: { name: `Test ${suffix}` },
  });
  const otherCompany = await prisma.company.create({
    data: { name: `Other ${suffix}` },
  });
  await prisma.userCompany.createMany({
    data: [owner, reviewer, member].map((user) => ({
      companyId: company.id,
      userId: user.id,
      role: 'USER',
    })),
  });
  await prisma.userCompany.create({
    data: { companyId: otherCompany.id, userId: outsider.id },
  });
  const project = await prisma.project.create({
    data: {
      name: 'Fixture',
      intendedUse: 'Test an evidence-backed workflow',
      ownerId: owner.id,
      reviewerId: reviewer.id,
      companyId: company.id,
      workflowStatus: 'APPROVED',
    },
  });
  const otherProject = await prisma.project.create({
    data: { name: 'Other', ownerId: outsider.id, companyId: otherCompany.id },
  });
  const pack = await prisma.compliancePackVersion.create({
    data: {
      key: `test-${suffix}`,
      version: '1',
      status: 'PUBLISHED',
      questionPack: {},
      rulePack: {},
      legalRegistry: {},
    },
  });
  const assessment = await prisma.assessment.create({
    data: {
      projectId: project.id,
      packVersionId: pack.id,
      createdById: owner.id,
      status: 'FINALIZED',
      answers: {
        is_ai_system: true,
        used_in_eu: true,
        entity_roles: ['provider'],
      },
    },
  });
  const classification = await prisma.classificationResult.create({
    data: {
      assessmentId: assessment.id,
      category: 'minimal_risk',
      reasoningTrace: [],
      legalReferences: [],
      ambiguityFlags: [],
      resultSnapshot: {
        obligations: [{ title: 'Evidence requirement' }],
        original: true,
      },
      reviewStatus: 'REVIEWED',
      reviewerId: reviewer.id,
      reviewedAt: new Date(),
    },
  });
  const catalogue = await prisma.requirementCatalogueItem.create({
    data: {
      id: `TEST-${suffix}`,
      text: 'Evidence requirement',
      aiActArticle: 'Art. 14',
      trustworthinessPrinciple: 'HUMAN_OVERSIGHT',
      architectureElements: [],
      verificationMethod: 'Human review',
    },
  });
  const definition = await prisma.obligation.create({
    data: {
      packVersionId: pack.id,
      key: 'provider-1',
      title: 'Evidence requirement',
      catalogueId: catalogue.id,
      trustworthinessPrinciple: 'HUMAN_OVERSIGHT',
    },
  });
  const obligation = await prisma.aiSystemObligation.create({
    data: {
      projectId: project.id,
      obligationId: definition.id,
      classificationResultId: classification.id,
      applicabilityReason: 'Original applicability',
      status: 'COMPLETE',
      approvalState: 'APPROVED',
      ownerId: owner.id,
    },
  });
  const section = await prisma.section.create({
    data: { name: 'Fixture section', content: {}, projectId: project.id },
  });
  const artifact = await prisma.sectionArtifact.create({
    data: {
      projectId: project.id,
      sectionId: section.id,
      uploadedById: owner.id,
      originalName: 'evidence.txt',
      storedName: `${suffix}.txt`,
      mimeType: 'text/plain',
      size: 8,
      checksum: createHash('sha256').update('evidence').digest('hex'),
      citationKey: suffix,
      status: 'APPROVED',
      reviewedById: reviewer.id,
      reviewedAt: new Date(),
    },
  });
  const evidence = await prisma.obligationEvidence.create({
    data: {
      aiSystemObligationId: obligation.id,
      artifactId: artifact.id,
      linkedById: owner.id,
      linkType: 'SUPPORTING',
    },
  });
  const document = await prisma.document.create({
    data: {
      projectId: project.id,
      type: 'model_card',
      url: `${suffix}.pdf`,
      fileChecksum: createHash('sha256')
        .update('original document')
        .digest('hex'),
      files: {
        create: {
          format: 'docx',
          storageKey: `${suffix}.docx`,
          checksum: createHash('sha256')
            .update('editable fixture')
            .digest('hex'),
          byteSize: Buffer.byteLength('editable fixture'),
        },
      },
      approvalState: 'APPROVED',
      lifecycleStatus: 'CURRENT',
    },
  });
  await prisma.projectStatusEvent.create({
    data: {
      projectId: project.id,
      status: 'APPROVED',
      actorId: reviewer.id,
      signature: 'Test reviewer approval',
    },
  });
  await prisma.auditEvent.create({
    data: {
      projectId: project.id,
      companyId: company.id,
      entityType: 'AiSystemObligation',
      entityId: obligation.id,
      action: 'UPDATED',
      actorId: reviewer.id,
      beforeSnapshot: { approvalState: 'READY_FOR_REVIEW' },
      afterSnapshot: { approvalState: 'APPROVED' },
    },
  });
  await prisma.auditEvent.create({
    data: {
      projectId: project.id,
      companyId: company.id,
      entityType: 'Document',
      entityId: document.id,
      action: 'APPROVED',
      actorId: reviewer.id,
      beforeSnapshot: { approvalState: 'DRAFT' },
      afterSnapshot: { approvalState: 'APPROVED' },
    },
  });
  await storage.write(
    'artifacts',
    artifact.storedName,
    Buffer.from('evidence'),
  );
  await storage.write(
    'documents',
    document.url,
    Buffer.from('original document'),
  );
  await storage.write(
    'documents',
    `${suffix}.docx`,
    Buffer.from('editable fixture'),
  );
  return {
    owner,
    reviewer,
    outsider,
    member,
    company,
    otherCompany,
    project,
    otherProject,
    pack,
    assessment,
    classification,
    obligation,
    artifact,
    evidence,
    document,
  };
}

beforeAll(async () => {
  process.env.STORAGE_ROOT = await mkdtemp(
    join(tmpdir(), 'compliance-package-test-'),
  );
  storage = new LocalFileStorageService();
  reports = new ReadinessReportService(
    prisma as never,
    projects,
    {} as never,
    {} as never,
    {} as never,
    storage,
    audit,
  );
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('PostgreSQL compliance workflows', () => {
  it('preserves populated legacy data across the migration history', async () => {
    expect(
      await prisma.project.findUnique({ where: { id: 'legacy-project' } }),
    ).toMatchObject({ name: 'Populated migration fixture' });
    expect(
      await prisma.section.findUnique({ where: { id: 'legacy-section' } }),
    ).not.toBeNull();
    expect(
      await prisma.document.findUnique({ where: { id: 'legacy-document' } }),
    ).not.toBeNull();
  });
  it('enforces tenant, member, and referenced-owner boundaries', async () => {
    const f = await fixture();
    const dto = {
      source: 'MANUAL_REVIEW' as const,
      severity: 'HIGH' as const,
      description: 'Gap',
    };
    await expect(
      assessments.createFinding(
        f.project.id,
        f.outsider.id,
        f.otherCompany.id,
        dto,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      assessments.createFinding(f.project.id, f.member.id, f.company.id, dto),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      assessments.createFinding(f.project.id, f.owner.id, f.company.id, {
        ...dto,
        ownerId: f.outsider.id,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      assessments.createAction(
        f.project.id,
        f.obligation.id,
        f.owner.id,
        f.company.id,
        { title: 'Fix', ownerId: f.outsider.id },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(0);
  });
  it('exposes project evidence links and lets an authorized editor link a finding to a current requirement', async () => {
    const f = await fixture();
    const other = await fixture();
    const requirements = await assessments.listObligations(
      f.project.id,
      f.owner.id,
      f.company.id,
    );
    expect(requirements).toHaveLength(1);
    expect(requirements[0].evidence).toEqual([
      {
        id: f.evidence.id,
        artifactId: f.artifact.id,
        documentId: null,
        linkType: f.evidence.linkType,
      },
    ]);
    const finding = await assessments.createFinding(
      f.project.id,
      f.owner.id,
      f.company.id,
      {
        source: 'MANUAL_REVIEW',
        severity: 'MEDIUM',
        description: 'Missing test',
      },
    );
    const link = (userId: string, obligationId: string) =>
      assessments.updateFinding(
        f.project.id,
        finding.id,
        userId,
        f.company.id,
        { obligationId },
      );
    await expect(link(f.member.id, f.obligation.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(link(f.owner.id, other.obligation.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(link(f.owner.id, f.obligation.id)).resolves.toMatchObject({
      obligationId: f.obligation.id,
    });
    await expect(link(f.owner.id, other.obligation.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
  it('rolls back the primary record if its required audit fails', async () => {
    const f = await fixture();
    const brokenAudit = {
      record: jest.fn().mockRejectedValue(new Error('audit unavailable')),
    };
    const service = new AssessmentsService(
      prisma as never,
      projects,
      {} as never,
      brokenAudit as never,
    );
    await expect(
      service.createFinding(f.project.id, f.owner.id, f.company.id, {
        source: 'MANUAL_REVIEW',
        severity: 'HIGH',
        description: 'Must roll back',
      }),
    ).rejects.toThrow('audit unavailable');
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(0);
  });
  it('enforces remediation, supporting evidence and reviewer closure, then clears reopening timestamps', async () => {
    const f = await fixture();
    const finding = await assessments.createFinding(
      f.project.id,
      f.owner.id,
      f.company.id,
      {
        obligationId: f.obligation.id,
        source: 'MANUAL_REVIEW',
        severity: 'HIGH',
        description: 'Fix this',
      },
    );
    const update = (
      status:
        | 'ACKNOWLEDGED'
        | 'IN_REMEDIATION'
        | 'READY_FOR_REVIEW'
        | 'RESOLVED'
        | 'REOPENED',
      user = f.owner.id,
    ) =>
      assessments.updateFinding(f.project.id, finding.id, user, f.company.id, {
        status,
        resolutionSummary: 'Controls implemented',
        reviewerDecision: status === 'RESOLVED' ? 'Verified' : undefined,
      });
    await expect(update('RESOLVED', f.reviewer.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await update('ACKNOWLEDGED');
    await update('IN_REMEDIATION');
    const action = await assessments.createAction(
      f.project.id,
      f.obligation.id,
      f.owner.id,
      f.company.id,
      { title: 'Implement controls', findingId: finding.id },
    );
    await expect(update('READY_FOR_REVIEW')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      assessments.updateAction(
        f.project.id,
        action.id,
        f.owner.id,
        f.company.id,
        { closureEvidenceId: 'foreign-evidence' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await assessments.updateAction(
      f.project.id,
      action.id,
      f.owner.id,
      f.company.id,
      {
        status: 'READY_FOR_REVIEW',
        closureEvidenceId: f.evidence.id,
        closureNotes: 'Verified control evidence',
      },
    );
    await expect(
      assessments.updateAction(
        f.project.id,
        action.id,
        f.owner.id,
        f.company.id,
        { status: 'COMPLETED' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await assessments.updateAction(
      f.project.id,
      action.id,
      f.reviewer.id,
      f.company.id,
      { status: 'COMPLETED' },
    );
    await update('READY_FOR_REVIEW');
    await expect(update('RESOLVED')).rejects.toBeInstanceOf(ForbiddenException);
    expect((await update('RESOLVED', f.reviewer.id)).resolvedAt).not.toBeNull();
    expect(await update('REOPENED')).toMatchObject({
      resolvedAt: null,
      reviewerDecision: null,
    });
  });
  it('creates complete packages, blocks regressions, and preserves file bytes and applicability snapshots', async () => {
    const f = await fixture();
    await expect(
      reports.getPackageReadiness(f.project.id, f.owner.id, f.company.id),
    ).resolves.toMatchObject({ ready: true, gaps: [] });
    await expect(
      reports.getPackageReadiness(
        f.project.id,
        f.outsider.id,
        f.otherCompany.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      await prisma.compliancePackage.count({
        where: { projectId: f.project.id },
      }),
    ).toBe(0);
    const first = await reports.createPackage(
      f.project.id,
      f.owner.id,
      f.company.id,
    );
    expect(first.status).toBe('COMPLETE');
    expect(first.manifest).toMatchObject({
      integrity: { hashAlgorithm: 'sha256', canonicalization: 'jcs-v1' },
    });
    expect(first.manifest).toMatchObject({
      manifestVersion: 'neuraldocx-package-1.4.0',
      documents: [
        expect.objectContaining({
          id: f.document.id,
          approvalHistory: [
            expect.objectContaining({
              action: 'APPROVED',
              actorId: f.reviewer.id,
            }),
          ],
          files: expect.arrayContaining([
            expect.objectContaining({
              format: 'docx',
              sha256: createHash('sha256')
                .update('editable fixture')
                .digest('hex'),
            }),
            expect.objectContaining({
              format: 'pdf',
              sha256: f.document.fileChecksum,
            }),
          ]),
        }),
      ],
      evidenceInventory: [
        expect.objectContaining({
          id: f.artifact.id,
          access: 'INCLUDED',
          file: expect.objectContaining({ sha256: f.artifact.checksum }),
        }),
      ],
    });
    await expect(
      reports.verifyCompliancePackage(
        f.project.id,
        first.id,
        f.owner.id,
        f.company.id,
      ),
    ).resolves.toMatchObject({
      valid: true,
      manifestValid: true,
      archiveValid: true,
    });
    const bytes = await readFile(
      storage.resolve('packages', first.archiveFile!),
    );
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      first.archiveHash,
    );
    const archivedManifest = (
      await promisify(execFile)('unzip', [
        '-p',
        storage.resolve('packages', first.archiveFile!),
        'manifest.json',
      ])
    ).stdout;
    expect(createHash('sha256').update(archivedManifest).digest('hex')).toBe(
      first.manifestHash,
    );
    expect(
      (
        await promisify(execFile)('unzip', [
          '-p',
          storage.resolve('packages', first.archiveFile!),
          `documents/${f.document.id}.pdf`,
        ])
      ).stdout,
    ).toBe('original document');
    await storage.write(
      'documents',
      f.document.url,
      Buffer.from('changed document'),
    );
    await prisma.aiSystemObligation.update({
      where: { id: f.obligation.id },
      data: { applicabilityReason: 'Changed reason', status: 'IN_PROGRESS' },
    });
    await expect(
      reports.createPackage(f.project.id, f.owner.id, f.company.id),
    ).rejects.toThrow('Compliance package generation is blocked');
    const download = await reports.downloadPackage(
      f.project.id,
      first.id,
      f.owner.id,
      f.company.id,
    );
    const chunks: Buffer[] = [];
    for await (const chunk of download.getStream())
      chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(bytes);
    const saved = await prisma.compliancePackage.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(JSON.stringify(saved.manifest)).toContain('Original applicability');
    expect(JSON.stringify(saved.manifest)).not.toContain('Changed reason');
    expect(saved.manifestHash).toBe(first.manifestHash);
    await expect(
      reports.downloadPackage(
        f.project.id,
        first.id,
        f.outsider.id,
        f.otherCompany.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      reports.downloadPackage(
        f.otherProject.id,
        first.id,
        f.outsider.id,
        f.otherCompany.id,
      ),
    ).rejects.toThrow('Package not found');
  });
  it('requires recorded human decisions before package generation', async () => {
    const f = await fixture();
    const expectGap = async (gap: string) => {
      await expect(
        reports.createPackage(f.project.id, f.owner.id, f.company.id),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          message: 'Compliance package generation is blocked',
          gaps: expect.arrayContaining([expect.stringContaining(gap)]),
        }),
      });
    };

    await prisma.classificationResult.update({
      where: { id: f.classification.id },
      data: { reviewerId: null, reviewedAt: null },
    });
    await expectGap('no recorded human reviewer');
    await prisma.classificationResult.update({
      where: { id: f.classification.id },
      data: { reviewerId: f.reviewer.id, reviewedAt: new Date() },
    });

    await prisma.projectStatusEvent.deleteMany({
      where: { projectId: f.project.id, status: 'APPROVED' },
    });
    await expectGap('no signed human approval');
    await prisma.projectStatusEvent.create({
      data: {
        projectId: f.project.id,
        status: 'APPROVED',
        actorId: f.reviewer.id,
        signature: 'Reviewed and approved',
      },
    });

    await prisma.auditEvent.deleteMany({
      where: {
        entityType: 'AiSystemObligation',
        entityId: f.obligation.id,
      },
    });
    await expectGap('no recorded human approval');
    await prisma.auditEvent.create({
      data: {
        projectId: f.project.id,
        companyId: f.company.id,
        entityType: 'AiSystemObligation',
        entityId: f.obligation.id,
        action: 'UPDATED',
        actorId: f.reviewer.id,
        afterSnapshot: { approvalState: 'APPROVED' },
      },
    });

    await prisma.auditEvent.deleteMany({
      where: { entityType: 'Document', entityId: f.document.id },
    });
    await expectGap('documents require recorded human approval');
    await prisma.auditEvent.create({
      data: {
        projectId: f.project.id,
        companyId: f.company.id,
        entityType: 'Document',
        entityId: f.document.id,
        action: 'APPROVED',
        actorId: f.reviewer.id,
        afterSnapshot: { approvalState: 'APPROVED' },
      },
    });

    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { status: 'REJECTED' },
    });
    await expectGap('lacks valid supporting evidence');
  });
  it('assigns distinct sequential versions under concurrent creation', async () => {
    const f = await fixture();
    const packages = await Promise.all([
      reports.createPackage(f.project.id, f.owner.id, f.company.id),
      reports.createPackage(f.project.id, f.owner.id, f.company.id),
    ]);
    expect(packages.map((pkg) => pkg.version).sort()).toEqual([1, 2]);
    expect(
      await prisma.auditEvent.count({
        where: { projectId: f.project.id, entityType: 'CompliancePackage' },
      }),
    ).toBe(2);
  });
  it('rolls back package records and removes orphan archives when auditing fails', async () => {
    const f = await fixture();
    const remove = jest.spyOn(storage, 'remove');
    const service = new ReadinessReportService(
      prisma as never,
      projects,
      {} as never,
      {} as never,
      {} as never,
      storage,
      {
        record: jest.fn().mockRejectedValue(new Error('audit unavailable')),
      } as never,
    );
    await expect(
      service.createPackage(f.project.id, f.owner.id, f.company.id),
    ).rejects.toThrow('audit unavailable');
    expect(
      await prisma.compliancePackage.count({
        where: { projectId: f.project.id },
      }),
    ).toBe(0);
    expect(remove).toHaveBeenCalledWith(
      'packages',
      expect.stringMatching(/\.zip$/),
    );
    remove.mockRestore();
  });
  it('blocks packages with missing files and expired evidence without silently regenerating files', async () => {
    const f = await fixture();
    await storage.remove('documents', f.document.url);
    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { expiresAt: new Date(0) },
    });
    await expect(
      reports.createPackage(f.project.id, f.owner.id, f.company.id),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        message: 'Compliance package generation is blocked',
        gaps: expect.arrayContaining([
          expect.stringContaining('Missing file:'),
          expect.stringContaining('lacks valid supporting evidence'),
        ]),
      }),
    });
    expect(
      await prisma.compliancePackage.count({
        where: { projectId: f.project.id },
      }),
    ).toBe(0);
  });

  it('shows an assigned human review even when the owner has a separate blocker', async () => {
    const f = await fixture();
    await prisma.project.update({
      where: { id: f.project.id },
      data: { intendedUse: null },
    });
    await prisma.classificationResult.update({
      where: { id: f.classification.id },
      data: {
        category: 'action_required',
        reviewStatus: 'PENDING',
        resultSnapshot: { high_risk: true },
      },
    });
    const summary = await projects.getWorkflowSummary(
      f.project.id,
      f.owner.id,
      f.company.id,
    );
    expect(summary).toMatchObject({
      riskCategory: 'high_risk',
      classificationReviewed: false,
      nextAction: { stage: 'register' },
      nextReviewAction: {
        href: `/projects/${f.project.id}/classification`,
        assignee: { id: f.reviewer.id },
      },
    });
    await prisma.classificationResult.update({
      where: { id: f.classification.id },
      data: { category: 'out_of_scope', reviewStatus: 'OVERRIDDEN' },
    });
    expect(
      await projects.getWorkflowSummary(f.project.id, f.owner.id, f.company.id),
    ).toMatchObject({
      riskCategory: null,
      classificationCategory: 'out_of_scope',
      classificationReviewed: true,
    });
  });

  it('uses expired evidence and link changes to reopen current work while preserving the export', async () => {
    const f = await fixture();
    const first = await reports.createPackage(
      f.project.id,
      f.owner.id,
      f.company.id,
    );
    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { expiresAt: new Date('2020-01-01T00:00:00Z') },
    });
    await expect(
      projects.getWorkflowSummary(f.project.id, f.owner.id, f.company.id),
    ).resolves.toMatchObject({
      verifiedRequirements: 0,
      packageStatus: 'HISTORICAL',
      nextAction: {
        title: 'Evidence has expired: Evidence requirement',
        category: 'BLOCKED',
      },
    });
    await expect(
      assessments.updateObligation(
        f.project.id,
        f.obligation.id,
        f.reviewer.id,
        f.company.id,
        {
          approvalState: 'APPROVED',
          status: 'COMPLETE',
        },
      ),
    ).rejects.toThrow('Approve current supporting evidence');
    const evidence = new ObligationEvidenceService(prisma as never, projects);
    await evidence.unlink(
      f.project.id,
      f.obligation.id,
      f.evidence.id,
      f.owner.id,
      f.company.id,
    );
    const newLink = await evidence.link(
      f.project.id,
      f.obligation.id,
      f.owner.id,
      f.company.id,
      { artifactId: f.artifact.id },
    );
    await expect(
      evidence.link(f.project.id, f.obligation.id, f.owner.id, f.company.id, {
        artifactId: f.artifact.id,
      }),
    ).resolves.toMatchObject({ id: newLink.id });
    await expect(
      prisma.aiSystemObligation.findUnique({ where: { id: f.obligation.id } }),
    ).resolves.toMatchObject({
      approvalState: 'READY_FOR_REVIEW',
      status: 'UNDER_REVIEW',
    });
    await expect(
      reports.verifyCompliancePackage(
        f.project.id,
        first.id,
        f.owner.id,
        f.company.id,
      ),
    ).resolves.toMatchObject({ valid: true });
  });
  it('creates idempotent system findings from the worker, never from GET', async () => {
    const f = await fixture();
    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { expiresAt: new Date(0) },
    });
    await assessments.listFindings(f.project.id, f.member.id, f.company.id);
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(0);
    const worker = new EvidenceExpiryScheduler(
      prisma as never,
      new NotificationsService(prisma as never),
      audit,
    );
    await Promise.all([
      worker.scanExpiredEvidence(),
      worker.scanExpiredEvidence(),
    ]);
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(1);
    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { projectId: f.project.id, action: 'CREATED_FROM_EVIDENCE' },
    });
    expect(event.actorId).toBeNull();
    expect(event.metadata).toMatchObject({ source: 'evidence-expiry-worker' });
  });
  it('reports legacy snapshots as unavailable without substituting current files', async () => {
    const f = await fixture();
    const legacy = await prisma.compliancePackage.create({
      data: {
        projectId: f.project.id,
        companyId: f.company.id,
        generatedById: f.owner.id,
        version: 1,
        status: 'SNAPSHOT',
        manifest: {},
        manifestHash: 'legacy',
      },
    });
    await expect(
      reports.downloadPackage(
        f.project.id,
        legacy.id,
        f.owner.id,
        f.company.id,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it('verifies legacy JSON manifest hashes without canonicalization metadata', async () => {
    const f = await fixture();
    const manifest = {
      project: { id: f.project.id },
      organization: { id: f.company.id },
      package: { version: 1 },
    };
    const archiveFile = `${randomUUID()}.zip`;
    const archiveBytes = Buffer.from('legacy archive fixture');
    await storage.write('packages', archiveFile, archiveBytes);
    const legacy = await prisma.compliancePackage.create({
      data: {
        projectId: f.project.id,
        companyId: f.company.id,
        generatedById: f.owner.id,
        version: 1,
        status: 'COMPLETE',
        manifest,
        manifestHash: '',
        archiveFile,
        archiveHash: createHash('sha256').update(archiveBytes).digest('hex'),
      },
    });
    const persistedLegacy = await prisma.compliancePackage.findUniqueOrThrow({
      where: { id: legacy.id },
      select: { manifest: true },
    });
    await prisma.compliancePackage.update({
      where: { id: legacy.id },
      data: {
        manifestHash: createHash('sha256')
          .update(JSON.stringify(persistedLegacy.manifest))
          .digest('hex'),
      },
    });
    await expect(
      reports.verifyCompliancePackage(
        f.project.id,
        legacy.id,
        f.owner.id,
        f.company.id,
      ),
    ).resolves.toMatchObject({
      valid: true,
      manifestValid: true,
      archiveValid: true,
    });
  });
  it('creates rejected-evidence findings and suppresses future-expiry findings', async () => {
    const f = await fixture();
    const worker = new EvidenceExpiryScheduler(
      prisma as never,
      new NotificationsService(prisma as never),
      audit,
    );
    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { expiresAt: new Date('2100-01-01') },
    });
    await worker.scanExpiredEvidence();
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(0);
    await prisma.sectionArtifact.update({
      where: { id: f.artifact.id },
      data: { status: 'REJECTED' },
    });
    await worker.scanExpiredEvidence();
    await worker.scanExpiredEvidence();
    expect(
      await prisma.finding.count({ where: { projectId: f.project.id } }),
    ).toBe(1);
  });
  it('keeps unaffected approvals and scores when a loan system changes its disclosure', async () => {
    const f = await fixture();
    const projectId = f.project.id;
    const owner = f.owner.id;
    const company = f.company.id;
    const reviewer = f.reviewer.id;
    const evidence = new ObligationEvidenceService(prisma as never, projects);
    const answers = {
      is_ai_system: true,
      used_in_eu: true,
      company_role: 'provider',
      intended_use: 'Assess loan applications',
      affected_persons: 'Applicants',
      transparency_triggers: ['chatbot_interaction'],
    };
    const draft = await prisma.assessment.create({
      data: {
        projectId,
        packVersionId: f.pack.id,
        createdById: owner,
        answers,
      },
    });
    const first = await assessments.classify(
      draft.id,
      owner,
      company,
      projectId,
    );
    const rows = await assessments.listObligations(projectId, owner, company);
    expect(rows).toHaveLength(2);
    const provider = rows.find(
      (row) => row.obligation.key === 'provider-governance',
    )!;
    const notice = rows.find(
      (row) => row.obligation.key === 'transparency-notice',
    )!;
    expect(notice.answers).toEqual([
      expect.objectContaining({
        key: 'transparency_triggers',
        answer: 'chatbot interaction',
      }),
    ]);
    for (const row of [provider, notice]) {
      await evidence.link(projectId, row.id, owner, company, {
        artifactId: f.artifact.id,
      });
      await assessments.updateObligation(projectId, row.id, owner, company, {
        ownerId: owner,
        approvalState: 'READY_FOR_REVIEW',
        status: 'UNDER_REVIEW',
      });
      await assessments.updateObligation(projectId, row.id, reviewer, company, {
        approvalState: 'APPROVED',
        status: 'COMPLETE',
      });
    }
    await assessments.updateScoring(draft.id, owner, company, {
      rows: rows.map((row) => ({
        obligationId: row.id,
        state: 'SATISFIED',
        score: 90,
        rationale: 'Checked',
      })),
    });
    await assessments.updateAnswers(draft.id, owner, company, {
      ...answers,
      transparency_triggers: ['synthetic_content'],
    });
    const saved = await assessments.getLatestProjectClassification(
      projectId,
      owner,
      company,
    );
    expect(saved).toMatchObject({
      id: first.id,
      draft: {
        id: draft.id,
        answers: { transparency_triggers: ['synthetic_content'] },
      },
    });
    await expect(
      assessments.reviewClassification(projectId, first.id, reviewer, company, {
        status: 'REVIEWED',
      }),
    ).rejects.toThrow('Finish the draft');

    const updated = await assessments.classify(draft.id, owner, company);
    expect(updated.resultSnapshot).toMatchObject({
      requirementChanges: {
        previousClassificationId: first.id,
        requirements: expect.arrayContaining([
          expect.objectContaining({
            catalogueId: provider.obligation.catalogueId,
            kind: 'UNCHANGED',
            previouslyApproved: true,
            answers: [],
          }),
          expect.objectContaining({
            catalogueId: notice.obligation.catalogueId,
            kind: 'CHANGED',
            previouslyApproved: true,
            answers: [
              expect.objectContaining({
                key: 'transparency_triggers',
                previousAnswer: 'chatbot interaction',
                answer: 'synthetic content',
              }),
            ],
          }),
        ]),
      },
    });
    expect(
      await assessments.listObligations(projectId, owner, company),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: provider.id,
          ownerId: owner,
          approvalState: 'APPROVED',
          status: 'COMPLETE',
        }),
        expect.objectContaining({
          id: notice.id,
          ownerId: owner,
          approvalState: 'READY_FOR_REVIEW',
          status: 'UNDER_REVIEW',
          change: expect.objectContaining({
            kind: 'CHANGED',
            previouslyApproved: true,
          }),
        }),
      ]),
    );
    expect(
      (await assessments.getWorkspace(projectId, owner, company))
        ?.requirementRows,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          obligationId: provider.id,
          score: 90,
          rationale: 'Checked',
        }),
        expect.objectContaining({
          obligationId: notice.id,
          score: null,
          rationale: null,
        }),
      ]),
    );
    expect(
      await evidence.list(projectId, notice.id, reviewer, company),
    ).toMatchObject([
      { artifact: { id: f.artifact.id, reviewedById: reviewer } },
    ]);
    await expect(
      assessments.updateObligation(projectId, notice.id, owner, company, {
        status: 'COMPLETE',
        approvalState: 'APPROVED',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      assessments.updateObligation(projectId, notice.id, reviewer, company, {
        status: 'COMPLETE',
        approvalState: 'APPROVED',
        expectedClassificationId: first.id,
      }),
    ).rejects.toThrow('This assessment changed');
    await assessments.updateObligation(
      projectId,
      notice.id,
      reviewer,
      company,
      {
        expectedClassificationId: updated.id,
        status: 'COMPLETE',
        approvalState: 'APPROVED',
      },
    );
    await assessments.updateAnswers(draft.id, owner, company, {
      ...answers,
      transparency_triggers: [],
    });
    const removed = await assessments.classify(draft.id, owner, company);
    expect(removed.resultSnapshot).toMatchObject({
      requirementChanges: {
        requirements: expect.arrayContaining([
          expect.objectContaining({
            catalogueId: notice.obligation.catalogueId,
            kind: 'REMOVED',
            previouslyApproved: true,
          }),
        ]),
      },
    });
    expect(
      await assessments.listObligations(projectId, owner, company),
    ).toMatchObject([{ id: provider.id }]);
    await expect(
      evidence.link(projectId, notice.id, owner, company, {
        documentId: f.document.id,
      }),
    ).rejects.toThrow('previous assessment');
    await assessments.updateAnswers(draft.id, owner, company, answers);
    const restored = await assessments.classify(draft.id, owner, company);
    expect(restored.resultSnapshot).toMatchObject({
      requirementChanges: {
        requirements: expect.arrayContaining([
          expect.objectContaining({
            catalogueId: notice.obligation.catalogueId,
            kind: 'ADDED',
          }),
        ]),
      },
    });
    expect(
      await assessments.listObligations(projectId, owner, company),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: notice.id,
          approvalState: 'READY_FOR_REVIEW',
        }),
      ]),
    );
    expect(
      (
        await prisma.classificationResult.findUniqueOrThrow({
          where: { id: first.id },
        })
      ).inputFacts,
    ).toEqual(answers);
  });

  it('prepares an upload section once and preserves content saved in another tab', async () => {
    const f = await fixture();
    const sections = new SectionsService(
      prisma as never,
      projects,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const ensure = () =>
      sections.save(f.project.id, f.owner.id, f.company.id, {
        name: 'system_overview',
        content: {},
        createIfMissing: true,
      });
    const [first, second] = await Promise.all([ensure(), ensure()]);
    expect(second.id).toBe(first.id);
    await prisma.section.update({
      where: { id: first.id },
      data: { content: { purpose: 'Loan applications' } },
    });
    await expect(ensure()).resolves.toMatchObject({
      id: first.id,
      content: { purpose: 'Loan applications' },
    });
    await expect(
      sections.save(f.project.id, f.member.id, f.company.id, {
        name: 'system_overview',
        content: {},
        createIfMissing: true,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('scopes assessment answers and evidence mutations to the project and its assigned team', async () => {
    const f = await fixture();
    const evidence = new ObligationEvidenceService(prisma as never, projects);
    await expect(
      assessments.listAnswers(
        f.assessment.id,
        f.owner.id,
        f.company.id,
        f.otherProject.id,
      ),
    ).rejects.toThrow('Assessment not found');
    await expect(
      evidence.link(f.project.id, f.obligation.id, f.member.id, f.company.id, {
        documentId: f.document.id,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      evidence.unlink(
        f.project.id,
        f.obligation.id,
        f.evidence.id,
        f.member.id,
        f.company.id,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      evidence.list(
        f.project.id,
        f.obligation.id,
        f.outsider.id,
        f.otherCompany.id,
      ),
    ).rejects.toThrow();
    await expect(
      evidence.list(f.project.id, f.obligation.id, f.member.id, f.company.id),
    ).resolves.toMatchObject([{ id: f.evidence.id }]);
  });

  it('does not republish published packs or mutate their regulatory definitions during classification', async () => {
    const f = await fixture();
    await expect(
      new PackLifecycleService(prisma as never).publish(f.pack.id, {
        userId: f.owner.id,
        role: 'ADMIN',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    const before = await prisma.obligation.findMany({
      where: { packVersionId: f.pack.id },
    });
    const draft = await prisma.assessment.create({
      data: {
        projectId: f.project.id,
        packVersionId: f.pack.id,
        createdById: f.owner.id,
        answers: f.assessment.answers ?? {},
      },
    });
    await assessments.classify(draft.id, f.owner.id, f.company.id);
    expect(
      await prisma.obligation.findUnique({ where: { id: before[0].id } }),
    ).toEqual(before[0]);
    expect(
      (
        await prisma.classificationResult.findUniqueOrThrow({
          where: { id: f.classification.id },
        })
      ).resultSnapshot,
    ).toEqual({
      obligations: [{ title: 'Evidence requirement' }],
      original: true,
    });
  });
});
