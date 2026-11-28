import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { client } from '@aikirun/client';
import { inMemoryTimerPriorityQueue } from '@aikirun/memory';
import { database, migrateApply, server } from '@aikirun/server';
import { worker } from '@aikirun/worker';
import { task, workflow } from '@aikirun/workflow';
import { serve } from 'srvx';
import { reportGenerationV2 } from '../src/report-generation-v2.workflow.js';
import { reportGenerationJobs } from '../src/report-generation-jobs.js';

const url = process.env.TEST_AIKI_DATABASE_URL;
if (!url)
  throw new Error(
    'TEST_AIKI_DATABASE_URL must point to a dedicated local *_test PostgreSQL database',
  );
const parsed = new URL(url);
if (
  !['127.0.0.1', 'localhost'].includes(parsed.hostname) ||
  !parsed.pathname.endsWith('_test')
) {
  throw new Error(
    'Use a dedicated local *_test database for Aiki integration tests',
  );
}

test(
  'SDK 0.45.1 persists a durable task retry and returns completed siblings from the checkpoint',
  { timeout: 55_000 },
  async () => {
    const db = { provider: 'pg', url } as const;
    await migrateApply({ db });
    const instance = server({
      db: database(db),
      timerPriorityQueue: inMemoryTimerPriorityQueue(),
    });
    const runtime = instance.runtime.start();
    const connection = client({ handler: instance.handler });
    const workCounts = new Map<string, number>();
    let inFlight = 0;
    let peakConcurrency = 0;
    const generate = task({
      name: 'test-independent-section',
      retry: { type: 'exponential', maxAttempts: 3, baseDelayMs: 250 },
      async handler(sectionId: string) {
        const call = (workCounts.get(sectionId) ?? 0) + 1;
        workCounts.set(sectionId, call);
        inFlight++;
        peakConcurrency = Math.max(peakConcurrency, inFlight);
        try {
          await delay(sectionId === 'b' ? 125 : 40);
          if (sectionId === 'b' && call === 1)
            throw new Error('fixture transient failure');
          return sectionId;
        } finally {
          inFlight--;
        }
      },
    });
    const operation = workflow({ name: 'neuraldocx-sdk-fixture' });
    const firstVersion = operation.v('1.0.0', {
      async handler() {
        return 'legacy';
      },
    });
    const secondVersion = operation.v('2.0.0', {
      async handler(run, input: string[]) {
        return Promise.all(
          input.map((sectionId) => generate.start(run, sectionId)),
        );
      },
    });
    const subscriber = worker({
      workflows: [firstVersion, secondVersion],
    }).start(connection);
    try {
      const reference = randomUUID();
      const start = secondVersion.with('reference.id', reference);
      const result = await start.start(connection, ['a', 'b', 'c']);
      const duplicate = await start.start(connection, ['a', 'b', 'c']);
      assert.equal(result.run.id, duplicate.run.id);
      const finished = await result.wait({ timeout: { seconds: 30 } });
      assert.equal(finished.success && finished.state.status, 'completed');
      if (finished.success && finished.state.status === 'completed') {
        assert.deepEqual(finished.state.output, ['a', 'b', 'c']);
      }
      assert(
        peakConcurrency > 1,
        'SDK executed independent tasks concurrently',
      );
      assert.deepEqual(Object.fromEntries(workCounts), { a: 1, b: 2, c: 1 });
      const legacy = await firstVersion.start(connection);
      const outcome = await legacy.wait({ timeout: { seconds: 15 } });
      assert(
        outcome.success &&
          outcome.state.status === 'completed' &&
          outcome.state.output === 'legacy',
      );
    } finally {
      await subscriber.stop();
      await runtime.stop();
    }
  },
);

test(
  'V2 bounds parallel generation, resumes after worker death, and retries rendering and a lost publication response',
  { timeout: 75_000 },
  async () => {
    const db = { provider: 'pg', url } as const;
    const instance = server({
      db: database(db),
      timerPriorityQueue: inMemoryTimerPriorityQueue(),
      runtime: {
        config: {
          daemons: {
            recoverOverdueOutboxEntries: {
              intervalMs: 100,
              claimIdleTimeoutMs: 2_000,
            },
          },
        },
      },
    });
    const endpoint = await serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: instance.handler,
    }).ready();
    assert(endpoint.url);
    const endpointOrigin = new URL(endpoint.url).origin;
    const runtime = instance.runtime.start();
    const connection = client({ handler: instance.handler });
    const generationId = randomUUID();
    let markHeld!: () => void;
    let releaseHeld!: () => void;
    const entered = new Promise<void>((resolve) => {
      markHeld = resolve;
    });
    const held = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    let active = 0;
    let peak = 0;
    let published = false;
    const calls: string[] = [];
    const sectionRequests = new Map<string, number>();
    const savedSections = new Set<string>();
    const modelCalls = new Map<string, number>();
    const api = await serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        assert.equal(
          request.headers.get('authorization'),
          'Bearer stage-fixture-token',
        );
        if (request.headers.get('x-generation-id') !== generationId) {
          // A previous test run may have left an interrupted fixture in this database.
          return Response.json(
            { code: 'GENERATION_SCOPE_MISMATCH' },
            { status: 403 },
          );
        }
        const stage = new URL(request.url).pathname.split('/').at(-1)!;
        const {
          sectionId = '',
          snapshotId,
          contextId,
          failureCode,
          attempt,
        } = (await request.json()) as {
          sectionId?: string;
          snapshotId?: string;
          contextId?: string;
          failureCode?: string;
          attempt: number;
        };
        calls.push(stage);
        switch (stage) {
          case 'prepare':
            return Response.json({ generationId });
          case 'snapshot':
            return Response.json({ snapshotId: 'snapshot-1' });
          case 'obligations':
            return Response.json({ obligationSetId: 'obligations-1' });
          case 'plan':
            return Response.json({
              documents: [
                {
                  documentType: 'model_card',
                  sections: ['a', 'b', 'c', 'd', 'e'],
                },
              ],
            });
          case 'section-context':
            assert.equal(snapshotId, 'snapshot-1');
            if (attempt === 2)
              return Response.json(
                { code: 'MODEL_CONFIGURATION' },
                { status: 422 },
              );
            return Response.json({ contextId: `context-${sectionId}` });
          case 'generate-section': {
            assert.equal(contextId, `context-${sectionId}`);
            const count = (sectionRequests.get(sectionId) ?? 0) + 1;
            sectionRequests.set(sectionId, count);
            if (!savedSections.has(sectionId)) {
              active++;
              peak = Math.max(peak, active);
              modelCalls.set(sectionId, (modelCalls.get(sectionId) ?? 0) + 1);
              try {
                await delay(70);
                if (sectionId === 'b' && count === 1)
                  return new Response(null, { status: 503 });
                savedSections.add(sectionId);
              } finally {
                active--;
              }
            }
            if (sectionId === 'c' && count === 1) {
              // Persist the section, then withhold its response until the worker is killed.
              markHeld();
              await held;
            }
            return Response.json({ sectionResultId: `section-${sectionId}` });
          }
          case 'validate':
            assert.equal(savedSections.size, 5);
            return Response.json({ validationId: 'validation-1' });
          case 'assemble':
            return Response.json({ contentId: 'draft-1' });
          case 'render':
            if (calls.filter((call) => call === 'render').length === 1)
              return new Response(null, { status: 503 });
            return Response.json({ renderId: 'render-1' });
          case 'finalize':
            if (!published) {
              published = true;
              return new Response(
                new ReadableStream({
                  start(controller) {
                    controller.error(new Error('Fixture response lost'));
                  },
                }),
              );
            }
            return Response.json({
              status: 'COMPLETED',
              documentId: 'document-1',
              version: 1,
            });
          case 'fail':
            assert.equal(failureCode, 'MODEL_CONFIGURATION');
            return Response.json({ recorded: true });
          default:
            return new Response(null, { status: 404 });
        }
      },
    }).ready();
    const startWorker = () =>
      spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          fileURLToPath(new URL('worker-process.ts', import.meta.url)),
        ],
        {
          env: {
            ...process.env,
            TEST_AIKI_SERVER_URL: endpointOrigin,
            API_INTERNAL_URL: api.url,
            AIKI_SERVICE_TOKEN: 'stage-fixture-token',
          },
          stdio: 'ignore',
        },
      );
    let running = startWorker();
    const input = {
      generationId,
      projectId: 'project-1',
      operationId: 'operation-1',
      attempt: 1,
      sectionConcurrency: 2,
      timeoutMs: 10_000,
      sectionAttempts: 3,
    };
    try {
      const handle = await reportGenerationV2.start(connection, input);
      await Promise.race([
        entered,
        delay(22_000, undefined, { ref: false }).then(() => {
          throw new Error('Worker did not reach the recovery checkpoint');
        }),
      ]);
      const exit = once(running, 'exit');
      running.kill('SIGKILL');
      assert.deepEqual(await exit, [null, 'SIGKILL']);
      releaseHeld();
      running = startWorker();

      const result = await handle.wait({ timeout: { seconds: 35 } });
      assert(
        result.success && result.state.status === 'completed',
        JSON.stringify(result),
      );
      assert.deepEqual(result.state.output, {
        generationId,
        documents: [{ documentId: 'document-1', version: 1 }],
      });
      assert.equal(peak, 2);
      assert.deepEqual(calls.slice(0, 4), [
        'prepare',
        'snapshot',
        'obligations',
        'plan',
      ]);
      assert.equal(sectionRequests.get('a'), 1);
      assert.equal(sectionRequests.get('b'), 2);
      assert.equal(sectionRequests.get('c'), 2);
      assert.deepEqual(Object.fromEntries([...modelCalls].sort()), {
        a: 1,
        b: 2,
        c: 1,
        d: 1,
        e: 1,
      });
      assert.equal(calls.filter((stage) => stage === 'render').length, 2);
      assert.equal(calls.filter((stage) => stage === 'finalize').length, 2);

      const terminal = await reportGenerationV2.start(connection, {
        ...input,
        attempt: 2,
      });
      const failure = await terminal.wait({ timeout: { seconds: 15 } });
      assert(failure.success && failure.state.status === 'failed');
      assert.equal(calls.filter((stage) => stage === 'fail').length, 1);
      assert.deepEqual(Object.fromEntries([...modelCalls].sort()), {
        a: 1,
        b: 2,
        c: 1,
        d: 1,
        e: 1,
      });
    } finally {
      releaseHeld();
      if (running.exitCode === null && running.signalCode === null) {
        const exit = once(running, 'exit');
        running.kill('SIGKILL');
        await exit;
      }
      await runtime.stop();
      await Promise.all([endpoint.close(true), api.close(true)]);
    }
  },
);

test(
  'private job routes pin V2 settings across duplicate starts and scope status and cancellation',
  { timeout: 25_000 },
  async () => {
    const instance = server({
      db: database({ provider: 'pg', url }),
      timerPriorityQueue: inMemoryTimerPriorityQueue(),
    });
    const connection = client({ handler: instance.handler });
    const policy = {
      sectionConcurrency: 2,
      sectionAttempts: 3,
      timeoutMs: 120_000,
    };
    const token = 'private-job-test-token';
    const handler = reportGenerationJobs(connection, token, policy);
    const changed = reportGenerationJobs(connection, token, {
      ...policy,
      sectionConcurrency: 1,
    });
    const reference = {
      generationId: randomUUID(),
      attempt: 1,
      projectId: 'project-1',
      operationId: 'operation-1',
    };
    const body = {
      ...reference,
      workflowVersion: '2.0.0',
      userId: 'test-user',
      companyId: 'test-company',
      documentTypes: ['model_card'],
    };
    const request = (suffix: string, input: object, auth = token) =>
      new Request(
        `http://private.example.invalid/jobs/report-generation${suffix}`,
        {
          method: 'POST',
          body: JSON.stringify(input),
          headers: {
            authorization: `Bearer ${auth}`,
            'content-type': 'application/json',
          },
        },
      );
    assert.equal(
      (await handler(request('', body, 'incorrect-token'))).status,
      401,
    );
    assert.equal(
      (await handler(request('', { ...body, attempt: 0 }))).status,
      400,
    );
    const missing = await handler(request('/status', reference));
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { code: 'RUN_NOT_FOUND' });

    const accepted = await handler(request('', body));
    assert.equal(accepted.status, 202);
    const receipt = await accepted.json();
    assert.equal(receipt.workflowVersion, '2.0.0');
    const duplicate = await changed(request('', body));
    assert.equal(duplicate.status, 202);
    assert.deepEqual(await duplicate.json(), receipt);
    const run = await reportGenerationV2.getHandleByReferenceId(
      connection,
      `${reference.generationId}:1`,
    );
    assert.deepEqual(run.run.input, { ...reference, ...policy });
    assert.equal(
      (await handler(request('', { ...body, projectId: 'wrong-tenant' })))
        .status,
      409,
    );
    assert.equal(
      (
        await handler(
          request('/status', {
            ...reference,
            operationId: 'different-operation',
          }),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await handler(
          request('/cancel', { ...reference, projectId: 'wrong-tenant' }),
        )
      ).status,
      404,
    );
    assert.equal(
      (await handler(request('/cancel', reference, 'incorrect-token'))).status,
      401,
    );
    assert.deepEqual(
      await (await handler(request('/status', reference))).json(),
      { ...receipt, state: 'active' },
    );
    assert.equal((await handler(request('/cancel', reference))).status, 204);
    assert.equal((await handler(request('/cancel', reference))).status, 204);
    assert.deepEqual(
      await (await handler(request('/status', reference))).json(),
      { ...receipt, state: 'cancelled' },
    );
  },
);
