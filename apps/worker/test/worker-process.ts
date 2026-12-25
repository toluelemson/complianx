import { client } from '@aikirun/client';
import { worker } from '@aikirun/worker';
import { reportGenerationV2 } from '../src/report-generation-v2.workflow.js';

const url = process.env.TEST_AIKI_SERVER_URL;
if (!url || new URL(url).hostname !== '127.0.0.1') {
  throw new Error('Use a loopback Aiki server for the worker recovery fixture');
}

worker({
  workflows: [reportGenerationV2],
  config: { workflowRun: { claimRefreshIntervalMs: 250 } },
}).start(client({ url }));
