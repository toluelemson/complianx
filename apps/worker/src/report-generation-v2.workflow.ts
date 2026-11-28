import { task } from '@aikirun/workflow';
import {
  isContextResult,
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

function completed<T>(result: InternalResult<T>) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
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
    completed(await prepareGeneration.start(run, reference));
    const snapshot = {
      ...reference,
      ...completed(await createSnapshot.start(run, reference)),
    };
    const obligations = completed(
      await resolveObligations.start(run, snapshot),
    );
    const plan = completed(
      await planSections.start(run, { ...snapshot, ...obligations }),
    );
    const sections = plan.documents.flatMap(({ documentType, sections }) =>
      sections.map((sectionId) => ({ ...snapshot, documentType, sectionId })),
    );
    const results = [];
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
      const contexts = await Promise.all(
        batch.map((input) => retrieveSectionContext.start(run, input)),
      );
      const generated = await Promise.all(
        batch.map((input, index) =>
          generate.start(run, { ...input, ...completed(contexts[index]) }),
        ),
      );
      results.push(...generated.map(completed));
    }
    return { generationId: reference.generationId, sections: results };
  },
});
