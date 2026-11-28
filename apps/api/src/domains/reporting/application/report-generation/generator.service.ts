import type {
  DocumentDraftSection,
  DocumentEvidencePassage,
  DocumentReadiness,
  DocumentRequirementTrace,
  GenerationReadiness,
} from '@complianx/contracts/ai-systems';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type Document,
  type DocumentGenerationDraft,
  type DocumentGenerationPhase,
  type DocumentContent,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import {
  DOCUMENT_PROMPT_VERSION,
  LlmService,
  type DraftSectionDescriptor,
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
import {
  DocumentFormatsService,
  type RenderedDocumentFile,
} from './document-formats.service';
import { jsonRecord, publicationMarkdown } from './document-publication';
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
  replacementText?: string;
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
export type PreparedGeneration = PreparedInputs & { sourceSnapshotId: string };
export type VersionBase = Pick<
  Document,
  'type' | 'templateVersion' | 'sourceSnapshotId' | 'lifecycleStatus'
> & {
  content: DocumentContent | null;
};
export type DraftRendering = {
  documentId: string;
  version: number;
  createdAt: string;
  markdown: string;
  contentChecksum: string;
  artifacts: RenderedDocumentFile[];
};
type PublicationOrigin = {
  operationId: string;
  userId: string;
  companyId: string | null;
  regeneratedFromId?: string;
  sectionId?: string;
  replacementText?: string;
};

export class VersionAllocationConflict extends Error {}

@Injectable()
export class GeneratorService {
  private readonly logger = new Logger(GeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly llmService: LlmService,
    private readonly formats: DocumentFormatsService,
    private readonly monetization: MonetizationService,
    private readonly composition: ReportCompositionService,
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
    companyId?: string,
    sectionId?: string,
    edit = false,
  ) {
    await this.projectsService.assertOwnership(projectId, userId, companyId);
    const original = await this.prisma.document.findFirst({
      where: { id: documentId, projectId },
      select: {
        type: true,
        templateVersion: true,
        sourceSnapshotId: true,
        lifecycleStatus: true,
        content: true,
      },
    });
    if (!original) throw new NotFoundException('Document not found');
    if (edit && original.lifecycleStatus !== 'CURRENT')
      throw new ConflictException('Only the current version can be edited.');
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

    let base: VersionBase | null = null;
    if (options.regeneratedFromId)
      base = await this.loadVersionBase(
        projectId,
        options.regeneratedFromId,
        types,
      );
    const newTypes = pending
      .filter(({ staged }) => !staged)
      .map(({ type }) => type);
    let prepared: PreparedGeneration | undefined;
    const run = options.run;
    for (const { type, operationKey, keys, staged } of pending) {
      await run?.touch(this.prisma, 'PREPARING');
      const reservation = await this.monetization.reserveDocumentsForProject(
        projectId,
        1,
        run?.reservationKey(operationKey) ?? `${operationKey}:${randomUUID()}`,
      );
      try {
        await run?.touch();
        let draft = staged;
        if (!draft && options.replacementText && options.sectionId && base) {
          draft = await this.stageManualDraft(
            projectId,
            type,
            operationKey,
            base,
            options.sectionId,
            options.replacementText,
            userId,
            run,
          );
        }
        if (!draft) {
          prepared ??= await this.captureInputs(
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
        const record = await this.publishDraft(
          draft,
          type,
          operationId,
          keys,
          userId,
          ownerProject.companyId,
          options,
          reservation,
        );
        completed.set(type, record);
      } catch (error) {
        await this.releaseReservation(reservation);
        throw error;
      }
    }
    return types.map((type) => completed.get(type)!);
  }

  private async publishDraft(
    draft: DocumentGenerationDraft,
    type: GeneratedDocumentType,
    operationId: string,
    keys: string[],
    userId: string,
    companyId: string | null,
    options: GenerationOptions,
    reservation: Awaited<
      ReturnType<MonetizationService['reserveDocumentsForProject']>
    >,
  ) {
    const origin = {
      operationId,
      userId,
      companyId,
      regeneratedFromId: options.regeneratedFromId,
      sectionId: options.sectionId,
      replacementText: options.replacementText,
    };
    for (let attempt = 0; attempt < 4; attempt++) {
      await options.run?.touch(this.prisma, 'RENDERING');
      const rendering = await this.renderDraftFiles(
        draft,
        type,
        origin,
        randomUUID(),
      );
      const id = rendering.documentId;
      try {
        const document = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${draft.projectId} FOR UPDATE`;
          await options.run?.touch(tx, 'PUBLISHING');
          return this.commitRenderedDraft(
            tx,
            draft,
            type,
            keys,
            origin,
            rendering,
            reservation,
          );
        });
        if (document.id !== id) {
          await this.formats.discard(
            rendering.artifacts.map(({ storageKey }) => storageKey),
          );
          await this.releaseReservation(reservation);
        }
        return document;
      } catch (error) {
        // Leave files in place when the outcome cannot be established.
        const committed = await this.prisma.document
          .findUnique({ where: { id } })
          .catch(() => undefined);
        if (committed) return committed;
        if (committed === null)
          await this.formats.discard(
            rendering.artifacts.map(({ storageKey }) => storageKey),
          );
        if (!(error instanceof VersionAllocationConflict)) throw error;
      }
    }
    throw new ConflictException(
      'Another generation published first. Resume generation to save a new version.',
    );
  }

  async renderDraftFiles(
    draft: DocumentGenerationDraft,
    type: GeneratedDocumentType,
    origin: PublicationOrigin,
    documentId: string,
  ): Promise<DraftRendering> {
    const { projectId } = draft;
    const sections = draft.sections as unknown as DocumentDraftSection[];
    const evidence = draft.evidence as unknown as DocumentEvidencePassage[];
    const sourceIds = [
      ...new Set([
        draft.sourceSnapshotId,
        ...sections.flatMap(({ sourceSnapshotId }) =>
          sourceSnapshotId ? [sourceSnapshotId] : [],
        ),
      ]),
    ];
    const sources = await this.prisma.documentSourceSnapshot.findMany({
      where: { id: { in: sourceIds }, projectId },
      select: { id: true, content: true },
    });
    const source = jsonRecord(
      sources.find(({ id }) => id === draft.sourceSnapshotId)?.content,
    );
    const profile = jsonRecord(jsonRecord(source.input).profile);
    const fromProfile = (field: string) => {
      const value = profile[field];
      return typeof value === 'string' && value.trim() ? value : 'Not recorded';
    };
    const traceability = sourceIds.flatMap((id) => {
      const trace = jsonRecord(
        sources.find((row) => row.id === id)?.content,
      ).traceability;
      return Array.isArray(trace)
        ? (trace as unknown as DocumentRequirementTrace[])
        : [];
    });
    const requirements = [
      ...new Map(
        traceability.map((trace) => [trace.obligationId, trace]),
      ).values(),
    ];
    const history = await this.prisma.document.findMany({
      where: { projectId, type },
      orderBy: { version: 'desc' },
      take: 20,
      select: {
        id: true,
        version: true,
        createdAt: true,
        approvalState: true,
      },
    });
    const version = (history[0]?.version ?? 0) + 1;
    const createdAt = new Date();
    const frameworkKey = getDocumentDefinition(type).frameworkKey;
    const from = history.find((entry) => entry.id === origin.regeneratedFromId);
    const section = sections.find(
      (entry) => entry.id === origin.sectionId,
    )?.title;
    const change = origin.replacementText
      ? `Edited section ${section ?? ''}`
      : section
        ? `Regenerated section ${section}`
        : origin.regeneratedFromId
          ? 'Regenerated document'
          : 'Generated draft';
    const finalMarkdown = publicationMarkdown(
      draft.markdown,
      sections,
      evidence,
      requirements,
      history,
      { version, createdAt },
      from ? `${change} from version ${from.version}` : change,
    );
    const contentChecksum = createHash('sha256')
      .update(finalMarkdown)
      .digest('hex');
    const artifacts = await this.formats.render(documentId, {
      cover: {
        title: DOCUMENT_SPECS[type].label,
        systemName: fromProfile('name'),
        companyName: fromProfile('company'),
        owner: fromProfile('responsibleOwner'),
        version,
        generatedAt: createdAt.toISOString(),
        frameworkKey,
        regulatoryContentVersion: draft.regulatoryContentVersion,
        templateVersion: draft.templateVersion,
      },
      markdown: finalMarkdown,
    });
    return {
      documentId,
      version,
      createdAt: createdAt.toISOString(),
      markdown: finalMarkdown,
      contentChecksum,
      artifacts,
    };
  }

  /** The caller holds the project lock and has authorized the current attempt. */
  async commitRenderedDraft(
    tx: Prisma.TransactionClient,
    draft: DocumentGenerationDraft,
    type: GeneratedDocumentType,
    keys: string[],
    origin: PublicationOrigin,
    rendering: DraftRendering,
    reservation: Awaited<
      ReturnType<MonetizationService['reserveDocumentsForProject']>
    >,
  ) {
    const { projectId, operationKey } = draft;
    const { operationId, userId, companyId } = origin;
    const {
      documentId: id,
      version,
      markdown: finalMarkdown,
      contentChecksum,
      artifacts,
    } = rendering;
    const createdAt = new Date(rendering.createdAt);
    const pdf = artifacts.find(({ format }) => format === 'pdf');
    if (!pdf) throw new Error('PDF renderer returned no document');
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
    if ((latest._max.version ?? 0) + 1 !== version)
      throw new VersionAllocationConflict();
    if (origin.replacementText && current?.id !== origin.regeneratedFromId)
      throw new ConflictException(
        'The source version has changed. Open the current version to edit it.',
      );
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
        url: pdf.storageKey,
        operationKey,
        operationId,
        version,
        createdAt,
        frameworkKey: getDocumentDefinition(type).frameworkKey,
        regulatoryContentVersion: draft.regulatoryContentVersion,
        templateVersion: draft.templateVersion,
        sourceSnapshotId: draft.sourceSnapshotId,
        contentChecksum,
        fileChecksum: pdf.checksum,
        files: { create: artifacts },
        modelId: draft.modelId,
        promptVersion: draft.promptVersion,
        regeneratedFromId: origin.regeneratedFromId,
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
        markdown: finalMarkdown,
      },
    });
    if (companyId) {
      const auditContext = {
        companyId,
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
          action: origin.replacementText
            ? 'DOCUMENT_SECTION_EDITED'
            : origin.regeneratedFromId
              ? 'DOCUMENT_REGENERATED'
              : 'DOCUMENT_GENERATED',
          afterSnapshot: {
            version: document.version,
            sourceSnapshotId: draft.sourceSnapshotId,
            sectionId: origin.sectionId ?? null,
            fileChecksum: pdf.checksum,
          },
        },
        tx,
      );
    }
    return document;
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

  async loadInputs(
    projectId: string,
    snapshotId: string,
  ): Promise<PreparedGeneration> {
    const source = await this.prisma.documentSourceSnapshot.findUnique({
      where: { id: snapshotId, projectId },
      select: { content: true },
    });
    if (!source) throw new Error('Generation input snapshot is missing');
    return {
      ...(source.content as unknown as PreparedInputs),
      sourceSnapshotId: snapshotId,
    };
  }

  async loadVersionBase(
    projectId: string,
    documentId: string,
    types: GeneratedDocumentType[],
  ) {
    const base = await this.prisma.document.findFirst({
      where: { id: documentId, projectId, type: { in: types } },
      select: {
        type: true,
        templateVersion: true,
        sourceSnapshotId: true,
        lifecycleStatus: true,
        content: true,
      },
    });
    if (!base || types.length !== 1)
      throw new NotFoundException('Document not found');
    return base;
  }

  async captureInputs(
    projectId: string,
    companyId: string | null,
    types: GeneratedDocumentType[],
    run?: GenerationRunControl,
    phase: DocumentGenerationPhase = 'GENERATING',
  ): Promise<PreparedGeneration> {
    if (run?.sourceSnapshotId)
      return this.loadInputs(projectId, run.sourceSnapshotId);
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
    const sourceId = await this.prisma.$transaction(async (tx) => {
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
      return run
        ? run.pinSnapshot(
            tx,
            source.id,
            phase === 'GENERATING' ? phase : undefined,
          )
        : source.id;
    });
    return run
      ? this.loadInputs(projectId, sourceId)
      : { ...inputs, sourceSnapshotId: sourceId };
  }

  describeSections(
    prepared: PreparedGeneration,
    type: GeneratedDocumentType,
    sectionId?: string,
  ): DraftSectionDescriptor[] {
    const plan = prepared.readiness.documents.find(
      (item) => item.documentType === type,
    );
    if (!plan) throw new Error('Missing document template plan');
    return plan.sections
      .filter(({ id }) => !sectionId || sectionId === id)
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
      }));
  }

  sectionFocus(
    prepared: PreparedGeneration,
    template: DocumentDefinition,
    title: string,
  ) {
    return focusReportSection(
      title,
      prepared.input.profile,
      prepared.input.sections,
      prepared.regulatory,
      prepared.extraction,
      prepared.evidence,
      template.sections.find((section) => section.title === title),
    );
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
    const provenance = {
      sourceSnapshotId: prepared.sourceSnapshotId,
      modelId: this.llmService.modelId,
      promptVersion: DOCUMENT_PROMPT_VERSION,
    };
    const draft = await this.llmService.generateDraft(
      DOCUMENT_SPECS[type].mode,
      prepared.regulatory,
      (title) => this.sectionFocus(prepared, template, title),
      this.describeSections(prepared, type, revision?.sectionId),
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
    return this.assembleSections(
      projectId,
      type,
      operationKey,
      prepared,
      generated,
      run,
      revision,
      false,
      draft.markdown,
    );
  }

  assembleSections(
    projectId: string,
    type: GeneratedDocumentType,
    operationKey: string,
    prepared: PreparedGeneration,
    generated: DocumentDraftSection[],
    run?: GenerationRunControl,
    revision?: {
      sectionId: string;
      sections: DocumentDraftSection[];
      evidence: DocumentEvidencePassage[];
    },
    edited = false,
    legacyMarkdown?: string,
  ) {
    const plan = prepared.readiness.documents.find(
      ({ documentType }) => documentType === type,
    );
    if (!plan) throw new Error('Missing document template plan');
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
        : (legacyMarkdown ??
          this.llmService.renderDraft(
            DOCUMENT_SPECS[type].mode,
            prepared.regulatory,
            sections,
          )),
      prepared.evidenceAppendix,
    ]
      .filter(Boolean)
      .join('\n\n');
    return this.saveDraft(
      {
        operationKey,
        projectId,
        type,
        sourceSnapshotId: prepared.sourceSnapshotId,
        templateVersion: plan.templateVersion,
        regulatoryContentVersion: plan.regulatoryContentVersion,
        modelId: edited ? 'human-edited' : this.llmService.modelId,
        promptVersion: edited ? 'human-edit-1' : DOCUMENT_PROMPT_VERSION,
        sections: JSON.parse(JSON.stringify(sections)) as Prisma.InputJsonValue,
        evidence: [...evidence.values()],
        markdown,
      },
      run,
    );
  }

  private async stageManualDraft(
    projectId: string,
    type: GeneratedDocumentType,
    operationKey: string,
    base: VersionBase,
    sectionId: string,
    text: string,
    actorId: string,
    run?: GenerationRunControl,
  ) {
    const definition = getDocumentDefinition(type);
    const original = this.requireSectionBase(base, definition, sectionId);
    const source = base.sourceSnapshotId
      ? await this.prisma.documentSourceSnapshot.findUnique({
          where: { id: base.sourceSnapshotId, projectId },
        })
      : null;
    if (!source || base.lifecycleStatus !== 'CURRENT')
      throw new ConflictException('Open the current version to edit it.');
    const input = source.content as unknown as PreparedInputs;
    const edited = this.editSection(
      original.sections,
      sectionId,
      text,
      actorId,
      source.id,
    );
    await run?.touch(this.prisma, 'GENERATING', source.id);
    await run
      ?.forDocument(type, {
        sourceSnapshotId: edited.sourceSnapshotId ?? source.id,
      })
      .save(edited);
    const sections = original.sections.map((item) =>
      item.id === sectionId ? edited : item,
    );
    const cited = new Set(
      sections.flatMap((item) =>
        item.claims.flatMap((claim) =>
          claim.evidenceReferences.map(evidenceKey),
        ),
      ),
    );
    const markup = this.llmService.renderDraft(
      DOCUMENT_SPECS[type].mode,
      input.regulatory,
      sections,
    );
    return this.saveDraft(
      {
        operationKey,
        projectId,
        type,
        sourceSnapshotId: source.id,
        templateVersion: definition.version,
        regulatoryContentVersion: input.readiness.documents.find(
          (item) => item.documentType === type,
        )?.regulatoryContentVersion,
        modelId: 'human-edited',
        promptVersion: 'human-edit-1',
        sections: JSON.parse(JSON.stringify(sections)) as Prisma.InputJsonValue,
        evidence: original.evidence.filter((item) =>
          cited.has(evidenceKey(item)),
        ),
        markdown: [this.buildProvenanceNotice(), markup, input.evidenceAppendix]
          .filter(Boolean)
          .join('\n\n'),
      },
      run,
    );
  }

  editSection(
    sections: DocumentDraftSection[],
    sectionId: string,
    text: string,
    actorId: string,
    snapshotId: string,
  ): DocumentDraftSection {
    const section = sections.find(({ id }) => id === sectionId);
    if (!section) throw new NotFoundException('Document section not found');
    return {
      ...section,
      generationStatus: 'EDITED',
      reviewStatus: 'PENDING',
      generatedAt: new Date().toISOString(),
      editedById: actorId,
      sourceSnapshotId: section.sourceSnapshotId ?? snapshotId,
      modelId: undefined,
      promptVersion: undefined,
      claims: [
        {
          id: `${section.id}:1`,
          text,
          claimType: 'CUSTOMER_ASSERTION',
          supportStatus: 'UNSUPPORTED',
          requirementIds: [],
          evidenceReferences: [],
        },
      ],
    };
  }

  private saveDraft(
    data: Prisma.DocumentGenerationDraftUncheckedCreateInput,
    run?: GenerationRunControl,
  ) {
    const { projectId, operationKey, type } = data;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      await run?.touch(tx);
      return (
        (await tx.documentGenerationDraft.findUnique({
          where: { operationKey, projectId, type },
        })) ?? (await tx.documentGenerationDraft.create({ data }))
      );
    });
  }

  requireSectionBase(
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

  private async releaseReservation(
    reservation: Awaited<
      ReturnType<MonetizationService['reserveDocumentsForProject']>
    >,
  ) {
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
        `### ${asMarkdownText(name.replaceAll('_', ' ').replace(/^\w/, (letter) => letter.toUpperCase()))}`,
        '| Evidence | Review | SHA-256 |',
        '| --- | --- | --- |',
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
          `| ${asMarkdownText(`${artifact.originalName} · ${artifact.citationKey} v${artifact.version}`)} | ${asMarkdownText([status, notes].filter(Boolean).join(' · '))} | ${asMarkdownText(artifact.checksum)} |`,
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
