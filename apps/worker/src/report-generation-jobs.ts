import { timingSafeEqual } from 'node:crypto';
import type { Client } from '@aikirun/client';
import {
  isGenerationReference,
  isRecord,
  isReportGenerationJob,
  type GenerationReference,
  type ReportGenerationReceipt,
  type ReportGenerationWorkerStatus,
} from '@complianx/contracts/report-generation';
import {
  reportGenerationV2,
  type ReportGenerationV2Input,
} from './report-generation-v2.workflow.js';
import { reportGenerationV1 } from './report-generation.workflow.js';

type GenerationPolicy = Omit<
  ReportGenerationV2Input,
  keyof GenerationReference
>;
const jobPath = '/jobs/report-generation';

function referenceId({ generationId, attempt }: GenerationReference) {
  return `${generationId}:${attempt}`;
}

function matchesScope(value: unknown, reference: GenerationReference) {
  return (
    isGenerationReference(value) &&
    value.generationId === reference.generationId &&
    value.projectId === reference.projectId &&
    value.operationId === reference.operationId &&
    value.attempt === reference.attempt
  );
}

export function reportGenerationJobs(
  connection: Client,
  token: string,
  policy: GenerationPolicy,
) {
  const authorization = Buffer.from(`Bearer ${token}`);
  return async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (
      request.method !== 'POST' ||
      (path !== jobPath &&
        path !== `${jobPath}/status` &&
        path !== `${jobPath}/cancel`)
    ) {
      return new Response('Not found', { status: 404 });
    }
    const supplied = Buffer.from(request.headers.get('authorization') ?? '');
    if (
      supplied.length !== authorization.length ||
      !timingSafeEqual(supplied, authorization)
    ) {
      return new Response('Unauthorized', { status: 401 });
    }
    const input: unknown = await request.json().catch(() => null);
    try {
      if (path === jobPath) {
        if (!isReportGenerationJob(input))
          return new Response('Invalid generation request', { status: 400 });
        if (input.workflowVersion === '2.0.0') {
          if (!isGenerationReference(input))
            return new Response('Invalid generation reference', {
              status: 400,
            });
          const { generationId, projectId, operationId, attempt } = input;
          const reference = { generationId, projectId, operationId, attempt };
          const handle = await reportGenerationV2
            .with('reference.id', referenceId(reference))
            .with('reference.conflictPolicy', 'return_existing')
            .start(connection, { ...reference, ...policy });
          if (!matchesScope(handle.run.input, reference))
            return new Response('Generation scope conflict', { status: 409 });
          const receipt: ReportGenerationReceipt = {
            runId: handle.run.id,
            operationId,
            workflowVersion: '2.0.0',
          };
          return Response.json(receipt, { status: 202 });
        }

        const handle = await reportGenerationV1
          .with(
            'reference.id',
            input.generationId
              ? `${input.generationId}:${input.attempt}`
              : `${input.projectId}:${input.operationId}`,
          )
          .start(connection, input);
        const receipt: ReportGenerationReceipt = {
          runId: handle.run.id,
          operationId: input.operationId,
        };
        return Response.json(receipt, { status: 202 });
      }

      if (!isGenerationReference(input))
        return new Response('Invalid generation reference', { status: 400 });
      const handle = await reportGenerationV2
        .getHandleByReferenceId(connection, referenceId(input))
        .catch((error: unknown) => {
          if (isRecord(error) && error.code === 'NOT_FOUND') return null;
          throw error;
        });
      if (!handle || !matchesScope(handle.run.input, input))
        return Response.json({ code: 'RUN_NOT_FOUND' }, { status: 404 });
      const status = handle.run.state.status;
      const state =
        status === 'cancelled' || status === 'completed' || status === 'failed'
          ? status
          : 'active';
      if (path === `${jobPath}/cancel`) {
        if (state === 'active') await handle.cancel('Cancelled in Neuraldocx');
        return new Response(null, { status: 204 });
      }
      const result: ReportGenerationWorkerStatus = {
        runId: handle.run.id,
        state,
        operationId: input.operationId,
        workflowVersion: '2.0.0',
      };
      return Response.json(result);
    } catch {
      return Response.json({ code: 'WORKER_UNAVAILABLE' }, { status: 503 });
    }
  };
}
