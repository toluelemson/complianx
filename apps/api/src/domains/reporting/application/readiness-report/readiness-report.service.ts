import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { createHash, randomUUID } from 'node:crypto';
import archiver from 'archiver';
import { basename } from 'node:path';
import { promises as fs } from 'node:fs';
import {
  archiveDocumentInclude,
  citedEvidence,
  documentVersionManifest,
  storedDocumentFiles,
} from '../../../evidence/application/documents/document-archive';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import {
  assessmentReassessmentReasons,
  hasVerifiedSupportingEvidence,
  materialAssessmentAuditFilter,
} from '../../../ai-systems/application/projects/workflow-freshness';
import { PdfService } from '../../../../platform/pdf/pdf.service';
import { ReadinessService } from '../readiness/readiness.service';
import { ReportCompositionService } from '../report-generation/report-composition.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../../../platform/files/file-storage.port';
import { AuditService } from '../../../audit/application/audit.service';
import {
  canonicalizeManifest,
  LEGACY_MANIFEST_CANONICALIZATION,
  MANIFEST_CANONICALIZATION,
  MANIFEST_HASH_ALGORITHM,
  manifestCanonicalization,
} from './compliance-package-manifest';

@Injectable()
export class ReadinessReportService {
  private readonly storageBucket = 'documents';

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly readiness: ReadinessService,
    private readonly composition: ReportCompositionService,
    private readonly pdf: PdfService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
  ) {}

  async create(projectId: string, userId: string, companyId: string) {
    await this.projects.assertAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowAdministrator: true,
    });
    const snapshot = await this.buildSnapshot(projectId);
    const markdown = this.renderMarkdown(snapshot);
    const html = this.composition.renderHtml(
      'EU AI Act Readiness Report',
      markdown,
    );
    const fileName = `${projectId}-readiness-${Date.now()}.pdf`;
    await this.storage.ensure(this.storageBucket);
    await this.pdf.htmlToPdf(
      html,
      this.storage.resolve(this.storageBucket, fileName),
    );
    const report = await this.prisma
      .$transaction(async (tx) => {
        const report = await tx.readinessReport.create({
          data: {
            projectId,
            generatedById: userId,
            packVersionId: snapshot.packVersionId,
            score: snapshot.readiness.score,
            readinessStatus: snapshot.readiness.status,
            snapshot: JSON.parse(
              JSON.stringify(snapshot),
            ) as Prisma.InputJsonValue,
            fileUrl: fileName,
          },
        });
        await this.audit.record(
          {
            companyId,
            projectId,
            actorId: userId,
            entityType: 'ReadinessReport',
            entityId: report.id,
            action: 'GENERATED',
            afterSnapshot: {
              score: report.score,
              readinessStatus: report.readinessStatus,
            },
          },
          tx,
        );
        return report;
      })
      .catch(async (error: unknown) => {
        await this.storage.remove(this.storageBucket, fileName);
        throw error;
      });
    return {
      id: report.id,
      projectId,
      score: report.score,
      readinessStatus: report.readinessStatus,
      fileUrl: report.fileUrl,
      createdAt: report.createdAt,
      snapshot,
    };
  }

  async list(projectId: string, userId: string, companyId: string) {
    await this.authorize(projectId, userId, companyId);
    return this.prisma.readinessReport.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        projectId: true,
        score: true,
        readinessStatus: true,
        fileUrl: true,
        createdAt: true,
      },
    });
  }

  async getPackageReadiness(
    projectId: string,
    userId: string,
    companyId: string,
  ) {
    await this.authorize(projectId, userId, companyId);
    const { gaps, project, currentObligations } = await this.packageContext(
      this.prisma,
      projectId,
      companyId,
    );
    const files = this.packageFiles(
      projectId,
      project.documents,
      currentObligations,
    );
    for (const file of files) {
      if (!this.storage.exists(file.bucket, file.name))
        gaps.push(`Missing file: ${file.path}`);
    }
    return {
      ready: !gaps.length,
      gaps,
      requirements: currentObligations.map((item) => ({
        id: item.id,
        title: item.obligation.catalogue.text,
      })),
    };
  }

  private async packageContext(
    tx: Prisma.TransactionClient,
    projectId: string,
    companyId: string,
  ) {
    const project = await tx.project.findFirst({
      where: { id: projectId, companyId },
      include: {
        company: { select: { id: true, name: true } },
        documents: {
          include: archiveDocumentInclude,
          orderBy: [{ type: 'asc' }, { version: 'asc' }],
        },
        systemAssets: true,
        lifecycleEvents: {
          include: {
            createdBy: { select: { id: true, email: true } },
          },
          orderBy: { happenedAt: 'asc' },
        },
        complianceStakeholders: {
          include: {
            createdBy: { select: { id: true, email: true } },
          },
          orderBy: [{ role: 'asc' }, { name: 'asc' }],
        },
        documentationItems: {
          include: {
            systemAsset: { select: { id: true, name: true } },
          },
        },
        statusEvents: { orderBy: { createdAt: 'asc' } },
        auditEvents: {
          where: { companyId, OR: materialAssessmentAuditFilter },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
        assessments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            packVersion: true,
            requirementRows: true,
            changeLog: { orderBy: { createdAt: 'asc' } },
            classifications: {
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
        obligations: {
          include: {
            obligation: { include: { catalogue: true } },
            evidence: { include: { artifact: true, document: true } },
            actions: true,
            assetLinks: true,
            technicalMeasures: true,
            documentationItems: true,
          },
        },
        findings: { include: { actions: true } },
      },
    });
    if (!project) throw new NotFoundException('AI System not found');
    const assessment = project.assessments[0];
    const classification = assessment?.classifications[0];
    const currentObligations = project.obligations.filter(
      (item) =>
        !item.classificationResultId ||
        item.classificationResultId === classification?.id,
    );
    const gaps: string[] = [];
    if (!assessment || assessment.status !== 'FINALIZED')
      gaps.push('Assessment traceability has not been finalized');
    gaps.push(
      ...assessmentReassessmentReasons(
        assessment,
        project.auditEvents[0]?.createdAt,
      ),
    );
    if (!classification || classification.reviewStatus === 'PENDING')
      gaps.push('Classification requires human review');
    else if (!classification.reviewerId || !classification.reviewedAt)
      gaps.push('Classification has no recorded human reviewer');
    if (project.workflowStatus !== 'APPROVED')
      gaps.push('Project approval is outstanding');
    else if (
      !project.statusEvents.some(
        (event) =>
          event.status === 'APPROVED' &&
          Boolean(event.actorId) &&
          Boolean(event.signature?.trim()),
      )
    )
      gaps.push('Project has no signed human approval');
    if (
      project.findings.some(
        (finding) => !['RESOLVED', 'ACCEPTED_RISK'].includes(finding.status),
      )
    )
      gaps.push('Unresolved findings');
    const result = classification?.resultSnapshot;
    const expectedObligations =
      result && typeof result === 'object' && !Array.isArray(result)
        ? result.obligations
        : undefined;
    if (
      !Array.isArray(expectedObligations) ||
      currentObligations.filter(
        (item) => item.classificationResultId === classification?.id,
      ).length < expectedObligations.length
    )
      gaps.push('Classification applicability has not been fully materialized');
    if (
      Array.isArray(classification?.missingInformation) &&
      classification.missingInformation.length
    )
      gaps.push('Classification information is missing');
    const currentDocuments = project.documents.filter(
      (document) => document.lifecycleStatus === 'CURRENT',
    );
    const documentApprovalEvents = await tx.auditEvent.findMany({
      where: {
        projectId,
        companyId,
        entityType: 'Document',
        entityId: { in: currentDocuments.map((item) => item.id) },
        action: 'APPROVED',
        actorId: { not: null },
      },
      select: { entityId: true },
    });
    const humanApprovedDocuments = new Set(
      documentApprovalEvents.map((event) => event.entityId),
    );
    if (
      !currentDocuments.length ||
      currentDocuments.some(
        (document) =>
          document.approvalState !== 'APPROVED' ||
          !humanApprovedDocuments.has(document.id),
      )
    )
      gaps.push('Current documents require recorded human approval');
    const now = new Date();
    const obligationApprovalEvents = await tx.auditEvent.findMany({
      where: {
        projectId,
        companyId,
        entityType: 'AiSystemObligation',
        entityId: { in: currentObligations.map((item) => item.id) },
        action: 'UPDATED',
      },
      select: {
        entityId: true,
        actorId: true,
        afterSnapshot: true,
      },
    });
    const humanApprovedObligations = new Set(
      obligationApprovalEvents
        .filter((event) => {
          const snapshot = event.afterSnapshot as Record<
            string,
            unknown
          > | null;
          return (
            Boolean(event.actorId) && snapshot?.approvalState === 'APPROVED'
          );
        })
        .map((event) => event.entityId),
    );
    for (const obligation of currentObligations) {
      if (
        obligation.approvalState !== 'APPROVED' ||
        !['COMPLETE', 'NOT_APPLICABLE'].includes(obligation.status)
      )
        gaps.push(`Obligation ${obligation.id} is not approved and complete`);
      else if (!humanApprovedObligations.has(obligation.id))
        gaps.push(`Obligation ${obligation.id} has no recorded human approval`);
      if (
        obligation.status !== 'NOT_APPLICABLE' &&
        !obligation.evidence.some((link) =>
          hasVerifiedSupportingEvidence(link, projectId, now),
        )
      )
        gaps.push(
          `Obligation ${obligation.id} lacks valid supporting evidence`,
        );
      if (
        obligation.actions.some(
          (action) =>
            !['DONE', 'COMPLETED', 'CANCELLED'].includes(action.status),
        )
      )
        gaps.push(`Obligation ${obligation.id} has unfinished actions`);
    }

    return { project, assessment, classification, currentObligations, gaps };
  }

  private packageFiles(
    projectId: string,
    documents: import('../../../evidence/application/documents/document-archive').ArchiveDocument[],
    obligations: Array<{
      evidence: Array<{
        artifact: {
          id: string;
          projectId: string;
          storedName: string;
          originalName: string;
        } | null;
      }>;
    }>,
  ) {
    const files = documents.flatMap((document) =>
      storedDocumentFiles(document).map((file) => ({
        bucket: 'documents',
        name: file.storageKey,
        path: `documents/${document.id}.${file.format}`,
      })),
    );
    const captured = new Set<string>();
    for (const obligation of obligations) {
      for (const { artifact } of obligation.evidence) {
        if (
          !artifact ||
          artifact.projectId !== projectId ||
          captured.has(artifact.id)
        )
          continue;
        captured.add(artifact.id);
        files.push({
          bucket: 'artifacts',
          name: artifact.storedName,
          path: `evidence/${artifact.id}-${basename(artifact.originalName)}`,
        });
      }
    }
    for (const { name } of files) {
      if (basename(name) !== name)
        throw new BadRequestException('Invalid stored file reference');
    }
    return files;
  }

  async createPackage(projectId: string, userId: string, companyId: string) {
    await this.projects.assertAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowAdministrator: true,
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      const archiveFile = `${randomUUID()}.zip`;
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} AND "companyId" = ${companyId} FOR UPDATE`;

            const {
              project,
              assessment,
              classification,
              currentObligations,
              gaps,
            } = await this.packageContext(tx, projectId, companyId);
            const files: Array<{ path: string; sha256: string; size: number }> =
              [];
            const contents: Array<{ path: string; bytes: Buffer }> = [];
            let totalBytes = 0;
            const capture = async (
              bucket: string,
              fileName: string,
              path: string,
              expectedChecksum?: string | null,
              expectedSize?: number | null,
            ) => {
              if (basename(fileName) !== fileName)
                throw new BadRequestException('Invalid stored file reference');
              if (!this.storage.exists(bucket, fileName)) {
                gaps.push(`Missing file: ${path}`);
                return;
              }
              const chunks: Buffer[] = [];
              for await (const value of this.storage.createReadStream(
                bucket,
                fileName,
              )) {
                const bytes = Buffer.from(value);
                totalBytes += bytes.length;
                if (totalBytes > 100 * 1024 * 1024)
                  throw new BadRequestException(
                    'Package exceeds the 100 MiB export limit',
                  );
                chunks.push(bytes);
              }
              const bytes = Buffer.concat(chunks);
              const sha256 = createHash('sha256').update(bytes).digest('hex');
              if (
                (expectedChecksum && sha256 !== expectedChecksum) ||
                (expectedSize !== undefined &&
                  expectedSize !== null &&
                  expectedSize !== bytes.length)
              ) {
                gaps.push(`Stored file failed integrity validation: ${path}`);
                return;
              }
              const stored = { path, sha256, size: bytes.length };
              files.push(stored);
              contents.push({ path, bytes });
              return stored;
            };
            const versions = await documentVersionManifest(
              tx,
              projectId,
              companyId,
              project.documents,
            );
            const filesByVersion = new Map<
              string,
              Array<{
                format: string;
                path: string;
                sha256: string;
                size: number;
              }>
            >();
            for (const document of project.documents) {
              const attachments: Array<{
                format: string;
                path: string;
                sha256: string;
                size: number;
              }> = [];
              for (const file of storedDocumentFiles(document)) {
                if (!/^[a-z0-9]+$/.test(file.format))
                  throw new BadRequestException('Invalid stored format');
                const captured = await capture(
                  'documents',
                  file.storageKey,
                  `documents/${document.id}.${file.format}`,
                  file.checksum,
                  file.byteSize,
                );
                if (captured)
                  attachments.push({ ...captured, format: file.format });
              }
              if (document.content?.markdown) {
                const path = `documents/${document.id}.md`;
                const bytes = Buffer.from(document.content.markdown);
                totalBytes += bytes.length;
                if (totalBytes > 100 * 1024 * 1024)
                  throw new BadRequestException(
                    'Package exceeds the 100 MiB export limit',
                  );
                const sha256 = createHash('sha256').update(bytes).digest('hex');
                if (sha256 !== document.contentChecksum)
                  gaps.push(
                    `Stored document content failed integrity validation: ${path}`,
                  );
                else {
                  const entry = { path, sha256, size: bytes.length };
                  attachments.push({ ...entry, format: 'md' });
                  files.push(entry);
                  contents.push({ path, bytes });
                }
              }
              filesByVersion.set(document.id, attachments);
            }
            const cited = project.documents.flatMap(citedEvidence);
            const relevantArtifactIds = [
              ...new Set([
                ...cited.map(({ artifactId }) => artifactId),
                ...currentObligations.flatMap(({ evidence }) =>
                  evidence.flatMap(({ artifactId }) =>
                    artifactId ? [artifactId] : [],
                  ),
                ),
              ]),
            ];
            const evidenceRecords = await tx.sectionArtifact.findMany({
              where: {
                projectId,
                section: { projectId },
                id: { in: relevantArtifactIds },
              },
              orderBy: { id: 'asc' },
            });
            const artifactsById = new Map(
              evidenceRecords.map((item) => [item.id, item]),
            );
            for (const reference of cited) {
              const artifact = artifactsById.get(reference.artifactId);
              if (
                artifact?.version !== reference.version ||
                artifact.checksum !== reference.checksum ||
                artifact.citationKey !== reference.citationKey
              )
                gaps.push(
                  `Missing cited evidence version: ${reference.citationKey} v${reference.version}`,
                );
            }
            const evidenceInventory: Array<{
              id: string;
              fileName: string;
              citationKey: string;
              version: number;
              checksum: string;
              reviewStatus: string;
              reviewedAt: Date | null;
              reviewedById: string | null;
              expiresAt: Date | null;
              source: string | null;
              provenanceNote: string | null;
              file: (typeof files)[number] | null;
              access: 'INCLUDED' | 'WITHHELD_REVIEW_STATUS';
            }> = [];
            for (const artifact of evidenceRecords) {
              const exportable =
                artifact.status === 'APPROVED' &&
                Boolean(artifact.reviewedById && artifact.reviewedAt);
              const path = `evidence/${artifact.id}-${basename(artifact.originalName).replace(/[^A-Za-z0-9._-]/g, '_')}`;
              const file = exportable
                ? await capture(
                    'artifacts',
                    artifact.storedName,
                    path,
                    artifact.checksum,
                  )
                : undefined;
              evidenceInventory.push({
                id: artifact.id,
                fileName: artifact.originalName,
                citationKey: artifact.citationKey,
                version: artifact.version,
                checksum: artifact.checksum,
                reviewStatus: artifact.status,
                reviewedAt: artifact.reviewedAt,
                reviewedById: artifact.reviewedById,
                expiresAt: artifact.expiresAt,
                source: artifact.source,
                provenanceNote: artifact.provenanceNote,
                file: file ?? null,
                access: exportable ? 'INCLUDED' : 'WITHHELD_REVIEW_STATUS',
              });
            }
            if (gaps.length) {
              throw new BadRequestException({
                message: 'Compliance package generation is blocked',
                gaps,
              });
            }
            const status = 'COMPLETE';
            const latest = await tx.compliancePackage.aggregate({
              where: { projectId },
              _max: { version: true },
            });
            const manifest = {
              manifestVersion: 'neuraldocx-package-1.4.0',
              integrity: {
                hashAlgorithm: MANIFEST_HASH_ALGORITHM,
                canonicalization: MANIFEST_CANONICALIZATION,
              },
              package: { version: (latest._max.version ?? 0) + 1 },
              completeness: { status, gaps },
              files,
              generatedAt: new Date().toISOString(),
              generatedById: userId,
              project: { id: project.id, name: project.name },
              organization: project.company,
              aiSystemProfile: {
                description: project.description,
                intendedUse: project.intendedUse,
                lifecycleStage: project.lifecycleStage,
                deploymentGeography: project.deploymentGeography,
                operatorRoles: project.operatorRoles,
              },
              regulatory: {
                legalInstrument: assessment?.packVersion.legalInstrument,
                packVersion: assessment?.packVersion.version,
                ruleSetVersion: assessment?.packVersion.ruleSetVersion,
                questionnaireVersion:
                  assessment?.packVersion.questionnaireVersion,
              },
              classification: classification
                ? {
                    id: classification.id,
                    category: classification.category,
                    reviewStatus: classification.reviewStatus,
                    snapshot: classification.resultSnapshot,
                  }
                : null,
              assessment: assessment
                ? {
                    id: assessment.id,
                    date: assessment.assessmentDate,
                    assessorType: assessment.assessorType,
                    assessorName: assessment.assessorName,
                    coverageScore: assessment.coverageScore,
                    versionNumber: assessment.versionNumber,
                    status: assessment.status,
                    answers: assessment.answers,
                    requirementRows: assessment.requirementRows,
                    changeLog: assessment.changeLog,
                  }
                : null,
              systemAssets: project.systemAssets,
              lifecycleHistory: project.lifecycleEvents,
              complianceStakeholders: project.complianceStakeholders,
              obligations: currentObligations.map((item) => ({
                id: item.id,
                key: item.obligation.key,
                requirementId: item.obligation.catalogue.id,
                title: item.obligation.catalogue.text,
                legalReference: item.obligation.catalogue.aiActArticle,
                trustworthinessPrinciple:
                  item.obligation.catalogue.trustworthinessPrinciple,
                architectureElements:
                  item.obligation.catalogue.architectureElements,
                verificationMethod:
                  item.obligation.catalogue.verificationMethod,
                status: item.status,
                approvalState: item.approvalState,
                applicabilityReason: item.applicabilityReason,
                systemAssetIds: item.assetLinks.map(
                  (link) => link.systemAssetId,
                ),
                technicalMeasures: item.technicalMeasures,
                documentationItems: item.documentationItems,
                evidence: item.evidence.map((link) => ({
                  id: link.id,
                  linkType: link.linkType,
                  notes: link.notes,
                  artifactId: link.artifactId,
                  documentId: link.documentId,
                  artifactStatus: link.artifact?.status,
                  artifact: link.artifact,
                  document: link.document,
                })),
                actions: item.actions,
              })),
              findings: project.findings,
              documentationItems: project.documentationItems,
              documents: versions.map((document) => ({
                ...document,
                files: filesByVersion.get(document.id) ?? [],
              })),
              evidenceInventory,
              review: {
                workflowStatus: project.workflowStatus,
                statusEvents: project.statusEvents,
              },
            };
            const pendingPackage = await tx.compliancePackage.create({
              data: {
                projectId,
                companyId,
                generatedById: userId,
                packVersionId: assessment?.packVersionId,
                version: (latest._max.version ?? 0) + 1,
                status,
                manifest: manifest as unknown as Prisma.InputJsonValue,
                manifestHash: '',
              },
            });
            const persistedManifest = (
              await tx.compliancePackage.findUniqueOrThrow({
                where: { id: pendingPackage.id },
                select: { manifest: true },
              })
            ).manifest;
            const serializedManifest = canonicalizeManifest(persistedManifest);
            const manifestHash = createHash('sha256')
              .update(serializedManifest)
              .digest('hex');
            const archive = archiver('zip', { zlib: { level: 9 } });
            const archiveChunks: Buffer[] = [];
            const archived = new Promise<Buffer>((resolve, reject) => {
              archive.on('data', (chunk: Buffer) => archiveChunks.push(chunk));
              archive.on('end', () => resolve(Buffer.concat(archiveChunks)));
              archive.on('error', reject);
              archive.on('warning', reject);
            });
            archive.append(serializedManifest, { name: 'manifest.json' });
            for (const file of contents)
              archive.append(file.bytes, { name: file.path });
            await Promise.all([archive.finalize(), archived]);
            const archiveBytes = await archived;
            await this.storage.write('packages', archiveFile, archiveBytes);
            const archiveHash = createHash('sha256')
              .update(archiveBytes)
              .digest('hex');
            const packageRecord = await tx.compliancePackage.update({
              where: { id: pendingPackage.id },
              data: {
                archiveFile,
                archiveHash,
                manifestHash,
              },
            });
            await this.audit.record(
              {
                companyId,
                projectId,
                actorId: userId,
                entityType: 'CompliancePackage',
                entityId: packageRecord.id,
                action: 'GENERATED',
                afterSnapshot: { version: packageRecord.version, manifestHash },
                metadata: { packVersion: assessment?.packVersion.version },
              },
              tx,
            );
            return packageRecord;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 60000,
          },
        );
      } catch (error) {
        await this.storage.remove('packages', archiveFile);
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2034', 'P2002'].includes(error.code) &&
          attempt < 2
        )
          continue;
        throw error;
      }
    }
    throw new ConflictException('Concurrent package creation; please retry');
  }

  async downloadPackage(
    projectId: string,
    packageId: string,
    userId: string,
    companyId: string,
  ) {
    await this.authorize(projectId, userId, companyId);
    const record = await this.prisma.compliancePackage.findFirst({
      where: { id: packageId, projectId, companyId },
    });
    if (!record) throw new NotFoundException('Package not found');
    if (
      !record.archiveFile ||
      !this.storage.exists('packages', record.archiveFile)
    )
      throw new ConflictException(
        'This legacy snapshot has no saved archive. Create a new package.',
      );
    return new StreamableFile(
      this.storage.createReadStream('packages', record.archiveFile),
      {
        type: 'application/zip',
        disposition: `attachment; filename="compliance-package-v${record.version}.zip"`,
      },
    );
  }

  async listPackages(projectId: string, userId: string, companyId: string) {
    await this.authorize(projectId, userId, companyId);
    return this.prisma.compliancePackage.findMany({
      where: { projectId, companyId },
      orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        projectId: true,
        version: true,
        status: true,
        manifest: true,
        manifestHash: true,
        archiveHash: true,
        createdAt: true,
      },
    });
  }

  async verifyCompliancePackage(
    projectId: string,
    packageId: string,
    userId: string,
    companyId: string,
  ) {
    await this.authorize(projectId, userId, companyId);
    const record = await this.prisma.compliancePackage.findFirst({
      where: { id: packageId, projectId, companyId },
      include: { project: { select: { id: true, companyId: true } } },
    });
    if (!record) throw new NotFoundException('Package not found');
    const errors: string[] = [];
    const metadata = record.manifest as Record<string, any>;
    const integrity =
      metadata.integrity &&
      typeof metadata.integrity === 'object' &&
      !Array.isArray(metadata.integrity)
        ? (metadata.integrity as Record<string, unknown>)
        : undefined;
    const canonicalization = manifestCanonicalization(record.manifest);
    let serializedManifest = '';
    if (canonicalization === MANIFEST_CANONICALIZATION) {
      if (integrity?.hashAlgorithm !== MANIFEST_HASH_ALGORITHM) {
        errors.push(
          `Unsupported manifest hash algorithm: ${String(integrity?.hashAlgorithm)}`,
        );
      } else {
        serializedManifest = canonicalizeManifest(record.manifest);
      }
    } else if (canonicalization === LEGACY_MANIFEST_CANONICALIZATION) {
      serializedManifest = JSON.stringify(record.manifest);
    } else {
      errors.push(`Unsupported manifest canonicalization: ${canonicalization}`);
    }
    const manifestHash = serializedManifest
      ? createHash('sha256').update(serializedManifest).digest('hex')
      : '';
    const manifestValid =
      Boolean(serializedManifest) && manifestHash === record.manifestHash;
    if (!manifestValid)
      errors.push('Manifest hash does not match stored manifest');
    if (metadata.project?.id !== projectId)
      errors.push('Manifest project does not match package project');
    if (metadata.organization?.id !== companyId)
      errors.push('Manifest organization does not match package organization');
    if (
      metadata.package?.version &&
      metadata.package.version !== record.version
    )
      errors.push('Manifest package version does not match record');
    let archiveValid = false;
    if (
      !record.archiveFile ||
      !record.archiveHash ||
      !this.storage.exists('packages', record.archiveFile)
    ) {
      errors.push('Package archive is missing');
    } else {
      const archiveBytes = await fs.readFile(
        this.storage.resolve('packages', record.archiveFile),
      );
      const archiveHash = createHash('sha256')
        .update(archiveBytes)
        .digest('hex');
      archiveValid = archiveHash === record.archiveHash;
      if (!archiveValid)
        errors.push('Archive hash does not match stored archive');
    }
    return {
      valid: manifestValid && archiveValid && errors.length === 0,
      manifestValid,
      archiveValid,
      checkedAt: new Date().toISOString(),
      errors,
    };
  }

  async get(
    reportId: string,
    userId: string,
    companyId: string,
    projectId: string,
  ) {
    const report = await this.prisma.readinessReport.findFirst({
      where: { id: reportId, projectId },
    });
    if (!report) throw new NotFoundException('Readiness report not found');
    await this.authorize(report.projectId, userId, companyId);
    return report;
  }

  private async buildSnapshot(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        company: { select: { id: true, name: true } },
        reviewer: { select: { id: true, email: true } },
        approver: { select: { id: true, email: true } },
        sections: { include: { artifacts: { select: { id: true } } } },
      },
    });
    if (!project) throw new NotFoundException('AI System not found');
    const assessment = await this.prisma.assessment.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        packVersion: { select: { id: true, version: true } },
        classifications: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    const obligations = await this.prisma.aiSystemObligation.findMany({
      where: { projectId },
      include: {
        obligation: true,
        owner: { select: { id: true, email: true } },
        actions: true,
        evidence: {
          include: {
            artifact: {
              select: {
                id: true,
                originalName: true,
                citationKey: true,
                version: true,
                status: true,
              },
            },
            document: { select: { id: true, type: true, url: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const readiness = this.readiness.assess(
      project.sections as any,
      obligations.map((item) => ({
        id: item.id,
        title: item.obligation.title,
        status: item.status,
        evidenceCount: item.evidence.length,
      })),
    );
    return {
      generatedAt: new Date().toISOString(),
      packVersionId: assessment?.packVersion.id ?? null,
      packVersion: assessment?.packVersion.version ?? null,
      aiSystem: {
        id: project.id,
        name: project.name,
        description: project.description,
        intendedUse: project.intendedUse,
        deploymentGeography: project.deploymentGeography,
        operatorRoles: project.operatorRoles,
        industry: project.industry,
      },
      organization: project.company,
      classification: assessment?.classifications[0]?.resultSnapshot ?? null,
      obligations: obligations.map((item) => ({
        id: item.id,
        key: item.obligation.key,
        title: item.obligation.title,
        status: item.status,
        owner: item.owner,
        dueAt: item.dueAt,
        actions: item.actions,
        evidence: item.evidence,
      })),
      review: {
        workflowStatus: project.workflowStatus,
        reviewer: project.reviewer,
        approver: project.approver,
      },
      readiness,
    };
  }

  private renderMarkdown(snapshot: any) {
    const classification = snapshot.classification;
    const lines = [
      '# EU AI Act Readiness Report',
      '',
      `- **AI System:** ${snapshot.aiSystem.name}`,
      `- **Organization:** ${snapshot.organization?.name ?? 'Not provided'}`,
      `- **Role:** ${Array.isArray(snapshot.aiSystem.operatorRoles) ? snapshot.aiSystem.operatorRoles.join(', ') || 'Not provided' : 'Not provided'}`,
      `- **Classification:** ${classification?.result_kind ?? 'Not classified'}`,
      `- **Readiness:** ${snapshot.readiness.score}% (${snapshot.readiness.status})`,
      '',
      '## Classification explanation',
      ...(classification?.reasoning_trace ?? []).map(
        (item: any) => `- ${item.summary}`,
      ),
      '',
      '## Applicable obligations',
      ...(snapshot.obligations.length
        ? snapshot.obligations.map(
            (item: any) =>
              `- **${item.title}** — ${item.status}; evidence: ${item.evidence.length}`,
          )
        : ['- No obligations have been materialized.']),
      '',
      '## Outstanding actions',
      ...(snapshot.obligations.flatMap((item: any) =>
        item.actions
          .filter((action: any) => action.status !== 'DONE')
          .map((action: any) => `- ${action.title} (${action.status})`),
      ).length
        ? snapshot.obligations.flatMap((item: any) =>
            item.actions
              .filter((action: any) => action.status !== 'DONE')
              .map((action: any) => `- ${action.title} (${action.status})`),
          )
        : ['- None recorded.']),
      '',
      '## Review state',
      `- **Workflow:** ${snapshot.review.workflowStatus}`,
      `- **Reviewer:** ${snapshot.review.reviewer?.email ?? 'Not assigned'}`,
      `- **Approver:** ${snapshot.review.approver?.email ?? 'Not assigned'}`,
      '',
      '## Evidence references',
      ...(snapshot.obligations.flatMap((item: any) =>
        item.evidence.map(
          (evidence: any) =>
            `- ${evidence.artifact?.citationKey ?? evidence.document?.type ?? evidence.id}`,
        ),
      ).length
        ? snapshot.obligations.flatMap((item: any) =>
            item.evidence.map(
              (evidence: any) =>
                `- ${evidence.artifact?.citationKey ?? evidence.document?.type ?? evidence.id}`,
            ),
          )
        : ['- No obligation evidence linked.']),
    ];
    return lines.join('\n');
  }

  private authorize(projectId: string, userId: string, companyId: string) {
    return this.projects.assertAccess(projectId, userId, companyId, {
      allowOwner: true,
      allowReviewer: true,
      allowApprover: true,
      allowCompanyMember: true,
    });
  }
}
