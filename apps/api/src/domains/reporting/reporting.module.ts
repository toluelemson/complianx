import { StagedReportGenerationService } from './application/report-generation/staged-report-generation.service';
import {
  AikiGenerationGuard,
  AikiStagedReportGenerationController,
} from './presentation/controllers/aiki-staged-report-generation.controller';
import { DocumentFormatsService } from './application/report-generation/document-formats.service';
import { Module } from '@nestjs/common';
import { EvidenceExtractionService } from '../evidence/application/extraction/evidence-extraction.service';
import { GeneratorService } from './application/report-generation/generator.service';
import { GeneratorController } from './presentation/controllers/generator.controller';
import { AikiReportGenerationController } from './presentation/controllers/aiki-report-generation.controller';
import { DocumentGenerationRunsService } from './application/report-generation/document-generation-runs.service';
import { ReportGenerationQueueService } from './application/report-generation/report-generation-queue.service';
import { AiSystemsModule } from '../ai-systems/ai-systems.module';
import { LlmModule } from '../../platform/ai/llm.module';
import { PdfModule } from '../../platform/pdf/pdf.module';
import { MonetizationService } from '../subscriptions/application/monetization.service';
import { FilesModule } from '../../platform/files/files.module';
import { ReportingFoundationModule } from './reporting-foundation.module';
import { AnalyticsModule } from './analytics.module';
import { ReadinessReportController } from './presentation/controllers/readiness-report.controller';
import { ReadinessReportService } from './application/readiness-report/readiness-report.service';
import { CompanyModule } from '../organizations/company.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    AiSystemsModule,
    LlmModule,
    PdfModule,
    FilesModule,
    ReportingFoundationModule,
    AnalyticsModule,
    CompanyModule,
    AuditModule,
  ],
  controllers: [
    GeneratorController,
    AikiReportGenerationController,
    AikiStagedReportGenerationController,
    ReadinessReportController,
  ],
  providers: [
    GeneratorService,
    StagedReportGenerationService,
    AikiGenerationGuard,
    DocumentFormatsService,
    EvidenceExtractionService,
    ReportGenerationQueueService,
    DocumentGenerationRunsService,
    ReadinessReportService,
    MonetizationService,
  ],
})
export class ReportingModule {}
