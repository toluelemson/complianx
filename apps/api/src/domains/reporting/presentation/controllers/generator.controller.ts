import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { GeneratorService } from '../../application/report-generation/generator.service';
import { type ReportGenerationJob } from '../../application/report-generation/report-generation-queue.service';
import { DocumentGenerationRunsService } from '../../application/report-generation/document-generation-runs.service';
import { JwtAuthGuard } from '../../../../platform/auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../../../../platform/auth/authenticated-request.type';
import { CompanyContextService } from '../../../organizations/application/membership/company-context.service';
import {
  GenerateDocumentsDto,
  RegenerateDocumentDto,
} from '../dto/generate-documents.dto';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/generate')
export class GeneratorController {
  constructor(
    private readonly generatorService: GeneratorService,
    private readonly runs: DocumentGenerationRunsService,
    private readonly companyContext: CompanyContextService,
  ) {}

  @Get('readiness')
  getReadiness(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.generatorService.getReadiness(
      projectId,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  generate(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
    @Body() request: GenerateDocumentsDto,
  ) {
    return this.enqueue({
      projectId,
      userId: req.user.userId,
      companyId: this.resolveCompanyId(req),
      documentTypes: request?.documentTypes,
      operationId: request?.operationId ?? randomUUID(),
    });
  }

  @Get('runs')
  listRuns(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.runs.list(
      projectId,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Post('runs/:id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  retry(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.runs.retry(
      projectId,
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Post('runs/:id/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.runs.cancel(
      projectId,
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Post(':documentId/regenerate')
  @HttpCode(HttpStatus.ACCEPTED)
  async regenerate(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() request: RegenerateDocumentDto,
  ) {
    const companyId = this.resolveCompanyId(req);
    const replacementText = request?.replacementText?.trim();
    if (replacementText && !request.sectionId)
      throw new BadRequestException('Choose a section to revise.');
    const type = await this.generatorService.getRegenerationType(
      projectId,
      documentId,
      req.user.userId,
      companyId,
      request?.sectionId,
      Boolean(replacementText),
    );
    return this.enqueue({
      projectId,
      userId: req.user.userId,
      companyId,
      documentTypes: [type],
      operationId: request?.operationId ?? randomUUID(),
      regeneratedFromId: documentId,
      sectionId: request?.sectionId,
      replacementText,
    });
  }

  private resolveCompanyId(req: AuthenticatedRequest) {
    return this.companyContext.resolveCompany(
      req.user,
      req.headers['x-company-id'] as string | undefined,
    ).companyId;
  }

  private async enqueue(
    job: ReportGenerationJob & { replacementText?: string },
  ) {
    return this.runs.enqueue(job, async () => {
      if (job.replacementText) return;
      const readiness = await this.generatorService.getReadiness(
        job.projectId,
        job.userId,
        job.companyId,
        job.documentTypes,
      );
      if (readiness.status === 'insufficient') {
        throw new BadRequestException({
          message:
            'Complete the missing project information before generating documents.',
          code: 'READINESS_BLOCKED',
          readiness,
        });
      }
    });
  }
}
