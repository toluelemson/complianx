import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Document } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import {
  DOCUMENT_PROMPT_VERSION,
  LlmService,
} from '../../../../platform/ai/llm.service';
import {
  asMarkdownText,
  evidenceKey,
} from '../../../../platform/ai/document-output';
import { EvidenceExtractionService } from '../../../evidence/application/extraction/evidence-extraction.service';
import {
  evidencePassageIndex,
  focusReportSection,
} from './section-evidence-retrieval';
import { PdfService } from '../../../../platform/pdf/pdf.service';
import { MonetizationService } from '../../../subscriptions/application/monetization.service';
import { ReadinessService } from '../readiness/readiness.service';
import { ReportCompositionService } from './report-composition.service';
import { AuditService } from '../../../audit/application/audit.service';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../../../platform/files/file-storage.port';
import { canonicalizeManifest } from '../readiness-report/compliance-package-manifest';
import {
  currentReportObligations,
  reportProjectSelect,
  resolveDocumentRegulatoryContext,
  resolveDocumentRequirements,
} from './document-regulatory-context';
import { DOCUMENT_SPECS, resolveDocumentTypes } from './document-types';

type GenerationOptions = { companyId?: string; regeneratedFromId?: string };

const TEMPLATE_VERSION = 'report-markdown-1';

@Injectable()
export class GeneratorService {
  private readonly storageBucket = 'documents';
  private readonly logger = new Logger(GeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly llmService: LlmService,
    private readonly pdfService: PdfService,
    private readonly monetization: MonetizationService,
    private readonly readinessService: ReadinessService,
    private readonly composition: ReportCompositionService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
    private readonly extraction: EvidenceExtractionService,
  ) {}

  async getReadiness(projectId: string, userId: string, companyId?: string) {
    await this.projectsService.assertOwnership(projectId, userId, companyId);
    const sections = await this.prisma.section.findMany({
      where: { projectId },
      include: { artifacts: { select: { id: true } } },
    });
    const obligations = await this.prisma.aiSystemObligation.findMany({
      where: { projectId },
      include: {
        obligation: { select: { title: true } },
        _count: { select: { evidence: true } },
      },
    });
    return this.readinessService.assess(
      sections,
      obligations.map((item) => ({
        id: item.id,
        title: item.obligation.title,
        status: item.status,
        evidenceCount: item._count.evidence,
      })),
    );
  }

  async getRegenerationType(
    projectId: string,
    documentId: string,
    userId: string,
    companyId: string,
  ) {
    await this.projectsService.assertOwnership(projectId, userId, companyId);
    const original = await this.prisma.document.findFirst({
      where: { id: documentId, projectId },
      select: { type: true },
    });
    if (!original) throw new NotFoundException('Document not found');
    return resolveDocumentTypes([original.type])[0];
  }

  async generate(
    projectId: string,
    userId: string,
    requestedTypes?: string[],
    operationId: string = randomUUID(),
    options: GenerationOptions = {},
  ) {
    const ownerProject = await this.projectsService.assertOwnership(
      projectId,
      userId,
      options.companyId,
    );
    const types = resolveDocumentTypes(requestedTypes);
    const completed = new Map<string, Document>();
    const pending: {
      type: (typeof types)[number];
      operationKey: string;
      keys: string[];
    }[] = [];
    for (const type of types) {
      const operationKey = `${projectId}:${operationId}:${type}`;
      // An operation acknowledged by the previous worker can be replayed after deployment.
      const keys = [operationKey, `${operationId}:${type}`];
      const existing = await this.findCompleted(
        this.prisma,
        projectId,
        type,
        keys,
      );
      if (existing) completed.set(type, existing);
      else pending.push({ type, operationKey, keys });
    }
    if (!pending.length) return types.map((type) => completed.get(type)!);

    const project = await this.prisma.$transaction(
      (tx) =>
        tx.project.findUnique({
          where: { id: projectId, companyId: ownerProject.companyId },
          select: reportProjectSelect,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!project) throw new NotFoundException('Project not found');
    if (options.regeneratedFromId) {
      const base = await this.prisma.document.findFirst({
        where: {
          id: options.regeneratedFromId,
          projectId,
          type: { in: types },
        },
        select: { id: true },
      });
      if (!base || types.length !== 1)
        throw new NotFoundException('Document not found');
    }
    const readiness = this.readinessService.assess(
      project.sections,
      currentReportObligations(project).map((item) => ({
        id: item.id,
        title: item.obligation.title,
        status: item.status,
        evidenceCount: item._count.evidence,
      })),
    );
    if (readiness.status === 'insufficient') {
      throw new BadRequestException({
        message:
          'Complete the missing project information before generating documents.',
        code: 'READINESS_BLOCKED',
        readiness,
      });
    }
    const profile = {
      name: project.name,
      company: project.company?.name ?? null,
      industry: project.industry,
      description: project.description,
      businessPurpose: project.businessPurpose,
      intendedUse: project.intendedUse,
      intendedUsers: project.intendedUsers,
      affectedPersons: project.affectedPersons,
      deploymentGeography: project.deploymentGeography,
      lifecycleStage: project.lifecycleStage,
    };
    const sections = project.sections.map((section) => ({
      ...section,
      artifacts: section.artifacts.filter(
        (artifact) => artifact.projectId === projectId,
      ),
    }));
    const regulatory = resolveDocumentRegulatoryContext(project);
    const obligations = currentReportObligations(project);
    const linkedArtifactIds = obligations.flatMap(({ evidence }) =>
      evidence.flatMap(({ artifactId }) => (artifactId ? [artifactId] : [])),
    );
    const extracted = await this.extraction.capture(
      projectId,
      linkedArtifactIds,
      new Date(),
    );
    const evidence = evidencePassageIndex(extracted, obligations);
    const input = {
      profile,
      sections: this.composition.mergeSections(sections),
    };
    const snapshot = JSON.parse(
      JSON.stringify({
        input,
        regulatory,
        traceability: resolveDocumentRequirements(
          project,
          new Set(evidence.map(({ artifactId }) => artifactId)),
        ),
        readiness,
        evidence,
        extraction: extracted.map(({ passages, ...artifact }) => ({
          ...artifact,
          passageCount: passages.length,
        })),
        sectionVersions: sections.map(({ id, updatedAt }) => ({
          id,
          updatedAt,
        })),
      }),
    ) as Prisma.InputJsonObject;
    const snapshotChecksum = createHash('sha256')
      .update(canonicalizeManifest(snapshot))
      .digest('hex');
    const appendixMarkdown = this.buildEvidenceAppendix(sections);
    for (const { type, operationKey, keys } of pending) {
      const spec = DOCUMENT_SPECS[type];
      const id = randomUUID();
      const fileName = `${id}.pdf`;
      // Independent attempts reserve separately. The project lock commits only
      // the winning document and its reservation for a generation operation.
      const reservation = await this.monetization.reserveDocumentsForProject(
        projectId,
        1,
        `${operationKey}:${id}`,
      );
      let rendered = false;
      let beganPersistence = false;
      try {
        const draft = await this.llmService.generateDraft(
          spec.mode,
          regulatory,
          (title) =>
            focusReportSection(
              title,
              profile,
              input.sections,
              regulatory,
              extracted,
              evidence,
            ),
        );
        const cited = new Set(
          draft.sections.flatMap(({ claims }) =>
            claims.flatMap(({ evidenceReferences }) =>
              evidenceReferences.map(evidenceKey),
            ),
          ),
        );
        const finalMarkdown = [
          this.buildProvenanceNotice(),
          readiness.status === 'partial'
            ? this.buildReadinessNotice(readiness)
            : '',
          draft.markdown,
          appendixMarkdown,
        ]
          .filter(Boolean)
          .join('\n\n');
        const html = this.composition.renderHtml(spec.label, finalMarkdown);
        await this.storage.ensure(this.storageBucket);
        rendered = true;
        const pdf = await this.pdfService.htmlToPdf(
          html,
          this.storage.resolve(this.storageBucket, fileName),
        );
        const fileChecksum = createHash('sha256').update(pdf).digest('hex');
        const contentChecksum = createHash('sha256')
          .update(finalMarkdown)
          .digest('hex');
        beganPersistence = true;
        const record = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
          const existing = await this.findCompleted(tx, projectId, type, keys);
          if (existing) return existing;
          const current = await tx.document.findFirst({
            where: { projectId, type, lifecycleStatus: 'CURRENT' },
            select: { id: true, version: true },
          });
          const latest = await tx.document.aggregate({
            where: { projectId, type },
            _max: { version: true },
          });
          const source =
            (await tx.documentSourceSnapshot.findUnique({
              where: {
                projectId_checksum: { projectId, checksum: snapshotChecksum },
              },
              select: { id: true },
            })) ??
            (await tx.documentSourceSnapshot.create({
              data: {
                projectId,
                checksum: snapshotChecksum,
                content: snapshot,
              },
              select: { id: true },
            }));
          if (current) {
            await tx.document.update({
              where: { id: current.id },
              data: { lifecycleStatus: 'SUPERSEDED' },
            });
          }
          await this.monetization.commitDocumentReservation(reservation, tx);
          const document = await tx.document.create({
            data: {
              id,
              projectId,
              type,
              url: fileName,
              operationKey,
              operationId,
              version: (latest._max.version ?? 0) + 1,
              frameworkKey: spec.frameworkKey,
              regulatoryContentVersion:
                spec.frameworkKey === 'eu-ai-act'
                  ? regulatory.regulatoryContentVersion
                  : null,
              templateVersion: TEMPLATE_VERSION,
              sourceSnapshotId: source.id,
              contentChecksum,
              fileChecksum,
              modelId: this.llmService.modelId,
              promptVersion: DOCUMENT_PROMPT_VERSION,
              regeneratedFromId: options.regeneratedFromId,
              approvalState: 'DRAFT',
              lifecycleStatus: 'CURRENT',
              provenanceStatus: 'PARTIAL',
            },
          });
          await tx.documentContent.create({
            data: {
              documentId: id,
              sections: JSON.parse(
                JSON.stringify(draft.sections),
              ) as Prisma.InputJsonValue,
              evidence: evidence.filter((passage) =>
                cited.has(evidenceKey(passage)),
              ),
            },
          });
          if (ownerProject.companyId) {
            const auditContext = {
              companyId: ownerProject.companyId,
              projectId,
              actorId: userId,
              entityType: 'Document',
            };
            if (current) {
              await this.audit.record(
                {
                  ...auditContext,
                  entityId: current.id,
                  action: 'DOCUMENT_SUPERSEDED',
                  beforeSnapshot: { lifecycleStatus: 'CURRENT' },
                  afterSnapshot: {
                    lifecycleStatus: 'SUPERSEDED',
                    nextVersionId: id,
                  },
                },
                tx,
              );
            }
            await this.audit.record(
              {
                ...auditContext,
                entityId: id,
                action: options.regeneratedFromId
                  ? 'DOCUMENT_REGENERATED'
                  : 'DOCUMENT_GENERATED',
                afterSnapshot: {
                  version: document.version,
                  sourceSnapshotId: source.id,
                  fileChecksum,
                },
              },
              tx,
            );
          }
          return document;
        });
        if (record.id !== id) {
          await this.discardAttempt(fileName, reservation);
        }
        completed.set(type, record);
      } catch (error) {
        // Keep the file if the outcome cannot be established after a database outage.
        const committed = beganPersistence
          ? await this.prisma.document
              .findUnique({ where: { id } })
              .catch(() => undefined)
          : null;
        if (committed) {
          completed.set(type, committed);
          continue;
        }
        await this.discardAttempt(
          rendered &&
            committed === null &&
            (error as NodeJS.ErrnoException).code !== 'EEXIST'
            ? fileName
            : undefined,
          reservation,
        );
        throw error;
      }
    }
    return types.map((type) => completed.get(type)!);
  }

  private findCompleted(
    client: Prisma.TransactionClient,
    projectId: string,
    type: string,
    keys: string[],
  ) {
    return client.document.findFirst({
      where: { projectId, type, operationKey: { in: keys } },
    });
  }

  private async discardAttempt(
    fileName: string | undefined,
    reservation: Awaited<
      ReturnType<MonetizationService['reserveDocumentsForProject']>
    >,
  ) {
    if (fileName) {
      await this.storage.remove(this.storageBucket, fileName).catch(() => {
        this.logger.error('Could not remove an uncommitted document file.');
      });
    }
    await this.monetization
      .releaseDocumentReservation(reservation)
      .catch(() => {
        this.logger.error('Could not release an unused document reservation.');
      });
  }

  private buildEvidenceAppendix(
    sections: Array<{
      name: string;
      artifacts: Array<{
        citationKey: string;
        originalName: string;
        description: string | null;
        version: number;
        status: string;
        checksum: string;
        reviewComment: string | null;
        expiresAt: Date | null;
        validFrom: Date | null;
      }>;
    }>,
  ) {
    const sectionsWithArtifacts = sections.filter(
      ({ artifacts }) => artifacts.length,
    );
    if (!sectionsWithArtifacts.length) return '';
    const lines = [
      '## Evidence inventory',
      '',
      'Evidence metadata provides leads for document review.',
      '',
    ];
    const now = new Date();
    for (const { name, artifacts } of sectionsWithArtifacts) {
      lines.push(
        `### ${asMarkdownText(name)}`,
        '| Citation | Artifact | Version | Recorded status | Checksum | Notes |',
        '| --- | --- | --- | --- | --- | --- |',
      );
      for (const artifact of artifacts) {
        const notes = [artifact.description, artifact.reviewComment]
          .filter(Boolean)
          .join(' · ');
        const status =
          artifact.expiresAt && artifact.expiresAt <= now
            ? 'EXPIRED'
            : artifact.validFrom && artifact.validFrom > now
              ? 'NOT YET VALID'
              : artifact.status;
        lines.push(
          `| ${asMarkdownText(artifact.citationKey)} | ${asMarkdownText(artifact.originalName)} | v${artifact.version} | ${asMarkdownText(status)} | ${asMarkdownText(artifact.checksum)} | ${asMarkdownText(notes)} |`,
        );
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  private buildProvenanceNotice() {
    return [
      '## Provenance and review status',
      '',
      '- System facts and evidence are based on customer-provided workspace data.',
      '- Classification references are derived from the configured regulatory pack and deterministic rules.',
      '- Some wording may be AI-assisted and must be validated by a qualified human reviewer.',
      '- This document is not legal advice and is not an automatic finding of regulatory compliance.',
    ].join('\n');
  }

  private buildReadinessNotice(readiness: {
    score: number;
    summary: string;
    missingCriticalFields: string[];
    weakSections: string[];
  }) {
    const lines = [
      '## Readiness Notice',
      '',
      `- **Documentation readiness:** ${readiness.score}%`,
      `- **Summary:** ${asMarkdownText(readiness.summary)}`,
      `- **Missing critical fields:** ${
        readiness.missingCriticalFields.length
          ? readiness.missingCriticalFields.map(asMarkdownText).join(', ')
          : 'None flagged'
      }`,
      `- **Weak sections:** ${
        readiness.weakSections.length
          ? readiness.weakSections.map(asMarkdownText).join(', ')
          : 'None flagged'
      }`,
      '',
      '> This document should be treated as a draft until the missing inputs and evidence are completed.',
      '',
      '---',
      '',
    ];
    return lines.join('\n');
  }
}
