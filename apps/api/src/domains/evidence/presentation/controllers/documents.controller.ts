import { DocumentClaimsService } from '../../application/documents/document-claims.service';
import { ReviewDocumentClaimDto } from '../dto/review-document-claim.dto';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { DocumentsService } from '../../application/documents/documents.service';
import { JwtAuthGuard } from '../../../../platform/auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../../../../platform/auth/authenticated-request.type';
import { CompanyContextService } from '../../../organizations/application/membership/company-context.service';

@UseGuards(JwtAuthGuard)
@Controller()
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly companyContext: CompanyContextService,
    private readonly claims: DocumentClaimsService,
  ) {}

  private resolveCompanyId(req: AuthenticatedRequest) {
    return this.companyContext.resolveCompany(
      req.user,
      (req.headers?.['x-company-id'] as string | undefined) ?? undefined,
    ).companyId;
  }

  @Get('projects/:projectId/documents')
  list(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const companyId = this.resolveCompanyId(req);
    return this.documentsService.list(projectId, req.user.userId, companyId);
  }

  @Get('documents/:id/download')
  download(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query('format') format?: string,
  ) {
    const companyId = this.resolveCompanyId(req);
    return this.documentsService.getDocumentForDownload(
      id,
      req.user.userId,
      companyId,
      format,
    );
  }

  @Patch('documents/:id/approve')
  approve(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.documentsService.approve(
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Get('documents/:id/traceability')
  traceability(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.claims.traceability(
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Get('documents/:id/compare/:baseId')
  compare(
    @Param('id') id: string,
    @Param('baseId') baseId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.claims.compare(
      id,
      baseId,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Patch('documents/:id/claims/:claimId/review')
  reviewClaim(
    @Param('id') id: string,
    @Param('claimId') claimId: string,
    @Req() req: AuthenticatedRequest,
    @Body() review: ReviewDocumentClaimDto,
  ) {
    return this.claims.review(
      id,
      claimId,
      req.user.userId,
      this.resolveCompanyId(req),
      review.decision,
      review.note,
    );
  }

  @Patch('documents/:id/submit-review')
  submitReview(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.documentsService.submitReview(
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Patch('documents/:id/reject')
  reject(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.documentsService.reject(
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Patch('documents/:id/archive')
  archive(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.documentsService.archive(
      id,
      req.user.userId,
      this.resolveCompanyId(req),
    );
  }

  @Get('projects/:projectId/documents.zip')
  zip(@Param('projectId') projectId: string, @Req() req: AuthenticatedRequest) {
    const companyId = this.resolveCompanyId(req);
    return this.documentsService.zipDocuments(
      projectId,
      req.user.userId,
      companyId,
    );
  }
}
