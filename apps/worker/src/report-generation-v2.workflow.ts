import {
  task,
  TaskFailedError,
  WorkflowRunSuspendedError,
} from '@aikirun/workflow';
import {
  isContentResult,
  isContextResult,
  isFailureResult,
  isFinalizationResult,
  isRenderingResult,
  isValidationResult,
  type AssemblyRequest,
  type FailureRequest,
  type FinalizeRequest,
  type FinalizedDocument,
  type RenderRequest,
  isGenerationPreparation,
  isObligationResult,
  isSectionPlan,
  isSectionResult,
  isSnapshotResult,
  type ContextResult,
  type GenerationReference,
  type ObligationResult,
  type SectionReference,
  type SnapshotReference,
} from '@complianx/contracts/report-generation';
import {
  workerInternalApi,
  type InternalResult,
} from './clients/internal-api.client.js';
import { reportGeneration } from './report-generation.workflow.js';

export type ReportGenerationV2Input = GenerationReference & {
  sectionConcurrency: number;
  timeoutMs: number;
  sectionAttempts: number;
};

type Timed<T> = T & { timeoutMs: number };

const retry = {
  type: 'exponential',
  maxAttempts: 3,
  baseDelayMs: 1_000,
  maxDelayMs: 8_000,
} as const;

const prepareGeneration = task({
  name: 'prepare-generation',
  retry,
  handler({ timeoutMs, ...input }: Timed<GenerationReference>) {
    return workerInternalApi().stage(
      'prepare',
      input,
      isGenerationPreparation,
      timeoutMs,
    );
  },
});

const createSnapshot = task({
  name: 'create-input-snapshot',
  retry,
  handler({ timeoutMs, ...input }: Timed<GenerationReference>) {
    return workerInternalApi().stage(
      'snapshot',
      input,
      isSnapshotResult,
      timeoutMs,
    );
  },
});

const resolveObligations = task({
  name: 'resolve-obligations',
  retry,
  handler({ timeoutMs, ...input }: Timed<SnapshotReference>) {
    return workerInternalApi().stage(
      'obligations',
      input,
      isObligationResult,
      timeoutMs,
    );
  },
});

const planSections = task({
  name: 'plan-sections',
  retry,
  handler({
    timeoutMs,
    ...input
  }: Timed<SnapshotReference & ObligationResult>) {
    return workerInternalApi().stage('plan', input, isSectionPlan, timeoutMs);
  },
});

const retrieveSectionContext = task({
  name: 'retrieve-section-context',
  retry,
  handler({ timeoutMs, ...input }: Timed<SectionReference>) {
    return workerInternalApi().stage(
      'section-context',
      input,
      isContextResult,
      timeoutMs,
    );
  },
});

const generateSection = task({
  name: 'generate-section',
  retry,
  handler({ timeoutMs, ...input }: Timed<SectionReference & ContextResult>) {
    return workerInternalApi().stage(
      'generate-section',
      input,
      isSectionResult,
      timeoutMs,
    );
  },
});

const validateSections = task({
  name: 'validate-sections',
  retry,
  handler({ timeoutMs, ...input }: Timed<SnapshotReference>) {
    return workerInternalApi().stage(
      'validate',
      input,
      isValidationResult,
      timeoutMs,
    );
  },
});

const assembleDocument = task({
  name: 'assemble-document',
  retry: { ...retry, maxAttempts: 2 },
  handler({ timeoutMs, ...input }: Timed<AssemblyRequest>) {
    return workerInternalApi().stage(
      'assemble',
      input,
      isContentResult,
      timeoutMs,
    );
  },
});

const renderDocument = task({
  name: 'render-document',
  retry,
  handler({ timeoutMs, ...input }: Timed<RenderRequest>) {
    return workerInternalApi().stage(
      'render',
      input,
      isRenderingResult,
      timeoutMs,
    );
  },
});

const finalizeDocument = task({
  name: 'finalize-document',
  retry,
  handler({ timeoutMs, ...input }: Timed<FinalizeRequest>) {
    return workerInternalApi().stage(
      'finalize',
      input,
      isFinalizationResult,
      timeoutMs,
    );
  },
});

const recordFailure = task({
  name: 'record-generation-failure',
  retry: { ...retry, maxAttempts: 5 },
  handler({ timeoutMs, ...input }: Timed<FailureRequest>) {
    return workerInternalApi().stage('fail', input, isFailureResult, timeoutMs);
  },
});

class StopGeneration extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function completed<T>(result: InternalResult<T>) {
  if (!result.ok) throw new StopGeneration(result.code);
  return result.value;
}

async function completeBatch<T>(pending: Promise<InternalResult<T>>[]) {
  const outcomes = await Promise.allSettled(pending);
  // A suspension is SDK control flow. Let Aiki resume the retry before deciding
  // whether this batch failed, even if another result is already terminal.
  const suspension = outcomes.find(
    (outcome) =>
      outcome.status === 'rejected' &&
      outcome.reason instanceof WorkflowRunSuspendedError,
  );
  if (suspension?.status === 'rejected') throw suspension.reason;
  return outcomes.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return completed(outcome.value);
  });
}

export const reportGenerationV2 = reportGeneration.v('2.0.0', {
  retry: { type: 'never' },
  async handler(
    run,
    {
      sectionConcurrency,
      sectionAttempts,
      ...reference
    }: ReportGenerationV2Input,
  ) {
    let failureCode = 'PREPARATION_FAILED';
    try {
      const prepared = completed(await prepareGeneration.start(run, reference));
      if (prepared.generationId !== reference.generationId)
        throw new StopGeneration('INTERNAL_CONTRACT');
      failureCode = 'SNAPSHOT_FAILED';
      const snapshot = {
        ...reference,
        ...completed(await createSnapshot.start(run, reference)),
      };
      failureCode = 'SECTION_PLAN_FAILED';
      const obligations = completed(
        await resolveObligations.start(run, snapshot),
      );
      const plan = completed(
        await planSections.start(run, { ...snapshot, ...obligations }),
      );
      const sections = plan.documents.flatMap(({ documentType, sections }) =>
        sections.map((sectionId) => ({ ...snapshot, documentType, sectionId })),
      );
      const generate = generateSection.with('retry', {
        ...retry,
        maxAttempts: sectionAttempts,
      });
      for (
        let offset = 0;
        offset < sections.length;
        offset += sectionConcurrency
      ) {
        const batch = sections.slice(offset, offset + sectionConcurrency);
        failureCode = 'SECTION_CONTEXT_FAILED';
        const contexts = await completeBatch(
          batch.map((input) => retrieveSectionContext.start(run, input)),
        );
        failureCode = 'SECTION_GENERATION_FAILED';
        await completeBatch(
          batch.map((input, index) =>
            generate.start(run, { ...input, ...contexts[index] }),
          ),
        );
      }
      failureCode = 'DOCUMENT_VALIDATION_FAILED';
      const validation = completed(await validateSections.start(run, snapshot));
      const documents: FinalizedDocument[] = [];
      for (const { documentType } of plan.documents) {
        failureCode = 'ASSEMBLY_FAILED';
        const content = completed(
          await assembleDocument.start(run, {
            ...snapshot,
            ...validation,
            documentType,
          }),
        );
        for (let revision = 1; revision <= 4; revision++) {
          const input = { ...reference, ...content, documentType, revision };
          failureCode = 'RENDER_FAILED';
          const rendered = completed(await renderDocument.start(run, input));
          failureCode = 'FINALIZATION_FAILED';
          const published = completed(
            await finalizeDocument.start(run, { ...input, ...rendered }),
          );
          if (published.status === 'COMPLETED') {
            documents.push({
              documentId: published.documentId,
              version: published.version,
            });
            break;
          }
          if (revision === 4) throw new StopGeneration('RENDER_CONFLICT');
        }
      }
      return { generationId: reference.generationId, documents };
    } catch (error) {
      if (
        !(error instanceof StopGeneration) &&
        !(error instanceof TaskFailedError)
      )
        throw error;
      const code = error instanceof StopGeneration ? error.code : failureCode;
      completed(
        await recordFailure.start(run, { ...reference, failureCode: code }),
      );
      throw new StopGeneration(code);
    }
  },
});
