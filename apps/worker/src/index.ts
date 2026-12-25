import { client } from '@aikirun/client';
import { inMemoryTimerPriorityQueue } from '@aikirun/memory';
import { database, server } from '@aikirun/server';
import { worker } from '@aikirun/worker';
import { serve } from 'srvx';
import { reportGenerationV1 } from './report-generation.workflow.js';
import { reportGenerationV2 } from './report-generation-v2.workflow.js';
import { reportGenerationJobs } from './report-generation-jobs.js';
import { required } from './clients/internal-api.client.js';

const databaseUrl = required('AIKI_DATABASE_URL');
const serviceToken = required('AIKI_SERVICE_TOKEN');
const apiUrl = URL.parse(required('API_INTERNAL_URL'));
if (
  !apiUrl ||
  !['http:', 'https:'].includes(apiUrl.protocol) ||
  apiUrl.username ||
  apiUrl.password
)
  throw new Error('API_INTERNAL_URL must be a private HTTP or HTTPS address');
const port = integer('AIKI_PORT', 9850, 1, 65_535);
const host = process.env.AIKI_HOST?.trim() || '0.0.0.0';
const policy = {
  sectionConcurrency: integer('AIKI_SECTION_CONCURRENCY', 3, 1, 8),
  sectionAttempts: integer('AIKI_SECTION_TASK_ATTEMPTS', 3, 1, 3),
  timeoutMs: integer('AIKI_INTERNAL_HTTP_TIMEOUT_MS', 120_000, 65_000, 180_000),
};
const aikiServer = server({
  db: database({ provider: 'pg', url: databaseUrl }),
  timerPriorityQueue: inMemoryTimerPriorityQueue(),
});
const runtimeHandle = aikiServer.runtime.start();
const aikiClient = client({ handler: aikiServer.handler });
const workerHandle = worker({
  workflows: [reportGenerationV1, reportGenerationV2],
}).start(aikiClient);
const jobs = reportGenerationJobs(aikiClient, serviceToken, policy);

const http = serve({
  hostname: host,
  port,
  gracefulShutdown: false,
  maxRequestBodySize: 8192,
  fetch(request) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/health')
      return Response.json({ status: 'ok' });
    return jobs(request);
  },
});

async function shutdown() {
  await http.close(true);
  await workerHandle.stop();
  await runtimeHandle.stop();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

function integer(key: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer from ${min} to ${max}`);
  }
  return value;
}
