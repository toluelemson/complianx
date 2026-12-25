import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../../platform/auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../../../../platform/auth/authenticated-request.type';
import { CompanyContextService } from '../../../organizations/application/membership/company-context.service';
import { AssessmentsService } from '../../application/classification/assessments.service';
import { CreateAssessmentDto } from '../dto/create-assessment.dto';
import { UpdateAssessmentAnswersDto } from '../dto/update-assessment-answers.dto';
import { ReviewClassificationDto } from '../dto/review-classification.dto';
import { UpdateAssessmentScoringDto } from '../dto/update-assessment-scoring.dto';

@UseGuards(JwtAuthGuard)
@Controller('ai-systems/:aiSystemId/assessments')
export class AssessmentsController {
  constructor(
    private readonly assessments: AssessmentsService,
    private readonly companyContext: CompanyContextService,
  ) {}

  private companyId(req: AuthenticatedRequest) {
    return this.companyContext.resolveCompany(
      req.user,
      req.headers?.['x-company-id'] as string | undefined,
    ).companyId;
  }

  @Post()
  create(
    @Param('aiSystemId') aiSystemId: string,
    @Body() dto: CreateAssessmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.create(
      aiSystemId,
      req.user.userId,
      this.companyId(req),
      dto.packVersion,
    );
  }

  @Post('preliminary')
  preliminary(
    @Param('aiSystemId') aiSystemId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.classifyProjectIntake(
      aiSystemId,
      req.user.userId,
      this.companyId(req),
    );
  }

  @Get('preliminary')
  latestPreliminary(
    @Param('aiSystemId') aiSystemId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.getLatestProjectClassification(
      aiSystemId,
      req.user.userId,
      this.companyId(req),
    );
  }

  @Get('workspace')
  workspace(
    @Param('aiSystemId') aiSystemId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.getWorkspace(
      aiSystemId,
      req.user.userId,
      this.companyId(req),
    );
  }

  @Post('classifications/:classificationId/review')
  reviewClassification(
    @Param('aiSystemId') aiSystemId: string,
    @Param('classificationId') classificationId: string,
    @Body() dto: ReviewClassificationDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.reviewClassification(
      aiSystemId,
      classificationId,
      req.user.userId,
      this.companyId(req),
      dto,
    );
  }

  @Get(':assessmentId')
  get(
    @Param('aiSystemId') aiSystemId: string,
    @Param('assessmentId') assessmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.get(
      assessmentId,
      req.user.userId,
      this.companyId(req),
      aiSystemId,
    );
  }

  @Put(':assessmentId/answers')
  updateAnswers(
    @Param('aiSystemId') aiSystemId: string,
    @Param('assessmentId') assessmentId: string,
    @Body() dto: UpdateAssessmentAnswersDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.updateAnswers(
      assessmentId,
      req.user.userId,
      this.companyId(req),
      dto.answers,
      aiSystemId,
    );
  }

  @Put(':assessmentId/scoring')
  updateScoring(
    @Param('aiSystemId') aiSystemId: string,
    @Param('assessmentId') assessmentId: string,
    @Body() dto: UpdateAssessmentScoringDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.updateScoring(
      assessmentId,
      req.user.userId,
      this.companyId(req),
      dto,
      aiSystemId,
    );
  }

  @Get(':assessmentId/answers')
  listAnswers(
    @Param('aiSystemId') aiSystemId: string,
    @Param('assessmentId') assessmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.listAnswers(
      assessmentId,
      req.user.userId,
      this.companyId(req),
      aiSystemId,
    );
  }

  @Post(':assessmentId/classify')
  classify(
    @Param('aiSystemId') aiSystemId: string,
    @Param('assessmentId') assessmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assessments.classify(
      assessmentId,
      req.user.userId,
      this.companyId(req),
      aiSystemId,
    );
  }
}
