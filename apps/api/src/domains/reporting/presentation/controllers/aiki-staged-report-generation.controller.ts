import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Post,
  Res,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import {
  ReportStageRetryError,
  StagedReportGenerationService,
} from '../../application/report-generation/staged-report-generation.service';
import {
  AikiAssembleDto,
  AikiFailureDto,
  AikiFinalizeDto,
  AikiGenerateSectionDto,
  AikiRenderDto,
  AikiGenerationDto,
  AikiPlanDto,
  AikiSectionDto,
  AikiSnapshotDto,
} from '../dto/aiki-report-generation.dto';
import { tokensMatch } from './aiki-report-generation.controller';

@Injectable()
export class AikiGenerationGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const workerUrl = this.config.get<string>('AIKI_WORKER_URL')?.trim();
    const configured =
      this.config.get<string>('AIKI_SERVICE_TOKEN')?.trim() ?? '';
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    if (!workerUrl || !tokensMatch(token, configured))
      throw new ForbiddenException();
    return true;
  }
}

@Controller('internal/aiki/report-generation/v2')
@UseGuards(AikiGenerationGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class AikiStagedReportGenerationController {
  constructor(private readonly stages: StagedReportGenerationService) {}

  @Post('prepare')
  prepare(@Body() request: AikiGenerationDto) {
    return this.stages.prepare(request);
  }

  @Post('snapshot')
  snapshot(@Body() request: AikiGenerationDto) {
    return this.stages.snapshot(request);
  }

  @Post('obligations')
  obligations(@Body() request: AikiSnapshotDto) {
    return this.stages.obligations(request);
  }

  @Post('plan')
  plan(@Body() request: AikiPlanDto) {
    return this.stages.plan(request);
  }

  @Post('section-context')
  sectionContext(@Body() request: AikiSectionDto) {
    return this.stages.sectionContext(request);
  }

  @Post('generate-section')
  generateSection(
    @Body() request: AikiGenerateSectionDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.withRetryAfter(response, this.stages.generateSection(request));
  }

  @Post('validate')
  validate(@Body() request: AikiSnapshotDto) {
    return this.stages.validate(request);
  }

  @Post('assemble')
  assemble(@Body() request: AikiAssembleDto) {
    return this.stages.assemble(request);
  }

  @Post('render')
  render(
    @Body() request: AikiRenderDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.withRetryAfter(response, this.stages.render(request));
  }

  @Post('finalize')
  finalize(@Body() request: AikiFinalizeDto) {
    return this.stages.finalize(request);
  }

  @Post('fail')
  fail(@Body() request: AikiFailureDto) {
    return this.stages.fail(request);
  }

  private async withRetryAfter<T>(response: Response, work: Promise<T>) {
    try {
      return await work;
    } catch (error) {
      if (
        error instanceof ReportStageRetryError &&
        error.retryAfter &&
        (/^\d{1,9}$/.test(error.retryAfter) ||
          (/^[A-Za-z0-9 ,:+-]{1,64}$/.test(error.retryAfter) &&
            Number.isFinite(Date.parse(error.retryAfter))))
      ) {
        response.header('Retry-After', error.retryAfter);
      }
      throw error;
    }
  }
}
