import type { DocumentCover } from '../../application/report-generation/document-publication';
import { Injectable } from '@nestjs/common';
import type { ReportRenderer } from '../../application/report-generation/report-renderer.port';
import { renderDocumentHtml } from './templates';

@Injectable()
export class MarkdownReportRendererService implements ReportRenderer {
  renderHtml(
    title: string,
    markdown: string,
    options?: { cover?: DocumentCover },
  ) {
    return renderDocumentHtml(title, markdown, options);
  }
}
