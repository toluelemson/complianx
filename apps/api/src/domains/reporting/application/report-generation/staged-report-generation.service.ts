import type { DocumentDraftSection } from '@complianx/contracts/ai-systems';
import type {
  ContextResult,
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
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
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
  type DocumentSectionContext,
  type DraftSectionDescriptor,
  type ModelUsage,
} from '../../../../platform/ai/llm.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import { MonetizationService } from '../../../subscriptions/application/monetization.service';
import { canonicalizeManifest } from '../readiness-report/compliance-package-manifest';
import {
  documentReservationKey,
  GenerationRunControl,
} from './document-generation-runs.service';
import { DOCUMENT_SPECS, resolveDocumentTypes } from './document-types';
import { GeneratorService, type PreparedGeneration } from './generator.service';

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

type PersistedContext = {
  descriptor: DraftSectionDescriptor;
  focus: DocumentSectionContext;
};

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly generator: GeneratorService,
    private readonly monetization: MonetizationService,
    private readonly llm: LlmService,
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
      await tx.documentGenerationSection.createMany({
        data: documents.flatMap(({ documentType, sections }) =>
          sections.map((sectionId) => ({
            generationId: current.id,
            type: documentType,
            sectionId,
          })),
        ),
        skipDuplicates: true,
      });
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

  private async authorize(request: GenerationReference, state?: 'RUNNING') {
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
    if (run.attempt !== request.attempt || (state && run.state !== state))
      throw stopped();
    const project = await this.projects.assertOwnership(
      run.projectId,
      run.userId,
      run.companyId ?? undefined,
    );
    if (project.companyId !== run.companyId)
      throw new ForbiddenException({
        code: 'GENERATION_SCOPE_MISMATCH',
        message: 'Generation operation is unavailable.',
      });
    return run;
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
  ) {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, run);
      if (current.state === 'COMPLETED') return;
      this.requirePhase(current, 'PREPARING');
      await this.setPhase(tx, current, phase);
    });
  }

  private async setPhase(
    tx: Prisma.TransactionClient,
    run: DocumentGenerationRun,
    phase: DocumentGenerationPhase,
  ) {
    await tx.documentGenerationRun.update({
      where: { id: run.id },
      data: {
        updatedAt: new Date(),
        phase:
          phaseOrder.indexOf(run.phase) < phaseOrder.indexOf(phase)
            ? phase
            : undefined,
      },
    });
  }
}
