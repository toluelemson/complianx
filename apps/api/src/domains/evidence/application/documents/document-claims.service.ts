import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentRequirementTrace,
  DocumentTraceability,
} from '@complianx/contracts/ai-systems';
import type { DocumentClaimDecision, Prisma } from '@prisma/client';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import { AuditService } from '../../../audit/application/audit.service';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { evidenceKey } from '../../../../platform/ai/document-output';
import { compareDocumentVersions } from './document-version-comparison';
import { validGroundingEvidence } from '../extraction/grounding-evidence-policy';

function storedSections(value: Prisma.JsonValue): DocumentDraftSection[] {
  return Array.isArray(value)
    ? (value as unknown as DocumentDraftSection[])
    : [];
}

function storedPassages(value: Prisma.JsonValue): DocumentEvidencePassage[] {
  return Array.isArray(value)
    ? (value as unknown as DocumentEvidencePassage[])
    : [];
}

async function currentEvidenceKeys(
  tx: Prisma.TransactionClient,
  projectId: string,
  passages: DocumentEvidencePassage[],
) {
  const artifacts = await tx.sectionArtifact.findMany({
    where: {
      projectId,
      id: { in: [...new Set(passages.map(({ artifactId }) => artifactId))] },
    },
    select: {
      id: true,
      projectId: true,
      version: true,
      checksum: true,
      citationKey: true,
      status: true,
      reviewedAt: true,
      reviewedById: true,
      expiresAt: true,
      validFrom: true,
    },
  });
  const now = new Date();
  const valid = new Map(
    artifacts
      .filter((artifact) => validGroundingEvidence(artifact, projectId, now))
      .map((artifact) => [artifact.id, artifact]),
  );
  return new Set(
    passages
      .filter((passage) => {
        const artifact = valid.get(passage.artifactId);
        return (
          artifact?.version === passage.version &&
          artifact.checksum === passage.checksum &&
          artifact.citationKey === passage.citationKey
        );
      })
      .map(evidenceKey),
  );
}

export async function assertMaterialClaimsReviewed(
  tx: Prisma.TransactionClient,
  documentId: string,
  projectId: string,
) {
  const content = await tx.documentContent.findUnique({
    where: { documentId },
    select: { sections: true, evidence: true },
  });
  if (!content) return;
  const claims = storedSections(content.sections)
    .flatMap(({ claims }) => claims)
    .filter(({ claimType }) => claimType !== 'RECOMMENDATION');
  if (!claims.length) return;
  const reviewed = await tx.documentClaimReview.findMany({
    where: { documentId, claimId: { in: claims.map(({ id }) => id) } },
    select: { claimId: true, decision: true },
  });
  if (reviewed.length !== claims.length) {
    throw new ConflictException({
      code: 'CLAIMS_REVIEW_REQUIRED',
      message:
        'Record a decision for each material claim before approving the document.',
    });
  }
  const supported = new Set(
    reviewed
      .filter(({ decision }) => decision !== 'UNSUPPORTED')
      .map(({ claimId }) => claimId),
  );
  if (supported.size) {
    const keys = await currentEvidenceKeys(
      tx,
      projectId,
      storedPassages(content.evidence),
    );
    if (
      claims.some(
        (claim) =>
          supported.has(claim.id) &&
          !claim.evidenceReferences.some((reference) =>
            keys.has(evidenceKey(reference)),
          ),
      )
    ) {
      throw new ConflictException({
        code: 'CLAIM_EVIDENCE_STALE',
        message:
          'Review claim decisions affected by expired or rejected evidence.',
      });
    }
  }
}

@Injectable()
export class DocumentClaimsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
  ) {}

  async traceability(
    documentId: string,
    userId: string,
    companyId: string,
  ): Promise<DocumentTraceability> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { projectId: true, sourceSnapshotId: true },
    });
    if (!document) throw new NotFoundException('Document not found');
    await this.projects.assertAccess(document.projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
    const [content, decisions] = await Promise.all([
      this.prisma.documentContent.findUnique({ where: { documentId } }),
      this.prisma.documentClaimReview.findMany({
        where: { documentId },
        orderBy: { claimId: 'asc' },
      }),
    ]);
    const sections = content ? storedSections(content.sections) : [];
    const ids = new Set(
      sections.flatMap(({ sourceSnapshotId }) =>
        sourceSnapshotId ? [sourceSnapshotId] : [],
      ),
    );
    if (document.sourceSnapshotId) ids.add(document.sourceSnapshotId);
    const sources = await this.prisma.documentSourceSnapshot.findMany({
      where: { id: { in: [...ids] }, projectId: document.projectId },
      select: { id: true, content: true },
    });
    return {
      requirements: sources.flatMap(({ id, content }) => {
        const requirements =
          content && typeof content === 'object' && !Array.isArray(content)
            ? content.traceability
            : [];
        return Array.isArray(requirements)
          ? (requirements as unknown as DocumentRequirementTrace[]).map(
              (record) => ({ ...record, sourceSnapshotId: id }),
            )
          : [];
      }),
      sections,
      evidence: content ? storedPassages(content.evidence) : [],
      decisions: decisions.map(
        ({ documentId: _documentId, reviewedAt, ...decision }) => ({
          ...decision,
          reviewedAt: reviewedAt.toISOString(),
        }),
      ),
    };
  }

  async compare(
    documentId: string,
    baseId: string,
    userId: string,
    companyId: string,
  ) {
    const projectDocument = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { projectId: true, type: true },
    });
    if (!projectDocument) throw new NotFoundException('Document not found');
    await this.projects.assertAccess(
      projectDocument.projectId,
      userId,
      companyId,
      {
        allowOwner: true,
        allowReviewer: true,
        allowApprover: true,
        allowCompanyMember: true,
      },
    );
    const versions = await this.prisma.document.findMany({
      where: { ...projectDocument, id: { in: [documentId, baseId] } },
      select: {
        id: true,
        version: true,
        sourceSnapshotId: true,
        sourceSnapshot: { select: { content: true, projectId: true } },
        content: { select: { sections: true } },
      },
    });
    const current = versions.find(({ id }) => id === documentId);
    const base = versions.find(({ id }) => id === baseId);
    if (!current || !base)
      throw new NotFoundException('Document version not found');
    const version = (record: typeof current) => ({
      version: record.version,
      sourceId: record.sourceSnapshotId,
      source:
        record.sourceSnapshot?.projectId === projectDocument.projectId
          ? record.sourceSnapshot.content
          : null,
      sections: record.content ? storedSections(record.content.sections) : [],
    });
    return compareDocumentVersions(version(base), version(current));
  }

  async review(
    documentId: string,
    claimId: string,
    userId: string,
    companyId: string,
    decision: DocumentClaimDecision,
    note: string,
  ) {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { projectId: true },
    });
    if (!document) throw new NotFoundException('Document not found');
    const access = await this.projects.assertAccess(
      document.projectId,
      userId,
      companyId,
      {
        allowOwner: false,
        allowReviewer: true,
        allowApprover: true,
        allowAdministrator: true,
      },
    );
    if (
      !['REVIEWER', 'APPROVER'].includes(access.accessRole) &&
      access.membershipRole !== 'ADMIN'
    ) {
      throw new ForbiddenException(
        'Only a document reviewer or approver may decide claim support',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${document.projectId} FOR UPDATE`;
      const version = await tx.document.findUnique({
        where: { id: documentId },
        include: { content: true },
      });
      if (!version) throw new NotFoundException('Document not found');
      if (
        version.lifecycleStatus !== 'CURRENT' ||
        !['DRAFT', 'IN_REVIEW'].includes(version.approvalState)
      ) {
        throw new ConflictException(
          'Claim decisions apply to versions awaiting review',
        );
      }
      const content = version.content;
      const claim =
        content &&
        storedSections(content.sections)
          .flatMap(({ claims }) => claims)
          .find((entry) => entry.id === claimId);
      if (!claim || !content) throw new NotFoundException('Claim not found');
      if (decision !== 'UNSUPPORTED') {
        const keys = new Set(claim.evidenceReferences.map(evidenceKey));
        const cited = storedPassages(content.evidence).filter((passage) =>
          keys.has(evidenceKey(passage)),
        );
        const current = await currentEvidenceKeys(
          tx,
          document.projectId,
          cited,
        );
        if (!current.size)
          throw new ConflictException(
            'Link current approved evidence before confirming claim support',
          );
      }
      const key = { documentId, claimId };
      const reviewedAt = new Date();
      const data = {
        decision,
        note: note.trim(),
        reviewerId: userId,
        reviewedAt,
      };
      const previous = await tx.documentClaimReview.findUnique({
        where: { documentId_claimId: key },
      });
      const result = await tx.documentClaimReview.upsert({
        where: { documentId_claimId: key },
        create: { ...key, ...data },
        update: data,
      });
      await this.audit.record(
        {
          companyId,
          projectId: document.projectId,
          actorId: userId,
          entityType: 'Document',
          entityId: documentId,
          action: 'DOCUMENT_CLAIM_REVIEWED',
          beforeSnapshot: previous
            ? { claimId, decision: previous.decision }
            : undefined,
          afterSnapshot: { claimId, decision },
        },
        tx,
      );
      return result;
    });
  }
}
