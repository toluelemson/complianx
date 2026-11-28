import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ReportGenerationQueueService } from './report-generation-queue.service';

describe('ReportGenerationQueueService', () => {
  const workerUrl = 'http://aiki-worker:9850';
  const serviceToken = 'test-service-token';
  const job = {
    projectId: 'project-1',
    userId: 'user-1',
    documentTypes: ['model_card'],
    operationId: 'operation-1',
  };
  const accepted = { runId: 'run-1', operationId: job.operationId };
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json(accepted, { status: 202 }));
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['', ''],
    [workerUrl, ''],
    ['', serviceToken],
  ])(
    'returns 503 when the worker configuration is incomplete',
    async (url, token) => {
      const queue = new ReportGenerationQueueService(
        new ConfigService({ AIKI_WORKER_URL: url, AIKI_SERVICE_TOKEN: token }),
      );

      await expect(queue.enqueue(job)).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        response: { code: 'DOCUMENT_GENERATION_UNAVAILABLE' },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('queues the job with the shared token when both settings are present', async () => {
    const queue = new ReportGenerationQueueService(
      new ConfigService({
        AIKI_WORKER_URL: workerUrl,
        AIKI_SERVICE_TOKEN: serviceToken,
      }),
    );

    await expect(queue.enqueue(job)).resolves.toEqual(accepted);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('/jobs/report-generation', workerUrl),
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: `Bearer ${serviceToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(job),
        signal: expect.any(AbortSignal),
      },
    );
  });

  it('requires an operation-scoped V2 receipt and treats malformed replies as ambiguous', async () => {
    const queue = new ReportGenerationQueueService(
      new ConfigService({
        AIKI_WORKER_URL: workerUrl,
        AIKI_SERVICE_TOKEN: serviceToken,
        AIKI_REPORT_GENERATION_VERSION: '2.0.0',
      }),
    );
    expect(queue.workflowVersion).toBe('2.0.0');
    const v2 = {
      ...job,
      generationId: 'generation-1',
      attempt: 1,
      workflowVersion: '2.0.0' as const,
    };
    await expect(queue.enqueue(v2)).rejects.toMatchObject({ rejected: false });
    fetchMock.mockResolvedValueOnce(
      Response.json({
        ...accepted,
        operationId: 'unrelated-operation',
        workflowVersion: '2.0.0',
      }),
    );
    await expect(queue.enqueue(v2)).rejects.toMatchObject({ rejected: false });
    fetchMock.mockResolvedValueOnce(
      Response.json({ ...accepted, workflowVersion: '2.0.0' }, { status: 202 }),
    );
    await expect(queue.enqueue(v2)).resolves.toEqual({
      ...accepted,
      workflowVersion: '2.0.0',
    });
  });

  it('requires a scoped worker response before declaring a run missing', async () => {
    const queue = new ReportGenerationQueueService(
      new ConfigService({
        AIKI_WORKER_URL: workerUrl,
        AIKI_SERVICE_TOKEN: serviceToken,
      }),
    );
    const reference = {
      projectId: job.projectId,
      operationId: job.operationId,
      generationId: 'generation-1',
      attempt: 1,
    };
    fetchMock.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    await expect(queue.status(reference)).rejects.toMatchObject({
      rejected: false,
    });
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 'RUN_NOT_FOUND' }, { status: 404 }),
    );
    await expect(queue.status(reference)).resolves.toBeNull();
    const status = { ...accepted, state: 'active', workflowVersion: '2.0.0' };
    fetchMock.mockResolvedValueOnce(Response.json(status));
    await expect(queue.status(reference)).resolves.toEqual(status);
  });
});
