import type { DocumentDraftSection } from '@complianx/contracts/ai-systems';
import type {
  AssemblyRequest,
  ContentResult,
  ContextResult,
  FailureRequest,
  FailureResult,
  FinalizeRequest,
  FinalizationResult,
  RenderRequest,
  RenderingResult,
  ValidationResult,
  GenerationPreparation,
  GenerationReference,
  ObligationResult,
  SectionPlan,
  SectionReference,
  SectionResult,
  SnapshotReference,
  SnapshotResult,
} from '@complianx/contracts/report-generation';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  type DocumentGenerationDraft,
  type DocumentGenerationPhase,
  type DocumentGenerationRun,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { LlmDocumentOutputError } from '../../../../platform/ai/document-output';
import {
  DOCUMENT_PROMPT_VERSION,
  LlmAuthenticationError,
  LlmConfigurationError,
  LlmProviderUnavailableError,
  LlmService,
  type ModelUsage,
} from '../../../../platform/ai/llm.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import { MonetizationService } from '../../../subscriptions/application/monetization.service';
import { canonicalizeManifest } from '../readiness-report/compliance-package-manifest';
import {
  documentReservationKey,
  GenerationRunControl,
  releaseDocumentReservations,
} from './document-generation-runs.service';
import { DOCUMENT_SPECS, resolveDocumentTypes } from './document-types';
import {
  GeneratorService,
  VersionAllocationConflict,
  type DraftRendering,
  type PreparedGeneration,
} from './generator.service';
import { DocumentFormatsService } from './document-formats.service';
import {
  validateSectionCheckpoint,
  type PersistedContext,
} from './section-checkpoint-validation';

const phaseOrder: DocumentGenerationPhase[] = [
  'QUEUED',
  'PREPARING',
  'SNAPSHOTTING',
  'RESOLVING_OBLIGATIONS',
  'GENERATING',
  'VALIDATING',
  'ASSEMBLING',
  'RENDERING',
  'FINALIZING',
  'PUBLISHING',
];
const SECTION_LEASE_MS = 75_000;
const RENDER_LEASE_MS = 120_000;

function referenceHash(value: unknown) {
  return createHash('sha256').update(canonicalizeManifest(value)).digest('hex');
}
function dependencyMissing() {
  return new ConflictException({
    code: 'GENERATION_DEPENDENCY_MISSING',
    message: 'A required generation step is incomplete.',
  });
}
function stopped() {
  return new ConflictException({
    code: 'GENERATION_STOPPED',
    message: 'This generation attempt has stopped.',
  });
}

export class ReportStageRetryError extends HttpException {
  constructor(
    status: number,
    code: string,
    readonly retryAfter?: string,
  ) {
    super(
      { code, message: 'A generation step is temporarily unavailable.' },
      status,
    );
  }
}

@Injectable()
export class StagedReportGenerationService {
  private readonly logger = new Logger(StagedReportGenerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly generator: GeneratorService,
    private readonly monetization: MonetizationService,
    private readonly llm: LlmService,
    private readonly formats: DocumentFormatsService,
  ) {}

  async prepare(request: GenerationReference): Promise<GenerationPreparation> {
    const run = await this.authorize(request);
    const types = resolveDocumentTypes(run.documentTypes);
    if (run.state === 'RUNNING' || run.state === 'COMPLETED')
      return { generationId: run.id };
    if (run.state !== 'QUEUED') throw stopped();
    if (run.regeneratedFromId)
      await this.generator.getRegenerationType(
        run.projectId,
        run.regeneratedFromId,
        run.userId,
        run.companyId ?? undefined,
        run.sectionId ?? undefined,
        !!run.replacementText,
      );
    if (!run.replacementText && !run.sourceSnapshotId) {
      const readiness = await this.generator.getReadiness(
        run.projectId,
        run.userId,
        run.companyId ?? undefined,
        types,
      );
      if (readiness.status === 'insufficient') {
        throw new BadRequestException({
          code: 'READINESS_BLOCKED',
          message:
            'Complete required project inputs before starting generation.',
        });
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${run.projectId} FOR UPDATE`;
      const current = await this.lock(tx, run);
      if (current.state === 'RUNNING' || current.state === 'COMPLETED') return;
      if (current.state !== 'QUEUED') throw stopped();
      const published = await tx.document.findMany({
        where: {
          projectId: run.projectId,
          operationId: run.operationId,
          type: { in: types },
        },
        select: { type: true },
      });
      const done = new Set(published.map(({ type }) => type));
      for (const type of types) {
        if (!done.has(type)) {
          await this.monetization.reserveDocumentsForProject(
            run.projectId,
            1,
            documentReservationKey(
              `${run.projectId}:${run.operationId}:${type}`,
              current,
            ),
            tx,
          );
        }
      }
      await tx.documentGenerationRun.update({
        where: { id: current.id },
        data: { state: 'RUNNING', phase: 'PREPARING' },
      });
    });
    return { generationId: run.id };
  }

  async snapshot(request: GenerationReference): Promise<SnapshotResult> {
    const run = await this.authorize(request);
    if (run.sourceSnapshotId) return { snapshotId: run.sourceSnapshotId };
    await this.advance(run, 'SNAPSHOTTING');
    const types = resolveDocumentTypes(run.documentTypes);
    const control = new GenerationRunControl(this.prisma, run);
    if (run.replacementText && run.regeneratedFromId) {
      const base = await this.generator.loadVersionBase(
        run.projectId,
        run.regeneratedFromId,
        types,
      );
      if (base.lifecycleStatus !== 'CURRENT' || !base.sourceSnapshotId)
        throw new ConflictException('The edited version is no longer current.');
      const source = await this.generator.loadInputs(
        run.projectId,
        base.sourceSnapshotId,
      );
      const snapshotId = await this.prisma.$transaction((tx) =>
        control.pinSnapshot(tx, source.sourceSnapshotId),
      );
      return { snapshotId };
    }
    const source = await this.generator.captureInputs(
      run.projectId,
      run.companyId,
      types,
      control,
      'SNAPSHOTTING',
    );
    return { snapshotId: source.sourceSnapshotId };
  }

  async obligations(request: SnapshotReference): Promise<ObligationResult> {
    const { run, inputs } = await this.readSnapshot(request);
    await this.advance(run, 'RESOLVING_OBLIGATIONS');
    return { obligationSetId: referenceHash(inputs.regulatory.obligations) };
  }

  async plan(
    request: SnapshotReference & ObligationResult,
  ): Promise<SectionPlan> {
    const { run, inputs } = await this.readSnapshot(request);
    if (
      request.obligationSetId !== referenceHash(inputs.regulatory.obligations)
    )
      throw dependencyMissing();
    const documents = this.sectionPlan(run, inputs);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      if (current.state === 'COMPLETED') return;
      this.requirePhase(current, 'RESOLVING_OBLIGATIONS');
      const sections = documents.flatMap(({ documentType, sections }) =>
        sections.map((sectionId) => ({
          generationId: current.id,
          type: documentType,
          sectionId,
        })),
      );
      await tx.documentGenerationSection.createMany({
        data: sections,
        skipDuplicates: true,
      });
      if (current.totalSections !== sections.length) {
        await tx.documentGenerationRun.update({
          where: { id: current.id },
          data: { totalSections: sections.length },
        });
      }
      await this.setPhase(tx, current, 'GENERATING');
    });
    return { documents };
  }

  async sectionContext(request: SectionReference): Promise<ContextResult> {
    const { run, inputs } = await this.readSnapshot(request);
    const type = resolveDocumentTypes([request.documentType])[0];
    const template = inputs.templates.find((item) => item.type === type);
    if (!run.documentTypes.includes(type) || !template)
      throw dependencyMissing();
    const descriptor = this.generator
      .describeSections(inputs, type, run.sectionId ?? undefined)
      .find((section) => section.id === request.sectionId);
    if (!descriptor) throw dependencyMissing();
    const key = this.sectionKey(run, request);
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      const prior = await tx.documentGenerationSection.findUnique({
        where: { generationId_type_sectionId: key },
      });
      if (!prior) throw dependencyMissing();
      if (prior.contextId) return { contextId: prior.contextId };
      this.requirePhase(current, 'GENERATING');
      const snapshot: PersistedContext = {
        descriptor,
        focus: this.generator.sectionFocus(inputs, template, descriptor.title),
      };
      const contextId = referenceHash([
        request.snapshotId,
        type,
        request.sectionId,
      ]);
      await tx.documentGenerationSection.update({
        where: { generationId_type_sectionId: key },
        data: {
          contextId,
          context: JSON.parse(
            JSON.stringify(snapshot),
          ) as Prisma.InputJsonValue,
        },
      });
      await this.setPhase(tx, current, 'GENERATING');
      return { contextId };
    });
  }

  async generateSection(
    request: SectionReference & ContextResult,
  ): Promise<SectionResult> {
    const run = await this.authorize(request);
    if (
      run.sourceSnapshotId !== request.snapshotId ||
      !run.documentTypes.includes(request.documentType)
    )
      throw dependencyMissing();
    const type = resolveDocumentTypes([request.documentType])[0];
    const key = this.sectionKey(run, request);
    const result = {
      sectionResultId: referenceHash([run.id, type, request.sectionId]),
    };
    const leaseToken = randomUUID();
    const context = await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      const stored = await tx.documentGenerationSection.findUnique({
        where: { generationId_type_sectionId: key },
      });
      if (!stored?.context || stored.contextId !== request.contextId)
        throw dependencyMissing();
      if (stored.section) return null;
      this.requirePhase(current, 'GENERATING');
      if (stored.leaseUntil && stored.leaseUntil.getTime() > Date.now()) {
        throw new ReportStageRetryError(
          409,
          'STEP_BUSY',
          String(
            Math.max(
              1,
              Math.ceil((stored.leaseUntil.getTime() - Date.now()) / 1000),
            ),
          ),
        );
      }
      await tx.documentGenerationSection.update({
        where: { generationId_type_sectionId: key },
        data: {
          state: 'RUNNING',
          failureCode: null,
          leaseToken,
          leaseUntil: new Date(Date.now() + SECTION_LEASE_MS),
        },
      });
      await this.setPhase(tx, current, 'GENERATING');
      return stored.context as unknown as PersistedContext;
    });
    if (!context) return result;

    let usage: ModelUsage | undefined;
    let section: DocumentDraftSection;
    try {
      if (run.replacementText && run.regeneratedFromId) {
        const base = await this.generator.loadVersionBase(
          run.projectId,
          run.regeneratedFromId,
          [type],
        );
        const frozen = await this.generator.loadInputs(
          run.projectId,
          request.snapshotId,
        );
        const template = frozen.templates.find((item) => item.type === type);
        if (!template || !run.sectionId || run.sectionId !== request.sectionId)
          throw dependencyMissing();
        const original = this.generator.requireSectionBase(
          base,
          template,
          run.sectionId,
        );
        section = this.generator.editSection(
          original.sections,
          run.sectionId,
          run.replacementText,
          run.userId,
          request.snapshotId,
        );
      } else {
        const generated = await this.llm.generateDraftSection(
          DOCUMENT_SPECS[type].mode,
          context.descriptor,
          () => context.focus,
          {
            checkActive: async () => {
              await this.authorize(request, 'RUNNING');
            },
            recordUsage: (_id, value) => {
              usage = value;
              return Promise.resolve();
            },
          },
          1,
        );
        section = {
          ...generated,
          generatedAt: new Date().toISOString(),
          sourceSnapshotId: request.snapshotId,
          modelId: this.llm.modelId,
          promptVersion: DOCUMENT_PROMPT_VERSION,
        };
      }
    } catch (error) {
      if (error instanceof LlmDocumentOutputError) {
        this.logger.warn(
          `Invalid document output for ${type}/${request.sectionId} (operation: ${run.operationId}, attempt: ${request.attempt}, reason: ${error.reason})`,
        );
      }
      const failure = this.sectionFailure(error);
      await this.finishSection(
        run,
        key,
        leaseToken,
        usage,
        undefined,
        failure.code,
      );
      throw failure.error;
    }
    await this.finishSection(run, key, leaseToken, usage, section);
    return result;
  }

  async validate(request: SnapshotReference): Promise<ValidationResult> {
    const { run, inputs } = await this.readSnapshot(request);
    const phase = 'VALIDATING';
    const validationId = await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      if (current.state === 'COMPLETED' && current.validationId)
        return current.validationId;
      this.requirePhase(current, 'GENERATING');
      if (current.validationId) {
        await this.setPhase(tx, current, phase);
        return current.validationId;
      }
      const sections = await tx.documentGenerationSection.findMany({
        where: { generationId: current.id },
      });
      const all = new Map(
        sections.map((section) => [
          `${section.type}:${section.sectionId}`,
          section,
        ]),
      );
      const expected = this.sectionPlan(current, inputs).flatMap(
        ({ documentType, sections }) =>
          sections.map((sectionId) => ({ documentType, sectionId })),
      );
      const covered = expected.map(({ documentType, sectionId }) => {
        const checkpoint = all.get(`${documentType}:${sectionId}`);
        if (
          !checkpoint?.section ||
          !checkpoint.context ||
          checkpoint.state !== 'COMPLETED'
        )
          throw dependencyMissing();
        return { documentType, sectionId, checkpoint };
      });
      let valid = true;
      const findings = covered.map(
        ({ documentType, sectionId, checkpoint }) => {
          try {
            const details = validateSectionCheckpoint(
              checkpoint.section as unknown as DocumentDraftSection,
              checkpoint.context as unknown as PersistedContext,
              request.snapshotId,
              current.replacementText
                ? {
                    userId: current.userId,
                    replacementText: current.replacementText,
                  }
                : undefined,
            );
            return { documentType, sectionId, status: 'VALIDATED', ...details };
          } catch {
            valid = false;
            return { documentType, sectionId, status: 'INVALID_CHECKPOINT' };
          }
        },
      );
      const id = valid
        ? referenceHash([current.id, request.snapshotId, findings])
        : null;
      await tx.documentGenerationRun.update({
        where: { id: current.id },
        data: {
          validationId: id,
          validation: JSON.parse(
            JSON.stringify({ valid, findings }),
          ) as Prisma.InputJsonValue,
          phase,
        },
      });
      return id;
    });
    if (!validationId)
      throw new UnprocessableEntityException({
        code: 'DOCUMENT_VALIDATION_FAILED',
        message: 'A saved section could not be verified.',
      });
    return { validationId };
  }

  async assemble(request: AssemblyRequest): Promise<ContentResult> {
    const { run, inputs } = await this.readSnapshot(request);
    const type = this.requestedType(run, request.documentType);
    if (!run.validationId || run.validationId !== request.validationId)
      throw dependencyMissing();
    const key = this.operationKey(run, type);
    const saved = await this.prisma.documentGenerationDraft.findUnique({
      where: { operationKey: key, projectId: run.projectId, type },
    });
    await this.advance(run, 'ASSEMBLING', !saved);
    if (saved) return { contentId: this.contentId(saved) };
    const plan = this.sectionPlan(run, inputs).find(
      (document) => document.documentType === type,
    );
    if (!plan) throw dependencyMissing();
    const checkpoints = await this.prisma.documentGenerationSection.findMany({
      where: { generationId: run.id, type, state: 'COMPLETED' },
      select: { sectionId: true, section: true },
    });
    const byId = new Map(
      checkpoints.map(({ sectionId, section }) => [sectionId, section]),
    );
    const ordered = plan.sections.map((id) => {
      const value = byId.get(id);
      if (!value) throw dependencyMissing();
      return value as unknown as DocumentDraftSection;
    });
    let revision;
    if (run.sectionId && run.regeneratedFromId) {
      const base = await this.generator.loadVersionBase(
        run.projectId,
        run.regeneratedFromId,
        [type],
      );
      const template = inputs.templates.find(
        (definition) => definition.type === type,
      );
      if (!template) throw dependencyMissing();
      revision = {
        sectionId: run.sectionId,
        ...this.generator.requireSectionBase(base, template, run.sectionId),
      };
    }
    const draft = await this.generator.assembleSections(
      run.projectId,
      type,
      key,
      inputs,
      ordered,
      new GenerationRunControl(this.prisma, run),
      revision,
      !!run.replacementText,
    );
    return { contentId: this.contentId(draft) };
  }

  async render(request: RenderRequest): Promise<RenderingResult> {
    const { run, type, draft } = await this.readDraft(request);
    const leaseToken = randomUUID();
    const tag = { generationId: run.id, type, revision: request.revision };
    const claim = await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      const existing = await tx.documentGenerationRender.findUnique({
        where: { generationId_type_revision: tag },
      });
      const published = await this.published(tx, run, type);
      if (published) return { id: existing?.id ?? published.id };
      this.requirePhase(current, 'PREPARING');
      if (existing?.result) {
        await this.setPhase(tx, current, 'RENDERING');
        return { id: existing.id };
      }
      if (existing?.leaseUntil && existing.leaseUntil.getTime() > Date.now())
        throw this.busy(existing.leaseUntil);
      if (request.revision > 1) {
        const previous = await tx.documentGenerationRender.findUnique({
          where: {
            generationId_type_revision: {
              ...tag,
              revision: request.revision - 1,
            },
          },
          select: { stale: true },
        });
        if (!previous?.stale) throw dependencyMissing();
      }
      const data = {
        documentId: randomUUID(),
        leaseToken,
        leaseUntil: new Date(Date.now() + RENDER_LEASE_MS),
      };
      const reserved = await tx.documentGenerationRender.upsert({
        where: { generationId_type_revision: tag },
        create: { ...tag, ...data },
        update: data,
      });
      await this.setPhase(tx, current, 'RENDERING', true);
      return {
        id: reserved.id,
        documentId: reserved.documentId,
        abandoned: existing?.documentId,
      };
    });
    if (!claim.documentId) return { renderId: claim.id };
    if (claim.abandoned) await this.discardFiles(claim.abandoned);

    let rendering: DraftRendering;
    try {
      rendering = await this.generator.renderDraftFiles(
        draft,
        type,
        this.origin(run),
        claim.documentId,
      );
    } catch (error) {
      // The renderer removes incomplete outputs before returning a failure.
      await this.clearRenderLease(claim.id, leaseToken);
      throw error;
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const current = await this.lock(tx, run);
        this.requirePhase(current, 'PREPARING');
        const written = await tx.documentGenerationRender.updateMany({
          where: { id: claim.id, leaseToken },
          data: {
            leaseUntil: null,
            leaseToken: null,
            result: JSON.parse(
              JSON.stringify(rendering),
            ) as Prisma.InputJsonValue,
          },
        });
        if (!written.count) throw stopped();
        await this.setPhase(tx, current, 'RENDERING');
      });
    } catch (error) {
      const state = await this.prisma.documentGenerationRender
        .findUnique({
          where: { id: claim.id },
          select: { documentId: true, result: true },
        })
        .catch(() => undefined);
      if (state?.documentId === claim.documentId && state.result)
        return { renderId: claim.id };
      if (state !== undefined) {
        await this.discardFiles(claim.documentId);
        await this.clearRenderLease(claim.id, leaseToken);
      }
      throw error;
    }
    return { renderId: claim.id };
  }

  async finalize(request: FinalizeRequest): Promise<FinalizationResult> {
    const { run, type, draft } = await this.readDraft(request);
    const previous = await this.published(this.prisma, run, type);
    if (previous)
      return {
        status: 'COMPLETED',
        documentId: previous.id,
        version: previous.version,
      };
    const candidate = await this.prisma.documentGenerationRender.findFirst({
      where: {
        id: request.renderId,
        generationId: run.id,
        type,
        revision: request.revision,
      },
    });
    if (!candidate?.result) throw dependencyMissing();
    if (candidate.stale) {
      await this.discardFiles(candidate.documentId);
      return { status: 'RENDER_STALE' };
    }
    const rendering = candidate.result as unknown as DraftRendering;
    const validFiles = await this.formats.filesMatch(rendering.artifacts);
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<FinalizationResult> => {
        await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${run.projectId} FOR UPDATE`;
        const current = await this.lock(tx, run);
        const duplicate = await this.published(tx, run, type);
        if (duplicate)
          return {
            status: 'COMPLETED',
            documentId: duplicate.id,
            version: duplicate.version,
          };
        this.requirePhase(current, 'PREPARING');
        const stored = await tx.documentGenerationRender.findFirst({
          where: {
            id: candidate.id,
            generationId: current.id,
            documentId: candidate.documentId,
          },
          select: { stale: true },
        });
        if (!stored) throw dependencyMissing();
        await this.setPhase(tx, current, 'FINALIZING');

        if (!stored.stale && validFiles) {
          const reserveKey = documentReservationKey(
            draft.operationKey,
            current,
          );
          const reservation =
            (await tx.documentQuotaReservation.findFirst({
              where: {
                operationKey: reserveKey,
                companyId: current.companyId ?? undefined,
                status: 'ACTIVE',
                expiresAt: { gt: new Date() },
              },
            })) ??
            (await this.monetization.reserveDocumentsForProject(
              run.projectId,
              1,
              reserveKey,
              tx,
            ));
          try {
            const document = await this.generator.commitRenderedDraft(
              tx,
              draft,
              type,
              [draft.operationKey],
              this.origin(current),
              rendering,
              reservation,
            );
            const count = await tx.document.count({
              where: {
                projectId: current.projectId,
                operationId: current.operationId,
                type: { in: current.documentTypes },
              },
            });
            if (count === current.documentTypes.length) {
              await tx.documentGenerationRun.update({
                where: { id: current.id },
                data: { state: 'COMPLETED', failureCode: null },
              });
            }
            return {
              status: 'COMPLETED',
              documentId: document.id,
              version: document.version,
            };
          } catch (error) {
            if (!(error instanceof VersionAllocationConflict)) throw error;
          }
        }
        await tx.documentGenerationRender.update({
          where: { id: candidate.id },
          data: { stale: true },
        });
        return { status: 'RENDER_STALE' };
      },
    );
    if (outcome.status === 'RENDER_STALE')
      await this.discardFiles(candidate.documentId);
    return outcome;
  }

  async fail(request: FailureRequest): Promise<FailureResult> {
    const run = await this.findRun(request);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${run.projectId} FOR UPDATE`;
      const current = await this.lock(tx, run);
      if (current.state !== 'QUEUED' && current.state !== 'RUNNING') return;
      const sectionFailure = await tx.documentGenerationSection.findFirst({
        where: { generationId: current.id, state: 'FAILED' },
        select: { failureCode: true },
        orderBy: [{ type: 'asc' }, { sectionId: 'asc' }],
      });
      const failureCode =
        request.failureCode === 'SECTION_GENERATION_FAILED'
          ? (sectionFailure?.failureCode ?? request.failureCode)
          : request.failureCode;
      await tx.documentGenerationRun.update({
        where: { id: current.id },
        data: { state: 'FAILED', failureCode },
      });
      await tx.documentGenerationSection.updateMany({
        where: { generationId: current.id, state: 'RUNNING' },
        data: { state: 'FAILED', failureCode },
      });
      await releaseDocumentReservations(tx, current);
    });
    return { recorded: true };
  }

  private requestedType(run: DocumentGenerationRun, requested: string) {
    if (!run.documentTypes.includes(requested)) throw dependencyMissing();
    return resolveDocumentTypes([requested])[0];
  }

  private operationKey(run: DocumentGenerationRun, type: string) {
    return `${run.projectId}:${run.operationId}:${type}`;
  }

  private contentId(draft: DocumentGenerationDraft) {
    return referenceHash([draft.operationKey, draft.sourceSnapshotId]);
  }

  private async readDraft(request: RenderRequest) {
    const run = await this.authorize(request);
    const type = this.requestedType(run, request.documentType);
    const draft = await this.prisma.documentGenerationDraft.findUnique({
      where: {
        projectId: run.projectId,
        type,
        operationKey: this.operationKey(run, type),
      },
    });
    if (
      !draft ||
      this.contentId(draft) !== request.contentId ||
      draft.sourceSnapshotId !== run.sourceSnapshotId
    )
      throw dependencyMissing();
    return { run, type, draft };
  }

  private published(
    tx: Prisma.TransactionClient,
    run: DocumentGenerationRun,
    type: string,
  ) {
    return tx.document.findFirst({
      where: {
        projectId: run.projectId,
        type,
        operationKey: this.operationKey(run, type),
      },
      select: { id: true, version: true },
    });
  }

  private origin(run: DocumentGenerationRun) {
    const {
      operationId,
      userId,
      companyId,
      regeneratedFromId,
      sectionId,
      replacementText,
    } = run;
    return {
      operationId,
      userId,
      companyId,
      regeneratedFromId: regeneratedFromId ?? undefined,
      sectionId: sectionId ?? undefined,
      replacementText: replacementText ?? undefined,
    };
  }

  private clearRenderLease(id: string, leaseToken: string) {
    return this.prisma.documentGenerationRender.updateMany({
      where: { id, leaseToken },
      data: { leaseToken: null, leaseUntil: null },
    });
  }

  private discardFiles(documentId: string) {
    return this.formats.discard([`${documentId}.pdf`, `${documentId}.docx`]);
  }

  private busy(leaseUntil: Date) {
    return new ReportStageRetryError(
      409,
      'STEP_BUSY',
      String(
        Math.max(1, Math.ceil((leaseUntil.getTime() - Date.now()) / 1000)),
      ),
    );
  }

  private async finishSection(
    run: DocumentGenerationRun,
    key: ReturnType<StagedReportGenerationService['sectionKey']>,
    leaseToken: string,
    usage: ModelUsage | undefined,
    section?: DocumentDraftSection,
    failureCode?: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      this.requirePhase(current, 'GENERATING');
      const changed = await tx.documentGenerationSection.updateMany({
        where: { ...key, leaseToken },
        data: {
          state: section ? 'COMPLETED' : 'FAILED',
          failureCode: failureCode ?? null,
          leaseToken: null,
          leaseUntil: null,
          section: section
            ? (JSON.parse(JSON.stringify(section)) as Prisma.InputJsonValue)
            : undefined,
          ...(usage && {
            modelCalls: { increment: 1 },
            unpricedCalls: {
              increment: usage.estimatedCostUsd === null ? 1 : 0,
            },
            inputTokens: { increment: usage.inputTokens },
            outputTokens: { increment: usage.outputTokens },
            estimatedCostUsd: { increment: usage.estimatedCostUsd ?? 0 },
          }),
        },
      });
      if (!changed.count) throw stopped();
      await this.setPhase(tx, current, 'GENERATING');
    });
  }

  private sectionFailure(error: unknown) {
    if (error instanceof LlmDocumentOutputError) {
      const code = 'INVALID_DOCUMENT_OUTPUT';
      return {
        code,
        error: new UnprocessableEntityException({
          code,
          message: 'The section model output failed validation.',
        }),
      };
    }
    if (
      error instanceof LlmAuthenticationError ||
      error instanceof LlmConfigurationError
    ) {
      const code = 'MODEL_CONFIGURATION';
      return {
        code,
        error: new BadRequestException({
          code,
          message: 'The model service configuration needs attention.',
        }),
      };
    }
    if (error instanceof LlmProviderUnavailableError) {
      const code = 'MODEL_UNAVAILABLE';
      return {
        code,
        error: new ReportStageRetryError(
          error.rateLimited ? 429 : 503,
          code,
          error.retryAfter,
        ),
      };
    }
    return { code: 'GENERATION_FAILED', error };
  }

  private sectionKey(run: DocumentGenerationRun, request: SectionReference) {
    return {
      generationId: run.id,
      type: request.documentType,
      sectionId: request.sectionId,
    };
  }

  private sectionPlan(
    run: DocumentGenerationRun,
    inputs: PreparedGeneration,
  ): SectionPlan['documents'] {
    return resolveDocumentTypes(run.documentTypes).map((documentType) => {
      const descriptors = this.generator.describeSections(
        inputs,
        documentType,
        run.sectionId ?? undefined,
      );
      if (!descriptors.length) throw dependencyMissing();
      return { documentType, sections: descriptors.map(({ id }) => id) };
    });
  }

  private async findRun(request: GenerationReference) {
    const run = await this.prisma.documentGenerationRun.findFirst({
      where: {
        id: request.generationId,
        projectId: request.projectId,
        operationId: request.operationId,
        workflowVersion: '2.0.0',
      },
    });
    if (!run)
      throw new ForbiddenException({
        code: 'GENERATION_SCOPE_MISMATCH',
        message: 'Generation operation is unavailable.',
      });
    if (run.attempt !== request.attempt) throw stopped();
    return run;
  }

  private async authorize(request: GenerationReference, state?: 'RUNNING') {
    const run = await this.findRun(request);
    if (state && run.state !== state) throw stopped();
    await this.assertAccess(run);
    return run;
  }

  private async assertAccess(
    run: DocumentGenerationRun,
    tx?: Prisma.TransactionClient,
  ) {
    const project = await this.projects.assertOwnership(
      run.projectId,
      run.userId,
      run.companyId ?? undefined,
      tx,
    );
    if (project.companyId !== run.companyId)
      throw new ForbiddenException({
        code: 'GENERATION_SCOPE_MISMATCH',
        message: 'Generation operation is unavailable.',
      });
  }

  private async readSnapshot(request: SnapshotReference) {
    const run = await this.authorize(request);
    if (run.sourceSnapshotId !== request.snapshotId) throw dependencyMissing();
    const inputs = await this.generator.loadInputs(
      run.projectId,
      request.snapshotId,
    );
    return { run, inputs };
  }

  private async lock(tx: Prisma.TransactionClient, run: DocumentGenerationRun) {
    await tx.$queryRaw`SELECT id FROM "DocumentGenerationRun" WHERE id = ${run.id} FOR UPDATE`;
    const current = await tx.documentGenerationRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    if (current.attempt !== run.attempt) throw stopped();
    return current;
  }

  private requirePhase(
    run: DocumentGenerationRun,
    prerequisite: DocumentGenerationPhase,
  ) {
    if (run.state !== 'RUNNING') throw stopped();
    if (phaseOrder.indexOf(run.phase) < phaseOrder.indexOf(prerequisite))
      throw dependencyMissing();
  }

  private async advance(
    run: DocumentGenerationRun,
    phase: DocumentGenerationPhase,
    replacePhase = false,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      if (current.state === 'COMPLETED') return;
      this.requirePhase(current, 'PREPARING');
      await this.setPhase(tx, current, phase, replacePhase);
    });
  }

  private async setPhase(
    tx: Prisma.TransactionClient,
    run: DocumentGenerationRun,
    phase: DocumentGenerationPhase,
    replacePhase = false,
  ) {
    await tx.documentGenerationRun.update({
      where: { id: run.id },
      data: {
        updatedAt: new Date(),
        phase:
          replacePhase ||
          phaseOrder.indexOf(run.phase) < phaseOrder.indexOf(phase)
            ? phase
            : undefined,
      },
    });
  }
}
