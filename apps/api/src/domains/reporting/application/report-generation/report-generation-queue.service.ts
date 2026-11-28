import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  GenerationReference,
  ReportGenerationJob,
  ReportGenerationReceipt,
  ReportGenerationWorkflowVersion,
  ReportGenerationWorkerStatus,
} from '@complianx/contracts/report-generation';

export type { ReportGenerationJob } from '@complianx/contracts/report-generation';

const jobPath = '/jobs/report-generation';

export class ReportQueueUnavailable extends ServiceUnavailableException {
  constructor(readonly rejected: boolean) {
    super({
      code: 'DOCUMENT_GENERATION_UNAVAILABLE',
      message: 'Document generation is temporarily unavailable.',
    });
  }
}

@Injectable()
export class ReportGenerationQueueService {
  constructor(private readonly config: ConfigService) {}

  get workflowVersion(): ReportGenerationWorkflowVersion {
    return this.config.get<string>('AIKI_REPORT_GENERATION_VERSION')?.trim() ===
      '2.0.0'
      ? '2.0.0'
      : '1.0.0';
  }

  async enqueue(job: ReportGenerationJob): Promise<ReportGenerationReceipt> {
    const response = await this.request(jobPath, job, 15_000);
    if (!response.ok)
      throw new ReportQueueUnavailable(
        [400, 401, 403, 409].includes(response.status),
      );
    const receipt = await this.parse(response);
    if (
      !this.isReceipt(receipt, job.operationId, job.workflowVersion === '2.0.0')
    )
      throw new ReportQueueUnavailable(false);
    const { runId, operationId, workflowVersion } = receipt;
    return workflowVersion
      ? { runId, operationId, workflowVersion }
      : { runId, operationId };
  }

  async status(
    reference: GenerationReference,
  ): Promise<ReportGenerationWorkerStatus | null> {
    const response = await this.request(`${jobPath}/status`, reference, 3_000);
    const payload = await this.parse(response);
    if (response.status === 404 && payload?.code === 'RUN_NOT_FOUND')
      return null;
    if (!response.ok || !this.isReceipt(payload, reference.operationId, true))
      throw new ReportQueueUnavailable(false);
    const { state } = payload;
    if (
      state !== 'active' &&
      state !== 'completed' &&
      state !== 'cancelled' &&
      state !== 'failed'
    )
      throw new ReportQueueUnavailable(false);
    return {
      runId: payload.runId,
      operationId: payload.operationId,
      workflowVersion: '2.0.0',
      state,
    };
  }

  async cancel(reference: GenerationReference) {
    const response = await this.request(`${jobPath}/cancel`, reference, 3_000);
    if (response.status === 204) return;
    if (
      response.status === 404 &&
      (await this.parse(response))?.code === 'RUN_NOT_FOUND'
    )
      return;
    throw new ReportQueueUnavailable(false);
  }

  private async request(path: string, input: object, timeoutMs: number) {
    const workerUrl = this.config.get<string>('AIKI_WORKER_URL')?.trim();
    const serviceToken = this.config.get<string>('AIKI_SERVICE_TOKEN')?.trim();
    if (!workerUrl || !serviceToken) throw new ReportQueueUnavailable(true);

    try {
      return await fetch(new URL(path, workerUrl), {
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: `Bearer ${serviceToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ReportQueueUnavailable(false);
    }
  }

  private async parse(
    response: Response,
  ): Promise<Record<string, unknown> | null> {
    const body: unknown = await response.json().catch(() => null);
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  }

  private isReceipt(
    body: Record<string, unknown> | null,
    operationId: string,
    v2: boolean,
  ): body is ReportGenerationReceipt & Record<string, unknown> {
    return (
      !!body &&
      body.operationId === operationId &&
      typeof body.runId === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test(body.runId) &&
      (v2
        ? body.workflowVersion === '2.0.0'
        : body.workflowVersion === undefined ||
          body.workflowVersion === '1.0.0')
    );
  }
}
