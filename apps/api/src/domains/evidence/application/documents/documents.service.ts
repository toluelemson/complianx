import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import type { DocumentItem } from '@complianx/contracts/ai-systems';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import * as archiver from 'archiver';
import { PassThrough } from 'stream';
import { assertMaterialClaimsReviewed } from './document-claims.service';
import { AuditService } from '../../../audit/application/audit.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../../../platform/files/file-storage.port';

@Injectable()
export class DocumentsService {
  private readonly storageBucket = 'documents';

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
  ) {}

  async list(
    projectId: string,
    userId: string,
    companyId: string,
  ): Promise<DocumentItem[]> {
    await this.projectsService.assertAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
    return this.prisma.document
      .findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
      })
      .then((documents) =>
        documents.map((document) => ({
          id: document.id,
          type: document.type,
          url: document.url,
          version: document.version,
          frameworkKey: document.frameworkKey,
          regulatoryContentVersion: document.regulatoryContentVersion,
          approvalState: document.approvalState,
          lifecycleStatus: document.lifecycleStatus,
          provenanceStatus: document.provenanceStatus,
          templateVersion: document.templateVersion,
          operationId: document.operationId,
          sourceSnapshotId: document.sourceSnapshotId,
          contentChecksum: document.contentChecksum,
          fileChecksum: document.fileChecksum,
          modelId: document.modelId,
          promptVersion: document.promptVersion,
          regeneratedFromId: document.regeneratedFromId,
          approvedById: document.approvedById,
          approvedAt: document.approvedAt?.toISOString() ?? null,
          createdAt: document.createdAt.toISOString(),
        })),
      );
  }

  approve(id: string, userId: string, companyId: string) {
    return this.transition(id, userId, companyId, 'APPROVED');
  }

  submitReview(id: string, userId: string, companyId: string) {
    return this.transition(id, userId, companyId, 'IN_REVIEW');
  }

  reject(id: string, userId: string, companyId: string) {
    return this.transition(id, userId, companyId, 'REJECTED');
  }

  archive(id: string, userId: string, companyId: string) {
    return this.transition(id, userId, companyId, 'ARCHIVED');
  }

  private async transition(
    id: string,
    userId: string,
    companyId: string,
    action: 'APPROVED' | 'IN_REVIEW' | 'REJECTED' | 'ARCHIVED',
  ) {
    const document = await this.prisma.document.findUnique({ where: { id } });
    if (!document) throw new NotFoundException('Document not found');
    if (action === 'IN_REVIEW' || action === 'ARCHIVED') {
      await this.projectsService.assertOwnership(
        document.projectId,
        userId,
        companyId,
      );
    } else {
      const access = await this.projectsService.assertAccess(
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
          'Only an assigned reviewer or approver may decide document reviews',
        );
      }
    }

    if (action === 'APPROVED' && document.lifecycleStatus === 'CURRENT') {
      this.requireStoredFile(document.url);
      if (document.fileChecksum) {
        const hash = createHash('sha256');
        for await (const chunk of this.storage.createReadStream(
          this.storageBucket,
          document.url,
        )) {
          hash.update(chunk as Buffer);
        }
        if (hash.digest('hex') !== document.fileChecksum) {
          throw new ConflictException(
            'Stored document checksum does not match this version',
          );
        }
      }
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${document.projectId} FOR UPDATE`;
      const current = await tx.document.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Document not found');

      let data: Prisma.DocumentUpdateInput;
      if (action === 'ARCHIVED') {
        if (current.lifecycleStatus === 'ARCHIVED') return current;
        if (current.lifecycleStatus !== 'SUPERSEDED') {
          throw new ConflictException(
            'Only superseded versions can be archived',
          );
        }
        data = { lifecycleStatus: 'ARCHIVED' };
      } else {
        if (current.lifecycleStatus !== 'CURRENT') {
          throw new ConflictException('Only current versions can be reviewed');
        }
        if (current.approvalState === action) return current;
        const canTransition =
          (current.approvalState === 'DRAFT' &&
            ['IN_REVIEW', 'APPROVED'].includes(action)) ||
          (current.approvalState === 'IN_REVIEW' &&
            ['APPROVED', 'REJECTED'].includes(action));
        if (!canTransition) {
          throw new ConflictException(
            'This document version cannot transition to the requested review state',
          );
        }
        if (action === 'APPROVED')
          await assertMaterialClaimsReviewed(tx, id, document.projectId);
        data = {
          approvalState: action,
          ...(action === 'APPROVED'
            ? { approvedById: userId, approvedAt: new Date() }
            : {}),
        };
      }

      const updated = await tx.document.update({ where: { id }, data });
      await this.audit.record(
        {
          companyId,
          projectId: current.projectId,
          actorId: userId,
          entityType: 'Document',
          entityId: id,
          action,
          beforeSnapshot: {
            approvalState: current.approvalState,
            lifecycleStatus: current.lifecycleStatus,
          },
          afterSnapshot: {
            approvalState: updated.approvalState,
            lifecycleStatus: updated.lifecycleStatus,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async getDocumentForDownload(id: string, userId: string, companyId: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
    });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    await this.projectsService.assertAccess(doc.projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
    this.requireStoredFile(doc.url);
    return new StreamableFile(
      this.storage.createReadStream(this.storageBucket, doc.url),
      {
        disposition: `attachment; filename="${doc.type.replace(/[^A-Za-z0-9_-]/g, '_')}-v${doc.version}.pdf"`,
        type: 'application/pdf',
      },
    );
  }

  async zipDocuments(projectId: string, userId: string, companyId: string) {
    await this.projectsService.assertAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
    });
    const docs = await this.prisma.document.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        statusEvents: {
          include: { actor: { select: { id: true, email: true } } },
          orderBy: { createdAt: 'asc' },
        },
        obligations: {
          include: {
            obligation: {
              select: { key: true, title: true, legalReference: true },
            },
            evidence: {
              select: { artifactId: true, documentId: true, linkType: true },
            },
          },
        },
        sections: {
          select: {
            id: true,
            name: true,
            updatedAt: true,
            comments: {
              select: {
                id: true,
                body: true,
                createdAt: true,
                resolvedAt: true,
                linkedEntityType: true,
                linkedEntityId: true,
                mentions: true,
                author: { select: { id: true, email: true } },
                resolvedBy: { select: { id: true, email: true } },
              },
            },
            artifacts: {
              select: {
                id: true,
                originalName: true,
                source: true,
                expiresAt: true,
                externalUrl: true,
                provenanceNote: true,
                version: true,
                checksum: true,
                citationKey: true,
                status: true,
              },
            },
          },
        },
        assessments: {
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            answers: true,
            updatedAt: true,
            classifications: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: {
                category: true,
                reviewStatus: true,
                confidence: true,
                missingInformation: true,
                regulatoryContentVersion: true,
                ruleSetVersion: true,
              },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    for (const doc of docs) this.requireStoredFile(doc.url);
    const archiveStream = archiver('zip', { zlib: { level: 9 } });
    const passThrough = new PassThrough();
    archiveStream.pipe(passThrough);

    archiveStream.append(
      JSON.stringify(
        {
          schemaVersion: '1.0',
          generatedAt: new Date().toISOString(),
          project: {
            id: project.id,
            name: project.name,
            workflowStatus: project.workflowStatus,
            dueDate: project.dueDate,
          },
          documents: docs.map((doc) => ({
            id: doc.id,
            type: doc.type,
            version: doc.version,
            approvalState: doc.approvalState,
            lifecycleStatus: doc.lifecycleStatus,
            provenanceStatus: doc.provenanceStatus,
            createdAt: doc.createdAt,
          })),
          requirements: project.obligations.map((item) => ({
            id: item.id,
            key: item.obligation.key,
            title: item.obligation.title,
            legalReference: item.obligation.legalReference,
            status: item.status,
            priority: item.priority,
            approvalState: item.approvalState,
            dueAt: item.dueAt,
            evidence: item.evidence,
          })),
          assessment: project.assessments[0]
            ? {
                id: project.assessments[0].id,
                status: project.assessments[0].status,
                answers: project.assessments[0].answers,
                updatedAt: project.assessments[0].updatedAt,
                classification:
                  project.assessments[0].classifications[0] ?? null,
              }
            : null,
          evidence: project.sections.flatMap((section) =>
            section.artifacts.map((artifact) => ({
              ...artifact,
              sectionId: section.id,
              sectionName: section.name,
            })),
          ),
          sections: project.sections.map((section) => ({
            id: section.id,
            name: section.name,
            updatedAt: section.updatedAt,
            comments: section.comments,
          })),
          auditTrail: project.statusEvents,
        },
        null,
        2,
      ),
      { name: 'manifest.json' },
    );

    for (const doc of docs) {
      archiveStream.file(this.storage.resolve(this.storageBucket, doc.url), {
        name: `${doc.type.replace(/[^A-Za-z0-9_-]/g, '_')}-${doc.id}.pdf`,
      });
    }

    archiveStream.on('error', (error) => passThrough.destroy(error));
    archiveStream.on('warning', (error) => passThrough.destroy(error));
    void archiveStream
      .finalize()
      .catch((error: Error) => passThrough.destroy(error));
    return new StreamableFile(passThrough, {
      disposition: `attachment; filename="project-${projectId}-documents.zip"`,
      type: 'application/zip',
    });
  }

  private requireStoredFile(fileName: string) {
    if (
      !fileName ||
      basename(fileName) !== fileName ||
      !this.storage.exists(this.storageBucket, fileName)
    ) {
      throw new NotFoundException('File missing from storage');
    }
  }
}
