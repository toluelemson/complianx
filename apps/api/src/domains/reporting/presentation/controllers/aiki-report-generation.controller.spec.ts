import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { GeneratorService } from '../../application/report-generation/generator.service';
import { AikiReportGenerationController } from './aiki-report-generation.controller';

describe('AikiReportGenerationController', () => {
  const workerUrl = 'http://aiki-worker:9850';
  const serviceToken = 'test-service-token';
  const job = {
    projectId: 'project-1',
    userId: 'user-1',
    documentTypes: ['model_card'],
    operationId: 'operation-1',
    companyId: 'company-1',
    regeneratedFromId: 'version-1',
  };
  const generator = { generate: jest.fn() };
  const runs = { execute: jest.fn() };

  const controller = (url: string, token: string) =>
    new AikiReportGenerationController(
      new ConfigService({ AIKI_WORKER_URL: url, AIKI_SERVICE_TOKEN: token }),
      generator as unknown as GeneratorService,
      runs as never,
    );

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['', ''],
    [workerUrl, ''],
    ['', serviceToken],
  ])(
    'rejects callbacks when the worker configuration is incomplete',
    async (url, token) => {
      await expect(
        controller(url, token).generate(`Bearer ${serviceToken}`, job),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(generator.generate).not.toHaveBeenCalled();
    },
  );

  it.each([
    undefined,
    'Bearer wrong-token',
    `Bearer é${serviceToken.slice(1)}`,
  ])(
    'rejects a callback without a matching service token',
    async (authorization) => {
      await expect(
        controller(workerUrl, serviceToken).generate(authorization, job),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(generator.generate).not.toHaveBeenCalled();
    },
  );

  it('uses the durable attempt and passes its stored identity and inputs to generation', async () => {
    const tracked = {
      ...job,
      generationId: 'generation-1',
      attempt: 2,
      userId: 'callback-user',
    };
    const control = {};
    runs.execute.mockImplementation(async (payload, generate) => {
      expect(payload).toBe(tracked);
      const documents = await generate(
        { ...job, sectionId: 'intended-use' },
        control,
      );
      return { documentIds: documents.map(({ id }: { id: string }) => id) };
    });
    generator.generate.mockResolvedValue([{ id: 'version-3' }]);
    await expect(
      controller(workerUrl, serviceToken).generate(
        `Bearer ${serviceToken}`,
        tracked,
      ),
    ).resolves.toEqual({ documentIds: ['version-3'] });
    expect(generator.generate).toHaveBeenCalledWith(
      job.projectId,
      job.userId,
      job.documentTypes,
      job.operationId,
      {
        companyId: job.companyId,
        regeneratedFromId: job.regeneratedFromId,
        sectionId: 'intended-use',
        run: control,
      },
    );
  });

  it('passes the job to the generator when the worker is authenticated', async () => {
    generator.generate.mockResolvedValue([{ id: 'version-2' }]);
    await expect(
      controller(workerUrl, serviceToken).generate(
        `Bearer ${serviceToken}`,
        job,
      ),
    ).resolves.toEqual({ documentIds: ['version-2'] });

    expect(generator.generate).toHaveBeenCalledWith(
      job.projectId,
      job.userId,
      job.documentTypes,
      job.operationId,
      { companyId: job.companyId, regeneratedFromId: job.regeneratedFromId },
    );
  });
});
