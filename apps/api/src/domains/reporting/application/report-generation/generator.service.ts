import type {
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentReadiness,
  DocumentRequirementTrace,
  GenerationReadiness,
} from '@complianx/contracts/ai-systems';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type Document,
  type DocumentGenerationDraft,
  type DocumentContent,
} from '@prisma/client';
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
  type DocumentRegulatoryContext,
} from '../../../../platform/ai/document-output';
import { EvidenceExtractionService } from '../../../evidence/application/extraction/evidence-extraction.service';
import {
  evidencePassageIndex,
  focusReportSection,
} from './section-evidence-retrieval';
import { PdfService } from '../../../../platform/pdf/pdf.service';
import { MonetizationService } from '../../../subscriptions/application/monetization.service';
import {
  checkDocumentReadiness,
  combineDocumentReadiness,
} from '../readiness/document-readiness';
import {
  getDocumentDefinition,
  type DocumentDefinition,
} from './document-templates';
import type { GenerationRunControl } from './document-generation-runs.service';
import { validGroundingEvidence } from '../../../evidence/application/extraction/grounding-evidence-policy';
import type { GeneratedDocumentType } from './document-types';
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
  reportProfile,
  type ReportProject,
  resolveDocumentRegulatoryContext,
  resolveDocumentRequirements,
} from './document-regulatory-context';
import { DOCUMENT_SPECS, resolveDocumentTypes } from './document-types';

type GenerationOptions = {
  companyId?: string;
  regeneratedFromId?: string;
  sectionId?: string;
  run?: GenerationRunControl;
};

type PreparedInputs = {
  input: {
    profile: Record<string, unknown>;
    sections: Record<string, unknown>;
  };
  regulatory: DocumentRegulatoryContext;
  readiness: GenerationReadiness & { documents: DocumentReadiness[] };
  traceability: DocumentRequirementTrace[];
  templates: Array<{ type: GeneratedDocumentType } & DocumentDefinition>;
  evidence: DocumentEvidencePassage[];
  extraction: Array<{ artifactId: string; sectionName: string }>;
  evidenceAppendix: string;
};
type PreparedGeneration = PreparedInputs & { sourceSnapshotId: string };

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
    private readonly composition: ReportCompositionService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    private readonly audit: AuditService,
    private readonly extraction: EvidenceExtractionService,
  ) {}

  async getReadiness(
    projectId: string,
    userId: string,
    companyId?: string,
    requestedTypes?: string[],
  ) {
    const owner = await this.projectsService.assertOwnership(
      projectId,
      userId,
      companyId,
    );
    const types = resolveDocumentTypes(requestedTypes);
    const project = await this.readProject(projectId, owner.companyId);
    return combineDocumentReadiness(this.plan(project, types).documents);
  }

  async getRegenerationType(
    projectId: string,
    documentId: string,
    userId: string,
    companyId: string,
    sectionId?: string,
  ) {
    await this.projectsService.assertOwnership(projectId, userId, companyId);
    const original = await this.prisma.document.findFirst({
      where: { id: documentId, projectId },
      select: { type: true, templateVersion: true, content: true },
    });
    if (!original) throw new NotFoundException('Document not found');
    const type = resolveDocumentTypes([original.type])[0];
    if (sectionId)
      this.requireSectionBase(original, getDocumentDefinition(type), sectionId);
    return type;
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
      staged: DocumentGenerationDraft | null;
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
      else {
        const staged = await this.prisma.documentGenerationDraft.findUnique({
          where: { operationKey, projectId, type },
        });
        pending.push({ type, operationKey, keys, staged });
      }
    }
    if (!pending.length) return types.map((type) => completed.get(type)!);

    let base: {
      type: string;
      templateVersion: string | null;
      content: DocumentContent | null;
    } | null = null;
    if (options.regeneratedFromId) {
      base = await this.prisma.document.findFirst({
        where: {
          id: options.regeneratedFromId,
          projectId,
          type: { in: types },
        },
        select: { type: true, templateVersion: true, content: true },
      });
      if (!base || types.length !== 1)
        throw new NotFoundException('Document not found');
    }
    const newTypes = pending
      .filter(({ staged }) => !staged)
      .map(({ type }) => type);
    let prepared: PreparedGeneration | undefined;
    const run = options.run;
    for (const { type, operationKey, keys, staged } of pending) {
      const spec = DOCUMENT_SPECS[type];
      await run?.touch(this.prisma, 'PREPARING');
      const id = randomUUID();
      const fileName = `${id}.pdf`;
      // Independent attempts reserve separately. The project lock commits only
      // the winning document and its reservation for a generation operation.
      const reservation = await this.monetization.reserveDocumentsForProject(
        projectId,
        1,
        run?.reservationKey(operationKey) ?? `${operationKey}:${id}`,
      );
      let rendered = false;
      let beganPersistence = false;
      try {
        await run?.touch();
        let draft = staged;
        if (!draft) {
          prepared ??= await this.prepareDrafts(
            projectId,
            ownerProject.companyId,
            newTypes,
            run,
          );
          const template = prepared.templates.find(
            (entry) => entry.type === type,
          );
          if (!template) throw new Error('Missing document definition');
          const revision = options.sectionId
            ? {
                sectionId: options.sectionId,
                ...this.requireSectionBase(base, template, options.sectionId),
              }
            : undefined;
          await run?.touch(this.prisma, 'GENERATING');
          draft = await this.stageDraft(
            projectId,
            type,
            operationKey,
            prepared,
            template,
            run,
            revision,
          );
        }
        await run?.touch(this.prisma, 'RENDERING');
        const finalMarkdown = draft.markdown;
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
          await run?.touch(tx, 'PUBLISHING');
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
              frameworkKey: getDocumentDefinition(type).frameworkKey,
              regulatoryContentVersion: draft.regulatoryContentVersion,
              templateVersion: draft.templateVersion,
              sourceSnapshotId: draft.sourceSnapshotId,
              contentChecksum,
              fileChecksum,
              modelId: draft.modelId,
              promptVersion: draft.promptVersion,
              regeneratedFromId: options.regeneratedFromId,
              approvalState: 'DRAFT',
              lifecycleStatus: 'CURRENT',
              provenanceStatus: 'PARTIAL',
            },
          });
          await tx.documentContent.create({
            data: {
              documentId: id,
              sections: draft.sections as Prisma.InputJsonArray,
              evidence: draft.evidence as Prisma.InputJsonArray,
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
                  sourceSnapshotId: draft.sourceSnapshotId,
                  sectionId: options.sectionId ?? null,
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

  private async readProject(projectId: string, companyId: string | null) {
    const project = await this.prisma.$transaction(
      (tx) =>
        tx.project.findUnique({
          where: { id: projectId, companyId },
          select: reportProjectSelect,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  private plan(project: ReportProject, types: GeneratedDocumentType[]) {
    const profile = reportProfile(project);
    const regulatory = resolveDocumentRegulatoryContext(project);
    const obligations = currentReportObligations(project);
    const linked = new Set(
      obligations.flatMap(({ evidence }) =>
        evidence.flatMap(({ artifactId }) => (artifactId ? [artifactId] : [])),
      ),
    );
    const now = new Date();
    const sections = project.sections.map((section) => ({
      ...section,
      artifacts: section.artifacts.filter(
        ({ projectId }) => projectId === project.id,
      ),
    }));
    const sectionsByName = this.composition.mergeSections(sections);
    const approvedEvidenceSections = new Set(
      sections
        .filter((section) =>
          section.artifacts.some(
            (artifact) =>
              linked.has(artifact.id) &&
              validGroundingEvidence(artifact, project.id, now),
          ),
        )
        .map(({ name }) => name),
    );
    const evidenceCategories = new Set<string>(
      project.documentationItems.map(({ documentType }) => documentType),
    );
    const documents = types.map((type) =>
      checkDocumentReadiness(type, {
        profile,
        sections: sectionsByName,
        regulatory,
        evidenceCategories,
        approvedEvidenceSections,
      }),
    );
    return {
      profile,
      regulatory,
      obligations,
      linked,
      sections,
      sectionsByName,
      documents,
    };
  }

  private async prepareDrafts(
    projectId: string,
    companyId: string | null,
    types: GeneratedDocumentType[],
    run?: GenerationRunControl,
  ): Promise<PreparedGeneration> {
    if (run?.sourceSnapshotId) {
      const source = await this.prisma.documentSourceSnapshot.findUnique({
        where: { id: run.sourceSnapshotId, projectId },
        select: { content: true },
      });
      if (!source) throw new Error('Generation input snapshot is missing');
      return {
        ...(source.content as unknown as PreparedInputs),
        sourceSnapshotId: run.sourceSnapshotId,
      };
    }
    const project = await this.readProject(projectId, companyId);
    const plan = this.plan(project, types);
    const readiness = combineDocumentReadiness(plan.documents);
    if (readiness.status === 'insufficient') {
      throw new BadRequestException({
        message:
          'Complete the missing project information before generating documents.',
        code: 'READINESS_BLOCKED',
        readiness,
      });
    }
    const extracted = await this.extraction.capture(
      projectId,
      [...plan.linked],
      new Date(),
    );
    const evidence = evidencePassageIndex(extracted, plan.obligations);
    const inputs: PreparedInputs = {
      input: { profile: plan.profile, sections: plan.sectionsByName },
      regulatory: plan.regulatory,
      traceability: resolveDocumentRequirements(
        project,
        new Set(evidence.map(({ artifactId }) => artifactId)),
      ),
      readiness: { ...readiness, documents: plan.documents },
      templates: types.map((type) => ({
        type,
        ...getDocumentDefinition(type),
      })),
      evidence,
      extraction: extracted.map(({ passages, ...artifact }) => ({
        ...artifact,
        passageCount: passages.length,
      })),
      evidenceAppendix: this.buildEvidenceAppendix(plan.sections),
    };
    const snapshot = JSON.parse(
      JSON.stringify({
        ...inputs,
        sectionVersions: plan.sections.map(({ id, updatedAt }) => ({
          id,
          updatedAt,
        })),
      }),
    ) as Prisma.InputJsonObject;
    const checksum = createHash('sha256')
      .update(canonicalizeManifest(snapshot))
      .digest('hex');
    const source = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      const source =
        (await tx.documentSourceSnapshot.findUnique({
          where: { projectId_checksum: { projectId, checksum } },
          select: { id: true },
        })) ??
        (await tx.documentSourceSnapshot.create({
          data: { projectId, checksum, content: snapshot },
          select: { id: true },
        }));
      await run?.touch(tx, 'GENERATING', source.id);
      return source;
    });
    return { ...inputs, sourceSnapshotId: source.id };
  }

  private async stageDraft(
    projectId: string,
    type: GeneratedDocumentType,
    operationKey: string,
    prepared: PreparedGeneration,
    template: DocumentDefinition,
    run?: GenerationRunControl,
    revision?: {
      sectionId: string;
      sections: DocumentDraftSection[];
      evidence: DocumentEvidencePassage[];
    },
  ) {
    const plan = prepared.readiness.documents.find(
      ({ documentType }) => documentType === type,
    );
    if (!plan) throw new Error('Missing document template plan');
    const provenance = {
      sourceSnapshotId: prepared.sourceSnapshotId,
      modelId: this.llmService.modelId,
      promptVersion: DOCUMENT_PROMPT_VERSION,
    };
    const draft = await this.llmService.generateDraft(
      DOCUMENT_SPECS[type].mode,
      prepared.regulatory,
      (title) =>
        focusReportSection(
          title,
          prepared.input.profile,
          prepared.input.sections,
          prepared.regulatory,
          prepared.extraction,
          prepared.evidence,
          template.sections.find((section) => section.title === title),
        ),
      plan.sections
        .filter(({ id }) => !revision || revision.sectionId === id)
        .map((checklist) => ({
          id: checklist.id,
          title: checklist.title,
          checklist,
          skip: checklist.checks.every(
            ({ status }) => status === 'OUTSIDE_RECORDED_SCOPE',
          )
            ? 'EXCLUDED'
            : checklist.checks.some(({ status }) => status === 'CAPTURED') ||
                checklist.evidenceStatus === 'APPROVED_LINKS'
              ? undefined
              : 'GAP_ONLY',
        })),
      run?.forDocument(type, provenance),
    );
    const generated = draft.sections.map((section) =>
      section.sourceSnapshotId
        ? section
        : {
            ...section,
            ...provenance,
            generatedAt: new Date().toISOString(),
          },
    );
    if (
      revision &&
      (generated.length !== 1 || generated[0].id !== revision.sectionId)
    )
      throw new Error('The regenerated section is missing');
    const sections = revision
      ? revision.sections.map((section) =>
          section.id === revision.sectionId ? generated[0] : section,
        )
      : generated;
    const cited = new Set(
      sections.flatMap(({ claims }) =>
        claims.flatMap(({ evidenceReferences }) =>
          evidenceReferences.map(evidenceKey),
        ),
      ),
    );
    const evidence = new Map(
      [...prepared.evidence, ...(revision?.evidence ?? [])]
        .filter((passage) => cited.has(evidenceKey(passage)))
        .map((passage) => [evidenceKey(passage), passage]),
    );
    const markdown = [
      this.buildProvenanceNotice(),
      plan.status === 'partial'
        ? this.buildReadinessNotice(combineDocumentReadiness([plan]))
        : '',
      revision
        ? this.llmService.renderDraft(
            DOCUMENT_SPECS[type].mode,
            prepared.regulatory,
            sections,
          )
        : draft.markdown,
      prepared.evidenceAppendix,
    ]
      .filter(Boolean)
      .join('\n\n');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      await run?.touch(tx);
      return (
        (await tx.documentGenerationDraft.findUnique({
          where: { operationKey, projectId, type },
        })) ??
        (await tx.documentGenerationDraft.create({
          data: {
            operationKey,
            projectId,
            type,
            sourceSnapshotId: prepared.sourceSnapshotId,
            templateVersion: plan.templateVersion,
            regulatoryContentVersion: plan.regulatoryContentVersion,
            modelId: this.llmService.modelId,
            promptVersion: DOCUMENT_PROMPT_VERSION,
            sections: JSON.parse(
              JSON.stringify(sections),
            ) as Prisma.InputJsonValue,
            evidence: [...evidence.values()],
            markdown,
          },
        }))
      );
    });
  }

  private requireSectionBase(
    base: {
      templateVersion: string | null;
      content: DocumentContent | null;
    } | null,
    template: DocumentDefinition,
    sectionId: string,
  ) {
    const sections = base?.content?.sections;
    if (
      base?.templateVersion !== template.version ||
      !Array.isArray(sections) ||
      !sections.some(
        (section) =>
          section &&
          typeof section === 'object' &&
          'id' in section &&
          section.id === sectionId,
      ) ||
      !template.sections.some(({ id }) => id === sectionId)
    ) {
      throw new BadRequestException({
        code: 'SECTION_REGENERATION_UNAVAILABLE',
        message: 'This section requires a document using the current template.',
      });
    }
    return {
      sections: sections as unknown as DocumentDraftSection[],
      evidence: (base.content?.evidence ??
        []) as unknown as DocumentEvidencePassage[],
    };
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
