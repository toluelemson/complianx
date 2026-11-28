import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isReportGenerationJob,
  isReportGenerationReceipt,
  isSectionPlan,
  isSnapshotResult,
} from '@complianx/contracts/report-generation';
import {
  InternalReportClient,
  TransientInternalError,
} from './clients/internal-api.client.js';
import { reportGenerationV1 } from './report-generation.workflow.js';

const job = {
  projectId: 'project-1',
  userId: 'owner-1',
  operationId: 'operation-1',
};
const headers = { 'content-type': 'application/json' };
const endpoint = 'http://api.example.invalid';

test('recognizes both legacy and application-tracked V1 work', () => {
  assert.equal(reportGenerationV1.name, 'report-generation');
  assert.equal(reportGenerationV1.versionId, '1.0.0');
  assert(isReportGenerationJob(job));
  assert(
    isReportGenerationJob({
      ...job,
      generationId: 'run-1',
      attempt: 1,
      documentTypes: ['model_card'],
    }),
  );
  for (const invalid of [
    null,
    { ...job, attempt: 1 },
    { ...job, generationId: 'run-1', attempt: 0 },
    { ...job, documentTypes: [null] },
    { ...job, projectId: '\nproject' },
  ])
    assert.equal(isReportGenerationJob(invalid), false);
});

test('requires a generation ID and attempt for V2 submissions', () => {
  const v2 = { ...job, workflowVersion: '2.0.0' };
  assert(!isReportGenerationJob(v2));
  assert(
    isReportGenerationJob({ ...v2, generationId: 'generation-1', attempt: 1 }),
  );
  assert(
    !isReportGenerationJob({ ...v2, generationId: 'generation-1', attempt: 0 }),
  );
  assert(!isReportGenerationJob({ ...v2, workflowVersion: 'latest' }));
});

test('rejects application data that is not part of a V2 checkpoint receipt', () => {
  assert(isSnapshotResult({ snapshotId: 'snapshot-1' }));
  assert(
    !isSnapshotResult({
      snapshotId: 'snapshot-1',
      content: 'fixture private text',
    }),
  );
  assert(
    isSectionPlan({
      documents: [
        { documentType: 'model_card', sections: ['system_overview'] },
      ],
    }),
  );
  assert(
    !isSectionPlan({
      documents: [
        {
          documentType: 'model_card',
          sections: ['system_overview'],
          content: 'fixture private text',
        },
      ],
    }),
  );
});

test('V1 still sends the original body to the original endpoint and returns no output', async () => {
  const api = new InternalReportClient(
    endpoint,
    'fixture-token',
    async (url, options) => {
      assert.equal(
        String(url),
        endpoint + '/api/internal/aiki/report-generation',
      );
      assert.equal(options?.body, JSON.stringify(job));
      assert.equal(
        new Headers(options?.headers).get('authorization'),
        'Bearer fixture-token',
      );
      assert.equal(options?.signal, undefined);
      return new Response('{}', { status: 201, headers });
    },
  );
  assert.equal(await api.generateV1(job), undefined);
});

test('stages validate responses, set a timeout and propagate correlation without logging response text', async () => {
  const input = { generationId: 'run-1' };
  const api = new InternalReportClient(
    endpoint,
    'fixture-token',
    async (url, options) => {
      assert.equal(
        String(url),
        endpoint + '/api/internal/aiki/report-generation/v2/prepare',
      );
      assert.equal(
        new Headers(options?.headers).get('x-generation-id'),
        input.generationId,
      );
      assert(options?.signal instanceof AbortSignal);
      return Response.json({
        runId: 'workflow-1',
        operationId: job.operationId,
      });
    },
  );
  const call = (client: InternalReportClient) =>
    client.stage('prepare', input, isReportGenerationReceipt, 2_500);
  assert.deepEqual(await call(api), {
    ok: true,
    value: { runId: 'workflow-1', operationId: job.operationId },
  });
  assert.deepEqual(
    await call(
      new InternalReportClient(endpoint, 'fixture-token', async () =>
        Response.json({ private: 'ignored' }),
      ),
    ),
    { ok: false, code: 'INTERNAL_CONTRACT' },
  );
});

test('only transient HTTP and transport failures are thrown for task retry', async () => {
  const makeCall = (fetcher: typeof fetch) =>
    new InternalReportClient(endpoint, 'fixture-token', fetcher).stage(
      'generate-section',
      { generationId: 'run-1' },
      isReportGenerationReceipt,
      1_000,
    );
  assert.deepEqual(
    await makeCall(async () =>
      Response.json(
        { code: 'PAYWALL', message: 'private response' },
        { status: 400 },
      ),
    ),
    { ok: false, code: 'PAYWALL' },
  );
  assert.deepEqual(
    await makeCall(
      async () =>
        new Response('', { status: 429, headers: { 'retry-after': '121' } }),
    ),
    { ok: false, code: 'UPSTREAM_RATE_LIMITED' },
  );
  await assert.rejects(
    makeCall(async () => Response.json({ code: 'STEP_BUSY' }, { status: 409 })),
    TransientInternalError,
  );
  await assert.rejects(
    makeCall(async () => new Response('', { status: 503 })),
    TransientInternalError,
  );
  await assert.rejects(
    makeCall(async () => {
      throw new Error('private payload');
    }),
    {
      name: 'TransientInternalError',
      message: 'Internal generation service did not respond',
    },
  );
});
