import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { GeneratorService } from '../../application/report-generation/generator.service';

import { DocumentGenerationRunsService } from '../../application/report-generation/document-generation-runs.service';
import type { ReportGenerationJob } from '../../application/report-generation/report-generation-queue.service';
import { LlmDocumentOutputError } from '../../../../platform/ai/document-output';

@Controller('internal/aiki')
export class AikiReportGenerationController {
  constructor(
    private readonly config: ConfigService,
    private readonly generator: GeneratorService,
    private readonly runs: DocumentGenerationRunsService,
  ) {}

  @Post('report-generation')
  async generate(
    @Headers('authorization') authorization: string | undefined,
    @Body() job: ReportGenerationJob,
  ) {
    const workerUrl = this.config.get<string>('AIKI_WORKER_URL')?.trim();
    const configuredToken =
      this.config.get<string>('AIKI_SERVICE_TOKEN')?.trim() ?? '';
    const token = authorization?.replace(/^Bearer\s+/i, '') ?? '';
    if (!workerUrl || !tokensMatch(token, configuredToken)) {
      throw new ForbiddenException();
    }
    if (!job.projectId || !job.userId || !job.operationId) {
      throw new ForbiddenException();
    }
    try {
      if (job.generationId !== undefined) {
        if (typeof job.generationId !== 'string' || !job.generationId)
          throw new ForbiddenException();
        return await this.runs.execute(job, (run, control) =>
          this.generator.generate(
            run.projectId,
            run.userId,
            run.documentTypes,
            run.operationId,
            {
              companyId: run.companyId ?? undefined,
              regeneratedFromId: run.regeneratedFromId ?? undefined,
              sectionId: run.sectionId ?? undefined,
              ...(run.replacementText
                ? { replacementText: run.replacementText }
                : {}),
              run: control,
            },
          ),
        );
      }
      const documents = await this.generator.generate(
        job.projectId,
        job.userId,
        job.documentTypes,
        job.operationId,
        { companyId: job.companyId, regeneratedFromId: job.regeneratedFromId },
      );
      return { documentIds: documents.map(({ id }) => id) };
    } catch (error) {
      if (error instanceof LlmDocumentOutputError) {
        throw new UnprocessableEntityException({
          code: 'INVALID_DOCUMENT_OUTPUT',
          message: error.message,
        });
      }
      throw error;
    }
  }
}

export function tokensMatch(received: string, configured: string) {
  const receivedBytes = Buffer.from(received);
  const configuredBytes = Buffer.from(configured);
  return (
    receivedBytes.length > 0 &&
    receivedBytes.length === configuredBytes.length &&
    timingSafeEqual(receivedBytes, configuredBytes)
  );
}
