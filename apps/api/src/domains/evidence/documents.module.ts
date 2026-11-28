import { Module } from '@nestjs/common';
import { DocumentClaimsService } from './application/documents/document-claims.service';
import { DocumentsService } from './application/documents/documents.service';
import { DocumentsController } from './presentation/controllers/documents.controller';
import { AiSystemsModule } from '../ai-systems/ai-systems.module';
import { CompanyModule } from '../organizations/company.module';
import { FilesModule } from '../../platform/files/files.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [AiSystemsModule, CompanyModule, FilesModule, AuditModule],
  providers: [DocumentsService, DocumentClaimsService],
  controllers: [DocumentsController],
  exports: [DocumentsService],
})
export class DocumentsModule {}
