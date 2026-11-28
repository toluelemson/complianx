import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { client } from '@aikirun/client';
import { inMemoryTimerPriorityQueue } from '@aikirun/memory';
import { database, migrateApply, server } from '@aikirun/server';
import { worker } from '@aikirun/worker';
import { task, workflow } from '@aikirun/workflow';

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
  'V2 executes the preparation and section graph with bounded concurrency',
  { timeout: 50_000 },
  async () => {
    const { reportGenerationV2 } = await import(
      '../src/report-generation-v2.workflow.js'
    );
    const db = { provider: 'pg', url } as const;
    const instance = server({
      db: database(db),
      timerPriorityQueue: inMemoryTimerPriorityQueue(),
    });
    const runtime = instance.runtime.start();
    const connection = client({ handler: instance.handler });
    const fixtureUrl = 'http://private-api.example.invalid';
    const originalFetch = globalThis.fetch;
    process.env.API_INTERNAL_URL = fixtureUrl;
    process.env.AIKI_SERVICE_TOKEN = 'stage-fixture-token';
    let active = 0;
    let peak = 0;
    const calls: string[] = [];
    globalThis.fetch = async (target, init) => {
      assert(String(target).startsWith(fixtureUrl));
      assert.equal(
        new Headers(init?.headers).get('x-generation-id'),
        'generation-1',
      );
      const stage = new URL(String(target)).pathname.split('/').at(-1)!;
      const body = JSON.parse(String(init?.body)) as {
        sectionId?: string;
        snapshotId?: string;
        contextId?: string;
      };
      calls.push(stage);
      switch (stage) {
        case 'prepare':
          return Response.json({ generationId: 'generation-1' });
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
          assert.equal(body.snapshotId, 'snapshot-1');
          return Response.json({ contextId: `context-${body.sectionId}` });
        case 'generate-section':
          assert.equal(body.contextId, `context-${body.sectionId}`);
          active++;
          peak = Math.max(peak, active);
          try {
            await delay(45);
            return Response.json({
              sectionResultId: `section-${body.sectionId}`,
            });
          } finally {
            active--;
          }
        default:
          throw new Error('Unexpected fixture stage');
      }
    };
    const subscriber = worker({ workflows: [reportGenerationV2] }).start(
      connection,
    );
    try {
      const handle = await reportGenerationV2.start(connection, {
        generationId: 'generation-1',
        projectId: 'project-1',
        operationId: 'operation-1',
        attempt: 1,
        sectionConcurrency: 2,
        timeoutMs: 2_000,
        sectionAttempts: 3,
      });
      const result = await handle.wait({ timeout: { seconds: 25 } });
      assert(result.success && result.state.status === 'completed');
      assert.equal(result.state.output.sections.length, 5);
      assert.equal(peak, 2);
      assert.deepEqual(calls.slice(0, 4), [
        'prepare',
        'snapshot',
        'obligations',
        'plan',
      ]);
      assert.equal(
        calls.filter((stage) => stage === 'generate-section').length,
        5,
      );
    } finally {
      await subscriber.stop();
      await runtime.stop();
      globalThis.fetch = originalFetch;
    }
  },
);
