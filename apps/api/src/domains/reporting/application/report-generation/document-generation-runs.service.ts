import type {
  DocumentDraftSection,
  DocumentGenerationRun as RunSummary,
} from '@complianx/contracts/ai-systems';
import type {
  GenerationReference,
  ReportGenerationReceipt,
} from '@complianx/contracts/report-generation';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type DocumentGenerationPhase,
  type DocumentGenerationRun,
} from '@prisma/client';
import { PrismaService } from '../../../../platform/database/prisma.service';
import { LlmDocumentOutputError } from '../../../../platform/ai/document-output';
import type {
  DraftGenerationControl,
  ModelUsage,
} from '../../../../platform/ai/llm.service';
import { ProjectsService } from '../../../ai-systems/application/projects/projects.service';
import { getDocumentDefinition } from './document-templates';
import { resolveDocumentTypes } from './document-types';
import {
  ReportGenerationQueueService,
  ReportQueueUnavailable,
  type ReportGenerationJob,
} from './report-generation-queue.service';

const activeStates = ['QUEUED', 'RUNNING'] as const;
const RUN_LEASE_MS = 6 * 60 * 1000;
const WORKER_CHECK_INTERVAL_MS = 30_000;
type RunScope = { projectId: string; companyId: string; userId: string };

function generationReference(run: DocumentGenerationRun): GenerationReference {
  const { id, projectId, operationId, attempt } = run;
  return { generationId: id, projectId, operationId, attempt };
}

export function documentReservationKey(
  operationKey: string,
  run: { id: string; attempt: number },
) {
  return `${operationKey}:${run.id}:${run.attempt}`;
}

export function releaseDocumentReservations(
  tx: Prisma.TransactionClient,
  run: DocumentGenerationRun,
) {
  return tx.documentQuotaReservation.updateMany({
    where: {
      status: 'ACTIVE',
      operationKey: {
        in: run.documentTypes.map((type) =>
          documentReservationKey(
            `${run.projectId}:${run.operationId}:${type}`,
            run,
          ),
        ),
      },
    },
    data: { status: 'RELEASED', releasedAt: new Date() },
  });
}

@Injectable()
export class DocumentGenerationRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly queue: ReportGenerationQueueService,
  ) {}

  async enqueue(
    job: ReportGenerationJob & { replacementText?: string },
    validate?: () => Promise<void>,
  ) {
    await this.projects.assertOwnership(
      job.projectId,
      job.userId,
      job.companyId,
    );
    const scope = {
      projectId_operationId: {
        projectId: job.projectId,
        operationId: job.operationId,
      },
    };
    const known = await this.prisma.documentGenerationRun.findUnique({
      where: scope,
    });
    if (!known) await validate?.();
    const documentTypes = resolveDocumentTypes(job.documentTypes);
    const run = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${job.projectId} FOR UPDATE`;
      const previous = await tx.documentGenerationRun.findUnique({
        where: scope,
      });
      if (previous) {
        if (
          previous.userId !== job.userId ||
          previous.companyId !== (job.companyId ?? null) ||
          previous.sectionId !== (job.sectionId ?? null) ||
          previous.replacementText !== (job.replacementText ?? null) ||
          previous.regeneratedFromId !== (job.regeneratedFromId ?? null) ||
          previous.documentTypes.join(',') !== documentTypes.join(',')
        ) {
          throw new ConflictException('This operation ID is already in use.');
        }
        return previous;
      }
      return tx.documentGenerationRun.create({
        data: {
          projectId: job.projectId,
          userId: job.userId,
          companyId: job.companyId,
          operationId: job.operationId,
          regeneratedFromId: job.regeneratedFromId,
          sectionId: job.sectionId,
          replacementText: job.replacementText,
          documentTypes,
          workflowVersion: this.queue.workflowVersion,
          totalSections: job.sectionId
            ? 1
            : documentTypes.reduce(
                (sum, type) =>
                  sum + getDocumentDefinition(type).sections.length,
                0,
              ),
        },
      });
    });
    return run.state === 'QUEUED' && !run.workerRunId
      ? this.dispatch(run)
      : this.receipt(run);
  }

  async list(
    projectId: string,
    userId: string,
    companyId: string,
  ): Promise<RunSummary[]> {
    await this.projects.assertOwnership(projectId, userId, companyId);
    await this.reconcileStalled({ projectId, companyId, userId });
    const runs = await this.prisma.documentGenerationRun.findMany({
      where: { projectId, companyId, userId },
      orderBy: { updatedAt: 'desc' },
      take: 12,
      include: {
        sections: {
          orderBy: [{ type: 'asc' }, { sectionId: 'asc' }],
          select: {
            type: true,
            sectionId: true,
            state: true,
            leaseUntil: true,
            modelCalls: true,
            unpricedCalls: true,
            inputTokens: true,
            outputTokens: true,
            estimatedCostUsd: true,
          },
        },
      },
    });
    const documents = await this.prisma.document.groupBy({
      where: {
        projectId,
        operationId: { in: runs.map(({ operationId }) => operationId) },
      },
      by: ['operationId'],
      _count: { _all: true },
    });
    const byOperation = new Map(
      documents.map((row) => [row.operationId, row._count._all]),
    );
    const now = Date.now();
    return runs.map((run) => {
      const sections = run.sections.map(
        ({ type, sectionId, state, leaseUntil }) => ({
          documentType: type,
          sectionId,
          state:
            state === 'RUNNING' &&
            (run.state !== 'RUNNING' ||
              !leaseUntil ||
              leaseUntil.getTime() <= now)
              ? ('PENDING' as const)
              : state,
        }),
      );
      const completedSections =
        run.state === 'COMPLETED'
          ? run.totalSections
          : sections.filter(({ state }) => state === 'COMPLETED').length;
      const failedSections = sections.filter(
        ({ state }) => state === 'FAILED',
      ).length;
      const runningSections = sections.filter(
        ({ state }) => state === 'RUNNING',
      ).length;
      const pendingSections = Math.max(
        0,
        run.totalSections -
          completedSections -
          failedSections -
          runningSections,
      );
      return {
        id: run.id,
        runId: run.workerRunId === run.id ? null : run.workerRunId,
        workflowVersion: run.workflowVersion === '2.0.0' ? '2.0.0' : '1.0.0',
        operationId: run.operationId,
        documentTypes: run.documentTypes,
        sectionId: run.sectionId,
        attempt: run.attempt,
        state: run.state,
        phase: run.phase,
        sections,
        completedSections,
        failedSections,
        runningSections,
        pendingSections,
        totalSections: run.totalSections,
        progress:
          run.state === 'COMPLETED'
            ? 100
            : Math.min(
                99,
                Math.round(
                  (100 * completedSections) / Math.max(1, run.totalSections),
                ),
              ),
        completedDocuments: byOperation.get(run.operationId) ?? 0,
        failureCode: run.failureCode,
        usage: {
          modelCalls: run.sections.reduce(
            (sum, row) => sum + row.modelCalls,
            0,
          ),
          inputTokens: run.sections.reduce(
            (sum, row) => sum + row.inputTokens,
            0,
          ),
          outputTokens: run.sections.reduce(
            (sum, row) => sum + row.outputTokens,
            0,
          ),
          estimatedCostUsd:
            run.sections.some((row) => row.modelCalls) &&
            run.sections.every((row) => !row.unpricedCalls)
              ? run.sections.reduce((sum, row) => sum + row.estimatedCostUsd, 0)
              : null,
        },
        updatedAt: run.updatedAt.toISOString(),
      };
    });
  }

  async retry(
    projectId: string,
    id: string,
    userId: string,
    companyId: string,
  ) {
    await this.projects.assertOwnership(projectId, userId, companyId);
    await this.reconcileStalled({ projectId, companyId, userId });
    const run = await this.prisma.$transaction(async (tx) => {
      const previous = await this.find(tx, projectId, id, userId, companyId);
      if (!['FAILED', 'CANCELLED'].includes(previous.state)) {
        throw new ConflictException('Only stopped generation can be retried.');
      }
      const retried = await tx.documentGenerationRun.updateMany({
        where: { id, state: previous.state, attempt: previous.attempt },
        data: {
          state: 'QUEUED',
          phase: 'QUEUED',
          attempt: { increment: 1 },
          workerRunId: null,
          workerCheckedAt: null,
          failureCode: null,
        },
      });
      if (!retried.count)
        throw new ConflictException(
          'The generation state changed. Refresh and try again.',
        );
      if (previous.workflowVersion === '2.0.0') {
        await tx.documentGenerationSection.updateMany({
          where: { generationId: id, state: { in: ['RUNNING', 'FAILED'] } },
          data: { state: 'PENDING', failureCode: null },
        });
        const exhausted = await tx.documentGenerationRender.findMany({
          where: { generationId: id, revision: 4, stale: true },
          select: { type: true },
        });
        if (exhausted.length) {
          await tx.documentGenerationRender.deleteMany({
            where: {
              generationId: id,
              type: { in: exhausted.map(({ type }) => type) },
              stale: true,
            },
          });
        }
      }
      return this.find(tx, projectId, id, userId, companyId);
    });
    return this.dispatch(run);
  }

  async cancel(
    projectId: string,
    id: string,
    userId: string,
    companyId: string,
  ) {
    await this.projects.assertOwnership(projectId, userId, companyId);
    const stopped = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      const run = await this.find(tx, projectId, id, userId, companyId);
      if (run.state === 'CANCELLED') return run;
      if (!activeStates.some((state) => state === run.state))
        throw new ConflictException('This generation has already stopped.');
      const published = await tx.document.count({
        where: { projectId, operationId: run.operationId },
      });
      if (published >= run.documentTypes.length)
        throw new ConflictException(
          'The requested documents have already been saved.',
        );
      const cancelled = await tx.documentGenerationRun.updateMany({
        where: { id, attempt: run.attempt, state: { in: [...activeStates] } },
        data: { state: 'CANCELLED', failureCode: null },
      });
      if (!cancelled.count)
        throw new ConflictException('This generation has already stopped.');
      await releaseDocumentReservations(tx, run);
      return run;
    });
    if (stopped.workflowVersion === '2.0.0') {
      // Local fencing and quota release have already committed. A late worker
      // request cannot save a result even if the cancel acknowledgement is lost.
      await this.queue
        .cancel(generationReference(stopped))
        .catch(() => undefined);
    }
  }

  async execute(
    job: ReportGenerationJob,
    generate: (
      run: DocumentGenerationRun,
      control: GenerationRunControl,
    ) => Promise<Array<{ id: string }>>,
  ) {
    const run = await this.prisma.documentGenerationRun.findFirst({
      where: {
        id: job.generationId,
        projectId: job.projectId,
        userId: job.userId,
        operationId: job.operationId,
        workflowVersion: '1.0.0',
      },
    });
    if (!run || !Number.isInteger(job.attempt)) throw new ForbiddenException();
    if (run.attempt !== job.attempt) return { documentIds: [] };
    const started = await this.prisma.documentGenerationRun.updateMany({
      where: { id: run.id, attempt: run.attempt, state: 'QUEUED' },
      data: { state: 'RUNNING', phase: 'PREPARING' },
    });
    if (!started.count) return { documentIds: [] };
    const runningAttempt = {
      id: run.id,
      attempt: run.attempt,
      state: 'RUNNING',
    } as const;
    const control = new GenerationRunControl(this.prisma, run);
    try {
      const documents = await generate(run, control);
      await this.prisma.documentGenerationRun.updateMany({
        where: runningAttempt,
        data: { state: 'COMPLETED' },
      });
      return { documentIds: documents.map(({ id }) => id) };
    } catch (error) {
      const failed = await this.prisma.documentGenerationRun.updateMany({
        where: runningAttempt,
        data: { state: 'FAILED', failureCode: this.failureCode(error) },
      });
      if (!failed.count) return { documentIds: [] };
      throw error;
    }
  }

  private async dispatch(run: DocumentGenerationRun) {
    const dispatching = {
      id: run.id,
      attempt: run.attempt,
      state: 'QUEUED',
    } as const;
    // Reserve one dispatch per attempt before calling the worker. The local
    // run ID supplies a receipt if a second request arrives before Aiki responds.
    const claimed = await this.prisma.documentGenerationRun.updateMany({
      where: { ...dispatching, workerRunId: null },
      data: { workerRunId: run.id },
    });
    if (!claimed.count) return this.receipt(run);
    try {
      return await this.submit(run);
    } catch (error) {
      if (
        run.workflowVersion === '2.0.0' &&
        !(error instanceof ReportQueueUnavailable && error.rejected)
      ) {
        // The worker may have accepted the request before the connection failed.
        // The generation ID is a provisional receipt until the same reference is reconciled.
        return this.receipt(run);
      }
      const failed = await this.prisma.documentGenerationRun.updateMany({
        where: { ...dispatching, workerRunId: run.id },
        data: { state: 'FAILED', failureCode: 'QUEUE_UNAVAILABLE' },
      });
      if (failed.count) throw error;
      return this.receipt(run);
    }
  }

  private async submit(run: DocumentGenerationRun) {
    const receipt = await this.queue.enqueue({
      ...generationReference(run),
      userId: run.userId,
      companyId: run.companyId ?? undefined,
      documentTypes: run.documentTypes,
      regeneratedFromId: run.regeneratedFromId ?? undefined,
      sectionId: run.sectionId ?? undefined,
      ...(run.workflowVersion === '2.0.0'
        ? { workflowVersion: '2.0.0' as const }
        : {}),
    });
    await this.attachReceipt(run, receipt);
    return receipt;
  }

  private attachReceipt(
    run: DocumentGenerationRun,
    receipt: ReportGenerationReceipt,
  ) {
    return this.prisma.documentGenerationRun.updateMany({
      where: {
        id: run.id,
        attempt: run.attempt,
        OR: [{ workerRunId: null }, { workerRunId: { not: receipt.runId } }],
      },
      data: { workerRunId: receipt.runId },
    });
  }

  private receipt(run: DocumentGenerationRun) {
    return { runId: run.workerRunId ?? run.id, operationId: run.operationId };
  }

  private async find(
    tx: Prisma.TransactionClient,
    projectId: string,
    id: string,
    userId: string,
    companyId: string,
  ) {
    const run = await tx.documentGenerationRun.findFirst({
      where: { id, projectId, userId, companyId },
    });
    if (!run) throw new NotFoundException('Generation run not found');
    return run;
  }

  private async reconcileStalled(scope: RunScope) {
    const active = { ...scope, state: { in: [...activeStates] } };
    const now = new Date();
    const cutoff = new Date(now.getTime() - WORKER_CHECK_INTERVAL_MS);
    const legacy = {
      ...active,
      workflowVersion: '1.0.0',
      updatedAt: { lt: new Date(now.getTime() - RUN_LEASE_MS) },
    };
    await this.prisma.$transaction(async (tx) => {
      const runs = await tx.documentGenerationRun.findMany({
        where: legacy,
        orderBy: { id: 'asc' },
      });
      for (const run of runs) {
        const expired = await tx.documentGenerationRun.updateMany({
          where: { ...legacy, id: run.id, attempt: run.attempt },
          data: { state: 'FAILED', failureCode: 'WORKER_INTERRUPTED' },
        });
        if (expired.count) await releaseDocumentReservations(tx, run);
      }
    });
    const stale = {
      ...active,
      workflowVersion: '2.0.0',
      updatedAt: { lt: cutoff },
      OR: [{ workerCheckedAt: null }, { workerCheckedAt: { lt: cutoff } }],
    };
    const runs = await this.prisma.documentGenerationRun.findMany({
      where: stale,
      orderBy: { updatedAt: 'asc' },
      take: 4,
    });
    await Promise.all(
      runs.map(async (run) => {
        const claimed = await this.prisma.documentGenerationRun.updateMany({
          where: {
            ...stale,
            id: run.id,
            attempt: run.attempt,
            updatedAt: run.updatedAt,
          },
          data: { workerCheckedAt: now, updatedAt: run.updatedAt },
        });
        if (claimed.count) await this.reconcileWorker(run);
      }),
    );
  }

  private async reconcileWorker(run: DocumentGenerationRun) {
    let remote: Awaited<ReturnType<ReportGenerationQueueService['status']>>;
    try {
      remote = await this.queue.status(generationReference(run));
      if (remote?.state === 'active') {
        await this.attachReceipt(run, remote);
        return;
      }
      if (!remote && run.state === 'QUEUED') {
        await this.submit(run);
        return;
      }
    } catch {
      // A network or worker outage does not prove that a durable run was lost.
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      const stopped = await tx.documentGenerationRun.updateMany({
        where: {
          id: run.id,
          attempt: run.attempt,
          state: run.state,
          updatedAt: run.updatedAt,
        },
        data: {
          workerRunId: remote?.runId,
          state: remote?.state === 'cancelled' ? 'CANCELLED' : 'FAILED',
          failureCode:
            remote?.state === 'cancelled' ? null : 'WORKER_INTERRUPTED',
        },
      });
      if (!stopped.count) return;
      await tx.documentGenerationSection.updateMany({
        where: { generationId: run.id, state: 'RUNNING' },
        data: { state: 'PENDING' },
      });
      await releaseDocumentReservations(tx, run);
    });
  }

  private failureCode(error: unknown) {
    if (error instanceof LlmDocumentOutputError)
      return 'INVALID_DOCUMENT_OUTPUT';
    if (error instanceof HttpException) {
      const response = error.getResponse();
      if (typeof response === 'object' && 'code' in response) {
        if (
          response.code === 'READINESS_BLOCKED' ||
          response.code === 'PAYWALL'
        ) {
          return response.code;
        }
      }
    }
    return 'GENERATION_FAILED';
  }
}

export class GenerationRunControl {
  readonly sourceSnapshotId: string | null;
  private readonly attempt: { id: string; attempt: number; state: 'RUNNING' };

  constructor(
    private readonly prisma: PrismaService,
    run: Pick<DocumentGenerationRun, 'id' | 'attempt' | 'sourceSnapshotId'>,
  ) {
    this.sourceSnapshotId = run.sourceSnapshotId;
    this.attempt = { id: run.id, attempt: run.attempt, state: 'RUNNING' };
  }

  reservationKey(operationKey: string) {
    return documentReservationKey(operationKey, this.attempt);
  }

  async touch(
    tx: Prisma.TransactionClient = this.prisma,
    phase?: DocumentGenerationPhase,
    sourceSnapshotId?: string,
  ) {
    const updated = await tx.documentGenerationRun.updateMany({
      where: this.attempt,
      data: { updatedAt: new Date(), phase, sourceSnapshotId },
    });
    if (!updated.count)
      throw new ConflictException('This generation attempt stopped.');
  }

  async pinSnapshot(
    tx: Prisma.TransactionClient,
    candidate: string,
    phase?: DocumentGenerationPhase,
  ) {
    await this.touch(tx, phase);
    const { sourceSnapshotId } =
      await tx.documentGenerationRun.findUniqueOrThrow({
        where: { id: this.attempt.id },
        select: { sourceSnapshotId: true },
      });
    if (sourceSnapshotId) return sourceSnapshotId;
    await this.touch(tx, undefined, candidate);
    return candidate;
  }

  forDocument(
    type: string,
    provenance: Pick<
      DocumentDraftSection,
      'sourceSnapshotId' | 'modelId' | 'promptVersion'
    >,
  ): DraftGenerationControl {
    return {
      checkActive: () => this.touch(),
      load: async (sectionId) => {
        const saved = await this.prisma.documentGenerationSection.findUnique({
          where: {
            generationId_type_sectionId: {
              generationId: this.attempt.id,
              type,
              sectionId,
            },
          },
          select: { section: true },
        });
        return saved?.section as DocumentDraftSection | null | undefined;
      },
      save: (section) =>
        this.prisma.$transaction(async (tx) => {
          await this.touch(tx);
          const generationId = this.attempt.id;
          const sectionId = section.id;
          const content = {
            ...section,
            ...provenance,
            generatedAt: new Date().toISOString(),
          };
          await tx.documentGenerationSection.upsert({
            where: {
              generationId_type_sectionId: { generationId, type, sectionId },
            },
            create: {
              generationId,
              type,
              sectionId,
              section: content,
              state: 'COMPLETED',
            },
            update: { section: content, state: 'COMPLETED' },
          });
          return content;
        }),
      recordUsage: (sectionId, usage) =>
        this.recordUsage(type, sectionId, usage),
    };
  }

  private async recordUsage(
    type: string,
    sectionId: string,
    usage: ModelUsage,
  ) {
    const generationId = this.attempt.id;
    const cost = usage.estimatedCostUsd ?? 0;
    const unpriced = usage.estimatedCostUsd === null ? 1 : 0;
    await this.prisma.documentGenerationSection.upsert({
      where: { generationId_type_sectionId: { generationId, type, sectionId } },
      create: {
        generationId,
        type,
        sectionId,
        modelCalls: 1,
        unpricedCalls: unpriced,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        estimatedCostUsd: cost,
      },
      update: {
        modelCalls: { increment: 1 },
        unpricedCalls: { increment: unpriced },
        inputTokens: { increment: usage.inputTokens },
        outputTokens: { increment: usage.outputTokens },
        estimatedCostUsd: { increment: cost },
      },
    });
  }
}
