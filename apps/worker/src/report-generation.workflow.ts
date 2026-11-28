import { task, workflow } from '@aikirun/workflow';
import type { ReportGenerationJob } from '@complianx/contracts/report-generation';
import { workerInternalApi } from './clients/internal-api.client.js';

const generateReport = task({
  name: 'generate-report',
  async handler(input: ReportGenerationJob) {
    await workerInternalApi().generateV1(input);
  },
});

export const reportGeneration = workflow({ name: 'report-generation' });
export const reportGenerationV1 = reportGeneration.v('1.0.0', {
  async handler(run, input: ReportGenerationJob) {
    await generateReport.start(run, input);
  },
});
